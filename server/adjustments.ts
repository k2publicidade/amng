import type { Executor, Row } from './database.ts';
import { audit, balance, iso, postLedger, reject, uid } from './domain.ts';
import type { WalletId } from '../shared/types.ts';

export interface AdjustmentInput {
  userId: string; wallet: WalletId; direction: 'CREDIT' | 'DEBIT'; amountCents: number;
  reason: string; evidence?: string;
}

/** Section 22B: an administrative adjustment is a new, identified ledger entry with reason,
 * operator and previous balance. It never imitates a real deposit, mining or a payment, and it
 * does not touch the mining ceiling counters. */
export async function adjustBalance(tx: Executor, admin: Row, input: AdjustmentInput, now = Date.now()) {
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) reject(422, 'INVALID_AMOUNT', 'Informe um valor válido em centavos.');
  const reason = input.reason.trim();
  if (reason.length < 8) reject(422, 'REASON_REQUIRED', 'Descreva o motivo do ajuste.');
  if (!['deposit', 'rescued', 'earnings', 'affiliate'].includes(input.wallet)) reject(422, 'INVALID_WALLET', 'Carteira inválida.');
  const target = await tx.get('SELECT * FROM users WHERE id=? AND scope=?', [input.userId, String(admin.scope)]);
  if (!target) reject(404, 'USER_NOT_FOUND', 'Participante não encontrado.');
  await tx.lockUser(String(target.id));
  const amount = input.direction === 'DEBIT' ? -input.amountCents : input.amountCents;
  const before = await balance(tx, String(target.id), input.wallet);
  const id = uid('entry');
  await postLedger(tx, {
    user: target, wallet: input.wallet, amount, key: `adjustment:${id}`, kind: 'ADMIN_ADJUSTMENT',
    description: `Ajuste administrativo · ${reason}`, reference: id, createdAt: iso(now), contra: `admin:${String(admin.id)}:adjustment`,
  });
  const after = await balance(tx, String(target.id), input.wallet);
  await audit(tx, admin, 'BALANCE_ADJUSTED', String(target.id), {
    wallet: input.wallet, direction: input.direction, amountCents: input.amountCents, reason,
    evidence: input.evidence?.trim() || null, previousCents: before, nextCents: after, entryId: id,
    miningCeilingUnaffected: true, isDemo: Number(admin.is_demo) === 1,
  });
  return { id, wallet: input.wallet, previousCents: before, nextCents: after, amountCents: amount };
}
