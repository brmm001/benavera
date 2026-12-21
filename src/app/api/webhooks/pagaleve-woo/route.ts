// src/app/api/webhooks/pagaleve-woo/route.ts
// Endpoint receptor de webhooks autenticados do WooCommerce (pagamentos.benavera.com.br)
// - Lê o raw body sem pré-parse para validar HMAC-SHA256 Base64 (X-WC-Webhook-Signature).
// - Trata ping inicial do WooCommerce com segurança.
// - Garante idempotência por X-WC-Webhook-Delivery-Id.
// - Confirma o status diretamente no servidor WooCommerce antes de aprovar qualquer pagamento.

import { NextRequest, NextResponse } from 'next/server';
import { processWooWebhookEvent } from '@/lib/pix-parcelado/service';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const signatureHeader = request.headers.get('x-wc-webhook-signature');
    const topicHeader = request.headers.get('x-wc-webhook-topic');
    const deliveryIdHeader = request.headers.get('x-wc-webhook-delivery-id');

    const result = await processWooWebhookEvent({
      rawBody,
      signatureHeader,
      topicHeader,
      deliveryIdHeader,
    });

    return NextResponse.json(result.body, { status: result.httpStatus });
  } catch (err) {
    // Nunca expõe stack, segredos ou dados pessoais em logs/respostas
    console.error(
      '[Webhook Pagaleve-Woo] Erro no processamento:',
      err instanceof Error ? err.message : 'erro_desconhecido'
    );
    return NextResponse.json(
      { error: 'Falha transitória ao processar webhook.' },
      { status: 500 }
    );
  }
}
