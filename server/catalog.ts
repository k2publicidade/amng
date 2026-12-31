import { MINER_ACCENTS } from '../shared/miner-theme.ts';
import type { CareerData, CycleOffer, Integration, Plan, ProductRule } from '../shared/types.ts';
import type { Executor } from './database.ts';

export const PLANS: Plan[] = [
  { id: 'sc', name: 'SC Miner', coin: 'SC', algorithm: 'Blake2B-Sia', machine: 'Goldshell SC Box', priceCents: 2500, durationDays: 130, rateBps: 70, powerWeight: 1, color: MINER_ACCENTS.sc, image: '/assets/miners/sc.png', status: 'DOCUMENTED' },
  { id: 'etc', name: 'ETC Miner', coin: 'ETC', algorithm: 'Etchash', machine: 'Jasminer X16', priceCents: 8000, durationDays: 130, rateBps: 74, powerWeight: 2, color: MINER_ACCENTS.etc, image: '/assets/miners/etc.png', status: 'DOCUMENTED' },
  { id: 'ckb', name: 'CKB Miner', coin: 'CKB', algorithm: 'Eaglesong', machine: 'Antminer K7', priceCents: 16000, durationDays: 130, rateBps: 77, powerWeight: 4, color: MINER_ACCENTS.ckb, image: '/assets/miners/ckb.png', status: 'DOCUMENTED' },
  { id: 'kda', name: 'KDA Miner', coin: 'KDA', algorithm: 'Blake2S', machine: 'Antminer KA3', priceCents: 35000, durationDays: 130, rateBps: 82, powerWeight: 7, color: MINER_ACCENTS.kda, image: '/assets/miners/kda.png', status: 'DOCUMENTED' },
  { id: 'alph', name: 'ALPH Miner', coin: 'ALPH', algorithm: 'Blake3', machine: 'IceRiver AL3', priceCents: 60000, durationDays: 130, rateBps: 86, powerWeight: 11, color: MINER_ACCENTS.alph, image: '/assets/miners/alph.png', status: 'DOCUMENTED' },
  { id: 'doge', name: 'DOGE Miner', coin: 'DOGE', algorithm: 'Scrypt', machine: 'VolcMiner D1', priceCents: 140000, durationDays: 130, rateBps: 89, powerWeight: 20, color: MINER_ACCENTS.doge, image: '/assets/miners/doge.png', status: 'DOCUMENTED' },
  { id: 'btc', name: 'BTC Miner', coin: 'BTC', algorithm: 'SHA-256', machine: 'Avalon A1566', priceCents: 300000, durationDays: 130, rateBps: 92, powerWeight: 36, color: MINER_ACCENTS.btc, image: '/assets/miners/btc.png', status: 'DOCUMENTED' },
];

export const RULES: ProductRule[] = [
  { id: 'cloud-purchases', label: 'Contratação Cloud', status: 'CONFIRMED', enabled: true, description: 'Contrato de 130 dias corridos, taxa preservada no contrato e rendimento calculado sobre o valor nominal do plano.', source: 'Escopo 29/12/2026, seções 04, 05 e 12' },
  { id: 'mining-income', label: 'Produção de mineração', status: 'CONFIRMED', enabled: true, description: 'Cada ciclo manual tem 24 horas. O acionamento automático retém 20% da mineração do ciclo. O crédito ocorre ao completar o ciclo.', source: 'Escopo 29/12/2026, seções 07 e 08' },
  { id: 'profit-sharing', label: 'Profit Sharing', status: 'CONFIRMED', enabled: true, description: 'Participação adicional entre 0,90% e 1,10% por ciclo acionado, com a taxa do início do ciclo preservada e sem retenção de 20%.', source: 'Escopo 29/12/2026, seções 09 e 10' },
  { id: 'deposits', label: 'Depósitos', status: 'CONFIRMED', enabled: true, description: 'O depósito entra pela cobrança Pix em reais ou USDT BEP20, com conversão pela cotação registrada.', source: 'Escopo 29/12/2026, seção 04A' },
  { id: 'withdrawals', label: 'Saques', status: 'CONFIRMED', enabled: true, description: 'Mínimo de US$ 4 por carteira, taxa de 10% e liquidação em Pix ou USDT BEP20.', source: 'Escopo 29/12/2026, seções 14 e 14A' },
  { id: 'conversions', label: 'Conversão entre carteiras', status: 'NOT_APPLICABLE', enabled: false, description: 'Não há transferência entre carteiras. Rendimentos e bonificações são sacáveis e não compram diretamente.', source: 'Escopo 29/12/2026, seções 11 e 27' },
  { id: 'market', label: 'Hashrate Market', status: 'CONFIRMED', enabled: true, description: 'Entrada mínima de US$ 25, rendimento de 0,40% por ciclo de 24 horas e teto de 200% em rendimentos próprios.', source: 'Escopo 29/12/2026, seções 15 a 17' },
  { id: 'cycles', label: 'Ciclos especiais', status: 'PENDING', enabled: false, description: 'Durações, preços e taxas dos ciclos especiais seguem em avaliação. A contratação permanece desativada.', source: 'Escopo 29/12/2026, seção 18' },
  { id: 'affiliate', label: 'Comissões de rede', status: 'CONFIRMED', enabled: true, description: 'Tabela de 21% na primeira compra elegível e 11% nas seguintes, em até sete níveis e sem compressão.', source: 'Escopo 29/12/2026, seção 13' },
  { id: 'career', label: 'Carreira Pulso + Potência', status: 'CONFIRMED', enabled: true, description: 'Pulso, Potência, etapas, salários e bônus conforme a base preservada, com orçamento de 5% das compras elegíveis.', source: 'Escopo 29/12/2026, seções 19 a 21' },
];

export const CYCLES: CycleOffer[] = [
  { id: 'cycle-7', name: 'Ciclo 7', days: 7, priceCents: 3000, rateBps: null, coin: 'A definir', status: 'PENDING' },
  { id: 'cycle-15', name: 'Ciclo 15', days: 15, priceCents: 6000, rateBps: null, coin: 'A definir', status: 'PENDING' },
  { id: 'cycle-30', name: 'Ciclo 30', days: 30, priceCents: 12000, rateBps: null, coin: 'A definir', status: 'PENDING' },
  { id: 'cycle-60', name: 'Ciclo 60', days: 60, priceCents: 25000, rateBps: null, coin: 'A definir', status: 'PENDING' },
  { id: 'cycle-90', name: 'Ciclo 90', days: 90, priceCents: 75000, rateBps: null, coin: 'A definir', status: 'PENDING' },
];
export const INTEGRATIONS: Integration[] = [
  { id: 'payments', name: '2PP', category: 'FINANCE', status: 'NOT_CONFIGURED', description: 'Provedor selecionado. Credenciais, contrato de API e homologação serão configurados na etapa final.', updatedAt: null },
  { id: 'telemetry', name: 'Telemetria ASIC', category: 'MINING', status: 'NOT_CONFIGURED', description: 'Hardware, hashrate e disponibilidade exigem fonte operacional.', updatedAt: null },
  { id: 'pool', name: 'AMNG Pool', category: 'MINING', status: 'NOT_CONFIGURED', description: 'Shares, workers e produção dependem da API do pool.', updatedAt: null },
  { id: 'quotes', name: 'Binance · Spot USDT', category: 'MARKET', status: 'NOT_CONFIGURED', description: 'Cotações públicas em USDT via REST/WebSocket, com indisponibilidade explícita para pares ausentes ou dados vencidos.', updatedAt: null },
  { id: 'hosting', name: 'AMNG Host', category: 'ECOSYSTEM', status: 'NOT_CONFIGURED', description: 'Inventário, localização, SLA e consumo ainda não definidos.', updatedAt: null },
  { id: 'os', name: 'AMNG OS', category: 'ECOSYSTEM', status: 'NOT_CONFIGURED', description: 'Comandos de hardware aguardam integração e permissões.', updatedAt: null },
  { id: 'equipment', name: 'Equipment Market', category: 'ECOSYSTEM', status: 'NOT_CONFIGURED', description: 'Inventário, entrega, garantia e catálogo comercial não configurados.', updatedAt: null },
];
export const STAGES: CareerData['stages'] = [
  { name: 'IGNITION', pulse: 45, power: 20, salaryCents: 2000 },
  { name: 'RIG', pulse: 55, power: 50, salaryCents: 4000 },
  { name: 'CLUSTER', pulse: 65, power: 100, salaryCents: 6000 },
  { name: 'GRID', pulse: 75, power: 180, salaryCents: 10000 },
  { name: 'GENESIS', pulse: 85, power: 300, salaryCents: 22000 },
];
/** Seven levels: 8/4/3/2/2/1/1 (21%) on the first eligible purchase and 4/2/1/1/1/1/1 (11%)
 * on the following ones. The table belongs to the account, not to the product. */
export const FIRST_COMMISSION_BPS = [800, 400, 300, 200, 200, 100, 100];
export const RECURRING_COMMISSION_BPS = [400, 200, 100, 100, 100, 100, 100];
export const COMMISSIONS = FIRST_COMMISSION_BPS.map((firstBps, index) => ({ level: index + 1, firstBps, recurringBps: RECURRING_COMMISSION_BPS[index] }));

/** Real deposits always come from an authenticated provider charge; the simulated deposit is
 * a private demonstration resource. Both are visible as rules in the administrative panel. */
export const ruleForScope = (rule: ProductRule, scope: string): ProductRule =>
  scope === 'real' && rule.id === 'deposits' ? { ...rule, status: 'PENDING', enabled: false } : rule;

export async function seedCatalog(tx: Executor, scope = 'real') {
  for (const p of PLANS) {
    await tx.run(`INSERT INTO plans(scope,id,name,coin,algorithm,machine,price_cents,duration_days,rate_bps,power_weight,color,image,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(scope,id) DO NOTHING`,
      [scope,p.id,p.name,p.coin,p.algorithm,p.machine,p.priceCents,p.durationDays,p.rateBps,p.powerWeight,p.color,p.image,p.status]);
  }
  for (const base of RULES) {
    const r = ruleForScope(base, scope);
    await tx.run(`INSERT INTO product_rules(scope,id,label,status,description,source,enabled) VALUES(?,?,?,?,?,?,?) ON CONFLICT(scope,id) DO NOTHING`,
      [scope,r.id,r.label,r.status,r.description,r.source,r.enabled ? 1 : 0]);
    // Publications made before this revision kept the old wording. Rows already edited by an
    // administrator (version greater than one) are never rewritten.
    await tx.run(`UPDATE product_rules SET status=?,description=?,source=?,enabled=? WHERE scope=? AND id=? AND version=1 AND enabled=0 AND status<>?`,
      [r.status,r.description,r.source,r.enabled ? 1 : 0,scope,r.id,r.status]);
  }
}
