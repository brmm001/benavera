// src/app/api/auth/forgot-password/route.ts
// Solicita link de uso único por e-mail para redefinição de senha (sem enumeração de contas)

import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/benavera-db';
import { checkRateLimit } from '@/lib/rateLimit';
import { getClientIP } from '@/lib/security';
import { getBaseUrl } from '@/lib/email-engine';
import { sendPasswordResetLinkEmail } from '@/lib/email';
import {
  PASSWORD_RESET_TTL_MINUTES,
  normalizeOriginPortal,
} from '@/lib/password-policy';
import {
  generatePasswordResetToken,
  resolveEmailRecipientTypeForRole,
} from '@/lib/password-reset-server';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const GENERIC_SUCCESS_MESSAGE =
  'Se o e-mail informado estiver cadastrado e ativo na Benavera, enviamos um link seguro para redefinir sua senha. Verifique sua caixa de entrada e spam.';

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const originPortal = normalizeOriginPortal(
      typeof body.originPortal === 'string' ? body.originPortal : undefined
    );

    if (!email || !EMAIL_RE.test(email)) {
      return NextResponse.json(
        { error: 'Informe um e-mail válido.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // Rate limit por IP e por e-mail (evita abuso/spam de envio)
    const ip = getClientIP(request);
    const byIp = checkRateLimit(`forgot-pwd:ip:${ip}`, 10, 15 * 60 * 1000);
    const byEmail = checkRateLimit(`forgot-pwd:email:${email}`, 4, 15 * 60 * 1000);
    if (!byIp.allowed || !byEmail.allowed) {
      const waitMin = Math.max(1, Math.ceil(Math.max(byIp.resetInSeconds, byEmail.resetInSeconds) / 60));
      return NextResponse.json(
        { error: `Muitas solicitações de recuperação. Aguarde ${waitMin} minuto(s) e tente novamente.` },
        { status: 429, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const rows = await sql`
      SELECT u.id, u.email, u.name, u.role, u.ativo, u.clinic_id, c.ativo AS clinic_ativo
      FROM users u
      LEFT JOIN clinics c ON c.id = u.clinic_id
      WHERE LOWER(u.email) = ${email}
      LIMIT 1
    `;

    const user = rows[0];
    const isActive =
      Boolean(user) &&
      Boolean(user.ativo) &&
      (!user.clinic_id || Boolean(user.clinic_ativo));

    if (user && isActive) {
      const userId = String(user.id);
      const { rawToken, tokenHash } = generatePasswordResetToken();
      const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60 * 1000);
      const userAgent = (request.headers.get('user-agent') || '').slice(0, 280);

      // Invalidar tokens antigos não utilizados deste usuário
      await sql`
        UPDATE password_reset_tokens
        SET used_at = NOW()
        WHERE user_id = ${userId}::uuid AND used_at IS NULL
      `;

      // Salvar apenas o hash SHA-256 do token
      await sql`
        INSERT INTO password_reset_tokens (
          user_id, token_hash, expires_at, requested_ip, requested_user_agent, origin_portal
        ) VALUES (
          ${userId}::uuid,
          ${tokenHash},
          ${expiresAt.toISOString()},
          ${ip},
          ${userAgent || null},
          ${originPortal}
        )
      `;

      const resetUrl = `${getBaseUrl()}/redefinir-senha?token=${rawToken}`;
      const recipientType = resolveEmailRecipientTypeForRole(String(user.role));

      await sendPasswordResetLinkEmail({
        to: String(user.email),
        userName: String(user.name || 'Usuário Benavera'),
        userId,
        recipientType,
        resetUrl,
        expiresMinutes: PASSWORD_RESET_TTL_MINUTES,
        ipAddress: ip,
      }).catch(err => {
        console.error('[ForgotPassword] Falha ao enviar e-mail de redefinição:', err);
      });
    }

    // Resposta sempre neutra para não vazar se o e-mail existe ou está ativo
    return NextResponse.json(
      { success: true, message: GENERIC_SUCCESS_MESSAGE },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[ForgotPassword POST]', err);
    return NextResponse.json(
      { error: 'Não foi possível processar a solicitação. Tente novamente em instantes.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
