// src/app/api/webhooks/card-links/[provider]/route.ts
// Webhook idempotente e verificado para InfinitePay, Mercado Pago e Asaas

import { NextRequest, NextResponse } from 'next/server';
import { verifyMercadoPagoSignature } from '@/lib/mercadopago';
import { safeEqual } from '@/lib/secrets';
import {
  checkInfinitePayPaymentStatus,
  checkMercadoPagoPaymentByOrderNsu,
  mapAsaasStatus,
} from '@/lib/card-links/providers';
import {
  applyCardLinkPaymentStatus,
  applyCardLinkSplitPartStatus,
  getCardLinkSettings,
} from '@/lib/card-links/service';
import { parseSplitExternalReference } from '@/lib/card-links/split';
import { applyAsaasSmartWebhookPayment } from '@/lib/card-links/smart-installment';
import { sql } from '@/lib/benavera-db';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  const norm = String(provider || '').trim().toLowerCase();

  try {
    const body = await request.json().catch(() => ({} as Record<string, any>));

    // ── 1. MERCADO PAGO ───────────────────────────────────────────────────────
    if (norm === 'mercadopago') {
      const dataId =
        String(body?.data?.id || request.nextUrl.searchParams.get('data.id') || request.nextUrl.searchParams.get('id') || '').trim();
      const xSig = request.headers.get('x-signature');
      const xReqId = request.headers.get('x-request-id');

      const mpWebhookSecret = (process.env.MERCADOPAGO_WEBHOOK_SECRET || '').trim();
      if (mpWebhookSecret && dataId) {
        const sigCheck = verifyMercadoPagoSignature({
          xSignature: xSig,
          xRequestId: xReqId,
          dataId,
          secret: mpWebhookSecret,
        });
        if (!sigCheck.valid) {
          console.warn('[CardLinks Webhook MP] Assinatura inválida:', sigCheck.reason);
          return NextResponse.json({ error: 'Assinatura inválida.' }, { status: 401 });
        }
      }

      if (!dataId) {
        return NextResponse.json({ received: true, ignored: 'missing_data_id' });
      }

      // Sempre reconsulta o pagamento direto na API do Mercado Pago (nunca confia só no payload)
      const check = await checkMercadoPagoPaymentByOrderNsu('', dataId);
      const rawPayment = (check.raw && typeof check.raw === 'object' ? check.raw : {}) as Record<string, any>;
      const externalRef = String(rawPayment.external_reference || '').trim();
      if (!externalRef.startsWith('bvcard_')) {
        return NextResponse.json({ received: true, ignored: 'not_card_link' });
      }

      // Pagamento dividido em 2 cartões (`_p1` ou `_p2`)
      const splitRef = parseSplitExternalReference(externalRef);
      if (splitRef.part) {
        const partStatus =
          check.status === 'PAID'
            ? 'PAID'
            : check.status === 'CANCELLED' || check.status === 'REFUNDED'
              ? 'REJECTED'
              : 'PENDING';
        const cardLastFour =
          rawPayment.card && typeof rawPayment.card.last_four_digits === 'string'
            ? rawPayment.card.last_four_digits
            : null;
        const applied = await applyCardLinkSplitPartStatus({
          orderNsu: splitRef.orderNsu,
          part: splitRef.part,
          patch: {
            status: partStatus,
            paymentId: check.providerPaymentId || dataId,
            installments: check.paidInstallments ?? null,
            brand: check.cardBrand ?? null,
            lastFour: cardLastFour,
          },
          webhookPayload: rawPayment,
        });
        return NextResponse.json({ received: true, splitPart: splitRef.part, ...applied });
      }

      const applied = await applyCardLinkPaymentStatus({
        orderNsu: externalRef,
        status: check.status,
        providerPaymentId: check.providerPaymentId,
        paidAmount: check.paidAmount,
        paidInstallments: check.paidInstallments,
        cardBrand: check.cardBrand,
        webhookPayload: rawPayment,
      });

      return NextResponse.json({ received: true, ...applied });
    }

    // ── 2. INFINITEPAY ────────────────────────────────────────────────────────
    if (norm === 'infinitepay') {
      const orderNsu = String(body.order_nsu || '').trim();
      const transactionNsu = body.transaction_nsu ? String(body.transaction_nsu) : null;
      const slug = body.invoice_slug ? String(body.invoice_slug) : (body.slug ? String(body.slug) : null);

      if (!orderNsu.startsWith('bvcard_')) {
        return NextResponse.json({ received: true, ignored: 'invalid_order_nsu' });
      }

      // Cross-verify obrigatório diretamente na API `payment_check` da InfinitePay
      const settings = await getCardLinkSettings();
      const handle = (settings.infinitepay_handle || process.env.INFINITEPAY_HANDLE || '').trim().replace(/^@/, '');
      if (!handle) {
        return NextResponse.json({ received: true, ignored: 'handle_not_configured' });
      }

      const verified = await checkInfinitePayPaymentStatus({
        handle,
        orderNsu,
        transactionNsu,
        slug,
      });

      if (!verified.paid) {
        return NextResponse.json({ received: true, verifiedPaid: false });
      }

      const applied = await applyCardLinkPaymentStatus({
        orderNsu,
        status: 'PAID',
        providerPaymentId: verified.providerPaymentId || transactionNsu,
        paidAmount: verified.paidAmount ?? (Number(body.paid_amount || 0) > 0 ? Number(body.paid_amount) / 100 : null),
        paidInstallments: verified.paidInstallments ?? (Number(body.installments || 0) > 0 ? Number(body.installments) : null),
        cardBrand: verified.cardBrand || (typeof body.capture_method === 'string' ? body.capture_method : null),
        webhookPayload: { webhook: body, verified: verified.raw },
      });

      return NextResponse.json({ received: true, ...applied });
    }

    // ── 3. ASAAS ──────────────────────────────────────────────────────────────
    if (norm === 'asaas') {
      const expectedToken = (process.env.ASAAS_WEBHOOK_TOKEN || '').trim();
      if (expectedToken) {
        const incomingToken = request.headers.get('asaas-access-token') || '';
        if (!incomingToken || !safeEqual(incomingToken, expectedToken)) {
          return NextResponse.json({ error: 'Token webhook Asaas inválido.' }, { status: 401 });
        }
      }

      const payment = (body.payment && typeof body.payment === 'object' ? body.payment : {}) as Record<string, any>;
      const paymentId = payment.id ? String(payment.id) : '';
      const subscriptionId = payment.subscription ? String(payment.subscription) : null;
      let orderNsu = String(payment.externalReference || '').trim();

      // 3A. Cobrança recorrente de Cartão em Parcela Inteligente (Asaas Subscription)
      if ((subscriptionId || orderNsu.startsWith('bvsmart_')) && paymentId) {
        const smartRes = await applyAsaasSmartWebhookPayment({
          asaasSubscriptionId: subscriptionId,
          asaasPaymentId: paymentId,
          externalReference: orderNsu || null,
          status: String(payment.status || ''),
          value: Number(payment.value || 0) > 0 ? Number(payment.value) : null,
          dueDate: payment.dueDate ? String(payment.dueDate).slice(0, 10) : null,
          invoiceUrl: typeof payment.invoiceUrl === 'string' ? payment.invoiceUrl : null,
          rawPayload: body,
        });
        if (smartRes.matched) {
          return NextResponse.json({ received: true, smartInstallment: true, ...smartRes });
        }
      }

      if (!orderNsu && payment.paymentLink) {
        const lookup = await sql`
          SELECT provider_order_nsu FROM card_payment_links
          WHERE provider = 'asaas' AND provider_preference_id = ${String(payment.paymentLink)}
          LIMIT 1
        `;
        if (lookup[0]) orderNsu = String(lookup[0].provider_order_nsu);
      }

      if (!orderNsu.startsWith('bvcard_')) {
        return NextResponse.json({ received: true, ignored: 'not_card_link' });
      }

      const mapped = mapAsaasStatus(String(payment.status || ''));
      const applied = await applyCardLinkPaymentStatus({
        orderNsu,
        status: mapped,
        providerPaymentId: payment.id ? String(payment.id) : null,
        paidAmount: Number(payment.value || 0) > 0 ? Number(payment.value) : null,
        paidInstallments: Number(payment.installmentCount || 0) > 0 ? Number(payment.installmentCount) : null,
        cardBrand:
          payment.creditCard && typeof payment.creditCard.creditCardBrand === 'string'
            ? String(payment.creditCard.creditCardBrand)
            : null,
        webhookPayload: body,
      });

      return NextResponse.json({ received: true, ...applied });
    }

    return NextResponse.json({ error: 'Provedor desconhecido.' }, { status: 404 });
  } catch (err) {
    console.error(`[CardLinks Webhook ${norm}]`, err);
    return NextResponse.json({ error: 'Erro ao processar webhook.' }, { status: 500 });
  }
}
