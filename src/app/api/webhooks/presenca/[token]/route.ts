// src/app/api/webhooks/presenca/[token]/route.ts
// Endpoint oficial de webhook do Presença Bank protegido por token secreto no path (timing-safe).
//
// Cadastro no Portal Presença:
//   Portal Presença → Usuário (canto superior direito) → Perfil → Gestão de Webhook
//   URL: https://www.benavera.com.br/api/webhooks/presenca/<PRESENCA_WEBHOOK_TOKEN>
//
// Variável de ambiente obrigatória para aceitar chamadas:
//   PRESENCA_WEBHOOK_TOKEN (mínimo 32 caracteres aleatórios)

import { NextRequest, NextResponse } from 'next/server';
import { handlePresencaWebhook } from '@/lib/partners/hub';
import { isValidPresencaWebhookToken } from '@/lib/partners/presenca-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 131072; // 128 KB (suporta payloads assíncronos de múltiplos vínculos)

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  if (!isValidPresencaWebhookToken(token)) {
    return new NextResponse(null, { status: 404 });
  }

  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    }
  }

  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
  }

  try {
    await handlePresencaWebhook(rawBody);
  } catch (err) {
    console.error('[Webhook Presença]', err instanceof Error ? err.message : 'Erro interno');
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
