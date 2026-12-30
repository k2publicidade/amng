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
  return surface(2048,2048,c=>{
    c.scale(2,2);
    const ink = dark ? '#f3f3f3' : '#101115';
    const name = models[id].name.toUpperCase();
    const print = (s:string,x:number,y:number,size:number,bold=false) => {
      c.fillStyle = ink;
      c.font = (bold?'900 ':'700 ')+size+'px '+(bold?'Arial':'monospace');
      c.fillText(s,x,y);
    };
    c.save();
    c.translate(107,478);
    c.scale(2.16,2.16*panelAspect);
    c.translate(0,-30);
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
    print('ASIC   /   '+id.toUpperCase(),108,196,25);
    c.fillRect(107,215,352,3);
    for(let i=0,x=110;i<44;i++){const bar=[1.6,3.2,1.6,4.8,1.6,6.4,3.2][i*i*5%7], gap=[1.6,3.2,1.6,4.8,1.6][i*7%5];c.fillRect(x,820,bar,47);x+=bar+gap}
    print('AMNG  /  '+id.toUpperCase()+'  /  '+(modelIndex(id)),110,896,25);
    print('AIRFLOW',664,864,24,true);
    c.fillRect(790,854,93,3);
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
    c.font='bold 31px monospace'; c.textAlign='center';
    for(const [i,name] of ['I/O','ETH','RESET','LINK','RUN'].entries()){
      c.fillText(name,[114,341,569,704,818][i],175);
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

/** Silver rating label. Illustrative data: these enclosures are a study. */
export const ratingLabel=(id:ModelId)=>surface(640,400,c=>{
  c.fillStyle='#d9dadb'; c.beginPath(); c.roundRect(4,4,632,392,16); c.fill();
  c.strokeStyle='#26272a'; c.lineWidth=3; c.beginPath(); c.roundRect(18,18,604,364,8); c.stroke();
  c.fillStyle='#17181b'; c.font='900 46px Arial'; c.fillText('AMNG',40,76);
  c.font='700 24px Arial'; c.textAlign='right'; c.fillText(models[id].name.toUpperCase(),600,72); c.textAlign='left';
  c.fillRect(18,94,604,3);
  const rows=[['INPUT','200-240 V~  50/60 Hz'],['COOLING','FORCED AIR  '+models[id].fans+' x 120'],['SERIAL','AM'+id.toUpperCase()+'-2612-0'+(417+Number(modelIndex(id))*83)]];
  rows.forEach(([k,v],i)=>{c.font='700 21px Arial';c.fillText(k,40,138+i*40);c.font='500 23px monospace';c.fillText(v,176,138+i*40)});
  for(let i=0,x=40;x<430;i++){const bar=[3,6,3,9,3,12,6][i*i*5%7];c.fillRect(x,262,bar,84);x+=bar+[3,6,3,9,3][i*7%5]}
  for(let y=0;y<13;y++)for(let x=0;x<13;x++)if((x<4&&y<4)||(x>8&&y<4)||(x<4&&y>8)?(x%12===0||y%12===0||x===3||y===3||x===9||y===9||(x%9===1.5)):((x*7+y*13+x*y*3)%5<2))c.fillRect(478+x*9,250+y*9,9,9);
});
