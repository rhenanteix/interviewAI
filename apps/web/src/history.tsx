import React, { useCallback, useEffect, useState } from 'react';
import { Button, Card, CardDescription, CardHeader, CardTitle, Field, Input } from '@interviewia/ui';
import {
  deleteSession,
  endSession,
  exportSession,
  formatDate,
  getSession,
  listSessions,
  speakerLabel,
  turnCountOf,
  turnLatency,
  type SessionItem,
} from './platform';

export function HistoryView() {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<SessionItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async (query: string) => {
    setLoading(true);
    setError('');
    try {
      setSessions(await listSessions(query ? { q: query } : {}));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível carregar o histórico.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load('');
  }, [load]);

  async function openSession(id: string) {
    setDetailLoading(true);
    setNotice('');
    try {
      setSelected(await getSession(id));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível abrir a sessão.');
    } finally {
      setDetailLoading(false);
    }
  }

  async function removeSession(id: string) {
    if (!window.confirm('Excluir esta sessão e todos os seus turnos?')) return;
    setBusyId(id);
    setNotice('');
    try {
      await deleteSession(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (selected?.id === id) setSelected(null);
      setNotice('Sessão excluída.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível excluir a sessão.');
    } finally {
      setBusyId(null);
    }
  }

  async function doExport(session: SessionItem, format: 'json' | 'txt') {
    setBusyId(session.id);
    setNotice('');
    try {
      const { fromServer } = await exportSession(session, format);
      setNotice(
        fromServer
          ? `Exportação ${format.toUpperCase()} baixada.`
          : `Exportação ${format.toUpperCase()} gerada localmente (o endpoint de export do backend ainda não respondeu).`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível exportar a sessão.');
    } finally {
      setBusyId(null);
    }
  }

  async function doEnd(session: SessionItem) {
    setBusyId(session.id);
    try {
      const { ended, unsupported } = await endSession(session.id);
      if (unsupported) {
        setNotice('O backend ainda não expõe o encerramento de sessão; a sessão continua listada como aberta.');
      } else if (ended) {
        setNotice('Sessão encerrada.');
        setSelected((prev) => (prev ? { ...prev, endedAt: new Date().toISOString() } : prev));
        setSessions((prev) => prev.map((s) => (s.id === session.id ? { ...s, endedAt: new Date().toISOString() } : s)));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível encerrar a sessão.');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Histórico de sessões</CardTitle>
        <CardDescription>
          Sessões registradas no servidor, com todos os turnos. Use a busca para encontrar uma fala, tradução ou
          resposta.
        </CardDescription>
      </CardHeader>
      <form
        className="search-row"
        onSubmit={(e) => {
          e.preventDefault();
          void load(q.trim());
        }}
      >
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por texto da sessão…"
          aria-label="Buscar sessões"
        />
        <Button type="submit">Buscar</Button>
        {q && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setQ('');
              void load('');
            }}
          >
            Limpar
          </Button>
        )}
      </form>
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
      {loading ? (
        <p className="muted">Carregando sessões…</p>
      ) : sessions.length === 0 ? (
        <p className="muted">Nenhuma sessão encontrada. Inicie uma sessão ao vivo ou no streaming para registrar turnos aqui.</p>
      ) : (
        <div>
          {sessions.map((s) => (
            <article key={s.id} className="list-row">
              <div className="list-row__main">
                <strong>{formatDate(s.startedAt || s.createdAt)}</strong>
                <div className="muted">
                  {turnCountOf(s)} turno(s)
                  {s.mode ? ` · modo ${s.mode}` : ''}
                  {s.profileName ? ` · perfil ${s.profileName}` : s.profileId ? ` · perfil ${s.profileId.slice(0, 8)}…` : ''}
                  {s.endedAt ? ' · encerrada' : ' · aberta'}
                </div>
              </div>
              <div className="list-row__actions">
                <Button variant="secondary" size="sm" onClick={() => void openSession(s.id)}>
                  Abrir
                </Button>
                <Button variant="ghost" size="sm" disabled={busyId === s.id} onClick={() => void doExport(s, 'json')}>
                  JSON
                </Button>
                <Button variant="ghost" size="sm" disabled={busyId === s.id} onClick={() => void doExport(s, 'txt')}>
                  TXT
                </Button>
                <Button variant="danger" size="sm" disabled={busyId === s.id} onClick={() => void removeSession(s.id)}>
                  Excluir
                </Button>
              </div>
            </article>
          ))}
        </div>
      )}

      {detailLoading && <p className="muted">Carregando sessão…</p>}
      {selected && (
        <article className="detail">
          <h3>
            Sessão de {formatDate(selected.startedAt || selected.createdAt)}
            {selected.endedAt ? ` — encerrada em ${formatDate(selected.endedAt)}` : ' — aberta'}
          </h3>
          <div className="card-actions">
            <Button variant="secondary" size="sm" disabled={busyId === selected.id} onClick={() => void doExport(selected, 'json')}>
              Exportar JSON
            </Button>
            <Button variant="secondary" size="sm" disabled={busyId === selected.id} onClick={() => void doExport(selected, 'txt')}>
              Exportar TXT
            </Button>
            {!selected.endedAt && (
              <Button variant="secondary" size="sm" disabled={busyId === selected.id} onClick={() => void doEnd(selected)}>
                Encerrar sessão
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
              Fechar detalhe
            </Button>
          </div>
          {(selected.turns || []).length === 0 ? (
            <p className="muted">Esta sessão não tem turnos registrados.</p>
          ) : (
            selected.turns!.map((t, i) => {
              const lat = turnLatency(t);
              return (
                <article key={t.id || i} className="turn">
                  <small className="muted">
                    Turno {i + 1} · {speakerLabel(t.speaker)}
                    {lat !== null ? ` · ${lat} ms` : ''}
                    {typeof t.confidence === 'number' ? ` · confiança ${Math.round(t.confidence * 100)}%` : ''}
                  </small>
                  <p>
                    <b>Original:</b> {t.original}
                  </p>
                  {t.translation && (
                    <p>
                      <b>Tradução:</b> {t.translation}
                    </p>
                  )}
                  {t.answer && (
                    <p>
                      <b>Resposta sugerida:</b> {t.answer}
                    </p>
                  )}
                </article>
              );
            })
          )}
        </article>
      )}
    </Card>
  );
}
