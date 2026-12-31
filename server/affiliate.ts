import type { Executor, Row } from './database.ts';
import { COMMISSIONS } from './catalog.ts';
import { applyBps, audit, iso, postLedger, reject, uid } from './domain.ts';

export const AFFILIATE_VERSION = 'AMNG-2026-12-29-AFFILIATE';

const nominalOf = (contract: Row) => Number(contract.nominal_cents ?? contract.principal_cents);

/** A recipient must be active in the network at the moment of the event: an active main
 * contract, an active Hashrate Market position or a special cycle. A contract bought with
 * rescued balance still enables its holder to receive from other eligible purchases. */
async function recipientActive(tx: Executor, scope: string, userId: string, now: number) {
  const contract = await tx.get("SELECT id FROM contracts WHERE user_id=? AND scope=? AND started_at<=? AND (expires_at>? OR (closed_reason='CEILING' AND expires_at>?)) AND status IN ('ACTIVE','COMPLETED') LIMIT 1",
    [userId, scope, iso(now), iso(now), iso(now)]);
  if (contract) return true;
  const market = await tx.get("SELECT id FROM market_positions WHERE user_id=? AND scope=? AND status='ACTIVE' LIMIT 1", [userId, scope]);
  return !!market;
}

/** Commission table of section 13: 21% on the first eligible purchase of the account and 11%
 * on the following ones, in up to seven levels, without compression. The base is the nominal
 * value of the plan even when a coupon reduces the amount paid. */
export async function distributeCommissions(tx: Executor, buyer: Row, contract: Row, now = Date.now()) {
  const scope = String(buyer.scope);
  const base = nominalOf(contract);
  const rescued = Number(contract.rescued_cents ?? 0);
  const eligiblePurchase = Number(contract.commission_eligible ?? 1) === 1 && rescued === 0;
  const earlier = await tx.get('SELECT COUNT(*) AS count FROM contracts WHERE user_id=? AND id<>? AND started_at<=? AND commission_eligible=1 AND COALESCE(rescued_cents,0)=0', [String(buyer.id), String(contract.id), iso(now)]);
  const first = Number(earlier?.count ?? 0) === 0;
  const seen = new Set<string>([String(buyer.id)]);
  let sponsorId = buyer.sponsor_id ? String(buyer.sponsor_id) : null;
  const results: { level: number; recipientId: string; amountCents: number | null; status: string; reason: string | null }[] = [];
  for (let level = 1; level <= 7 && sponsorId; level++) {
    if (seen.has(sponsorId)) reject(409, 'SPONSOR_CYCLE', 'A rede contém um vínculo circular e exige revisão.');
    seen.add(sponsorId);
    const recipient = await tx.get('SELECT * FROM users WHERE id=? AND scope=?', [sponsorId, scope]);
    if (!recipient) break;
    const config = COMMISSIONS[level - 1];
    const bps = first ? config.firstBps : config.recurringBps;
    let status = 'CONFIRMED'; let reason: string | null = null; let amount: number | null = 0;
    if (!eligiblePurchase) { status = 'NOT_ELIGIBLE'; reason = 'RESCUED_PURCHASE'; amount = 0; }
    else if (bps === null) { status = 'PENDING_RATE'; reason = 'RATE_NOT_DEFINED'; amount = null; }
    else if (Number(recipient.blocked) !== 0 || !await recipientActive(tx, scope, sponsorId, now)) { status = 'INELIGIBLE'; reason = 'NO_ACTIVE_ACTIVITY'; amount = 0; }
    else amount = applyBps(base, bps);
    const existing = await tx.get('SELECT id FROM affiliate_commissions WHERE contract_id=? AND level=?', [String(contract.id), level]);
    if (!existing) {
      const id = uid('commission');
      await tx.run('INSERT INTO affiliate_commissions(id,scope,contract_id,buyer_id,recipient_id,level,rate_bps,base_cents,amount_cents,status,snapshot,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
        [id, scope, String(contract.id), String(buyer.id), sponsorId, level, bps, base, amount, status,
          JSON.stringify({ version: AFFILIATE_VERSION, firstEligiblePurchase: first, compression: false, base: 'NOMINAL_PRICE', eligibility: 'ACTIVE_ACTIVITY', reason, commissionEligiblePurchase: eligiblePurchase, isDemo: Number(buyer.is_demo) === 1 }), iso(now)]);
      if (amount) {
        await postLedger(tx, { user: recipient, wallet: 'affiliate', amount, key: `${contract.id}:commission:${level}`, kind: 'AFFILIATE_COMMISSION', description: `Comissão N${level} · ${first ? 'primeira compra elegível' : 'recompra elegível'}`, reference: String(contract.id), createdAt: iso(now), contra: 'operation:commission-funding' });
      }
    }
    results.push({ level, recipientId: sponsorId, amountCents: amount, status, reason });
    sponsorId = recipient.sponsor_id ? String(recipient.sponsor_id) : null;
  }
  await audit(tx, buyer, eligiblePurchase ? 'COMMISSIONS_DISTRIBUTED' : 'COMMISSIONS_BLOCKED', String(contract.id), { firstEligiblePurchase: first, baseCents: base, levels: results.length, rescuedCents: rescued });
  return results;
}
export const distributeDemoCommissions = distributeCommissions;

export async function reverseCommissions(tx: Executor, actor: Row, contractId: string, reason: string, now = Date.now()) {
  const commissions = await tx.all("SELECT * FROM affiliate_commissions WHERE contract_id=? AND scope=? AND status='CONFIRMED'", [contractId, String(actor.scope)]);
  for (const commission of commissions) {
    if (await tx.get('SELECT id FROM commission_reversals WHERE commission_id=?', [String(commission.id)])) continue;
    const recipient = await tx.get('SELECT * FROM users WHERE id=?', [String(commission.recipient_id)]);
    await tx.lockUser(String(recipient!.id));
    if (Number(commission.amount_cents) > 0) await postLedger(tx, { user: recipient!, wallet: 'affiliate', amount: -Number(commission.amount_cents), key: `${commission.id}:reversal`, kind: 'AFFILIATE_REVERSAL', description: 'Estorno de comissão', reference: contractId, createdAt: iso(now) });
    await tx.run('INSERT INTO commission_reversals(id,commission_id,reason,created_at) VALUES(?,?,?,?)', [uid('commission_reversal'), String(commission.id), reason, iso(now)]);
  }
  await audit(tx, actor, 'COMMISSION_REVERSAL', contractId, { reason, events: commissions.length });
}
export const reverseDemoCommissions = reverseCommissions;
