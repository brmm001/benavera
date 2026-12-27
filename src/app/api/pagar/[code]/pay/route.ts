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
import {
  buildDebtConfessionContract,
  calculateSmartInstallmentPlan,
  createAsaasSmartSubscription,
  ensureSmartInstallmentSchema,
  findOrCreateAsaasCustomer,
  formatIsoDateUtc,
  isAsaasSmartConfigured,
  isCyclePaidStatus,
  isValidCpfDigits,
  listAsaasSubscriptionPayments,
  mapAsaasCycleStatus,
  onlyDigits,
  recalculateSmartLinkAggregate,
  requestAsaasCycleAnticipation,
  SMART_MIN_CYCLES,
} from '@/lib/card-links/smart-installment';
import {
  PagaleveApiError,
  createPixParceladoOrder,
} from '@/lib/pix-parcelado/service';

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

  try {
    await ensureSmartInstallmentSchema();
    const body = await request.json().catch(() => ({} as Record<string, any>));
    const method = String(body.method || 'CARD').trim().toUpperCase();

    if (
      method !== 'SMART_INSTALLMENT' &&
      method !== 'PIX_PARCELADO' &&
      !isMercadoPagoConfigured()
    ) {
      return NextResponse.json(
        { error: 'Checkout transparente do Mercado Pago não está configurado neste ambiente.' },
        { status: 503 }
      );
    }

    const [rows, settings] = await Promise.all([
      sql`
        SELECT l.*, c.nome_fantasia AS clinic_nome, c.cnpj AS clinic_cnpj
        FROM card_payment_links l
        JOIN clinics c ON c.id = l.clinic_id
        WHERE l.code = ${trimmed}
        LIMIT 1
      `,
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

    if (
      String(link.payment_mode || '') === 'SMART_INSTALLMENT' &&
      ['ACTIVE_RECURRING', 'OVERDUE_RECURRING'].includes(String(link.status))
    ) {
      return NextResponse.json({
        success: true,
        status: String(link.status),
        alreadyActive: true,
        message: 'Sua Parcela Inteligente já está ativa e com cobrança mensal programada.',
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

    const orderNsu = String(link.provider_order_nsu);
    const meta = (link.metadata && typeof link.metadata === 'object' ? link.metadata : {}) as Record<string, any>;
    const existingSplit = readSplitPaymentState(meta);

    // ── MODO 4: PIX PARCELADO (4x QUINZENAIS VIA API — 100% WHITE-LABEL) ──────
    if (method === 'PIX_PARCELADO') {
      if (
        existingSplit &&
        (existingSplit.card1.status === 'PAID' || existingSplit.card1.status === 'PENDING')
      ) {
        return NextResponse.json(
          {
            error:
              'O 1º cartão da divisão já foi processado nesta compra. Conclua o pagamento no 2º cartão.',
          },
          { status: 409 }
        );
      }

      const payerName = String(body.payerName || link.patient_nome || '').trim();
      const payerCpf = onlyDigits(body.payerCpf || link.patient_cpf);
      const payerEmail = String(body.payerEmail || link.patient_email || '').trim().toLowerCase();
      const payerPhone = onlyDigits(body.payerPhone || link.patient_celular);
      const addrObj =
        body.billingAddress && typeof body.billingAddress === 'object'
          ? (body.billingAddress as Record<string, any>)
          : null;
      const payerZip = onlyDigits(addrObj?.zipCode || body.postalCode);

      if (payerName.length < 3) {
        return NextResponse.json(
          { error: 'Informe seu nome completo para continuar no Pix Parcelado.' },
          { status: 400 }
        );
      }
      if (!isValidCpfDigits(payerCpf)) {
        return NextResponse.json(
          { error: 'Informe um CPF válido (11 dígitos) para análise do Pix Parcelado.' },
          { status: 400 }
        );
      }
      if (!payerEmail.includes('@')) {
        return NextResponse.json(
          { error: 'Informe um e-mail válido para continuar no Pix Parcelado.' },
          { status: 400 }
        );
      }
      if (payerPhone.length < 10) {
        return NextResponse.json(
          { error: 'Informe um celular/WhatsApp com DDD para continuar no Pix Parcelado.' },
          { status: 400 }
        );
      }
      if (payerZip.length !== 8) {
        return NextResponse.json(
          { error: 'Informe seu CEP (8 dígitos) para validação cadastral do Pix Parcelado.' },
          { status: 400 }
        );
      }

      try {
        const created = await createPixParceladoOrder({
          session: null,
          clinicId: String(link.clinic_id),
          idempotencyKey: `cardlink_${String(link.code)}_${payerCpf}`.slice(0, 110),
          patientName: payerName,
          patientCpf: payerCpf,
          patientEmail: payerEmail,
          patientPhone: payerPhone,
          billingAddress: {
            zipCode: payerZip,
            street: addrObj?.street ? String(addrObj.street) : undefined,
            number: addrObj?.number ? String(addrObj.number) : undefined,
            neighborhood: addrObj?.neighborhood ? String(addrObj.neighborhood) : undefined,
            city: addrObj?.city ? String(addrObj.city) : undefined,
            state: addrObj?.state ? String(addrObj.state) : undefined,
          },
          internalReference: `Link #${String(link.code).toUpperCase()}`,
          amount: Number(link.net_amount || 0),
          linkedCardLinkCode: String(link.code),
        });

        return NextResponse.json({
          success: true,
          status: created.order.status,
          operationCode: created.order.operation_code,
          checkoutUrl: created.order.payment_url,
          publicUrl: created.order.public_url,
        });
      } catch (err) {
        if (err instanceof PagaleveApiError) {
          return NextResponse.json(
            { error: err.message },
            { status: err.status >= 400 && err.status < 600 ? err.status : 502 }
          );
        }
        return NextResponse.json(
          {
            error:
              err instanceof Error
                ? err.message
                : 'Não foi possível iniciar o Pix Parcelado no momento.',
          },
          { status: 400 }
        );
      }
    }

    // ── MODO 3: CARTÃO EM PARCELA INTELIGENTE (ASAAS RECORRENTE SEM LIMITE TOTAL) ──
    if (method === 'SMART_INSTALLMENT') {
      if (
        existingSplit &&
        (existingSplit.card1.status === 'PAID' || existingSplit.card1.status === 'PENDING')
      ) {
        return NextResponse.json(
          {
            error:
              'O 1º cartão da divisão já foi processado nesta compra. Conclua o pagamento no 2º cartão.',
          },
          { status: 409 }
        );
      }

      if (!Boolean(settings.smart_installment_enabled ?? true) || !Boolean(link.smart_installment_enabled)) {
        return NextResponse.json(
          { error: 'Cartão em Parcela Inteligente não está habilitado para este link.' },
          { status: 403 }
        );
      }

      if (!isAsaasSmartConfigured()) {
        return NextResponse.json(
          { error: 'Provedor Asaas não configurado neste ambiente para Parcela Inteligente.' },
          { status: 503 }
        );
      }

      if (body.contractAccepted !== true) {
        return NextResponse.json(
          {
            error:
              'É obrigatório ler e aceitar o Termo de Confissão de Dívida e Autorização de Cobrança Recorrente.',
          },
          { status: 400 }
        );
      }

      const maxAllowedCycles = Math.max(
        SMART_MIN_CYCLES,
        Math.min(
          Number(settings.smart_installment_max_cycles ?? 12),
          Number(link.smart_installment_max_cycles ?? 12)
        )
      );
      const requestedCycles = Math.round(Number(body.cycles || 0));
      if (requestedCycles < SMART_MIN_CYCLES || requestedCycles > maxAllowedCycles) {
        return NextResponse.json(
          { error: `Escolha entre ${SMART_MIN_CYCLES}x e ${maxAllowedCycles}x na Parcela Inteligente.` },
          { status: 400 }
        );
      }

      const holderName = String(body.holderName || link.patient_nome || '').trim();
      const holderCpf = onlyDigits(body.holderCpf || link.patient_cpf);
      const holderEmail = String(body.holderEmail || link.patient_email || '').trim().toLowerCase();
      const holderPhone = onlyDigits(body.holderPhone || link.patient_celular);
      const postalCode = onlyDigits(body.postalCode);
      const address = String(body.address || '').trim();
      const addressNumber = String(body.addressNumber || '').trim();
      const province = String(body.province || '').trim();

      const cardNumber = onlyDigits(body.cardNumber);
      const expiryMonth = onlyDigits(body.expiryMonth);
      const expiryYear = onlyDigits(body.expiryYear);
      const ccv = onlyDigits(body.ccv);

      if (holderName.length < 3) {
        return NextResponse.json({ error: 'Informe o nome completo do titular do cartão.' }, { status: 400 });
      }
      if (!isValidCpfDigits(holderCpf)) {
        return NextResponse.json(
          { error: 'Informe um CPF válido (obrigatório para formalização do Termo de Confissão de Dívida).' },
          { status: 400 }
        );
      }
      if (!holderEmail.includes('@')) {
        return NextResponse.json({ error: 'Informe um e-mail válido para receber os comprovantes mensais.' }, { status: 400 });
      }
      if (holderPhone.length < 10) {
        return NextResponse.json({ error: 'Informe um celular/WhatsApp com DDD válido.' }, { status: 400 });
      }
      if (postalCode.length !== 8) {
        return NextResponse.json({ error: 'Informe um CEP válido (8 dígitos) para validação antifraude.' }, { status: 400 });
      }
      if (!addressNumber) {
        return NextResponse.json({ error: 'Informe o número do endereço.' }, { status: 400 });
      }
      if (cardNumber.length < 13 || cardNumber.length > 19) {
        return NextResponse.json({ error: 'Número do cartão inválido.' }, { status: 400 });
      }
      if (Number(expiryMonth) < 1 || Number(expiryMonth) > 12 || expiryYear.length < 2) {
        return NextResponse.json({ error: 'Validade do cartão inválida (MM/AAAA).' }, { status: 400 });
      }
      if (ccv.length < 3 || ccv.length > 4) {
        return NextResponse.json({ error: 'Código de segurança (CVV) inválido.' }, { status: 400 });
      }

      const firstDueDate = formatIsoDateUtc(new Date());
      const finePercent = Number(
        meta.smartFinePercentUsed ?? settings.smart_installment_fine_percent ?? 2.0
      );
      const interestMonthlyPercent = Number(
        meta.smartInterestMonthlyPercentUsed ??
          settings.smart_installment_interest_monthly_percent ??
          1.0
      );

      // Cálculo 100% server-side (nunca confia em valores enviados pelo browser)
      const plan = calculateSmartInstallmentPlan({
        netTotalAmount: Number(link.net_amount || 0),
        cycles: requestedCycles,
        feePassThrough: Boolean(link.fee_pass_through),
        gatewayMonthlyFeePercent: Number(
          meta.smartMonthlyFeePercentUsed ?? settings.smart_installment_monthly_fee_percent ?? 2.99
        ),
        gatewayFixedFeeBrl: 0.49,
        benaveraTakeRatePercent: Number(
          meta.benaveraTakeRateUsed ?? settings.benavera_take_rate_percent ?? 0
        ),
        firstDueDate,
      });

      const contract = buildDebtConfessionContract({
        clinicName: String(link.clinic_nome || 'Clínica Parceira'),
        clinicCnpj: link.clinic_cnpj ? String(link.clinic_cnpj) : null,
        patientName: holderName,
        patientCpf: holderCpf,
        descricao: String(link.descricao || 'Tratamento Clínico'),
        cycles: plan.cycles,
        cycleAmount: plan.cycleGrossAmount,
        totalAmount: plan.grossTotalAmount,
        finePercent,
        interestMonthlyPercent,
        firstDueDate,
      });

      const remoteIp =
        (request.headers.get('x-forwarded-for') || '').split(',')[0]?.trim() ||
        request.headers.get('x-real-ip') ||
        '127.0.0.1';
      const userAgent = (request.headers.get('user-agent') || 'unknown').slice(0, 400);

      // 1. Cria/localiza cliente no Asaas
      const asaasCustomerId = await findOrCreateAsaasCustomer({
        name: holderName,
        cpfCnpj: holderCpf,
        email: holderEmail,
        mobilePhone: holderPhone,
        postalCode,
        addressNumber,
      });

      // 2. Cria assinatura recorrente com número fixo de ciclos (maxPayments) — NÃO ocupa o limite total!
      const subscription = await createAsaasSmartSubscription({
        customerId: asaasCustomerId,
        orderNsu,
        description: String(link.descricao || 'Tratamento Clínico'),
        cycleGrossAmount: plan.cycleGrossAmount,
        cycles: plan.cycles,
        firstDueDate,
        finePercent,
        interestMonthlyPercent,
        remoteIp,
        card: {
          holderName,
          number: cardNumber,
          expiryMonth,
          expiryYear,
          ccv,
        },
        holderInfo: {
          name: holderName,
          email: holderEmail,
          cpfCnpj: holderCpf,
          postalCode,
          addressNumber,
          phone: holderPhone,
        },
      });

      // 3. Consulta a 1ª cobrança gerada na assinatura
      const subPayments = await listAsaasSubscriptionPayments(subscription.id).catch(() => []);
      const firstPayment = subPayments[0] || null;
      const firstStatus = firstPayment ? mapAsaasCycleStatus(firstPayment.status) : 'CONFIRMED';
      const firstPaid = isCyclePaidStatus(firstStatus);

      // Antecipação automática opcional da 1ª parcela já capturada (se ligada no Admin)
      let firstAnticipationId: string | null = null;
      let firstAnticipationStatus: string | null = null;
      if (
        Boolean(settings.smart_installment_auto_anticipate_cycle) &&
        firstPaid &&
        firstPayment?.id
      ) {
        try {
          const ant = await requestAsaasCycleAnticipation(firstPayment.id);
          firstAnticipationId = ant.id || null;
          firstAnticipationStatus = ant.status || 'PENDING';
        } catch (antErr) {
          console.warn('[SmartInstallment] Antecipação automática do ciclo 1 indisponível:', antErr);
        }
      }

      const nextMeta = {
        ...meta,
        smartContractTextPreview: contract.text.slice(0, 1200),
        smartHolderAddress: {
          postalCode,
          address: address || 'Endereço informado no checkout',
          addressNumber,
          province: province || 'Centro',
          phone: holderPhone,
        },
        smartCardBrand: subscription.creditCard?.creditCardBrand || firstPayment?.creditCard?.creditCardBrand || null,
        smartCardLastFour: subscription.creditCard?.creditCardNumber || firstPayment?.creditCard?.creditCardNumber || null,
      };

      // 4. Persiste os dados da recorrência + trilha auditável do Termo (ZERO dados sensíveis do cartão!)
      await sql`
        UPDATE card_payment_links
        SET
          payment_mode = 'SMART_INSTALLMENT',
          asaas_customer_id = ${asaasCustomerId},
          asaas_subscription_id = ${subscription.id},
          patient_cpf = COALESCE(NULLIF(patient_cpf, ''), ${holderCpf}),
          patient_email = COALESCE(NULLIF(patient_email, ''), ${holderEmail}),
          patient_celular = COALESCE(NULLIF(patient_celular, ''), ${holderPhone}),
          card_brand = COALESCE(${nextMeta.smartCardBrand}, card_brand),
          smart_cycles_total = ${plan.cycles},
          smart_cycles_paid = ${firstPaid ? 1 : 0},
          smart_cycle_amount = ${plan.cycleGrossAmount},
          smart_next_due_date = ${plan.schedule[1]?.dueDate || null}::date,
          smart_contract_version = ${contract.version},
          smart_contract_hash = ${contract.sha256},
          smart_contract_accepted_at = NOW(),
          smart_contract_ip = ${remoteIp},
          smart_contract_user_agent = ${userAgent},
          metadata = ${JSON.stringify(nextMeta)}::jsonb,
          updated_at = NOW()
        WHERE id = ${String(link.id)}::uuid
      `;

      // 5. Persiste o cronograma completo de todas as N parcelas em card_smart_installment_cycles
      for (const item of plan.schedule) {
        const isFirst = item.cycleNumber === 1;
        const cycleStatus = isFirst ? firstStatus : 'SCHEDULED';
        const cyclePaid = isFirst && firstPaid;
        await sql`
          INSERT INTO card_smart_installment_cycles (
            card_link_id, clinic_id, cycle_number, total_cycles,
            asaas_payment_id, due_date, amount, net_clinic_amount,
            status, paid_at, anticipation_id, anticipation_status,
            payout_status, invoice_url
          ) VALUES (
            ${String(link.id)}::uuid,
            ${String(link.clinic_id)}::uuid,
            ${item.cycleNumber},
            ${plan.cycles},
            ${isFirst ? firstPayment?.id || null : null},
            ${item.dueDate}::date,
            ${item.grossAmount},
            ${item.netClinicAmount},
            ${cycleStatus},
            ${cyclePaid ? new Date().toISOString() : null}::timestamptz,
            ${isFirst ? firstAnticipationId : null},
            ${isFirst ? firstAnticipationStatus : null},
            ${cyclePaid ? 'PENDING_PAYOUT' : 'NOT_READY'},
            ${isFirst ? firstPayment?.invoiceUrl || null : null}
          )
          ON CONFLICT (card_link_id, cycle_number) DO UPDATE SET
            asaas_payment_id = COALESCE(EXCLUDED.asaas_payment_id, card_smart_installment_cycles.asaas_payment_id),
            status = EXCLUDED.status,
            updated_at = NOW()
        `;
      }

      const agg = await recalculateSmartLinkAggregate(String(link.id));

      return NextResponse.json({
        success: true,
        status: agg?.summary.linkStatus || 'ACTIVE_RECURRING',
        paymentMode: 'SMART_INSTALLMENT',
        message: `Parcela Inteligente ativada! 1ª parcela de ${plan.cycles} (${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(plan.cycleGrossAmount)}) aprovada sem ocupar o limite total do seu cartão.`,
        smart: {
          subscriptionId: subscription.id,
          cyclesTotal: plan.cycles,
          cyclesPaid: agg?.summary.paidCount ?? (firstPaid ? 1 : 0),
          cycleAmount: plan.cycleGrossAmount,
          nextDueDate: agg?.summary.nextDueDate ?? plan.schedule[1]?.dueDate ?? null,
          contractVersion: contract.version,
          contractHash: contract.sha256,
        },
      });
    }

    if (normalizeCardLinkProvider(link.provider) !== 'mercadopago') {
      return NextResponse.json(
        { error: 'Este link utiliza outra intermediadora. Utilize o botão de pagamento externo.' },
        { status: 400 }
      );
    }

    const baseUrl = getBaseUrl();
    const notificationUrl = `${baseUrl}/api/webhooks/card-links/mercadopago`;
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
