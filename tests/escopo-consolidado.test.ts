import test from 'node:test';
import assert from 'node:assert/strict';
import { PLANS } from '../server/catalog.ts';
import { applyBps, balance, DAY, DomainError, iso, postLedger, uid } from '../server/domain.ts';
import { activate, closeMarket, openMarket, processDue, purchase, setActivationMode, withdrawal } from '../server/finance.ts';
import { adjustBalance } from '../server/adjustments.ts';
import { closeCareer, measureCareer } from '../server/career.ts';
import { businessParameters, updateParameters } from '../server/params.ts';
import { database, demoUser, fund } from './helpers.ts';
import type { Executor, Row } from '../server/database.ts';
import type { PlanSnapshot } from '../server/fixtures.ts';

const HOUR = 3_600_000;
const plan = (id: string) => PLANS.find(item => item.id === id)!;

/** A contract written directly with the official snapshot shape. */
async function contract(tx: Executor, user: Row, planId: string, options: { starts: number; days?: number; rescuedCents?: number; eligible?: boolean }): Promise<Row> {
  const item = plan(planId);
  const rescued = options.rescuedCents ?? 0;
  const eligible = options.eligible ?? rescued === 0;
  const id = uid('test_contract');
  const snapshot: PlanSnapshot = { plan: item, version: 1, currency: 'USD', termsVersion: 'AMNG-2026-12-29', calculation: 'DEMO_SIMPLE_FLOOR', principalReturn: 'NOT_DEFINED', profitSharingBps: 100, isDemo: true, nominalCents: item.priceCents, commissionEligible: eligible };
  await tx.run('INSERT INTO contracts(id,scope,user_id,plan_id,principal_cents,snapshot,status,started_at,expires_at,purchased_key,is_demo,nominal_cents,rescued_cents,mode,commission_eligible) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [id, String(user.scope), String(user.id), planId, item.priceCents - rescued, JSON.stringify(snapshot), 'ACTIVE', iso(options.starts), iso(options.starts + (options.days ?? 130) * DAY), `${id}:purchase`, Number(user.is_demo), item.priceCents, rescued, 'MANUAL', eligible ? 1 : 0]);
  return (await tx.get('SELECT * FROM contracts WHERE id=?', [id]))!;
}

test('a manual purchase waits for the click and the 130-day term starts at the purchase', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 2500));
  const now = Date.UTC(2026, 0, 1, 12);
  const id = await db.transaction(tx => purchase(tx, user, { planId: 'sc', idempotencyKey: 'manual-purchase-01' }, now));
  const stored = await db.get('SELECT * FROM contracts WHERE id=?', [id]);
  assert.equal(String(stored?.started_at), iso(now));
  assert.equal(String(stored?.expires_at), iso(now + 130 * DAY));
  assert.equal(String(stored?.mode), 'MANUAL');
  assert.equal((await db.get('SELECT COUNT(*) AS total FROM mining_cycles WHERE contract_id=?', [id]))?.total, 0);
  assert.equal(await balance(db, String(user.id), 'earnings'), 0);
});

test('a cycle credits only when 24 hours complete and the partial production cannot be withdrawn', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 2500));
  const now = Date.UTC(2026, 0, 1, 12);
  const id = await db.transaction(tx => purchase(tx, user, { planId: 'sc', idempotencyKey: 'manual-cycle-01' }, now));
  await db.transaction(tx => activate(tx, user, id, now));
  await db.transaction(tx => processDue(tx, user, now + 12 * HOUR));
  assert.equal(await balance(db, String(user.id), 'earnings'), 0);
  await assert.rejects(db.transaction(tx => withdrawal(tx, user, { wallet: 'earnings', amountCents: 400, idempotencyKey: 'partial-withdrawal' })));
  await db.transaction(tx => processDue(tx, user, now + DAY));
  // Mining 0,70% of the US$ 25 nominal (17 cents) plus Profit Sharing 1% (25 cents), in separate entries.
  assert.equal(await balance(db, String(user.id), 'earnings'), 42);
  const kinds = await db.all("SELECT kind,amount_cents FROM ledger_entries WHERE reference=? AND kind IN ('MINING_INCOME','PROFIT_SHARING') ORDER BY kind", [id]);
  assert.deepEqual(kinds.map(row => [row.kind, Number(row.amount_cents)]), [['MINING_INCOME', 17], ['PROFIT_SHARING', 25]]);
});

test('automatic activation keeps 20% of the mining only and pays Profit Sharing in full', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 60000));
  const now = Date.UTC(2026, 0, 1, 12);
  const id = await db.transaction(tx => purchase(tx, user, { planId: 'alph', idempotencyKey: 'auto-cycle-01' }, now));
  await db.transaction(tx => setActivationMode(tx, user, id, 'AUTO', now));
  const cycle = await db.get('SELECT * FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number DESC LIMIT 1', [id]);
  assert.equal(String(cycle?.mode), 'AUTO');
  assert.equal(Number(cycle?.retention_bps), 2000);
  await db.transaction(tx => processDue(tx, user, now + DAY));
  // ALPH: 0,86% of US$ 600 = US$ 5,16. Automatic keeps 20% (US$ 1,04) and credits US$ 4,12. Profit Sharing 1% = US$ 6,00.
  const mining = await db.get("SELECT amount_cents,retention_cents FROM ledger_entries l JOIN mining_cycles c ON c.id=? WHERE l.kind='MINING_INCOME' AND l.reference=?", [String(cycle?.id), id]);
  assert.equal(Number(mining?.amount_cents), 412);
  const settlement = await db.get('SELECT earned_cents,retention_cents,sharing_cents FROM mining_cycles WHERE id=?', [String(cycle?.id)]);
  assert.equal(Number(settlement?.earned_cents), 412);
  assert.equal(Number(settlement?.retention_cents), 104);
  assert.equal(Number(settlement?.sharing_cents), 600);
  assert.equal(await balance(db, String(user.id), 'earnings'), 412 + 600);
});

test('the automatic mode chains the next cycle without any browser and the next cycle starts at the end of the previous one', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 2500));
  const now = Date.UTC(2026, 0, 1, 12);
  const id = await db.transaction(tx => purchase(tx, user, { planId: 'sc', idempotencyKey: 'auto-chain-01' }, now));
  await db.transaction(tx => setActivationMode(tx, user, id, 'AUTO', now));
  await db.transaction(tx => processDue(tx, user, now + 3 * DAY));
  const cycles = await db.all('SELECT cycle_number,starts_at,ends_at,settled_at FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number', [id]);
  assert.equal(cycles.length, 4);
  assert.equal(String(cycles[1].starts_at), String(cycles[0].ends_at));
  assert.equal(cycles.filter(cycle => cycle.settled_at).length, 3);
  assert.equal(await balance(db, String(user.id), 'earnings'), 3 * (applyBps(applyBps(2500, 70), 8000) + applyBps(2500, 100)));
});

test('a paused automatic machine keeps its cycle frozen and does not start a new one', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 2500));
  const now = Date.UTC(2026, 0, 1, 12);
  const id = await db.transaction(tx => purchase(tx, user, { planId: 'sc', idempotencyKey: 'auto-pause-01' }, now));
  await db.transaction(tx => setActivationMode(tx, user, id, 'AUTO', now));
  const { pauseCycle } = await import('../server/finance.ts');
  await db.transaction(tx => pauseCycle(tx, user, id, now + 6 * HOUR));
  await db.transaction(tx => processDue(tx, user, now + 5 * DAY));
  const cycles = await db.all('SELECT * FROM mining_cycles WHERE contract_id=?', [id]);
  assert.equal(cycles.length, 1);
  assert.equal(await balance(db, String(user.id), 'earnings'), 0);
});

test('the scheduled Profit Sharing rate is frozen at the start of the cycle and a gap repeats the previous rate', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  const scope = String(user.scope);
  await db.run('INSERT INTO profit_sharing_rates(id,scope,date,rate_bps,actor_id,source,created_at) VALUES(?,?,?,?,?,?,?)', [uid('rate'), scope, '2026-01-05', 90, String(user.id), 'ADMIN_SCHEDULE', iso()]);
  await db.run('INSERT INTO profit_sharing_rates(id,scope,date,rate_bps,actor_id,source,created_at) VALUES(?,?,?,?,?,?,?)', [uid('rate'), scope, '2026-01-12', 110, String(user.id), 'ADMIN_SCHEDULE', iso()]);
  const first = Date.UTC(2026, 0, 10, 15);
  const item = await db.transaction(tx => contract(tx, user, 'sc', { starts: first }));
  await db.transaction(tx => activate(tx, user, String(item.id), first));
  const cycleOne = await db.get('SELECT * FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number DESC LIMIT 1', [String(item.id)]);
  assert.equal(Number(cycleOne?.sharing_bps), 90);
  await db.transaction(tx => processDue(tx, user, first + DAY));
  assert.equal(await balance(db, String(user.id), 'earnings'), applyBps(2500, 70) + applyBps(2500, 90));
  const second = Date.UTC(2026, 0, 12, 15);
  await db.transaction(tx => activate(tx, user, String(item.id), second));
  const cycleTwo = await db.get('SELECT * FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number DESC LIMIT 1', [String(item.id)]);
  assert.equal(Number(cycleTwo?.sharing_bps), 110);
});

test('the last cycle started before the due date completes and no other cycle starts afterwards', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  const start = Date.UTC(2026, 0, 1);
  const item = await db.transaction(tx => contract(tx, user, 'sc', { starts: start, days: 1 }));
  const cycle = await db.transaction(tx => activate(tx, user, String(item.id), start + 23 * HOUR));
  const stored = await db.get('SELECT * FROM mining_cycles WHERE id=?', [cycle]);
  assert.equal(String(stored?.ends_at), iso(start + 47 * HOUR));
  await db.transaction(tx => processDue(tx, user, start + 46 * HOUR));
  assert.equal(await balance(db, String(user.id), 'earnings'), 0);
  await db.transaction(tx => processDue(tx, user, start + 47 * HOUR));
  assert.equal(await balance(db, String(user.id), 'earnings'), 17 + 25);
  const contractRow = await db.get('SELECT status FROM contracts WHERE id=?', [String(item.id)]);
  assert.equal(String(contractRow?.status), 'EXPIRED');
  await assert.rejects(db.transaction(tx => activate(tx, user, String(item.id), start + 48 * HOUR)), (error: unknown) => error instanceof DomainError && error.code === 'CONTRACT_EXPIRED');
});

test('an automatic machine stops at the 500% ceiling and the last credit receives only the remainder', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  const start = Date.UTC(2026, 0, 1);
  const item = await db.transaction(tx => contract(tx, user, 'sc', { starts: start }));
  const ceiling = 12500;
  await db.transaction(tx => postLedger(tx, { user, wallet: 'earnings', amount: ceiling - 5, key: `${item.id}:near-ceiling`, kind: 'MINING_INCOME', description: 'Produção acumulada', reference: String(item.id), createdAt: iso(start) }));
  await db.transaction(tx => activate(tx, user, String(item.id), start));
  await db.transaction(tx => processDue(tx, user, start + DAY));
  const stored = await db.get('SELECT status,closed_reason FROM contracts WHERE id=?', [String(item.id)]);
  assert.equal(String(stored?.status), 'COMPLETED');
  assert.equal(String(stored?.closed_reason), 'CEILING');
  assert.equal(await balance(db, String(user.id), 'earnings'), ceiling + applyBps(2500, 100));
  const cycle = await db.get('SELECT earned_cents FROM mining_cycles WHERE contract_id=? ORDER BY cycle_number DESC LIMIT 1', [String(item.id)]);
  assert.equal(Number(cycle?.earned_cents), 5);
});

test('the yield uses the nominal price even when a coupon lowers the amount paid', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.run('INSERT INTO coupons(id,scope,code,discount_bps,max_uses,expires_at,discount_type) VALUES(?,?,?,?,?,?,?)', [uid('coupon'), String(user.scope), 'HALF', 5000, 10, iso(Date.now() + 30 * DAY), 'PERCENT']);
  await db.transaction(tx => fund(tx, user, 2500));
  const now = Date.UTC(2026, 0, 1, 12);
  const id = await db.transaction(tx => purchase(tx, user, { planId: 'sc', couponCode: 'HALF', idempotencyKey: 'coupon-purchase-01' }, now));
  const stored = await db.get('SELECT principal_cents,nominal_cents FROM contracts WHERE id=?', [id]);
  assert.equal(Number(stored?.principal_cents), 1250);
  assert.equal(Number(stored?.nominal_cents), 2500);
  assert.equal(await balance(db, String(user.id), 'deposit'), 1250);
  await db.transaction(tx => activate(tx, user, id, now));
  await db.transaction(tx => processDue(tx, user, now + DAY));
  const mining = await db.get("SELECT amount_cents FROM ledger_entries WHERE reference=? AND kind='MINING_INCOME'", [id]);
  assert.equal(Number(mining?.amount_cents), 17);
});

test('a purchase with a rescued cent blocks commissions, career and Potência but keeps the holder enabled', async t => {
  const db = await database(); t.after(() => db.close());
  let parent!: Row; let buyer!: Row; let item!: string;
  const now = Date.UTC(2026, 0, 2, 12);
  await db.transaction(async tx => {
    parent = await demoUser(tx);
    await contract(tx, parent, 'sc', { starts: now - 10 * DAY });
    buyer = await demoUser(tx, String(parent.scope), parent);
    await postLedger(tx, { user: buyer, wallet: 'deposit', amount: 2000, key: `${buyer.id}:mixed-funding`, kind: 'DEMO_DEPOSIT', description: 'Saldo para compra', reference: 'TEST' });
    await postLedger(tx, { user: buyer, wallet: 'rescued', amount: 500, key: `${buyer.id}:mixed-rescued`, kind: 'MARKET_PRINCIPAL_RETURN', description: 'Saldo resgatado', reference: 'TEST' });
    item = await purchase(tx, buyer, { planId: 'sc', idempotencyKey: 'mixed-purchase-01', composition: { rescuedCents: 500 } }, now);
  });
  assert.equal(await balance(db, String(buyer.id), 'deposit'), 0);
  assert.equal(await balance(db, String(buyer.id), 'rescued'), 0);
  assert.equal(await balance(db, String(parent.id), 'affiliate'), 0);
  const commissions = await db.all('SELECT level,amount_cents,status FROM affiliate_commissions WHERE contract_id=? ORDER BY level', [item]);
  assert.equal(commissions.length, 1);
  assert.ok(commissions.every(row => Number(row.amount_cents) === 0 && String(row.status) === 'NOT_ELIGIBLE'));
  assert.equal((await db.get('SELECT COUNT(*) AS total FROM career_funding WHERE contract_id=?', [item]))?.total, 0);
  const stored = await db.get('SELECT commission_eligible,rescued_cents FROM contracts WHERE id=?', [item]);
  assert.equal(Number(stored?.commission_eligible), 0);
  assert.equal(Number(stored?.rescued_cents), 500);
  const career = await db.transaction(tx => measureCareer(tx, buyer, '2026-01'));
  assert.equal(career.power, 0);
  // The holder still receives from an eligible purchase made by someone in the network.
  await db.transaction(async tx => {
    const child = await demoUser(tx, String(buyer.scope), buyer);
    await postLedger(tx, { user: child, wallet: 'deposit', amount: 2500, key: `${child.id}:child-funding`, kind: 'DEMO_DEPOSIT', description: 'Saldo para compra', reference: 'TEST' });
    await purchase(tx, child, { planId: 'sc', idempotencyKey: 'child-purchase-01' }, now + DAY);
  });
  assert.equal(await balance(db, String(buyer.id), 'affiliate'), 200);
});

test('a single rescued cent blocks the whole bonus of the purchase', async t => {
  const db = await database(); t.after(() => db.close());
  let parent!: Row; let buyer!: Row; let item!: string;
  const now = Date.UTC(2026, 0, 2, 12);
  await db.transaction(async tx => {
    parent = await demoUser(tx);
    await contract(tx, parent, 'sc', { starts: now - 10 * DAY });
    buyer = await demoUser(tx, String(parent.scope), parent);
    await postLedger(tx, { user: buyer, wallet: 'deposit', amount: 2499, key: `${buyer.id}:one-cent-funding`, kind: 'DEMO_DEPOSIT', description: 'Saldo para compra', reference: 'TEST' });
    await postLedger(tx, { user: buyer, wallet: 'rescued', amount: 1, key: `${buyer.id}:one-cent-rescued`, kind: 'MARKET_PRINCIPAL_RETURN', description: 'Saldo resgatado', reference: 'TEST' });
    item = await purchase(tx, buyer, { planId: 'sc', idempotencyKey: 'one-cent-purchase', composition: { rescuedCents: 1 } }, now);
  });
  assert.equal(await balance(db, String(parent.id), 'affiliate'), 0);
  assert.equal((await db.get('SELECT COUNT(*) AS total FROM career_funding WHERE contract_id=?', [item]))?.total, 0);
  const eligible = await db.get('SELECT commission_eligible FROM contracts WHERE id=?', [item]);
  assert.equal(Number(eligible?.commission_eligible), 0);
});

test('a rescued purchase does not consume the first eligible purchase and the table moves 21% then 11%', async t => {
  const db = await database(); t.after(() => db.close());
  let parent!: Row; let buyer!: Row; let rescuedFirst!: string; let firstEligible!: string; let secondEligible!: string;
  const now = Date.UTC(2026, 0, 2, 12);
  await db.transaction(async tx => {
    parent = await demoUser(tx);
    await contract(tx, parent, 'sc', { starts: now - 10 * DAY });
    buyer = await demoUser(tx, String(parent.scope), parent);
    await postLedger(tx, { user: buyer, wallet: 'rescued', amount: 2500, key: `${buyer.id}:rescued-01`, kind: 'MARKET_PRINCIPAL_RETURN', description: 'Saldo resgatado', reference: 'TEST' });
    await postLedger(tx, { user: buyer, wallet: 'deposit', amount: 5000, key: `${buyer.id}:new-money-01`, kind: 'DEMO_DEPOSIT', description: 'Saldo para compra', reference: 'TEST' });
    rescuedFirst = await purchase(tx, buyer, { planId: 'sc', idempotencyKey: 'rescued-first-01', composition: { rescuedCents: 2500 } }, now);
    firstEligible = await purchase(tx, buyer, { planId: 'sc', idempotencyKey: 'eligible-first-01' }, now + HOUR);
    secondEligible = await purchase(tx, buyer, { planId: 'sc', idempotencyKey: 'eligible-second-01' }, now + 2 * HOUR);
  });
  const first = await db.get('SELECT rate_bps,amount_cents FROM affiliate_commissions WHERE contract_id=? AND level=1', [firstEligible]);
  assert.equal(Number(first?.rate_bps), 800);
  assert.equal(Number(first?.amount_cents), 200);
  const second = await db.get('SELECT rate_bps,amount_cents FROM affiliate_commissions WHERE contract_id=? AND level=1', [secondEligible]);
  assert.equal(Number(second?.rate_bps), 400);
  assert.equal(Number(second?.amount_cents), 100);
  assert.equal((await db.get('SELECT COUNT(*) AS total FROM affiliate_commissions WHERE contract_id=?', [rescuedFirst]))?.total, 1);
  assert.equal(await balance(db, String(parent.id), 'affiliate'), 300);
});

test('earnings cannot be used to buy; only withdrawal is offered for that wallet', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => postLedger(tx, { user, wallet: 'earnings', amount: 10000, key: 'earnings-only', kind: 'MINING_INCOME', description: 'Produção', reference: 'TEST' }));
  await assert.rejects(db.transaction(tx => purchase(tx, user, { planId: 'sc', idempotencyKey: 'earnings-purchase' })), (error: unknown) => error instanceof DomainError && error.code === 'INSUFFICIENT_BALANCE');
  await assert.rejects(db.transaction(tx => purchase(tx, user, { planId: 'sc', idempotencyKey: 'earnings-composition', composition: { rescuedCents: 2500 } })), (error: unknown) => error instanceof DomainError && error.code === 'INSUFFICIENT_BALANCE');
  const id = await db.transaction(tx => withdrawal(tx, user, { wallet: 'earnings', amountCents: 400, idempotencyKey: 'earnings-withdrawal' }));
  assert.ok(id);
});

test('market early redemption deducts the credited earnings and charges 5% over the remainder', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 10000));
  const now = Date.UTC(2026, 0, 1);
  const id = await db.transaction(tx => openMarket(tx, user, { amountCents: 10000, idempotencyKey: 'market-early-01' }, now));
  await db.transaction(tx => processDue(tx, user, now + 50 * DAY));
  assert.equal(await balance(db, String(user.id), 'earnings'), 2000);
  await db.transaction(tx => closeMarket(tx, user, id, 'market-early-close', now + 50 * DAY));
  // Capital 100,00 - 20,00 earned = base 80,00. Fee 5% = 4,00. Return 76,00 to the rescued balance.
  assert.equal(await balance(db, String(user.id), 'rescued'), 7600);
  const redemption = await db.get('SELECT kind,base_cents,fee_cents,returned_cents FROM market_redemptions WHERE position_id=?', [id]);
  assert.equal(String(redemption?.kind), 'EARLY');
  assert.equal(Number(redemption?.base_cents), 8000);
  assert.equal(Number(redemption?.fee_cents), 400);
  assert.equal(Number(redemption?.returned_cents), 7600);
  await assert.rejects(db.transaction(tx => closeMarket(tx, user, id, 'market-early-close-second', now + 51 * DAY)), (error: unknown) => error instanceof DomainError && error.code === 'POSITION_CLOSED');
});

test('market early redemption never creates a debt when earnings reach the capital', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 10000));
  const now = Date.UTC(2026, 0, 1);
  const id = await db.transaction(tx => openMarket(tx, user, { amountCents: 10000, idempotencyKey: 'market-zero-01' }, now));
  await db.transaction(tx => processDue(tx, user, now + 300 * DAY));
  assert.equal(await balance(db, String(user.id), 'earnings'), 12000);
  await db.transaction(tx => closeMarket(tx, user, id, 'market-zero-close', now + 300 * DAY));
  assert.equal(await balance(db, String(user.id), 'rescued'), 0);
  const redemption = await db.get('SELECT base_cents,fee_cents,returned_cents FROM market_redemptions WHERE position_id=?', [id]);
  assert.equal(Number(redemption?.base_cents), 0);
  assert.equal(Number(redemption?.fee_cents), 0);
  assert.equal(Number(redemption?.returned_cents), 0);
});

test('market closes at the 200% ceiling and returns the whole capital without the 5% fee', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 10000));
  const now = Date.UTC(2026, 0, 1);
  const id = await db.transaction(tx => openMarket(tx, user, { amountCents: 10000, idempotencyKey: 'market-ceiling-01' }, now));
  await db.transaction(tx => processDue(tx, user, now + 500 * DAY));
  assert.equal(await balance(db, String(user.id), 'earnings'), 20000);
  assert.equal(await balance(db, String(user.id), 'rescued'), 10000);
  const position = await db.get('SELECT status,closed_reason,returned_cents FROM market_positions WHERE id=?', [id]);
  assert.equal(String(position?.status), 'CLOSED');
  assert.equal(String(position?.closed_reason), 'CEILING');
  assert.equal(Number(position?.returned_cents), 10000);
  const redemption = await db.get('SELECT kind,fee_cents,returned_cents FROM market_redemptions WHERE position_id=?', [id]);
  assert.equal(String(redemption?.kind), 'CEILING');
  assert.equal(Number(redemption?.fee_cents), 0);
  assert.equal(Number(redemption?.returned_cents), 10000);
});

test('an incomplete market cycle earns nothing when the redemption happens before 24 hours', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 10000));
  const now = Date.UTC(2026, 0, 1);
  const id = await db.transaction(tx => openMarket(tx, user, { amountCents: 10000, idempotencyKey: 'market-partial-01' }, now));
  await db.transaction(tx => closeMarket(tx, user, id, 'market-partial-close', now + 23 * HOUR));
  assert.equal(await balance(db, String(user.id), 'earnings'), 0);
  assert.equal(await balance(db, String(user.id), 'rescued'), 9500);
  assert.equal((await db.get('SELECT COUNT(*) AS total FROM market_accruals WHERE position_id=?', [id]))?.total, 0);
});

test('the market minimum, the withdrawal minimum and the fee come from the administrative parameters', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  await db.transaction(tx => fund(tx, user, 50000));
  await assert.rejects(db.transaction(tx => openMarket(tx, user, { amountCents: 2499, idempotencyKey: 'market-minimum' })), (error: unknown) => error instanceof DomainError && error.code === 'MARKET_MINIMUM');
  const admin = user;
  await db.transaction(tx => updateParameters(tx, admin, { withdrawalMinimumCents: 1000, withdrawalFeeBps: 500 }, 'Revisão administrativa do teste'));
  const parameters = await db.transaction(tx => businessParameters(tx, String(user.scope)));
  assert.equal(parameters.withdrawalMinimumCents, 1000);
  await db.transaction(tx => postLedger(tx, { user, wallet: 'earnings', amount: 5000, key: 'parameter-earnings', kind: 'MINING_INCOME', description: 'Produção', reference: 'TEST' }));
  await assert.rejects(db.transaction(tx => withdrawal(tx, user, { wallet: 'earnings', amountCents: 900, idempotencyKey: 'parameter-minimum' })), (error: unknown) => error instanceof DomainError && error.code === 'WITHDRAWAL_MINIMUM');
  const id = await db.transaction(tx => withdrawal(tx, user, { wallet: 'earnings', amountCents: 1000, idempotencyKey: 'parameter-fee' }));
  const payment = await db.get('SELECT fee_cents,net_cents FROM payments WHERE id=?', [id]);
  assert.equal(Number(payment?.fee_cents), 50);
  assert.equal(Number(payment?.net_cents), 950);
});

test('the administrative adjustment is a new identified entry and never changes the mining ceiling', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  const now = Date.UTC(2026, 0, 1);
  const item = await db.transaction(tx => contract(tx, user, 'sc', { starts: now }));
  await db.transaction(tx => activate(tx, user, String(item.id), now));
  await db.transaction(tx => processDue(tx, user, now + DAY));
  const before = await balance(db, String(user.id), 'earnings');
  await db.transaction(tx => adjustBalance(tx, user, { userId: String(user.id), wallet: 'earnings', direction: 'CREDIT', amountCents: 1000, reason: 'Correção aprovada pela operação' }));
  assert.equal(await balance(db, String(user.id), 'earnings'), before + 1000);
  const adjustment = await db.get("SELECT kind,description FROM ledger_entries WHERE user_id=? AND kind='ADMIN_ADJUSTMENT'", [String(user.id)]);
  assert.ok(adjustment);
  assert.ok(!String(adjustment?.description).toLowerCase().includes('depósito'));
  const mining = await db.get("SELECT COALESCE(SUM(amount_cents),0) AS total FROM ledger_entries WHERE reference=? AND kind='MINING_INCOME'", [String(item.id)]);
  assert.equal(Number(mining?.total), 17);
  const original = await db.get("SELECT COUNT(*) AS total FROM ledger_entries WHERE reference=? AND kind='MINING_INCOME'", [String(item.id)]);
  assert.equal(Number(original?.total), 1);
  await assert.rejects(db.transaction(tx => adjustBalance(tx, user, { userId: String(user.id), wallet: 'earnings', direction: 'DEBIT', amountCents: 999999, reason: 'Tentativa de saldo negativo' })));
});

test('career closes only after the period ends and sums only eligible contracts', async t => {
  const db = await database(); t.after(() => db.close());
  const user = await db.transaction(tx => demoUser(tx));
  const start = Date.UTC(2026, 0, 1);
  await db.transaction(async tx => { await contract(tx, user, 'btc', { starts: start }); });
  await db.transaction(async tx => { await contract(tx, user, 'btc', { starts: start, rescuedCents: 1000, eligible: false }); });
  const measure = await db.transaction(tx => measureCareer(tx, user, '2026-01'));
  assert.equal(measure.power, 36);
  await assert.rejects(db.transaction(tx => closeCareer(tx, user, '2030-01', start)), (error: unknown) => error instanceof DomainError && error.code === 'PERIOD_OPEN');
});
