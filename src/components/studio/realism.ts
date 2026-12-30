import * as T from 'three';
import { blue } from './finish';
import type { ModelId } from './catalog';
import { floorMargin, models } from './catalog';

/**
 * Finishing passes, in the order they are applied. All of them ship enabled;
 * render.html switches them off one at a time for before/after checks.
 */
export const passes={
  noise:true, relief:true, roughness:true, occlusion:true, sky:true, shadow:true,
  reflection:true, translucency:true, particles:true, volume:true, blur:true, grade:true,
};

const fract=(n:number)=>n-Math.floor(n);
const hash=(x:number,y:number,s:number)=>fract(Math.sin(x*127.1+y*311.7+s*74.7)*43758.5453);

/** Tileable field: R broad patches, G handling scratches, B moulding grain, A mid tones. */
export function wearMap(){
  const n=256, data=new Uint8Array(n*n*4);
  const octave=(x:number,y:number,period:number,seed:number)=>{
    const u=x*period/n, v=y*period/n, i=Math.floor(u), j=Math.floor(v);
    const a=u-i, b=v-j, p=a*a*(3-2*a), q=b*b*(3-2*b);
    const at=(k:number,l:number)=>hash((i+k)%period,(j+l)%period,seed);
    return (at(0,0)*(1-p)+at(1,0)*p)*(1-q)+(at(0,1)*(1-p)+at(1,1)*p)*q;
  };
  const scratches=new Float32Array(n*n);
  for(let s=0;s<46;s++){
    let x=hash(s,1,3)*n, y=hash(s,2,3)*n;
    const heading=(hash(s,3,3)-.5)*1.1+(s%5?0:1.3), length=18+hash(s,4,3)**3*150, depth=.25+hash(s,5,3)*.75;
    for(let i=0;i<length;i++){
      x+=Math.cos(heading);y+=Math.sin(heading);
      const k=((Math.round(y)%n+n)%n)*n+(Math.round(x)%n+n)%n;
      scratches[k]=Math.max(scratches[k],depth*Math.sin(Math.PI*i/length));
    }
  }
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const broad=.55*octave(x,y,3,1)+.3*octave(x,y,7,2)+.15*octave(x,y,17,3);
    const mid=.6*octave(x,y,23,4)+.4*octave(x,y,51,5);
    data.set([broad*255,scratches[y*n+x]*255,(.45*hash(x,y,6)+.55*octave(x,y,128,7))*255,mid*255],(y*n+x)*4);
  }
  const map=new T.DataTexture(data,n,n,T.RGBAFormat);
  map.wrapS=map.wrapT=T.RepeatWrapping;
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;
  return map;
}

export type Wear={
  /** Brightness swing of the broad patches. */ tone:number;
  /** Roughness swing. Patches, grain and scratches share the same cause. */ rough:number;
  /** Relief height in millimetres. */ bump:number;
  /** Visible handling scratches, 0 to 1. */ scratch?:number;
  /** Grain size in millimetres per tile. */ grain?:number;
};

/**
 * Object-space wear in millimetres. The coordinates ignore translation, so the
 * finish stays glued to a part while the exploded view moves it.
 */
export function weather<M extends T.MeshStandardMaterial>(material:M,map:T.Texture,{tone,rough,bump,scratch=0,grain=46}:Wear){
  const amount=new T.Vector4(passes.noise?tone:0,passes.roughness?rough:0,passes.relief?bump:0,passes.noise?scratch:0);
  material.onBeforeCompile=shader=>{
    shader.uniforms.wearMap={value:map};
    shader.uniforms.wear={value:amount};
    shader.uniforms.wearGrain={value:grain};
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nattribute float seed;varying vec3 vWear;varying vec3 vWearNormal;varying float vUpward;')
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        vec4 wearAt=vec4(position,1.);vec3 wearNormal=normal;
        #ifdef USE_INSTANCING
          wearAt=instanceMatrix*wearAt;wearNormal=mat3(instanceMatrix)*wearNormal;
        #endif
        vWear=wearAt.xyz*vec3(length(modelMatrix[0].xyz),length(modelMatrix[1].xyz),length(modelMatrix[2].xyz))+(seed+floor(length(modelMatrix[0].xyz)*1000.+.5)-1000.)*vec3(131.7,57.3,89.1);
        vWearNormal=wearNormal;
        vUpward=normalize(mat3(modelMatrix)*wearNormal).y;`);
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>',`#include <common>
        uniform sampler2D wearMap;uniform vec4 wear;uniform float wearGrain;
        varying vec3 vWear;varying vec3 vWearNormal;varying float vUpward;`)
      .replace('#include <color_fragment>',`#include <color_fragment>
        vec3 wearAxis=abs(vWearNormal);
        vec2 wearUv=wearAxis.x>wearAxis.y&&wearAxis.x>wearAxis.z?vWear.zy:wearAxis.y>wearAxis.z?vWear.xz:vWear.xy;
        vec4 wearBroad=texture2D(wearMap,wearUv/430.+.13);
        vec4 wearMid=texture2D(wearMap,wearUv.yx/137.+.41);
        float wearFine=texture2D(wearMap,wearUv/wearGrain).b;
        float wearPatch=(wearBroad.r-.5)*1.5+(wearMid.a-.5)*.8;
        float wearScratch=wearMid.g*wear.w;
        float wearDust=smoothstep(.8,1.,vUpward)*smoothstep(.42,.75,wearBroad.r+(wearMid.a-.5)*.5);
        diffuseColor.rgb*=1.+wearPatch*wear.x+(wearFine-.5)*wear.x*.5-wearScratch*.16;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.33),wearDust*wear.x*.12);`)
      .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
        roughnessFactor=clamp(roughnessFactor+wearPatch*wear.y+(wearFine-.5)*wear.y*.7+wearScratch*.2+wearDust*wear.y*.3,.05,1.);`)
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        float wearHeight=(wearFine-.5)*wear.z-wearScratch*.05;
        vec3 wearDx=dFdx(-vViewPosition),wearDy=dFdy(-vViewPosition);
        vec3 wearR1=cross(wearDy,normal),wearR2=cross(normal,wearDx);
        float wearDet=dot(wearDx,wearR1)*faceDirection;
        normal=normalize(abs(wearDet)*normal-sign(wearDet)*(dFdx(wearHeight)*wearR1+dFdy(wearHeight)*wearR2));`);
  };
  material.customProgramCacheKey=()=>'amng-wear';
  return material;
}

/** Smoked polymer: the light ring passes through the thin tips of each blade. */
export function litBlades<M extends T.MeshStandardMaterial>(material:M,glow:{value:number}){
  if(!passes.translucency)return material;
  material.onBeforeCompile=shader=>{
    shader.uniforms.ringLight=glow;
    shader.uniforms.ringColor={value:new T.Color(blue)};
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying float vRadius;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nvRadius=length(position.xy)/52.;');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nuniform float ringLight;uniform vec3 ringColor;varying float vRadius;')
      .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
        totalEmissiveRadiance+=ringColor*ringLight*pow(clamp(vRadius,0.,1.),4.)*(.1+.26*(1.-abs(dot(normal,normalize(vViewPosition)))));`);
  };
  material.customProgramCacheKey=()=>'amng-blades';
  return material;
}

/** Light added over a transparent page: never darkens the photo behind it. */
const screen={
  transparent:true, depthWrite:false, blending:T.CustomBlending, blendEquation:T.AddEquation,
  blendSrc:T.OneFactor, blendDst:T.OneMinusSrcAlphaFactor,
} as const;

function polar(size:number,shade:(radius:number,angle:number)=>[number,number]){
  const data=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=(x+.5)/size*2-1, v=(y+.5)/size*2-1;
    const [value,alpha]=shade(Math.hypot(u,v),Math.atan2(v,u));
    data.set([value*255,value*255,value*255,T.MathUtils.clamp(alpha,0,1)*255],(y*size+x)*4);
  }
  const map=new T.DataTexture(data,size,size,T.RGBAFormat);
  map.magFilter=T.LinearFilter;map.minFilter=T.LinearMipmapLinearFilter;map.generateMipmaps=true;map.anisotropy=4;
  map.colorSpace=T.SRGBColorSpace;map.needsUpdate=true;
  return map;
}
const band=(r:number)=>T.MathUtils.smoothstep(r,.29,.34)*(1-T.MathUtils.smoothstep(r,.94,.985));

/** What an open shutter records of the rotor: swept arcs, denser at the hub. */
export const sweptBlades=(blades:number)=>polar(256,(r,a)=>{
  const swirl=a+r*r*.75;
  const arcs=.5+.5*Math.cos(swirl*blades);
  const lines=.5+.5*Math.sin(r*61+Math.sin(r*23)*2.4);
  return [.07+.13*arcs*(.4+.6*r)+.07*lines*r, band(r)*(.66-.16*r+.18*arcs)];
});
/** Highlight of the key light. It stays put while the blades spin under it. */
export const rotorSheen=()=>polar(256,(r,a)=>{
  const facing=.8*Math.max(0,Math.cos(a-2.25))**5+.2*Math.max(0,Math.cos(a+.78))**4;
  return [1,band(r)*facing*(.35+.65*r)];
});

/** Polished concrete: sharp and strong at the contact, scattered away from it. */
export function floorMirror(id:ModelId){
  const s=models[id], w=s.width+s.psu+8;
  return new T.ShaderMaterial({
    ...screen,
    uniforms:{
      image:{value:null},project:{value:new T.Matrix4()},wearMap:{value:null},strength:{value:0},lift:{value:0},
      body:{value:new T.Vector4(2,0,w/2,s.depth/2)},
    },
    vertexShader:`uniform mat4 project;varying vec4 vProjected;varying vec3 vWorld;
      void main(){vec4 world=modelMatrix*vec4(position,1.);vWorld=world.xyz;vProjected=project*world;gl_Position=projectionMatrix*viewMatrix*world;}`,
    fragmentShader:`uniform sampler2D image,wearMap;uniform float strength,lift;uniform vec4 body;varying vec4 vProjected;varying vec3 vWorld;
      void main(){
        vec2 away=max(abs(vWorld.xz-body.xy)-body.zw,0.);float gap=length(away);
        vec4 broad=texture2D(wearMap,vWorld.xz/510.);float fine=texture2D(wearMap,vWorld.xz/83.).a;
        vec2 uv=vProjected.xy/vProjected.w+vec2((fine-.5)*.011,(broad.a-.5)*.011)*min(1.,gap/26.)*mix(.35,1.,smoothstep(.1,.35,normalize(cameraPosition-vWorld).y));
        float lod=clamp(.35+gap/34.+broad.r*.7*min(1.,gap/40.)+lift*1.8,0.,5.4);
        vec2 spread=vec2(.0062,.0082)*(.1+gap/72.+lift*.4);
        vec4 c=textureLod(image,uv,lod)*.34+textureLod(image,uv+spread*vec2(.4,1.),lod)*.18+textureLod(image,uv-spread*vec2(.4,1.),lod)*.18
          +textureLod(image,uv+spread*vec2(-1.,.45),lod)*.15+textureLod(image,uv+spread*vec2(1.,-.45),lod)*.15;
        float facing=clamp(normalize(cameraPosition-vWorld).y,0.,1.);
        float fresnel=.035+.965*pow(1.-facing,5.);
        float polish=mix(.55,1.1,smoothstep(.3,.7,broad.r))*mix(.62,1.18,fine);
        // Little light reaches the last centimetres under the case.
        float open=mix(.26,1.,smoothstep(0.,64.,gap+lift*64.));
        // Rough concrete never returns more than a share of what it sees, even at a low angle.
        vec3 light=min(c.rgb,vec3(.9))*min(fresnel*strength,.19)*polish*open*exp(-gap/230.);
        gl_FragColor=vec4(light,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        gl_FragColor.a=max(gl_FragColor.r,max(gl_FragColor.g,gl_FragColor.b));
      }`,
  });
}
export const floorSize=(id:ModelId)=>{
  const s=models[id];
  return [s.width+s.psu+2*floorMargin,s.depth+2*floorMargin] as const;
};

/** Dust pulled through the light in front of the intakes, plus a few idle motes. */
export function airborne(id:ModelId,intakes:number[],size:number){
  const s=models[id], count=44, position=new Float32Array(count*3), traits=new Float32Array(count*4);
  for(let i=0;i<count;i++){
    const drawn=i<44, a=hash(i,1,9)*Math.PI*2, r=Math.sqrt(hash(i,2,9));
    if(drawn)position.set([Math.cos(a)*r,Math.sin(a)*r,intakes[i%intakes.length]],i*3);
    else position.set([120+hash(i,3,9)*380,(hash(i,4,9)-.3)*s.height*1.2,(hash(i,5,9)-.8)*460],i*3);
    traits.set([hash(i,6,9),hash(i,7,9),hash(i,8,9)**4,drawn?1:0],i*4);
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(position,3));
  geometry.setAttribute('traits',new T.BufferAttribute(traits,4));
  const material=new T.ShaderMaterial({
    ...screen,
    uniforms:{flow:{value:0},clock:{value:0},draw:{value:0},pixels:{value:900},glow:{value:0},tint:{value:new T.Color(blue)},
      face:{value:new T.Vector3(-s.psu/2,s.depth/2,size/2)}},
    vertexShader:`attribute vec4 traits;uniform float flow,clock,draw,pixels;uniform vec3 face;varying float vLight;varying float vBlue;
      void main(){
        vec3 p;float life;
        if(traits.w>.5){
          float c=fract(traits.x+flow*(.16+.2*traits.y));float reach=pow(c,1.9);
          float wide=mix(1.4,.62,reach);float turn=reach*reach*2.2;
          vec2 q=mat2(cos(turn),-sin(turn),sin(turn),cos(turn))*position.xy;
          p=vec3(face.x+q.x*face.z*wide,position.z+q.y*face.z*wide,face.y+mix(88.+44.*traits.y,-4.,reach));
          life=smoothstep(0.,.22,c)*(1.-smoothstep(.9,1.,c))*draw;vBlue=smoothstep(.35,1.,reach);life*=mix(.12,1.,smoothstep(.05,.6,reach));
        }else{
          float t=clock*.05+traits.x*6.283;
          p=position+vec3(sin(t*1.3+traits.y*9.)*26.,sin(t+traits.y*5.)*34.,cos(t*.8)*24.);
          life=(.35+.65*sin(t*2.+traits.y*7.)*.5+.32)*.55*draw;vBlue=0.;
        }
        vec4 view=viewMatrix*modelMatrix*vec4(p,1.);gl_Position=projectionMatrix*view;
        float mm=.7+2.6*traits.z;gl_PointSize=clamp(mm*pixels/-view.z,1.5,5.5);
        vLight=life*(.3+.7*traits.y)*min(1.,mm*pixels/-view.z/1.5)*.8;
      }`,
    fragmentShader:`uniform vec3 tint;uniform float glow;varying float vLight;varying float vBlue;
      void main(){
        float d=length(gl_PointCoord-.5);float disc=exp(-d*d*13.)-.03;
        vec3 c=mix(vec3(.8),mix(vec3(.5),tint*1.7,glow),vBlue)*disc*vLight*.42;
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
        gl_FragColor.a=max(gl_FragColor.r,max(gl_FragColor.g,gl_FragColor.b));
      }`,
  });
  const points=new T.Points(geometry,material);
  points.frustumCulled=false;points.renderOrder=9;
  return points;
}

/** Light from the ring caught by the air right in front of the grille. */
export function haze(){
  return new T.ShaderMaterial({
    ...screen, side:T.DoubleSide,
    uniforms:{power:{value:0},tint:{value:new T.Color(blue)}},
    vertexShader:`varying vec3 vNormal2;varying vec3 vView;varying float vAlong;
      void main(){vec4 view=modelViewMatrix*vec4(position,1.);vView=normalize(-view.xyz);vNormal2=normalize(normalMatrix*normal);vAlong=1.-uv.y;gl_Position=projectionMatrix*view;}`,
    fragmentShader:`uniform float power;uniform vec3 tint;varying vec3 vNormal2;varying vec3 vView;varying float vAlong;
      void main(){
        float soft=pow(abs(dot(normalize(vNormal2),vView)),1.7);
        vec3 c=tint*power*soft*pow(1.-vAlong,2.3)*smoothstep(0.,.1,vAlong)*.011;
        gl_FragColor=vec4(c,1.);
        #include <colorspace_fragment>
        gl_FragColor.a=max(gl_FragColor.r,max(gl_FragColor.g,gl_FragColor.b));
      }`,
  });
}
/** Open cone from the ring into the room, along +z. */
export const hazeCone=()=>new T.CylinderGeometry(50,82,128,56,1,true).rotateX(-Math.PI/2).translate(0,0,64);

/** Contact shade for seams, overhangs and fasteners. A strip fades along v, a spot radially. */
export function occlusionMaps(){
  const make=(w:number,h:number,alpha:(u:number,v:number)=>number)=>{
    const data=new Uint8Array(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)data.set([255,255,255,255*T.MathUtils.clamp(alpha((x+.5)/w,(y+.5)/h),0,1)],(y*w+x)*4);
    const map=new T.DataTexture(data,w,h,T.RGBAFormat);
    map.magFilter=map.minFilter=T.LinearFilter;map.needsUpdate=true;
    return map;
  };
  return {
    strip:make(32,64,(u,v)=>.86*v**2.6*Math.min(1,Math.min(u,1-u)*14)),
    // The red skirting line catches the lower rear of the case as a band.
    wash:make(64,64,(u,v)=>.9*(1-v)**2.4*T.MathUtils.smoothstep(u,.08,1)),
    // Studio card seen in a satin sheet: bright band towards the upper rear.
    fall:make(64,64,(u,v)=>{const t=u*.8+v*.32;return .95*(1-T.MathUtils.smoothstep(t,.05,.78))+.5*T.MathUtils.smoothstep(t,.9,1.12)}),
    spot:make(64,64,(u,v)=>.8*(1-T.MathUtils.smoothstep(Math.hypot(u-.5,v-.5)*2,.35,1))),
  };
}

/** Short halo around a panel LED. */
export const emitterGlow=()=>polar(64,r=>[1,Math.max(0,Math.exp(-r*r*7)*1.05-.05)]);

/** Eighteen LEDs behind the diffuser: brighter over each one, never past the brand blue. */
export function ringLeds(){
  const n=512, data=new Uint8Array(n*4);
  for(let i=0;i<n;i++){
    const over=.5+.5*Math.cos(i/n*Math.PI*2*18), drift=.5+.5*Math.sin(i/n*Math.PI*2+.6);
    const v=255*(.46+.42*over**2+.12*drift);
    data.set([v,v,v,255],i*4);
  }
  const map=new T.DataTexture(data,n,1,T.RGBAFormat);
  map.wrapS=T.RepeatWrapping;map.magFilter=map.minFilter=T.LinearFilter;map.needsUpdate=true;
  return map;
}

/** Drives how the light travels around a ring: x mode, y fill, z phase. */
export function ringSweep<M extends T.MeshStandardMaterial>(material:M,state:{value:T.Vector3}){
  material.onBeforeCompile=shader=>{
    shader.uniforms.ringState=state;
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nuniform vec3 ringState;')
      .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
        float around=vEmissiveMapUv.x, front=ringState.y*1.12-.06, way=0., ringLit=1.;
        if(ringState.x>3.5){
          float tail=pow(fract(around-ringState.z),5.);
          ringLit=mix(tail,1.,smoothstep(.5,1.,ringState.y));
        }else if(ringState.x>.5){
          float climb=abs(fract(around-.25)-.5)*2.;
          way=ringState.x<1.5?fract(.25-around):ringState.x<2.5?climb:1.-climb;
          float head=(way-front)*13.;
          ringLit=1.-smoothstep(front-.035,front+.035,way)+.3*exp(-head*head)*step(ringState.y,.999);
        }
        totalEmissiveRadiance*=ringLit;`);
  };
  material.customProgramCacheKey=()=>'amng-ring';
  return material;
}
