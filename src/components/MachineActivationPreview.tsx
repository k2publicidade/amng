import { useState } from 'react';
import { Box, ChevronDown } from 'lucide-react';
import type { Plan } from '../../shared/types';
import Showroom from './studio/Showroom';
import './machine-activation-preview.css';

export default function MachineActivationPreview({plans,initiallyOpen=false}:{plans:Plan[];initiallyOpen?:boolean}){
  const [open,setOpen]=useState(initiallyOpen);
  const [selected,setSelected]=useState('btc');
  return <section className="fleet-preview">
    <button aria-expanded={open} onClick={()=>setOpen(!open)}>
      <Box size={18}/> Demonstração 3D <span>Teste de partida sem iniciar ciclos</span>
      <ChevronDown size={17} className={open?'rotated':''}/>
    </button>
    {open&&<Showroom plans={plans} selected={selected} onSelect={setSelected} compact/>}
  </section>;
}
