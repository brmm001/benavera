// src/app/api/webhooks/soma/route.ts
// Endpoint oficial de webhook da Soma BP2 v2.2.0 protegido por HMAC-SHA256 (x-webhook-signature).
//
// Cadastro no Painel Soma BP2 (ou via POST /integracao/externo/webhook):
//   URL: https://www.benavera.com.br/api/webhooks/soma
//   Eventos recomendados:
//     - PROPOSTA_STATUS_ALTERADO
//     - JORNADA_STATUS_ALTERADO
//     - CONSULTA_STATUS_ALTERADO
//     - NOTIFICACAO_STATUS_ALTERADO
//
// Variáveis de ambiente:
//   SOMA_WEBHOOK_SECRET (obrigatória — secret retornado em GET /integracao/externo/webhook)
//   SOMA_WEBHOOK_TOKEN  (opcional — Bearer ou x-api-key adicional se ativado no painel Soma)

import { NextRequest, NextResponse } from 'next/server';
import { handleSomaWebhook } from '@/lib/partners/hub';
import {
  verifySomaWebhookAuthToken,
  verifySomaWebhookSignature,
} from '@/lib/partners/soma-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 262144; // 256 KB (jornadas com múltiplos vínculos/etapas)

export async function POST(request: NextRequest) {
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

  // 1) Verificação obrigatória da assinatura HMAC-SHA256 oficial da Soma BP2
  const sigValid = verifySomaWebhookSignature(rawBody, {
    timestamp: request.headers.get('x-webhook-timestamp'),
    signature: request.headers.get('x-webhook-signature'),
  });
  if (!sigValid) {
    return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
  }

  // 2) Verificação opcional de token Bearer / x-api-key quando SOMA_WEBHOOK_TOKEN está definido
  const authValid = verifySomaWebhookAuthToken({
    authorization: request.headers.get('authorization'),
    apiKey: request.headers.get('x-api-key'),
  });
  if (!authValid) {
    return NextResponse.json({ error: 'Unauthorized webhook token' }, { status: 401 });
  }

  try {
    await handleSomaWebhook(rawBody);
  } catch (err) {
    console.error('[Webhook Soma BP2]', err instanceof Error ? err.message : 'Erro interno');
  }

  return NextResponse.json({ ok: true }, { status: 200 });
}
