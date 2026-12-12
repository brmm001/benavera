// src/app/api/webhooks/boletos/[provider]/route.ts
// Webhook verificado e idempotente para compensação de boletos parcelados (Mercado Pago e Asaas)

import { NextRequest, NextResponse } from 'next/server';
import { getMpPayment, verifyMercadoPagoSignature } from '@/lib/mercadopago';
import { safeEqual } from '@/lib/secrets';
import { mapAsaasBoletoStatus, mapMercadoPagoBoletoStatus } from '@/lib/boletos/providers';
import { markInstallmentPaid } from '@/lib/boletos/service';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  const norm = String(provider || '').trim().toLowerCase();

  try {
    const body = await request.json().catch(() => ({} as Record<string, any>));

    // ── 1. MERCADO PAGO ──────────────────────────────────────────────────────
    if (norm === 'mercadopago') {
      const dataId = String(
        body?.data?.id ||
          request.nextUrl.searchParams.get('data.id') ||
          request.nextUrl.searchParams.get('id') ||
          ''
      ).trim();

      const secret = (process.env.MERCADOPAGO_WEBHOOK_SECRET || '').trim();
      if (secret && dataId) {
        const check = verifyMercadoPagoSignature({
          xSignature: request.headers.get('x-signature'),
          xRequestId: request.headers.get('x-request-id'),
          dataId,
          secret,
        });
        if (!check.valid) {
          return NextResponse.json({ error: 'Assinatura inválida.' }, { status: 401 });
        }
      }

      if (!dataId) {
        return NextResponse.json({ received: true, ignored: 'missing_data_id' });
      }

      const payment = await getMpPayment(dataId);
      const extRef = String(payment.external_reference || '').trim();
      if (!extRef.startsWith('bvbol_')) {
        return NextResponse.json({ received: true, ignored: 'not_boleto_plan' });
      }

      const status = mapMercadoPagoBoletoStatus(payment.status);
      if (status === 'PAID') {
        const res = await markInstallmentPaid({
          externalReference: extRef,
          providerPaymentId: String(payment.id),
          paidAmount: typeof payment.transaction_amount === 'number' ? payment.transaction_amount : null,
        });
        return NextResponse.json({ received: true, ...res });
      }

      return NextResponse.json({ received: true, status });
    }

    // ── 2. ASAAS ─────────────────────────────────────────────────────────────
    if (norm === 'asaas') {
      const expectedToken = (process.env.ASAAS_WEBHOOK_TOKEN || '').trim();
      const gotToken = (request.headers.get('asaas-access-token') || '').trim();
      if (expectedToken && (!gotToken || !safeEqual(gotToken, expectedToken))) {
        return NextResponse.json({ error: 'Token Asaas inválido.' }, { status: 401 });
      }

      const payment = body?.payment || {};
      const extRef = String(payment.externalReference || '').trim();
      const paymentId = payment.id ? String(payment.id) : '';
      if (!extRef.startsWith('bvbol_') && !paymentId) {
        return NextResponse.json({ received: true, ignored: 'not_boleto_plan' });
      }

      const status = mapAsaasBoletoStatus(String(payment.status || ''));
      if (status === 'PAID') {
        const res = await markInstallmentPaid({
          externalReference: extRef.startsWith('bvbol_') ? extRef : undefined,
          providerPaymentId: paymentId || undefined,
          paidAmount: Number(payment.value || 0) > 0 ? Number(payment.value) : null,
        });
        return NextResponse.json({ received: true, ...res });
      }

      return NextResponse.json({ received: true, status });
    }

    return NextResponse.json({ error: 'Provedor não suportado.' }, { status: 404 });
  } catch (err) {
    console.error(`[Boletos Webhook ${norm}] Erro:`, err);
    return NextResponse.json({ error: 'Erro interno no webhook de boletos.' }, { status: 500 });
  }
}
