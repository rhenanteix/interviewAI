import React, { useEffect, useState } from 'react';
import { Button, Card, Field, Input } from '@interviewia/ui';
import { API } from './api';

type User = { id: string; name: string; email: string };

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const token = localStorage.getItem('interviewia-token');
      if (token) {
        try {
          let r = await fetch(`${API}/api/v1/me`, { headers: { Authorization: `Bearer ${token}` } });
          if (r.status === 401) {
            const refresh = localStorage.getItem('interviewia-refresh');
            if (refresh) {
              const rr = await fetch(`${API}/api/v1/auth/refresh`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ refreshToken: refresh }),
              });
              if (rr.ok) {
                const data = await rr.json();
                localStorage.setItem('interviewia-token', data.accessToken);
                r = await fetch(`${API}/api/v1/me`, { headers: { Authorization: `Bearer ${data.accessToken}` } });
              }
            }
          }
          if (r.ok) {
            const u = await r.json();
            if (!cancelled) setUser(u);
          } else {
            localStorage.removeItem('interviewia-token');
            localStorage.removeItem('interviewia-refresh');
          }
        } catch {
          if (!cancelled) setError('API indisponível. Inicie o backend para entrar.');
        }
      }
      if (!cancelled) setChecking(false);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await fetch(`${API}/api/v1/auth/${mode}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      });
      const d = await r.json();
      if (!r.ok) throw Error(d.error || 'Falha de autenticação');
      localStorage.setItem('interviewia-token', d.accessToken);
      localStorage.setItem('interviewia-refresh', d.refreshToken);
      const me = await fetch(`${API}/api/v1/me`, { headers: { Authorization: `Bearer ${d.accessToken}` } });
      if (!me.ok) throw Error('Não foi possível validar a sessão');
      setUser(await me.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (checking)
    return (
      <div className="auth-screen" data-theme="dark">
        <div className="auth-form-wrap">
          <Card className="auth-card">
            <p>Verificando sua sessão…</p>
          </Card>
        </div>
      </div>
    );
  if (user) return <>{children}</>;
  return (
    <div className="auth-screen" data-theme="dark">
      <div className="auth-split">
        <div className="auth-pitch">
          <a href="/" className="auth-logo">
            InterviewIA
          </a>
          <div className="auth-pill">YOUR INTELLIGENT COMMUNICATION SPACE</div>
          <h1>
            Conversas globais.
            <br />
            <em>Confiança em cada palavra.</em>
          </h1>
          <p>Traduza, entenda e prepare respostas durante reuniões e entrevistas com inteligência contextual.</p>
          <div className="auth-wave" aria-hidden>
            ▂ ▄ ▆ █ ▅ ▃ ▇ ▄ ▂ ▅ █ ▆ ▃ ▄ ▇
          </div>
          <small>Áudio ao vivo · Tradução · Respostas contextualizadas</small>
        </div>
        <div className="auth-form-wrap">
          <Card className="auth-card">
            <span className="ia-eyebrow">Bem-vindo ao InterviewIA</span>
            <h2>{mode === 'register' ? 'Crie seu workspace' : 'Entre na sua conta'}</h2>
            <p>
              {mode === 'register'
                ? 'Comece a configurar seu copiloto de comunicação.'
                : 'Continue de onde sua última sessão parou.'}
            </p>
            <form onSubmit={submit}>
              {mode === 'register' && (
                <Field label="Seu nome">
                  <Input
                    required
                    minLength={1}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Como podemos chamar você?"
                  />
                </Field>
              )}
              <Field label="E-mail">
                <Input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="voce@empresa.com"
                />
              </Field>
              <Field label="Senha" hint={mode === 'register' ? 'Mínimo de 10 caracteres.' : undefined}>
                <Input
                  type="password"
                  minLength={mode === 'register' ? 10 : 1}
                  required
                  autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Mínimo de 10 caracteres"
                />
              </Field>
              {error && (
                <div className="auth-error" role="alert">
                  {error}
                </div>
              )}
              <Button disabled={busy} type="submit" block>
                {busy ? 'Aguarde…' : mode === 'register' ? 'Criar conta e entrar →' : 'Entrar na plataforma →'}
              </Button>
            </form>
            <div className="auth-switch">
              {mode === 'register' ? 'Já possui uma conta?' : 'Ainda não tem uma conta?'}{' '}
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={() => {
                  setMode(mode === 'register' ? 'login' : 'register');
                  setError('');
                }}
              >
                {mode === 'register' ? 'Fazer login' : 'Criar conta'}
              </Button>
            </div>
            <a className="auth-home" href="/">
              ← Voltar ao site institucional
            </a>
          </Card>
        </div>
      </div>
    </div>
  );
}
