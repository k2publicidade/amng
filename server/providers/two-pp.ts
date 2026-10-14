import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { DomainError, reject } from '../domain.ts';

// Contract: https://2pp.online/dashboard/integration (consulted 2026-10-13).
// No idempotency or authenticated lookup endpoint is documented. Never retry POSTs.
export type ProviderState = 'NOT_CONFIGURED' | 'CONTRACT_PENDING' | 'READY';
export type PixKeyType = 'cpf' | 'cnpj' | 'email' | 'phone' | 'evp';
export interface PaymentCommand {
  amountCents: number; currency: 'BRL'; webhookUrl: string; customerDocument: string;
  customerName: string; customerEmail: string; pixKey?: string; pixKeyType?: PixKeyType;
}
export interface ProviderPayment {
  externalId: string; state: 'PENDING' | 'CONFIRMED' | 'FAILED';
  amountCents?: number; netCents?: number; qrCode?: string; type?: 'PAY_IN' | 'PAY_OUT';
}
export interface ProviderEvent extends ProviderPayment { eventKey: string; amountCents: number; netCents: number; }
export interface PaymentProvider {
  name: '2PP'; state: ProviderState;
  createDeposit(command: PaymentCommand): Promise<ProviderPayment>;
  sendWithdrawal(command: PaymentCommand): Promise<ProviderPayment>;
  verifyWebhook(rawBody: Uint8Array, headers: Record<string, string>): Promise<ProviderEvent>;
}
export class ProviderRequestError extends DomainError {
  constructor(public uncertain: boolean, public providerStatus?: number) {
    super(502, uncertain ? 'PAYMENT_REVIEW_REQUIRED' : 'PROVIDER_REJECTED', uncertain
      ? 'A resposta da 2PP não foi confirmada. A operação está em revisão e não será reenviada.'
      : 'A 2PP recusou a solicitação. Confira os dados ou as permissões da conta.');
  }
}
export function decimalCents(value: unknown): number {
  const text = String(value);
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(text)) reject(422, 'PROVIDER_INVALID_AMOUNT', 'Valor monetário inválido na resposta da 2PP.');
  const [units, fraction = ''] = text.split('.');
  const amount = Number(BigInt(units) * 100n + BigInt(fraction.padEnd(2, '0')));
  if (!Number.isSafeInteger(amount)) reject(422, 'PROVIDER_INVALID_AMOUNT', 'Valor monetário inválido na resposta da 2PP.');
  return amount;
}
const responseSchema = z.object({data: z.object({
  transactionId: z.string().min(1).max(160), status: z.enum(['PENDING', 'COMPLETED', 'FAILED']),
  qrCode: z.string().min(1).max(8192).optional(), amount: z.union([z.number(), z.string()]).optional(),
  netAmount: z.union([z.number(), z.string()]).optional(), type: z.enum(['PAY_IN', 'PAY_OUT']).optional(),
  paymentMethod: z.string().optional(),
})});
function parsePayment(value: unknown): ProviderPayment {
  const data = responseSchema.parse(value).data;
  return {externalId: data.transactionId, state: data.status === 'COMPLETED' ? 'CONFIRMED' : data.status === 'FAILED' ? 'FAILED' : 'PENDING',
    amountCents: data.amount === undefined ? undefined : decimalCents(data.amount),
    netCents: data.netAmount === undefined ? undefined : decimalCents(data.netAmount), qrCode: data.qrCode, type: data.type};
}
export class TwoPPProvider implements PaymentProvider {
  readonly name = '2PP' as const;
  readonly state: ProviderState;
  private readonly base: string;
  constructor(private readonly config: {apiUrl?: string; apiKey?: string; apiSecret?: string; webhookSecret?: string},
    private readonly request: typeof fetch = fetch) {
    this.base = config.apiUrl?.replace(/\/+$/, '') || 'https://webhookxxx.2pp.online';
    const url = new URL(this.base);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('TWO_PP_API_URL must be an HTTPS origin');
    this.state = config.apiKey && config.apiSecret && config.webhookSecret ? 'READY'
      : config.apiKey || config.apiSecret || config.webhookSecret ? 'CONTRACT_PENDING' : 'NOT_CONFIGURED';
  }
  private async send(path: string, command: PaymentCommand, withdrawal: boolean): Promise<ProviderPayment> {
    if (this.state !== 'READY') reject(503, 'PROVIDER_NOT_CONFIGURED', 'Configure as credenciais e o segredo de webhook da 2PP.');
    if (command.currency !== 'BRL' || !Number.isSafeInteger(command.amountCents) || command.amountCents < 1 || command.amountCents > 100_000_000)
      reject(422, 'INVALID_AMOUNT', 'PIX exige valor positivo em centavos de BRL.');
    if (new URL(command.webhookUrl).protocol !== 'https:') reject(422, 'INVALID_WEBHOOK_URL', 'O webhook da 2PP deve usar HTTPS público.');
    const amount = `${Math.floor(command.amountCents / 100)}.${String(command.amountCents % 100).padStart(2, '0')}`;
    const body = withdrawal ? {amount, pixKey: command.pixKey, pixKeyType: command.pixKeyType, customerDocument: command.customerDocument, webhookUrl: command.webhookUrl}
      : {amount, customerName: command.customerName, customerEmail: command.customerEmail, customerDocument: command.customerDocument, webhookUrl: command.webhookUrl};
    try {
      const response = await this.request(this.base + path, {method: 'POST', headers: {'Content-Type': 'application/json',
        'X-API-Key': this.config.apiKey!, 'X-API-Secret': this.config.apiSecret!}, body: JSON.stringify(body),
        signal: AbortSignal.timeout(12_000), redirect: 'error'});
      if (!response.ok) throw new ProviderRequestError(![400, 401, 403].includes(response.status), response.status);
      const payment = parsePayment(await response.json());
      if (!withdrawal && payment.state === 'PENDING' && !payment.qrCode) throw new ProviderRequestError(true);
      return payment;
    } catch (error) {
      if (error instanceof ProviderRequestError) throw error;
      throw new ProviderRequestError(true);
    }
  }
  createDeposit(command: PaymentCommand) { return this.send('/api/v1/transactions/pix', command, false); }
  sendWithdrawal(command: PaymentCommand) { return this.send('/api/v1/withdrawals/pix', command, true); }
  async verifyWebhook(rawBody: Uint8Array, headers: Record<string, string>): Promise<ProviderEvent> {
    if (!this.config.webhookSecret) reject(503, 'PROVIDER_CONTRACT_PENDING', 'O segredo de webhook da 2PP ainda não foi configurado.');
    const timestamp = headers['x-timestamp'] || '', signature = headers['x-signature'] || '';
    if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) >= 300 || !/^sha256=[a-f0-9]{64}$/.test(signature))
      reject(401, 'INVALID_WEBHOOK_SIGNATURE', 'Assinatura de webhook inválida ou expirada.');
    const expected = 'sha256=' + createHmac('sha256', this.config.webhookSecret).update(timestamp + '.').update(rawBody).digest('hex');
    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) reject(401, 'INVALID_WEBHOOK_SIGNATURE', 'Assinatura de webhook inválida.');
    let payment: ProviderPayment;
    try {
      const payload = JSON.parse(Buffer.from(rawBody).toString('utf8'));
      if (payload?.data?.paymentMethod !== 'pix') reject(422, 'INVALID_WEBHOOK_METHOD', 'Método de pagamento incompatível.');
      payment = parsePayment(payload);
    } catch (error) {
      if (error instanceof DomainError) throw error;
      reject(422, 'INVALID_WEBHOOK_PAYLOAD', 'Notificação de pagamento inválida.');
    }
    if (payment.amountCents === undefined || payment.amountCents < 1 || payment.netCents === undefined || payment.netCents > payment.amountCents)
      reject(422, 'INVALID_WEBHOOK_PAYLOAD', 'Valores de pagamento ausentes ou incompatíveis.');
    // Deduplicate from signed body: X-Event-Id is not signed by 2PP.
    return {...payment, amountCents: payment.amountCents, netCents: payment.netCents, eventKey: `2pp:${payment.externalId}:${payment.state}`};
  }
}
