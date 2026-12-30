import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { bootDuration, reel, scene, type ModelId } from './catalog';

type Props = {
  plan: ModelId;
  active: boolean;
  starting: boolean;
  /** Length of the start-up in the interface, in ms. The film follows it. */
  duration?: number;
  /** The live model took over. */
  away?: boolean;
};

/** Path-traced scene of a machine: a still, its start-up film and the running loop. */
export default function Film(props:Props){
  // A new machine is a new reel: remounting drops the previous download.
  return <Reel key={props.plan} {...props}/>;
}

function Reel({plan,active,starting,duration=bootDuration,away=false}:Props){
  const host=useRef<HTMLDivElement>(null), boot=useRef<HTMLVideoElement>(null), run=useRef<HTMLVideoElement>(null);
  const reduced=!!useReducedMotion();
  const [take,setTake]=useState<'still'|'boot'|'run'>('still');
  const [near,setNear]=useState(false);
  const [seen,setSeen]=useState(true);
  const [lit,setLit]=useState(active);

  useEffect(()=>{
    const watcher=new IntersectionObserver(([entry])=>{setSeen(entry.isIntersecting);if(entry.isIntersecting)setNear(true)},{rootMargin:'160px'});
    watcher.observe(host.current!);
    return ()=>watcher.disconnect();
  },[]);
  useEffect(()=>{if(active)setLit(true)},[active]);
  useEffect(()=>{
    if(!active||reduced){setTake('still');return}
    const film=(starting?boot:run).current;
    if(!film)return;
    let live=true;
    if(starting){film.currentTime=0;film.playbackRate=bootDuration/duration}
    // The lit still stays underneath, so a refused or late video costs nothing.
    film.play().then(()=>{if(live)setTake(starting?'boot':'run')}).catch(()=>{if(live)setTake('still')});
    return ()=>{live=false};
  },[active,starting,reduced,near,duration]);
  useEffect(()=>{
    const film=take==='boot'?boot.current:take==='run'?run.current:null;
    if(!film||take==='boot')return;
    const sync=()=>{if(away||!seen||document.hidden)film.pause();else film.play().catch(()=>{})};
    sync();
    document.addEventListener('visibilitychange',sync);
    return ()=>{document.removeEventListener('visibilitychange',sync);film.pause()};
  },[take,away,seen]);

  // While starting, the dark still is the ground: the film itself lights the room.
  const ground=active&&!(starting&&!reduced);
  return <div className="studio-film" ref={host} data-take={take} data-away={away} aria-hidden="true">
    <img src={scene(plan)} alt="" draggable={false} decoding="async" fetchPriority="high"/>
    {lit&&<img src={scene(plan,true)} alt="" draggable={false} decoding="async" data-on={ground}/>}
    {near&&!reduced&&<>
      <video ref={run} src={reel(plan,'run')} muted playsInline loop preload={active?'auto':'none'} data-show={take==='run'}/>
      <video ref={boot} src={reel(plan,'boot')} muted playsInline preload="auto" data-show={take==='boot'}/>
    </>}
  </div>;
}
