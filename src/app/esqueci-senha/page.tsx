'use client';
// src/app/esqueci-senha/page.tsx
// Página pública de recuperação de senha (solicita link seguro por e-mail)

import { useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { normalizeOriginPortal, resolveLoginPathForRole } from '@/lib/password-policy';

function EsqueciSenhaForm() {
  const searchParams = useSearchParams();
  const originPortal = normalizeOriginPortal(searchParams.get('origem'));
  const backLoginPath = resolveLoginPathForRole(null, originPortal);

  const [email, setEmail] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [sentMessage, setSentMessage] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), originPortal }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Não foi possível enviar o link de recuperação.');
        return;
      }
      setSentMessage(
        data.message ||
          'Se o e-mail informado estiver cadastrado e ativo na Benavera, enviamos um link seguro para redefinir sua senha.'
      );
    } catch {
      setError('Erro de conexão. Tente novamente em instantes.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(135deg, #1c1d4c 0%, #2f3181 40%, #4040ca 100%)',
        padding: '24px',
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
      }}
    >
      <div
        style={{
          background: '#fff',
          borderRadius: '24px',
          padding: '44px 40px',
          width: '100%',
          maxWidth: '440px',
          boxShadow: '0 32px 64px rgba(0,0,0,0.25)',
        }}
      >
        {/* Logo */}
        <div style={{ textAlign: 'center', marginBottom: '28px' }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
            <div
              style={{
                width: '40px',
                height: '40px',
                background: 'linear-gradient(135deg, #6370f1, #4040ca)',
                borderRadius: '10px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: '#fff',
                fontWeight: 800,
                fontSize: '18px',
              }}
            >
              B
            </div>
            <span style={{ fontSize: '24px', fontWeight: 800, color: '#1c1d4c', letterSpacing: '-0.5px' }}>
              Benavera
            </span>
          </div>
          <h1 style={{ fontSize: '20px', fontWeight: 800, color: '#0f172a', margin: '0 0 6px' }}>
            Recuperar senha de acesso
          </h1>
          <p style={{ color: '#64748b', fontSize: '13.5px', margin: 0, lineHeight: 1.5 }}>
            Informe o e-mail da sua conta para receber um link seguro de redefinição.
          </p>
        </div>

        {sentMessage ? (
          <div>
            <div
              role="status"
              style={{
                background: '#ecfdf5',
                border: '1px solid #a7f3d0',
                borderRadius: '14px',
                padding: '18px',
                color: '#065f46',
                fontSize: '13.5px',
                lineHeight: 1.6,
                marginBottom: '20px',
              }}
            >
              <div style={{ fontSize: '24px', marginBottom: '6px' }}>📩</div>
              <p style={{ margin: '0 0 8px', fontWeight: 700 }}>Verifique seu e-mail</p>
              <p style={{ margin: 0 }}>{sentMessage}</p>
            </div>

            <div
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                padding: '12px 14px',
                fontSize: '12.5px',
                color: '#475569',
                lineHeight: 1.55,
                marginBottom: '22px',
              }}
            >
              • O link expira em <strong>60 minutos</strong> e só pode ser usado uma vez.
              <br />• Caso não localize em 2 minutos, verifique a pasta de <strong>Spam / Lixo eletrônico</strong>.
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <Link
                href={backLoginPath}
                style={{
                  display: 'block',
                  textAlign: 'center',
                  padding: '13px',
                  background: 'linear-gradient(135deg, #6370f1, #4040ca)',
                  color: '#fff',
                  borderRadius: '10px',
                  fontSize: '14.5px',
                  fontWeight: 700,
                  textDecoration: 'none',
                }}
              >
                Voltar para o login
              </Link>
              <button
                type="button"
                onClick={() => {
                  setSentMessage('');
                  setError('');
                }}
                style={{
                  padding: '11px',
                  background: '#fff',
                  border: '1px solid #cbd5e1',
                  borderRadius: '10px',
                  fontSize: '13.5px',
                  fontWeight: 600,
                  color: '#475569',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                Enviar para outro e-mail
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit}>
            <div style={{ marginBottom: '20px' }}>
              <label
                htmlFor="forgot-email"
                style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '8px' }}
              >
                E-mail cadastrado
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                autoFocus
                autoComplete="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="seu@email.com.br"
                style={{
                  width: '100%',
                  padding: '12px 16px',
                  border: '1.5px solid #e2e8f0',
                  borderRadius: '10px',
                  fontSize: '15px',
                  outline: 'none',
                  boxSizing: 'border-box',
                  fontFamily: 'inherit',
                }}
                onFocus={e => (e.target.style.borderColor = '#6370f1')}
                onBlur={e => (e.target.style.borderColor = '#e2e8f0')}
              />
            </div>

            {error && (
              <div
                role="alert"
                style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  borderRadius: '10px',
                  padding: '12px 14px',
                  color: '#dc2626',
                  fontSize: '13px',
                  marginBottom: '18px',
                  lineHeight: 1.5,
                }}
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              style={{
                width: '100%',
                padding: '14px',
                background: submitting ? '#94a3b8' : 'linear-gradient(135deg, #6370f1, #4040ca)',
                color: '#fff',
                border: 'none',
                borderRadius: '10px',
                fontSize: '15px',
                fontWeight: 700,
                cursor: submitting ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
                boxShadow: submitting ? 'none' : '0 4px 16px rgba(99,112,241,0.35)',
              }}
            >
              {submitting ? 'Enviando link seguro…' : 'Enviar link de redefinição'}
            </button>

            <div style={{ marginTop: '20px', textAlign: 'center' }}>
              <Link
                href={backLoginPath}
                style={{ fontSize: '13.5px', fontWeight: 600, color: '#4040ca', textDecoration: 'none' }}
              >
                ← Voltar para o login
              </Link>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default function EsqueciSenhaPage() {
  return (
    <Suspense fallback={<div style={{ minHeight: '100vh', background: '#1c1d4c' }} />}>
      <EsqueciSenhaForm />
    </Suspense>
  );
}
