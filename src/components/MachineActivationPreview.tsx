import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useReducedMotion } from 'motion/react';
import { Cpu, Power, RotateCcw, ShieldCheck, Zap } from 'lucide-react';
import MinerVisual, { minerVisuals } from './MinerVisual';
import { minerAccent } from '../../shared/miner-theme';
import './machine-activation-preview.css';
import '../pages/miners.css';

const QuantumReactorCanvas = lazy(() => import('./QuantumReactorCanvas'));
type Status = 'off' | 'starting' | 'on';
const models = Object.entries(minerVisuals);
const stages = ['Partida simulada', 'Iluminação e ventilação', 'Visual da máquina ativo'];

/** Local illustration only: never invokes contract, mining, wallet or payment APIs. */
export default function MachineActivationPreview({ initiallyOpen = false }: { initiallyOpen?: boolean }) {
  const [open, setOpen] = useState(initiallyOpen);
  const [planId, setPlanId] = useState('btc');
  const [status, setStatus] = useState<Status>('off');
  const [step, setStep] = useState(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const reducedMotion = useReducedMotion();
  const busy = status === 'starting';
  const active = status !== 'off';

  function clearTimers() {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }
  useEffect(() => () => clearTimers(), []);

  function reset() {
    clearTimers();
    setStatus('off');
    setStep(0);
  }
  function power() {
    if (busy) return;
    if (active) { reset(); return; }
    clearTimers();
    setStatus('starting');
    setStep(reducedMotion ? 2 : 0);
    if (!reducedMotion) {
      timers.current.push(setTimeout(() => setStep(1), 700));
      timers.current.push(setTimeout(() => setStep(2), 2100));
    }
    timers.current.push(setTimeout(() => setStatus('on'), reducedMotion ? 160 : 3600));
  }

  const message = status === 'off' ? 'Pronta para o teste' : status === 'on' ? 'Visual ligado · demonstração concluída' : stages[step];

  return (
    <section className="panel machine-activation-preview" aria-label="Demonstração visual das máquinas" style={{ '--miner-accent': minerAccent(planId) } as CSSProperties}>
      <header className="activation-preview-heading">
        <div>
          <span className="eyebrow"><Zap size={13} /> DEMONSTRAÇÃO INTERATIVA</span>
          <h2>Teste de partida das máquinas</h2>
          <p>Experimente os sete modelos, a iluminação e a sequência de ignição sem contratar um plano.</p>
        </div>
        <button type="button" className="button button-primary" aria-expanded={open} onClick={() => { if (open) reset(); setOpen(!open); }}>
          <Cpu size={16} /> {open ? 'Fechar demonstração' : 'Abrir demonstração'}
        </button>
      </header>
      <div className="activation-preview-disclosure"><ShieldCheck size={15} /><span>Simulação visual. Nenhum equipamento físico, contrato, ciclo, saldo ou rendimento é ativado.</span></div>
      {open && (
        <>
          <label className="field activation-preview-selector">Modelo da máquina
            <select aria-label="Modelo da máquina" value={planId} disabled={busy} onChange={e => { reset(); setPlanId(e.target.value); }}>
              {models.map(([id, visual]) => <option key={id} value={id}>{visual.name}</option>)}
            </select>
          </label>
          <div className={'quantum-hologram-stage activation-preview-stage' + (busy ? ' is-starting' : '') + (active ? ' is-mining' : '')} data-preview-state={status}>
            <Suspense fallback={null}><QuantumReactorCanvas planId={planId} active={active} starting={busy} step={step} /></Suspense>
            <div className="quantum-stage-energy-ray" aria-hidden="true" />
            <div className="quantum-stage-shockwave-ring" aria-hidden="true" />
            <div className="quantum-stage-floor" aria-hidden="true" />
            <MinerVisual planId={planId} variant="hero" active={active} starting={busy} />
            <span className="activation-preview-mark">SIMULAÇÃO VISUAL</span>
            <div className="quantum-cipher-tag"><Cpu size={11} /><span>{minerVisuals[planId]?.name} · TESTE</span></div>
          </div>
          <div className="activation-preview-controls">
            <div className="activation-preview-status" role="status" aria-live="polite">
              <strong>{message}</strong>
              <span>{status === 'off' ? 'Escolha um modelo e acione a partida.' : status === 'starting' ? 'Sequência de ignição ilustrativa.' : 'Desligue ou selecione outro modelo para repetir.'}</span>
              <div className="activation-preview-steps" aria-hidden="true">{stages.map((_, i) => <i key={i} className={active && step >= i ? 'complete' : ''} />)}</div>
            </div>
            <div className="activation-preview-buttons">
              <button type="button" className={'button ' + (active ? 'button-secondary' : 'button-primary')} disabled={busy} onClick={power} aria-label={active ? 'Desligar máquina de teste' : 'Ativar máquina de teste'}><Power size={19} />{busy ? 'Inicializando…' : active ? 'Desligar máquina' : 'Ativar máquina'}</button>
              <button type="button" className="button button-secondary" disabled={status === 'off'} onClick={reset}><RotateCcw size={16} /> Reiniciar teste</button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
