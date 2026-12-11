'use client';
// src/components/auth/ChangePasswordCard.tsx
// Componente reutilizável para troca de senha autenticada (Clínica, Admin, Representante e Atendente)

import React, { useState } from 'react';
import { validatePasswordStrength } from '@/lib/password-policy';

interface ChangePasswordCardProps {
  accentColor?: string;
  title?: string;
  subtitle?: string;
  compact?: boolean;
}

const STRENGTH_COLORS: Record<number, string> = {
  0: '#cbd5e1',
  1: '#ef4444',
  2: '#f59e0b',
  3: '#10b981',
  4: '#059669',
};

export default function ChangePasswordCard({
  accentColor = '#6370f1',
  title = 'Segurança e Senha de Acesso',
  subtitle = 'Altere sua senha regularmente. Ao salvar uma nova senha, sessões abertas em outros dispositivos serão encerradas automaticamente.',
  compact = false,
}: ChangePasswordCardProps) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const strength = validatePasswordStrength(newPassword);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const canSubmit =
    !submitting &&
    currentPassword.length > 0 &&
    strength.ok &&
    passwordsMatch &&
    newPassword !== currentPassword;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!currentPassword) {
      setError('Informe sua senha atual.');
      return;
    }
    if (!strength.ok) {
      setError(strength.errors[0]);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('A confirmação da nova senha não confere.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('A nova senha precisa ser diferente da senha atual.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError(data.error || 'Não foi possível alterar sua senha.');
        return;
      }
      setSuccess(data.message || 'Senha alterada com sucesso!');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch {
      setError('Erro de conexão ao alterar a senha. Tente novamente.');
    } finally {
      setSubmitting(false);
    }
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '10px 42px 10px 12px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '14px',
    color: '#0f172a',
    backgroundColor: '#fff',
    boxSizing: 'border-box',
    outline: 'none',
    fontFamily: 'inherit',
  };

  const labelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '12px',
    fontWeight: 600,
    color: '#475569',
    marginBottom: '5px',
  };

  const toggleBtnStyle: React.CSSProperties = {
    position: 'absolute',
    right: '10px',
    top: '50%',
    transform: 'translateY(-50%)',
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    color: '#64748b',
    fontSize: '15px',
    padding: '4px',
    lineHeight: 1,
  };

  return (
    <div
      style={{
        backgroundColor: '#fff',
        borderRadius: '12px',
        border: '1px solid #e2e8f0',
        padding: compact ? '20px' : '24px',
        boxShadow: '0 1px 3px rgba(0,0,0,0.02)',
      }}
    >
      <div style={{ marginBottom: '18px' }}>
        <h2 style={{ fontSize: '16px', fontWeight: 700, color: '#0f172a', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span>🔐</span>
          <span>{title}</span>
        </h2>
        <p style={{ fontSize: '13px', color: '#64748b', margin: 0, lineHeight: 1.5 }}>{subtitle}</p>
      </div>

      {success && (
        <div
          role="status"
          style={{
            backgroundColor: '#ecfdf5',
            border: '1px solid #a7f3d0',
            color: '#065f46',
            padding: '12px 16px',
            borderRadius: '10px',
            marginBottom: '16px',
            fontWeight: 600,
            fontSize: '13.5px',
            lineHeight: 1.5,
          }}
        >
          ✓ {success}
        </div>
      )}

      {error && (
        <div
          role="alert"
          style={{
            backgroundColor: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#dc2626',
            padding: '12px 16px',
            borderRadius: '10px',
            marginBottom: '16px',
            fontWeight: 600,
            fontSize: '13.5px',
            lineHeight: 1.5,
          }}
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '16px', marginBottom: '16px' }}>
          {/* Senha atual */}
          <div>
            <label htmlFor="change-pwd-current" style={labelStyle}>
              Senha atual *
            </label>
            <div style={{ position: 'relative' }}>
              <input
                id="change-pwd-current"
                type={showCurrent ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={currentPassword}
                onChange={e => setCurrentPassword(e.target.value)}
                placeholder="Digite sua senha atual"
                style={inputStyle}
              />
              <button
                type="button"
                onClick={() => setShowCurrent(v => !v)}
                aria-label={showCurrent ? 'Ocultar senha atual' : 'Mostrar senha atual'}
                style={toggleBtnStyle}
              >
                {showCurrent ? '🙈' : '👁'}
              </button>
            </div>
          </div>

          {/* Nova senha */}
          <div>
            <label htmlFor="change-pwd-new" style={labelStyle}>
              Nova senha *
            </label>
            <div style={{ position: 'relative' }}>
              <input
                id="change-pwd-new"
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
                aria-label={showNew ? 'Ocultar nova senha' : 'Mostrar nova senha'}
                style={toggleBtnStyle}
              >
                {showNew ? '🙈' : '👁'}
              </button>
            </div>
          </div>

          {/* Confirmar nova senha */}
          <div>
            <label htmlFor="change-pwd-confirm" style={labelStyle}>
              Confirmar nova senha *
            </label>
            <div style={{ position: 'relative' }}>
              <input
                id="change-pwd-confirm"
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
                aria-label={showConfirm ? 'Ocultar confirmação' : 'Mostrar confirmação'}
                style={toggleBtnStyle}
              >
                {showConfirm ? '🙈' : '👁'}
              </button>
            </div>
            {confirmPassword.length > 0 && (
              <p
                style={{
                  margin: '5px 0 0',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  color: passwordsMatch ? '#059669' : '#dc2626',
                }}
              >
                {passwordsMatch ? '✓ As senhas conferem' : '✕ As senhas não conferem'}
              </p>
            )}
          </div>
        </div>

        {/* Medidor de força e requisitos */}
        {newPassword.length > 0 && (
          <div
            style={{
              backgroundColor: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '10px',
              padding: '12px 14px',
              marginBottom: '16px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
              <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>Força da nova senha</span>
              <span style={{ fontSize: '12px', fontWeight: 700, color: STRENGTH_COLORS[strength.score] }}>
                {strength.label}
              </span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px', marginBottom: '10px' }}>
              {[1, 2, 3, 4].map(level => (
                <div
                  key={level}
                  style={{
                    height: '5px',
                    borderRadius: '4px',
                    backgroundColor: strength.score >= level ? STRENGTH_COLORS[strength.score] : '#e2e8f0',
                    transition: 'background-color 0.2s',
                  }}
                />
              ))}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', fontSize: '12px' }}>
              {[
                { ok: strength.checks.minLength, text: '8+ caracteres' },
                { ok: strength.checks.hasUpper, text: 'Letra maiúscula' },
                { ok: strength.checks.hasLower, text: 'Letra minúscula' },
                { ok: strength.checks.hasNumber, text: 'Número' },
                { ok: newPassword !== currentPassword, text: 'Diferente da atual' },
              ].map(item => (
                <span
                  key={item.text}
                  style={{
                    padding: '3px 9px',
                    borderRadius: '20px',
                    fontWeight: 600,
                    backgroundColor: item.ok ? '#ecfdf5' : '#f1f5f9',
                    color: item.ok ? '#047857' : '#64748b',
                    border: `1px solid ${item.ok ? '#a7f3d0' : '#e2e8f0'}`,
                  }}
                >
                  {item.ok ? '✓' : '○'} {item.text}
                </span>
              ))}
            </div>
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <a
            href="/esqueci-senha"
            style={{ fontSize: '12.5px', color: '#475569', textDecoration: 'underline', fontWeight: 500 }}
          >
            Esqueci minha senha atual
          </a>
          <button
            type="submit"
            disabled={!canSubmit}
            style={{
              padding: '11px 22px',
              backgroundColor: canSubmit ? accentColor : '#cbd5e1',
              color: '#fff',
              fontWeight: 700,
              fontSize: '13.5px',
              borderRadius: '8px',
              border: 'none',
              cursor: canSubmit ? 'pointer' : 'not-allowed',
              fontFamily: 'inherit',
            }}
          >
            {submitting ? 'Atualizando senha…' : 'Alterar senha'}
          </button>
        </div>
      </form>
    </div>
  );
}
