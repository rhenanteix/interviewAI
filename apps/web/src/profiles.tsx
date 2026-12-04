import React, { useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, CardDescription, CardHeader, CardTitle, Field, Input, Select, Textarea } from '@interviewia/ui';
import {
  ACTIVE_PROFILE_KEY,
  CONTEXT_KEY,
  TARGET_LANG_KEY,
  createProfile,
  deleteDocument,
  deleteProfile,
  formatDate,
  getUsageSummary,
  isPlanLimitError,
  listDocuments,
  listProfiles,
  planName,
  updateProfile,
  uploadDocument,
  type DocumentItem,
  type Profile,
  type ProfileInput,
  type UsageSummary,
} from './platform';

const EMPTY_FORM: ProfileInput = { name: '', context: '', targetLang: 'pt-BR', tone: 'neutral' };
const TONES = ['neutral', 'formal', 'amigável', 'conciso', 'confiante'];

export function ProfilesView() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<ProfileInput>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(() => localStorage.getItem(ACTIVE_PROFILE_KEY));

  const [documents, setDocuments] = useState<DocumentItem[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    (async () => {
      try {
        setProfiles(await listProfiles());
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Não foi possível listar os perfis.');
      } finally {
        setLoading(false);
      }
      try {
        setDocuments(await listDocuments());
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Não foi possível listar os documentos.');
      } finally {
        setDocsLoading(false);
      }
      try {
        setUsage(await getUsageSummary());
      } catch {
        /* o limite de documentos fica indisponível; o upload continua valendo */
      }
    })();
  }, []);

  function startCreate() {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setError('');
  }

  function startEdit(p: Profile) {
    setEditingId(p.id);
    setForm({
      name: p.name,
      context: p.context || '',
      targetLang: p.targetLang || 'pt-BR',
      tone: p.tone || 'neutral',
    });
    setError('');
  }

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('Dê um nome ao perfil.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (editingId) {
        const { profile, recreated } = await updateProfile(editingId, form);
        setProfiles((prev) => prev.map((p) => (p.id === editingId ? profile : p)));
        if (activeId === editingId && recreated) {
          // O backend ainda não tem PATCH: o perfil foi recriado com outro id.
          localStorage.setItem(ACTIVE_PROFILE_KEY, profile.id);
          setActiveId(profile.id);
        }
        if (activeId === profile.id || activeId === editingId) applyProfile(profile);
        setNotice(
          recreated
            ? 'Perfil atualizado (o backend ainda não tem PATCH; o perfil foi recriado com um novo id).'
            : 'Perfil atualizado.',
        );
      } else {
        const profile = await createProfile(form);
        setProfiles((prev) => [profile, ...prev]);
        setNotice('Perfil criado. Clique em “Usar este perfil” para aplicá-lo às sessões.');
      }
      setEditingId(null);
      setForm(EMPTY_FORM);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar o perfil.');
    } finally {
      setSaving(false);
    }
  }

  function applyProfile(p: Profile) {
    localStorage.setItem(ACTIVE_PROFILE_KEY, p.id);
    setActiveId(p.id);
    if (p.context) localStorage.setItem(CONTEXT_KEY, p.context);
    if (p.targetLang) localStorage.setItem(TARGET_LANG_KEY, p.targetLang);
    setNotice(`Perfil “${p.name}” ativo: o contexto dele será usado nas próximas sessões de streaming e ao vivo.`);
  }

  function clearActiveProfile() {
    localStorage.removeItem(ACTIVE_PROFILE_KEY);
    setActiveId(null);
    setNotice('Nenhum perfil ativo. As sessões voltam a usar o contexto avulso abaixo.');
  }

  async function removeProfile(id: string) {
    if (!window.confirm('Excluir este perfil?')) return;
    setError('');
    try {
      await deleteProfile(id);
      setProfiles((prev) => prev.filter((p) => p.id !== id));
      if (activeId === id) clearActiveProfile();
      setNotice('Perfil excluído.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível excluir o perfil.');
    }
  }

  async function onUpload(file: File | undefined) {
    if (!file) return;
    if (!/\.(txt|pdf|docx)$/i.test(file.name)) {
      setError('Formato não suportado. Envie um arquivo TXT, PDF ou DOCX.');
      return;
    }
    setUploading(true);
    setError('');
    setNotice('');
    try {
      const doc = await uploadDocument(file);
      setDocuments((prev) => [doc, ...prev]);
      setNotice(`Documento “${doc.name}” enviado (${doc.chunks ?? 0} chunk(s) indexados).`);
      if (fileRef.current) fileRef.current.value = '';
      try {
        setUsage(await getUsageSummary());
      } catch {
        /* uso atualizado na próxima visita */
      }
    } catch (err) {
      // 402 PLAN_LIMIT_EXCEEDED: o backend já devolve a mensagem em pt-BR
      // com uso/limite — mostrá-la como está, com o próximo passo claro.
      if (isPlanLimitError(err)) {
        setError(`${err.message} Exclua um documento ou faça upgrade do plano para enviar outro.`);
      } else {
        setError(err instanceof Error ? err.message : 'Não foi possível enviar o documento.');
      }
    } finally {
      setUploading(false);
    }
  }

  async function removeDocument(id: string, name: string) {
    if (!window.confirm(`Excluir o documento “${name}”?`)) return;
    setBusyDocId(id);
    try {
      await deleteDocument(id);
      setDocuments((prev) => prev.filter((d) => d.id !== id));
      setNotice('Documento excluído.');
      try {
        setUsage(await getUsageSummary());
      } catch {
        /* uso atualizado na próxima visita */
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível excluir o documento.');
    } finally {
      setBusyDocId(null);
    }
  }

  return (
    <div className="stack">
      <Card>
        <CardHeader>
          <CardTitle>Perfis</CardTitle>
          <CardDescription>
            Um perfil guarda seu contexto (currículo, vaga, fatos) e o idioma-alvo. O perfil ativo é usado como
            contexto nas sessões de streaming e ao vivo. Sem perfil ativo, vale o contexto avulso abaixo.
          </CardDescription>
        </CardHeader>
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
          <p className="muted">Carregando perfis…</p>
        ) : profiles.length === 0 ? (
          <p className="muted">Nenhum perfil criado ainda.</p>
        ) : (
          profiles.map((p) => (
            <article key={p.id} className="list-row">
              <div className="list-row__main">
                <strong>{p.name}</strong>{' '}
                {activeId === p.id && <Badge tone="brand">Ativo</Badge>}
                <div className="muted">
                  Idioma-alvo: {p.targetLang || 'pt-BR'} · Tom: {p.tone || 'neutral'}
                  {p.context ? ` · ${p.context.length} caracteres de contexto` : ' · sem contexto'}
                </div>
              </div>
              <div className="list-row__actions">
                <Button variant="secondary" size="sm" onClick={() => startEdit(p)}>
                  Editar
                </Button>
                <Button variant="secondary" size="sm" disabled={activeId === p.id} onClick={() => applyProfile(p)}>
                  {activeId === p.id ? 'Em uso' : 'Usar este perfil'}
                </Button>
                <Button variant="danger" size="sm" onClick={() => void removeProfile(p.id)}>
                  Excluir
                </Button>
              </div>
            </article>
          ))
        )}
        {activeId && (
          <div className="card-actions">
            <Button variant="ghost" size="sm" onClick={clearActiveProfile}>
              Limpar perfil ativo
            </Button>
          </div>
        )}

        <form onSubmit={saveProfile} className="detail">
          <h3>{editingId ? 'Editar perfil' : 'Novo perfil'}</h3>
          <div className="stack" style={{ marginTop: 12 }}>
            <Field label="Nome">
              <Input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Ex.: Entrevista — Engenheiro de software"
              />
            </Field>
            <Field label="Contexto / CV">
              <Textarea
                style={{ minHeight: 140 }}
                value={form.context}
                onChange={(e) => setForm({ ...form, context: e.target.value })}
                placeholder="Cole aqui seu currículo, portfólio e a descrição da vaga"
              />
            </Field>
            <div className="form-grid">
              <Field label="Idioma-alvo">
                <Select
                  value={form.targetLang}
                  onChange={(e) => setForm({ ...form, targetLang: e.target.value })}
                >
                  <option value="pt-BR">Português (Brasil)</option>
                  <option value="en">English</option>
                  <option value="es">Español</option>
                </Select>
              </Field>
              <Field label="Tom">
                <Select value={form.tone} onChange={(e) => setForm({ ...form, tone: e.target.value })}>
                  {TONES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <div className="card-actions">
              <Button type="submit" disabled={saving}>
                {saving ? 'Salvando…' : editingId ? 'Salvar alterações' : 'Criar perfil'}
              </Button>
              {editingId ? (
                <Button type="button" variant="secondary" onClick={startCreate}>
                  Cancelar edição
                </Button>
              ) : (
                <Button type="button" variant="secondary" onClick={startCreate}>
                  Limpar formulário
                </Button>
              )}
            </div>
          </div>
        </form>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Documentos / CV</CardTitle>
          <CardDescription>
            Envie TXT, PDF ou DOCX. O conteúdo é dividido em chunks e usado como contexto nas respostas.
            {usage
              ? ` Limite do plano ${planName(usage.plan)}: ${usage.used.documents} de ${usage.limits.documents} documentos usados.`
              : ''}
          </CardDescription>
        </CardHeader>
        <div className="search-row">
          <Input
            ref={fileRef}
            type="file"
            accept=".txt,.pdf,.docx"
            aria-label="Escolher documento"
            onChange={(e) => void onUpload(e.target.files?.[0])}
          />
          <Button disabled={uploading}>{uploading ? 'Enviando…' : 'Enviar documento'}</Button>
        </div>
        {usage && usage.used.documents >= usage.limits.documents && (
          <p role="alert" className="alert alert--warning">
            Você atingiu o limite de documentos do plano {planName(usage.plan)} ({usage.used.documents}/
            {usage.limits.documents}). Exclua um documento ou faça upgrade para enviar outro.
          </p>
        )}
        {docsLoading ? (
          <p className="muted">Carregando documentos…</p>
        ) : documents.length === 0 ? (
          <p className="muted">Nenhum documento enviado.</p>
        ) : (
          documents.map((d) => (
            <article key={d.id} className="list-row">
              <div className="list-row__main">
                <strong>{d.name}</strong>
                <div className="muted">
                  {typeof d.chunks === 'number' ? `${d.chunks} chunk(s)` : 'chunks não informados'}
                  {typeof d.size === 'number' ? ` · ${(d.size / 1024).toFixed(1)} KB` : ''}
                  {d.createdAt ? ` · ${formatDate(d.createdAt)}` : ''}
                </div>
              </div>
              <div className="list-row__actions">
                <Button variant="danger" size="sm" disabled={busyDocId === d.id} onClick={() => void removeDocument(d.id, d.name)}>
                  Excluir
                </Button>
              </div>
            </article>
          ))
        )}
      </Card>
    </div>
  );
}
