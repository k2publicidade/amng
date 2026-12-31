import type { Executor, Row } from './database.ts';
import { applyBps, audit, brazilDate, DAY, idempotent, iso, mulBps, postLedger, reject, requireFinancialRule, uid } from './domain.ts';
import { planDTO } from './queries.ts';
import type { PlanSnapshot } from './fixtures.ts';
import type { WalletId } from '../shared/types.ts';
import { businessParameters } from './params.ts';
import { distributeCommissions } from './affiliate.ts';
import { reserveCareerFunding } from './career.ts';

const CYCLE_MS = DAY;

export interface PurchaseInput {
  planId: string; couponCode?: string; idempotencyKey: string;
  /** Explicit source of the payment. A rescued balance is only used when the participant
   * declares it; the panel never spends it silently. The remainder comes from new money. */
  composition?: { rescuedCents: number };
}

const nominalOf = (contract: Row) => Number(contract.nominal_cents ?? contract.principal_cents);

async function couponDiscount(tx: Executor, scope: string, code: string, nominal: number, planId: string, now: number) {
  const coupon = await tx.get('SELECT * FROM coupons WHERE scope = ? AND code = ?', [scope, code.toUpperCase()]);
  if (!coupon || Number(coupon.active) !== 1) reject(409, 'COUPON_UNAVAILABLE', 'Cupom inválido ou indisponível.');
  if (Number(coupon.uses) >= Number(coupon.max_uses)) reject(409, 'COUPON_UNAVAILABLE', 'Este cupom já atingiu o limite de usos.');
  if (new Date(String(coupon.expires_at)).getTime() <= now) reject(409, 'COUPON_UNAVAILABLE', 'Este cupom está expirado.');
  if (coupon.starts_at && new Date(String(coupon.starts_at)).getTime() > now) reject(409, 'COUPON_UNAVAILABLE', 'Este cupom ainda não está vigente.');
  const products = coupon.products ? JSON.parse(String(coupon.products)) as string[] : null;
  if (products && !products.includes(planId)) reject(409, 'COUPON_UNAVAILABLE', 'Este cupom não vale para o produto escolhido.');
  const discount = String(coupon.discount_type ?? 'PERCENT') === 'FIXED'
    ? Math.min(Number(coupon.discount_cents), nominal - 1)
    : applyBps(nominal, Number(coupon.discount_bps));
  if (discount <= 0) reject(409, 'COUPON_UNAVAILABLE', 'Este cupom não gera desconto para o produto escolhido.');
  return { coupon, discount };
}

export async function purchase(tx: Executor, user: Row, input: PurchaseInput, now = Date.now()) {
  return idempotent(tx, user, 'purchase', input.idempotencyKey, {
    planId: input.planId, couponCode: input.couponCode?.toUpperCase() ?? null,
    rescuedCents: input.composition?.rescuedCents ?? 0,
  }, async () => {
    await requireFinancialRule(tx, user, 'cloud-purchases');
    const record = await tx.get('SELECT * FROM plans WHERE scope=? AND id=?', [String(user.scope), input.planId]);
    if (!record) reject(404, 'PLAN_NOT_FOUND', 'Plano não encontrado.');
    if (record.status === 'PAUSED') reject(409, 'PLAN_PAUSED', 'As contratações deste plano estão pausadas.');
    const plan = planDTO(record);
    let discount = 0; let coupon: Row | undefined;
    if (input.couponCode) {
      const applied = await couponDiscount(tx, String(user.scope), input.couponCode, plan.priceCents, plan.id, now);
      coupon = applied.coupon; discount = applied.discount;
    }
    const paid = plan.priceCents - discount;
    const rescuedCents = input.composition?.rescuedCents ?? 0;
    if (!Number.isSafeInteger(rescuedCents) || rescuedCents < 0) reject(422, 'INVALID_COMPOSITION', 'Informe o saldo resgatado em centavos inteiros.');
    if (rescuedCents > paid) reject(422, 'INVALID_COMPOSITION', 'O saldo resgatado não pode superar o valor da contratação.');
    const composition = { depositCents: paid - rescuedCents, rescuedCents };
    // Any rescued cent blocks network commissions, career points and Potência for the whole purchase.
    const eligible = rescuedCents === 0;
    const id = uid('miner');
    const snapshot: PlanSnapshot = { plan, version: Number(record.version), currency: 'USD', termsVersion: 'AMNG-2026-12-29', calculation: 'DEMO_SIMPLE_FLOOR', principalReturn: 'NOT_DEFINED', profitSharingBps: 100, isDemo: Number(user.is_demo) === 1 };
    const fullSnapshot = {
      ...snapshot, nominalCents: plan.priceCents, paidCents: paid, discountCents: discount,
      couponCode: input.couponCode ? input.couponCode.toUpperCase() : null,
      composition: { depositCents: composition.depositCents, rescuedCents: composition.rescuedCents },
      commissionEligible: eligible, approvedBy: 'AMNG-2026-12-29',
    };
    if (composition.depositCents > 0) await postLedger(tx, { user, wallet: 'deposit', amount: -composition.depositCents, key: `${id}:purchase`, kind: 'CLOUD_PURCHASE', description: `${plan.name} · contratação`, reference: id, createdAt: iso(now) });
    if (composition.rescuedCents > 0) await postLedger(tx, { user, wallet: 'rescued', amount: -composition.rescuedCents, key: `${id}:purchase:rescued`, kind: 'CLOUD_PURCHASE_RESCUED', description: `${plan.name} · contratação com saldo resgatado`, reference: id, createdAt: iso(now) });
    await tx.run(`INSERT INTO contracts(id,scope,user_id,plan_id,principal_cents,snapshot,status,started_at,expires_at,purchased_key,is_demo,nominal_cents,rescued_cents,mode,commission_eligible)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, String(user.scope), String(user.id), plan.id, paid, JSON.stringify(fullSnapshot), 'ACTIVE', iso(now), iso(now + plan.durationDays * DAY), `${user.id}:purchase:${input.idempotencyKey}`, Number(user.is_demo), plan.priceCents, composition.rescuedCents, 'MANUAL', eligible ? 1 : 0]);
    const contract = await tx.get('SELECT * FROM contracts WHERE id=?', [id]);
    if (eligible) await reserveCareerFunding(tx, user, contract!, now);
    await distributeCommissions(tx, user, contract!, now);
    if (!eligible) await audit(tx, user, 'CONTRACT_NOT_ELIGIBLE_FOR_BONUSES', id, { rescuedCents: composition.rescuedCents, commissions: 0, career: 0, potência: 0, holderStillEnabled: true });
    if (coupon) {
      const updated = await tx.run('UPDATE coupons SET uses=uses+1 WHERE id=? AND uses<max_uses', [String(coupon.id)]);
      if (updated.changes !== 1) reject(409, 'COUPON_UNAVAILABLE', 'Cupom sem usos disponíveis.');
      await tx.run('INSERT INTO coupon_redemptions(id,coupon_id,contract_id,user_id,discount_cents) VALUES(?,?,?,?,?)', [uid('redemption'), String(coupon.id), id, String(user.id), discount]);
    }
    await audit(tx, user, 'CONTRACT_PURCHASED', id, { paidCents: paid, nominalCents: plan.priceCents, planId: plan.id, planVersion: Number(record.version), discountCents: discount, composition, commissionEligible: eligible, isDemo: Number(user.is_demo) === 1 });
    return id;
  });
}

/** Resolves the Profit Sharing rate for a cycle that starts now. A date without a scheduled
 * rate repeats the last published one; the contract snapshot holds the initial reference. */
async function resolveSharingBps(tx: Executor, scope: string, startedAt: number, snapshot: PlanSnapshot) {
  const configured = await tx.get('SELECT rate_bps FROM profit_sharing_rates WHERE scope=? AND date<=? ORDER BY date DESC LIMIT 1', [scope, brazilDate(startedAt)]);
  if (configured) return Number(configured.rate_bps);
  return snapshot.profitSharingBps ?? null;
}

async function contractMiningCents(tx: Executor, contractId: string) {
  const row = await tx.get("SELECT COALESCE(SUM(amount_cents),0) AS total FROM ledger_entries WHERE reference=? AND kind='MINING_INCOME'", [contractId]);
  return Number(row?.total ?? 0);
}

async function startCycle(tx: Executor, contract: Row, snapshot: PlanSnapshot, startAt: number, mode: 'MANUAL' | 'AUTO') {
  const params = await businessParameters(tx, String(contract.scope));
  const retentionBps = mode === 'AUTO' ? params.autoRetentionBps : 0;
  const sharingBps = await resolveSharingBps(tx, String(contract.scope), startAt, snapshot);
  const latest = await tx.get('SELECT COALESCE(MAX(cycle_number),0) AS number FROM mining_cycles WHERE contract_id=?', [String(contract.id)]);
  const number = Number(latest?.number ?? 0) + 1;
  const id = uid('cycle');
  await tx.run('INSERT INTO mining_cycles(id,contract_id,cycle_number,starts_at,ends_at,mode,retention_bps,sharing_bps) VALUES(?,?,?,?,?,?,?,?)',
    [id, String(contract.id), number, iso(startAt), iso(startAt + CYCLE_MS), mode, retentionBps, sharingBps]);
  return id;
}

async function settleCycle(tx: Executor, user: Row, contract: Row, snapshot: PlanSnapshot, cycle: Row) {
  const params = await businessParameters(tx, String(contract.scope));
  const nominal = nominalOf(contract);
  if (contract.status === 'CANCELLED') return 0;
  const gross = applyBps(nominal, snapshot.plan.rateBps);
  const retentionBps = Number(cycle.retention_bps ?? 0);
  const net = retentionBps ? applyBps(gross, 10000 - retentionBps) : gross;
  const retention = gross - net;
  const ceiling = mulBps(nominal, params.miningCeilingBps);
  const already = await contractMiningCents(tx, String(contract.id));
  const remaining = Math.max(0, ceiling - already);
  const credit = Math.min(net, remaining);
  if (credit > 0) await postLedger(tx, { user, wallet: 'earnings', amount: credit, key: `${contract.id}:mining:${cycle.cycle_number}`, kind: 'MINING_INCOME', description: `${snapshot.plan.coin} · ciclo ${cycle.cycle_number}${retentionBps ? ' automático' : ' manual'}`, reference: String(contract.id), createdAt: String(cycle.ends_at) });
  let sharing = 0;
  if (cycle.sharing_bps !== null && cycle.sharing_bps !== undefined) {
    sharing = applyBps(nominal, Number(cycle.sharing_bps));
    if (sharing > 0) await postLedger(tx, { user, wallet: 'earnings', amount: sharing, key: `${contract.id}:sharing:${cycle.cycle_number}`, kind: 'PROFIT_SHARING', description: `${snapshot.plan.name} · Profit Sharing ${Number(cycle.sharing_bps) / 100}%`, reference: String(contract.id), createdAt: String(cycle.ends_at) });
  }
  await tx.run('UPDATE mining_cycles SET settled_at=?,earned_cents=?,retention_cents=?,sharing_cents=? WHERE id=? AND settled_at IS NULL', [iso(Number(new Date(String(cycle.ends_at)).getTime())), credit, retention, sharing, String(cycle.id)]);
  if (already + credit >= ceiling) {
    await tx.run("UPDATE contracts SET status='COMPLETED',closed_reason='CEILING' WHERE id=? AND status='ACTIVE'", [String(contract.id)]);
  }
  return credit;
}

export interface ProcessResult { miningCycles: number; profitSharingDays: number; marketDays: number; payments: number; }

/** Server-side clock: settles every 24h cycle that completed, chains automatic cycles and
 * accrues the Hashrate Market without needing an open browser. */
export async function processDue(tx: Executor, user: Row, now = Date.now()): Promise<ProcessResult> {
  await tx.lockUser(String(user.id));
  const stats: ProcessResult = { miningCycles: 0, profitSharingDays: 0, marketDays: 0, payments: 0 };
  for (const contract of await tx.all("SELECT * FROM contracts WHERE user_id=? AND status='ACTIVE'", [String(user.id)])) {
    const snapshot = JSON.parse(String(contract.snapshot)) as PlanSnapshot;
    for (const cycle of await tx.all('SELECT * FROM mining_cycles WHERE contract_id=? AND settled_at IS NULL AND paused_at IS NULL AND ends_at<=? ORDER BY cycle_number', [String(contract.id), iso(now)])) {
      const credited = await settleCycle(tx, user, contract, snapshot, cycle);
      if (credited >= 0) stats.miningCycles++;
      if (Number(cycle.sharing_bps ?? 0) > 0) stats.profitSharingDays++;
    }
    let current = await tx.get('SELECT * FROM contracts WHERE id=?', [String(contract.id)]);
    if (current?.status !== 'ACTIVE') continue;
    if (current.mode === 'AUTO') {
      const params = await businessParameters(tx, String(user.scope));
      const ceiling = mulBps(nominalOf(current), params.miningCeilingBps);
      for (let guard = 0; guard < 2000; guard++) {
        const latest = await tx.get('SELECT * FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number DESC LIMIT 1', [String(current.id)]);
        const nextStart = latest ? new Date(String(latest.ends_at)).getTime() : new Date(String(current.started_at)).getTime();
        const running = latest && !latest.settled_at;
        if (running || nextStart > now) break;
        if (nextStart >= new Date(String(current.expires_at)).getTime()) break;
        if (await contractMiningCents(tx, String(current.id)) >= ceiling) break;
        const cycleId = await startCycle(tx, current, snapshot, nextStart, 'AUTO');
        const created = await tx.get('SELECT * FROM mining_cycles WHERE id=?', [cycleId]);
        if (created && new Date(String(created.ends_at)).getTime() <= now) {
          const credited = await settleCycle(tx, user, current, snapshot, created);
          if (credited >= 0) stats.miningCycles++;
          if (Number(created.sharing_bps ?? 0) > 0) stats.profitSharingDays++;
          current = await tx.get('SELECT * FROM contracts WHERE id=?', [String(current.id)]);
          if (current?.status !== 'ACTIVE') break;
        } else break;
      }
    }
    current = await tx.get('SELECT * FROM contracts WHERE id=?', [String(contract.id)]);
    if (current?.status === 'ACTIVE' && new Date(String(current.expires_at)).getTime() <= now) {
      const open = await tx.get('SELECT id FROM mining_cycles WHERE contract_id=? AND settled_at IS NULL', [String(current.id)]);
      if (!open) await tx.run("UPDATE contracts SET status='EXPIRED' WHERE id=? AND status='ACTIVE'", [String(current.id)]);
    }
  }
  const market = await processMarketAccruals(tx, user, now);
  stats.marketDays += market;
  return stats;
}
/** Historic name kept for callers that processed demonstration accounts only. */
export const processDemo = processDue;

async function processMarketAccruals(tx: Executor, user: Row, now: number) {
  const params = await businessParameters(tx, String(user.scope));
  let created = 0;
  for (const position of await tx.all("SELECT * FROM market_positions WHERE user_id=? AND status='ACTIVE'", [String(user.id)])) {
    const snapshot = JSON.parse(String(position.snapshot)) as { rateBps?: number; ceilingBps?: number };
    const rateBps = snapshot.rateBps ?? params.marketRateBps;
    const ceiling = mulBps(Number(position.principal_cents), snapshot.ceilingBps ?? params.marketCeilingBps);
    const started = new Date(String(position.created_at)).getTime();
    const due = Math.min(Math.floor((now - started) / DAY), 100_000);
    const paid = await tx.get('SELECT COALESCE(SUM(amount_cents),0) AS total, COALESCE(MAX(period),0) AS period FROM market_accruals WHERE position_id=?', [String(position.id)]);
    let total = Number(paid?.total ?? 0);
    let last = Number(paid?.period ?? 0);
    for (let period = last + 1; period <= due; period++) {
      const remaining = ceiling - total;
      if (remaining <= 0) break;
      const amount = Math.min(applyBps(Number(position.principal_cents), rateBps), remaining);
      await tx.run('INSERT INTO market_accruals(id,position_id,period,amount_cents,created_at) VALUES(?,?,?,?,?)',
        [uid('accrual'), String(position.id), period, amount, iso(started + period * DAY)]);
      if (amount > 0) await postLedger(tx, { user, wallet: 'earnings', amount, key: `${position.id}:accrual:${period}`, kind: 'MARKET_EARNINGS', description: `Hashrate Market · ciclo ${period}`, reference: String(position.id), createdAt: iso(started + period * DAY) });
      total += amount; last = period; created++;
    }
    if (total >= ceiling) await closeMarketPosition(tx, user, position, 'CEILING', now);
  }
  return created;
}

export async function activate(tx: Executor, user: Row, id: string, now = Date.now()) {
  await tx.lockUser(String(user.id));
  await requireFinancialRule(tx, user, 'mining-income');
  const contract = await tx.get('SELECT * FROM contracts WHERE id=? AND user_id=? AND scope=?', [id, String(user.id), String(user.scope)]);
  if (!contract) reject(404, 'MINER_NOT_FOUND', 'Máquina não encontrada.');
  if (contract.status !== 'ACTIVE') reject(409, 'CONTRACT_EXPIRED', 'Contrato indisponível para ativação.');
  await processDue(tx, user, now);
  const fresh = await tx.get('SELECT * FROM contracts WHERE id=?', [id]);
  if (fresh?.status !== 'ACTIVE') reject(409, 'CONTRACT_EXPIRED', 'Contrato indisponível para ativação.');
  const latest = await tx.get('SELECT * FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number DESC LIMIT 1', [id]);
  if (latest && !latest.settled_at && latest.paused_at) reject(409, 'CYCLE_PAUSED', 'Esta máquina está pausada. Religue a máquina para retomar o ciclo que já foi confirmado.');
  if (latest && !latest.settled_at && new Date(String(latest.ends_at)).getTime() > now) return String(latest.id);
  if (now >= new Date(String(fresh!.expires_at)).getTime()) reject(409, 'CONTRACT_EXPIRED', 'O prazo do contrato terminou. Não é possível iniciar um novo ciclo.');
  const snapshot = JSON.parse(String(fresh!.snapshot)) as PlanSnapshot;
  const mode = String(fresh!.mode ?? 'MANUAL') === 'AUTO' ? 'AUTO' : 'MANUAL';
  const cycle = await startCycle(tx, fresh!, snapshot, now, mode);
  const created = await tx.get('SELECT * FROM mining_cycles WHERE id=?', [cycle]);
  await audit(tx, user, 'MINING_CYCLE_ACTIVATED', id, { cycleId: cycle, cycleNumber: Number(created?.cycle_number), mode, endsAt: String(created?.ends_at), isDemo: Number(user.is_demo) === 1 });
  return cycle;
}

/** Enables or disables the automatic activation. Cycles already running keep their own mode,
 * so switching only affects the next cycle, as the scope requires. */
export async function setActivationMode(tx: Executor, user: Row, id: string, mode: 'MANUAL' | 'AUTO', now = Date.now()) {
  await tx.lockUser(String(user.id));
  await requireFinancialRule(tx, user, 'mining-income');
  const contract = await tx.get('SELECT * FROM contracts WHERE id=? AND user_id=? AND scope=?', [id, String(user.id), String(user.scope)]);
  if (!contract) reject(404, 'MINER_NOT_FOUND', 'Máquina não encontrada.');
  if (contract.status !== 'ACTIVE') reject(409, 'CONTRACT_EXPIRED', 'Contrato indisponível.');
  await processDue(tx, user, now);
  const fresh = await tx.get('SELECT * FROM contracts WHERE id=?', [id]);
  if (fresh?.status !== 'ACTIVE') reject(409, 'CONTRACT_EXPIRED', 'Contrato indisponível.');
  await tx.run('UPDATE contracts SET mode=? WHERE id=?', [mode, id]);
  await audit(tx, user, mode === 'AUTO' ? 'AUTO_ACTIVATION_ENABLED' : 'AUTO_ACTIVATION_DISABLED', id, { mode, retentionBps: mode === 'AUTO' ? (await businessParameters(tx, String(user.scope))).autoRetentionBps : 0, isDemo: Number(user.is_demo) === 1 });
  const latest = await tx.get('SELECT * FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number DESC LIMIT 1', [id]);
  const running = latest && !latest.settled_at && !latest.paused_at && new Date(String(latest.ends_at)).getTime() > now;
  if (mode === 'AUTO' && !running && !latest?.paused_at && now < new Date(String(fresh!.expires_at)).getTime()) {
    const snapshot = JSON.parse(String(fresh!.snapshot)) as PlanSnapshot;
    const cycleId = await startCycle(tx, fresh!, snapshot, now, 'AUTO');
    await audit(tx, user, 'MINING_CYCLE_ACTIVATED', id, { cycleId, mode: 'AUTO', automatic: true, isDemo: Number(user.is_demo) === 1 });
    return { mode, cycleId };
  }
  return { mode, cycleId: latest && !latest.settled_at ? String(latest.id) : null };
}

async function ownedContract(tx: Executor, user: Row, id: string) {
  const contract = await tx.get('SELECT * FROM contracts WHERE id=? AND user_id=? AND scope=?', [id, String(user.id), String(user.scope)]);
  if (!contract) reject(404, 'MINER_NOT_FOUND', 'Máquina não encontrada.');
  return contract;
}

/** Turns the machine off: the confirmed cycle keeps its remaining time and stops counting down. */
export async function pauseCycle(tx: Executor, user: Row, id: string, now = Date.now()) {
  await tx.lockUser(String(user.id));
  const contract = await ownedContract(tx, user, id);
  if (contract.status !== 'ACTIVE') reject(409, 'CONTRACT_EXPIRED', 'Contrato indisponível para pausar a máquina.');
  await processDue(tx, user, now);
  const latest = await tx.get('SELECT * FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number DESC LIMIT 1', [id]);
  if (!latest || latest.settled_at || new Date(String(latest.ends_at)).getTime() <= now) reject(409, 'CYCLE_NOT_ACTIVE', 'Não há ciclo ativo para pausar.');
  if (latest.paused_at) return String(latest.id);
  await tx.run('UPDATE mining_cycles SET paused_at=? WHERE id=? AND paused_at IS NULL AND settled_at IS NULL', [iso(now), String(latest.id)]);
  await audit(tx, user, 'MINING_CYCLE_PAUSED', id, { cycleId: String(latest.id), pausedAt: iso(now), endsAt: String(latest.ends_at), isDemo: Number(user.is_demo) === 1 });
  return String(latest.id);
}

/** Turns the machine back on: the paused interval returns to the cycle, never to the contract window. */
export async function resumeCycle(tx: Executor, user: Row, id: string, now = Date.now()) {
  await tx.lockUser(String(user.id));
  await requireFinancialRule(tx, user, 'mining-income');
  const contract = await ownedContract(tx, user, id);
  if (contract.status !== 'ACTIVE') reject(409, 'CONTRACT_EXPIRED', 'Contrato indisponível para religar a máquina.');
  const latest = await tx.get('SELECT * FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number DESC LIMIT 1', [id]);
  if (!latest || latest.settled_at) reject(409, 'CYCLE_NOT_PAUSED', 'Esta máquina não está pausada.');
  if (!latest.paused_at) reject(409, 'CYCLE_NOT_PAUSED', 'Esta máquina não está pausada.');
  const frozen = Math.max(0, now - new Date(String(latest.paused_at)).getTime());
  const endsAt = new Date(String(latest.ends_at)).getTime() + frozen;
  if (endsAt > new Date(String(contract.expires_at)).getTime()) reject(409, 'CONTRACT_WINDOW_EXCEEDED', 'O tempo congelado não cabe no prazo restante do contrato. O ciclo não pode ser retomado.');
  await tx.run('UPDATE mining_cycles SET paused_at=NULL,ends_at=? WHERE id=? AND paused_at IS NOT NULL AND settled_at IS NULL', [iso(endsAt), String(latest.id)]);
  await audit(tx, user, 'MINING_CYCLE_RESUMED', id, { cycleId: String(latest.id), frozenMs: frozen, endsAt: iso(endsAt), contractExpiresAt: String(contract.expires_at), isDemo: Number(user.is_demo) === 1 });
  return String(latest.id);
}

/** Simulated credit, private to the demonstration environment. Real money only enters
 * through an authenticated Pix or USDT settlement. */
export async function deposit(tx: Executor, user: Row, input: { amountCents: number; idempotencyKey: string }, now = Date.now()) {
  if (Number(user.is_demo) !== 1) reject(409, 'INTEGRATION_REQUIRED', 'Depósitos em conta real são confirmados pela cobrança Pix ou USDT.');
  return idempotent(tx, user, 'deposit', input.idempotencyKey, { amountCents: input.amountCents }, async () => {
    await requireFinancialRule(tx, user, 'deposits');
    const id = uid('payment');
    await tx.run('INSERT INTO payments(id,scope,user_id,type,amount_cents,net_cents,wallet,status,provider,created_at,updated_at,is_demo,request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id, String(user.scope), String(user.id), 'DEPOSIT', input.amountCents, input.amountCents, 'deposit', 'CONFIRMED', 'DEMO_SIMULATOR', iso(now), iso(now), 1, `${user.id}:deposit:${input.idempotencyKey}`]);
    await tx.run('INSERT INTO payment_events(id,payment_id,event_key,state,description,created_at) VALUES(?,?,?,?,?,?)', [uid('payment_event'), id, `${id}:confirmed`, 'CONFIRMED', 'Simulação local: nenhum pagamento externo criado', iso(now)]);
    await postLedger(tx, { user, wallet: 'deposit', amount: input.amountCents, key: `${id}:deposit`, kind: 'DEMO_DEPOSIT', description: 'Depósito simulado · sem cobrança externa', reference: id, createdAt: iso(now) });
    await audit(tx, user, 'DEMO_DEPOSIT_CONFIRMED', id, { amountCents: input.amountCents, isDemo: true }); return id;
  });
}

/** Withdrawable wallets, minimum and fee follow section 14: only earnings and bonuses may leave
 * the platform, US$ 4 per wallet minimum and a 10% fee over the requested amount. */
export async function withdrawal(tx: Executor, user: Row, input: { wallet: WalletId; amountCents: number; idempotencyKey: string }, now = Date.now()) {
  return idempotent(tx, user, 'withdrawal', input.idempotencyKey, { wallet: input.wallet, amountCents: input.amountCents }, async () => {
    await requireFinancialRule(tx, user, 'withdrawals');
    if (input.wallet === 'deposit' || input.wallet === 'rescued') reject(409, 'WALLET_RESTRICTED', 'Esta carteira não permite saque externo. Ela é destinada a contratações.');
    const params = await businessParameters(tx, String(user.scope));
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) reject(422, 'INVALID_AMOUNT', 'Informe um valor válido.');
    if (input.amountCents < params.withdrawalMinimumCents) reject(422, 'WITHDRAWAL_MINIMUM', `O valor mínimo de saque é US$ ${(params.withdrawalMinimumCents / 100).toFixed(2).replace('.', ',')} por carteira.`);
    const fee = applyBps(input.amountCents, params.withdrawalFeeBps);
    const net = input.amountCents - fee;
    const id = uid('payment');
    const simulated = Number(user.is_demo) === 1;
    await postLedger(tx, { user, wallet: input.wallet, amount: -input.amountCents, key: `${id}:reserve`, kind: 'WITHDRAWAL_RESERVED', description: simulated ? 'Reserva de saque simulado · nenhum envio externo' : 'Reserva de saque · aguardando liquidação', reference: id, status: 'RESERVED', createdAt: iso(now) });
    await tx.run('INSERT INTO payments(id,scope,user_id,type,amount_cents,fee_cents,net_cents,wallet,status,provider,created_at,updated_at,is_demo,request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id, String(user.scope), String(user.id), 'WITHDRAWAL', input.amountCents, fee, net, input.wallet, 'PENDING', simulated ? 'DEMO_SIMULATOR' : 'MANUAL_PAYOUT', iso(now), iso(now), Number(user.is_demo), `${user.id}:withdrawal:${input.idempotencyKey}`]);
    await tx.run('INSERT INTO payment_events(id,payment_id,event_key,state,description,created_at) VALUES(?,?,?,?,?,?)', [uid('payment_event'), id, `${id}:reserved`, 'PENDING', `Reserva de saque · taxa de ${params.withdrawalFeeBps / 100}% · prazo de ${params.withdrawalDeadlineHours}h`, iso(now)]);
    await audit(tx, user, 'WITHDRAWAL_RESERVED', id, { wallet: input.wallet, amountCents: input.amountCents, feeCents: fee, netCents: net, deadlineHours: params.withdrawalDeadlineHours, isDemo: simulated }); return id;
  });
}

/** Wallet-to-wallet conversions were removed by the consolidated scope: earnings and bonuses
 * are withdrawn and a later deposit is new money. */
export async function convert(_tx: Executor, _user: Row, _input: { from: WalletId; amountCents: number; idempotencyKey: string }, _now = Date.now()): Promise<string> {
  reject(409, 'CONVERSION_UNAVAILABLE', 'Não há transferência entre carteiras. Carteiras de rendimentos e bonificação são destinadas a saque.');
}

export async function openMarket(tx: Executor, user: Row, input: { amountCents: number; idempotencyKey: string }, now = Date.now()) {
  return idempotent(tx, user, 'market-entry', input.idempotencyKey, { amountCents: input.amountCents }, async () => {
    await requireFinancialRule(tx, user, 'market');
    const params = await businessParameters(tx, String(user.scope));
    if (input.amountCents < params.marketMinimumCents) reject(422, 'MARKET_MINIMUM', `A entrada mínima do Hashrate Market é US$ ${(params.marketMinimumCents / 100).toFixed(2).replace('.', ',')}.`);
    const id = uid('position');
    await postLedger(tx, { user, wallet: 'deposit', amount: -input.amountCents, key: `${id}:entry`, kind: 'MARKET_ENTRY', description: 'Hashrate Market · alocação de capital', reference: id, createdAt: iso(now), contra: `market:${id}:principal` });
    await tx.run('INSERT INTO market_positions(id,scope,user_id,principal_cents,status,created_at,snapshot,is_demo) VALUES(?,?,?,?,?,?,?,?)',
      [id, String(user.scope), String(user.id), input.amountCents, 'ACTIVE', iso(now), JSON.stringify({ rateBps: params.marketRateBps, ceilingBps: params.marketCeilingBps, earlyFeeBps: params.marketEarlyRedemptionFeeBps, calculation: 'DEMO_SIMPLE_FLOOR', currency: 'USD', isDemo: Number(user.is_demo) === 1 }), Number(user.is_demo)]);
    await audit(tx, user, 'MARKET_ENTRY', id, { amountCents: input.amountCents, rateBps: params.marketRateBps, ceilingBps: params.marketCeilingBps, isDemo: Number(user.is_demo) === 1 }); return id;
  });
}

async function closeMarketPosition(tx: Executor, user: Row, position: Row, kind: 'EARLY' | 'CEILING', now: number) {
  const params = await businessParameters(tx, String(user.scope));
  const snapshot = JSON.parse(String(position.snapshot)) as { earlyFeeBps?: number };
  const principal = Number(position.principal_cents);
  const accrued = Number((await tx.get('SELECT COALESCE(SUM(amount_cents),0) AS total FROM market_accruals WHERE position_id=?', [String(position.id)]))?.total ?? 0);
  const base = kind === 'CEILING' ? principal : Math.max(0, principal - accrued);
  const feeBps = snapshot.earlyFeeBps ?? params.marketEarlyRedemptionFeeBps;
  const fee = kind === 'CEILING' ? 0 : applyBps(base, feeBps);
  const returned = base - fee;
  if (returned > 0) await postLedger(tx, { user, wallet: 'rescued', amount: returned, key: `${position.id}:return`, kind: 'MARKET_PRINCIPAL_RETURN', description: kind === 'CEILING' ? 'Devolução do capital pelo teto do Market' : 'Resgate antecipado do Market', reference: String(position.id), createdAt: iso(now) });
  await tx.run("UPDATE market_positions SET status='CLOSED',closed_at=?,closed_reason=?,returned_cents=? WHERE id=? AND status='ACTIVE'", [iso(now), kind, returned, String(position.id)]);
  await tx.run('INSERT INTO market_redemptions(id,position_id,kind,principal_cents,earnings_cents,base_cents,fee_cents,returned_cents,requested_at,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    [uid('redemption'), String(position.id), kind, principal, accrued, base, fee, returned, iso(now), iso(now)]);
  await audit(tx, user, kind === 'CEILING' ? 'MARKET_CLOSED_AT_CEILING' : 'MARKET_EARLY_REDEMPTION', String(position.id), { principalCents: principal, earningsCents: accrued, baseCents: base, feeCents: fee, returnedCents: returned, deadlineAt: iso(now + params.marketReturnDeadlineHours * 3_600_000), isDemo: Number(user.is_demo) === 1 });
  return { kind, principalCents: principal, earningsCents: accrued, baseCents: base, feeCents: fee, returnedCents: returned };
}

/** Integral redemption only. Early exit deducts the earnings already credited to that
 * position and charges 5% over the positive remainder; the ceiling returns the full capital. */
export async function closeMarket(tx: Executor, user: Row, id: string, key: string, now = Date.now()) {
  return idempotent(tx, user, 'market-withdrawal', key, { id }, async () => {
    await requireFinancialRule(tx, user, 'market');
    const position = await tx.get('SELECT * FROM market_positions WHERE id=? AND user_id=?', [id, String(user.id)]);
    if (!position) reject(404, 'POSITION_NOT_FOUND', 'Posição não encontrada.');
    if (position.status !== 'ACTIVE') reject(409, 'POSITION_CLOSED', 'Esta posição já foi encerrada.');
    await processMarketAccruals(tx, user, now);
    const fresh = await tx.get('SELECT * FROM market_positions WHERE id=?', [id]);
    if (fresh?.status !== 'ACTIVE') return id;
    await closeMarketPosition(tx, user, fresh, 'EARLY', now);
    return id;
  });
}

export async function reconcilePayment(tx: Executor, admin: Row, id: string, input: { status: string; reference?: string }, now = Date.now()) {
  const payment = await tx.get('SELECT * FROM payments WHERE id=? AND scope=?', [id, String(admin.scope)]);
  if (!payment) reject(404, 'PAYMENT_NOT_FOUND', 'Pagamento não encontrado.');
  await tx.lockUser(String(payment.user_id));
  const current = await tx.get('SELECT * FROM payments WHERE id=?', [id]);
  if (current!.status === input.status) return;
  const transitions: Record<string, string[]> = { PENDING: ['PROCESSING', 'REVIEW_REQUIRED', 'PAID', 'REJECTED'], PROCESSING: ['REVIEW_REQUIRED', 'PAID', 'REJECTED'], REVIEW_REQUIRED: ['PAID', 'REJECTED'] };
  if (!transitions[String(current!.status)]?.includes(input.status)) reject(409, 'INVALID_PAYMENT_TRANSITION', 'Transição incompatível com o estado financeiro atual.');
  if (Number(current!.is_demo) !== 1 && String(current!.provider) !== 'MANUAL_PAYOUT' && input.status !== 'REVIEW_REQUIRED') reject(409, 'PROVIDER_EVIDENCE_REQUIRED', 'A conciliação financeira real exige evidência autenticada do provedor de pagamento.');
  if (input.status === 'PAID' && !input.reference) reject(422, 'REFERENCE_REQUIRED', 'Informe a referência de conciliação.');
  if (input.status === 'REJECTED') {
    if (current!.type !== 'WITHDRAWAL') reject(409, 'INVALID_PAYMENT_TRANSITION', 'Estorno reservado apenas para saque confirmado como recusado.');
    const owner = await tx.get('SELECT * FROM users WHERE id=?', [String(current!.user_id)]);
    await postLedger(tx, { user: owner!, wallet: current!.wallet as WalletId, amount: Number(current!.amount_cents), key: `${id}:refund`, kind: 'WITHDRAWAL_REFUND', description: 'Reserva devolvida após recusa confirmada', reference: id, createdAt: iso(now) });
  }
  await tx.run('UPDATE payments SET status=?,external_reference=?,updated_at=? WHERE id=?', [input.status, Number(current!.is_demo) === 1 ? input.reference ?? null : current!.external_reference as string | null, iso(now), id]);
  await tx.run('INSERT INTO payment_events(id,payment_id,event_key,state,description,created_at) VALUES(?,?,?,?,?,?)',
    [uid('payment_event'), id, `${id}:${input.status}`, input.status, input.reference ?? 'Revisão da operação', iso(now)]);
  await audit(tx, admin, 'PAYMENT_RECONCILED', id, { previous: String(current!.status), status: input.status, reference: input.reference ?? null, isDemo: Number(current!.is_demo) === 1 });
}
