// Piloto EN→PT-BR (Etapa 2) — verificação de consentimento na API.
//
// O booleano local (chrome.storage.local) NÃO basta sozinho: antes de
// qualquer tabCapture, a extensão confirma na API que existe um aceite
// ativo de audio_capture na política atual (ou mais recente). O aceite é
// registrado na API em POST /api/v1/consent/audio e listado em
// GET /api/v1/consent — ambos exigem o token de acesso da conta, que o
// usuário copia do console web para as opções da extensão. Sem token, ou
// sem aceite válido, a captura fica bloqueada com mensagem clara.

export const CURRENT_POLICY_VERSION = '1.0';

export type ConsentCheck =
  | { ok: true }
  | {
      ok: false;
      reason: 'no-token' | 'api-unreachable' | 'not-granted' | 'stale-version';
      message: string;
    };

// Compara versões "x.y" por segmento numérico: '1.0' < '1.1' < '2.0'.
// Espelha isPolicyVersionCurrent em apps/api/src/lgpd.ts (o servidor é
// a autoridade final; aqui só se evita pedir a captura com aceite velho).
function isPolicyVersionCurrent(version: string, current = CURRENT_POLICY_VERSION): boolean {
  const parse = (v: string): number[] => v.split('.').map((p) => Number.parseInt(p, 10) || 0);
  const a = parse(version);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d > 0;
  }
  return true;
}

export async function getApiConfig(): Promise<{ apiUrl: string; apiToken: string }> {
  const itens = await chrome.storage.local.get(['apiUrl', 'apiToken']);
  return {
    apiUrl: String(itens.apiUrl ?? 'http://localhost:3001'),
    apiToken: String(itens.apiToken ?? ''),
  };
}

/** Confirma na API que existe consentimento válido de captura de áudio. */
export async function checkAudioConsent(): Promise<ConsentCheck> {
  const { apiUrl, apiToken } = await getApiConfig();
  if (!apiToken) {
    return {
      ok: false,
      reason: 'no-token',
      message:
        'Configure o token de acesso nas opções da extensão (copie o token do console web após entrar) para confirmar o consentimento na API. Sem ele, a captura fica bloqueada.',
    };
  }
  let res: Response;
  try {
    res = await fetch(`${apiUrl}/api/v1/consent`, {
      headers: { Authorization: `Bearer ${apiToken}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return {
      ok: false,
      reason: 'api-unreachable',
      message:
        'Não foi possível falar com a API para confirmar o consentimento. Verifique se o backend está rodando e tente novamente.',
    };
  }
  if (res.status === 401) {
    return {
      ok: false,
      reason: 'no-token',
      message:
        'O token de acesso nas opções da extensão expirou ou é inválido. Entre novamente no console web e atualize o token nas opções.',
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      reason: 'api-unreachable',
      message: `Não foi possível confirmar o consentimento na API (HTTP ${res.status}). Tente novamente.`,
    };
  }
  const data = (await res.json()) as {
    items?: Array<{ scope?: string; granted?: boolean; revokedAt?: string | null; policyVersion?: string }>;
  };
  const items = Array.isArray(data.items) ? data.items : [];
  const active = items.filter((c) => c.scope === 'audio_capture' && c.granted && !c.revokedAt);
  if (!active.length) {
    return {
      ok: false,
      reason: 'not-granted',
      message:
        'Você ainda não aceitou a captura de áudio na API. Aceite no painel da extensão para registrar o consentimento e tente novamente.',
    };
  }
  if (!active.some((c) => isPolicyVersionCurrent(String(c.policyVersion ?? '')))) {
    return {
      ok: false,
      reason: 'stale-version',
      message: `Seu aceite de captura é de uma política antiga. Aceite novamente a política atual (v${CURRENT_POLICY_VERSION}) no painel da extensão.`,
    };
  }
  return { ok: true };
}

/** Registra o aceite da política atual de captura de áudio na API. */
export async function registerAudioConsent(): Promise<{ ok: boolean; message?: string }> {
  const { apiUrl, apiToken } = await getApiConfig();
  if (!apiToken) {
    return {
      ok: false,
      message: 'Configure o token de acesso nas opções da extensão para registrar o consentimento na API.',
    };
  }
  try {
    const res = await fetch(`${apiUrl}/api/v1/consent/audio`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 401) {
      return {
        ok: false,
        message: 'O token de acesso expirou ou é inválido. Entre novamente no console web e atualize o token nas opções.',
      };
    }
    if (!res.ok) {
      return { ok: false, message: `Não foi possível registrar o consentimento na API (HTTP ${res.status}).` };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      message: 'Não foi possível falar com a API. Verifique se o backend está rodando e tente novamente.',
    };
  }
}
