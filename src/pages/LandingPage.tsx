import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowDown, ArrowRight, ArrowUpRight, Menu, Minus, Plus, X } from 'lucide-react';
import type { BootstrapData, Plan } from '../../shared/types';
import { post } from '../lib/api';
import { money } from '../lib/format';
import Brand from '../components/Brand';
import Dialog from '../components/Dialog';
import Showroom from '../components/studio/Showroom';
import { poster } from '../components/studio/catalog';
import './landing.css';

interface Props { data: BootstrapData; authenticated: (data: BootstrapData) => void; notify: (message: string, tone?: 'success' | 'error' | 'info') => void }

export default function LandingPage({data,authenticated,notify}:Props) {
  const [selected,setSelected]=useState('btc');
  const [detail,setDetail]=useState<Plan|null>(null);
  const [busy,setBusy]=useState(false);
  const [menu,setMenu]=useState(false);
  const navigate=useNavigate();
  const demo = async (plan?:Plan) => {
    if(data.user){navigate(plan?'/app/plans?plan='+plan.id:'/app');return}
    if(!data.demoEnabled){navigate('/register');return}
    setBusy(true);
    try {
      const value=await post<BootstrapData>('/auth/demo');
      authenticated(value);
      navigate(plan?'/app/plans?plan='+plan.id:'/app');
    } catch(error){setDetail(null);notify((error as Error).message,'error')}
    finally {setBusy(false)}
  };
  const choose=(plan:Plan)=>{
    setDetail(null);
    setSelected(plan.id);
    document.getElementById('machines')?.scrollIntoView();
  };
  const cta=busy?'Preparando demonstração…':data.user?'Minha operação':data.demoEnabled?'Explorar a plataforma':'Criar conta';
  return <div className="amng-home" id="machines">
    <header className="amng-mast" onKeyDown={e=>{if(e.key==='Escape')setMenu(false)}}>
      <Link to="/" aria-label="American Mining"><Brand/></Link>
      <nav className={menu?'is-open':''} onClick={()=>setMenu(false)} aria-label="Principal">
        <a href="#machines">Máquinas</a>
        <a href="#cloud-plans">Planos Cloud</a>
        <a href="#technology">Como funciona</a>
        {data.demoEnabled&&!data.user&&<button disabled={busy} onClick={()=>demo()}>Demonstração <ArrowUpRight size={14}/></button>}
      </nav>
      <div>
        {!data.user&&<Link to="/login">Entrar</Link>}
        <Link className="mast-action" to={data.user?'/app':'/register'}>{data.user?'Minha operação':'Criar conta'}<ArrowUpRight size={16}/></Link>
        <button className="mast-menu" aria-label={menu?'Fechar menu':'Abrir menu'} aria-expanded={menu} onClick={()=>setMenu(!menu)}>{menu?<X/>:<Menu/>}</button>
      </div>
    </header>
    <main>
      <Showroom plans={data.plans} selected={selected} onSelect={setSelected} onDetails={setDetail}/>
      <section className="amng-section" id="cloud-plans">
        <div className="studio-kicker"><span className="studio-rule"/> Catálogo <i/> {data.plans.length} modelos</div>
        <div className="amng-intro"><h2>Planos Cloud<span>.</span></h2>
          <p>Compare modelos e prazos. Os preços estão em dólar americano. A disponibilidade depende das regras de cada plano.</p>
        </div>
        <div className="amng-comparison">
          <div className="compare-line"><span>Máquina</span><span>Moeda</span><span>Algoritmo</span><span>Prazo</span><span>Preço</span></div>
          {data.plans.map(plan=><button key={plan.id} className="compare-line" onClick={()=>setDetail(plan)}>
            <span><img loading="lazy" src={poster(plan.id)} alt=""/>{plan.machine}</span>
            <span>{plan.coin}</span><span>{plan.algorithm}</span><span>{plan.durationDays} dias</span>
            <strong>{money(plan.priceCents)}</strong><ArrowUpRight size={19}/>
          </button>)}
        </div>
      </section>
      <section id="technology" className="amng-section amng-how">
        <div className="studio-kicker"><span className="studio-rule"/> American Mining</div>
        <div className="amng-intro"><h2>Como funciona<span>.</span></h2></div>
        <div className="amng-guide">
          <figure><img src="/assets/studio/film/btc-scene-on.webp" alt="Avalon A1566 ligada, em detalhe" loading="lazy"/></figure>
          <div>
            {[
              ['O que acontece ao ligar a máquina?', 'Na vitrine, o botão inicia uma simulação. Arraste para girar o modelo ou use a vista explodida para conhecer as peças. Isso não liga hardware físico, contrata planos ou gera rendimentos.'],
              ['Como acompanho um ciclo?', 'Na plataforma, abra Minhas máquinas e escolha um contrato disponível. Após a confirmação da ativação, o painel exibe o tempo do ciclo e os registros da operação.'],
              ['Onde ficam os créditos?', 'Em Carteiras, você pode consultar os lançamentos e a origem dos créditos. Na demonstração, os valores são ilustrativos e ficam restritos à sua sessão.'],
              ['O que está disponível no ecossistema?', 'O AMNG Cloud reúne planos, máquinas e histórico. A área Minha rede mostra conexões e dados de carreira. Pool, Host, OS e Market estão em preparação.']
            ].map(([q,a],i)=><details name="guide" key={q} open={i===0}>
              <summary><small>0{i+1}</small>{q}<Plus/><Minus/></summary><p>{a}</p>
            </details>)}
            <button className="button button-primary" onClick={()=>demo()} disabled={busy}>{cta}<ArrowRight size={18}/></button>
          </div>
        </div>
      </section>
    </main>
    <footer className="amng-footer"><Brand/><p>© {new Date().getFullYear()} American Mining</p><Link to={data.user?'/app':'/login'}>{data.user?'Minha operação':'Entrar'}</Link><a href="#machines">Voltar ao topo <ArrowDown size={15}/></a></footer>
    <Dialog open={!!detail} onClose={()=>setDetail(null)} title="Plano Cloud" className="studio-detail">
      {detail&&<>
        <img src={poster(detail.id)} alt=""/>
        <h3>{detail.machine}</h3>
        <dl>
          <div><dt>Moeda</dt><dd>{detail.coin}</dd></div>
          <div><dt>Algoritmo</dt><dd>{detail.algorithm}</dd></div>
          <div><dt>Prazo</dt><dd>{detail.durationDays} dias</dd></div>
          <div><dt>Preço do plano</dt><dd>{money(detail.priceCents)}</dd></div>
        </dl>
        <p>{detail.status==='PAUSED'?'Plano pausado. ':''}A simulação não gera créditos. A contratação depende da disponibilidade e das regras aprovadas na plataforma.</p>
        <button className="button button-primary full-width" disabled={busy} onClick={()=>demo(detail)}>{cta}<ArrowUpRight size={17}/></button>
        <button className="button button-secondary full-width" onClick={()=>choose(detail)}>Ver máquina</button>
      </>}
    </Dialog>
  </div>;
}
