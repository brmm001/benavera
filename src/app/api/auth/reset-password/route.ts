// src/app/api/auth/reset-password/route.ts
// Valida o token de uso único (GET) e redefine a senha do usuário (POST)

import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { sql } from '@/lib/benavera-db';
import { AUTH_COOKIE } from '@/lib/auth';
import { COOKIE_NAME as BV_ADMIN_COOKIE } from '@/lib/auth-config';
import { checkRateLimit } from '@/lib/rateLimit';
import { getClientIP } from '@/lib/security';
import { getBaseUrl } from '@/lib/email-engine';
import { sendPasswordChangedConfirmationEmail } from '@/lib/email';
import {
  isValidResetTokenFormat,
  maskEmailForDisplay,
  resolveLoginPathForRole,
  validatePasswordStrength,
} from '@/lib/password-policy';
import {
  hashResetToken,
  resolveEmailRecipientTypeForRole,
} from '@/lib/password-reset-server';

export async function GET(request: NextRequest) {
  try {
    const rawToken = (request.nextUrl.searchParams.get('token') || '').trim();
    if (!isValidResetTokenFormat(rawToken)) {
      return NextResponse.json(
        { valid: false, error: 'Link de redefinição inválido ou malformado.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const tokenHash = hashResetToken(rawToken);
    const rows = await sql`
      SELECT
        t.id, t.expires_at, t.used_at, t.origin_portal,
        u.id AS user_id, u.name, u.email, u.role, u.ativo, u.clinic_id,
        c.ativo AS clinic_ativo
      FROM password_reset_tokens t
      JOIN users u ON u.id = t.user_id
      LEFT JOIN clinics c ON c.id = u.clinic_id
      WHERE t.token_hash = ${tokenHash}
      LIMIT 1
    `;

    const row = rows[0];
    if (!row) {
      return NextResponse.json(
        { valid: false, error: 'Este link de redefinição não foi encontrado ou já expirou.' },
        { status: 404, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    if (row.used_at) {
      return NextResponse.json(
        { valid: false, error: 'Este link de redefinição já foi utilizado. Solicite um novo link se precisar alterar a senha novamente.' },
        { status: 410, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    if (new Date(String(row.expires_at)).getTime() < Date.now()) {
      return NextResponse.json(
        { valid: false, error: 'Este link de redefinição expirou. Solicite um novo link.' },
        { status: 410, headers: { 'Cache-Control': 'no-store' } }
      );
    }
    if (!row.ativo || (row.clinic_id && !row.clinic_ativo)) {
      return NextResponse.json(
        { valid: false, error: 'Esta conta não está ativa no momento. Entre em contato com o suporte Benavera.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      {
        valid: true,
        userName: String(row.name || ''),
        emailMasked: maskEmailForDisplay(String(row.email || '')),
        loginPath: resolveLoginPathForRole(String(row.role), String(row.origin_portal || 'clinic')),
        expiresAt: row.expires_at,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[ResetPassword GET]', err);
    return NextResponse.json(
      { valid: false, error: 'Erro ao validar o link de redefinição.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIP(request);
    const byIp = checkRateLimit(`reset-pwd:ip:${ip}`, 15, 15 * 60 * 1000);
    if (!byIp.allowed) {
      return NextResponse.json(
        { error: 'Muitas tentativas. Aguarde alguns minutos e tente novamente.' },
        { status: 429, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const body = await request.json().catch(() => ({}));
    const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!isValidResetTokenFormat(rawToken)) {
      return NextResponse.json(
        { error: 'Link de redefinição inválido.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const strength = validatePasswordStrength(newPassword);
    if (!strength.ok) {
      return NextResponse.json(
        { error: strength.errors[0], errors: strength.errors },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (newPassword !== confirmPassword) {
      return NextResponse.json(
        { error: 'A confirmação da nova senha não confere.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const tokenHash = hashResetToken(rawToken);

    // Consumo atômico do token (evita uso concorrente / replay)
    const consumed = await sql`
      UPDATE password_reset_tokens
      SET used_at = NOW(), used_ip = ${ip}
      WHERE token_hash = ${tokenHash}
        AND used_at IS NULL
        AND expires_at > NOW()
      RETURNING id, user_id, origin_portal
    `;

    const tokenRow = consumed[0];
    if (!tokenRow) {
      return NextResponse.json(
        { error: 'Este link é inválido, já foi utilizado ou expirou. Solicite uma nova recuperação de senha.' },
        { status: 410, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const userId = String(tokenRow.user_id);
    const userRows = await sql`
      SELECT u.id, u.email, u.name, u.role, u.ativo, u.clinic_id, c.ativo AS clinic_ativo
      FROM users u
      LEFT JOIN clinics c ON c.id = u.clinic_id
      WHERE u.id = ${userId}::uuid
      LIMIT 1
    `;
    const user = userRows[0];
    if (!user || !user.ativo || (user.clinic_id && !user.clinic_ativo)) {
      return NextResponse.json(
        { error: 'Esta conta não está ativa no momento.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const newHash = await bcrypt.hash(newPassword, 12);
    const changedAtIso = new Date().toISOString();

    // Atualiza senha e carimba `password_changed_at` (revoga imediatamente todos os JWTs antigos)
    await sql`
      UPDATE users
      SET
        password_hash = ${newHash},
        password_changed_at = ${changedAtIso}::timestamptz,
        updated_at = NOW()
      WHERE id = ${userId}::uuid
    `;

    // Invalida qualquer outro token pendente do usuário
    await sql`
      UPDATE password_reset_tokens
      SET used_at = NOW()
      WHERE user_id = ${userId}::uuid AND used_at IS NULL
    `;

    const loginPath = resolveLoginPathForRole(String(user.role), String(tokenRow.origin_portal || 'clinic'));
    const loginUrl = `${getBaseUrl()}${loginPath}`;

    await sendPasswordChangedConfirmationEmail({
      to: String(user.email),
      userName: String(user.name || 'Usuário Benavera'),
      userId,
      recipientType: resolveEmailRecipientTypeForRole(String(user.role)),
      changedVia: 'RESET_LINK',
      loginUrl,
      ipAddress: ip,
    }).catch(err => {
      console.error('[ResetPassword] Falha ao enviar confirmação por e-mail:', err);
    });

    const response = NextResponse.json(
      {
        success: true,
        message: 'Senha redefinida com sucesso! Você já pode entrar com sua nova senha.',
        loginPath,
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );

    // Limpa eventuais cookies antigos no navegador atual
    response.cookies.delete(AUTH_COOKIE.name);
    response.cookies.delete(BV_ADMIN_COOKIE);
    response.cookies.delete('benavera_clinic_session');

    return response;
  } catch (err) {
    console.error('[ResetPassword POST]', err);
    return NextResponse.json(
      { error: 'Não foi possível redefinir a senha. Tente novamente.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
