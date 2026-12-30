import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { models, poster, type ModelId } from './catalog';
import type { Controls, createStudio } from './engine';
import './studio.css';

type Props = {
  plan: ModelId;
  active: boolean;
  starting: boolean;
  expanded?: boolean;
  zoom?: number;
  reset?: number;
  onFallback?: (failed:boolean)=>void;
  onPower?: ()=>void;
  detail?: number;
  onInspect?: (index:number)=>void;
  /** Load the model without drawing it. */
  paused?: boolean;
  /** Hold the download until someone reaches for the machine. */
  asleep?: boolean;
  onReady?: ()=>void;
};

export default function Viewer({plan,active,starting,expanded=false,zoom=1,reset=0,onFallback,onPower,detail,onInspect,paused=false,asleep=false,onReady}:Props){
  const canvas=useRef<HTMLCanvasElement>(null);
  const scene=useRef<ReturnType<typeof createStudio>|null>(null);
  const reduced=!!useReducedMotion();
  const [failed,setFailed]=useState(false);
  const state:Controls={plan,active,starting,expanded,zoom,reset,reduced,onPower,detail,paused};
  const current=useRef(state);

  useEffect(()=>{
    current.current=state;
    scene.current?.update(state);
  },[plan,active,starting,expanded,zoom,reset,reduced,onPower,detail,paused]);
  useEffect(()=>{onFallback?.(failed)},[failed,onFallback]);
  useEffect(()=>{
    const el=canvas.current;
    if(!el||failed||asleep)return;
    let cancelled=false;
    function fallback(){if(!cancelled)setFailed(true)}
    const observer=new IntersectionObserver(([entry])=>{
      if(!entry.isIntersecting)return;
      observer.disconnect();
      import('./engine').then(({createStudio})=>{
        if(cancelled)return;
        if(!el.getContext('webgl2',{antialias:true,alpha:true,powerPreference:'high-performance'})){fallback();return}
        scene.current=createStudio(el,current.current,fallback);
        // Shaders compile on the first frame: announce the model once it is on the canvas.
        const settle=()=>{if(cancelled)return;if(el.dataset.ready)onReady?.();else requestAnimationFrame(settle)};
        settle();
      }).catch(fallback);
    },{rootMargin:'180px'});
    observer.observe(el);
    return ()=>{
      cancelled=true;
      observer.disconnect();
      scene.current?.dispose();
      scene.current=null;
    };
  },[failed,asleep]);

  return <div className="studio-view" data-fallback={failed}>
    {!failed&&<canvas ref={canvas} tabIndex={0} role="img"
      aria-label={models[plan].name+' em 3D. Arraste para girar ou use as setas. Home restaura o ângulo.'} />}
    {onInspect&&!failed&&[0,1,2].map(i=><button key={i} className="studio-mark" data-anchor={i} aria-label={'Inspecionar '+['controle','ventoinhas','placas'][i]} aria-pressed={detail===i} hidden={!expanded}
      data-selected={detail===i} onClick={()=>onInspect(i)}>{i+1}</button>)}
    <img src={poster(plan,active)} alt={failed?models[plan].name:''} draggable={false} decoding="async" />
  </div>;
}
