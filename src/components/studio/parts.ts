import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export function place<G extends T.Object3D>(parent:T.Object3D, item:G, x=0,y=0,z=0) {
  item.position.set(x,y,z);
  parent.add(item);
  return item;
}

export const group = (parent:T.Object3D,x=0,y=0,z=0) => place(parent,new T.Group(),x,y,z);

export function tools() {
  const dies = new Map<string,T.BufferGeometry>();
  function die(key:string, make:()=>T.BufferGeometry){
    if(!dies.has(key)) dies.set(key,make());
    return dies.get(key)!;
  }
  const mesh = (p:T.Object3D,g:T.BufferGeometry,m:T.Material,x=0,y=0,z=0) => place(p,new T.Mesh(g,m),x,y,z);
  function box(p:T.Object3D,m:T.Material,w:number,h:number,d:number,x:number,y:number,z:number,r=0){
    const geom = r ? die('round'+[w,h,d,r],()=>new RoundedBoxGeometry(w,h,d,1,r))
      : die('unit',()=>new T.BoxGeometry());
    const item=mesh(p,geom,m,x,y,z);
    if(!r) item.scale.set(w,h,d);
    return item;
  }
  function disk(p:T.Object3D,m:T.Material,r:number,d:number,x:number,y:number,z:number,n=32){
    const item=mesh(p,die('disc'+n,()=>new T.CylinderGeometry(1,1,1,n).rotateX(Math.PI/2)),m,x,y,z);
    item.scale.set(r,r,d);
    return item;
  }
  // Machined head: the bevel is what catches the light up close.
  function nut(p:T.Object3D,m:T.Material,r:number,d:number,x:number,y:number,z:number){
    const item=mesh(p,die('nut',()=>new T.LatheGeometry([[0,.5],[.7,.5],[.8,.46],[.97,.12],[1,-.05],[1,-.5]].map(([u,v])=>new T.Vector2(u,v)).reverse(),22).rotateX(Math.PI/2)),m,x,y,z);
    item.scale.set(r,r,d);
    return item;
  }
  // Domed lens of a light pipe.
  function lens(p:T.Object3D,m:T.Material,r:number,d:number,x:number,y:number,z:number){
    const item=mesh(p,die('lens',()=>new T.SphereGeometry(1,24,12,0,Math.PI*2,0,Math.PI/2).rotateX(Math.PI/2)),m,x,y,z);
    item.scale.set(r,r,d);
    return item;
  }
  // Rim of a slot punched through sheet metal: the coined edge rolls into the hole.
  function slot(p:T.Object3D,m:T.Material,w:number,h:number,x:number,y:number,z:number){
    const g=die('slot'+[w,h],()=>{
      const at:number[]=[], index:number[]=[], turns=40, steps=5, r=h/2, run=(w-h)/2;
      for(let i=0;i<=turns;i++){
        const a=i/turns*Math.PI*2, c=Math.cos(a), s=Math.sin(a);
        for(let k=0;k<=steps;k++){
          const b=k/steps*Math.PI/2, out=r+.75*(1-Math.sin(b));
          at.push(c*out+(c>=0?run:-run),s*out,-.75*(1-Math.cos(b))+.06);
          if(!i||!k)continue;
          const n=i*(steps+1)+k; index.push(n-steps-2,n-1,n,n-steps-2,n,n-steps-1);
        }
      }
      const b=new T.BufferGeometry();
      b.setAttribute('position',new T.Float32BufferAttribute(at,3)); b.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(at.length/3*2),2));
      b.setIndex(index); b.computeVertexNormals(); return b;
    });
    return mesh(p,g,m,x,y,z);
  }
  function hole(p:T.Object3D,m:T.Material,w:number,h:number,x:number,y:number,z:number){
    return mesh(p,die('hole'+[w,h],()=>{const s=new T.Shape(), r=h/2, k=w/2-r; s.absarc(k,0,r,-Math.PI/2,Math.PI/2,false); s.absarc(-k,0,r,Math.PI/2,Math.PI*1.5,false); return new T.ShapeGeometry(s,12)}),m,x,y,z);
  }
  function ring(p:T.Object3D,m:T.Material,r:number,t:number,z:number,n=64){
    return mesh(p,die('ring'+[r,t,n],()=>new T.TorusGeometry(r,t,6,n)),m,0,0,z);
  }
  function pipe(p:T.Object3D,m:T.Material,r:number,points:number[][]){
    const path = new T.CatmullRomCurve3(points.map(([x,y,z])=>new T.Vector3(x,y,z)),false,'centripetal');
    return mesh(p,new T.TubeGeometry(path,points.length*7,r,9,false),m);
  }
  function plate(p:T.Object3D,m:T.Material,w:number,h:number,x:number,y:number,z:number){
    const item=mesh(p,die('plane',()=>new T.PlaneGeometry()),m,x,y,z);
    item.scale.set(w,h,1);
    return item;
  }
  function fanCase(p:T.Object3D,m:T.Material,seed=0){
    const g=die('case'+seed,()=>{
      const profile=new T.Shape();
      const half=60, bend=9;
      profile.moveTo(-half+bend,half);
      for(const [x,y,u,v] of [[1,1,0,-1],[1,-1,-1,0],[-1,-1,0,1],[-1,1,1,0]]){
        profile.lineTo(x*half-(u?0:x*bend),y*half-(u?y*bend:0));
        profile.quadraticCurveTo(x*half,y*half,x*half+u*bend,y*half+v*bend);
      }
      const hole=new T.Path();
      hole.absarc(0,0,55,0,2*Math.PI,false);
      profile.holes.push(hole);
      const solid=new T.ExtrudeGeometry(profile,{depth:28,bevelSize:1.1,bevelThickness:1,bevelSegments:2,curveSegments:32}).translate(0,0,-28);
      // Offsets the wear field, so neighbouring fans never share a stain.
      solid.setAttribute('seed',new T.BufferAttribute(new Float32Array(solid.attributes.position.count).fill(seed),1));
      return solid;
    });
    return mesh(p,g,m);
  }
  // A swept airfoil with radial twist, so the blade catches a moving highlight.
  function blade(p:T.Object3D,m:T.Material,count:number){
    const g=die('blade'+count,()=>{
      const vertices:number[]=[], index:number[]=[];
      const rows=12, cols=8;
      for(let j=0;j<=rows;j++) for(let i=0;i<=cols;i++){
        const t=j/rows, u=i/cols;
        const a= .64*t*t + (u-.5)*(Math.PI*2/count)*(.56+.10*t+.10*Math.sin(t*Math.PI));
        const r=13+39*t-4*t**6*(u*2-1)**4;
        vertices.push(Math.sin(a)*r,Math.cos(a)*r,(u-.5)*(3+2*t)+Math.sin(Math.PI*u)*2.2);
        if(!i||!j)continue;
        const k=j*(cols+1)+i;
        index.push(k-cols-2,k-cols-1,k,k-cols-2,k,k-1);
      }
      const b=new T.BufferGeometry();
      b.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
      b.setIndex(index); b.computeVertexNormals();
      return b;
    });
    return mesh(p,g,m);
  }
  const shared=(p:T.Object3D,key:string,make:()=>T.BufferGeometry,m:T.Material)=>mesh(p,die(key,make),m);
  return {box,disk,ring,pipe,plate,fanCase,blade,nut,lens,slot,hole,mesh:shared};
}

// Only siblings with identical geometry and finish are batched. Moving parts
// retain their local pivots and can articulate independently.
export function batch(root:T.Group) {
  const groups:T.Group[]=[];
  root.traverse(child=>{if(child instanceof T.Group) groups.push(child)});
  for(const parent of groups){
    const buckets=new Map<string,T.Mesh[]>();
    for(const child of parent.children){
      if(!(child instanceof T.Mesh) || child instanceof T.InstancedMesh) continue;
      const key=child.geometry.uuid+child.material.uuid;
      if(!buckets.has(key)) buckets.set(key,[]);
      buckets.get(key)!.push(child);
    }
    for(const set of buckets.values()){
      if(set.length<2) continue;
      const pack=new T.InstancedMesh(set[0].geometry,set[0].material,set.length);
      set.forEach((mesh,i)=>{mesh.updateMatrix(); pack.setMatrixAt(i,mesh.matrix); parent.remove(mesh)});
      parent.add(pack);
    }
  }
}
