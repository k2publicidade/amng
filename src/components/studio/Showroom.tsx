import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Box, ChevronLeft, ChevronRight, Layers3, Maximize2, Minimize2, Power, Rotate3D, RotateCcw, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import type { Plan } from '../../../shared/types';
import { money } from '../../lib/format';
import { bootDuration, isModel, modelIds, poster } from './catalog';
import Viewer from './Viewer';
import Film from './Film';
import { useHands } from './useHands';
import { createFanSound } from './fanSound';

type Props = {
  plans: Plan[];
  selected: string;
  onSelect: (id:string)=>void;
  onDetails?: (plan:Plan)=>void;
  compact?: boolean;
};

const number=(n:number)=>String(n).padStart(2,'0');
const steps=['Energizando a fonte','Acelerando ventoinhas','Estabilizando o sistema'];
const parts=[
  ['Controle','A controladora distribui o trabalho entre as placas e gerencia a rede.'],
  ['Ventoinhas','O ar atravessa os dissipadores e leva o calor até a saída traseira.'],
  ['Placas','Os chips ASIC executam os cálculos. As aletas metálicas dissipam o calor.'],
];
const currencies:Record<string,string>={btc:'Bitcoin',etc:'Ethereum Classic',sc:'Siacoin',ckb:'Nervos',alph:'Alephium',doge:'Dogecoin',kda:'Kadena'};

export default function Showroom({plans,selected,onSelect,onDetails,compact=false}:Props){
  const catalog=modelIds.flatMap(id=>plans.filter(p=>p.id===id));
  const plan=catalog.find(p=>p.id===selected)??catalog[0];
  const [phase,setPhase]=useState<'off'|'starting'|'on'>('off');
  const [step,setStep]=useState(0);
  const [expanded,setExpanded]=useState(false);
  const [detail,setDetail]=useState<number>();
  function inspect(i:number){
    setZoom(1);
    setDetail(d=>d===i?undefined:i);
  }
  const [zoom,setZoom]=useState(1);
  const [reset,setReset]=useState(0);
  const [sound,setSound]=useState(false);
  const [audioError,setAudioError]=useState(false);
  const [large,setLarge]=useState(false);
  const [reservedHeight,setReservedHeight]=useState(0);
  const viewport=useRef({x:0,y:0});
  const launcher=useRef<HTMLButtonElement>(null);
  const previousModel=useRef(plan?.id);
  const [fallback,setFallback]=useState(false);
  const audio=useRef<ReturnType<typeof createFanSound>|null>(null);
  const host=useRef<HTMLElement>(null);
  const rail=useRef<HTMLDivElement>(null);
  const reduced=!!useReducedMotion();
  const active=phase!=='off';
  const starting=phase==='starting';
  const {hands,ready,asleep,onReady,wake,release,grips}=useHands(starting);
  // Turning, zooming and opening need geometry; everything else is the film.
  const live=hands||expanded||zoom>1;
  const film=!(live&&ready);

  useEffect(()=>{
    if(!starting)return;
    const duration=reduced?120:bootDuration;
    const ids=[
      setTimeout(()=>setStep(1),duration*.25),
      setTimeout(()=>setStep(2),duration*.65),
      setTimeout(()=>setPhase('on'),duration)
    ];
    return ()=>ids.forEach(clearTimeout);
  },[starting,reduced]);
  useEffect(()=>{
    const el=host.current;
    if(!el)return;
    let visible=true;
    const sync=()=>audio.current?.power(sound&&active&&!document.hidden&&visible,true);
    const watcher=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()});
    watcher.observe(el);
    document.addEventListener('visibilitychange',sync);
    return ()=>{watcher.disconnect(); document.removeEventListener('visibilitychange',sync)};
  },[sound,active]);
  useEffect(()=>()=>audio.current?.close(),[]);
  useEffect(()=>{
    const row=rail.current;
    const item=row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if(!row||!item)return;
    const center=()=>row.scrollTo({left:item.offsetLeft-(row.clientWidth-item.offsetWidth)/2,behavior:reduced?'instant':'smooth'});
    const observer=new ResizeObserver(center);
    observer.observe(row);
    return ()=>observer.disconnect();
  },[plan?.id,reduced]);
  useLayoutEffect(()=>{
    if(previousModel.current===plan?.id)return;
    previousModel.current=plan?.id;
    audio.current?.power(false,true);
    setPhase('off');
    setStep(0);
    home();
  },[plan?.id]);
  function toggleLarge(){
    if(!large){
      setReservedHeight(host.current?.offsetHeight??0);
      viewport.current={x:window.scrollX,y:window.scrollY};
    }
    setLarge(!large);
  }
  useLayoutEffect(()=>{
    if(!large){
      if(reservedHeight){
        launcher.current?.focus({preventScroll:true});
        window.scrollTo({left:viewport.current.x,top:viewport.current.y,behavior:'instant'});
        setReservedHeight(0);
      }
      return;
    }
    const prev=document.body.style.overflow;
    document.body.style.overflow='hidden';
    const el=host.current!;
    const escape=(e:KeyboardEvent)=>{
      if(e.key==='Escape')setLarge(false);
      if(e.key!=='Tab')return;
      const items=Array.from(el.querySelectorAll<HTMLElement>('button:not(:disabled),canvas')).filter(i=>i.getClientRects().length);
      const from=items.indexOf(document.activeElement as HTMLElement);
      if(from===-1||(!e.shiftKey&&from===items.length-1)||(e.shiftKey&&from===0)){
        e.preventDefault();(e.shiftKey?items.at(-1):items[0])?.focus();
      }
    };
    document.addEventListener('keydown',escape);
    return ()=>{document.body.style.overflow=prev;document.removeEventListener('keydown',escape)};
  },[large]);

  function home(){
    setDetail(undefined);setExpanded(false);setZoom(1);setReset(r=>r+1);release();
  }
  function power(){
    if(starting)return;
    if(!active)home();
    audio.current?.power(sound&&!active);
    setStep(0);
    setPhase(active?'off':'starting');
  }
  function select(id:string){
    if(plan.id===id)return;
    onSelect(id);
  }
  async function toggleSound(){
    try {
      if(!audio.current)audio.current=createFanSound();
      if(!sound)await audio.current.resume();
      audio.current.power(!sound&&active,true);
      setSound(!sound);
    } catch {setAudioError(true)}
  }
  if(!plan||!isModel(plan.id))return <p className="empty-state">Catálogo indisponível no momento.</p>;
  const index=catalog.indexOf(plan);
  const cycle=(offset:number)=>select(catalog[(index+offset+catalog.length)%catalog.length].id);
  const [maker,...model]=plan.machine.split(' ');
  const Title=compact?'h2':'h1';
  const status=starting?steps[step]:active?'Máquina ligada':'Máquina desligada';

  return <>
    <div hidden={!large} style={{height:reservedHeight}} aria-hidden="true" />
    <section className={'showroom'+(compact?' showroom--compact':'')+(large?' showroom--large':'')}
    aria-label="Demonstração de máquinas" ref={host} role={large?'dialog':undefined} aria-modal={large||undefined}
    data-preview-state={phase} data-expanded={expanded}>
    <div className="showroom-stage">
      <i className="studio-room" aria-hidden="true"/>
      <Film plan={plan.id} active={active} starting={starting} away={!film}/>
      <div className="showroom-product" data-zoom={zoom>1} data-film={film} {...grips}>
        <Viewer plan={plan.id} active={active} starting={starting&&!film} paused={film} asleep={asleep} onReady={onReady} expanded={expanded} reset={reset}
          zoom={zoom} onFallback={setFallback} onPower={power} onInspect={inspect} detail={detail} />
      </div>
      <i className="studio-grade" aria-hidden="true"/>
      <div className="showroom-data">
        <div className="studio-kicker"><span className="studio-rule"/> {compact?'Simulação visual':'Cloud mining'} <i/> {plan.coin}</div>
        <Title key={plan.id} data-id={plan.id}><b>{maker}</b><b>{model.join(' ')}<span>.</span></b></Title>
        {expanded&&!fallback?<div className="studio-anatomy">
          <div role="group" aria-label="Componentes da máquina">
            {parts.map(([name],i)=><button key={name} aria-pressed={detail===i} onClick={()=>inspect(i)}><small>{i+1}</small>{name}</button>)}
          </div>
          <p aria-live="polite">{detail===undefined?'Selecione uma peça para ver de perto.':parts[detail][1]}</p>
        </div>:<dl className="studio-specs">
          <div><dt>Moeda</dt><dd>{currencies[plan.id]}</dd></div>
          <div><dt>Algoritmo</dt><dd>{plan.algorithm}</dd></div>
          <div><dt>Plano Cloud</dt><dd>{money(plan.priceCents)}</dd></div>
        </dl>}
        <div className="studio-actions">
          <button type="button" className="studio-power" disabled={starting} onClick={power}>
            <Power size={20}/>{starting?'Iniciando…':active?'Desligar máquina':'Ligar máquina'}
          </button>
          {onDetails&&!large&&<button className="studio-plan" onClick={()=>onDetails(plan)}>Ver plano <ArrowUpRight size={17}/></button>}
          {active&&!starting&&<button className="studio-replay" title="Repetir partida" aria-label="Repetir partida" onClick={()=>{home();setStep(0);setPhase('starting')}}><RotateCcw size={17}/></button>}
        </div>
        <div className="studio-notice" role="status">
          {audioError?'Áudio indisponível neste navegador.':fallback?'Simulação por imagem · 3D indisponível':expanded?'Vista explodida · Componentes ilustrativos':phase==='off'?'Simulação visual, sem iniciar um ciclo.':status+' · Simulação'}
        </div>
        {starting&&<div className="studio-progress" aria-hidden="true"><i/></div>}
      </div>
      <div className="studio-tools">
        {!fallback&&<>
          <button title={expanded?'Montar máquina':'Vista explodida'} aria-label={expanded?'Montar máquina':'Vista explodida'} aria-pressed={expanded} disabled={starting}
            onClick={()=>{wake();setDetail(undefined);setZoom(1);setExpanded(!expanded);setReset(r=>r+1)}}>{expanded?<Box/>:<Layers3/>}</button>
          <button title={zoom>1?'Reduzir':'Ampliar'} aria-label={zoom>1?'Reduzir':'Ampliar'} disabled={starting} onClick={()=>{wake();setZoom(zoom>1?1:1.46)}}>{zoom>1?<ZoomOut/>:<ZoomIn/>}</button>
          <button title="Restaurar vista" aria-label="Restaurar vista" disabled={starting} onClick={home}><RotateCcw/></button>
        </>}
        <button title={sound?'Silenciar':'Ativar som'} aria-label={sound?'Silenciar':'Ativar som'} aria-pressed={sound} onClick={toggleSound}>{sound?<Volume2/>:<VolumeX/>}</button>
        <button title={large?'Sair da tela cheia':'Tela cheia'} aria-label={large?'Sair da tela cheia':'Tela cheia'} ref={launcher} onClick={toggleLarge}>{large?<Minimize2/>:<Maximize2/>}</button>
      </div>
      {!fallback&&!starting&&!expanded&&<span className="studio-gesture"><Rotate3D size={18}/> Arraste para girar</span>}
      <div className="studio-index">
        <button aria-label="Máquina anterior" onClick={()=>cycle(-1)}><ArrowLeft/></button>
        <span>{number(index+1)} <i>/</i> {number(catalog.length)}</span>
        <button aria-label="Próxima máquina" onClick={()=>cycle(1)}><ArrowRight/></button>
      </div>
    </div>
    <div className="studio-rack">
      <button className="rack-back" aria-label="Voltar um modelo" onClick={()=>cycle(-1)}><ChevronLeft size={18}/></button>
      <div className="studio-rail" ref={rail} role="group" aria-label="Selecione uma máquina">
        {catalog.map(p=><button key={p.id} type="button" aria-pressed={plan.id===p.id} aria-label={'Exibir '+p.machine} onClick={()=>select(p.id)}>
          <img src={poster(p.id)} draggable={false} alt=""/>
          <span><strong>{p.coin}</strong><small>{p.machine.split(' ').slice(1).join(' ')}</small></span>
        </button>)}
      </div>
      <button className="rack-next" aria-label="Avançar um modelo" onClick={()=>cycle(1)}><ChevronRight size={18}/></button>
    </div>
  </section></>;
}
