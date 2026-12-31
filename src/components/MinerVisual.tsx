import Viewer from './studio/Viewer';
import Film from './studio/Film';
import { useHands } from './studio/useHands';
import { confirmedBootDuration, isModel, models, poster, type ModelId } from './studio/catalog';
import './visuals.css';

export interface MinerVisualProps {
  planId: string;
  active?: boolean;
  starting?: boolean;
  className?: string;
  variant?: 'hero' | 'card' | 'compact';
}

function Hero({plan,active,starting}:{plan:ModelId;active:boolean;starting:boolean}){
  const {hands,ready,asleep,onReady,grips}=useHands(starting);
  const film=!(hands&&ready);
  return <>
    <Film plan={plan} active={active} starting={starting} duration={confirmedBootDuration} away={!film}/>
    <div className="visuals-hands" data-film={film} {...grips}>
      <Viewer plan={plan} active={active} starting={starting&&!film} paused={film} asleep={asleep} onReady={onReady}/>
    </div>
  </>;
}

/** Only the selected machine owns a renderer. List items use its studio stills. */
export default function MinerVisual({planId,active=false,starting=false,className='',variant='card'}:MinerVisualProps) {
  return <div className={`visuals-miner visuals-miner--${variant} ${className}`} data-plan={planId} data-power={active?starting?'starting':'on':'off'}>
    {isModel(planId) ? variant==='hero'
      ? <Hero plan={planId} active={active} starting={starting&&active}/>
      : <img loading="lazy" src={poster(planId,active)} alt={models[planId].name} draggable={false}/>
      : <span>Modelo sem imagem</span>}
  </div>;
}
