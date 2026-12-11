'use client';
// src/app/redefinir-senha/page.tsx
// Página pública para definir nova senha usando o token de uso único enviado por e-mail

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  isValidResetTokenFormat,
  validatePasswordStrength,
} from '@/lib/password-policy';

const STRENGTH_COLORS: Record<number, string> = {
  0: '#cbd5e1',
  1: '#ef4444',
  2: '#f59e0b',
  3: '#10b981',
  4: '#059669',
};

function RedefinirSenhaForm() {
  const searchParams = useSearchParams();
  const token = (searchParams.get('token') || '').trim();

  const [checking, setChecking] = useState(true);
  const [tokenValid, setTokenValid] = useState(false);
  const [tokenError, setTokenError] = useState('');
  const [userName, setUserName] = useState('');
  const [emailMasked, setEmailMasked] = useState('');
  const [loginPath, setLoginPath] = useState('/login');

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [doneMessage, setDoneMessage] = useState('');

  useEffect(() => {
    let active = true;
    async function verify() {
      if (!isValidResetTokenFormat(token)) {
        setTokenValid(false);
        setTokenError('Link de redefinição inválido ou incompleto. Solicite um novo link.');
        setChecking(false);
        return;
      }
      try {
        const res = await fetch(`/api/auth/reset-password?token=${encodeURIComponent(token)}`, {
          cache: 'no-store',
        });
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok || !data.valid) {
          setTokenValid(false);
          setTokenError(data.error || 'Este link de redefinição não é mais válido.');
        } else {
          setTokenValid(true);
          setUserName(String(data.userName || ''));
          setEmailMasked(String(data.emailMasked || ''));
          if (data.loginPath) setLoginPath(String(data.loginPath));
        }
      } catch {
        if (!active) return;
        setTokenValid(false);
        setTokenError('Erro de conexão ao validar o link. Recarregue a página.');
      } finally {
        if (active) setChecking(false);
      }
    }
    verify();
    return () => {
      active = false;
    };
  }, [token]);

  const strength = validatePasswordStrength(newPassword);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const canSubmit = !submitting && strength.ok && passwordsMatch;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (!strength.ok) {
      setError(strength.errors[0]);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('A confirmação da nova senha não confere.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, newPassword, confirmPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError(data.error || 'Não foi possível redefinir sua senha.');
        return;
      }
      if (data.loginPath) setLoginPath(String(data.loginPath));
      setDoneMessage(data.message || 'Senha redefinida com sucesso!');
    } catch {
      setError('Erro de conexão. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '12px 44px 12px 14px',
    border: '1.5px solid #e2e8f0',
    borderRadius: '10px',
    fontSize: '15px',
    outline: 'none',
    boxSizing: 'border-box',
    fontFamily: 'inherit',
  };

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
          maxWidth: '450px',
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
            Definir nova senha
          </h1>
          {emailMasked && tokenValid && !doneMessage && (
            <p style={{ color: '#64748b', fontSize: '13.5px', margin: 0 }}>
              {userName ? `${userName} · ` : ''}
              <strong>{emailMasked}</strong>
            </p>
          )}
        </div>

        {checking && (
          <div style={{ textAlign: 'center', padding: '24px 0', color: '#64748b', fontSize: '14px' }}>
            Validando link seguro…
          </div>
        )}

        {!checking && !tokenValid && !doneMessage && (
          <div>
            <div
              role="alert"
              style={{
                background: '#fef2f2',
                border: '1px solid #fecaca',
                borderRadius: '12px',
                padding: '16px',
                color: '#991b1b',
                fontSize: '13.5px',
                lineHeight: 1.55,
                marginBottom: '20px',
              }}
            >
              <p style={{ margin: '0 0 6px', fontWeight: 700 }}>Link indisponível</p>
              <p style={{ margin: 0 }}>{tokenError}</p>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <Link
                href="/esqueci-senha"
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
                Solicitar novo link de recuperação
              </Link>
              <Link
                href="/login"
                style={{
                  display: 'block',
                  textAlign: 'center',
                  padding: '11px',
                  color: '#475569',
                  fontSize: '13.5px',
                  fontWeight: 600,
                  textDecoration: 'none',
                }}
              >
                Voltar para o login
              </Link>
            </div>
          </div>
        )}

        {!checking && doneMessage && (
          <div>
            <div
              role="status"
              style={{
                background: '#ecfdf5',
                border: '1px solid #a7f3d0',
                borderRadius: '14px',
                padding: '20px',
                color: '#065f46',
                fontSize: '14px',
                lineHeight: 1.6,
                marginBottom: '22px',
                textAlign: 'center',
              }}
            >
              <div style={{ fontSize: '32px', marginBottom: '8px' }}>✅</div>
              <p style={{ margin: '0 0 6px', fontWeight: 800 }}>Senha atualizada!</p>
              <p style={{ margin: 0 }}>{doneMessage}</p>
            </div>
            <Link
              href={loginPath}
              style={{
                display: 'block',
                textAlign: 'center',
                padding: '14px',
                background: 'linear-gradient(135deg, #10b981, #059669)',
                color: '#fff',
                borderRadius: '10px',
                fontSize: '15px',
                fontWeight: 700,
                textDecoration: 'none',
                boxShadow: '0 4px 16px rgba(16,185,129,0.35)',
              }}
            >
              Entrar com a nova senha →
            </Link>
          </div>
        )}

        {!checking && tokenValid && !doneMessage && (
          <form onSubmit={handleSubmit}>
            <div style={{ marginBottom: '16px' }}>
              <label
                htmlFor="reset-new-pwd"
                style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '7px' }}
              >
                Nova senha
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  id="reset-new-pwd"
                  type={showNew ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder="Mínimo 8 caracteres"
                  style={inputStyle}
                />
                <button
                  type="button"
                  onClick={() => setShowNew(v => !v)}
                  style={{
                    position: 'absolute',
                    right: '12px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '16px',
                    color: '#64748b',
                  }}
                >
                  {showNew ? '🙈' : '👁'}
                </button>
              </div>
            </div>

            {/* Medidor de força */}
            <div
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                padding: '12px 14px',
                marginBottom: '16px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>Requisitos da senha</span>
                {newPassword.length > 0 && (
                  <span style={{ fontSize: '12px', fontWeight: 700, color: STRENGTH_COLORS[strength.score] }}>
                    {strength.label}
                  </span>
                )}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '5px', marginBottom: '10px' }}>
                {[1, 2, 3, 4].map(level => (
                  <div
                    key={level}
                    style={{
                      height: '4px',
                      borderRadius: '4px',
                      background: strength.score >= level ? STRENGTH_COLORS[strength.score] : '#e2e8f0',
                    }}
                  />
                ))}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', fontSize: '11.5px' }}>
                {[
                  { ok: strength.checks.minLength, text: '8+ caracteres' },
                  { ok: strength.checks.hasUpper, text: 'Maiúscula' },
                  { ok: strength.checks.hasLower, text: 'Minúscula' },
                  { ok: strength.checks.hasNumber, text: 'Número' },
                ].map(item => (
                  <span
                    key={item.text}
                    style={{
                      padding: '2px 8px',
                      borderRadius: '16px',
                      fontWeight: 600,
                      background: item.ok ? '#ecfdf5' : '#f1f5f9',
                      color: item.ok ? '#047857' : '#64748b',
                      border: `1px solid ${item.ok ? '#a7f3d0' : '#e2e8f0'}`,
                    }}
                  >
                    {item.ok ? '✓' : '○'} {item.text}
                  </span>
                ))}
              </div>
            </div>

            <div style={{ marginBottom: '20px' }}>
              <label
                htmlFor="reset-confirm-pwd"
                style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#334155', marginBottom: '7px' }}
              >
                Confirmar nova senha
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  id="reset-confirm-pwd"
                  type={showConfirm ? 'text' : 'password'}
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder="Repita a nova senha"
                  style={inputStyle}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm(v => !v)}
                  style={{
                    position: 'absolute',
                    right: '12px',
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    fontSize: '16px',
                    color: '#64748b',
                  }}
                >
                  {showConfirm ? '🙈' : '👁'}
                </button>
              </div>
              {confirmPassword.length > 0 && (
                <p
                  style={{
                    margin: '5px 0 0',
                    fontSize: '12px',
                    fontWeight: 600,
                    color: passwordsMatch ? '#059669' : '#dc2626',
                  }}
                >
                  {passwordsMatch ? '✓ As senhas conferem' : '✕ As senhas não conferem'}
                </p>
              )}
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
              disabled={!canSubmit}
              style={{
                width: '100%',
                padding: '14px',
                background: canSubmit ? 'linear-gradient(135deg, #6370f1, #4040ca)' : '#cbd5e1',
                color: '#fff',
                border: 'none',
                borderRadius: '10px',
                fontSize: '15px',
                fontWeight: 700,
                cursor: canSubmit ? 'pointer' : 'not-allowed',
                fontFamily: 'inherit',
                boxShadow: canSubmit ? '0 4px 16px rgba(99,112,241,0.35)' : 'none',
              }}
            >
              {submitting ? 'Salvando nova senha…' : 'Salvar nova senha'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

export default function RedefinirSenhaPage() {
  return (
    <Suspense fallback={<div style={{ minHeight: '100vh', background: '#1c1d4c' }} />}>
      <RedefinirSenhaForm />
    </Suspense>
  );
}
