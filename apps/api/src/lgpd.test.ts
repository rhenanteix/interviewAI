import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Mesmo padrão dos outros testes de plataforma: JWT_SECRET e DATA_FILE
// antes do import dinâmico de platform.ts; sidecars no mesmo diretório.
process.env.JWT_SECRET = 'fase4-teste-segredo-com-mais-de-32-caracteres';
const dataDir = mkdtempSync(path.join(tmpdir(), 'interviewia-lgpd-'));
process.env.DATA_FILE = path.join(dataDir, 'local.json');
process.env.BILLING_DATA_FILE = path.join(dataDir, 'billing.json');
process.env.CONSENT_DATA_FILE = path.join(dataDir, 'consent.json');
delete process.env.DATABASE_URL;
delete process.env.STRIPE_SECRET_KEY;
delete process.env.STRIPE_WEBHOOK_SECRET;
delete process.env.BILLING_MOCK_WEBHOOK;

describe('LGPD via HTTP — consentimento, export e exclusão total', () => {
  let app: any;
  let token: string;
  let refreshToken: string;
  let userId: string;
  let tokenB: string;
  let consentId: string;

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
      payload: JSON.stringify({ email: 'lgpd@teste.com', password: 'senha-segura-123', name: 'LGPD' }),
    });
    expect(reg.statusCode).toBe(200);
    const regBody = JSON.parse(reg.body);
    token = regBody.accessToken;
    refreshToken = regBody.refreshToken;
    userId = regBody.user.id;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'outro@teste.com', password: 'senha-segura-123', name: 'Outro' }),
    });
    expect(regB.statusCode).toBe(200);
    tokenB = JSON.parse(regB.body).accessToken;
  });

  afterAll(async () => {
    await app.close();
    await new Promise((r) => setTimeout(r, 500));
    rmSync(dataDir, { recursive: true, force: true });
  });

  const auth = () => ({ authorization: `Bearer ${token}`, 'content-type': 'application/json' });
  const authB = () => ({ authorization: `Bearer ${tokenB}`, 'content-type': 'application/json' });

  it('POST /api/v1/consent/audio registra aceite com timestamp, escopo e versão da política', async () => {
    const res = await app.inject({
      method: 'POST', url: '/api/v1/consent/audio', headers: auth(),
      payload: JSON.stringify({}),
    });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body);
    consentId = body.id;
    expect(body).toMatchObject({ userId, scope: 'audio_capture', granted: true, policyVersion: '1.0' });
    expect(body.grantedAt).toBeTruthy();
    expect(body.revokedAt).toBeNull();

    const v2 = await app.inject({
      method: 'POST', url: '/api/v1/consent/audio', headers: auth(),
      payload: JSON.stringify({ scope: 'audio_capture', policyVersion: '2.0' }),
    });
    expect(v2.statusCode).toBe(201);
    expect(JSON.parse(v2.body).policyVersion).toBe('2.0');
  });

  it('GET /api/v1/consent lista só os consentimentos do usuário; sem token dá 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/consent', headers: auth() });
    expect(res.statusCode).toBe(200);
    const items = JSON.parse(res.body).items;
    expect(items).toHaveLength(2);
    expect(items.map((c: any) => c.policyVersion).sort()).toEqual(['1.0', '2.0']);
    expect(items.every((c: any) => c.userId === userId)).toBe(true);

    const other = await app.inject({ method: 'GET', url: '/api/v1/consent', headers: authB() });
    expect(JSON.parse(other.body).items).toEqual([]);

    const noAuth = await app.inject({ method: 'GET', url: '/api/v1/consent' });
    expect(noAuth.statusCode).toBe(401);
  });

  it('POST /api/v1/consent/:id/revoke revoga, é idempotente e respeita o dono', async () => {
    const res = await app.inject({
      method: 'POST', url: `/api/v1/consent/${consentId}/revoke`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.granted).toBe(false);
    expect(body.revokedAt).toBeTruthy();

    const again = await app.inject({
      method: 'POST', url: `/api/v1/consent/${consentId}/revoke`,
      headers: { authorization: `Bearer ${token}` },
    });
    expect(again.statusCode).toBe(200);
    expect(JSON.parse(again.body).revokedAt).toBe(body.revokedAt);

    const foreign = await app.inject({
      method: 'POST', url: `/api/v1/consent/${consentId}/revoke`,
      headers: { authorization: `Bearer ${tokenB}` },
    });
    expect(foreign.statusCode).toBe(404);

    const missing = await app.inject({
      method: 'POST', url: '/api/v1/consent/00000000-0000-0000-0000-000000000000/revoke',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(missing.statusCode).toBe(404);

    const list = await app.inject({ method: 'GET', url: '/api/v1/consent', headers: auth() });
    const items = JSON.parse(list.body).items;
    expect(items.find((c: any) => c.id === consentId).granted).toBe(false);
    // A revogação fica registrada (histórico), e o outro aceite continua ativo.
    expect(items.find((c: any) => c.policyVersion === '2.0').granted).toBe(true);
  });

  it('GET /api/v1/export inclui perfis, documentos, sessões, turnos, consentimentos e assinatura', async () => {
    const prof = await app.inject({
      method: 'POST', url: '/api/v1/profiles', headers: auth(),
      payload: JSON.stringify({ name: 'Dev', context: 'Node.js' }),
    });
    expect(prof.statusCode).toBe(200);
    const profileId = JSON.parse(prof.body).id;

    const boundary = '----lgpd-doc-boundary';
    const up = await app.inject({
      method: 'POST', url: '/api/v1/documents',
      headers: { authorization: `Bearer ${token}`, 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload: Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="cv.txt"\r\nContent-Type: text/plain\r\n\r\ncurriculo lgpd kubernetes\r\n--${boundary}--\r\n`,
      ),
    });
    expect(up.statusCode).toBe(200);

    const sess = await app.inject({
      method: 'POST', url: '/api/v1/sessions', headers: auth(),
      payload: JSON.stringify({ profileId, mode: 'assist' }),
    });
    expect(sess.statusCode).toBe(200);
    const sessionId = JSON.parse(sess.body).id;
    const turn = await app.inject({
      method: 'POST', url: `/api/v1/sessions/${sessionId}/turns`, headers: auth(),
      payload: JSON.stringify({ original: 'Tell me about yourself', translation: 'Fale sobre você', answer: 'Sou dev.' }),
    });
    expect(turn.statusCode).toBe(200);

    // Assinatura pro via webhook em modo mock explícito.
    process.env.BILLING_MOCK_WEBHOOK = 'true';
    const hook = await app.inject({
      method: 'POST', url: '/api/v1/billing/webhook',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        type: 'checkout.session.completed',
        data: { object: { metadata: { user_id: userId, plan_id: 'pro' }, subscription: 'sub_lgpd_1' } },
      }),
    });
    expect(hook.statusCode).toBe(200);
    delete process.env.BILLING_MOCK_WEBHOOK;

    const res = await app.inject({ method: 'GET', url: '/api/v1/export', headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.exportedAt).toBeTruthy();
    expect(body.user).toMatchObject({ id: userId, email: 'lgpd@teste.com' });
    expect(body.profiles).toHaveLength(1);
    expect(body.documents).toHaveLength(1);
    expect(body.documents[0].text).toContain('curriculo lgpd');
    expect(body.documents[0].chunks).toContain('curriculo lgpd kubernetes');
    expect(body.sessions).toHaveLength(1);
    expect(body.sessions[0].turns).toHaveLength(1);
    expect(body.sessions[0].turns[0].original).toBe('Tell me about yourself');
    expect(body.consents).toHaveLength(2);
    expect(body.subscription).toMatchObject({ plan: 'pro', status: 'active' });
    expect(body.usage.plan).toBe('pro');
    expect(body.usage.used.sessions).toBe(1);
  });

  it('DELETE /api/v1/me apaga tudo: conta, chunks, tokens, consentimentos e assinatura', async () => {
    const res = await app.inject({
      method: 'DELETE', url: '/api/v1/me',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ deleted: true });

    // A conta sumiu: login falha, o token antigo não autentica mais e o
    // refresh revogado não gira um novo access token.
    const login = await app.inject({
      method: 'POST', url: '/api/v1/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'lgpd@teste.com', password: 'senha-segura-123' }),
    });
    expect(login.statusCode).toBe(401);

    const me = await app.inject({ method: 'GET', url: '/api/v1/me', headers: auth() });
    expect(me.statusCode).toBe(401);

    const refresh = await app.inject({
      method: 'POST', url: '/api/v1/auth/refresh',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ refreshToken }),
    });
    expect(refresh.statusCode).toBe(401);

    // Nada resta nos arquivos: nem usuário, nem perfis/sessões/documentos/
    // chunks, nem assinatura, nem consentimentos.
    const local = JSON.parse(readFileSync(path.join(dataDir, 'local.json'), 'utf8'));
    expect(local.users.find((u: any) => u.id === userId)).toBeUndefined();
    expect(local.profiles.filter((p: any) => p.userId === userId)).toEqual([]);
    expect(local.sessions.filter((s: any) => s.userId === userId)).toEqual([]);
    expect(local.documents.filter((d: any) => d.userId === userId)).toEqual([]);
    expect(local.documentChunks).toEqual([]);
    expect(local.refreshTokens.filter((t: any) => t.userId === userId && !t.revokedAt)).toEqual([]);

    const billing = JSON.parse(readFileSync(path.join(dataDir, 'billing.json'), 'utf8'));
    expect(billing.subscriptions.filter((s: any) => s.userId === userId)).toEqual([]);
    expect(billing.usageCounters.filter((c: any) => c.userId === userId)).toEqual([]);

    const consent = JSON.parse(readFileSync(path.join(dataDir, 'consent.json'), 'utf8'));
    expect(consent.consents.filter((c: any) => c.userId === userId)).toEqual([]);

    // O outro usuário não foi afetado.
    const otherMe = await app.inject({ method: 'GET', url: '/api/v1/me', headers: authB() });
    expect(otherMe.statusCode).toBe(200);
  });
});
