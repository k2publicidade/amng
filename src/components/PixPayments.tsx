import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import QRCode from 'qrcode';
import { ArrowRight, Copy, LoaderCircle, RefreshCw } from 'lucide-react';
import type { PaymentDetails, PaymentQuote } from '../../shared/payment-types';
import type { Wallet } from '../../shared/types';
import { api, ApiError, post } from '../lib/api';
import { money } from '../lib/format';
import './pix-payments.css';

const brl=(cents:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(cents/100);
const labels:Record<string,string>={QUEUED:'Preparando envio',PROCESSING:'Enviando à 2PP',PENDING:'Aguardando confirmação',
  CONFIRMED:'Depósito confirmado',PAID:'Saque pago',REJECTED:'Solicitação recusada',REVIEW_REQUIRED:'Em conciliação'};
const active=(p:PaymentDetails)=>!['CONFIRMED','PAID','REJECTED'].includes(p.status);
function PixCode({code,onError}:{code:string;onError:(text:string)=>void}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{if(canvas.current)QRCode.toCanvas(canvas.current,code,{width:232,margin:4,errorCorrectionLevel:'M'}).catch(()=>onError('Não foi possível desenhar o QR Code. Use o código copia e cola.'));},[code,onError]);
  return <div className="pix-code"><canvas ref={canvas} role="img" aria-label="QR Code para pagamento PIX" />
    <label className="w-field">PIX copia e cola<textarea readOnly value={code} rows={3} /></label>
    <button type="button" className="button button-secondary" onClick={()=>{navigator.clipboard.writeText(code).catch(()=>onError('Selecione e copie o código PIX manualmente.'));}}><Copy size={15}/>Copiar código PIX</button>
    <p>Confira o valor e o destinatário no aplicativo do seu banco antes de pagar.</p></div>;
}
export function PixPayments({action,wallets,refresh,onLockChange}:{action:'deposits'|'withdrawals';wallets:Wallet[];refresh:()=>Promise<void>;onLockChange:(locked:boolean)=>void}) {
  const type=action==='deposits'?'DEPOSIT':'WITHDRAWAL';
  const [rows,setRows]=useState<PaymentDetails[]>([]);
  const [readiness,setReadiness]=useState({ready:false,reason:'Consultando disponibilidade do PIX…'});
  const [amount,setAmount]=useState('');
  const [document,setDocument]=useState('');
  const [wallet,setWallet]=useState<'earnings'|'affiliate'>('earnings');
  const [pixKey,setPixKey]=useState('');
  const [pixKeyType,setPixKeyType]=useState('cpf');
  const [quote,setQuote]=useState<PaymentQuote|null>(null);
  const [busy,setBusy]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [error,setError]=useState('');
  const [selected,setSelected]=useState('');
  const key=useRef('');
  const busyRef=useRef(false);
  const known=useRef('');
  const refreshRef=useRef(refresh); refreshRef.current=refresh;
  useEffect(()=>{onLockChange(busy||uncertain);return()=>onLockChange(false);},[busy,uncertain,onLockChange]);
  const load=useCallback(async()=>{
    const data=await api<{payments:PaymentDetails[];readiness:{ready:boolean;reason:string}}>('/payments');
    setRows(data.payments);setReadiness(data.readiness);
    const states=data.payments.map(p=>`${p.id}:${p.status}`).join(',');
    if(known.current&&known.current!==states)await refreshRef.current();
    known.current=states;
  },[]);
  useEffect(()=>{
    let disposed=false;
    const poll=()=>{if(!disposed&&!busyRef.current&&globalThis.document.visibilityState==='visible')void load().catch(()=>{if(!disposed)setError('Não foi possível atualizar os pagamentos. Tente consultar novamente.');});};
    poll();const interval=setInterval(poll,8000);return()=>{disposed=true;clearInterval(interval);};
  },[load]);
  const available=wallets.find(w=>w.id===wallet)?.availableCents||0;
  const pendingWithdrawal=rows.some(p=>p.type==='WITHDRAWAL'&&active(p));
  const detail=rows.find(p=>p.id===selected)||rows.find(p=>p.type===type&&active(p));
  async function submit(event:FormEvent) {
    event.preventDefault();setError('');setBusy(true);busyRef.current=true;
    let recorded=false;
    try {
      if(!quote) {
        const normalized=amount.trim().replace(',','.');
        if(!/^\d{1,6}(\.\d{1,2})?$/.test(normalized))throw new Error('Informe um valor com até duas casas decimais.');
        const [units,fraction='']=normalized.split('.');const cents=Number(units)*100+Number(fraction.padEnd(2,'0'));
        if(type==='WITHDRAWAL'&&cents>available)throw new Error('O valor supera o saldo livre da carteira.');
        const next=await post<PaymentQuote>('/payments/quotes',{type,amountCents:cents,...(type==='WITHDRAWAL'?{wallet}: {})});
        setQuote(next);key.current=crypto.randomUUID();
      } else {
        const result=await post<PaymentDetails>('/payments',{quoteId:quote.id,idempotencyKey:key.current,customerDocument:document,
          ...(type==='WITHDRAWAL'?{pixKey,pixKeyType}: {})});
        recorded=true;
        setRows(previous=>[result,...previous.filter(p=>p.id!==result.id)]);setSelected(result.id);
        setQuote(null);setUncertain(false);setAmount('');setDocument('');setPixKey('');key.current='';
        await load();await refreshRef.current();
      }
    } catch(failure) {
      if(!recorded&&quote&&(failure instanceof ApiError)&&(failure.status===0||failure.status>=500))setUncertain(true);
      if(failure instanceof ApiError&&['QUOTE_EXPIRED','QUOTE_ALREADY_USED'].includes(failure.code)){setQuote(null);key.current='';}
      setError(recorded?'Solicitação registrada. Atualize a consulta para acompanhar o pagamento.':failure instanceof Error?failure.message:'Não foi possível consultar esta operação.');
    } finally {setBusy(false);busyRef.current=false;}
  }
  return <div className="pix-payments">
    <p className="w-muted">PIX em reais · carteira em dólares. Confira o câmbio, as tarifas e o valor líquido antes de confirmar.</p>
    {!readiness.ready&&!uncertain?<p className="w-uncertain-note" role="status">{readiness.reason}</p>:
      <form className="w-form" onSubmit={submit}>
        <fieldset disabled={busy||!!quote}>
          {type==='WITHDRAWAL'&&<label className="w-field">Carteira de origem<select value={wallet} onChange={e=>setWallet(e.target.value as typeof wallet)}><option value="earnings">Rendimentos</option><option value="affiliate">Afiliados</option></select><small>Saldo livre: {money(available)}</small></label>}
          <label className="w-field">{type==='DEPOSIT'?'Valor base em USD':'Debitar da carteira em USD'}<input required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)} placeholder="0,00"/></label>
          <label className="w-field">CPF ou CNPJ do titular<input required autoComplete="off" inputMode="numeric" maxLength={14} value={document} onChange={e=>setDocument(e.target.value.replace(/\D/g,''))}/><small>Somente números. Dados enviados à 2PP para processar o PIX.</small></label>
          {type==='WITHDRAWAL'&&<><label className="w-field">Tipo de chave<select value={pixKeyType} onChange={e=>setPixKeyType(e.target.value)}><option value="cpf">CPF</option><option value="cnpj">CNPJ</option><option value="email">E-mail</option><option value="phone">Telefone</option><option value="evp">Aleatória</option></select></label>
            <label className="w-field">Chave PIX de destino<input required autoComplete="off" value={pixKey} onChange={e=>setPixKey(e.target.value.trim())}/><small>{pixKeyType==='phone'?'Formato: +55 seguido do DDD e número.':'Informe a chave cadastrada para o titular acima.'}</small></label></>}
        </fieldset>
        {quote&&<div className="w-review" aria-live="polite"><p className="w-label">REVISÃO DO PIX</p>
          <div><span>{type==='DEPOSIT'?'Pagar via PIX':'Valor bruto do saque'}</span><strong>{brl(quote.grossBrlCents)}</strong></div>
          <div><span>Tarifas do gateway</span><b>{brl(quote.feeBrlCents)}</b></div>
          <div><span>{type==='DEPOSIT'?'Crédito na carteira':'Débito na carteira'}</span><b>{money(quote.ledgerUsdCents)}</b></div>
          {type==='WITHDRAWAL'&&<div><span>Receber via PIX</span><strong>{brl(quote.netBrlCents)}</strong></div>}
          <p>US$ 1 = R$ {(quote.brlMicrosPerUsd/1_000_000).toLocaleString('pt-BR',{maximumFractionDigits:6})}. Condições válidas até {new Date(quote.expiresAt).toLocaleTimeString('pt-BR')}.</p>
          <p>{type==='DEPOSIT'?'O crédito considera as tarifas informadas e depende da confirmação do pagamento.':`Destino: ${pixKey}. Documento do titular: ${document}. Confira antes de confirmar.`}</p>
        </div>}
        {uncertain&&<p className="w-uncertain-note" role="status">A resposta ficou incerta. Consulte a mesma solicitação; não inicie outro pagamento.</p>}
        {type==='WITHDRAWAL'&&pendingWithdrawal&&!uncertain&&<p className="w-uncertain-note">Há um saque em andamento. Aguarde sua conclusão.</p>}
        <button className="button button-primary" type="submit" disabled={busy||(type==='WITHDRAWAL'&&pendingWithdrawal&&!uncertain)}>{busy?<LoaderCircle className="spin" size={16}/>:<ArrowRight size={16}/>}{uncertain?'Consultar solicitação':quote?type==='DEPOSIT'?'Gerar PIX':'Confirmar saque':'Revisar valores'}</button>
        {quote&&!uncertain&&<button type="button" className="button button-ghost" disabled={busy} onClick={()=>{setQuote(null);key.current='';}}>Editar dados</button>}
      </form>}
    {error&&<p className="w-error" role="alert">{error}</p>}
    {detail&&<section className="pix-detail" aria-live="polite"><strong>{labels[detail.status]||detail.status}</strong><small>Referência: {detail.id}</small>
      {detail.type==='DEPOSIT'&&detail.status==='PENDING'&&detail.qrCode&&<PixCode code={detail.qrCode} onError={setError}/>}
      {detail.type==='WITHDRAWAL'&&detail.status==='PENDING'&&<p>O saldo está reservado. Aguarde a confirmação do pagamento na chave informada.</p>}
      {detail.status==='REVIEW_REQUIRED'&&<p>A resposta ou os valores exigem conciliação com a 2PP. Não repita a solicitação. Informe a referência ao atendimento.</p>}
      {detail.status==='REJECTED'&&<p>{detail.type==='WITHDRAWAL'?'A reserva foi devolvida à carteira.':'Nenhum crédito foi lançado.'}</p>}
      {detail.status==='PAID'&&<p>Valor líquido confirmado: {brl(detail.quote.netBrlCents)}.</p>}
    </section>}
    <section className="pix-history"><header><h3>Solicitações PIX</h3><button type="button" className="button button-ghost" onClick={()=>{void load().catch(()=>setError('Não foi possível atualizar os pagamentos.'));}} aria-label="Atualizar pagamentos"><RefreshCw size={15}/></button></header>
      {rows.length?rows.map(p=><button type="button" className="pix-history-row" key={p.id} onClick={()=>setSelected(p.id)}><span>{p.type==='DEPOSIT'?'Depósito':'Saque'}<small>{labels[p.status]||p.status}</small></span><strong>{money(p.amountCents)}</strong></button>):<p className="w-muted">Nenhuma solicitação PIX registrada.</p>}
    </section>
  </div>;
}
