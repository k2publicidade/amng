import Viewer from './studio/Viewer';
import { isModel, models, poster } from './studio/catalog';
import './visuals.css';

export interface MinerVisualProps {
  planId: string;
  active?: boolean;
  starting?: boolean;
  className?: string;
  variant?: 'hero' | 'card' | 'compact';
}

/** Only the selected machine owns a renderer. List items use its studio stills. */
export default function MinerVisual({planId,active=false,starting=false,className='',variant='card'}:MinerVisualProps) {
  return <div className={`visuals-miner visuals-miner--${variant} ${className}`} data-plan={planId} data-power={active?starting?'starting':'on':'off'}>
    {isModel(planId) ? variant==='hero'
      ? <Viewer plan={planId} active={active} starting={starting&&active}/>
      : <img loading="lazy" src={poster(planId,active)} alt={models[planId].name} draggable={false}/>
      : <span>Modelo sem imagem</span>}
  </div>;
}
