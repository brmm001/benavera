// src/app/api/pagar/[code]/pay/route.ts
// Processamento público PCI-DSS SAQ-A do Checkout Transparente Mercado Pago (Cartão parcelado tokenizado + PIX nativo)

import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'node:crypto';
import { sql } from '@/lib/benavera-db';
import { getBaseUrl } from '@/lib/email-engine';
import {
  MercadoPagoApiError,
  createMpCardPayment,
  createMpPixPayment,
  isMercadoPagoConfigured,
} from '@/lib/mercadopago';
import {
  calculatePixTransparentAmount,
  isValidCardLinkCode,
  normalizeCardLinkProvider,
} from '@/lib/card-links/pricing';
import {
  applyCardLinkPaymentStatus,
  applyCardLinkSplitPartStatus,
  getCardLinkSettings,
} from '@/lib/card-links/service';
import {
  computeSplitAmounts,
  createInitialSplitState,
  readSplitPaymentState,
} from '@/lib/card-links/split';

function splitFullName(name: string): { firstName: string; lastName: string } {
  const parts = String(name || 'Cliente Benavera').trim().split(/\s+/).filter(Boolean);
  return {
    firstName: (parts[0] || 'Cliente').slice(0, 60),
    lastName: (parts.slice(1).join(' ') || 'Benavera').slice(0, 60),
  };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;
  const trimmed = (code || '').trim();
  if (!isValidCardLinkCode(trimmed)) {
    return NextResponse.json({ error: 'Link de pagamento inválido.' }, { status: 404 });
  }

  if (!isMercadoPagoConfigured()) {
    return NextResponse.json(
      { error: 'Checkout transparente do Mercado Pago não está configurado neste ambiente.' },
      { status: 503 }
    );
  }

  try {
    const body = await request.json().catch(() => ({} as Record<string, any>));
    const method = String(body.method || 'CARD').trim().toUpperCase();

    const [rows, settings] = await Promise.all([
      sql`SELECT * FROM card_payment_links WHERE code = ${trimmed} LIMIT 1`,
      getCardLinkSettings(),
    ]);
    const link = rows[0];
    if (!link) {
      return NextResponse.json({ error: 'Link de pagamento não encontrado.' }, { status: 404 });
    }

    if (String(link.status) === 'PAID') {
      return NextResponse.json({
        success: true,
        status: 'PAID',
        alreadyPaid: true,
        message: 'Este link já foi pago e confirmado!',
      });
    }

    const isExpired =
      link.expires_at && new Date(String(link.expires_at)).getTime() < Date.now();
    if (String(link.status) !== 'PENDING' || isExpired) {
      return NextResponse.json(
        { error: 'Este link de pagamento não está mais disponível. Solicite um novo link à clínica.' },
        { status: 400 }
      );
    }

    if (normalizeCardLinkProvider(link.provider) !== 'mercadopago') {
      return NextResponse.json(
        { error: 'Este link utiliza outra intermediadora. Utilize o botão de pagamento externo.' },
        { status: 400 }
      );
    }

    const orderNsu = String(link.provider_order_nsu);
    const baseUrl = getBaseUrl();
    const notificationUrl = `${baseUrl}/api/webhooks/card-links/mercadopago`;
    const meta = (link.metadata && typeof link.metadata === 'object' ? link.metadata : {}) as Record<string, any>;
    const existingSplit = readSplitPaymentState(meta);
    const { firstName, lastName } = splitFullName(String(link.patient_nome || 'Cliente'));

    // Proteção contra cobrança duplicada: se o 1º cartão de uma divisão já foi aprovado ou está em análise,
    // só permite concluir o 2º cartão (bloqueia cobrança integral em 1 cartão ou PIX).
    if (
      method !== 'CARD_SPLIT' &&
      existingSplit &&
      (existingSplit.card1.status === 'PAID' || existingSplit.card1.status === 'PENDING')
    ) {
      return NextResponse.json(
        {
          error:
            'O 1º cartão já foi processado nesta compra. Conclua o pagamento do saldo restante usando o 2º cartão.',
        },
        { status: 409 }
      );
    }

    // ── MODO 1B: PAGAMENTO DIVIDIDO EM 2 CARTÕES NA MESMA COMPRA ──────────────
    if (method === 'CARD_SPLIT') {
      const splitPart = Number(body.splitPart) === 2 ? 2 : 1;
      const token = String(body.token || '').trim();
      const paymentMethodId = String(body.paymentMethodId || '').trim().toLowerCase();
      const issuerId = body.issuerId ?? null;
      const maxInst = Math.max(1, Math.min(18, Number(link.max_installments || 18)));
      const installments = Math.max(1, Math.min(maxInst, Math.round(Number(body.installments || 1))));
      const totalGross = Number(link.gross_amount || link.net_amount || 0);

      if (!token) {
        return NextResponse.json(
          { error: 'Não foi possível validar os dados do cartão. Revise e tente novamente.' },
          { status: 400 }
        );
      }
      if (!paymentMethodId) {
        return NextResponse.json(
          { error: 'Bandeira do cartão não identificada. Confira o número do cartão.' },
          { status: 400 }
        );
      }

      let splitState = existingSplit;

      if (splitPart === 1) {
        if (splitState && splitState.card1.status === 'PAID') {
          return NextResponse.json({
            success: true,
            status: splitState.card2.status === 'PAID' ? 'PAID' : 'PARTIAL_PAID',
            splitPart: 1,
            splitPayment: splitState,
            message: 'O 1º cartão já foi aprovado! Agora conclua o 2º cartão.',
          });
        }
        const calc = computeSplitAmounts(totalGross, body.card1Amount);
        if (!calc.ok) {
          return NextResponse.json({ error: calc.error }, { status: 400 });
        }
        splitState = createInitialSplitState(calc.totalAmount, calc.card1Amount, calc.card2Amount);
      } else {
        if (!splitState || (splitState.card1.status !== 'PAID' && splitState.card1.status !== 'PENDING')) {
          return NextResponse.json(
            { error: 'Finalize primeiro o pagamento do 1º cartão antes de cobrar o 2º cartão.' },
            { status: 400 }
          );
        }
        if (splitState.card2.status === 'PAID') {
          return NextResponse.json({
            success: true,
            status: 'PAID',
            splitPart: 2,
            splitPayment: splitState,
            message: 'Pagamento com os 2 cartões já foi confirmado!',
          });
        }
      }

      const partChargeAmount = splitPart === 1 ? splitState.card1.amount : splitState.card2.amount;
      const rawEmail = String(body.payerEmail || link.patient_email || '').trim().toLowerCase();
      const payerEmail = rawEmail.includes('@')
        ? rawEmail
        : `pagador+${trimmed}@benavera.online`;

      const rawDoc = String(body.payerDocumentNumber || link.patient_cpf || '').replace(/\D/g, '');
      const payerDocType: 'CPF' | 'CNPJ' =
        String(body.payerDocumentType || '').toUpperCase() === 'CNPJ' || rawDoc.length === 14
          ? 'CNPJ'
          : 'CPF';

      const attemptSuffix = randomBytes(4).toString('hex');
      const result = await createMpCardPayment({
        amount: partChargeAmount,
        token,
        description: `${String(link.descricao || 'Pagamento Benavera')} (Cartão ${splitPart} de 2)`,
        installments,
        paymentMethodId,
        issuerId,
        externalReference: `${orderNsu}_p${splitPart}`,
        payerEmail,
        payerFirstName: firstName,
        payerLastName: lastName,
        payerDocumentType: payerDocType,
        payerDocumentNumber: rawDoc || undefined,
        notificationUrl,
        statementDescriptor: 'BENAVERA',
        idempotencyKey: `${orderNsu}_split_p${splitPart}_${attemptSuffix}`,
        deviceId: typeof body.deviceId === 'string' ? body.deviceId : null,
        itemId: `${trimmed}-p${splitPart}`,
      });

      if (result.approved || result.pending) {
        const applied = await applyCardLinkSplitPartStatus({
          orderNsu,
          part: splitPart,
          stateOverride: splitState,
          patch: {
            status: result.approved ? 'PAID' : 'PENDING',
            paymentId: result.id,
            installments: result.installments,
            brand: result.paymentMethodId,
            lastFour: result.cardLastFour,
            paidAt: result.approved ? new Date().toISOString() : null,
          },
          webhookPayload: result.raw,
        });

        const nextStatus = applied.bothPaid
          ? 'PAID'
          : result.approved && splitPart === 1
            ? 'PARTIAL_PAID'
            : 'PENDING';

        return NextResponse.json({
          success: true,
          status: nextStatus,
          splitPart,
          splitPayment: applied.splitState,
          message: applied.bothPaid
            ? 'Os 2 cartões foram aprovados! Compra confirmada com sucesso.'
            : splitPart === 1 && result.approved
              ? '1º cartão aprovado! Agora informe os dados do 2º cartão para concluir a compra.'
              : result.friendlyMessage,
          payment: {
            id: result.id,
            installments: result.installments,
            amount: result.transactionAmount,
            brand: result.paymentMethodId,
            lastFour: result.cardLastFour,
          },
        });
      }

      return NextResponse.json(
        {
          success: false,
          status: 'REJECTED',
          splitPart,
          statusDetail: result.statusDetail,
          error: result.friendlyMessage,
        },
        { status: 402 }
      );
    }

    // ── MODO 1: CARTÃO DE CRÉDITO TRANSPARENTE (TOKENIZADO VIA SDK V2) ───────
    if (method === 'CARD') {
      const token = String(body.token || '').trim();
      const paymentMethodId = String(body.paymentMethodId || '').trim().toLowerCase();
      const issuerId = body.issuerId ?? null;
      const maxInst = Math.max(1, Math.min(18, Number(link.max_installments || 18)));
      const installments = Math.max(1, Math.min(maxInst, Math.round(Number(body.installments || 1))));

      if (!token) {
        return NextResponse.json(
          { error: 'Não foi possível validar os dados do cartão. Revise e tente novamente.' },
          { status: 400 }
        );
      }
      if (!paymentMethodId) {
        return NextResponse.json(
          { error: 'Bandeira do cartão não identificada. Confira o número do cartão.' },
          { status: 400 }
        );
      }

      // Sempre usa o valor calculado e salvo no servidor (jamais confia em valor enviado pelo navegador)
      const chargeAmount = Number(link.gross_amount || link.net_amount || 0);
      if (chargeAmount <= 0) {
        return NextResponse.json({ error: 'Valor da cobrança inválido.' }, { status: 400 });
      }

      const rawEmail = String(body.payerEmail || link.patient_email || '').trim().toLowerCase();
      const payerEmail = rawEmail.includes('@')
        ? rawEmail
        : `pagador+${trimmed}@benavera.online`;

      const rawDoc = String(body.payerDocumentNumber || link.patient_cpf || '').replace(/\D/g, '');
      const payerDocType: 'CPF' | 'CNPJ' =
        String(body.payerDocumentType || '').toUpperCase() === 'CNPJ' || rawDoc.length === 14
          ? 'CNPJ'
          : 'CPF';

      const attemptSuffix = randomBytes(4).toString('hex');
      const result = await createMpCardPayment({
        amount: chargeAmount,
        token,
        description: String(link.descricao || 'Pagamento Benavera'),
        installments,
        paymentMethodId,
        issuerId,
        externalReference: orderNsu,
        payerEmail,
        payerFirstName: firstName,
        payerLastName: lastName,
        payerDocumentType: payerDocType,
        payerDocumentNumber: rawDoc || undefined,
        notificationUrl,
        statementDescriptor: 'BENAVERA',
        idempotencyKey: `${orderNsu}_card_${attemptSuffix}`,
        deviceId: typeof body.deviceId === 'string' ? body.deviceId : null,
        itemId: trimmed,
      });

      if (result.approved) {
        await applyCardLinkPaymentStatus({
          orderNsu,
          status: 'PAID',
          providerPaymentId: result.id,
          paidAmount: result.transactionAmount,
          paidInstallments: result.installments,
          cardBrand: result.paymentMethodId,
          webhookPayload: result.raw,
        });

        return NextResponse.json({
          success: true,
          status: 'PAID',
          message: result.friendlyMessage,
          payment: {
            id: result.id,
            installments: result.installments,
            amount: result.transactionAmount,
            brand: result.paymentMethodId,
            lastFour: result.cardLastFour,
          },
        });
      }

      if (result.pending) {
        await sql`
          UPDATE card_payment_links
          SET provider_payment_id = ${result.id}, updated_at = NOW()
          WHERE id = ${String(link.id)}::uuid
        `;
        return NextResponse.json({
          success: true,
          status: 'PENDING',
          message: result.friendlyMessage,
          payment: {
            id: result.id,
            installments: result.installments,
            amount: result.transactionAmount,
            brand: result.paymentMethodId,
          },
        });
      }

      return NextResponse.json(
        {
          success: false,
          status: 'REJECTED',
          statusDetail: result.statusDetail,
          error: result.friendlyMessage,
        },
        { status: 402 }
      );
    }

    // ── MODO 2: PIX INSTANTÂNEO TRANSPARENTE (QR CODE + COPIA E COLA) ────────
    if (method === 'PIX') {
      const { pixAmount } = calculatePixTransparentAmount({
        netAmount: Number(link.net_amount || 0),
        feePassThrough: Boolean(link.fee_pass_through),
        benaveraTakeRatePercent: Number(meta.benaveraTakeRateUsed ?? settings.benavera_take_rate_percent ?? 0),
      });

      const rawEmail = String(body.payerEmail || link.patient_email || '').trim().toLowerCase();
      const payerEmail = rawEmail.includes('@')
        ? rawEmail
        : `pagador+${trimmed}@benavera.online`;
      const rawDoc = String(body.payerDocumentNumber || link.patient_cpf || '').replace(/\D/g, '');

      const attemptSuffix = randomBytes(4).toString('hex');
      const pix = await createMpPixPayment({
        amount: pixAmount,
        description: `${String(link.descricao || 'Pagamento Benavera')} (PIX)`,
        externalReference: orderNsu,
        payerEmail,
        payerFirstName: firstName,
        payerDocument: rawDoc || null,
        notificationUrl,
        idempotencyKey: `${orderNsu}_pix_${attemptSuffix}`,
        expiresInHours: 1,
      });

      const nextMeta = {
        ...meta,
        transparentPix: {
          paymentId: pix.id,
          qrCode: pix.qrCode,
          qrCodeBase64: pix.qrCodeBase64,
          expiresAt: pix.expiresAt,
          amount: pixAmount,
        },
      };

      await sql`
        UPDATE card_payment_links
        SET provider_payment_id = ${pix.id},
            metadata = ${JSON.stringify(nextMeta)}::jsonb,
            updated_at = NOW()
        WHERE id = ${String(link.id)}::uuid
      `;

      return NextResponse.json({
        success: true,
        status: 'PENDING',
        pix: {
          paymentId: pix.id,
          amount: pixAmount,
          qrCode: pix.qrCode,
          qrCodeBase64: pix.qrCodeBase64,
          expiresAt: pix.expiresAt,
        },
      });
    }

    return NextResponse.json({ error: 'Forma de pagamento não suportada.' }, { status: 400 });
  } catch (err) {
    if (err instanceof MercadoPagoApiError) {
      console.error('[Transparent Pay MP Error]', err.status, err.message);
      return NextResponse.json(
        { error: `Mercado Pago: ${err.message}` },
        { status: err.status >= 400 && err.status < 500 ? 400 : 502 }
      );
    }
    const msg = err instanceof Error ? err.message : 'Erro ao processar pagamento.';
    console.error('[Public Pagar POST]', err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
