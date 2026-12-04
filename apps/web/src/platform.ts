import { authenticatedFetch, isPolicyVersionCurrent } from './api';

// Cliente tipado da API de plataforma (sessões, perfis e documentos).
// Os endpoints seguem o contrato da Fase 3:
//   GET    /api/v1/sessions?q=&profileId=&from=&to=
//   GET    /api/v1/sessions/:id
//   POST   /api/v1/sessions/:id/end
//   GET    /api/v1/sessions/:id/export?format=json|txt
//   DELETE /api/v1/sessions/:id
//   GET/POST/PATCH/DELETE /api/v1/profiles
//   GET/POST/DELETE /api/v1/documents
//   GET    /api/v1/capabilities
// Quando um endpoint ainda não existe no backend, as funções abaixo fazem
// fallback para o que existe (lista, export local) em vez de quebrar a UI;
// o fallback é sinalizado no retorno para a tela poder avisar o usuário.

export type Turn = {
  id?: string;
  original: string;
  translation?: string;
  answer?: string;
  speaker?: number;
  confidence?: number;
  latencyMs?: number;
  latency_ms?: number;
  at?: string;
  createdAt?: string;
};

export type SessionItem = {
  id: string;
  startedAt?: string;
  createdAt?: string;
  endedAt?: string;
  profileId?: string;
  profileName?: string;
  mode?: string;
  title?: string;
  turns?: Turn[];
  turnCount?: number;
  [key: string]: unknown;
};

export type Profile = {
  id: string;
  name: string;
  context?: string;
  targetLang?: string;
  tone?: string;
  createdAt?: string;
};

export type ProfileInput = {
  name: string;
  context?: string;
  targetLang?: string;
  tone?: string;
};

export type DocumentItem = {
  id: string;
  name: string;
  size?: number;
  chunks?: number;
  createdAt?: string;
};

export type Capabilities = { llm?: string; stt?: string; [key: string]: unknown };

export type PlanId = 'free' | 'pro' | 'teams';

export type UsageKind = 'sessions' | 'audioMinutes' | 'documents' | 'agents';

export interface PlanLimits {
  sessionsPerMonth: number;
  audioMinutesPerMonth: number;
  documents: number;
  agents: number;
}

/** Resumo de uso do mês — GET /api/v1/billing/usage (ver billing.ts). */
export interface UsageSummary {
  period: string;
  plan: PlanId;
  limits: PlanLimits;
  used: Record<UsageKind, number>;
  remaining: Record<UsageKind, number>;
}

export interface PlanInfo {
  id: PlanId;
  name: string;
  priceMonthly: number;
  currency: string;
  limits: PlanLimits;
}

/** Registro de consentimento LGPD — GET /api/v1/consent (ver lgpd.ts). */
export interface ConsentRecord {
  id: string;
  scope: string;
  granted: boolean;
  policyVersion: string;
  grantedAt?: string | null;
  revokedAt?: string | null;
  createdAt?: string | null;
}

export const USAGE_LABELS: Record<UsageKind, string> = {
  sessions: 'Sessões',
  audioMinutes: 'Minutos de áudio',
  documents: 'Documentos',
  agents: 'Perfis (agentes)',
};

/** Rótulo do plano em pt-BR. */
export function planName(plan: PlanId): string {
  return plan === 'free' ? 'Free' : plan === 'pro' ? 'Pro' : 'Teams';
}

export const ACTIVE_PROFILE_KEY = 'copilot-active-profile';
export const CONTEXT_KEY = 'copilot-context';
export const TARGET_LANG_KEY = 'copilot-target-lang';

function isMissingEndpoint(res: Response) {
  return res.status === 404 || res.status === 405;
}

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text || '{}') as T;
  } catch {
    return {} as T;
  }
}

async function okOrThrow(res: Response, fallback: string): Promise<void> {
  if (!res.ok) {
    let detail = '';
    let code = '';
    try {
      const body = await res.clone().json();
      code = String((body as { error?: unknown; code?: unknown }).error || (body as { code?: unknown }).code || '');
      // O backend já devolve a mensagem em pt-BR (ex.: o corpo 402
      // PLAN_LIMIT_EXCEEDED traz `message` com uso/limite); prefira-a.
      detail = String((body as { message?: unknown }).message || '');
    } catch {
      /* corpo não-JSON */
    }
    throw new ApiError(detail || code || `${fallback} (HTTP ${res.status})`, res.status, code || undefined);
  }
}

/** Erro de API com status HTTP e código do backend (ex.: PLAN_LIMIT_EXCEEDED). */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/** Verdadeiro quando o erro é o 402 de limite de plano do backend. */
export function isPlanLimitError(e: unknown): e is ApiError {
  return e instanceof ApiError && (e.status === 402 || e.code === 'PLAN_LIMIT_EXCEEDED');
}

export function turnCountOf(s: SessionItem): number {
  if (typeof s.turnCount === 'number') return s.turnCount;
  return Array.isArray(s.turns) ? s.turns.length : 0;
}

export function turnLatency(t: Turn): number | null {
  if (typeof t.latencyMs === 'number') return t.latencyMs;
  if (typeof t.latency_ms === 'number') return t.latency_ms;
  return null;
}

export function speakerLabel(speaker?: number): string {
  return typeof speaker === 'number' ? `Pessoa ${speaker + 1}` : 'Falante não identificado';
}

export function formatDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// ------------------------------ Sessões ------------------------------

export type SessionQuery = { q?: string; profileId?: string; from?: string; to?: string };

export async function listSessions(query: SessionQuery = {}): Promise<SessionItem[]> {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.profileId) params.set('profileId', query.profileId);
  if (query.from) params.set('from', query.from);
  if (query.to) params.set('to', query.to);
  const qs = params.toString();
  const res = await authenticatedFetch(`/api/v1/sessions${qs ? `?${qs}` : ''}`);
  await okOrThrow(res, 'Não foi possível listar as sessões');
  const data = await readJson<{ items?: SessionItem[] }>(res);
  let items = Array.isArray(data.items) ? data.items : [];
  // Rede de segurança: se o backend ainda ignorar o filtro de texto,
  // filtra no cliente pelos turnos da sessão.
  if (query.q) {
    const needle = query.q.toLowerCase();
    items = items.filter((s) =>
      (s.title || '').toLowerCase().includes(needle) ||
      (s.turns || []).some((t) =>
        [t.original, t.translation, t.answer].some((x) => (x || '').toLowerCase().includes(needle)),
      ),
    );
  }
  return items;
}

export async function getSession(id: string): Promise<SessionItem> {
  const res = await authenticatedFetch(`/api/v1/sessions/${encodeURIComponent(id)}`);
  if (res.ok) return readJson<SessionItem>(res);
  if (isMissingEndpoint(res)) {
    // Backend ainda sem GET /sessions/:id: usa a lista, que já traz os turnos.
    const items = await listSessions();
    const found = items.find((s) => s.id === id);
    if (!found) throw new Error('Sessão não encontrada.');
    return found;
  }
  await okOrThrow(res, 'Não foi possível abrir a sessão');
  throw new Error('Não foi possível abrir a sessão');
}

export async function deleteSession(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/v1/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await okOrThrow(res, 'Não foi possível excluir a sessão');
}

export async function endSession(id: string): Promise<{ ended: boolean; unsupported?: boolean }> {
  const res = await authenticatedFetch(`/api/v1/sessions/${encodeURIComponent(id)}/end`, { method: 'POST' });
  if (isMissingEndpoint(res)) return { ended: false, unsupported: true };
  if (!res.ok) return { ended: false };
  return { ended: true };
}

export function sessionToTxt(session: SessionItem): string {
  const lines: string[] = [
    `InterviewIA — Sessão ${session.id}`,
    `Início: ${formatDate(session.startedAt || session.createdAt)}`,
    session.endedAt ? `Fim: ${formatDate(session.endedAt)}` : '',
    session.mode ? `Modo: ${session.mode}` : '',
    '',
  ].filter(Boolean);
  for (const [i, t] of (session.turns || []).entries()) {
    const lat = turnLatency(t);
    lines.push(
      `Turno ${i + 1} — ${speakerLabel(t.speaker)}${lat !== null ? ` — ${lat} ms` : ''}`,
      `Original: ${t.original}`,
      t.translation ? `Tradução: ${t.translation}` : '',
      t.answer ? `Resposta sugerida: ${t.answer}` : '',
      '',
    );
  }
  return lines.filter((l) => l !== '').join('\n');
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function exportSession(
  session: SessionItem,
  format: 'json' | 'txt',
): Promise<{ fromServer: boolean }> {
  const res = await authenticatedFetch(
    `/api/v1/sessions/${encodeURIComponent(session.id)}/export?format=${format}`,
  );
  if (res.ok) {
    const blob = await res.blob();
    downloadBlob(blob, `sessao-${session.id}.${format}`);
    return { fromServer: true };
  }
  // Fallback: gera o arquivo localmente a partir da sessão já carregada.
  const content =
    format === 'json' ? JSON.stringify(session, null, 2) : sessionToTxt(session);
  downloadBlob(
    new Blob([content], { type: format === 'json' ? 'application/json' : 'text/plain;charset=utf-8' }),
    `sessao-${session.id}.${format}`,
  );
  return { fromServer: false };
}

// ------------------------------ Perfis ------------------------------

export async function listProfiles(): Promise<Profile[]> {
  const res = await authenticatedFetch('/api/v1/profiles');
  await okOrThrow(res, 'Não foi possível listar os perfis');
  const data = await readJson<{ items?: Profile[] }>(res);
  return Array.isArray(data.items) ? data.items : [];
}

export async function createProfile(input: ProfileInput): Promise<Profile> {
  const res = await authenticatedFetch('/api/v1/profiles', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  await okOrThrow(res, 'Não foi possível criar o perfil');
  return readJson<Profile>(res);
}

export async function updateProfile(
  id: string,
  input: ProfileInput,
): Promise<{ profile: Profile; recreated: boolean }> {
  const res = await authenticatedFetch(`/api/v1/profiles/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (isMissingEndpoint(res)) {
    // Backend ainda sem PATCH: recria o perfil (exclui e cria de novo).
    await deleteProfile(id);
    const profile = await createProfile(input);
    return { profile, recreated: true };
  }
  await okOrThrow(res, 'Não foi possível atualizar o perfil');
  return { profile: await readJson<Profile>(res), recreated: false };
}

export async function deleteProfile(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/v1/profiles/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await okOrThrow(res, 'Não foi possível excluir o perfil');
}

// ------------------------------ Documentos ------------------------------

export async function listDocuments(): Promise<DocumentItem[]> {
  const res = await authenticatedFetch('/api/v1/documents');
  await okOrThrow(res, 'Não foi possível listar os documentos');
  const data = await readJson<{ items?: DocumentItem[] }>(res);
  return Array.isArray(data.items) ? data.items : [];
}

export async function uploadDocument(file: File): Promise<DocumentItem> {
  const form = new FormData();
  form.append('file', file, file.name);
  const res = await authenticatedFetch('/api/v1/documents', { method: 'POST', body: form });
  await okOrThrow(res, 'Não foi possível enviar o documento');
  return readJson<DocumentItem>(res);
}

export async function deleteDocument(id: string): Promise<void> {
  const res = await authenticatedFetch(`/api/v1/documents/${encodeURIComponent(id)}`, { method: 'DELETE' });
  await okOrThrow(res, 'Não foi possível excluir o documento');
}

// ------------------------------ Capacidades / demo ------------------------------

export async function getCapabilities(): Promise<Capabilities | null> {
  try {
    const res = await authenticatedFetch('/api/v1/capabilities');
    if (!res.ok) return null;
    return await readJson<Capabilities>(res);
  } catch {
    return null;
  }
}

export function isDemoCapabilities(caps: Capabilities | null): boolean {
  if (!caps) return true;
  return caps.llm === 'mock' || caps.stt === 'mock';
}

// ------------------------------ Plano e uso ------------------------------

export async function getUsageSummary(): Promise<UsageSummary> {
  const res = await authenticatedFetch('/api/v1/billing/usage');
  await okOrThrow(res, 'Não foi possível carregar o uso do plano');
  return readJson<UsageSummary>(res);
}

export async function listPlans(): Promise<PlanInfo[]> {
  const res = await authenticatedFetch('/api/v1/billing/plans');
  await okOrThrow(res, 'Não foi possível listar os planos');
  const data = await readJson<{ items?: PlanInfo[] }>(res);
  return Array.isArray(data.items) ? data.items : [];
}

// ------------------------------ Consentimento LGPD ------------------------------

export async function listConsents(): Promise<ConsentRecord[]> {
  const res = await authenticatedFetch('/api/v1/consent');
  await okOrThrow(res, 'Não foi possível listar os consentimentos');
  const data = await readJson<{ items?: ConsentRecord[] }>(res);
  return Array.isArray(data.items) ? data.items : [];
}

export async function revokeConsent(id: string): Promise<ConsentRecord> {
  const res = await authenticatedFetch(`/api/v1/consent/${encodeURIComponent(id)}/revoke`, {
    method: 'POST',
  });
  await okOrThrow(res, 'Não foi possível revogar o consentimento');
  return readJson<ConsentRecord>(res);
}

/** Consentimento de captura de áudio ativo na política atual, se houver. */
export function activeAudioConsent(consents: ConsentRecord[]): ConsentRecord | undefined {
  return consents.find(
    (c) =>
      c.scope === 'audio_capture' &&
      c.granted &&
      !c.revokedAt &&
      isPolicyVersionCurrent(String(c.policyVersion ?? '')),
  );
}
