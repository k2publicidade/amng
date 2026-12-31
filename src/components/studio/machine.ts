import * as T from 'three';
import { floorShadow, models, type ModelId } from './catalog';
import { fills, ignitions } from './ignition';
import { badge, blue, bounce, grain, grille, rolledSheet, label, portLabels, red, ratingLabel, ringGlow } from './finish';
import { airborne, emitterGlow, floorMirror, floorSize, haze, hazeCone, litBlades, occlusionMaps, ringLeds, ringSweep, passes, rotorSheen, sweptBlades, wearMap, weather } from './realism';
import { group, batch, tools, place } from './parts';

/** Everything that changes from one frame to the next. */
export type Pose={
  active:boolean; power:number; rocker:number; expand:number; elapsed:number; dt:number;
  /** Seconds since the start-up began: 99 when already running, -1 when off. */ since:number;
  /** Length of the start-up in seconds. */ length:number;
  motion:boolean;
};
/** One intake with everything that turns or glows together with it. */
type Rig={
  at:number; pace:number; rpm:number; angle:number;
  tips:{value:number}; state:{value:T.Vector3};
  carbon:T.MeshStandardMaterial; shutter:T.MeshStandardMaterial; smear:T.MeshStandardMaterial;
  streak:T.MeshBasicMaterial; glare:T.MeshBasicMaterial; light:T.MeshStandardMaterial;
  rotors:T.Group[]; trails:T.Group[]; discs:T.Mesh[]; y:number;
};
// A discharge lamp striking: two false starts, then a steady rise.
/** How far the opened machine rises off the floor, in millimetres. */
export const exploded=84;
const strike=(t:number)=>t<0?0:t<.05?.85:t<.13?.06:t<.19?.7:t<.31?.1:T.MathUtils.smoothstep(t,.28,.95);
const glide=(x:number)=>x<=0?0:x>=1?1:x*x*x*(x*(6*x-15)+10);

export function buildMachine(id:ModelId,onLoad:()=>void=()=>{}) {
  const spec=models[id];
  const { width:w, height:h, depth:d, fans, blades, psu, cap, offset }=spec;
  const { box, disk, ring, pipe, plate, fanCase, blade, mesh, nut, lens, slot, hole }=tools();
  const root=new T.Group();
  const frame=group(root,-psu/2);
  const front=d/2, rear=-front, bottom=-h/2, top=h/2;
  const dark = id==='etc' || id==='kda';
  const v = grain();
  const worn = wearMap();
  const metal=(color:string,metalness=.8,roughness=.32)=>new T.MeshStandardMaterial({color,metalness,roughness});
  // Each material keeps its own roughness band: chrome, satin, moulded, rubber.
  const steel=weather(metal('#a7a8aa',1,.34),worn,{tone:.05,rough:.12,bump:0});
  const wire=weather(metal('#6f7073',.95,.3),worn,{tone:.07,rough:.17,bump:0,grain:30});
  const socket=metal('#0d0d0e',0,.86);
  const jacket=weather(metal('#29292a',0,.6),worn,{tone:.1,rough:.12,bump:.05,grain:22});
  const pcb=weather(metal('#191c24',0,.5),worn,{tone:.16,rough:.12,bump:.05,grain:28});
  const alloy=metal(dark?'#666666':id==='sc'?'#bcbcbd':'#b6b7b9',.9,.36);
  const brushed=alloy.clone();
  // Seen from behind, the bare lid faces the brightest softbox of the studio.
  alloy.envMapIntensity=id==='sc'?.6:.88;
  brushed.map=rolledSheet();
  brushed.bumpMap=v; brushed.bumpScale=.049; brushed.roughnessMap=v;
  brushed.roughness=.4;
  brushed.envMapIntensity=.86;
  weather(brushed,worn,{tone:.05,rough:.13,bump:0,scratch:.2});
  // The lid faces the lamps: a darker, more used sheet keeps it below paper white.
  const lid=alloy.clone(); lid.color.multiplyScalar(id==='sc'?.78:.84); lid.map=brushed.map; lid.roughness=.42;
  lid.roughnessMap=v; lid.bumpMap=v; lid.bumpScale=.03;
  weather(lid,worn,{tone:.018,rough:.035,bump:0,scratch:.11});
  alloy.roughnessMap=v; alloy.bumpMap=v; alloy.bumpScale=.024;
  weather(alloy,worn,{tone:.016,rough:.03,bump:0,scratch:.09});
  // Narrow ribs: a wide, even highlight survives at a few pixels, grain does not.
  const rail=metal(dark?'#5c5c5d':'#a2a3a5',.85,.5);
  const edge=weather(metal('#747576',1,.27),worn,{tone:.08,rough:.13,bump:0});
  // Powder coat: orange peel over folded steel.
  const graphite=weather(metal('#343435',.1,.63),worn,{tone:.12,rough:.1,bump:.11,grain:38,scratch:.12});
  // Three blacks: powder coat on the chassis, satin moulding on the fans, gloss on the badge.
  const satin=weather(metal('#222223',0,.43),worn,{tone:.06,rough:.12,bump:0,scratch:.1});
  const gloss=metal('#0e0e0f',0,.14);
  const well=new T.MeshBasicMaterial({color:'#030303'});
  const fins=weather(metal('#66686b',.92,.42),worn,{tone:.05,rough:.12,bump:0,grain:34});
  const polymer=weather(metal('#262627',0,.54),worn,{tone:.12,rough:.11,bump:.08,grain:36,scratch:.08});
  const rubber=weather(metal('#171718',0,.88),worn,{tone:.12,rough:.07,bump:.06,grain:26});
  const swept=sweptBlades(blades), sheen=rotorSheen();
  const glowColor=models[id].led;
  const air=haze(glowColor);
  const stripe=metal(red,.24,.38);
  const cord=metal(blue,.22,.44);
  const silk=(map:T.Texture)=>new T.MeshBasicMaterial({map,transparent:true,depthWrite:false});
  // Screen print takes the light of the sheet below it. The emissive floor keeps
  // the brand colours readable on the shaded side.
  const ink=(map:T.Texture)=>new T.MeshStandardMaterial({map,emissiveMap:map,emissive:'#ffffff',emissiveIntensity:.34,color:'#c9c9c9',roughness:.82,metalness:0,envMapIntensity:.22,alphaTest:.02,transparent:true,depthWrite:false});
  const shades=occlusionMaps();
  const seam=new T.MeshBasicMaterial({map:shades.strip,color:0x000000,transparent:true,depthWrite:false});
  const falloff=new T.MeshBasicMaterial({map:shades.fall,color:0x000000,transparent:true,depthWrite:false,opacity:dark?.24:.3});
  const redWash=new T.MeshBasicMaterial({map:shades.wash,color:red,transparent:true,depthWrite:false,blending:T.AdditiveBlending,opacity:.42});
  const pocket=new T.MeshBasicMaterial({map:shades.spot,color:0x000000,transparent:true,depthWrite:false});
  const labelDepth=psu ? (d-offset-42)*.95 : (d-62)*.98;
  const print=ink(label(id,dark,labelDepth/(psu?h-9:h-cap-8)));
  const rating=ink(ratingLabel(id)); rating.color.set('#8d8e90');
  const logo=silk(badge());
  const led=metal('#1c1c1d',.1,.4);
  led.emissive.set(glowColor);
  const leds=ringLeds();
  led.emissiveMap=leds;
  const indicator=metal('#500714',.2,.2);
  indicator.emissive.set(red);
  const lamp=metal('#1c1c1d',.2,.4);
  lamp.emissive.set(glowColor);
  const gold=metal('#b98f3e',1,.3);
  const sleeve=metal('#1b1b1d',.05,.62);
  // Raised enamel bars of the emblem: they have a thickness, so they shade and shine like parts.
  const enamel=metal(red,.05,.36), enamelBlue=metal(blue,.05,.36);
  const glow=ringGlow();
  const reflect=new T.MeshBasicMaterial({map:bounce(),color:glowColor,blending:T.AdditiveBlending,transparent:true,depthWrite:false});
  // Names travel with the geometry to Blender (scripts/studio/export.html).
  for(const [name,material] of Object.entries({steel,gold,sleeve,enamel,enamelBlue,wire,socket,jacket,pcb,alloy,brushed,lid,rail,edge,graphite,satin,gloss,well,fins,polymer,rubber,stripe,cord,print,logo,rating,led,indicator,lamp,seam,falloff,redWash,pocket,air,reflect}))material.name=name;
  const score=ignitions[id];
  // The flag of the emblem sits where the print leaves room for it.
  function emblem(p:T.Object3D,W:number,H:number,z:number){
    const A=labelDepth/(psu?h-9:h-cap-8), u=48*2.16, tall=u*.148*A/1024*H;
    for(let i=0;i<4;i++){
      const y=(.5-(478+2.16*A*(-30+i*12+3.55))/1024)*H;
      box(p,enamelBlue,u*.14/1024*W,tall,.3,((107+u*.075)/1024-.5)*W,y,z+.02,.1);
      box(p,enamel,u*.85/1024*W,tall,.3,((107+u*.575)/1024-.5)*W,y,z+.02,.1);
    }
  }
  const rigs:Rig[]=[];
  function rig(at:number,pace:number):Rig{
    const tips={value:0}, state={value:new T.Vector3(fills[score.fill],0,0)};
    const carbon=litBlades(metal('#262627',.04,.44),tips,glowColor);
    carbon.side=T.DoubleSide; carbon.transparent=true;
    const shutter=litBlades(metal('#262627',.04,.44),tips,glowColor);
    shutter.side=T.DoubleSide; shutter.transparent=true; shutter.depthWrite=false;
    const smear=new T.MeshStandardMaterial({map:swept,transparent:true,depthWrite:false,roughness:.72,metalness:0,envMapIntensity:.6,color:'#a8a8a8',opacity:0});
    const streak=new T.MeshBasicMaterial({map:sheen,transparent:true,depthWrite:false,blending:T.AdditiveBlending,opacity:0});
    const glare=new T.MeshBasicMaterial({map:glow,color:glowColor,blending:T.AdditiveBlending,transparent:true,depthWrite:false,opacity:0});
    const light=metal('#1c1c1d',.1,.4);
    light.emissive.set(glowColor); light.emissiveMap=leds; ringSweep(light,state);
    Object.entries({carbon,shutter,smear,streak,glare,light}).forEach(([name,m])=>{m.name=name});
    const made={at,pace,rpm:0,angle:rigs.length*1.27,tips,state,carbon,shutter,smear,streak,glare,light,rotors:[],trails:[],discs:[],y:0};
    rigs.push(made);
    return made;
  }
  const layers:{node:T.Group,base:T.Vector3,delta:T.Vector3,at:number,tilt:number,turn:number}[]=[];
  // `at` staggers the exploded view the way a technician would open the case.
  function layer(parent:T.Group,x:number,y:number,z:number,dx:number,dy:number,dz:number,at=0,tilt=0){
    const node=group(parent,x,y,z);
    layers.push({node,base:node.position.clone(),delta:new T.Vector3(dx,dy,dz),at,tilt,turn:0});
    return node;
  }

  function shade(parent:T.Group,m:T.Material,w:number,h:number,x:number,y:number,z:number){
    if(passes.occlusion)plate(parent,m,w,h,x,y,z);
  }
  function bolt(parent:T.Group,x:number,y:number,z:number,r=3.6){
    shade(parent,pocket,r*4.6,r*4.6,x+r*.18,y-r*.3,z+.12);
    disk(parent,rubber,r*1.24,.9,x,y,z,16);
    const lean=(k:number)=>(Math.sin(x*12.9+y*78.2+z*3.1+k)*43758.5%1)*.075;
    const head=group(parent,x,y,z); head.rotation.set(lean(1),lean(2),(x*1.7+y*2.3+z)%1.05);
    nut(head,steel,r,1.8,0,0,1);
    disk(head,graphite,r*.52,.35,0,0,2,6);
  }

  function fan(parent:T.Group,x:number,y:number,z:number,size:number,own:Rig,mini=false,back=false,unlit=false){
    const unit=group(parent,x,y,z);
    if(back) unit.rotation.y=Math.PI;
    unit.scale.setScalar(size/124);
    const shell=unlit ? rubber : id==='sc' ? alloy : satin;
    fanCase(unit,shell,mini?0:rigs.indexOf(own)+(back?5:0));
    // A rear spider supports the axle but leaves the intake open.
    if(mini)disk(unit,rubber,56,1,0,0,-28);
    else{
      disk(unit,polymer,15,10,0,0,-23);
      for(let i=0;i<4;i++){
        const support=box(unit,jacket,8,48,4,0,0,-26);
        const a=i*Math.PI/2+Math.PI/4;
        support.position.set(34*Math.sin(a),34*Math.cos(a),-26);
        support.rotation.z=-a;
      }
    }
    ring(unit,edge,55,.95,.7);
    ring(unit,own.light,53.2,1.35,-.5);
    if(!mini&&!back){
      // Moulded frame: corner pads, a stepped lip and stiffening ribs between them.
      for(const sx of [-1,1])for(const sy of [-1,1]){
        disk(unit,shell,8.4,1.2,sx*51.6,sy*51.6,.9,48);
      }
    }
    const rotor=group(unit,0,0,-14);
    own.rotors.push(rotor);
    const count=mini?7:blades;
    for(let k=0;k<count;k++) blade(rotor,own.carbon,count).rotation.z=k*Math.PI*2/count;
    if(!back&&!unlit&&passes.blur){
      const disc=plate(unit,own.smear,106,106,0,0,-8.6);
      disc.renderOrder=2; own.discs.push(disc);
      plate(unit,own.streak,106,106,0,0,-8.2).renderOrder=3;
    }
    if(!mini&&!back){
      if(passes.volume){
        const cone=mesh(unit,'haze',hazeCone,air);
        cone.renderOrder=8;
      }
      // Blade positions sampled inside the open-shutter interval.
      for(let i=0;i<4;i++){
        const ghost=group(rotor);
        for(let k=0;k<count;k++) blade(ghost,own.shutter,count).rotation.z=k*Math.PI*2/count;
        own.trails.push(ghost);
      }
    }
    disk(unit,polymer,17,18,0,0,-10,48);
    disk(unit,graphite,14.8,1,0,0,-.4,48);
    ring(unit,edge,15,.55,.5,48);
    const guard=group(unit);
    // Badge clipped into the inner ring of the grille: it stays put, the rotor turns behind it.
    if(!back){
      disk(guard,gloss,16.6,3.2,0,0,7.6,48);
      if(mini)plate(guard,logo,17,17,0,0,9.32).renderOrder=5;
      else for(let i=0;i<4;i++){
        box(guard,enamelBlue,1.75,1.85,.8,-5.3,4.8-i*3.12,9.4,.25);
        box(guard,enamel,10.5,1.85,.8,1,4.8-i*3.12,9.4,.25);
      }
      guard.rotation.z=(rigs.indexOf(own)%2?-1:1.4)*.012;
    }
    for(const sign of [-1,1]) for(const side of [-1,1]){
      const u=sign*52, t=side*52;
      if(mini||back)bolt(guard,u,t,back?2:3.4,3.7);
      else{
        // The wire ends in an eye, and the screw clamps it to the frame.
        const eye=group(guard,u,t,2.6); ring(eye,wire,5.1,1.2,0,36);
        const head=group(guard,u,t,4.2); head.rotation.z=(u*1.7+t*2.3+y)%1.05;
        nut(head,steel,4.4,2.2,0,0,.4); disk(head,socket,2,.35,0,0,1.55,6);
        for(let i=0;i<6;i++){const r=(17+i*7.25)*Math.SQRT1_2; lens(guard,wire,1.75,1.5,sign*r,side*r,4.9);}
      }
      pipe(guard,wire,1.25,[[u*.915,t*.915,2.8],[u*.86,t*.86,5],[u*.76,t*.76,6.3],[u*.46,t*.46,6.4],[u*.2,t*.2,6.4]]);
    }
    for(let i=0;i<(mini?4:6);i++) ring(guard,wire,17+i*(mini?11.8:7.25),mini?1.5:.95,mini?6:4.6,mini?36:80);
    // Light spill lies on the intake plane, so perspective keeps it in the case.
    if(!back)plate(unit,own.glare,150,150,0,0,1.5).renderOrder=4;
  }
  // Front intake and rear exhaust detach independently from the control deck.
  
  const baffles:T.Mesh[]=[];
  const pitch=(h-cap-4)/fans;
  const face=layer(frame,0,0,front,0,-8,138,.17,.035);
  const exhaust=layer(frame,0,0,rear,0,0,-97,.22,-.03);
  for(const end of [face,exhaust]){
    const sign=end===face?1:-1;
    for(let i=0;i<=fans;i++)box(end,polymer,w-1,4,6,0,bottom+2+pitch*i,-30*sign,1);
    // A black baffle closes the light gap when the case is mounted.
    const baffle=box(end,socket,w-3,h-cap-6,1,0,-cap/2,-33*sign);
    baffles.push(baffle);
    for(const side of [-1,1]){
      box(end,graphite,3,h-cap-5,30,side*(w/2-2),-cap/2,-18*sign,1);
      box(end,edge,1,h-cap-12,3,side*(w/2-.5),-cap/2,-29*sign,.4);
    }
  }
  // The control deck throws a soft shade over the top of the intake frame.
  shade(face,seam,w-4,26,0,h/2-cap-14,2.35);
  for(let i=0;i<fans;i++){
    const y=bottom+2+pitch*(i+.5);
    const own=rig(score.fans[i],1);
    own.y=y;
    fan(face,0,y,0,Math.min(w-3,pitch-1),own);
    fan(exhaust,0,y,0,Math.min(w-3,pitch-1),own,false,true);
  }
  if(id==='etc'){
    // Anodised mesh door and a raised seam on the silent rack enclosure.
    const door=silk(grille()); door.name='mesh';
    plate(face,door,w-6,h-cap-7,0,-cap/2,10).renderOrder=6;
    for(const sign of [-1,1])box(face,graphite,4,h-cap-3,10,sign*(w/2-2),-cap/2,6,1);
  }
  const controller=layer(frame,0,top-cap/2,0,0,102,0,0,.045);
  if(offset>25){
    const bridge=layer(frame,0,top-cap+1,front-offset/2,0,42,0,.05,.03);
    box(bridge,lid,w,3,offset,0,0,0,1);
    for(const side of [-1,1]){
      box(bridge,edge,5,1.6,offset-34,side*w*.35,2,14,.5);
    }
  }
  const deck=front-offset;
  box(controller,graphite,w,cap,d-offset,0,0,-offset/2,2);
  box(controller,lid,w+1,3,d-offset+1,0,cap/2,-offset/2,1.2);
  const panel=group(controller,0,0,deck);
  panel.scale.set(w/148,cap/30,1);
  box(panel,polymer,145,27,1,0,0,0,1.4);
  plate(panel,silk(portLabels()),144,27,0,0,1);
  for(const sign of [-1,1]) bolt(panel,sign*69.4,sign*-9.4,1,1.7);
  // Rocker switch, ethernet jack, reset and two light pipes.
  // Snap-in switch: a flanged frame around a well, the key rocks inside it.
  box(panel,socket,17,15,.5,-56,2,1.1);
  for(const side of [-1,1]){
    box(panel,jacket,2.1,18,3.6,-56+side*9,2,2.4,.7);
    box(panel,jacket,20,2.1,3.6,-56,2+side*8,2.4,.7);
  }
  const rocker=group(panel,-56,2,1.6);
  // Pressed, it tips into the key light: a deep satin red stays red there.
  const keycap=metal('#c4081d',0,.62); keycap.envMapIntensity=.45; keycap.name='keycap';
  // Two facets meeting in a shallow valley, as every rocker has.
  for(const side of [-1,1])box(rocker,keycap,15.4,7.2,5,0,side*3.35,.6,.5).rotation.x=side*.2;
  box(rocker,steel,1,3.6,.3,0,3.5,3.2).rotation.x=.2;
  const zero=group(rocker,0,-3.5,3.25); zero.rotation.x=-.2;
  ring(zero,steel,1.8,.4,0,16);
  const jack=group(panel,-24,2,1);
  box(jack,socket,20,15,.6,0,0,0,.25);
  for(const side of [-1,1]){
    box(jack,steel,1.3,14.5,5,9.35*side,0,2,.4);
    box(jack,graphite,.6,12.5,4,8.45*side,0,2,.22);
    box(jack,steel,5.4,2.55,5,6.15*side,6,2,.3);
    box(jack,graphite,3.1,1.05,.45,6.35*side,6,4.5,.2);
    box(jack,edge,.55,2.6,3,3.5*side,6,2,.15);
  }
  box(jack,steel,18,1.35,5,0,-6.7,2,.4);
  box(jack,edge,7,.55,5,0,7.1,2,.2);
  box(jack,polymer,16,2,2,0,-5.6,1);
  for(let i=0;i<8;i++){
    box(jack,gold,.8,4.6,.5,-5.25+i*1.5,-3.2,1.7,.16);
  }
  disk(panel,rubber,4,1,2,2,1);
  disk(panel,edge,2.4,2,2,2,2);
  for(const [i,m] of [indicator,lamp].entries()){
    const seat=group(panel,18+i*15,2,1.3);
    nut(seat,edge,4.2,1.8,0,0,0); disk(seat,socket,3.1,.3,0,0,.9);
    lens(seat,m,2.7,2.6,0,0,.9);
  }
  const beam=(color:string)=>new T.MeshBasicMaterial({map:glowSpot,color,transparent:true,depthWrite:false,blending:T.AdditiveBlending,opacity:0});
  const glowSpot=emitterGlow(), linkGlow=beam(red), runGlow=beam(glowColor);
  linkGlow.name=runGlow.name='air';
  plate(panel,linkGlow,21,21,18,2,4.6); plate(panel,runGlow,21,21,33,2,4.6);
  const receptacle=(p:T.Group)=>{
    disk(p,edge,8.2,1.5,0,0,.75,40); disk(p,graphite,6.3,.8,0,0,1.8,40); disk(p,steel,5.3,5,0,0,3.4,40);
    for(const a of [.785,2.356,3.927,5.498])disk(p,steel,1.05,.7,7.1*Math.cos(a),7.1*Math.sin(a),1.7,12);
  };
  // Service port under a screwed dust cap.
  const port=group(controller,w*.368,2*cap/30,deck+1); receptacle(port);
  disk(port,rail,6,4.6,0,0,4.6,40); disk(port,graphite,4.6,.5,0,0,6.9,40); box(port,edge,7.4,1.5,1.2,0,0,7.2,.4).rotation.z=.5;
  for(const side of [-1,1]){
    for(const z of [rear+10,deck-10]){
      const seat=group(controller,side*(w/2-9),cap/2+1.5,z);
      seat.rotation.x=-Math.PI/2;
      bolt(seat,0,0,0,2);
    }
    // Punched slots with a thin coined edge, flush with the sheet.
    const vent=group(controller,side*w*.29,cap/2+1.5,rear+60);
    for(let i=0;i<13;i++) for(const s of [-1,1]){
      box(vent,edge,13.6,.3,3.6,s*7.6,.04,-36+i*6,.14);
      box(vent,well,12.6,.32,2.6,s*7.6,.09,-36+i*6,.15);
    }
  }

  // Fixings of the lid flanks and a folded return along their lower edge.
  for(const side of [-1,1]){
    const flank=group(controller,side*(w/2+.02),0,-offset/2); flank.rotation.y=side*Math.PI/2;
    const run=d-offset;
    for(let i=0;i<4;i++)bolt(flank,(i/3-.5)*(run-26),0,0,1.7);
    box(flank,graphite,run-3,2.6,1.6,0,-cap/2+1.6,.2,.6);
    box(flank,edge,.5,cap-5,.5,run*.5-16,0,.05);
  }
  const bodyDepth=d-62;
  const bh=h-cap;
  const base=layer(frame,0,bottom+3,0,0,-52,0,.24);
  box(base,graphite,w,6,d-4,0,-1,0,1);
  box(base,edge,w-3,1.6,d-2,0,-2.5,0,.6);
  for (const sign of [-1,1]) for(const s of [-1,1]){
    const fx=sign*(w/2-17), fz=s*(d/2-23);
    box(base,graphite,28,4,43,fx,-4,fz,1.6);
    box(base,rubber,22,8.6,36,fx,-8.7,fz,2.6);
  }
  for(const sign of [-1,1]){
    const side=layer(frame,sign*(w/2-1.5),-cap/2,0,sign*124,0,0,sign>0?.1:.15,sign*-.05);
    side.rotation.y=sign*Math.PI/2;
    box(side,alloy,bodyDepth,bh-6,3.5,0,1,0,1.35);
    plate(side,brushed,bodyDepth-3,bh-10,0,1,1.79);
    // Gasket between lid and sheet: no light leaks through the joint.
    box(side,rubber,bodyDepth+2,4.4,6,0,bh/2-1.2,1.1,.6);
    // Lid overhang, the fold at the foot, and both vertical returns.
    if(!psu||sign<0){
      shade(side,seam,bodyDepth-4,34,0,bh/2-20,1.86);
      const foot=group(side,0,-bh/2+15,0);foot.rotation.z=Math.PI;
      shade(foot,seam,bodyDepth-4,20,0,0,1.86);
    }
    if(!psu||sign<0) plate(side,falloff,bodyDepth-3,bh-10,0,1,1.84);
    if(!psu||sign<0){
      plate(side,print,bodyDepth*.98,bh-8,0,0,1.93);
      emblem(side,bodyDepth*.98,bh-8,1.93);
    }
    if(!psu&&sign>0) {const k=Math.min(1,bodyDepth/250); const tag=group(side,bodyDepth*.05,-bh*.335,2.05); tag.rotation.set(.006,-.008,.011); box(tag,jacket,56*k,35*k,.25,0,0,-.08); plate(tag,rating,56*k,35*k,0,0,.07);}
    if(psu&&sign>0){
      for(const pos of [-1,1]){
        box(side,edge,bodyDepth-6,1,1,0,pos*bh*.23,2);
        for(let i=0;i<10;i++)box(side,graphite,1.1,11,.8,-bodyDepth/2+10+i*3.3,pos*bh*.31,1.9);
      }
    }
    for(const s of [-1,1]){
      box(side,edge,bodyDepth,4,4,0,s*(bh/2-5),1.4,.8);
      for(const y of [-1,1])bolt(side,s*(bodyDepth/2-8),y*(bh/2-15),1.8,2.6);
      for(let k=0;k<spec.rails;k++){
        box(side,rail,bodyDepth-6,3.3,1.5,0,s*(bh/2-10-k*5.4),2,.7);
      }
    }
    if(sign>0&&!psu)plate(side,redWash,bodyDepth-3,bh*.52,0,-bh*.24,3.3);
    const ventCount=id==='etc'?28:id==='sc'?6:12;
    for(let j=0;j<ventCount;j++){
      const y=(j-(ventCount-1)/2)*5.7;
      // Slots punched through the sheet, with a rolled edge.
      hole(side,well,bodyDepth*.105,3,bodyDepth*.383,y,1.96);
      slot(side,brushed,bodyDepth*.105,3,bodyDepth*.383,y,1.98);
    }
  }
  const chips=group(frame);
  // Hashboard stack with milled heatsinks and connector banks.
  for(let i=-1;i<=1;i++){
    const board=layer(chips,i*w*.293-10,-cap/2,0,i*44,0,0,.3+(1-i)*.055);
    board.scale.x=1+(i+2)*.001; // seeds a different wear field per board
    box(board,pcb,3,bh-14,bodyDepth-4,0,0,0,1);
    // Cable headers, insulating blocks and controller chips on both faces.
    for(let j=-1;j<=1;j++){
      const z=(bodyDepth-28)*j*.32;
      box(board,jacket,10,12,22,3,bh/2-10,z,.5);
      box(board,edge,6,3,17,3,bh/2-4,z,.45);
      box(board,socket,4,2,15,3,bh/2-3,z);
      for(let p=0;p<6;p++)box(board,steel,.8,2,.8,3,bh/2-2,z-6+p*2.4);
    }
    for(const side of [-1,1])for(let n=0;n<4;n++){
      const y=(bh-36)*(n/4-.375);
      box(board,steel,4,3,8,4,y,(bodyDepth*.5-7)*side);
      box(board,jacket,8,7,6,7,y,(bodyDepth*.5-7)*side);
    }
    for(let r=-2;r<=2;r++){
      const y=r*(bh-28)/5;
      for(let j=-2;j<=2;j++){
        const z=j*(bodyDepth-18)/5;
        box(board,graphite,8,32,34,5,y,z);
        box(board,steel,2,24,26,9,y,z);
      }
      // Six deep fins: the gaps stay dark and hold together at a few pixels.
      for(let j=0;j<6;j++)box(board,fins,18,1.7,bodyDepth-16-(j===0||j===5?0:3),18,y-13.5+j*5.4,0);
      box(board,graphite,2,34,bodyDepth-16,9,y,0);
      for(let j=0;j<7;j++){
        box(board,polymer,2.8,16,14,-2.4,y,j*30-90);
        box(board,edge,1,11,10,-4,y,j*30-90);
      }
      for(let j=0;j<6;j++)box(board,steel,6,3.1,3,3,y+j*5-13,bodyDepth/2-1);
      for(let j=0;j<4;j++){
        const z=(bodyDepth-48)*(j/4-.375);
        const slot=y+(bh-28)/10;
        if(r<2){
          box(board,polymer,5,7,13,4,slot,z);
          box(board,edge,.5,3,6,6.6,slot,z);
          box(board,steel,1.5,2.4,3,3,slot,z+10);
          box(board,steel,1.5,2.4,3,3,slot,z-10);
          box(board,pcb,.4,3,10,1.78,slot,z+16);
        }
      }
    }
    // Input capacitors and power terminals along the edge facing the intake.
    for(let n=0;n<7;n++){
      const y=(bh-50)*(n/6-.5);
      disk(board,jacket,4.6,13,6,y,bodyDepth/2-9,20);
      disk(board,steel,4.1,.6,6,y,bodyDepth/2-2.2,20);
    }
    box(board,led,3,bh-32,2,-3,0,bodyDepth/2);
  }

  if(psu){
    const length=d-offset-42;
    const supply=layer(frame,(w+psu)/2+4,-1,deck-length/2,184,0,-45,.04,-.04);
    box(supply,alloy,psu,h-3,length,0,0,0,2);
    const side=group(supply,psu/2+.2);
    side.rotation.y=Math.PI/2;
    plate(side,brushed,length-5,h-9,0,0,.05);
    plate(side,falloff,length-4,h-7,0,0,.2);
    plate(side,print,length*.95,h-9,0,0,.24); emblem(side,length*.95,h-9,.24);
    plate(side,rating,46,28.75,length*.02,-h*.335,.34);
    plate(side,redWash,length-4,h*.52,0,-h*.24,1.4);
    for(const sign of [-1,1])for(const end of [-1,1])bolt(side,sign*(length/2-8),end*(h/2-12),.4,2.4);
    if(id==='kda'||id==='ckb'){
      for(let j=0;j<7;j++)box(side,polymer,3,h*.45,1,length*.435-j*5,0,.6,.4);
      for(const end of [-1,1])box(side,edge,1.2,h-23,1.2,end*length*.47,0,.4);
    }
    if(id==='doge'){
      for(let j=0;j<21;j++)box(side,graphite,27,2,1,length*.405,50-5*j,.6,.4);
    }
    for(let j=0;j<4;j++) box(side,edge,length-4,1.5,1,0,top-12-j*4,0);
    for(const side of [-1,1]){
      box(supply,graphite,psu-8,4,34,0,bottom,side*(length/2-23),1.2);
      box(supply,rubber,psu-13,8,31,0,bottom-6,side*(length/2-23),2);
    }
    const fansOn=id==='ckb'||id==='kda'?3:2;
    const small=Array.from({length:fansOn},(_,i)=>rig(score.supply?.[i]??score.fans[0],1.3));
    for(const s of [-1,1]){
      const bezel=group(supply,0,0,s*length/2);
      if(s<0)bezel.rotation.y=Math.PI;
      box(bezel,graphite,psu-3,h-6,4,0,0,2,1.6);
      for(let i=0;i<fansOn;i++) fan(bezel,0,top-64-i*(h-146)/(fansOn-1),20,psu-8,small[i],true,false,s<0);
      for(let j=0;j<5;j++)box(bezel,rubber,psu-20,2,1,0,top-12-j*4,4);
      box(bezel,rubber,35,24,4,0,bottom+26,5,2);
      box(bezel,edge,28,18,1,0,bottom+26,7,1);
      box(bezel,rubber,25,15,1,0,bottom+26,8,1);
      for(let j=-1;j<=1;j++) box(bezel,steel,1.5,5,3,j*7,bottom+(j===0?29:24),9);
      for(const s of [-1,1])bolt(bezel,s*(psu/2-6),bottom+8,4,2);
    }
  }
  const floor=group(root,0,bottom-10,0);
  floor.rotation.x=-Math.PI/2;
  let grounded=!passes.shadow, gone=false;
  const cast=new T.TextureLoader().load(floorShadow(id),()=>{if(!gone){grounded=true;onLoad()}});
  cast.anisotropy=4;
  const contact=new T.MeshBasicMaterial({map:cast,color:0x000000,transparent:true,depthWrite:false});
  const [floorWidth,floorDepth]=floorSize(id);
  const shadowPlane=plate(floor,contact,floorWidth,floorDepth,0,0,0);
  shadowPlane.renderOrder=-3; shadowPlane.visible=passes.shadow;
  // Rubber on concrete: the last few millimetres where no light gets in.
  const grip=new T.MeshBasicMaterial({map:shades.spot,color:0x000000,transparent:true,depthWrite:false});
  const press=(x:number,z:number,wide:number,deep:number)=>{
    for(const k of [1.55,2.3])shade(floor,grip,wide*k,deep*k,x,-z,.3+k*.1);
  };
  for(const i of [-1,1])for(const j of [-1,1])press(-psu/2+i*(w/2-17),j*(front-23),27,42);
  if(psu){
    const length=d-offset-42;
    for(const j of [-1,1])press(w/2+4,deck-length/2+j*(length/2-23),psu-13,31);
  }
  const mirrorFinish=floorMirror(id);
  mirrorFinish.uniforms.wearMap.value=worn;
  const mirror=new T.Mesh(new T.PlaneGeometry(w+psu+620,d+620),mirrorFinish);
  mirror.renderOrder=-2; mirror.visible=false;
  floor.add(mirror);
  plate(floor,reflect,w*2.45,165,-psu/2,-front+4,.4).renderOrder=-1;
  // Upper right lamp of the room, close enough to fall off along the side sheet.
  place(frame,new T.PointLight(0xffffff,215000*(h/296)**2.6,1100),w*.5+psu+300,h*.86,-d*.7);
  const spill=place(frame,new T.PointLight(glowColor,0,250),0,-h*.1,front+74);
  const dust=airborne(id,Array.from({length:fans},(_,i)=>bottom+2+pitch*(i+.5)),Math.min(w-3,pitch-1));
  dust.visible=false;
  root.add(dust);
  batch(root);
  const textures=new Set<T.Texture>([v,worn,print.map!,logo.map!,glow,cast,swept,sheen,shades.strip,shades.spot,shades.wash,shades.fall,leds,glowSpot,rating.map!]);
  const materials=new Set<T.Material>([cord,alloy,air,seam,pocket,mirrorFinish,grip,linkGlow,runGlow,redWash,falloff,rail]);
  const geometries=new Set<T.BufferGeometry>([dust.geometry]);
  materials.add(dust.material);
  root.traverse(child=>{
    if(child instanceof T.Mesh || child instanceof T.Sprite){
      materials.add(child.material);
      if('map' in child.material && child.material.map)textures.add(child.material.map);
      if(child instanceof T.Mesh){
        geometries.add(child.geometry);
        child.receiveShadow=child.material.isMeshStandardMaterial && !child.material.transparent;
        const blades=rigs.some(r=>r.carbon===child.material);
        child.castShadow=child.receiveShadow && child.material!==brushed;
        if(child.material===print||blades)child.receiveShadow=true;
      }
    }
  });
  const markers=[
    group(controller,0,0,deck+8),
    group(face,0,bottom+pitch*1.5,12),
    group(chips,12,0,bodyDepth*.35)
  ];
  return {
    root, spec, rocker, markers,
    floor, mirror, dust,
    /** Average speed of the rotors, 0 to 1. */ rpm:0,
    update(pose:Pose){
      const {active,power,rocker:lever,expand,elapsed,dt,since,length,motion}=pose;
      chips.visible=expand>.002||offset>0;
      for(const panel of baffles)panel.visible=expand<.002;
      rocker.rotation.x=.32-lever*.64;
      led.emissiveIntensity=power*.92*strike(since-score.power*length-.1);
      let ring=0, height=0, speed=0;
      rigs.forEach((own,i)=>{
        const s=since-own.at*length;
        // Light: strikes like a lamp, or travels around the ring and lands with a pulse.
        const raw=T.MathUtils.clamp(s/score.fillTime,0,1), filled=score.fill==='strike'?1:raw*raw*(3-2*raw);
        const level=power*(score.fill==='strike'?strike(s):T.MathUtils.smoothstep(s,0,.05));
        const landing=s>score.fillTime&&s<9?Math.exp((score.fillTime-s)*4.2):0;
        const amount=level*(score.fill==='strike'?1:.12+.88*filled);
        own.state.value.y=filled; own.state.value.z=elapsed*2.3%1;
        own.light.emissiveIntensity=1.12*level;
        own.tips.value=amount;
        own.glare.opacity=amount*(.24+.34*landing);
        if(i<fans){ring+=amount*(1+.45*landing)/fans;height+=amount*own.y;}
        // Rotor: its own start, overshoot and coast.
        const demand=active&&s>.03?1+score.kick*T.MathUtils.smoothstep(s,.25,.8)*(1-T.MathUtils.smoothstep(s,1.2,2.1)):0;
        const lag=demand>own.rpm?score.spin*(own.pace>1?.7:1):1.15+i*.13;
        if(!motion||since>50&&own.rpm===0)own.rpm=demand;
        else own.rpm+=(demand-own.rpm)*(1-Math.exp(-dt/lag));
        if(!demand&&own.rpm<.004)own.rpm=0;
        if(motion)own.angle-=own.rpm*own.pace*17*dt;
        speed+=own.rpm/rigs.length;
        // Shutter open for 1/48 s: ghosts, then a continuous swept disc.
        const swing=passes.blur?own.rpm*own.pace*.354:0;
        const smooth=T.MathUtils.smoothstep(swing,.06,.34);
        own.carbon.opacity=1-.5*smooth; own.carbon.depthWrite=smooth<.3;
        own.shutter.opacity=.3*Math.min(1,swing*6);
        own.trails.forEach((trail,n)=>{
          trail.visible=own.shutter.opacity>.01;
          trail.rotation.z=[-.5,-.25,.25,.5][n%4]*swing;
        });
        own.smear.opacity=smooth*.26; own.streak.opacity=.1*smooth;
        own.discs.forEach(disc=>{disc.visible=smooth>.004;disc.rotation.z=own.angle*.11+i*1.9});
        own.rotors.forEach((rotor,n)=>{rotor.rotation.z=own.angle*(1+n*.02)+n*.8});
      });
      this.rpm=speed;
      // Network traffic is irregular; the run light is not.
      const busy=motion&&Math.sin(Math.floor(elapsed*11)*127.1)*43758.5453;
      const packet=busy===false?1:busy-Math.floor(busy)>.3?1:.16;
      indicator.emissiveIntensity=power*strike(since-score.power*length)*packet;
      lamp.emissiveIntensity=power*1.05*T.MathUtils.smoothstep(since-Math.max(...score.fans,...score.supply??[])*length,.5,.6);
      linkGlow.opacity=indicator.emissiveIntensity*.8; runGlow.opacity=lamp.emissiveIntensity*.95;
      air.uniforms.power.value=ring*(1-expand);
      contact.opacity=grounded?1-glide(expand)*.28:0;
      // Lifted, spread out parts share a wider and softer shadow.
      shadowPlane.scale.set(floorWidth*(1+.34*glide(expand)),floorDepth*(1+.3*glide(expand)),1);
      grip.opacity=Math.max(0,1-expand*6);
      reflect.opacity=ring*.3*(1-expand);
      spill.intensity=ring*13500;
      // The glow rises or falls through the case with the intakes that are lit.
      const lit=rigs.slice(0,fans).reduce((sum,own)=>sum+own.tips.value,0);
      if(lit>.01)spill.position.y=height/lit*.9;
      // The case answers when the rotors cross its natural frequency.
      const shake=motion?Math.exp(-(((speed-.42)/.15)**2))*.34*score.shake:0;
      frame.position.x=-psu/2+Math.sin(elapsed*151)*shake;
      // Opened, the parts hover: clear the floor so shadow and reflection hold.
      frame.position.y=Math.sin(elapsed*197+1)*shake*.45+glide(expand)*exploded;
      for(const part of layers){
        const progress=glide((expand-part.at)/.59);
        part.node.position.copy(part.base).addScaledVector(part.delta,progress);
        const lean=part.tilt*Math.sin(Math.PI*progress);
        part.node.rotateZ(lean-part.turn); part.turn=lean;
      }
    },
    dispose(){
      gone=true;
      root.traverse(child=>{if(child instanceof T.InstancedMesh) child.dispose()});
      geometries.forEach(g=>g.dispose());
      materials.forEach(m=>m.dispose());
      textures.forEach(m=>m.dispose());
    }
  };
}
