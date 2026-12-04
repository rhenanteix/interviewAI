import React, { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle } from '@interviewia/ui';
import { ShieldCheck, ShieldAlert } from 'lucide-react';
import { grantAudioConsent, CURRENT_POLICY_VERSION } from '../api';
import {
  activeAudioConsent,
  formatDate,
  getUsageSummary,
  listConsents,
  planName,
  revokeConsent,
  type ConsentRecord,
  type UsageSummary,
} from '../platform';

/**
 * Plano e privacidade: uso do plano no mês + consentimento LGPD de
 * captura de áudio (status do aceite, aceitar e revogar). A revogação
 * encerra as sessões ativas no servidor; a captura exige aceite válido.
 */
export function PlanPrivacyView() {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [consents, setConsents] = useState<ConsentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [u, c] = await Promise.all([getUsageSummary(), listConsents()]);
      setUsage(u);
      setConsents(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível carregar plano e consentimentos.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const active = activeAudioConsent(consents);
  const audioConsents = consents.filter((c) => c.scope === 'audio_capture');

  async function accept() {
    setBusy(true);
    setError('');
    setNotice('');
    const ok = await grantAudioConsent();
    setBusy(false);
    if (ok) {
      setNotice('Consentimento registrado. Você já pode iniciar a captura de áudio.');
      void load();
    } else {
      setError('Não foi possível registrar o consentimento. Verifique se a API está rodando e tente novamente.');
    }
  }

  async function revoke(id: string) {
    if (!window.confirm('Revogar o consentimento de captura de áudio? As sessões ativas serão encerradas e novas capturas ficarão bloqueadas até um novo aceite.')) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await revokeConsent(id);
      setNotice('Consentimento revogado. A captura de áudio está bloqueada até um novo aceite.');
      void load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível revogar o consentimento.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings">
      <header className="page-header">
        <div>
          <span className="ia-eyebrow">Plano e privacidade</span>
          <h1>Plano, uso e consentimento.</h1>
          <p>Seu plano vigente, o uso do mês e o controle LGPD da captura de áudio.</p>
        </div>
      </header>

      {error && (
        <p role="alert" className="alert alert--error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="alert alert--success">
          {notice}
        </p>
      )}

      <div className="settings__grid">
        <Card>
          <CardHeader>
            <CardTitle>Consentimento de captura de áudio</CardTitle>
            <CardDescription>
              Política versão {CURRENT_POLICY_VERSION}. O áudio é processado em tempo real e não é armazenado por
              padrão. Sem aceite válido, nenhuma captura é iniciada.
            </CardDescription>
          </CardHeader>
          {loading ? (
            <p className="muted">Carregando consentimentos…</p>
          ) : active ? (
            <div className="consent-status consent-status--ok">
              <ShieldCheck size={20} aria-hidden />
              <div>
                <strong>Consentimento ativo</strong>
                <p>
                  Aceito em {formatDate(active.grantedAt || active.createdAt || undefined)} · política v
                  {active.policyVersion}
                </p>
              </div>
              <Button variant="danger" size="sm" disabled={busy} onClick={() => void revoke(active.id)}>
                Revogar consentimento
              </Button>
            </div>
          ) : (
            <div className="consent-status consent-status--missing">
              <ShieldAlert size={20} aria-hidden />
              <div>
                <strong>Sem consentimento válido</strong>
                <p>Aceite a política atual para capturar microfone ou áudio de aba.</p>
              </div>
              <Button disabled={busy} onClick={() => void accept()}>
                Aceitar captura de áudio
              </Button>
            </div>
          )}
          {audioConsents.length > 0 && (
            <ul className="consent-history">
              {audioConsents.map((c) => (
                <li key={c.id}>
                  <span>
                    v{c.policyVersion} · aceito em {formatDate(c.grantedAt || c.createdAt || undefined)}
                  </span>
                  {c.revokedAt ? (
                    <Badge tone="neutral">Revogado em {formatDate(c.revokedAt)}</Badge>
                  ) : (
                    <Badge tone="success">Ativo</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="muted" style={{ marginTop: 16 }}>
            Seus dados: exportação e exclusão total da conta estão disponíveis na API (GET /api/v1/export e DELETE
            /api/v1/me). O áudio não é gravado por padrão.
          </p>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Plano e uso do mês</CardTitle>
            <CardDescription>Limites do plano vigente e o que já foi usado neste mês.</CardDescription>
          </CardHeader>
          {loading ? (
            <p className="muted">Carregando uso…</p>
          ) : usage ? (
            <dl className="usage-list">
              <div>
                <dt>Plano</dt>
                <dd>
                  <Badge tone="brand">{planName(usage.plan)}</Badge>
                </dd>
              </div>
              <div>
                <dt>Período</dt>
                <dd>{usage.period}</dd>
              </div>
              <div>
                <dt>Sessões</dt>
                <dd>
                  {usage.used.sessions} / {usage.limits.sessionsPerMonth} no mês
                </dd>
              </div>
              <div>
                <dt>Minutos de áudio</dt>
                <dd>
                  {usage.used.audioMinutes} / {usage.limits.audioMinutesPerMonth} no mês
                </dd>
              </div>
              <div>
                <dt>Documentos</dt>
                <dd>
                  {usage.used.documents} / {usage.limits.documents}
                </dd>
              </div>
              <div>
                <dt>Perfis (agentes)</dt>
                <dd>
                  {usage.used.agents} / {usage.limits.agents}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="muted">Não foi possível carregar o uso do plano.</p>
          )}
          <p className="muted">
            Para trocar de plano, a assinatura é gerenciada no console; a cobrança usa o Stripe quando configurado. Os
            preços não mudaram: Free R$ 0, Pro R$ 49/mês, Teams R$ 149/mês.
          </p>
        </Card>
      </div>
    </div>
  );
}
