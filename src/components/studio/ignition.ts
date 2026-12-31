import type { ModelId } from './catalog';

/**
 * One start-up per machine. Times are fractions of the sequence, so the same
 * score plays in the showroom and in the shorter server-confirmed activation.
 */
export type Aim='body'|'deck'|'intake'|'psu'|'side'|'rear';
export type Shot={
  at:number; aim:Aim; /** Offset of the aim, in case heights and widths. */ rise?:number; shift?:number;
  /** Radians. 0 faces the intakes, positive shows the printed side. */ yaw:number; pitch:number; zoom:number;
  /** 0 keeps the whole case in frame, 1 lets it run past the edges. */ bleed?:number;
};
/** How light fills a ring. */
export const fills={strike:0,wipe:1,rise:2,fall:3,comet:4} as const;
export type Ignition={
  shots:Shot[];
  /** Start of each intake, bottom to top, then of each supply fan, top to bottom. */
  fans:number[]; supply?:number[];
  power:number; fill:keyof typeof fills; /** Seconds for a ring to close. */ fillTime:number;
  /** Rotor time constant in seconds and overshoot at full voltage. */ spin:number; kick:number;
  /** Case vibration while the rotors cross its natural frequency. */ shake:number;
  /** Full turns added by the camera path. */ turns?:number;
};

export const ignitions:Record<ModelId,Ignition>={
  // Classic: a finger on the switch, along the panel, down to the intakes.
  btc:{
    shots:[
      {at:.13,aim:'deck',shift:.02,rise:.05,yaw:.12,pitch:.2,zoom:2.5,bleed:.9},
      {at:.31,aim:'deck',shift:.24,rise:.04,yaw:.32,pitch:.24,zoom:2.4,bleed:.9},
      {at:.53,aim:'intake',yaw:.28,pitch:.11,zoom:1.4,bleed:.05},
      {at:.76,aim:'body',yaw:1.02,pitch:.13,zoom:1.1},
    ],
    fans:[.46,.36], power:.12, fill:'strike', fillTime:.55, spin:.55, kick:.16, shake:1,
  },
  // Eruption: from the mains socket at the floor, camera and light climb together.
  doge:{
    shots:[
      {at:.14,aim:'psu',rise:-.36,shift:-.08,yaw:.34,pitch:.05,zoom:3,bleed:1},
      {at:.35,aim:'intake',rise:-.24,yaw:.3,pitch:.03,zoom:2.2,bleed:.85},
      {at:.55,aim:'intake',rise:.22,yaw:.16,pitch:.12,zoom:2,bleed:.85},
      {at:.77,aim:'body',yaw:.98,pitch:.38,zoom:1.12},
    ],
    fans:[.28,.42], supply:[.54,.13], power:.1, fill:'rise', fillTime:.5, spin:.36, kick:.34, shake:1.9,
  },
  // Frost: a slow glide from the print to the front while light runs the ring.
  alph:{
    shots:[
      {at:.2,aim:'side',yaw:1.3,pitch:.1,zoom:1.75,bleed:.9},
      {at:.47,aim:'psu',yaw:.72,pitch:.13,zoom:1.7,bleed:.8},
      {at:.73,aim:'intake',yaw:.28,pitch:.17,zoom:1.32,bleed:.2},
    ],
    fans:[.4,.46], supply:[.24,.31], power:.14, fill:'wipe', fillTime:1.15, spin:.95, kick:.04, shake:.35,
  },
  // Turbine: three supply fans spool up one by one, then the big rotors answer.
  kda:{
    shots:[
      {at:.17,aim:'psu',rise:.24,shift:-.36,yaw:.2,pitch:.15,zoom:2.7,bleed:1},
      {at:.4,aim:'psu',rise:-.14,shift:-.36,yaw:.28,pitch:.08,zoom:2.6,bleed:1},
      {at:.64,aim:'intake',yaw:-.12,pitch:.15,zoom:1.55,bleed:.35},
    ],
    fans:[.52,.52], supply:[.13,.22,.31], power:.1, fill:'comet', fillTime:.6, spin:.5, kick:.22, shake:1.3,
  },
  // Sync: seen from above, the camera drops in and everything answers on one beat.
  ckb:{
    shots:[
      {at:.2,aim:'body',yaw:.04,pitch:.98,zoom:1.3,bleed:.3},
      {at:.5,aim:'intake',yaw:0,pitch:.03,zoom:1.72,bleed:.6},
      {at:.76,aim:'body',yaw:.28,pitch:.2,zoom:1.12},
    ],
    fans:[.42,.42], supply:[.42,.42,.42], power:.36, fill:'comet', fillTime:.8, spin:.5, kick:.24, shake:1.2,
  },
  // Scan: the quiet one. Light sweeps down behind the mesh and nothing rattles.
  etc:{
    shots:[
      {at:.19,aim:'intake',rise:.3,yaw:.34,pitch:.17,zoom:2.3,bleed:.95},
      {at:.5,aim:'intake',rise:-.26,yaw:.44,pitch:.05,zoom:2.3,bleed:.95},
      {at:.75,aim:'body',yaw:1.2,pitch:.15,zoom:1.1},
    ],
    fans:[.44,.31,.18], power:.12, fill:'fall', fillTime:.7, spin:.9, kick:0, shake:0,
  },
  // Spin: small enough to show every side in one turn.
  sc:{
    shots:[
      {at:.32,aim:'rear',yaw:3.15,pitch:.2,zoom:1.24},
      {at:.64,aim:'intake',yaw:5.9,pitch:.1,zoom:1.5,bleed:.3},
      {at:.82,aim:'intake',yaw:6.55,pitch:.14,zoom:1.3,bleed:.1},
    ],
    fans:[.42,.5], power:.3, fill:'wipe', fillTime:.42, spin:.32, kick:.26, shake:.7, turns:1,
  },
};

export type Framing={yaw:number;pitch:number;zoom:number;bleed:number;x:number;y:number;z:number};
type Key=Framing&{at:number};

/** Cubic path through the shots with monotone tangents: no bump, no overshoot. */
export function framingAt(keys:Key[],t:number):Framing{
  const n=keys.length;
  if(t<=keys[0].at)return keys[0];
  if(t>=keys[n-1].at)return keys[n-1];
  let i=0; while(t>keys[i+1].at)i++;
  const a=keys[i], b=keys[i+1], span=b.at-a.at, u=(t-a.at)/span;
  const out={} as Framing;
  for(const p of ['yaw','pitch','zoom','bleed','x','y','z'] as const){
    const slope=(j:number)=>(keys[j+1][p]-keys[j][p])/(keys[j+1].at-keys[j].at);
    const tangent=(j:number)=>{
      if(j===0||j===n-1)return 0;
      const l=slope(j-1), r=slope(j);
      return l*r<=0?0:2*l*r/(l+r);
    };
    const m0=tangent(i)*span, m1=tangent(i+1)*span, u2=u*u, u3=u2*u;
    out[p]=(2*u3-3*u2+1)*a[p]+(u3-2*u2+u)*m0+(3*u2-2*u3)*b[p]+(u3-u2)*m1;
  }
  return out;
}
