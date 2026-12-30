import * as T from 'three';
import { buildMachine, exploded } from './machine';
import { studioLight } from './finish';
import { passes } from './realism';
import { framingAt, ignitions } from './ignition';
import { bootDuration, confirmedBootDuration, type ModelId } from './catalog';

export type Controls = {
  plan: ModelId;
  active: boolean;
  starting: boolean;
  expanded: boolean;
  reduced: boolean;
  zoom: number;
  reset: number;
  onPower?: ()=>void;
  detail?: number;
  /** The film covers the canvas: keep the model ready, draw nothing. */
  paused?: boolean;
};
const ease=(x:number)=>x*x*(3-2*x);
const openTime=1.5;
const ramp=(t:number,a:number,b:number)=>ease(T.MathUtils.clamp((t-a)/(b-a),0,1));

export function createStudio(canvas:HTMLCanvasElement,initial:Controls, fail:()=>void){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance'});
  renderer.toneMapping=T.NeutralToneMapping;
  renderer.toneMappingExposure=1;
  const scene=new T.Scene();
  const camera=new T.PerspectiveCamera(21,1,20,4500);
  const env=studioLight(renderer);
  scene.environment=env.texture;
  scene.environmentIntensity=.8;
  const key=new T.DirectionalLight(0xffffff,2.5);
  key.position.set(-375,490,660);
  // Geometry stays in the same light space as the camera orbits. Reuse
  // the shadow map until a component actually moves in the exploded view.
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  renderer.shadowMap.autoUpdate=false;
  key.castShadow=true;
  key.shadow.mapSize.setScalar(1536);
  Object.assign(key.shadow.camera,{left:-398,right:398,top:398,bottom:-398,near:190,far:1650});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias=-.00009;
  key.shadow.normalBias=.36;
  key.shadow.radius=1.7;
  let lastShadow=-1;
  // One light here, the lamp and the ring inside the machine. Everything
  // softer belongs to the environment: each extra light is paid per pixel.
  scene.add(key);
  if(!passes.sky){scene.environment=null;scene.add(new T.AmbientLight(0x9a9a9a,1.6))}
  let machine=buildMachine(initial.plan,invalidate);
  scene.add(machine.root);
  let controls=initial;
  let yaw:number=machine.spec.angle, pitch=.235, targetYaw:number=yaw, targetPitch=pitch;
  let width=0,height=0, frame=0, last=0, elapsed=0;
  let power=initial.active&&!initial.starting?1:0, open=0, zoom=1;
  // Light, rotors and switch have different masses, so they never move in step.
  let lever=power, leverSpeed=0, since=power?99:-1, opening=Number(initial.expanded);
  let running=initial.starting, boot=0, intro=1;
  let onscreen=true, disposed=false, pointer:number|null=null, x=0, y=0;
  const target=new T.Vector3();
  let quality=1, slow=0, pace=0, heavy=0, settled=false, mirrorOn=passes.reflection, tick=0;
  const mirrored=new T.WebGLRenderTarget(512,512,{type:T.HalfFloatType,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,samples:0});
  const twin=new T.PerspectiveCamera();
  const lastView=new T.Matrix4();
  const bias=new T.Matrix4().set(.5,0,0,.5,0,.5,0,.5,0,0,.5,.5,0,0,0,1);
  // The polished floor sees the case from below: render it once from there.
  function reflectFloor(){
    const {floor,mirror,dust}=machine;
    const uniforms=mirror.material.uniforms;
    const level=floor.position.y;
    mirror.visible=mirrorOn;
    if(!mirror.visible)return;
    uniforms.strength.value=1.42-.95*open; uniforms.lift.value=open;
    camera.updateMatrixWorld();
    const still=lastView.equals(camera.matrixWorld);
    lastView.copy(camera.matrixWorld);
    if(still&&++tick%3&&uniforms.image.value)return;
    twin.position.copy(camera.position); twin.position.y=2*level-camera.position.y;
    twin.up.set(0,-1,0);
    twin.lookAt(target.x,2*level-target.y,target.z);
    twin.projectionMatrix.copy(camera.projectionMatrix);
    twin.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    twin.updateMatrixWorld();
    const airy=dust.visible;
    floor.visible=dust.visible=false;
    renderer.setRenderTarget(mirrored);
    renderer.clear();
    renderer.render(scene,twin);
    renderer.setRenderTarget(null);
    floor.visible=true; dust.visible=airy;
    uniforms.image.value=mirrored.texture;
    uniforms.project.value.copy(bias).multiply(twin.projectionMatrix).multiply(twin.matrixWorldInverse);
  }
  let moved=false, flow=0, flick=0, flickAt=0;
  const projected=new T.Vector3();
  const room=canvas.closest('.showroom-stage')?.querySelector<HTMLElement>('.studio-room');
  // Where the foot of the back wall lands on screen, in the plane that holds the
  // camera and the machine: height in pixels and distance along the view axis.
  const wallAt=1500;
  // Photograph left over outside the stage, measured on resize.
  const cover={width:0,height:0,above:0,below:0,x:.655,y:.627};
  function wallFoot(elevation:number,distance:number,aimedAt:number){
    const cos=Math.cos(elevation), sin=Math.sin(elevation);
    const back=-wallAt-distance*cos, down=machine.floor.position.y-aimedAt-distance*sin;
    const depth=-back*cos-down*sin, rise=-back*sin+down*cos;
    return {depth, y:-rise/(depth*Math.tan(camera.fov*Math.PI/360))*height/2};
  }
  const marks=canvas.parentElement!.querySelectorAll<HTMLElement>('[data-anchor]');
  let detailZoom=1, focusOffset=0, horizontalOffset=0;
  // 1 while the ignition move owns the camera; eases out if the user takes over.
  let cinema=initial.starting?1:0;
  // Neutral view, the machine's own shots, neutral view again.
  let path=score(initial.plan);
  function score(plan:ModelId){
    const s=machine.spec, front=s.depth/2, core=-s.psu/2;
    const spot={
      body:[0,-.035*s.height,0], deck:[core-s.width*.18,s.height*.33,front-s.offset], intake:[core,0,front],
      psu:[s.width/2+4,0,front-s.offset], side:[(s.width+s.psu)/2,0,0], rear:[0,0,-front],
    };
    const {shots,turns=0}=ignitions[plan];
    const rest={yaw:s.angle as number,pitch:.235,zoom:1,bleed:0,x:0,y:spot.body[1],z:0};
    return [{at:0,...rest},
      ...shots.map(({at,aim,rise=0,shift=0,yaw,pitch,zoom,bleed=0})=>({at,yaw,pitch,zoom,bleed,x:spot[aim][0]+shift*s.width,y:spot[aim][1]+rise*s.height,z:spot[aim][2]})),
      {at:1,...rest,yaw:s.angle+turns*Math.PI*2}];
  }
  const corner=new T.Vector3();
  // Screen bounds of the mounted enclosure, in canvas NDC.
  function bounds(){
    const s=machine.spec, w=(s.width+s.psu+8)/2, h=s.height/2, d=s.depth/2;
    camera.updateMatrixWorld();
    let left=Infinity,right=-Infinity,ceiling=-Infinity;
    for(let i=0;i<8;i++){
      corner.set(i&1?w:-w,i&2?h+4:-h-10,i&4?d+8:-d-8).project(camera);
      left=Math.min(left,corner.x);right=Math.max(right,corner.x);ceiling=Math.max(ceiling,corner.y);
    }
    return {left,right,ceiling};
  }
  function locate(point:T.Object3D){
    point.getWorldPosition(projected).project(camera);
    return [(projected.x+1)*width/2,(1-projected.y)*height/2];
  }
  function resize(repaint=true){
    width=canvas.clientWidth; height=canvas.clientHeight;
    if(!width||!height)return;
    camera.aspect=width/height;
    renderer.setPixelRatio(Math.min(Math.max(devicePixelRatio,1.4),width<680?1.6:1.8,1560/width,1450/height)*quality);
    renderer.setSize(width,height,false);
    const stage=room?.parentElement;
    if(room&&stage){
      const [x,y]=getComputedStyle(room).transformOrigin.split(' ').map(parseFloat);
      Object.assign(cover,{width:room.offsetWidth,height:room.offsetHeight,above:-room.offsetTop,
        below:room.offsetTop+room.offsetHeight-stage.clientHeight,x:x/room.offsetWidth,y:y/room.offsetHeight});
    }
    const reach=Math.min(640,Math.round(height*.62*quality));
    mirrored.setSize(Math.max(64,Math.round(reach*width/height)),Math.max(64,reach));
    lastView.identity();
    // Resizing clears the canvas. Paint before the browser does, or it flashes.
    if(repaint&&canvas.dataset.ready&&!document.hidden){
      cancelAnimationFrame(frame);frame=0;
      draw(last||performance.now());
    }else invalidate();
  }
  function invalidate(){
    if(!frame&&!disposed&&onscreen&&!(controls.paused&&canvas.dataset.ready)&&!document.hidden&&width&&height)frame=requestAnimationFrame(draw);
  }
  function draw(now:number){
    frame=0;
    if(disposed||!onscreen||document.hidden)return;
    const dt=last? Math.min(.25,(now-last)/1000):0;
    last=now;
    elapsed+=dt;
    const {reduced,active,expanded}=controls;
    const s=machine.spec;
    // Sustained load only: a stray slow frame is forgiven by the good ones after it.
    slow=active&&!reduced&&dt>.028?slow+1:Math.max(0,slow-.2);
    if(dt)pace=pace?pace*.88+dt*.12:dt;
    if(slow>14&&!settled){
      // Give up the second render of the scene before giving up sharpness.
      slow=0; heavy||=pace;
      if(mirrorOn)mirrorOn=false;
      else if(quality>.67){quality*=.86;resize(false)}
      else{
        // Nothing left to drop. If it never got faster the display itself is
        // capped (battery saver, background pane): give the picture back.
        settled=true;
        if(pace>heavy*.85){quality=1;mirrorOn=passes.reflection;resize(false)}
      }
    }
    const k=reduced?1:1-Math.exp(-dt*9);
    yaw+=(targetYaw-yaw)*k;
    pitch+=(targetPitch-pitch)*k;
    zoom+=(controls.zoom-zoom)*k;
    opening=reduced?Number(expanded):T.MathUtils.clamp(opening+(expanded?1:-1.15)*dt/openTime,0,1);
    open=ease(opening);
    intro=reduced?1:Math.min(1,intro+dt*1.45);
    const length=(controls.onPower?bootDuration:confirmedBootDuration)/1000;
    if(running){
      boot+=dt/length;
      if(reduced||boot>=1||!active){running=false; boot=1}
    }
    cinema=running?1:cinema*(reduced?0:Math.exp(-dt*7));
    if(cinema<.002)cinema=0;
    const own=ignitions[controls.plan];
    const current=active?ramp(running?boot:1,own.power,own.power+.14):0;
    power+=(current-power)*(reduced?1:1-Math.exp(-dt*(active?15:4)));
    since=!active?-1:reduced?99:since<0?0:since+dt;
    // The switch goes down just before anything answers.
    const throwTo=active&&(!running||boot>own.power*.6)?1:0;
    if(reduced){lever=throwTo;leverSpeed=0}
    else for(let left=dt;left>0;left-=.008){
      const h=Math.min(left,.008);
      leverSpeed+=((throwTo-lever)*1100-leverSpeed*34)*h;
      lever+=leverSpeed*h;
    }
    machine.update({active,power,rocker:lever,expand:opening,elapsed:reduced?0:elapsed,dt,since,length,motion:!reduced});
    const rpm=machine.rpm;
    machine.dust.visible=passes.particles&&!reduced&&(active||rpm>0)&&opening<.02;
    if(machine.dust.visible){
      flow+=dt*rpm*1.5;
      const u=machine.dust.material.uniforms;
      u.flow.value=flow;u.clock.value=elapsed;u.draw.value=Math.min(1,rpm);u.glow.value=power;
      u.pixels.value=renderer.domElement.height/(2*Math.tan(camera.fov*Math.PI/360));
    }
    const shadowPosition=Math.round(open*48);
    if(shadowPosition!==lastShadow){
      lastShadow=shadowPosition;
      renderer.shadowMap.needsUpdate=true;
    }
    // Each machine has its own camera path (ignition.ts), blended out by `cinema`.
    const shot=framingAt(path,cinema?boot:1);
    let swing=shot.yaw-s.angle;
    if(!running)swing=Math.atan2(Math.sin(swing),Math.cos(swing));
    const angle=yaw+(1-ease(intro))*.59+swing*cinema;
    const elevation=pitch+(shot.pitch-.235)*cinema+open*.18;
    // From behind, the flat lid mirrors the key straight into the lens. Dim it
    // there, as a gaffer would, whether the path or the visitor turned the case.
    const facing=Math.max(0,Math.cos(angle-2.63))**3;
    key.intensity=2.5*(1-.86*facing);
    const a=Math.abs(Math.sin(angle)), b=Math.abs(Math.cos(angle));
    const wide=(s.width+s.psu+8+open*275), deep=s.depth+open*235;
    const horizontal=a*deep+b*wide;
    const vertical=(s.height+12+open*154)*Math.cos(elevation)+(b*deep+a*wide)*Math.sin(elevation);
    // The canvas bleeds past its frame so the case never meets a hard edge.
    // Framing still uses the parent box, which is the area free of interface.
    const frameWidth=canvas.parentElement?.clientWidth||width, frameHeight=canvas.parentElement?.clientHeight||height;
    const overscan=height/frameHeight, aspect=frameWidth/height;
    const size=Math.max(vertical*1.11*overscan,horizontal*1.12/aspect);
    const radius=size/(2*Math.tan(camera.fov*Math.PI/360));
    const nearZoom=1+(shot.zoom-1)*cinema;
    const detail=expanded?controls.detail:undefined;
    const desiredZoom=detail===undefined?1:1.14;
    detailZoom+=(desiredZoom-detailZoom)*k;
    focusOffset+=((detail===0?.16:detail===1?-.08:0)-focusOffset)*k;
    horizontalOffset+=((detail===1?.18:detail===2?-.05:0)-horizontalOffset)*k;
    const dist=radius/(zoom*nearZoom*detailZoom);
    target.set(shot.x*cinema,
      s.height*(-.035+.064*open+focusOffset)+(shot.y+s.height*.035)*cinema+open*exploded*.72,
      shot.z*cinema+open*15+s.depth*horizontalOffset);
    const bleed=(width-frameWidth)/2;
    let reached=dist, slide=0;
    const aim=(distance:number,dx:number,dy:number)=>{
      camera.position.set(Math.sin(angle)*Math.cos(elevation),Math.sin(elevation),Math.cos(angle)*Math.cos(elevation)).multiplyScalar(distance).add(target);
      camera.lookAt(target);
      camera.setViewOffset(width,height,bleed+dx,dy,width,height);
    };
    aim(dist,0,0);
    if(cinema>0){
      const fit=(1-open)**3*(1-shot.bleed);
      // Ease the dolly back until the whole width fits, then slide the case
      // under the header line. The base may still drop behind the model rail.
      const inset=overscan>1.05?.045:.015;
      const from=2*(overscan>1.05?.115:inset)*frameWidth/width-1, to=2*(1-inset)*frameWidth/width-1;
      let view=bounds(), reach=dist;
      for(let pass=0;pass<2;pass++){
        const span=(view.right-view.left)/(to-from);
        if(span<=1)break;
        reach*=1+(span-1)*1.04*fit;
        aim(reach,0,0);
        view=bounds();
      }
      const dx=Math.max(0,view.right-to)-Math.max(0,from-view.left);
      const dy=Math.max(0,view.ceiling-(frameHeight/height*.975));
      reached=reach; slide=dy*fit*height/2;
      aim(reach,dx*fit*width/2,-dy*fit*height/2);
    }
    if(room){
      const rest=wallFoot(.235,radius,-s.height*.035), now=wallFoot(elevation,reached,target.y);
      const scale=T.MathUtils.clamp(rest.depth/now.depth,1,1.7);
      const grown=(scale-1)*cover.height, wide=(scale-1)*cover.width;
      const shiftY=T.MathUtils.clamp(now.y-rest.y+slide,-Math.max(0,cover.below+grown*(1-cover.y)),Math.max(0,cover.above+grown*cover.y));
      // Only the cinematic arc is a camera move. Dragging turns the machine itself.
      const arc=T.MathUtils.clamp(own.turns?0:Math.sin(swing*cinema)*-.2*width,-wide*(1-cover.x),wide*cover.x);
      room.style.transform='translate3d('+arc.toFixed(1)+'px,'+shiftY.toFixed(1)+'px,0) scale('+scale.toFixed(4)+')';
    }
    try {reflectFloor();renderer.render(scene,camera)} catch {fail();return}
    if(expanded)marks.forEach((mark,i)=>{
      const [u,v]=locate(machine.markers[i]);
      const offset=(height-canvas.parentElement!.clientHeight)/2;
      mark.style.transform='translate3d('+u+'px,'+(v-offset)+'px,0) translate(-50%,-50%)';
      mark.style.visibility=open>.66 && u>15 && u<width-15 && v>offset+15 && v<height-offset-15?'visible':'hidden';
    });
    if(!canvas.dataset.ready)canvas.dataset.ready="true";
    const diff=Math.abs(targetYaw-yaw)+Math.abs(targetPitch-pitch)+Math.abs(Number(expanded)-opening)+Math.abs(controls.zoom-zoom)+Math.abs(power-current)+Number(!active&&rpm>0)+Math.abs(lever-throwTo);
    if((active&&!reduced)||intro<1||diff>.0003||running||cinema>0)invalidate();
    else last=0;
  }

  function reset(){
    targetYaw=machine.spec.angle;
    targetPitch=.235;
    yaw=targetYaw+Math.atan2(Math.sin(yaw-targetYaw),Math.cos(yaw-targetYaw));
  }
  function update(next:Controls){
    if(next.plan!==controls.plan){
      const old=machine;
      machine=buildMachine(next.plan,invalidate);
      lastShadow=-1;
      scene.remove(old.root);
      old.dispose();
      scene.add(machine.root);
      reset(); yaw=targetYaw; pitch=targetPitch;
      intro=0; power=next.active&&!next.starting?1:0;
      lever=power; leverSpeed=0; since=power?99:-1;
      opening=Number(next.expanded); open=opening; running=false;
      lastView.identity();
      path=score(next.plan);
    }
    if(!next.starting)running=false;
    if(next.reset!==controls.reset)reset();
    if(controls.paused&&!next.paused){
      // Take over exactly where the film is: same angle, same state, no entrance.
      intro=1; last=0; lastView.identity();
      power=next.active?1:0; lever=power; leverSpeed=0; since=power?99:-1;
    }
    if(next.expanded&&next.detail!==controls.detail){
      reset();
      if(next.detail===0){targetYaw=.42;targetPitch=.29}
      if(next.detail===1){targetYaw=.84;targetPitch=.12}
      if(next.detail===2){targetYaw=1.15;targetPitch=.53}
    }
    if(next.starting&&(!controls.starting||controls.plan!==next.plan)){
      reset(); running=true; boot=0; cinema=1; since=-1;
    }
    controls=next;
    invalidate();
  }
  function turn(dx:number,dy:number){
    if(running)running=false;
    targetYaw+=dx; targetPitch=T.MathUtils.clamp(targetPitch+dy,.04,1.05);
    invalidate();
  }
  function down(e:PointerEvent){
    if(pointer!==null||e.button!==0)return;
    moved=false;pointer=e.pointerId;x=e.clientX;y=e.clientY;flick=0;flickAt=performance.now();
    canvas.setPointerCapture(e.pointerId);
  }
  function move(e:PointerEvent){
    if(pointer!==e.pointerId){
      if(!controls.onPower||running||controls.paused||controls.expanded)return;
      const [u,v]=locate(machine.rocker);
      const over=camera.position.z>machine.spec.depth/2&&Math.hypot(e.offsetX-u,e.offsetY-v)<24;
      canvas.style.cursor=over?'pointer':'';
      canvas.title=over?(controls.active?'Desligar máquina':'Ligar máquina'):'';
      return;
    }
    if(!moved && Math.hypot(x-e.clientX,y-e.clientY)<4)return;
    moved=true;
    const swipe=(x-e.clientX)*5/width, now=performance.now();
    flick=flick*.6+.4*swipe/Math.max(.008,(now-flickAt)/1000); flickAt=now;
    turn(swipe,(e.clientY-y)*2/height);
    x=e.clientX;y=e.clientY;
  }
  function clickSwitch(e:PointerEvent){
    if(e.pointerId!==pointer||moved||controls.paused||controls.expanded||!controls.onPower||running)return;
    const rect=canvas.getBoundingClientRect();
    machine.rocker.getWorldPosition(projected).project(camera);
    const dx=e.clientX-rect.left-(projected.x+1)*rect.width/2;
    const dy=e.clientY-rect.top-(1-projected.y)*rect.height/2;
    if(camera.position.z>machine.spec.depth/2&&Math.hypot(dx,dy)<24)controls.onPower();
  }
  function up(e:PointerEvent){
    if(e.pointerId!==pointer)return;
    pointer=null;
    // Let go while moving and the case keeps some of its momentum.
    if(moved&&!controls.reduced&&performance.now()-flickAt<70)turn(T.MathUtils.clamp(flick*.2,-.75,.75),0);
  }
  function keys(e:KeyboardEvent){
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home'].includes(e.key))return;
    e.preventDefault();
    if(e.key==='Home'){reset();invalidate();return}
    turn(e.key==='ArrowLeft'?.34:e.key==='ArrowRight'?-.34:0,e.key==='ArrowUp'?.14:e.key==='ArrowDown'?-.14:0);
  }
  const observer=new ResizeObserver(()=>resize());
  const visibility=new IntersectionObserver(([entry])=>{onscreen=entry.isIntersecting;last=0;invalidate()});
  observer.observe(canvas);visibility.observe(canvas);
  canvas.addEventListener('pointerdown',down);
  canvas.addEventListener('pointermove',move);
  canvas.addEventListener('pointerup',clickSwitch);
  canvas.addEventListener('lostpointercapture',up);
  canvas.addEventListener('keydown',keys);
  canvas.addEventListener('webglcontextlost',fail);
  document.addEventListener('visibilitychange',invalidate);
  resize();
  return { update, dispose(){
    disposed=true;
    cancelAnimationFrame(frame);
    visibility.disconnect();observer.disconnect();
    canvas.removeEventListener('pointerdown',down);
    canvas.removeEventListener('pointermove',move);
    canvas.removeEventListener('pointerup',clickSwitch);
    canvas.removeEventListener('lostpointercapture',up);
    canvas.removeEventListener('keydown',keys);
    canvas.removeEventListener('webglcontextlost',fail);
    document.removeEventListener('visibilitychange',invalidate);
    machine.dispose(); key.shadow.dispose(); mirrored.dispose(); env.dispose(); renderer.dispose();
    delete canvas.dataset.ready;
  }};
}
