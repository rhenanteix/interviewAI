import React, { useEffect, useRef, useState } from 'react';
import {
  ACTIVE_PROFILE_KEY,
  CONTEXT_KEY,
  TARGET_LANG_KEY,
  createProfile,
  deleteDocument,
  deleteProfile,
  formatDate,
  listDocuments,
  listProfiles,
  updateProfile,
  uploadDocument,
  type DocumentItem,
  type Profile,
  type ProfileInput,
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar o documento.');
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
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível excluir o documento.');
    } finally {
      setBusyDocId(null);
    }
  }

  return (
    <>
      <section className="panel">
        <h2>Perfis</h2>
        <p>
          Um perfil guarda seu contexto (currículo, vaga, fatos) e o idioma-alvo. O perfil ativo é usado como
          contexto nas sessões de streaming e ao vivo. Sem perfil ativo, vale o contexto avulso abaixo.
        </p>
        {error && (
          <p role="alert" style={{ color: '#ffb6bd' }}>
            {error}
          </p>
        )}
        {notice && <p style={{ color: '#7ee2b8' }}>{notice}</p>}
        {loading ? (
          <p>Carregando perfis…</p>
        ) : profiles.length === 0 ? (
          <p className="muted">Nenhum perfil criado ainda.</p>
        ) : (
          profiles.map((p) => (
            <article key={p.id} style={{ borderBottom: '1px solid #29394d', padding: '14px 0' }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <strong>{p.name}</strong>{' '}
                  {activeId === p.id && <span className="demo">ATIVO</span>}
                  <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                    Idioma-alvo: {p.targetLang || 'pt-BR'} · Tom: {p.tone || 'neutral'}
                    {p.context ? ` · ${p.context.length} caracteres de contexto` : ' · sem contexto'}
                  </div>
                </div>
                <button className="secondary" onClick={() => startEdit(p)}>
                  Editar
                </button>
                <button className="secondary" disabled={activeId === p.id} onClick={() => applyProfile(p)}>
                  {activeId === p.id ? 'Em uso' : 'Usar este perfil'}
                </button>
                <button className="secondary" onClick={() => void removeProfile(p.id)}>
                  Excluir
                </button>
              </div>
            </article>
          ))
        )}
        {activeId && (
          <p style={{ marginTop: 12 }}>
            <button className="secondary" onClick={clearActiveProfile}>
              Limpar perfil ativo
            </button>
          </p>
        )}

        <form onSubmit={saveProfile} style={{ marginTop: 24, borderTop: '1px solid #29394d', paddingTop: 20 }}>
          <h3>{editingId ? 'Editar perfil' : 'Novo perfil'}</h3>
          <label style={{ display: 'block', margin: '12px 0' }}>
            Nome
            <input
              style={{ display: 'block', width: '100%', marginTop: 6 }}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder="Ex.: Entrevista — Engenheiro de software"
            />
          </label>
          <label style={{ display: 'block', margin: '12px 0' }}>
            Contexto / CV
            <textarea
              style={{ display: 'block', width: '100%', minHeight: 140, marginTop: 6 }}
              value={form.context}
              onChange={(e) => setForm({ ...form, context: e.target.value })}
              placeholder="Cole aqui seu currículo, portfólio e a descrição da vaga"
            />
          </label>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <label style={{ display: 'block', margin: '12px 0' }}>
              Idioma-alvo
              <select
                style={{ display: 'block', marginTop: 6 }}
                value={form.targetLang}
                onChange={(e) => setForm({ ...form, targetLang: e.target.value })}
              >
                <option value="pt-BR">Português (Brasil)</option>
                <option value="en">English</option>
                <option value="es">Español</option>
              </select>
            </label>
            <label style={{ display: 'block', margin: '12px 0' }}>
              Tom
              <select
                style={{ display: 'block', marginTop: 6 }}
                value={form.tone}
                onChange={(e) => setForm({ ...form, tone: e.target.value })}
              >
                {TONES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div style={{ display: 'flex', gap: 10, marginTop: 8 }}>
            <button type="submit" disabled={saving}>
              {saving ? 'Salvando…' : editingId ? 'Salvar alterações' : 'Criar perfil'}
            </button>
            {editingId && (
              <button type="button" className="secondary" onClick={startCreate}>
                Cancelar edição
              </button>
            )}
            {!editingId && (
              <button type="button" className="secondary" onClick={startCreate}>
                Limpar formulário
              </button>
            )}
          </div>
        </form>
      </section>

      <section className="panel" style={{ marginTop: 20 }}>
        <h2>Documentos / CV</h2>
        <p>Envie TXT, PDF ou DOCX. O conteúdo é dividido em chunks e usado como contexto nas respostas.</p>
        <div className="inputrow" style={{ margin: '18px 0' }}>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.pdf,.docx"
            aria-label="Escolher documento"
            onChange={(e) => void onUpload(e.target.files?.[0])}
          />
          <button disabled={uploading}>{uploading ? 'Enviando…' : 'Enviar documento'}</button>
        </div>
        {docsLoading ? (
          <p>Carregando documentos…</p>
        ) : documents.length === 0 ? (
          <p className="muted">Nenhum documento enviado.</p>
        ) : (
          documents.map((d) => (
            <article key={d.id} style={{ borderBottom: '1px solid #29394d', padding: '12px 0' }}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 200 }}>
                  <strong>{d.name}</strong>
                  <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                    {typeof d.chunks === 'number' ? `${d.chunks} chunk(s)` : 'chunks não informados'}
                    {typeof d.size === 'number' ? ` · ${(d.size / 1024).toFixed(1)} KB` : ''}
                    {d.createdAt ? ` · ${formatDate(d.createdAt)}` : ''}
                  </div>
                </div>
                <button className="secondary" disabled={busyDocId === d.id} onClick={() => void removeDocument(d.id, d.name)}>
                  Excluir
                </button>
              </div>
            </article>
          ))
        )}
      </section>
    </>
  );
}
