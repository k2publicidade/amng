import type { WalletId } from './types.ts';

/** Four wallet purposes defined by the consolidated scope (section 11). */
export const WALLET_ORDER: WalletId[] = ['deposit', 'rescued', 'earnings', 'affiliate'];
export const WALLET_LABELS: Record<WalletId, string> = {
  deposit: 'Compras',
  rescued: 'Resgatado',
  earnings: 'Rendimentos',
  affiliate: 'Bonificação',
};
export const WALLET_DESCRIPTIONS: Record<WalletId, string> = {
  deposit: 'Dinheiro novo para contratações',
  rescued: 'Capital devolvido do Market',
  earnings: 'Mineração, Profit Sharing e resultados',
  affiliate: 'Comissões, salários e bônus',
};
export const WALLET_RULES: Record<WalletId, string> = {
  deposit: 'Compra planos qualificados. Não permite saque externo.',
  rescued: 'Compra planos e nunca sai do sistema. Qualquer valor usado bloqueia as bonificações da compra.',
  earnings: 'Somente saque externo. Não compra diretamente.',
  affiliate: 'Somente saque externo. Não compra diretamente.',
};
export const walletLabel = (id: string) => WALLET_LABELS[id as WalletId] ?? id;
