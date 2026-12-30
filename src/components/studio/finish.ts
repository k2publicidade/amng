import * as T from 'three';
import { letterPaths } from '../brandArtwork';
import { models, type ModelId } from './catalog';

export const red = '#f32135';
export const blue = '#234cf2';

export function surface(width: number, height: number, paint: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d')!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 4;
  return map;
}

// Long softboxes in a black studio. Keep the red kick behind the product.
export function studioLight(renderer: T.WebGLRenderer) {
  const booth = new T.Scene();
  booth.background = new T.Color(.027,.027,.027);
  const plane = new T.PlaneGeometry(1,1);
  const card = (x:number,y:number,z:number,w:number,h:number,power:number,tint = '#ffffff') => {
    const panel = new T.Mesh(plane,new T.MeshBasicMaterial({ color: new T.Color(tint).multiplyScalar(power), side:T.DoubleSide }));
    panel.position.set(x,y,z);
    panel.scale.set(w,h,1);
    panel.lookAt(0,0,0);
    booth.add(panel);
    return panel.material;
  };
  const lights = [
    card(-5,5,2,5,9,4),card(-1,-1,6,3,2,1.45),card(-4,.3,6,1,8,3.5),card(2,6,0,5,3,3.5),card(6,4,-5,4.8,5,7),card(6,-1.8,-7,.35,9,8),card(5,1,-9,1,7,1.8),card(9,.8,1,.55,8,1.7),
    card(4,1,6,1.1,7,2),card(-4,1,-6,.8,9,4),card(0,-3,5,9,1,.6),
    card(2,-3,-6,8,.15,.75,red),card(3,-.1,-6,2.5,.33,4)
  ];
  // The room in the photograph: concrete wall washed from the upper right, dark
  // polished floor, and the red line that runs along the skirting.
  lights.push(
    card(-3.2,2.2,7,3.2,2.4,3.4),card(5,.6,6.5,2.4,4,1.5),
    card(3.5,2.6,-9,9,6,.2),card(-6,1.5,-8.5,9,6,.045),
    card(0,-4.2,0,16,16,.028),card(3.2,-3.6,-4,4,3,.16),
    card(1.5,-1.15,-8.6,17,.08,1.1,red),card(5,-2.6,-6.2,4.5,.8,.06,red),
  );
  const generator = new T.PMREMGenerator(renderer);
  const environment = generator.fromScene(booth,.022,.1,50,{size:128});
  lights.forEach(m=>m.dispose());
  plane.dispose();
  generator.dispose();
  return environment;
}

function flag(c: CanvasRenderingContext2D,x:number,y:number,s:number) {
  for(let i=0;i<4;i++){
    c.fillStyle = red;
    c.fillRect(x,y+i*s*.25,s,s*.148);
    c.fillStyle = blue;
    c.fillRect(x,y+i*s*.25,s*.15,s*.148);
  }
}

export function label(id:ModelId, dark:boolean, panelAspect:number) {
  return surface(1024,1024,c=>{
    const ink = dark ? '#f3f3f3' : '#101115';
    const name = models[id].name.toUpperCase();
    const print = (s:string,x:number,y:number,size:number,bold=false) => {
      c.fillStyle = ink;
      c.font = (bold?'900 ':'500 ')+size+'px '+(bold?'Arial':'monospace');
      c.fillText(s,x,y);
    };
    c.save();
    c.translate(107,478);
    c.scale(2.16,2.16*panelAspect);
    c.translate(0,-30);
    flag(c,0,0,48);
    c.fillStyle=ink;
    for(const {d,x} of letterPaths) {
      c.save();
      c.translate(x,0);
      c.fill(new Path2D(d),'evenodd');
      c.restore();
    }
    print('C L O U D   M I N I N G   S E R V I C E',65,62,10);
    c.restore();
    print(name,106,156,42,true);
    print('ASIC   /   '+id.toUpperCase(),108,195,19);
    c.fillRect(107,215,352,3);
    for(let i=0;i<46;i++) c.fillRect(110+i*6,820,1+(i*41%7)*.7,47);
    print('AMNG  /  '+id.toUpperCase()+'  /  '+(modelIndex(id)),110,892,17);
    print('AIRFLOW',670,863,19);
    c.fillRect(770,854,113,3);
    c.beginPath(); c.moveTo(899,855); c.lineTo(874,843); c.lineTo(874,867); c.fill();
  });
}
function modelIndex(id: ModelId) { return String(Object.keys(models).indexOf(id)+1).padStart(2,'0'); }

export function badge(){
  return surface(128,128,c=>flag(c,17,21,94));
}

export function portLabels(){
  return surface(1024,192,c=>{
    c.fillStyle='#e5e6e8';
    c.font='bold 31px monospace';
    for(const [i,name] of ['I/O','ETH','RESET','LINK','RUN'].entries()){
      c.fillText(name,[103,333,510,700,811][i],175);
    }
  });
}

export function grain(){
  let seed = 31;
  const rand=()=>((seed=seed*16807%2147483647)/2147483647);
  const t=surface(512,512,c=>{
    const pixels=c.createImageData(512,512);
    let brushed=0;
    for(let i=0;i<pixels.data.length;i+=4){
      if(i%2048===0) brushed=rand()*22;
      const v=201+brushed+rand()*32;
      pixels.data.set([v,v,v,255],i);
    }
    c.putImageData(pixels,0,0);
  });
  t.colorSpace=T.NoColorSpace;
  t.wrapS=t.wrapT=T.RepeatWrapping;
  t.repeat.set(1.7,2.25);
  return t;
}

export function bounce(){
  return surface(256,256,c=>{
    const data=c.createImageData(256,256);
    let seed=7;
    for(let i=0;i<256*256;i++){
      const x=(i%256-128)/128,y=(Math.floor(i/256)-128)/128;
      seed=seed*16807%2147483647;
      const grain=seed/2147483647;
      const decay=Math.exp(-x*x*6-y*y*4);
      data.data.set([255,255,255,Math.round(decay*(100+grain*152))],i*4);
    }
    c.putImageData(data,0,0);
  });
}

// Glow that peaks on the light ring and leaves the hub artwork untinted.
export function ringGlow(){
  return surface(256,256,c=>{
    const data=c.createImageData(256,256);
    for(let i=0;i<256*256;i++){
      const r=Math.hypot(i%256-127.5,Math.floor(i/256)-127.5)/127.5;
      const spread=r<.7?.115:.06;
      const fade=1-Math.min(1,Math.max(0,(r-.74)/.06));
      data.data.set([255,255,255,Math.round(235*Math.exp(-(((r-.7)/spread)**2))*fade)],i*4);
    }
    c.putImageData(data,0,0);
  });
}

// Roll marks, changing brush pressure and occlusion at the folded sheet edges.
// The large reflection is supplied separately by the studio light cards.
export function rolledSheet(){
  const t=surface(1024,1024,c=>{
    const wash=c.createLinearGradient(0,0,432,1024);
    for(const [at,tone] of [[0,114],[.07,170],[.31,243],[.38,233],[.65,178],[.97,131],[1,100]]){
      wash.addColorStop(at,'rgb('+tone+','+tone+','+tone+')');
    }
    c.fillStyle=wash;
    c.fillRect(0,0,1024,1024);
    let seed=51;
    const random=()=>((seed=seed*16807%2147483647)/2147483647);
    for(let i=0;i<6000;i++){
      c.fillStyle=random()>.37?'rgba(255,255,255,.065)':'rgba(0,0,0,.055)';
      c.fillRect(random()*1160-230,random()*1024,random()*315,.3+random()*.7);
    }
    for(let i=0;i<4;i++){
      const shade=c.createLinearGradient(0,0,42,0);
      shade.addColorStop(0,'rgba(0,0,0,.51)');
      shade.addColorStop(.27,'rgba(0,0,0,.16)');
      shade.addColorStop(1,'rgba(0,0,0,0)');
      c.fillStyle=shade;c.fillRect(0,0,42,1024);
      c.translate(1024,0);c.rotate(Math.PI/2);
    }
  });
  t.colorSpace=T.NoColorSpace;
  return t;
}

export function grille(){
  const t=surface(64,112,c=>{
    c.fillStyle='#17181b';
    c.fillRect(0,0,64,112);
    for(let y=0;y<3;y++)for(let x=0;x<2;x++){
      c.beginPath();
      for(let j=0;j<6;j++){
        const a=j*Math.PI/3;
        c.lineTo(x*64+y%2*32+26*Math.sin(a),y*56+26*Math.cos(a));
      }
      c.closePath();
      c.strokeStyle='#595b61';c.lineWidth=2;c.stroke();
      c.save();c.globalCompositeOperation='destination-out';c.fill();c.restore();
    }
  });
  t.wrapS=t.wrapT=T.RepeatWrapping;t.repeat.set(15,21);
  return t;
}
