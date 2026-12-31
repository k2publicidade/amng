import assert from 'node:assert/strict';
import test from 'node:test';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { TwoPPProvider, ProviderRequestError, decimalCents } from '../server/providers/two-pp.ts';
import type { PaymentCommand, PaymentProvider, ProviderEvent, ProviderPayment } from '../server/providers/two-pp.ts';
import { Payments, paymentReadiness, validDocument } from '../server/payments.ts';
import type { Database, Row } from '../server/database.ts';
import { balance, DomainError, postLedger, uid } from '../server/domain.ts';
import { bootstrap } from '../server/queries.ts';
import { createApplication } from '../server/app.ts';
import { database, demoUser, TEST_CONFIG } from './helpers.ts';
import type { BootstrapData } from '../shared/types.ts';
import type { PaymentDetails, PaymentQuote } from '../shared/payment-types.ts';

const credentials={apiKey:'fixture-api-key',apiSecret:'fixture-api-secret',webhookSecret:'fixture-webhook-secret'};
const config={...TEST_CONFIG,origin:'https://amng.example',twoPpEnabled:true,twoPpPolicyVersion:'TEST-CUSTOMER-FEES-v1',
  twoPpBrlMicrosPerUsd:5_000_000,twoPpFxValidUntil:new Date(Date.now()+3600_000).toISOString(),
  twoPpDepositFeeBps:200,twoPpDepositFeeCents:100,twoPpWithdrawalFeeBps:200,twoPpWithdrawalFeeCents:100,
  twoPpWebhookUrl:'https://amng.example/api/payments/2pp/webhook'};
const document='52998224725';
class FakeProvider implements PaymentProvider {
  name='2PP' as const;state='READY' as const;calls=0;
  failure?:Error;hold?:()=>Promise<void>;
  verifier=new TwoPPProvider(credentials);
  async createDeposit(_command:PaymentCommand):Promise<ProviderPayment>{this.calls++;await this.hold?.();if(this.failure)throw this.failure;return {externalId:`provider-${uid('tx')}`,state:'PENDING',qrCode:'000201-fixture'};}
  sendWithdrawal(command:PaymentCommand){return this.createDeposit(command);}
  verifyWebhook(raw:Uint8Array,headers:Record<string,string>){return this.verifier.verifyWebhook(raw,headers);}
}
async function setup() {
  const db=await database();
  const user:Row=await db.transaction(async tx=>{const user=await demoUser(tx,'real');await tx.run('UPDATE users SET is_demo=0 WHERE id=?',[String(user.id)]);return {...user,is_demo:0};});
  const provider=new FakeProvider();const service=new Payments(db,config,provider);
  return {db,user,provider,service};
}
function signed(data:unknown,delta=0) {
  const raw=Buffer.from(JSON.stringify(data));const timestamp=String(Math.floor(Date.now()/1000)+delta);
  return {raw,headers:{'x-timestamp':timestamp,'x-signature':'sha256='+createHmac('sha256',credentials.webhookSecret).update(timestamp+'.').update(raw).digest('hex')}};
}
function event(payment:PaymentDetails,state:ProviderEvent['state']='CONFIRMED',net=payment.quote.netBrlCents):ProviderEvent {
  return {externalId:payment.externalReference!,state,amountCents:payment.quote.grossBrlCents,netCents:net,
    type:payment.type==='WITHDRAWAL'?'PAY_OUT':undefined,eventKey:`2pp:${payment.externalReference}:${state}`};
}
async function fundEarnings(db:Database,user:Awaited<ReturnType<typeof setup>>['user'],amount=10000) {
  await db.transaction(tx=>postLedger(tx,{user,wallet:'earnings',amount,key:uid('fund'),kind:'TEST_FUNDING',description:'Disposable test fixture',reference:'TEST'}));
}
test('2PP contract sends decimal BRL and both authentication headers, with no automatic retry',async()=>{
  const requests:{url:string;init?:RequestInit}[]=[];
  const request:typeof fetch=async(url,init)=>{requests.push({url:String(url),init});return Response.json({data:{transactionId:'external-1',status:'PENDING',qrCode:'000201-test'}});};
  const provider=new TwoPPProvider(credentials,request);
  const command:PaymentCommand={currency:'BRL',amountCents:12345,customerName:'Fixture',customerEmail:'fixture@example.invalid',customerDocument:document,webhookUrl:config.twoPpWebhookUrl};
  assert.equal((await provider.createDeposit(command)).externalId,'external-1');
  assert.equal(requests[0].url,'https://webhookxxx.2pp.online/api/v1/transactions/pix');
  assert.equal(new Headers(requests[0].init?.headers).get('X-API-Secret'),credentials.apiSecret);
  assert.equal(JSON.parse(String(requests[0].init?.body)).amount,'123.45');
  assert.equal(requests[0].init?.redirect,'error');
  await provider.sendWithdrawal({...command,pixKey:document,pixKeyType:'cpf'});
  assert.equal(requests[1].url,'https://webhookxxx.2pp.online/api/v1/withdrawals/pix');
  assert.equal(JSON.parse(String(requests[1].init?.body)).pixKey,document);
  for(const status of [400,401,403,409,429,500]) {
    let calls=0;const bad=new TwoPPProvider(credentials,async()=>{calls++;return new Response('credential-containing provider error',{status});});
    await assert.rejects(bad.createDeposit(command),(error:unknown)=>error instanceof ProviderRequestError&&error.uncertain===![400,401,403].includes(status)&&!error.message.includes('credential-containing'));
    assert.equal(calls,1);
  }
  const timeout=new TwoPPProvider(credentials,async()=>{throw new Error('secret upstream detail');});
  await assert.rejects(timeout.createDeposit(command),(e:unknown)=>e instanceof ProviderRequestError&&e.uncertain&&!e.message.includes('upstream'));
  await assert.rejects(provider.createDeposit({...command,currency:'USD' as 'BRL'}));
});
test('webhooks validate exact raw bytes, timestamp, method, integer amounts and signature',async()=>{
  const provider=new TwoPPProvider(credentials);
  const payload={status:'success',data:{transactionId:'external-2',amount:'100.01',netAmount:'97.01',status:'COMPLETED',paymentMethod:'pix'}};
  const valid=signed(payload);const result=await provider.verifyWebhook(valid.raw,valid.headers);
  assert.equal(result.amountCents,10001);assert.equal(result.netCents,9701);assert.equal(result.eventKey,'2pp:external-2:CONFIRMED');
  for(const item of [signed(payload,-301),signed(payload,301),{raw:Buffer.concat([valid.raw,Buffer.from(' ')]),headers:valid.headers},
    {raw:valid.raw,headers:{...valid.headers,'x-signature':'sha256=bad'}},signed({...payload,data:{...payload.data,paymentMethod:'crypto'}}),
    signed({...payload,data:{...payload.data,amount:'100.001'}}),signed({...payload,data:{...payload.data,netAmount:'101.00'}})]) {
    await assert.rejects(provider.verifyWebhook(item.raw,item.headers));
  }
  assert.equal(decimalCents('0.29'),29);assert.throws(()=>decimalCents('1e3'));assert.throws(()=>decimalCents('-1'));
  assert.equal(validDocument(document),true);assert.equal(validDocument('11111111111'),false);assert.equal(validDocument('52998224724'),false);
});
test('readiness requires explicit current FX, tariffs, release and matching HTTPS webhook',()=>{
  const provider=new FakeProvider();assert.equal(paymentReadiness(config,provider).ready,true);
  for(const patch of [{twoPpEnabled:false},{twoPpPolicyVersion:undefined},{twoPpBrlMicrosPerUsd:undefined},{twoPpBrlMicrosPerUsd:1.5},
    {twoPpFxValidUntil:'2020-01-01'},{twoPpDepositFeeBps:undefined},{twoPpWithdrawalFeeCents:-1},
    {twoPpWebhookUrl:'https://other.example/api/payments/2pp/webhook'}])assert.equal(paymentReadiness({...config,...patch},provider).ready,false);
  assert.equal(new TwoPPProvider({apiKey:'key',webhookSecret:'secret'}).state,'CONTRACT_PENDING');
});
test('deposit quotes snapshot gross, fees and net USD; concurrent replays dispatch and credit once',async()=>{
  const {db,user,provider,service}=await setup();
  try {
    const quote=await service.quote(user,{type:'DEPOSIT',amountCents:1000});
    assert.equal(quote.grossBrlCents,5000);assert.equal(quote.feeBrlCents,200);assert.equal(quote.ledgerUsdCents,960);
    const input={quoteId:quote.id,idempotencyKey:'deposit-replay',customerDocument:document};
    const [a,b]=await Promise.all([service.create(user,input),service.create(user,input)]);
    assert.equal(a.id,b.id);assert.equal(provider.calls,1);assert.equal(await balance(db,String(user.id),'deposit'),0);
    const payment=(await service.list(user))[0];
    await Promise.all([service.accept(event(payment)),service.accept(event(payment)),service.accept(event(payment))]);
    assert.equal(await balance(db,String(user.id),'deposit'),960);
    assert.equal((await service.list(user))[0].status,'CONFIRMED');
    assert.equal((await service.list(user))[0].qrCode,null);
    await service.accept(event(payment,'PENDING'));
    assert.equal((await service.list(user))[0].status,'CONFIRMED');
    await assert.rejects(service.accept(event(payment,'FAILED')));
    assert.equal(await balance(db,String(user.id),'deposit'),960);
    await assert.rejects(service.create(user,{...input,customerDocument:'12345678909'}));
    await assert.rejects(service.create(user,{...input,idempotencyKey:'different-key'}));
    assert.ok(!JSON.stringify(await service.list(user)).includes(document));
    const privateRow=await db.get('SELECT recipient_encrypted FROM payment_details WHERE payment_id=?',[payment.id]);
    assert.ok(!String(privateRow?.recipient_encrypted).includes(document));
    await assert.rejects(db.run('UPDATE payment_details SET snapshot=? WHERE payment_id=?',['{}',payment.id]));
  } finally {await db.close();}
});
test('withdrawal reserves funds and releases exactly once after authenticated failure',async()=>{
  const {db,user,provider,service}=await setup();
  try {
    await fundEarnings(db,user);
    const quote=await service.quote(user,{type:'WITHDRAWAL',amountCents:1000,wallet:'earnings'});
    const input={quoteId:quote.id,idempotencyKey:'withdraw-replay',customerDocument:document,pixKey:document,pixKeyType:'cpf' as const};
    const payment=await service.create(user,input);assert.equal(await balance(db,String(user.id),'earnings'),9000);assert.equal(payment.qrCode,null);
    const data=await bootstrap(db,user,'test-csrf');const wallet=data.wallets.find(w=>w.id==='earnings')!;
    assert.equal(wallet.reservedCents,1000);assert.equal(wallet.balanceCents,10000);
    const next=await service.quote(user,{type:'WITHDRAWAL',amountCents:1000,wallet:'earnings'});
    await assert.rejects(service.create(user,{...input,quoteId:next.id,idempotencyKey:'withdraw-newkey'}));
    assert.equal(provider.calls,1);
    await Promise.all([service.accept(event(payment,'FAILED')),service.accept(event(payment,'FAILED'))]);
    assert.equal(await balance(db,String(user.id),'earnings'),10000);
    assert.equal((await service.list(user))[0].status,'REJECTED');
    await assert.rejects(service.accept(event(payment,'CONFIRMED')));
  } finally {await db.close();}
});
test('paid withdrawal consumes reserve without a second ledger debit',async()=>{
  const {db,user,service}=await setup();
  try {
    await fundEarnings(db,user);
    const quote=await service.quote(user,{type:'WITHDRAWAL',amountCents:1000,wallet:'earnings'});
    const payment=await service.create(user,{quoteId:quote.id,idempotencyKey:'paid-withdrawal',customerDocument:document,pixKey:document,pixKeyType:'cpf'});
    await service.accept(event(payment));await service.accept(event(payment));
    assert.equal(await balance(db,String(user.id),'earnings'),9000);
    const wallet=(await bootstrap(db,user,'test-csrf')).wallets.find(w=>w.id==='earnings')!;
    assert.equal(wallet.reservedCents,0);assert.equal(wallet.balanceCents,9000);
  } finally {await db.close();}
});
test('uncertain submissions never retry or release funds, even after configuration is disabled',async()=>{
  const {db,user,provider,service}=await setup();
  try {
    await fundEarnings(db,user);provider.failure=new ProviderRequestError(true,500);
    const quote=await service.quote(user,{type:'WITHDRAWAL',amountCents:1000,wallet:'earnings'});
    const input={quoteId:quote.id,idempotencyKey:'uncertain-payout',customerDocument:document,pixKey:document,pixKeyType:'cpf' as const};
    const payment=await service.create(user,input);assert.equal(payment.status,'REVIEW_REQUIRED');
    assert.equal(await balance(db,String(user.id),'earnings'),9000);
    const disabled=new Payments(db,{...config,twoPpEnabled:false},provider);
    assert.equal((await disabled.create(user,input)).id,payment.id);assert.equal(provider.calls,1);
  } finally {await db.close();}
});
test('definitive provider refusal refunds a withdrawal; low balance, wrong owner and bad document never dispatch',async()=>{
  const {db,user,provider,service}=await setup();
  try {
    const quote=await service.quote(user,{type:'WITHDRAWAL',amountCents:1000,wallet:'earnings'});
    const input={quoteId:quote.id,idempotencyKey:'refused-payout',customerDocument:document,pixKey:document,pixKeyType:'cpf' as const};
    await assert.rejects(service.create(user,input));assert.equal(provider.calls,0);
    await fundEarnings(db,user);provider.failure=new ProviderRequestError(false,400);
    const result=await service.create(user,input);assert.equal(result.status,'REJECTED');assert.equal(await balance(db,String(user.id),'earnings'),10000);
    assert.equal((await service.create(user,input)).id,result.id);assert.equal(provider.calls,1);
    const other=await db.transaction(tx=>demoUser(tx,'another-scope'));
    assert.deepEqual(await service.list(other),[]);
    await assert.rejects(service.quote(other,{type:'DEPOSIT',amountCents:1000}));
    const second=await service.quote(user,{type:'DEPOSIT',amountCents:1000});
    await assert.rejects(service.create(user,{quoteId:second.id,idempotencyKey:'invalid-document',customerDocument:'00000000000'}));
    assert.equal(provider.calls,1);
  } finally {await db.close();}
});
test('mismatched evidence never credits or refunds; late PENDING cannot erase fee review',async()=>{
  const {db,user,service}=await setup();
  try {
    const quote=await service.quote(user,{type:'DEPOSIT',amountCents:1000});
    const payment=await service.create(user,{quoteId:quote.id,idempotencyKey:'fee-mismatch',customerDocument:document});
    await assert.rejects(service.accept({...event(payment),amountCents:1}));
    await assert.rejects(service.accept({...event(payment),type:'PAY_OUT'}));
    await assert.rejects(service.accept({...event(payment),externalId:'not-linked'}));
    await service.accept(event(payment,'CONFIRMED',quote.netBrlCents-1));
    await service.accept(event(payment,'PENDING'));
    assert.equal((await service.list(user))[0].status,'REVIEW_REQUIRED');assert.equal(await balance(db,String(user.id),'deposit'),0);
    await assert.rejects(service.accept(event(payment,'FAILED')));
  } finally {await db.close();}
});
test('HTTP quote, PIX instruction, signed callback and ledger work with isolated account sessions',async()=>{
  const provider=new FakeProvider();const runtime=await createApplication(config,{db:await database(),paymentProvider:provider});
  const server=runtime.app.listen(0,'127.0.0.1');await once(server,'listening');
  const origin=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  let cookie='',csrf='';
  async function request<T>(path:string,method='GET',body?:unknown) {
    const response=await fetch(origin+'/api'+path,{method,headers:{Cookie:cookie,'X-CSRF-Token':csrf,'Content-Type':'application/json',Origin:config.origin},body:body===undefined?undefined:JSON.stringify(body)});
    const next=response.headers.getSetCookie()[0];if(next)cookie=next.split(';')[0];
    const result=await response.json() as T;const token=(result as {csrfToken?:string}).csrfToken;if(token)csrf=token;
    return {response,result};
  }
  try {
    await request('/bootstrap');
    await request('/auth/register','POST',{name:'PIX fixture',email:'pix@example.invalid',phone:'(11) 96666-5555',password:'Fixture-password-2026',termsAccepted:true});
    const quote=(await request<PaymentQuote>('/payments/quotes','POST',{type:'DEPOSIT',amountCents:1000})).result;
    const result=await request<PaymentDetails>('/payments','POST',{quoteId:quote.id,idempotencyKey:'http-pix-deposit',customerDocument:document});
    assert.equal(result.response.status,201);assert.equal(result.result.status,'PENDING');
    const payload={status:'success',data:{transactionId:result.result.externalReference,amount:'50.00',netAmount:'48.00',status:'COMPLETED',paymentMethod:'pix'}};
    const notification=signed(payload);
    const forged=await fetch(origin+'/api/payments/2pp/webhook',{method:'POST',headers:{'Content-Type':'application/json'},body:notification.raw});assert.equal(forged.status,401);
    const send=()=>fetch(origin+'/api/payments/2pp/webhook',{method:'POST',headers:{'Content-Type':'application/json',...notification.headers},body:notification.raw});
    assert.equal((await send()).status,200);assert.equal((await send()).status,200);
    const data=(await request<BootstrapData>('/bootstrap')).result;assert.equal(data.wallets.find(w=>w.id==='deposit')?.availableCents,960);
    assert.equal(data.rules.find(r=>r.id==='cloud-purchases')?.enabled,true);
    assert.ok(!JSON.stringify(data).includes('fixture-api-secret'));assert.ok(!JSON.stringify(data).includes(document));
    const noSession=await fetch(origin+'/api/payments');assert.equal(noSession.status,401);
  } finally {server.close();await once(server,'close');await runtime.close();}
});
