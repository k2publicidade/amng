/** Brand accents are independent of currencies and contract state. */
export const MINER_ACCENTS: Readonly<Record<string, string>> = Object.freeze({
  sc: '#234CF2', etc: '#234CF2', ckb: '#234CF2', kda: '#234CF2',
  alph: '#234CF2', doge: '#234CF2', btc: '#234CF2',
});
export const minerAccent = (planId: string) => MINER_ACCENTS[planId] ?? '#234CF2';
