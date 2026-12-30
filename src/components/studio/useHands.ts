import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/** The film plays until someone takes hold of the machine; from then on it is the live model. */
export function useHands(locked:boolean){
  const [hands,setHands]=useState(false);
  const [asleep,setAsleep]=useState(true);
  const [ready,setReady]=useState(false);
  const grip=useRef<{x:number;y:number}|null>(null);
  useEffect(()=>{
    // Prepare the model once the page is quiet, so the first drag answers at once.
    const timer=setTimeout(()=>setAsleep(false),2600);
    return ()=>clearTimeout(timer);
  },[]);
  const onReady=useCallback(()=>setReady(true),[]);
  return {
    asleep, ready, onReady, hands,
    /** Wake the model for controls that need it (zoom, exploded view). */
    wake:()=>setAsleep(false),
    release:()=>setHands(false),
    grips:{
      onPointerEnter:()=>setAsleep(false),
      onPointerDown:(e:PointerEvent)=>{setAsleep(false);if(e.button===0)grip.current={x:e.clientX,y:e.clientY}},
      onPointerMove:(e:PointerEvent)=>{
        const g=grip.current;
        if(g&&!locked&&Math.hypot(e.clientX-g.x,e.clientY-g.y)>4)setHands(true);
      },
      onPointerUp:()=>{grip.current=null},
      onPointerCancel:()=>{grip.current=null},
      onKeyDown:(e:KeyboardEvent)=>{
        if(locked)return;
        if(e.key.startsWith('Arrow')){setAsleep(false);setHands(true)}
        if(e.key==='Home')setHands(false);
      },
    },
  };
}
