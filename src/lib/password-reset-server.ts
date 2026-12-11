// src/lib/password-reset-server.ts
// Utilitários criptográficos (server-only) para tokens de redefinição de senha.

import { createHash, randomBytes } from 'node:crypto';
import type { EmailRecipientType } from './email-engine';

export function hashResetToken(rawToken: string): string {
  return createHash('sha256').update(rawToken.trim().toLowerCase()).digest('hex');
}

export function generatePasswordResetToken(): {
  rawToken: string;
  tokenHash: string;
} {
  const rawToken = randomBytes(32).toString('hex');
  const tokenHash = hashResetToken(rawToken);
  return { rawToken, tokenHash };
}

export function resolveEmailRecipientTypeForRole(role?: string | null): EmailRecipientType {
  const r = String(role || '').trim().toUpperCase();
  if (r === 'REPRESENTANTE') return 'REPRESENTANTE';
  if (r === 'BENAVERA_COMERCIAL') return 'ATENDENTE';
  if (r.startsWith('BENAVERA_')) return 'ADMIN';
  return 'CLINIC';
}
