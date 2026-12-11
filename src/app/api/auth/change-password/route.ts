// src/app/api/auth/change-password/route.ts
// Troca de senha autenticada pelo próprio usuário (Clínica, Admin, Staff, Atendente ou Representante)

import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { sql } from '@/lib/benavera-db';
import { AUTH_COOKIE, getJwtSession, getSession, signToken } from '@/lib/auth';
import { checkRateLimit } from '@/lib/rateLimit';
import { getClientIP } from '@/lib/security';
import { getBaseUrl } from '@/lib/email-engine';
import { sendPasswordChangedConfirmationEmail } from '@/lib/email';
import {
  resolveLoginPathForRole,
  validatePasswordStrength,
} from '@/lib/password-policy';
import { resolveEmailRecipientTypeForRole } from '@/lib/password-reset-server';

export async function POST(request: NextRequest) {
  try {
    const jwtSession = await getJwtSession();
    if (!jwtSession) {
      const legacySession = await getSession();
      if (legacySession) {
        return NextResponse.json(
          {
            error:
              'Você está autenticado pela senha mestre de ambiente (ADMIN_SECRET). Para trocar sua senha pelo painel, entre com sua conta de usuário (e-mail e senha) em /login.',
          },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      return NextResponse.json(
        { error: 'Sessão expirada ou não autenticado. Faça login novamente.' },
        { status: 401, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const ip = getClientIP(request);
    const byIp = checkRateLimit(`change-pwd:ip:${ip}`, 15, 15 * 60 * 1000);
    const byUser = checkRateLimit(`change-pwd:user:${jwtSession.userId}`, 8, 15 * 60 * 1000);
    if (!byIp.allowed || !byUser.allowed) {
      return NextResponse.json(
        { error: 'Muitas tentativas de alteração de senha. Aguarde alguns minutos e tente novamente.' },
        { status: 429, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const body = await request.json().catch(() => ({}));
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    if (!currentPassword) {
      return NextResponse.json(
        { error: 'Informe sua senha atual.' },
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

    if (newPassword === currentPassword) {
      return NextResponse.json(
        { error: 'A nova senha precisa ser diferente da senha atual.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const rows = await sql`
      SELECT id, email, name, role, password_hash, ativo
      FROM users
      WHERE id = ${jwtSession.userId}::uuid
      LIMIT 1
    `;
    const user = rows[0];
    if (!user || !user.ativo) {
      return NextResponse.json(
        { error: 'Conta não encontrada ou inativa.' },
        { status: 403, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const currentMatches = await bcrypt.compare(currentPassword, String(user.password_hash || ''));
    if (!currentMatches) {
      return NextResponse.json(
        { error: 'A senha atual informada está incorreta.' },
        { status: 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const newHash = await bcrypt.hash(newPassword, 12);
    const changedAtIso = new Date().toISOString();

    // Atualiza hash e carimba password_changed_at (revoga todas as sessões em outros dispositivos)
    await sql`
      UPDATE users
      SET
        password_hash = ${newHash},
        password_changed_at = ${changedAtIso}::timestamptz,
        updated_at = NOW()
      WHERE id = ${jwtSession.userId}::uuid
    `;

    // Invalida quaisquer links de redefinição ainda pendentes
    await sql`
      UPDATE password_reset_tokens
      SET used_at = NOW()
      WHERE user_id = ${jwtSession.userId}::uuid AND used_at IS NULL
    `;

    // Reemite o cookie JWT do dispositivo atual (iat >= password_changed_at) para não derrubar quem acabou de trocar
    const freshToken = await signToken({
      userId: jwtSession.userId,
      email: jwtSession.email,
      name: jwtSession.name,
      role: jwtSession.role,
      clinicId: jwtSession.clinicId,
      clinicName: jwtSession.clinicName,
    });

    const loginPath = resolveLoginPathForRole(String(user.role));
    const loginUrl = `${getBaseUrl()}${loginPath}`;

    await sendPasswordChangedConfirmationEmail({
      to: String(user.email),
      userName: String(user.name || jwtSession.name),
      userId: String(user.id),
      recipientType: resolveEmailRecipientTypeForRole(String(user.role)),
      changedVia: 'SELF_CHANGE',
      loginUrl,
      ipAddress: ip,
    }).catch(err => {
      console.error('[ChangePassword] Falha ao enviar e-mail de confirmação:', err);
    });

    const response = NextResponse.json(
      {
        success: true,
        message: 'Senha alterada com sucesso! Outras sessões ativas em outros dispositivos foram encerradas.',
      },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
    response.cookies.set(AUTH_COOKIE.name, freshToken, AUTH_COOKIE.options);

    return response;
  } catch (err) {
    console.error('[ChangePassword POST]', err);
    return NextResponse.json(
      { error: 'Erro interno ao alterar a senha. Tente novamente.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
