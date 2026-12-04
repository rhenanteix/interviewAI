import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHmac } from 'node:crypto';
import { PLANS, effectivePlan, verifyStripeSignature, currentPeriod } from './billing.js';

// platform.ts exige JWT_SECRET >= 32 chars no import (dinâmico, abaixo);
// o DATA_FILE aponta para um diretório temporário, e os sidecars de
// billing/consent seguem o mesmo diretório.
process.env.JWT_SECRET = 'fase4-teste-segredo-com-mais-de-32-caracteres';
const dataDir = mkdtempSync(path.join(tmpdir(), 'interviewia-billing-'));
process.env.DATA_FILE = path.join(dataDir, 'local.json');
process.env.BILLING_DATA_FILE = path.join(dataDir, 'billing.json');
process.env.CONSENT_DATA_FILE = path.join(dataDir, 'consent.json');
delete process.env.DATABASE_URL;
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_WEBHOOK_SECRET;
delete process.env.STRIPE_PRICE_PRO;
delete process.env.STRIPE_PRICE_TEAMS;
delete process.env.BILLING_MOCK_WEBHOOK;

describe('Planos, plano efetivo e assinatura HMAC (puros)', () => {
  it('planos têm limites claros por tipo de uso', () => {
    expect(PLANS.free.limits).toEqual({ sessionsPerMonth: 5, audioMinutesPerMonth: 30, documents: 3, agents: 1 });
    expect(PLANS.pro.limits).toEqual({ sessionsPerMonth: 100, audioMinutesPerMonth: 600, documents: 50, agents: 5 });
    expect(PLANS.teams.limits).toEqual({ sessionsPerMonth: 1000, audioMinutesPerMonth: 5000, documents: 500, agents: 25 });
    expect(PLANS.free.priceMonthly).toBe(0);
    expect(PLANS.pro.priceMonthly).toBe(49);
    expect(PLANS.teams.priceMonthly).toBe(149);
    expect(currentPeriod()).toMatch(/^\d{4}-\d{2}$/);
  });

  it('effectivePlan: só assinatura ativa/trialing vale; pending/cancelada volta ao free', () => {
    expect(effectivePlan(undefined)).toBe('free');
    expect(effectivePlan({ plan: 'pro', status: 'active' })).toBe('pro');
    expect(effectivePlan({ plan: 'teams', status: 'trialing' })).toBe('teams');
    expect(effectivePlan({ plan: 'pro', status: 'pending' })).toBe('free');
    expect(effectivePlan({ plan: 'pro', status: 'incomplete' })).toBe('free');
    expect(effectivePlan({ plan: 'pro', status: 'canceled' })).toBe('free');
    expect(effectivePlan({ plan: 'pro', status: 'past_due' })).toBe('free');
  });

  const secret = 'whsec_teste_assinatura';
  const rawBody = JSON.stringify({ type: 'checkout.session.completed' });
  const sign = (body: string, sec: string, t = Math.floor(Date.now() / 1000)) => {
    const sig = createHmac('sha256', sec).update(`${t}.${body}`).digest('hex');
    return `t=${t},v1=${sig}`;
  };

  it('verifyStripeSignature aceita assinatura válida', () => {
    expect(verifyStripeSignature(rawBody, sign(rawBody, secret), secret).valid).toBe(true);
  });

  it('verifyStripeSignature rejeita corpo adulterado, segredo errado, header ausente e timestamp velho', () => {
    expect(verifyStripeSignature(rawBody + ' ', sign(rawBody, secret), secret).valid).toBe(false);
    expect(verifyStripeSignature(rawBody, sign(rawBody, 'outro-segredo'), secret).valid).toBe(false);
    expect(verifyStripeSignature(rawBody, undefined, secret)).toEqual({ valid: false, reason: 'missing signature header' });
    expect(verifyStripeSignature(rawBody, 'sem-formato', secret).valid).toBe(false);
    const old = Math.floor(Date.now() / 1000) - 1000;
    expect(verifyStripeSignature(rawBody, sign(rawBody, secret, old), secret)).toEqual({ valid: false, reason: 'timestamp outside tolerance' });
  });
});

describe('Billing via HTTP (mock + Stripe com fetch mockado)', () => {
  let app: any;
  let token: string;
  let userId: string;
  let tokenB: string;
  let userIdB: string;

  beforeAll(async () => {
    const Fastify = (await import('fastify')).default;
    const { registerPlatform } = await import('./platform.js');
    const { registerBilling } = await import('./billing.js');
    const { registerLgpd } = await import('./lgpd.js');
    app = Fastify();
    await registerPlatform(app);
    await app.register(registerBilling);
    await app.register(registerLgpd);
    await app.ready();

    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'billing@teste.com', password: 'senha-segura-123', name: 'Billing' }),
    });
    expect(reg.statusCode).toBe(200);
    const regBody = JSON.parse(reg.body);
    token = regBody.accessToken;
    userId = regBody.user.id;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'webhook@teste.com', password: 'senha-segura-123', name: 'Webhook' }),
    });
    expect(regB.statusCode).toBe(200);
    tokenB = JSON.parse(regB.body).accessToken;
    userIdB = JSON.parse(regB.body).user.id;
  });

  afterAll(async () => {
    await app.close();
    await new Promise((r) => setTimeout(r, 500));
    rmSync(dataDir, { recursive: true, force: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.STRIPE_PRICE_PRO;
    delete process.env.STRIPE_PRICE_TEAMS;
    delete process.env.BILLING_MOCK_WEBHOOK;
  });

  const auth = () => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });
  const authB = () => ({ authorization: `Bearer ${tokenB}`, 'content-type': 'application/json' });

  it('GET /api/v1/billing/plans lista os 3 planos com limites; modo mock sem chave', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing/plans', headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.mode).toBe('mock-prices');
    expect(body.items.map((p: any) => p.id)).toEqual(['free', 'pro', 'teams']);
    expect(body.items[0].limits.sessionsPerMonth).toBe(5);
    expect(body.items[1].priceMonthly).toBe(49);
    expect(body.items[1].priceId).toBeNull();
  });

  it('GET /api/v1/billing/subscription começa free/ativa com uso zerado; sem token dá 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.plan).toBe('free');
    expect(body.status).toBe('active');
    expect(body.limits.sessionsPerMonth).toBe(5);
    expect(body.usage.used).toEqual({ sessions: 0, audioMinutes: 0, documents: 0, agents: 0 });

    const noAuth = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription' });
    expect(noAuth.statusCode).toBe(401);
  });

  it('POST /api/v1/billing/checkout sem chave responde mock, sem checkoutUrl', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/billing/checkout', headers: auth(),
      payload: JSON.stringify({ planId: 'pro' }),
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.mode).toBe('mock');
    expect(body.checkoutUrl).toBeNull();
    expect(body.planId).toBe('pro');

    const free = await app.inject({
      method: 'POST', url: '/api/v1/billing/checkout', headers: auth(),
      payload: JSON.stringify({ planId: 'free' }),
    });
    expect(JSON.parse(free.body)).toMatchObject({ mode: 'mock', planId: 'free', checkoutUrl: null });
  });

  it('POST /api/v1/billing/checkout com chave chama a Stripe (fetch mockado) e não vaza a chave', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_fake_nao_usar';
    process.env.STRIPE_PRICE_PRO = 'price_pro_test';
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ url: 'https://checkout.stripe.com/c/pay_test', customer: 'cus_test' }),
    }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await app.inject({
      method: 'POST', url: '/api/v1/billing/checkout', headers: auth(),
      payload: JSON.stringify({ planId: 'pro' }),
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body).toMatchObject({ mode: 'stripe', planId: 'pro', priceId: 'price_pro_test', checkoutUrl: 'https://checkout.stripe.com/c/pay_test' });
    expect(res.body).not.toContain('sk_test_fake_nao_usar');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, { headers: Record<string, string>; body: URLSearchParams }];
    expect(url).toBe('https://api.stripe.com/v1/checkout/sessions');
    expect(init.headers.Authorization).toBe('Bearer sk_test_fake_nao_usar');
    expect(String(init.body)).toContain('price_pro_test');

    // Checkout criado mas não pago: assinatura fica 'pending' e o plano
    // efetivo continua free até o webhook confirmar o pagamento.
    const sub = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: auth() });
    expect(JSON.parse(sub.body)).toMatchObject({ plan: 'free', status: 'pending' });
  });

  it('POST /api/v1/billing/checkout com chave mas sem priceId dá 400; erro da Stripe dá 502', async () => {
    process.env.STRIPE_SECRET_KEY = 'sk_test_fake_nao_usar';
    const noPrice = await app.inject({
      method: 'POST', url: '/api/v1/billing/checkout', headers: auth(),
      payload: JSON.stringify({ planId: 'pro' }),
    });
    expect(noPrice.statusCode).toBe(400);
    expect(JSON.parse(noPrice.body).error).toBe('PRICE_ID_REQUIRED');

    process.env.STRIPE_PRICE_PRO = 'price_pro_test';
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: false,
      text: async () => '{"error":{"message":"No such price: price_pro_test"}}',
    })));
    const err = await app.inject({
      method: 'POST', url: '/api/v1/billing/checkout', headers: auth(),
      payload: JSON.stringify({ planId: 'pro' }),
    });
    expect(err.statusCode).toBe(502);
    expect(JSON.parse(err.body).error).toBe('STRIPE_ERROR');
    expect(err.body).not.toContain('sk_test_fake_nao_usar');
  });

  it('POST /api/v1/billing/usage/check libera dentro do limite do free', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/billing/usage/check', headers: auth(),
      payload: JSON.stringify({ kind: 'sessions', amount: 1 }),
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ allowed: true, plan: 'free', kind: 'sessions', limit: 5, used: 0 });
  });

  it('limite de sessões do free: 5 sessões criadas, a 6ª dá 402 PLAN_LIMIT_EXCEEDED', async () => {
    for (let i = 0; i < 5; i++) {
      const s = await app.inject({
        method: 'POST', url: '/api/v1/sessions', headers: auth(),
        payload: JSON.stringify({ mode: 'assist' }),
      });
      expect(s.statusCode).toBe(200);
    }
    const res = await app.inject({
      method: 'POST', url: '/api/v1/billing/usage/check', headers: auth(),
      payload: JSON.stringify({ kind: 'sessions', amount: 1 }),
    });
    expect(res.statusCode).toBe(402);
    expect(JSON.parse(res.body)).toMatchObject({ error: 'PLAN_LIMIT_EXCEEDED', code: 'PLAN_LIMIT_EXCEEDED', plan: 'free', kind: 'sessions', limit: 5, used: 5 });
  });

  it('limite de agentes do free: 1 perfil criado, o 2º dá 402', async () => {
    const p = await app.inject({
      method: 'POST', url: '/api/v1/profiles', headers: auth(),
      payload: JSON.stringify({ name: 'Dev', context: 'Node.js' }),
    });
    expect(p.statusCode).toBe(200);
    const res = await app.inject({
      method: 'POST', url: '/api/v1/billing/usage/check', headers: auth(),
      payload: JSON.stringify({ kind: 'agents', amount: 1 }),
    });
    expect(res.statusCode).toBe(402);
    expect(JSON.parse(res.body)).toMatchObject({ error: 'PLAN_LIMIT_EXCEEDED', kind: 'agents', limit: 1, used: 1 });
  });

  it('limite de documentos do free: 3 uploads, o 4º dá 402', async () => {
    for (let i = 0; i < 3; i++) {
      const boundary = '----billing-doc-boundary';
      const payload = Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="doc${i}.txt"\r\nContent-Type: text/plain\r\n\r\nconteudo do documento ${i}\r\n--${boundary}--\r\n`,
      );
      const up = await app.inject({
        method: 'POST', url: '/api/v1/documents',
        headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload,
      });
      expect(up.statusCode).toBe(200);
    }
    const res = await app.inject({
      method: 'POST', url: '/api/v1/billing/usage/check', headers: auth(),
      payload: JSON.stringify({ kind: 'documents', amount: 1 }),
    });
    expect(res.statusCode).toBe(402);
    expect(JSON.parse(res.body)).toMatchObject({ error: 'PLAN_LIMIT_EXCEEDED', kind: 'documents', limit: 3, used: 3 });
  });

  it('limite de minutos de áudio do free: registra 30 min, o minuto seguinte dá 402', async () => {
    const rec = await app.inject({
      method: 'POST', url: '/api/v1/billing/usage/check', headers: auth(),
      payload: JSON.stringify({ kind: 'audioMinutes', amount: 30, record: true }),
    });
    expect(rec.statusCode).toBe(200);
    expect(JSON.parse(rec.body)).toMatchObject({ allowed: true, used: 30 });

    const over = await app.inject({
      method: 'POST', url: '/api/v1/billing/usage/check', headers: auth(),
      payload: JSON.stringify({ kind: 'audioMinutes', amount: 1 }),
    });
    expect(over.statusCode).toBe(402);
    expect(JSON.parse(over.body)).toMatchObject({ error: 'PLAN_LIMIT_EXCEEDED', kind: 'audioMinutes', limit: 30, used: 30 });
  });

  it('GET /api/v1/billing/usage reflete o uso acumulado do mês', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/billing/usage', headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.period).toBe(currentPeriod());
    expect(body.used).toMatchObject({ sessions: 5, audioMinutes: 30, documents: 3, agents: 1 });
    expect(body.remaining).toMatchObject({ sessions: 0, audioMinutes: 0, documents: 0, agents: 0 });
  });

  it('webhook sem segredo e sem mock explícito dá 503 (e passa sem JWT)', async () => {
    const event = { type: 'checkout.session.completed', data: { object: { metadata: { user_id: userIdB, plan_id: 'pro' } } } };
    const res = await app.inject({
      method: 'POST', url: '/api/v1/billing/webhook',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(event),
    });
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body).error).toBe('WEBHOOK_NOT_CONFIGURED');
  });

  it('webhook em modo mock explícito ativa a assinatura; deleted cancela e volta ao free', async () => {
    process.env.BILLING_MOCK_WEBHOOK = 'true';
    const completed = {
      type: 'checkout.session.completed',
      data: { object: { metadata: { user_id: userIdB, plan_id: 'pro' }, customer: 'cus_b', subscription: 'sub_test_123' } },
    };
    const ok = await app.inject({
      method: 'POST', url: '/api/v1/billing/webhook',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(completed),
    });
    expect(ok.statusCode).toBe(200);
    expect(JSON.parse(ok.body)).toMatchObject({ received: true, type: 'checkout.session.completed', mode: 'mock', plan: 'pro' });

    const sub = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: authB() });
    expect(JSON.parse(sub.body)).toMatchObject({ plan: 'pro', status: 'active', stripeSubscriptionId: 'sub_test_123' });

    const deleted = { type: 'customer.subscription.deleted', data: { object: { id: 'sub_test_123' } } };
    const del = await app.inject({
      method: 'POST', url: '/api/v1/billing/webhook',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify(deleted),
    });
    expect(del.statusCode).toBe(200);
    const subAfter = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: authB() });
    expect(JSON.parse(subAfter.body)).toMatchObject({ plan: 'free', status: 'canceled' });
  });

  it('webhook com segredo exige assinatura válida (HMAC sobre o corpo bruto)', async () => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_teste_assinatura';
    const event = {
      type: 'checkout.session.completed',
      data: { object: { metadata: { user_id: userIdB, plan_id: 'teams' }, customer: 'cus_b', subscription: 'sub_test_456' } },
    };
    const raw = JSON.stringify(event);
    const t = Math.floor(Date.now() / 1000);
    const sig = createHmac('sha256', 'whsec_teste_assinatura').update(`${t}.${raw}`).digest('hex');

    const noSig = await app.inject({
      method: 'POST', url: '/api/v1/billing/webhook',
      headers: { 'content-type': 'application/json' },
      payload: raw,
    });
    expect(noSig.statusCode).toBe(400);
    expect(JSON.parse(noSig.body).error).toBe('INVALID_SIGNATURE');

    const tampered = await app.inject({
      method: 'POST', url: '/api/v1/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` },
      payload: raw.replace('teams', 'pro'),
    });
    expect(tampered.statusCode).toBe(400);

    const valid = await app.inject({
      method: 'POST', url: '/api/v1/billing/webhook',
      headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${sig}` },
      payload: raw,
    });
    expect(valid.statusCode).toBe(200);
    expect(JSON.parse(valid.body)).toMatchObject({ received: true, mode: 'stripe', plan: 'teams' });

    const sub = await app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: authB() });
    expect(JSON.parse(sub.body)).toMatchObject({ plan: 'teams', status: 'active' });
  });
});
