// src/lib/password-policy.ts
// Regras puras (cliente + servidor) de política de senha, validação de token e roteamento pós-redefinição.

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
export const PASSWORD_RESET_TTL_MINUTES = 60;

export type OriginPortal = 'clinic' | 'representante' | 'atendente' | 'admin';

export interface PasswordStrengthChecks {
  minLength: boolean;
  maxLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasNumber: boolean;
  hasSymbol: boolean;
}

export interface PasswordStrengthResult {
  ok: boolean;
  errors: string[];
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Muito fraca' | 'Fraca' | 'Média' | 'Forte' | 'Muito forte';
  checks: PasswordStrengthChecks;
}

export function validatePasswordStrength(password: string): PasswordStrengthResult {
  const pwd = typeof password === 'string' ? password : '';
  const checks: PasswordStrengthChecks = {
    minLength: pwd.length >= PASSWORD_MIN_LENGTH,
    maxLength: pwd.length <= PASSWORD_MAX_LENGTH,
    hasUpper: /[A-ZÀ-Ý]/.test(pwd),
    hasLower: /[a-zà-ÿ]/.test(pwd),
    hasNumber: /\d/.test(pwd),
    hasSymbol: /[^A-Za-zÀ-ÿ0-9\s]/.test(pwd),
  };

  const errors: string[] = [];
  if (!checks.minLength) {
    errors.push(`A senha deve ter pelo menos ${PASSWORD_MIN_LENGTH} caracteres.`);
  }
  if (!checks.maxLength) {
    errors.push(`A senha deve ter no máximo ${PASSWORD_MAX_LENGTH} caracteres.`);
  }
  if (!checks.hasUpper) {
    errors.push('Inclua pelo menos uma letra maiúscula (A–Z).');
  }
  if (!checks.hasLower) {
    errors.push('Inclua pelo menos uma letra minúscula (a–z).');
  }
  if (!checks.hasNumber) {
    errors.push('Inclua pelo menos um número (0–9).');
  }

  let rawScore = 0;
  if (checks.minLength) rawScore += 1;
  if (checks.hasUpper && checks.hasLower) rawScore += 1;
  if (checks.hasNumber) rawScore += 1;
  if (checks.hasSymbol || pwd.length >= 12) rawScore += 1;

  const score = (pwd.length === 0 ? 0 : Math.min(4, Math.max(1, rawScore))) as 0 | 1 | 2 | 3 | 4;
  const labelMap: Record<0 | 1 | 2 | 3 | 4, PasswordStrengthResult['label']> = {
    0: 'Muito fraca',
    1: 'Fraca',
    2: 'Média',
    3: 'Forte',
    4: 'Muito forte',
  };

  return {
    ok: errors.length === 0,
    errors,
    score,
    label: labelMap[score],
    checks,
  };
}

export function isValidResetTokenFormat(token: string): boolean {
  return /^[a-f0-9]{64}$/i.test(String(token || '').trim());
}

export function normalizeOriginPortal(raw?: string | null): OriginPortal {
  const v = String(raw || '').trim().toLowerCase();
  if (v === 'representante' || v === 'rep') return 'representante';
  if (v === 'atendente' || v === 'comercial') return 'atendente';
  if (v === 'admin') return 'admin';
  return 'clinic';
}

export function resolveLoginPathForRole(
  role?: string | null,
  originPortal?: string | null
): string {
  const r = String(role || '').trim().toUpperCase();
  if (r === 'REPRESENTANTE') return '/representante/login';
  if (r === 'BENAVERA_COMERCIAL') return '/atendente/login';
  if (
    r === 'BENAVERA_ADMIN' ||
    r === 'BENAVERA_ANALYST' ||
    r === 'BENAVERA_COMPLIANCE' ||
    r === 'BENAVERA_FINANCEIRO' ||
    r === 'BENAVERA_SUPORTE'
  ) {
    return normalizeOriginPortal(originPortal) === 'admin' ? '/admin/login' : '/login';
  }
  const origin = normalizeOriginPortal(originPortal);
  if (origin === 'representante') return '/representante/login';
  if (origin === 'atendente') return '/atendente/login';
  if (origin === 'admin') return '/admin/login';
  return '/login';
}

export function maskEmailForDisplay(email: string): string {
  const clean = String(email || '').trim().toLowerCase();
  const [local, domain] = clean.split('@');
  if (!local || !domain) return '***';
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

/**
 * Verifica se um JWT (emitido em `sessionIatSeconds`) deve ser invalidado
 * por uma troca/redefinição de senha registrada em `passwordChangedAt`.
 * Aplica margem de 2 segundos para não invalidar o token reemitido na mesma transação.
 */
export function isSessionInvalidatedByPasswordChange(
  sessionIatSeconds: number | undefined,
  passwordChangedAt: string | Date | null | undefined
): boolean {
  if (!passwordChangedAt || !sessionIatSeconds || !Number.isFinite(sessionIatSeconds)) {
    return false;
  }
  const changedMs =
    passwordChangedAt instanceof Date
      ? passwordChangedAt.getTime()
      : new Date(String(passwordChangedAt)).getTime();
  if (!Number.isFinite(changedMs)) return false;

  const sessionIssuedMs = sessionIatSeconds * 1000;
  const GRACE_MS = 2000;
  return sessionIssuedMs + GRACE_MS < changedMs;
}
