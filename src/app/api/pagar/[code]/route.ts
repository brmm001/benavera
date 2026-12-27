// src/app/api/pagar/[code]/route.ts
// API pública (sem vazar PII) para o paciente visualizar o resumo da compra e concluir no Checkout Transparente Mercado Pago

import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/benavera-db';
import { getMercadoPagoApiBase, isMercadoPagoConfigured } from '@/lib/mercadopago';
import {
  calculatePixTransparentAmount,
  getCardLinkProviderMeta,
  isValidCardLinkCode,
  normalizeCardLinkProvider,
} from '@/lib/card-links/pricing';
import {
  getCardLinkSettings,
  resolveEffectiveMpPublicKey,
  syncCardPaymentLinkById,
} from '@/lib/card-links/service';
import { canUseSplitPayment, readSplitPaymentState } from '@/lib/card-links/split';
import {
  calculateSmartInstallmentOptions,
  ensureSmartInstallmentSchema,
  isAsaasSmartConfigured,
  listSmartCyclesForLink,
  SMART_CONTRACT_VERSION,
} from '@/lib/card-links/smart-installment';
import { getClinicPixParceladoEligibility } from '@/lib/pix-parcelado/service';
import { calculateBiweeklyInstallmentsPreview } from '@/lib/pix-parcelado/types';

interface RealInstallmentOption {
  parcelas: number;
  valorParcela: number;
  valorTotal: number;
}

async function fetchRealMpInstallments(params: {
  publicKey: string;
  amount: number;
  maxInstallments: number;
}): Promise<RealInstallmentOption[] | null> {
  if (!params.publicKey || !Number.isFinite(params.amount) || params.amount <= 0) return null;
  try {
    const url = `${getMercadoPagoApiBase()}/v1/payment_methods/installments?public_key=${encodeURIComponent(
      params.publicKey
    )}&amount=${encodeURIComponent(params.amount.toFixed(2))}&payment_method_id=visa`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(4000),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as Array<{
      payer_costs?: Array<{
        installments?: number;
        installment_amount?: number;
        total_amount?: number;
      }>;
    }> | null;
    const costs = Array.isArray(data) && data[0]?.payer_costs ? data[0].payer_costs : null;
    if (!costs || costs.length === 0) return null;

    const mapped: RealInstallmentOption[] = [];
    for (const c of costs) {
      const parcelas = Number(c.installments || 0);
      const valorParcela = Number(c.installment_amount || 0);
      const valorTotal = Number(c.total_amount || 0);
      if (parcelas >= 1 && parcelas <= params.maxInstallments && valorParcela > 0) {
        mapped.push({
          parcelas,
          valorParcela: Math.round((valorParcela + Number.EPSILON) * 100) / 100,
          valorTotal: Math.round((valorTotal + Number.EPSILON) * 100) / 100,
        });
      }
    }
    return mapped.length > 0 ? mapped : null;
  } catch {
    return null;
  }
}

export async function GET(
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
    const [rows, settings] = await Promise.all([
      sql`
        SELECT
          l.id, l.clinic_id, l.code, l.provider, l.checkout_url, l.patient_nome, l.descricao,
          l.net_amount, l.gross_amount, l.fee_pass_through, l.max_installments,
          l.paid_installments, l.paid_amount, l.card_brand, l.status,
          l.paid_at, l.expires_at, l.metadata, l.created_at,
          l.smart_installment_enabled, l.smart_installment_max_cycles, l.payment_mode,
          l.smart_cycles_total, l.smart_cycles_paid, l.smart_cycle_amount,
          l.smart_next_due_date, l.smart_contract_version, l.smart_contract_hash,
          l.smart_contract_accepted_at,
          c.nome_fantasia AS clinic_nome, c.cnpj AS clinic_cnpj,
          c.cidade AS clinic_cidade, c.estado AS clinic_estado
        FROM card_payment_links l
        JOIN clinics c ON c.id = l.clinic_id
        WHERE l.code = ${trimmed}
        LIMIT 1
      `,
      getCardLinkSettings(),
    ]);

    let row = rows[0];
    if (!row) {
      return NextResponse.json({ error: 'Link de pagamento não encontrado.' }, { status: 404 });
    }

    // Se o paciente acabou de voltar do checkout (ou pediu ?sync=1), confirma o status em tempo real na intermediadora
    const wantsSync = request.nextUrl.searchParams.get('sync') === '1';
    if (
      wantsSync &&
      ['PENDING', 'ACTIVE_RECURRING', 'OVERDUE_RECURRING'].includes(String(row.status))
    ) {
      const synced = await syncCardPaymentLinkById(String(row.id)).catch(() => null);
      if (synced?.link) {
        row = { ...row, ...synced.link };
      }
    }

    const isExpired =
      String(row.status) === 'PENDING' &&
      row.expires_at &&
      new Date(String(row.expires_at)).getTime() < Date.now();

    const firstName = String(row.patient_nome || '').trim().split(/\s+/)[0] || '';
    const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, any>;
    const provider = normalizeCardLinkProvider(row.provider);
    const providerMeta = getCardLinkProviderMeta(provider);
    const mpReady = provider === 'mercadopago' && isMercadoPagoConfigured();
    const mpPublicKey = mpReady ? resolveEffectiveMpPublicKey(settings) : '';
    const isPendingActive = String(row.status) === 'PENDING' && !isExpired;

    const { pixAmount } = calculatePixTransparentAmount({
      netAmount: Number(row.net_amount || 0),
      feePassThrough: Boolean(row.fee_pass_through),
      benaveraTakeRatePercent: Number(meta.benaveraTakeRateUsed ?? settings.benavera_take_rate_percent ?? 0),
    });

    const maxInstallments = Number(row.max_installments || 18);
    const grossAmount = Number(row.gross_amount || 0);
    const splitPayment = readSplitPaymentState(meta);
    const transparentCardEnabled = Boolean(isPendingActive && mpReady && mpPublicKey);
    const splitPaymentEnabled = Boolean(
      transparentCardEnabled && canUseSplitPayment(grossAmount || Number(row.net_amount || 0))
    );

    const smartGlobalOk = Boolean(settings.smart_installment_enabled ?? true) && isAsaasSmartConfigured();
    const smartLinkFlag = Boolean(row.smart_installment_enabled || meta.smartInstallmentEnabled);
    const smartMaxCycles = Math.max(
      2,
      Math.min(
        Number(settings.smart_installment_max_cycles ?? 12),
        Number(row.smart_installment_max_cycles ?? meta.smartInstallmentMaxCycles ?? 12)
      )
    );
    const smartOptions =
      isPendingActive && smartLinkFlag && smartGlobalOk
        ? calculateSmartInstallmentOptions({
            netTotalAmount: Number(row.net_amount || 0),
            maxCycles: smartMaxCycles,
            feePassThrough: Boolean(row.fee_pass_through),
            gatewayMonthlyFeePercent: Number(
              meta.smartMonthlyFeePercentUsed ?? settings.smart_installment_monthly_fee_percent ?? 2.99
            ),
            gatewayFixedFeeBrl: 0.49,
            benaveraTakeRatePercent: Number(
              meta.benaveraTakeRateUsed ?? settings.benavera_take_rate_percent ?? 0
            ),
          })
        : [];
    const smartInstallmentEnabled = Boolean(
      isPendingActive && smartLinkFlag && smartGlobalOk && smartOptions.length > 0
    );

    const pixParceladoElig =
      isPendingActive && row.clinic_id
        ? await getClinicPixParceladoEligibility(String(row.clinic_id)).catch(() => null)
        : null;
    const netAmountNum = Number(row.net_amount || 0);
    const pixParceladoEnabled = Boolean(
      pixParceladoElig?.available &&
        netAmountNum >= pixParceladoElig.settings.min_amount &&
        netAmountNum <= pixParceladoElig.settings.max_amount
    );
    const pixParceladoInstallments = pixParceladoElig?.settings.max_installments ?? 4;
    const pixParceladoSchedule = pixParceladoEnabled
      ? calculateBiweeklyInstallmentsPreview(netAmountNum, pixParceladoInstallments)
      : [];

    const paymentMode = String(row.payment_mode || 'STANDARD');
    const smartCycles =
      paymentMode === 'SMART_INSTALLMENT'
        ? (await listSmartCyclesForLink(String(row.id))).map(c => ({
            cycleNumber: c.cycle_number,
            totalCycles: c.total_cycles,
            dueDate: c.due_date,
            amount: c.amount,
            status: c.status,
            paidAt: c.paid_at,
            invoiceUrl: c.status === 'OVERDUE' || c.status === 'DUNNING_REQUESTED' ? c.invoice_url : null,
          }))
        : [];
    const realInstallments =
      isPendingActive && mpReady && mpPublicKey
        ? await fetchRealMpInstallments({
            publicKey: mpPublicKey,
            amount: grossAmount || Number(row.net_amount || 0),
            maxInstallments,
          })
        : null;

    // Recupera PIX transparente já emitido se ainda estiver dentro da validade
    let activePix: {
      qrCode: string | null;
      qrCodeBase64: string | null;
      expiresAt: string | null;
      amount: number;
    } | null = null;
    if (isPendingActive && meta.transparentPix && typeof meta.transparentPix === 'object') {
      const tp = meta.transparentPix as Record<string, any>;
      const expMs = tp.expiresAt ? Date.parse(String(tp.expiresAt)) : 0;
      if (tp.qrCode && (!expMs || expMs > Date.now() + 30_000)) {
        activePix = {
          qrCode: String(tp.qrCode),
          qrCodeBase64: tp.qrCodeBase64 ? String(tp.qrCodeBase64) : null,
          expiresAt: tp.expiresAt ? String(tp.expiresAt) : null,
          amount: Number(tp.amount || pixAmount),
        };
      }
    }

    return NextResponse.json(
      {
        code: String(row.code),
        status: isExpired ? 'EXPIRED' : String(row.status),
        provider,
        clinicNome: String(row.clinic_nome || 'Clínica Parceira'),
        clinicCidade: row.clinic_cidade ? String(row.clinic_cidade) : null,
        clinicEstado: row.clinic_estado ? String(row.clinic_estado) : null,
        patientFirstName: firstName,
        descricao: String(row.descricao || ''),
        netAmount: Number(row.net_amount || 0),
        grossAmount,
        pixAmount,
        feePassThrough: Boolean(row.fee_pass_through),
        nativePassThrough: Boolean(meta.nativePassThrough),
        maxInstallments,
        installmentPreview: Array.isArray(meta.installmentPreview) ? meta.installmentPreview : [],
        realInstallments,
        checkoutUrl: isPendingActive ? row.checkout_url : null,
        mpPublicKey: isPendingActive && mpPublicKey ? mpPublicKey : null,
        transparentCardEnabled,
        transparentPixEnabled: Boolean(isPendingActive && mpReady),
        pixParceladoEnabled,
        pixParceladoAmount: netAmountNum,
        pixParceladoInstallments,
        pixParceladoSchedule,
        splitPaymentEnabled,
        splitPayment,
        paymentMode,
        smartInstallmentEnabled,
        smartInstallmentOptions: smartOptions,
        smartInstallmentTerms: {
          version: SMART_CONTRACT_VERSION,
          finePercent: Number(meta.smartFinePercentUsed ?? settings.smart_installment_fine_percent ?? 2.0),
          interestMonthlyPercent: Number(
            meta.smartInterestMonthlyPercentUsed ??
              settings.smart_installment_interest_monthly_percent ??
              1.0
          ),
          dunningEnabled: Boolean(settings.smart_installment_dunning_enabled ?? true),
          clinicCnpj: row.clinic_cnpj ? String(row.clinic_cnpj) : null,
        },
        smartRecurringState:
          paymentMode === 'SMART_INSTALLMENT'
            ? {
                cyclesTotal: Number(row.smart_cycles_total || smartCycles.length || 0),
                cyclesPaid: Number(row.smart_cycles_paid || 0),
                cycleAmount: Number(row.smart_cycle_amount || 0),
                nextDueDate: row.smart_next_due_date
                  ? String(row.smart_next_due_date).slice(0, 10)
                  : null,
                contractVersion: row.smart_contract_version
                  ? String(row.smart_contract_version)
                  : null,
                contractHash: row.smart_contract_hash ? String(row.smart_contract_hash) : null,
                contractAcceptedAt: row.smart_contract_accepted_at || null,
                cycles: smartCycles,
              }
            : null,
        activePix,
        providerLabel: providerMeta.shortLabel,
        paidInstallments: row.paid_installments ? Number(row.paid_installments) : null,
        paidAmount: row.paid_amount ? Number(row.paid_amount) : null,
        cardBrand: row.card_brand ? String(row.card_brand) : null,
        paidAt: row.paid_at || null,
        expiresAt: row.expires_at || null,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Public Pagar GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar link de pagamento.' }, { status: 500 });
  }
}
