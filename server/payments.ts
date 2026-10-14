import type { Config } from './config.ts';
import type { Database, Executor, Row } from './database.ts';
import type { PaymentDetails, PaymentQuote } from '../shared/payment-types.ts';
import type { WalletId } from '../shared/types.ts';
import type { PaymentProvider, PixKeyType, ProviderEvent } from './providers/two-pp.ts';
import { ProviderRequestError } from './providers/two-pp.ts';
import { audit, cents, idempotent, iso, postLedger, reject, uid } from './domain.ts';
import { canonicalPayload } from './domain.ts';
import { encryptSecret, sha256 } from './security.ts';

export interface PaymentInput { quoteId: string; idempotencyKey: string; customerDocument: string; pixKey?: string; pixKeyType?: PixKeyType; }
const MICRO = 1_000_000n;
function integer(value: number | undefined, min: number, max: number) { return Number.isSafeInteger(value) && value! >= min && value! <= max; }
export function paymentReadiness(config: Config, provider: PaymentProvider, now = Date.now()): {ready: boolean; reason: string} {
  if (provider.state !== 'READY') return {ready: false, reason: 'Credenciais de API ou segredo de webhook da 2PP ausentes.'};
  if (!config.twoPpEnabled) return {ready: false, reason: 'A operação PIX aguarda liberação e homologação.'};
  if (!config.twoPpPolicyVersion || !integer(config.twoPpBrlMicrosPerUsd, 1, 1_000_000_000) ||
    !config.twoPpFxValidUntil || !(Date.parse(config.twoPpFxValidUntil) > now) ||
    !integer(config.twoPpDepositFeeBps, 0, 9999) || !integer(config.twoPpWithdrawalFeeBps, 0, 9999) ||
    !integer(config.twoPpDepositFeeCents, 0, 100_000_000) || !integer(config.twoPpWithdrawalFeeCents, 0, 100_000_000))
    return {ready: false, reason: 'Defina a política aprovada de câmbio e tarifas; a cotação precisa estar vigente.'};
  try {
    const callback = new URL(config.twoPpWebhookUrl || '');
    if (callback.origin !== new URL(config.origin).origin || callback.protocol !== 'https:' || callback.pathname !== '/api/payments/2pp/webhook' || callback.search || callback.hash || callback.username || callback.password)
      throw new Error('callback');
  } catch { return {ready: false, reason: 'O webhook deve apontar para o domínio HTTPS da aplicação.'}; }
  return {ready: true, reason: 'PIX configurado. O resultado depende da confirmação assinada da 2PP.'};
}
function requireReady(config: Config, provider: PaymentProvider) {
  const state = paymentReadiness(config, provider);
  if (!state.ready) reject(409, 'PAYMENT_CONFIGURATION_PENDING', state.reason);
}
export function validDocument(document: string) {
  if (!/^\d{11}$|^\d{14}$/.test(document) || /^(\d)\1+$/.test(document)) return false;
  const digits = [...document].map(Number);
  for (let offset = 2; offset > 0; offset--) {
    const size = digits.length - offset;
    const weights = digits.length === 11 ? Array.from({length:size}, (_,i)=>size+1-i)
      : Array.from({length:size}, (_,i)=>(size-1-i)%8+2);
    const mod = digits.slice(0,size).reduce((sum,d,i)=>sum+d*weights[i],0)%11;
    if (digits[size] !== (mod < 2 ? 0 : 11-mod)) return false;
  }
  return true;
}
export function validateRecipient(input: PaymentInput, type: PaymentQuote['type']) {
  if (!validDocument(input.customerDocument)) reject(422, 'INVALID_DOCUMENT', 'Informe um CPF ou CNPJ válido, somente números.');
  if (type === 'DEPOSIT') {
    if (input.pixKey || input.pixKeyType) reject(422,'INVALID_RECIPIENT','Depósito não usa chave PIX de destino.');
    return;
  }
  const key = input.pixKey || '';
  const valid = input.pixKeyType === 'cpf' ? key.length === 11 && validDocument(key) && key === input.customerDocument
    : input.pixKeyType === 'cnpj' ? key.length === 14 && validDocument(key) && key === input.customerDocument
    : input.pixKeyType === 'email' ? /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(key) && key.length <= 180
    : input.pixKeyType === 'phone' ? /^\+55\d{10,11}$/.test(key)
    : input.pixKeyType === 'evp' ? /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(key) : false;
  if (!valid) reject(422, 'INVALID_PIX_KEY', 'Confira o tipo e o formato da chave PIX; CPF/CNPJ devem coincidir com o documento informado.');
}
export class Payments {
  constructor(private readonly db: Database, readonly config: Config, readonly provider: PaymentProvider) {}
  readiness() { return paymentReadiness(this.config, this.provider); }
  private dto(p: Row): PaymentDetails {
    return {id:String(p.id),type:p.type as PaymentDetails['type'],status:String(p.status),amountCents:Number(p.amount_cents),
      wallet:p.wallet as WalletId,createdAt:String(p.created_at),externalReference:p.external_reference?String(p.external_reference):null,
      qrCode:p.status==='PENDING'&&p.qr_code?String(p.qr_code):null,quote:JSON.parse(String(p.snapshot)) as PaymentQuote};
  }
  private async get(user: Row,id: string): Promise<PaymentDetails> {
    const p=await this.db.get(`SELECT p.*,d.snapshot,i.qr_code FROM payments p JOIN payment_details d ON d.payment_id=p.id
      LEFT JOIN payment_instructions i ON i.payment_id=p.id WHERE p.id=? AND p.user_id=? AND p.scope=? AND p.is_demo=0 AND p.provider='2PP'`,
      [id,String(user.id),String(user.scope)]);
    if(!p)reject(404,'PAYMENT_NOT_FOUND','Pagamento não encontrado.');
    return this.dto(p);
  }
  async quote(user: Row, input: {type: PaymentQuote['type']; amountCents: number; wallet?: WalletId}): Promise<PaymentQuote> {
    if (Number(user.is_demo) !== 0) reject(409,'DEMO_EXTERNAL_PAYMENT','A demonstração não cria pagamentos externos.');
    requireReady(this.config,this.provider); cents(input.amountCents);
    if (!input.amountCents) reject(422,'INVALID_AMOUNT','Informe um valor positivo.');
    const wallet: WalletId = input.type === 'DEPOSIT' ? 'deposit' : input.wallet || 'earnings';
    if (input.type === 'WITHDRAWAL' && wallet === 'deposit') reject(409,'WALLET_RESTRICTED','A carteira de depósitos é destinada a contratações.');
    const rate = this.config.twoPpBrlMicrosPerUsd!;
    const gross = Number((BigInt(input.amountCents)*BigInt(rate) + MICRO-1n)/MICRO);
    const bps = input.type === 'DEPOSIT' ? this.config.twoPpDepositFeeBps! : this.config.twoPpWithdrawalFeeBps!;
    const fixed = input.type === 'DEPOSIT' ? this.config.twoPpDepositFeeCents! : this.config.twoPpWithdrawalFeeCents!;
    // Fees passed to the customer must be configured from the account's approved schedule.
    const fee = Number((BigInt(gross)*BigInt(bps)+9999n)/10000n) + fixed;
    const net = gross - fee;
    const ledger = input.type === 'DEPOSIT' ? Number(BigInt(Math.max(0,net))*MICRO/BigInt(rate)) : input.amountCents;
    if (gross > 100_000_000 || net < 1 || ledger < 1) reject(422,'INVALID_AMOUNT','O valor não atende aos limites ou às tarifas desta operação.');
    const now=Date.now();
    const quote: PaymentQuote = {id:uid('quote'),type:input.type,wallet,requestedUsdCents:input.amountCents,ledgerUsdCents:ledger,
      grossBrlCents:gross,feeBrlCents:fee,netBrlCents:net,brlMicrosPerUsd:rate,policyVersion:this.config.twoPpPolicyVersion!,
      expiresAt:iso(Math.min(now+5*60_000,Date.parse(this.config.twoPpFxValidUntil!)))};
    await this.db.run('INSERT INTO payment_quotes(id,user_id,snapshot,expires_at,created_at) VALUES(?,?,?,?,?)',
      [quote.id,String(user.id),JSON.stringify(quote),quote.expiresAt,iso(now)]);
    return quote;
  }
  async list(user: Row): Promise<PaymentDetails[]> {
    const rows=await this.db.all(`SELECT p.*,d.snapshot,i.qr_code FROM payments p JOIN payment_details d ON d.payment_id=p.id
      LEFT JOIN payment_instructions i ON i.payment_id=p.id WHERE p.user_id=? AND p.scope=? AND p.is_demo=0 AND p.provider='2PP'
      ORDER BY p.created_at DESC,p.id DESC LIMIT 50`,[String(user.id),String(user.scope)]);
    return rows.map(p=>this.dto(p));
  }
  async create(user: Row, input: PaymentInput): Promise<PaymentDetails> {
    if (Number(user.is_demo)!==0) reject(409,'DEMO_EXTERNAL_PAYMENT','A demonstração não cria pagamentos externos.');
    // Durable claim is committed BEFORE the external request. Replays only return the record.
    // No network side effects occur inside the replayable PostgreSQL transaction callback.
    const id=await this.db.transaction(async tx=>{
      return idempotent(tx,user,'2pp-payment',input.idempotencyKey,{quoteId:input.quoteId,
        recipientHash:sha256(canonicalPayload({document:input.customerDocument,pixKey:input.pixKey??null,pixKeyType:input.pixKeyType??null}))},async()=>{
        requireReady(this.config,this.provider);
        const fresh=await tx.get('SELECT * FROM users WHERE id=? AND scope=? AND blocked=0 AND is_demo=0',[String(user.id),String(user.scope)]);
        if (!fresh) reject(403,'ACCOUNT_UNAVAILABLE','Conta indisponível.');
        const record=await tx.get('SELECT * FROM payment_quotes WHERE id=? AND user_id=?',[input.quoteId,String(user.id)]);
        if (!record) reject(404,'QUOTE_NOT_FOUND','Cotação não encontrada.');
        if (Date.parse(String(record.expires_at))<=Date.now()) reject(409,'QUOTE_EXPIRED','A cotação expirou. Revise novamente.');
        const quote=JSON.parse(String(record.snapshot)) as PaymentQuote;
        if (quote.policyVersion!==this.config.twoPpPolicyVersion || quote.brlMicrosPerUsd!==this.config.twoPpBrlMicrosPerUsd)
          reject(409,'QUOTE_EXPIRED','As condições mudaram. Revise novamente.');
        validateRecipient(input,quote.type);
        if (await tx.get('SELECT payment_id FROM payment_details WHERE quote_id=?',[input.quoteId])) reject(409,'QUOTE_ALREADY_USED','Esta cotação já foi usada. Consulte a solicitação existente.');
        // A lost response cannot lead to a second payout using a new client key.
        if (quote.type==='WITHDRAWAL' && await tx.get("SELECT id FROM payments WHERE user_id=? AND is_demo=0 AND type='WITHDRAWAL' AND status IN ('QUEUED','PROCESSING','REVIEW_REQUIRED','PENDING')",[String(user.id)]))
          reject(409,'WITHDRAWAL_PENDING','Aguarde a conclusão ou conciliação do saque anterior.');
        const paymentId=uid('payment');
        if (quote.type==='WITHDRAWAL') await postLedger(tx,{user:fresh,wallet:quote.wallet,amount:-quote.ledgerUsdCents,key:`${paymentId}:reserve`,
          kind:'WITHDRAWAL_RESERVED',description:'Reserva para saque PIX · 2PP',reference:paymentId,status:'RESERVED'});
        await tx.run('INSERT INTO payments(id,scope,user_id,type,amount_cents,net_cents,wallet,status,provider,created_at,updated_at,is_demo,request_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
          [paymentId,String(user.scope),String(user.id),quote.type,quote.ledgerUsdCents,quote.ledgerUsdCents,quote.wallet,'QUEUED','2PP',iso(),iso(),0,`${user.id}:2pp:${input.idempotencyKey}`]);
        await tx.run('INSERT INTO payment_details(payment_id,quote_id,snapshot,recipient_encrypted) VALUES(?,?,?,?)',
          [paymentId,quote.id,JSON.stringify(quote),encryptSecret(JSON.stringify({document:input.customerDocument,pixKey:input.pixKey,pixKeyType:input.pixKeyType}),this.config.sessionSecret)]);
        await audit(tx,user,'PIX_REQUESTED',paymentId,{type:quote.type,amountCents:quote.ledgerUsdCents,grossBrlCents:quote.grossBrlCents,policy:quote.policyVersion});
        return paymentId;
      });
    });
    // Only one instance may dispatch. A crash after this claim requires reconciliation.
    const claimed=await this.db.run("UPDATE payments SET status='PROCESSING',updated_at=? WHERE id=? AND status='QUEUED'",[iso(),id]);
    if (claimed.changes===1) {
      const payment=await this.get(user,id);
      try {
        const command={amountCents:payment.quote.grossBrlCents,currency:'BRL' as const,webhookUrl:this.config.twoPpWebhookUrl!,
          customerName:String(user.name),customerEmail:String(user.email),customerDocument:input.customerDocument,pixKey:input.pixKey,pixKeyType:input.pixKeyType};
        const result=await (payment.type==='DEPOSIT'?this.provider.createDeposit(command):this.provider.sendWithdrawal(command));
        await this.db.transaction(async tx=>{
          await tx.lockUser(String(user.id));
          await tx.run("UPDATE payments SET external_reference=?,status='PENDING',updated_at=? WHERE id=? AND status='PROCESSING'",[result.externalId,iso(),id]);
          if (payment.type==='DEPOSIT'&&result.qrCode) await tx.run('INSERT INTO payment_instructions(payment_id,qr_code) VALUES(?,?) ON CONFLICT(payment_id) DO NOTHING',[id,result.qrCode]);
          await tx.run('INSERT INTO payment_events(id,payment_id,event_key,state,description,created_at) VALUES(?,?,?,?,?,?)',
            [uid('event'),id,`${id}:submitted`,'PENDING','Solicitação recebida pela 2PP; aguardando notificação assinada.',iso()]);
        });
        // Creation responses do not replace authenticated final webhook evidence.
      } catch (error) {
        await this.db.transaction(async tx=>{
          await tx.lockUser(String(user.id));
          const current=await tx.get('SELECT status FROM payments WHERE id=?',[id]);
          if (current?.status!=='PROCESSING') return;
          const definitive=error instanceof ProviderRequestError&&!error.uncertain;
          if (definitive&&payment.type==='WITHDRAWAL') await this.refund(tx,user,payment);
          const state=definitive?'REJECTED':'REVIEW_REQUIRED';
          await tx.run('UPDATE payments SET status=?,updated_at=? WHERE id=?',[state,iso(),id]);
          await tx.run('INSERT INTO payment_events(id,payment_id,event_key,state,description,created_at) VALUES(?,?,?,?,?,?)',
            [uid('event'),id,`${id}:dispatch-result`,state,definitive?'Solicitação recusada pela 2PP.':'Resposta incerta; não reenviar. Conciliação necessária.',iso()]);
        });
      }
    }
    return this.get(user,id);
  }
  private async refund(tx: Executor,user: Row,payment: Pick<PaymentDetails,'id'|'wallet'|'amountCents'>) {
    await postLedger(tx,{user,wallet:payment.wallet,amount:payment.amountCents,key:`${payment.id}:refund`,kind:'WITHDRAWAL_REFUND',
      description:'Reserva devolvida após recusa confirmada · 2PP',reference:payment.id});
  }
  async accept(event: ProviderEvent) {
    return this.db.transaction(async tx=>{
      const found=await tx.get("SELECT * FROM payments WHERE provider='2PP' AND is_demo=0 AND external_reference=?",[event.externalId]);
      // Includes an early notification arriving before the creation response was stored.
      if (!found) reject(503,'PAYMENT_NOT_LINKED','A referência ainda não foi conciliada. Reenvie a notificação posteriormente.');
      await tx.lockUser(String(found.user_id));
      const payment=(await tx.get('SELECT * FROM payments WHERE id=?',[String(found.id)]))!;
      const detail=(await tx.get('SELECT snapshot FROM payment_details WHERE payment_id=?',[String(payment.id)]))!;
      const quote=JSON.parse(String(detail.snapshot)) as PaymentQuote;
      if (event.amountCents!==quote.grossBrlCents || (payment.type==='WITHDRAWAL' ? event.type!=='PAY_OUT' : event.type==='PAY_OUT'))
        reject(409,'PAYMENT_EVIDENCE_MISMATCH','A notificação não corresponde à operação registrada.');
      if (await tx.get('SELECT id FROM payment_events WHERE event_key=?',[event.eventKey])) return {duplicate:true};
      const finalEvidence=await tx.get('SELECT id FROM payment_events WHERE payment_id=? AND event_key IN (?,?)',
        [String(payment.id),`2pp:${event.externalId}:CONFIRMED`,`2pp:${event.externalId}:FAILED`]);
      if (finalEvidence) {
        if (event.state==='PENDING') return {duplicate:true};
        reject(409,'PAYMENT_TERMINAL_CONFLICT','Já existe evidência final; a divergência exige conciliação.');
      }
      const terminal=['CONFIRMED','PAID','REJECTED'].includes(String(payment.status));
      if (terminal) {
        // Late PENDING notifications are harmless; conflicting terminal evidence requires investigation.
        if (event.state==='PENDING') return {duplicate:true};
        reject(409,'PAYMENT_TERMINAL_CONFLICT','A operação já possui confirmação final diferente.');
      }
      const owner=(await tx.get('SELECT * FROM users WHERE id=?',[String(payment.user_id)]))!;
      let status=event.state==='PENDING'?'PENDING':event.state==='FAILED'?'REJECTED':payment.type==='DEPOSIT'?'CONFIRMED':'PAID';
      // Never silently change customer terms when the provider charges a different fee.
      if (event.state==='CONFIRMED'&&event.netCents!==quote.netBrlCents) status='REVIEW_REQUIRED';
      if (status==='CONFIRMED') await postLedger(tx,{user:owner,wallet:'deposit',amount:Number(payment.amount_cents),key:`${payment.id}:deposit`,
        kind:'DEPOSIT',description:'Depósito PIX confirmado · 2PP',reference:String(payment.id)});
      if (status==='REJECTED'&&payment.type==='WITHDRAWAL') await this.refund(tx,owner,{id:String(payment.id),wallet:payment.wallet as WalletId,amountCents:Number(payment.amount_cents)});
      await tx.run('UPDATE payments SET status=?,updated_at=? WHERE id=?',[status,iso(),String(payment.id)]);
      await tx.run('INSERT INTO payment_events(id,payment_id,event_key,state,description,created_at) VALUES(?,?,?,?,?,?)',
        [uid('event'),String(payment.id),event.eventKey,status,JSON.stringify({providerState:event.state,grossBrlCents:event.amountCents,netBrlCents:event.netCents}),iso()]);
      await audit(tx,owner,'PIX_NOTIFICATION_VERIFIED',String(payment.id),{status,externalId:event.externalId,grossBrlCents:event.amountCents,netBrlCents:event.netCents});
      return {duplicate:false};
    });
  }
}
