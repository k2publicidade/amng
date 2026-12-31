/**
 * Verificação ponta a ponta das regras do escopo consolidado (29/12/2026) sobre o
 * servidor real, com banco descartável e sessões HTTP isoladas.
 *
 * Uso: npx tsx scripts/smoke-escopo.ts
 */
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import * as OTPAuth from 'otpauth';
import { createApplication } from '../server/app.ts';
import type { Config } from '../server/config.ts';
import type { AdminData, BootstrapData } from '../shared/types.ts';

const directory = mkdtempSync(join(tmpdir(), 'amng-smoke-'));
const config: Config = {
  production: false, port: 0, host: '127.0.0.1', origin: 'http://127.0.0.1:5173',
  sqlitePath: join(directory, 'smoke.sqlite'), demoEnabled: true,
  sessionSecret: 'smoke-verification-secret-0123456789abcdef', adminEmail: 'ops@example.invalid',
  adminPassword: 'Operador-seguro-2026!', smtpPort: 587, binanceEnabled: false,
  binanceApiUrl: 'https://data-api.binance.vision', binanceStreamUrl: 'wss://stream.binance.com:9443',
};

let failures = 0;
const check = (label: string, condition: boolean, detail = '') => {
  console.log(`${condition ? 'OK  ' : 'FAIL'} ${label}${detail ? ' · ' + detail : ''}`);
  if (!condition) failures++;
};

const runtime = await createApplication(config, { db: undefined, sendReset: async () => {} });
const server = runtime.app.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

class Client {
  cookie = ''; csrf = '';
  async request<T = { code?: string; error?: string }>(path: string, method = 'GET', payload?: unknown) {
    const response = await fetch(origin + '/api' + path, {
      method, headers: { 'Content-Type': 'application/json', Cookie: this.cookie, 'X-CSRF-Token': this.csrf, Origin: config.origin },
      body: payload === undefined ? undefined : JSON.stringify(payload), signal: AbortSignal.timeout(15_000),
    });
    const cookie = response.headers.getSetCookie()[0];
    if (cookie) this.cookie = cookie.split(';')[0];
    const body = await response.json() as T;
    const token = (body as { csrfToken?: string }).csrfToken;
    if (token) this.csrf = token;
    return { status: response.status, body };
  }
  async bootstrap() { return (await this.request<BootstrapData>('/bootstrap')).body; }
}

const code = (secret: string) => new OTPAuth.TOTP({ issuer: 'AMERICAN MINING', secret: OTPAuth.Secret.fromBase32(secret), algorithm: 'SHA1', digits: 6, period: 30 }).generate();
/** The replay guard rejects a repeated TOTP step; the operator would act over different
 * windows, so the script clears the counter it consumed between actions. */
async function freshStep() { await runtime.db.run('UPDATE users SET last_totp_step=NULL WHERE email=?', [config.adminEmail!]); }

try {
  const admin = new Client();
  const member = new Client();

  // 1. Cadastro: telefone e e-mail obrigatórios e únicos após normalização.
  await member.bootstrap();
  const registered = await member.request<BootstrapData>('/auth/register', 'POST', {
    name: 'Marina Alves', email: 'Marina@Example.invalid', phone: '(11) 90000-1234',
    password: 'Senha-segura-2026!', termsAccepted: true,
  });
  check('cadastro real aceita telefone e e-mail', registered.status === 201, `status ${registered.status}`);
  const visitor = new Client();
  await visitor.bootstrap();
  const duplicateEmail = await visitor.request('/auth/register', 'POST', { name: 'Outra', email: 'marina@example.invalid', phone: '(11) 90000-9999', password: 'Senha-segura-2026!', termsAccepted: true });
  check('e-mail repetido é recusado', duplicateEmail.status === 409);
  const second = new Client();
  await second.bootstrap();
  const duplicatePhone = await second.request('/auth/register', 'POST', { name: 'Outra', email: 'outra@example.invalid', phone: '11900001234', password: 'Senha-segura-2026!', termsAccepted: true });
  check('telefone repetido é recusado', duplicatePhone.status === 409);
  const third = new Client();
  await third.bootstrap();
  const withoutPhone = await third.request('/auth/register', 'POST', { name: 'Sem fone', email: 'semfone@example.invalid', password: 'Senha-segura-2026!', termsAccepted: true });
  check('telefone é obrigatório no cadastro', withoutPhone.status === 422);

  // O link próprio só existe depois da primeira compra.
  let memberState = await member.bootstrap();
  check('link de indicação permanece fechado antes da primeira compra', memberState.network.referralReleased === false);
  check('conta real começa sem saldo', memberState.wallets.every(wallet => wallet.balanceCents === 0));
  check('conta real não usa o simulador de depósito', (await member.request('/wallets/deposits', 'POST', { amountCents: 1000, idempotencyKey: 'simulador-real-01' })).status === 409);

  // 2. Acesso administrativo independente com 2FA obrigatória.
  await admin.bootstrap();
  const forbidden = await member.request('/admin/overview');
  check('conta de participante não acessa a administração', forbidden.status === 403);
  const login = await admin.request<BootstrapData>('/auth/login', 'POST', { email: config.adminEmail, password: config.adminPassword });
  check('login administrativo funciona', login.status === 200, `status ${login.status}`);
  const setup = await admin.request<{ secret: string }>('/auth/2fa/setup', 'POST', { password: config.adminPassword });
  check('2FA administrativa é configurável', setup.status === 200 && typeof setup.body.secret === 'string');
  const secret = setup.body.secret;
  const confirmed = await admin.request('/auth/2fa/confirm', 'POST', { totp: code(secret) });
  check('2FA administrativa é confirmada', confirmed.status === 200, `status ${confirmed.status}`);
  await freshStep();
  const withoutTotp = await admin.request('/admin/parameters', 'PATCH', { withdrawalMinimumCents: 500, reason: 'Sem segundo fator de teste' });
  check('ação sensível exige o código do autenticador', withoutTotp.status === 403);

  const targetId = memberState.user!.id;
  const credit = await admin.request<AdminData>(`/admin/users/${targetId}/adjustments`, 'POST', {
    wallet: 'deposit', direction: 'CREDIT', amountCents: 25000, reason: 'Crédito aprovado pela operação', totp: code(secret),
  });
  check('ajuste administrativo credita a carteira de compras', credit.status === 201, `status ${credit.status}`);
  await freshStep();
  memberState = await member.bootstrap();
  check('saldo de compras reflete o ajuste', memberState.wallets.find(w => w.id === 'deposit')?.availableCents === 25000);

  // 3. Compra, ciclo manual e acionamento automático.
  const order = await member.request('/orders', 'POST', { planId: 'etc', idempotencyKey: 'compra-real-01' });
  check('contratação real é criada', order.status === 201, `status ${order.status}`);
  memberState = await member.bootstrap();
  const miner = memberState.miners[0];
  check('contrato nasce em modo manual', miner?.mode === 'MANUAL');
  check('teto individual é de 500% do valor nominal', miner?.ceilingCents === 40000, `teto ${miner?.ceilingCents}`);
  check('link de indicação é liberado após a primeira compra', memberState.network.referralReleased === true);
  check('a primeira compra elegível foi consumida', memberState.network.firstEligiblePurchaseConsumed === true);

  const activate = await member.request(`/miners/${miner.id}/activate`, 'POST', { idempotencyKey: 'ativacao-real-01' });
  check('acionamento manual abre um ciclo de 24 horas', activate.status === 200);
  const auto = await member.request(`/miners/${miner.id}/mode`, 'POST', { mode: 'AUTO', idempotencyKey: 'modo-real-01' });
  check('acionamento automático é ativado', auto.status === 200);
  memberState = await member.bootstrap();
  check('o ciclo em andamento preserva o modo com que começou', memberState.miners[0].mode === 'AUTO');
  const halted = await member.request(`/miners/${miner.id}/mode`, 'POST', { mode: 'MANUAL', idempotencyKey: 'modo-real-02' });
  check('acionamento automático pode ser desligado', halted.status === 200);

  // 4. Rede: indicação registrada e comissão sem compressão.
  const invited = new Client();
  await invited.bootstrap();
  const invitedRegistration = await invited.request<BootstrapData>('/auth/register', 'POST', {
    name: 'Rafael Souza', email: 'rafael@example.invalid', phone: '(11) 90000-4321',
    password: 'Senha-segura-2026!', referralCode: memberState.network.referralCode, termsAccepted: true,
  });
  check('cadastro com link vincula o indicador', invitedRegistration.status === 201, `status ${invitedRegistration.status}`);
  await freshStep();
  await admin.request<AdminData>(`/admin/users/${invitedRegistration.body.user!.id}/adjustments`, 'POST', {
    wallet: 'deposit', direction: 'CREDIT', amountCents: 8000, reason: 'Crédito aprovado para indicado', totp: code(secret),
  });
  const invitedOrder = await invited.request('/orders', 'POST', { planId: 'etc', idempotencyKey: 'compra-indicado-01' });
  check('indicado contrata com dinheiro novo', invitedOrder.status === 201);
  memberState = await member.bootstrap();
  // Only N1 exists in this chain: 8% of the US$ 80,00 nominal value, the first eligible purchase table.
  check('comissão de 8% no N1 da primeira compra elegível do indicado', memberState.wallets.find(w => w.id === 'affiliate')?.availableCents === 640, `valor ${memberState.wallets.find(w => w.id === 'affiliate')?.availableCents}`);

  // 5. Saque com mínimo, taxa e conciliação.
  const small = await member.request('/wallets/withdrawals', 'POST', { wallet: 'affiliate', amountCents: 399, idempotencyKey: 'saque-minimo-01' });
  check('saque abaixo do mínimo é recusado', small.status === 422);
  const withdrawal = await member.request('/wallets/withdrawals', 'POST', { wallet: 'affiliate', amountCents: 400, idempotencyKey: 'saque-real-01' });
  check('saque válido é solicitado', withdrawal.status === 201, `status ${withdrawal.status}`);
  await freshStep();
  const overview = await admin.request<AdminData>('/admin/overview');
  const pending = overview.body.payments.find(payment => payment.type === 'WITHDRAWAL' && payment.status === 'PENDING');
  check('taxa de 10% é registrada no saque', pending?.feeCents === 40 && pending?.netCents === 360, `taxa ${pending?.feeCents}`);
  const paid = await admin.request(`/admin/payments/${pending!.id}`, 'PATCH', { status: 'PAID', reference: 'pix-liquidado-01', totp: code(secret) });
  check('saque é conciliado por evidência do operador', paid.status === 200, `status ${paid.status}`);

  // 6. Parametrização sem editar código.
  await freshStep();
  const parameters = await admin.request<AdminData>('/admin/parameters', 'PATCH', { autoRetentionBps: 2500, reason: 'Revisão aprovada pela operação', totp: code(secret) });
  check('parâmetros comerciais são publicados no painel', parameters.status === 200 && parameters.body.parameters?.autoRetentionBps === 2500, `retenção ${parameters.body.parameters?.autoRetentionBps}`);
  memberState = await member.bootstrap();
  check('o participante recebe o parâmetro vigente', memberState.parameters?.autoRetentionBps === 2500);

  // 7. Profit Sharing programado pelo painel.
  await freshStep();
  const today = new Date().toISOString().slice(0, 10);
  const scheduled = await admin.request('/admin/profit-sharing', 'POST', { date: today, rateBps: 95, idempotencyKey: 'ps-smoke-01', totp: code(secret) });
  check('taxa de Profit Sharing é programada', scheduled.status === 201, `status ${scheduled.status}`);
  await freshStep();
  const outOfRange = await admin.request('/admin/profit-sharing', 'POST', { date: '2099-01-01', rateBps: 500, idempotencyKey: 'ps-smoke-02', totp: code(secret) });
  check('taxa fora da faixa aprovada é recusada', outOfRange.status === 422);
  await freshStep();
  const overviewAfter = await admin.request<AdminData>('/admin/overview');
  check('calendário de Profit Sharing fica visível', (overviewAfter.body.profitSharing?.length ?? 0) >= 1);

  // 8. Conversão entre carteiras não existe mais.
  const conversion = await member.request('/wallets/conversions', 'POST', { from: 'earnings', amountCents: 100, idempotencyKey: 'conv-real-01' });
  check('conversão entre carteiras é recusada', conversion.status === 409);

  console.log(failures ? `\n${failures} verificação(ões) falharam.` : '\nTodas as verificações passaram.');
} finally {
  server.close(); await once(server, 'close'); await runtime.close();
  rmSync(directory, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
