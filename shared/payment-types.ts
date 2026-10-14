import type { WalletId } from './types.ts';
export interface PaymentQuote {
  id: string; type: 'DEPOSIT' | 'WITHDRAWAL'; wallet: WalletId;
  requestedUsdCents: number; ledgerUsdCents: number; grossBrlCents: number;
  feeBrlCents: number; netBrlCents: number; brlMicrosPerUsd: number;
  policyVersion: string; expiresAt: string;
}
export interface PaymentDetails {
  id: string; type: 'DEPOSIT' | 'WITHDRAWAL'; status: string;
  amountCents: number; wallet: WalletId; createdAt: string;
  externalReference: string | null; qrCode: string | null; quote: PaymentQuote;
}
