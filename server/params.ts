import type { Executor, Row } from './database.ts';
import { audit, iso, reject, uid } from './domain.ts';

/** Commercial parameters approved by the consolidated scope (sections 08, 14, 15, 16, 22C).
 * Every one of them is editable in the administrative panel; the values below are the
 * documented defaults used when no administrative change was published yet. */
export interface BusinessParameters {
  withdrawalMinimumCents: number;
  withdrawalFeeBps: number;
  withdrawalDeadlineHours: number;
  autoRetentionBps: number;
  miningCeilingBps: number;
  profitSharingMinBps: number;
  profitSharingMaxBps: number;
  marketMinimumCents: number;
  marketRateBps: number;
  marketCeilingBps: number;
  marketEarlyRedemptionFeeBps: number;
  marketReturnDeadlineHours: number;
}

export const DEFAULT_PARAMETERS: BusinessParameters = {
  withdrawalMinimumCents: 400,
  withdrawalFeeBps: 1000,
  withdrawalDeadlineHours: 24,
  autoRetentionBps: 2000,
  miningCeilingBps: 50000,
  profitSharingMinBps: 90,
  profitSharingMaxBps: 110,
  marketMinimumCents: 2500,
  marketRateBps: 40,
  marketCeilingBps: 20000,
  marketEarlyRedemptionFeeBps: 500,
  marketReturnDeadlineHours: 48,
};

export const PARAMETER_BOUNDS: Record<keyof BusinessParameters, { min: number; max: number; label: string; unit: 'CENTS' | 'BPS' | 'HOURS' }> = {
  withdrawalMinimumCents: { min: 100, max: 10_000_000, label: 'Mínimo de saque por carteira', unit: 'CENTS' },
  withdrawalFeeBps: { min: 0, max: 5000, label: 'Taxa de saque', unit: 'BPS' },
  withdrawalDeadlineHours: { min: 1, max: 240, label: 'Prazo de saque', unit: 'HOURS' },
  autoRetentionBps: { min: 0, max: 5000, label: 'Retenção do acionamento automático', unit: 'BPS' },
  miningCeilingBps: { min: 10000, max: 100000, label: 'Teto individual da máquina', unit: 'BPS' },
  profitSharingMinBps: { min: 1, max: 1000, label: 'Profit Sharing mínimo', unit: 'BPS' },
  profitSharingMaxBps: { min: 1, max: 1000, label: 'Profit Sharing máximo', unit: 'BPS' },
  marketMinimumCents: { min: 100, max: 100_000_000, label: 'Entrada mínima do Market', unit: 'CENTS' },
  marketRateBps: { min: 1, max: 2000, label: 'Rendimento do Market por ciclo', unit: 'BPS' },
  marketCeilingBps: { min: 100, max: 100000, label: 'Teto do Market', unit: 'BPS' },
  marketEarlyRedemptionFeeBps: { min: 0, max: 5000, label: 'Taxa do resgate antecipado', unit: 'BPS' },
  marketReturnDeadlineHours: { min: 1, max: 240, label: 'Prazo de devolução do capital', unit: 'HOURS' },
};

export const PARAMETER_KEYS = Object.keys(DEFAULT_PARAMETERS) as (keyof BusinessParameters)[];

export async function businessParameters(tx: Executor, scope: string): Promise<BusinessParameters> {
  const rows = await tx.all('SELECT key,value FROM system_parameters WHERE scope = ?', [scope]);
  const result = { ...DEFAULT_PARAMETERS };
  for (const row of rows) {
    const key = String(row.key) as keyof BusinessParameters;
    if (!(key in result)) continue;
    const value = Number(row.value);
    if (Number.isSafeInteger(value) && value >= 0) result[key] = value;
  }
  return result;
}

export async function updateParameters(tx: Executor, actor: Row, input: Partial<BusinessParameters>, reason: string, now = Date.now()) {
  const entries = Object.entries(input) as [keyof BusinessParameters, number][];
  if (!entries.length) reject(422, 'VALIDATION_ERROR', 'Informe ao menos um parâmetro.');
  if (reason.trim().length < 8) reject(422, 'REASON_REQUIRED', 'Descreva o motivo da alteração.');
  const scope = String(actor.scope);
  const current = await businessParameters(tx, scope);
  const next = { ...current };
  for (const [key, value] of entries) {
    const bounds = PARAMETER_BOUNDS[key];
    if (!bounds) reject(422, 'INVALID_PARAMETER', 'Parâmetro desconhecido.');
    if (!Number.isSafeInteger(value) || value < bounds.min || value > bounds.max) reject(422, 'INVALID_PARAMETER', `${bounds.label} fora dos limites permitidos.`);
    next[key] = value;
  }
  if (next.profitSharingMinBps > next.profitSharingMaxBps) reject(422, 'INVALID_PARAMETER', 'O mínimo de Profit Sharing não pode superar o máximo.');
  for (const [key, value] of entries) {
    const previous = current[key];
    if (previous === value) continue;
    await tx.run(`INSERT INTO system_parameters(scope,key,value,updated_at,actor_id) VALUES(?,?,?,?,?)
      ON CONFLICT(scope,key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at, actor_id=excluded.actor_id`,
      [scope, key, String(value), iso(now), String(actor.id)]);
    await tx.run('INSERT INTO parameter_history(id,scope,key,previous,next,actor_id,reason,created_at) VALUES(?,?,?,?,?,?,?,?)',
      [uid('parameter'), scope, key, String(previous), String(value), String(actor.id), reason.trim(), iso(now)]);
  }
  await audit(tx, actor, 'BUSINESS_PARAMETERS_UPDATED', scope, { changes: Object.fromEntries(entries), previous: current, next, reason: reason.trim() }, scope);
  return next;
}
