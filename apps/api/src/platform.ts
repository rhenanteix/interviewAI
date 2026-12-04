import type { FastifyInstance, FastifyReply } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import multipart from '@fastify/multipart';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import { createStore, getStoreKind, hashToken } from './store.js';
import type { Store, Row } from './store.js';
import { retrieveRelevant, chunkText, embedChunks, embedQuery } from './rag.js';
// Fase 4 — billing/LGPD: as rotas de cobrança e consentimento vivem em
// billing.ts e lgpd.ts; a plataforma só importa os helpers de export e
// de exclusão de dados (para GET /api/v1/export e DELETE /api/v1/me).
import { getSubscriptionForExport, getUsageSummary, deleteBillingData, checkPlanLimit, planLimitExceededBody } from './billing.js';
import { listConsents, deleteConsentData } from './lgpd.js';

// Fase 1 — platform sobre Store (JsonStore ou DbStore via createStore()).
// Sem JWT_SECRET (>=32) a API não sobe. Refresh token: rotação + revogação,
// guardado por hash (nunca em claro) e entregue em cookie HttpOnly.
// O campo refreshToken continua no corpo por compatibilidade com o web
// atual (localStorage); clientes novos devem usar o cookie.

const rawSecret = process.env.JWT_SECRET;
if (!rawSecret || rawSecret.length < 32) {
  throw new Error('JWT_SECRET_REQUIRED: defina JWT_SECRET com 32+ caracteres no .env');
}
const secret: string = rawSecret;

export function storageKind() { return getStoreKind(); }

/** Transcrição legível de uma sessão (export txt): cabeçalho + um bloco
 * por turno com falante, hora, original, tradução e resposta. */
export function sessionTranscriptTxt(s: Row): string {
  const lines: string[] = [
    `Sessão ${s.id}`,
    `Início: ${s.startedAt ?? '—'}`,
    `Fim: ${s.endedAt ?? 'em andamento'}`,
    `Perfil: ${s.profileId ?? '—'}`,
    `Modo: ${s.mode ?? '—'}`,
    '',
  ];
  const turns = Array.isArray(s.turns) ? s.turns : [];
  if (turns.length === 0) lines.push('(sem turnos)');
  for (const t of turns) {
    const when = t.createdAt ?? s.startedAt ?? '';
    const speaker = t.speaker !== undefined && t.speaker !== null ? `Falante ${t.speaker}` : 'Interlocutor';
    lines.push(`[${when}] ${speaker}: ${t.original ?? ''}`);
    if (t.translation) lines.push(`  Tradução: ${t.translation}`);
    if (t.answer) lines.push(`  Resposta: ${t.answer}`);
    lines.push('');
  }
  return lines.join('\n');
}

const REFRESH_COOKIE = 'refresh_token';
const REFRESH_MAX_AGE = 7 * 24 * 3600; // 7 dias, em segundos

const issueAccess = (u: Row) => jwt.sign({ sub: u.id, email: u.email }, secret, { expiresIn: '15m' });

async function issueRefresh(store: Store, u: Row, req: any, reply: any): Promise<string> {
  const jti = randomUUID();
  const token = jwt.sign({ sub: u.id, kind: 'refresh', jti }, secret, { expiresIn: '7d' });
  await store.createRefreshToken({
    userId: u.id,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + REFRESH_MAX_AGE * 1000),
    userAgent: req.headers['user-agent'],
    ip: req.ip,
  });
  reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    path: '/api/v1/auth',
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: REFRESH_MAX_AGE,
  });
  return token;
}

const clearRefreshCookie = (reply: any) =>
  reply.setCookie(REFRESH_COOKIE, '', { httpOnly: true, path: '/api/v1/auth', sameSite: 'lax', maxAge: 0 });

const schema = (summary: string, body?: object) => ({
  schema: { tags: ['Platform'], summary, ...(body ? { body } : {}), response: { 200: { type: 'object', additionalProperties: true } } },
});

export async function registerPlatform(app: FastifyInstance) {
  const store = await createStore();
  app.log.info({ storage: store.kind }, 'platform storage selecionado');

  await app.register(cookie);
  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024 } });
  await app.register(swagger, {
    openapi: {
      info: { title: 'Copilot Live API', version: '0.3.0', description: 'Real endpoints and explicitly marked local mocks. JWT Bearer for protected routes.' },
      servers: [{ url: 'http://localhost:3001' }],
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.decorateRequest('actor', null);
  app.addHook('preHandler', async (req, reply: any) => {
    const url = req.url.split('?')[0];
    if (!url.startsWith('/api/v1/') || /^\/api\/v1\/(auth\/(register|login|refresh)|health|billing\/webhook)/.test(url)) return;
    try {
      const token = req.headers.authorization?.replace(/^Bearer /, '');
      if (!token) throw Error();
      const data = jwt.verify(token, secret) as { sub: string; kind?: string };
      if (data.kind === 'refresh') throw Error();
      (req as any).actor = await store.findUserById(data.sub);
      if (!(req as any).actor) throw Error();
    } catch {
      return reply.code(401).send({ error: 'UNAUTHORIZED' });
    }
    // Ids :id fora do formato UUID nunca existem no Postgres (colunas uuid):
    // sem esta guarda, o DbStore estouraria 500 por sintaxe inválida.
    const idParam = (req.params as any)?.id;
    if (idParam !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idParam)) {
      return reply.code(404).send({ error: 'NOT_FOUND' });
    }
  });

  const actor = (req: any) => req.actor as Row;
  const audit = (req: any, event: string) => { void store.audit(actor(req).id, event); };

  app.post('/api/v1/auth/register', schema('Create account'), async (req, reply: any) => {
    const b = z.object({ email: z.string().email(), password: z.string().min(10), name: z.string().min(1) }).parse(req.body);
    if (await store.findUserByEmail(b.email.toLowerCase())) return reply.code(409).send({ error: 'EMAIL_EXISTS' });
    const u = { id: randomUUID(), email: b.email.toLowerCase(), name: b.name, passwordHash: await bcrypt.hash(b.password, 12), createdAt: new Date().toISOString() };
    await store.createUser(u);
    const w = { id: randomUUID(), name: 'My Workspace', ownerId: u.id };
    await store.createWorkspace(w);
    await store.addMembership({ id: randomUUID(), userId: u.id, workspaceId: w.id, role: 'owner' });
    const refreshToken = await issueRefresh(store, u, req, reply);
    return { accessToken: issueAccess(u), refreshToken, user: { id: u.id, email: u.email, name: u.name } };
  });

  app.post('/api/v1/auth/login', schema('Login'), async (req, reply: any) => {
    const b = z.object({ email: z.string().email(), password: z.string() }).parse(req.body);
    const u = await store.findUserByEmail(b.email.toLowerCase());
    if (!u || !await bcrypt.compare(b.password, u.passwordHash)) return reply.code(401).send({ error: 'INVALID_CREDENTIALS' });
    const refreshToken = await issueRefresh(store, u, req, reply);
    return { accessToken: issueAccess(u), refreshToken, user: { id: u.id, email: u.email, name: u.name } };
  });

  app.post('/api/v1/auth/refresh', schema('Refresh access token'), async (req, reply: any) => {
    try {
      const fromCookie = (req as any).cookies?.[REFRESH_COOKIE] as string | undefined;
      const fromBody = (() => { try { return z.object({ refreshToken: z.string() }).parse(req.body).refreshToken; } catch { return undefined; } })();
      const token = fromCookie || fromBody;
      if (!token) throw Error();
      const t = jwt.verify(token, secret) as unknown as { sub: string; kind: string };
      if (t.kind !== 'refresh') throw Error();
      const rec = await store.findRefreshToken(hashToken(token));
      if (!rec || rec.revokedAt || new Date(rec.expiresAt) < new Date()) throw Error();
      const u = await store.findUserById(t.sub);
      if (!u) throw Error();
      // Rotação: o refresh usado morre aqui; um novo par é emitido.
      await store.revokeRefreshToken(hashToken(token));
      const refreshToken = await issueRefresh(store, u, req, reply);
      return { accessToken: issueAccess(u), refreshToken };
    } catch {
      return reply.code(401).send({ error: 'INVALID_REFRESH' });
    }
  });

  app.post('/api/v1/auth/logout', schema('Logout (revoga o refresh token)'), async (req, reply: any) => {
    const token = (req as any).cookies?.[REFRESH_COOKIE] as string | undefined;
    if (token) await store.revokeRefreshToken(hashToken(token)).catch(() => undefined);
    clearRefreshCookie(reply);
    return { loggedOut: true };
  });

  app.get('/api/v1/me', schema('Current user'), async (req) => {
    const u = actor(req);
    return { id: u.id, email: u.email, name: u.name };
  });

  app.get('/api/v1/profiles', schema('List profiles'), async (req) => ({ items: await store.listProfiles(actor(req).id) }));

  app.post('/api/v1/profiles', schema('Create profile'), async (req) => {
    const b = z.object({ name: z.string().min(1), context: z.string().max(20000).default(''), targetLang: z.string().default('pt-BR'), tone: z.string().default('neutral') }).parse(req.body);
    return store.createProfile({ id: randomUUID(), userId: actor(req).id, ...b });
  });

  app.delete('/api/v1/profiles/:id', schema('Delete profile'), async (req) => {
    const id = (req.params as any).id;
    return { deleted: await store.deleteProfile(id, actor(req).id) };
  });

  app.patch('/api/v1/profiles/:id', schema('Update profile'), async (req, reply: any) => {
    const patch = z.object({
      name: z.string().min(1).optional(),
      context: z.string().max(20000).optional(),
      targetLang: z.string().optional(),
      tone: z.string().optional(),
    }).parse(req.body);
    const updated = await store.updateProfile((req.params as any).id, actor(req).id, patch);
    if (!updated) return reply.code(404).send({ error: 'NOT_FOUND' });
    return updated;
  });

  app.get('/api/v1/documents', schema('List indexed documents'), async (req) => {
    const items = await store.listDocuments(actor(req).id);
    return { items: items.map(({ text, ...rest }) => rest) };
  });

  app.post('/api/v1/documents', schema('Upload PDF DOCX or TXT'), async (req, reply: any) => {
    // Etapa 5 — limite de documentos do plano, ANTES do upload: o plano
    // free permite 3 documentos; o 4º é bloqueado com 402
    // PLAN_LIMIT_EXCEEDED (o caso que falhava no CI). A contagem usa o
    // Store da plataforma (o mesmo que persiste o upload), não uma
    // releitura do arquivo — ver getUsageSummary em billing.ts.
    const limitCheck = await checkPlanLimit(actor(req).id, 'documents', 1, store);
    if (!limitCheck.allowed) return reply.code(402).send(planLimitExceededBody(limitCheck));
    const f = await req.file();
    if (!f) return reply.code(400).send({ error: 'FILE_REQUIRED' });
    const data = await f.toBuffer();
    let content = '';
    const name = f.filename.toLowerCase();
    try {
      if (name.endsWith('.txt')) content = data.toString('utf8');
      else if (name.endsWith('.pdf')) { const pdf = (await import('pdf-parse')).default; content = (await pdf(data)).text; }
      else if (name.endsWith('.docx')) { const mammoth = await import('mammoth'); content = (await mammoth.extractRawText({ buffer: data })).value; }
      else return reply.code(415).send({ error: 'UNSUPPORTED_TYPE' });
    } catch {
      return reply.code(422).send({ error: 'EXTRACTION_FAILED' });
    }
    // Fase 3 — chunks calculados com chunkText() (1000/100) e persistidos
    // via createDocumentChunks (JsonStore e document_chunks no Postgres);
    // embeddings ficam NULL (NoopEmbeddingProvider, sem chamar rede).
    // Fase 4 — com EMBEDDINGS_API_URL configurado, embedChunks() gera os
    // vetores (HttpEmbeddingProvider) e updateDocumentChunkEmbeddings os
    // persiste em document_chunks.embedding; sem provider, embedding fica
    // NULL e o retrieve continua em modo keyword. Falha de embeddings
    // nunca derruba o upload: o documento fica com keyword e o erro vai
    // só para o log.
    const text = content.slice(0, 200000);
    const chunks = chunkText(text);
    const d = { id: randomUUID(), userId: actor(req).id, name: f.filename, size: data.length, chunks: chunks.length, text, createdAt: new Date().toISOString() };
    await store.createDocument(d);
    await store.createDocumentChunks(d.id, chunks);
    let embeddingsSaved = 0;
    try {
      const embeddings = await embedChunks(chunks);
      embeddingsSaved = embeddings.filter((e) => e !== null).length;
      if (embeddingsSaved > 0) {
        await store.updateDocumentChunkEmbeddings(d.id, embeddings);
      }
    } catch (err) {
      app.log.warn({ err }, 'embeddings falharam no upload; documento segue com retrieval por keyword');
    }
    audit(req, 'document.upload');
    return { id: d.id, name: d.name, chunks: d.chunks, mode: embeddingsSaved > 0 ? 'vector-retrieval' : 'local-keyword-retrieval', embeddings: embeddingsSaved };
  });

  app.delete('/api/v1/documents/:id', schema('Delete document'), async (req) => {
    await store.deleteDocument((req.params as any).id, actor(req).id);
    audit(req, 'document.delete');
    return { deleted: true };
  });

  app.post('/api/v1/retrieve', schema('Retrieve contextual snippets'), async (req) => {
    const { query } = z.object({ query: z.string().min(1) }).parse(req.body);
    const docs = await store.listDocuments(actor(req).id);
    // Fase 3 — RAG sobre os chunks persistidos no upload
    // (listDocumentChunks). Com Postgres, document_chunks agora é populado
    // e os chunks devolvidos são os reais; sem chunks (documentos antigos),
    // cai para o keyword da Fase 1 sobre o texto inteiro. Sem embeddings
    // (NoopEmbeddingProvider), o método é sempre 'keyword'; com embeddings
    // futuros, os chunks com vetor usam cosseno ('vector').
    const chunkRows = (await Promise.all(docs.map(async (d) => {
      const rows = await store.listDocumentChunks(d.id);
      return rows.map((r) => ({ documentId: d.id, name: d.name, chunk: r.chunk, chunkIndex: r.chunkIndex ?? 0, embedding: r.embedding ?? null }));
    }))).flat();
    if (chunkRows.length > 0) {
      // Fase 4 (integração) — embute a consulta para o ranking vetorial:
      // sem provider configurado, embedQuery devolve null sem chamar rede
      // e o retrieve cai para keyword; com provider, chunks com vetor usam
      // cosseno. Falha de embeddings nunca derruba o retrieve.
      const queryEmbedding = await embedQuery(query).catch(() => null);
      const top = retrieveRelevant(query, chunkRows, 5, queryEmbedding);
      const method = top.length > 0 && top[0].method === 'vector' ? 'vector' : 'keyword';
      return {
        items: top.map(({ documentId, name, chunk, chunkIndex, score, method: m }) => ({ documentId, name, chunk, chunkIndex, score, method: m })),
        mode: method, embeddings: queryEmbedding ? 'vector' : 'noop-pending-key',
      };
    }
    const words = query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
    const matches = docs.flatMap((d) => (d.text.match(/[\s\S]{1,1000}/g) || []).map((chunk: string, i: number) => ({
      documentId: d.id, name: d.name, chunk, chunkIndex: i,
      score: words.filter((w) => chunk.toLowerCase().includes(w)).length,
    }))).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);
    return { items: matches, mode: 'keyword', embeddings: 'noop-pending-key' };
  });

  // Fase 3 — busca de sessões: ?q= (original/translation/answer),
  // ?profileId=, ?from= e ?to= (ISO, sobre startedAt). Sem filtros,
  // lista tudo como antes.
  app.get('/api/v1/sessions', schema('List sessions'), async (req) => {
    const q = (req.query || {}) as { q?: string; profileId?: string; from?: string; to?: string };
    const hasFilter = q.q !== undefined || q.profileId !== undefined || q.from !== undefined || q.to !== undefined;
    const items = hasFilter
      ? await store.searchSessions(actor(req).id, { q: q.q, profileId: q.profileId, from: q.from, to: q.to })
      : await store.listSessions(actor(req).id);
    return { items };
  });

  app.get('/api/v1/sessions/:id', schema('Session detail'), async (req, reply: any) => {
    const s = await store.getSession((req.params as any).id, actor(req).id);
    if (!s) return reply.code(404).send({ error: 'NOT_FOUND' });
    return s;
  });

  app.post('/api/v1/sessions/:id/end', schema('End session'), async (req, reply: any) => {
    const s = await store.endSession((req.params as any).id, actor(req).id);
    if (!s) return reply.code(404).send({ error: 'NOT_FOUND' });
    return s;
  });

  app.get('/api/v1/sessions/:id/export', schema('Export session transcript'), async (req, reply: any) => {
    const s = await store.getSession((req.params as any).id, actor(req).id);
    if (!s) return reply.code(404).send({ error: 'NOT_FOUND' });
    const format = ((req.query || {}) as { format?: string }).format ?? 'json';
    if (format !== 'json' && format !== 'txt') return reply.code(400).send({ error: 'INVALID_FORMAT' });
    if (format === 'txt') {
      reply.header('Content-Type', 'text/plain; charset=utf-8');
      return sessionTranscriptTxt(s);
    }
    return s;
  });

  app.post('/api/v1/sessions', schema('Create session'), async (req, reply: FastifyReply) => {
    // Etapa 5 — limite de sessões do plano, ANTES de criar: o plano free
    // permite 5 sessões/mês; acima disso, 402 PLAN_LIMIT_EXCEEDED. A
    // sessão criada é o próprio registro de uso (contada ao vivo).
    const limitCheck = await checkPlanLimit(actor(req).id, 'sessions', 1, store);
    if (!limitCheck.allowed) return reply.code(402).send(planLimitExceededBody(limitCheck));
    const x = { id: randomUUID(), userId: actor(req).id, startedAt: new Date().toISOString(), turns: [], ...((req.body || {}) as object) };
    return store.createSession(x);
  });

  app.post('/api/v1/sessions/:id/turns', schema('Add session turn'), async (req, reply: any) => {
    const sessions = await store.listSessions(actor(req).id);
    const x = sessions.find((s) => s.id === (req.params as any).id);
    if (!x) return reply.code(404).send({ error: 'NOT_FOUND' });
    // Fase 2 — diarização: speaker (índice do falante) e confidence (0..1)
    // opcionais; persistidos via addTurn (colunas turns.speaker/confidence).
    const turn = z.object({ original: z.string(), translation: z.string().optional(), answer: z.string().optional(), speaker: z.number().int().min(0).optional(), confidence: z.number().min(0).max(1).optional() }).parse(req.body);
    await store.addTurn(x.id, { id: randomUUID(), createdAt: new Date().toISOString(), ...turn });
    return { saved: true };
  });

  app.delete('/api/v1/sessions/:id', schema('Delete session'), async (req) => {
    await store.deleteSession((req.params as any).id, actor(req).id);
    audit(req, 'session.delete');
    return { deleted: true };
  });

  // Fase 4 — export completo (LGPD, art. 18, II — portabilidade): perfis,
  // documentos (com texto e chunks), sessões (com turnos), consentimentos,
  // assinatura e uso. As rotas de billing vivem em billing.ts.
  app.get('/api/v1/export', schema('Export own data'), async (req) => {
    const userId = actor(req).id;
    const u = actor(req);
    const documents = await store.listDocuments(userId);
    return {
      exportedAt: new Date().toISOString(),
      user: { id: u.id, email: u.email, name: u.name },
      profiles: await store.listProfiles(userId),
      documents: await Promise.all(documents.map(async (d) => ({
        ...d,
        chunks: (await store.listDocumentChunks(d.id)).map((c) => c.chunk),
      }))),
      sessions: await store.listSessions(userId),
      consents: await listConsents(userId),
      subscription: await getSubscriptionForExport(userId),
      usage: await getUsageSummary(userId),
    };
  });

  app.get('/api/v1/workspaces', schema('List workspaces'), async (req) => {
    return { items: await store.listWorkspaces(actor(req).id) };
  });

  app.post('/api/v1/workspaces/:id/invite', schema('Invite existing user'), async (req, reply: any) => {
    const id = (req.params as any).id;
    const membership = await store.findMembership(id, actor(req).id);
    if (!membership || !['owner', 'admin'].includes(membership.role)) return reply.code(403).send({ error: 'FORBIDDEN' });
    const b = z.object({ email: z.string().email(), role: z.enum(['admin', 'member']).default('member') }).parse(req.body);
    const u = await store.findUserByEmail(b.email.toLowerCase());
    if (!u) return reply.code(404).send({ error: 'USER_NOT_FOUND_REGISTER_FIRST' });
    if (!await store.findMembership(id, u.id)) await store.addMembership({ id: randomUUID(), userId: u.id, workspaceId: id, role: b.role });
    return { invited: true };
  });

  // Etapa 5 — medição real (antes: minutesBilled: 0 fixo): sessões e
  // documentos contados ao vivo no Store; minutos de áudio medidos dos
  // bytes recebidos nas sessões de streaming (recordAudioMinutes).
  app.get('/api/v1/usage', schema('Usage overview'), async (req) => {
    const usage = await getUsageSummary(actor(req).id, store);
    return {
      sessions: usage.used.sessions,
      minutesBilled: usage.used.audioMinutes,
      documents: usage.used.documents,
      plan: usage.plan,
      period: usage.period,
      mode: 'metering',
    };
  });

  // Fase 4 — as rotas de billing (plans/checkout/webhook/subscription)
  // vivem em billing.ts; o mock antigo foi removido daqui para não haver
  // duas implementações divergentes.

  app.get('/api/v1/integrations', schema('Integrations'), async (req) => ({ items: await store.listIntegrations(actor(req).id), available: ['slack', 'notion', 'hubspot', 'salesforce', 'google-docs', 'webhook'], mode: 'mock-connectors' }));

  app.post('/api/v1/integrations', schema('Configure integration placeholder'), async (req) => {
    const b = z.object({ provider: z.string(), enabled: z.boolean().default(false) }).parse(req.body);
    return store.createIntegration({ id: randomUUID(), userId: actor(req).id, ...b, status: 'mock-needs-oauth' });
  });

  app.get('/api/v1/audit', schema('Own audit events'), async (req) => ({ items: await store.listAudit(actor(req).id) }));

  app.post('/api/v1/training/evaluate', schema('Interview practice evaluation'), async (req) => {
    const b = z.object({ question: z.string(), answer: z.string() }).parse(req.body);
    return { mode: 'heuristic-mock', score: Math.min(10, Math.max(1, Math.round(b.answer.split(/\s+/).length / 12))), feedback: 'Avaliação heurística local. Configure um avaliador LLM para notas confiáveis.' };
  });

  app.get('/api/v1/capabilities', schema('Provider capability status'), async () => ({
    auth: 'local-jwt', documents: 'local-keyword', storage: getStoreKind(),
    llm: process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'mock',
    stt: process.env.DEEPGRAM_API_KEY ? 'deepgram-proxy-configured' : 'mock',
    // Fase 2 — diarização real só com Deepgram (diarize=true no proxy de
    // áudio); sem chave, 'mock'. RAG é keyword hoje; vira vetorial quando
    // houver embeddings (Fase 3).
    diarization: process.env.DEEPGRAM_API_KEY ? 'deepgram-when-configured' : 'mock',
    rag: 'keyword-now-vector-when-embeddings',
    desktop: 'scaffold', extension: 'scaffold',
    billing: process.env.STRIPE_SECRET_KEY ? 'stripe-checkout' : 'mock', integrations: 'mock',
  }));

  app.post('/api/v1/stt/deepgram-token', schema('Deepgram scoped token capability'), async (req, reply: any) => {
    if (!process.env.DEEPGRAM_API_KEY) return reply.code(503).send({ error: 'DEEPGRAM_NOT_CONFIGURED' });
    return { mode: 'server-proxy-required', message: 'Never expose a long-lived provider key in browser. Use server WebSocket audio proxy.' };
  });

  app.post('/api/v1/webhooks/register', schema('Register webhook'), async (req) => {
    const b = z.object({ url: z.string().url(), event: z.string() }).parse(req.body);
    return store.createWebhook({ id: randomUUID(), userId: actor(req).id, ...b, status: 'mock-not-delivering' });
  });

  // Fase 4 — exclusão total (LGPD, art. 18, VI): além de revogar os
  // refresh tokens e apagar a conta (perfis, documentos + chunks,
  // sessões + turnos, integrações, webhooks, auditoria, memberships),
  // apaga também assinatura/contadores (billing) e consentimentos.
  // No Postgres, as FKs ON DELETE CASCADE cobrem as tabelas novas;
  // no JSON, os sidecars billing.json/consent.json são limpos aqui.
  app.delete('/api/v1/me', schema('Delete account and associated records'), async (req) => {
    const id = actor(req).id;
    await deleteBillingData(id);
    await deleteConsentData(id);
    await store.revokeAllRefreshTokens(id);
    await store.deleteAccount(id);
    return { deleted: true };
  });
}
