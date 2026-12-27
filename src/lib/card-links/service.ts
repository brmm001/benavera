// src/lib/card-links/service.ts
// Serviço de domínio para Cartão Parcelado via Link (configurações, emissão, sync e repasse)

import { randomBytes } from 'node:crypto';
import { sql } from '@/lib/benavera-db';
import { getBaseUrl } from '@/lib/email-engine';
import { getMercadoPagoPublicKey } from '@/lib/mercadopago';
import { createNotification } from '@/lib/application-service';
import type { SessionPayload } from '@/lib/auth';
import {
  buildCardLinkPublicUrl,
  buildCardLinkWhatsAppUrl,
  calculateCardLinkPricing,
  getCardLinkProviderMeta,
  normalizeCardLinkProvider,
  type CardLinkProvider,
  type CardLinkSettingsDTO,
  type CardLinkStatus,
} from './pricing';
import {
  checkProviderPaymentStatus,
  createProviderCardCheckout,
  getProvidersAvailability,
  resolveConfiguredProvider,
} from './providers';
import {
  applySplitPartUpdate,
  readSplitPaymentState,
  type SplitCardPart,
  type SplitPaymentState,
} from './split';
import {
  calculateSmartInstallmentOptions,
  ensureSmartInstallmentSchema,
  SMART_MAX_CYCLES_LIMIT,
  SMART_MIN_CYCLES,
  syncSmartInstallmentLinkById,
} from './smart-installment';
import { getMpPayment } from '@/lib/mercadopago';

const DEFAULT_SETTINGS: CardLinkSettingsDTO = {
  active_provider: 'mercadopago',
  default_max_installments: 12,
  fee_pass_through: true,
  mdr_percent: 4.98,
  fixed_fee_brl: 0,
  benavera_take_rate_percent: 0,
  monthly_interest_estimate_percent: 2.49,
  infinitepay_handle: null,
  mercadopago_public_key: null,
  allow_free_plan: true,
  smart_installment_enabled: true,
  smart_installment_max_cycles: 12,
  smart_installment_monthly_fee_percent: 2.99,
  smart_installment_fine_percent: 2.0,
  smart_installment_interest_monthly_percent: 1.0,
  smart_installment_auto_anticipate_cycle: false,
  smart_installment_dunning_enabled: true,
  updated_at: null,
};

export function resolveEffectiveMpPublicKey(settings?: CardLinkSettingsDTO | null): string {
  const fromSettings = String(settings?.mercadopago_public_key || '').trim();
  if (fromSettings) return fromSettings;
  return getMercadoPagoPublicKey();
}

export async function getCardLinkSettings(): Promise<CardLinkSettingsDTO> {
  try {
    await ensureSmartInstallmentSchema();
    const rows = await sql`SELECT * FROM card_link_settings WHERE id = 1 LIMIT 1`;
    const r = rows[0];
    if (!r) return DEFAULT_SETTINGS;
    return {
      active_provider: normalizeCardLinkProvider(r.active_provider),
      default_max_installments: Math.max(1, Math.min(21, Number(r.default_max_installments || 12))),
      fee_pass_through: Boolean(r.fee_pass_through ?? true),
      mdr_percent: Number(r.mdr_percent ?? 4.98),
      fixed_fee_brl: Number(r.fixed_fee_brl ?? 0),
      benavera_take_rate_percent: Number(r.benavera_take_rate_percent ?? 0),
      monthly_interest_estimate_percent: Number(r.monthly_interest_estimate_percent ?? 2.49),
      infinitepay_handle: r.infinitepay_handle ? String(r.infinitepay_handle).trim() : null,
      mercadopago_public_key: r.mercadopago_public_key ? String(r.mercadopago_public_key).trim() : null,
      allow_free_plan: Boolean(r.allow_free_plan ?? true),
      smart_installment_enabled: Boolean(r.smart_installment_enabled ?? true),
      smart_installment_max_cycles: Math.max(
        SMART_MIN_CYCLES,
        Math.min(SMART_MAX_CYCLES_LIMIT, Number(r.smart_installment_max_cycles ?? 12))
      ),
      smart_installment_monthly_fee_percent: Number(r.smart_installment_monthly_fee_percent ?? 2.99),
      smart_installment_fine_percent: Number(r.smart_installment_fine_percent ?? 2.0),
      smart_installment_interest_monthly_percent: Number(
        r.smart_installment_interest_monthly_percent ?? 1.0
      ),
      smart_installment_auto_anticipate_cycle: Boolean(
        r.smart_installment_auto_anticipate_cycle ?? false
      ),
      smart_installment_dunning_enabled: Boolean(r.smart_installment_dunning_enabled ?? true),
      updated_at: r.updated_at ? String(r.updated_at) : null,
    };
  } catch (err) {
    console.warn('[CardLinks] Falha ao ler card_link_settings, usando defaults:', err);
    return DEFAULT_SETTINGS;
  }
}

export async function updateCardLinkSettings(
  patch: Partial<CardLinkSettingsDTO>,
  updatedByUserId?: string | null
): Promise<CardLinkSettingsDTO> {
  const current = await getCardLinkSettings();
  const nextProvider = patch.active_provider
    ? normalizeCardLinkProvider(patch.active_provider)
    : current.active_provider;
  const meta = getCardLinkProviderMeta(nextProvider);

  const nextMaxInstallments = Math.max(
    1,
    Math.min(
      meta.maxInstallments,
      Math.round(Number(patch.default_max_installments ?? current.default_max_installments))
    )
  );
  const nextFeePassThrough =
    typeof patch.fee_pass_through === 'boolean' ? patch.fee_pass_through : current.fee_pass_through;
  const nextMdr = Math.max(0, Math.min(25, Number(patch.mdr_percent ?? current.mdr_percent)));
  const nextFixed = Math.max(0, Math.min(100, Number(patch.fixed_fee_brl ?? current.fixed_fee_brl)));
  const nextTakeRate = Math.max(
    0,
    Math.min(25, Number(patch.benavera_take_rate_percent ?? current.benavera_take_rate_percent))
  );
  const nextMonthlyEst = Math.max(
    0,
    Math.min(
      15,
      Number(patch.monthly_interest_estimate_percent ?? current.monthly_interest_estimate_percent)
    )
  );
  const nextHandle =
    patch.infinitepay_handle !== undefined
      ? (String(patch.infinitepay_handle || '').trim().replace(/^@/, '') || null)
      : current.infinitepay_handle;
  const nextMpPublicKey =
    patch.mercadopago_public_key !== undefined
      ? (String(patch.mercadopago_public_key || '').trim() || null)
      : (current.mercadopago_public_key ?? null);
  const nextAllowFree =
    typeof patch.allow_free_plan === 'boolean' ? patch.allow_free_plan : current.allow_free_plan;
  const nextSmartEnabled =
    typeof patch.smart_installment_enabled === 'boolean'
      ? patch.smart_installment_enabled
      : Boolean(current.smart_installment_enabled ?? true);
  const nextSmartMaxCycles = Math.max(
    SMART_MIN_CYCLES,
    Math.min(
      SMART_MAX_CYCLES_LIMIT,
      Math.round(Number(patch.smart_installment_max_cycles ?? current.smart_installment_max_cycles ?? 12))
    )
  );
  const nextSmartMonthlyFee = Math.max(
    0,
    Math.min(
      25,
      Number(patch.smart_installment_monthly_fee_percent ?? current.smart_installment_monthly_fee_percent ?? 2.99)
    )
  );
  // Multa legal CDC limitada a 2%
  const nextSmartFine = Math.max(
    0,
    Math.min(2, Number(patch.smart_installment_fine_percent ?? current.smart_installment_fine_percent ?? 2.0))
  );
  const nextSmartInterest = Math.max(
    0,
    Math.min(
      2,
      Number(
        patch.smart_installment_interest_monthly_percent ??
          current.smart_installment_interest_monthly_percent ??
          1.0
      )
    )
  );
  const nextSmartAutoAnticipate =
    typeof patch.smart_installment_auto_anticipate_cycle === 'boolean'
      ? patch.smart_installment_auto_anticipate_cycle
      : Boolean(current.smart_installment_auto_anticipate_cycle ?? false);
  const nextSmartDunning =
    typeof patch.smart_installment_dunning_enabled === 'boolean'
      ? patch.smart_installment_dunning_enabled
      : Boolean(current.smart_installment_dunning_enabled ?? true);

  await sql`
    INSERT INTO card_link_settings (
      id, active_provider, default_max_installments, fee_pass_through,
      mdr_percent, fixed_fee_brl, benavera_take_rate_percent,
      monthly_interest_estimate_percent, infinitepay_handle, mercadopago_public_key, allow_free_plan,
      smart_installment_enabled, smart_installment_max_cycles, smart_installment_monthly_fee_percent,
      smart_installment_fine_percent, smart_installment_interest_monthly_percent,
      smart_installment_auto_anticipate_cycle, smart_installment_dunning_enabled,
      updated_by, updated_at
    ) VALUES (
      1, ${nextProvider}, ${nextMaxInstallments}, ${nextFeePassThrough},
      ${nextMdr}, ${nextFixed}, ${nextTakeRate},
      ${nextMonthlyEst}, ${nextHandle}, ${nextMpPublicKey}, ${nextAllowFree},
      ${nextSmartEnabled}, ${nextSmartMaxCycles}, ${nextSmartMonthlyFee},
      ${nextSmartFine}, ${nextSmartInterest},
      ${nextSmartAutoAnticipate}, ${nextSmartDunning},
      ${updatedByUserId || null}::uuid, NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      active_provider = EXCLUDED.active_provider,
      default_max_installments = EXCLUDED.default_max_installments,
      fee_pass_through = EXCLUDED.fee_pass_through,
      mdr_percent = EXCLUDED.mdr_percent,
      fixed_fee_brl = EXCLUDED.fixed_fee_brl,
      benavera_take_rate_percent = EXCLUDED.benavera_take_rate_percent,
      monthly_interest_estimate_percent = EXCLUDED.monthly_interest_estimate_percent,
      infinitepay_handle = EXCLUDED.infinitepay_handle,
      mercadopago_public_key = EXCLUDED.mercadopago_public_key,
      allow_free_plan = EXCLUDED.allow_free_plan,
      smart_installment_enabled = EXCLUDED.smart_installment_enabled,
      smart_installment_max_cycles = EXCLUDED.smart_installment_max_cycles,
      smart_installment_monthly_fee_percent = EXCLUDED.smart_installment_monthly_fee_percent,
      smart_installment_fine_percent = EXCLUDED.smart_installment_fine_percent,
      smart_installment_interest_monthly_percent = EXCLUDED.smart_installment_interest_monthly_percent,
      smart_installment_auto_anticipate_cycle = EXCLUDED.smart_installment_auto_anticipate_cycle,
      smart_installment_dunning_enabled = EXCLUDED.smart_installment_dunning_enabled,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
  `;

  return getCardLinkSettings();
}

function generateLinkCode(): string {
  return randomBytes(8).toString('hex'); // 16 hex chars
}

export interface CreateCardPaymentLinkInput {
  clinicId: string;
  createdByUserId?: string | null;
  patientId?: string | null;
  applicationId?: string | null;
  patientNome: string;
  patientCpf?: string | null;
  patientEmail?: string | null;
  patientCelular?: string | null;
  descricao: string;
  netAmount: number;
  maxInstallments?: number;
  feePassThrough?: boolean;
  providerOverride?: CardLinkProvider;
  expiresInDays?: number;
  smartInstallmentEnabled?: boolean;
  smartInstallmentMaxCycles?: number;
}

export async function createCardPaymentLink(input: CreateCardPaymentLinkInput) {
  const settings = await getCardLinkSettings();
  const preferredProvider = input.providerOverride || settings.active_provider;
  const activeProvider = resolveConfiguredProvider(preferredProvider, settings);
  if (!activeProvider) {
    throw new Error(
      'Nenhuma intermediadora de cartão está configurada no momento. Configure InfinitePay, Mercado Pago ou Asaas em /admin/cartao-links.'
    );
  }

  const netAmount = Number(input.netAmount);
  if (!Number.isFinite(netAmount) || netAmount < 50 || netAmount > 250000) {
    throw new Error('Informe um valor líquido entre R$ 50,00 e R$ 250.000,00.');
  }

  const patientNome = String(input.patientNome || '').trim();
  if (patientNome.length < 3) {
    throw new Error('Informe o nome completo do paciente.');
  }

  const descricao = String(input.descricao || '').trim();
  if (descricao.length < 3) {
    throw new Error('Informe a descrição do procedimento/tratamento.');
  }

  const clinicRows = await sql`
    SELECT id, nome_fantasia, ativo, smart_installment_default_enabled, smart_installment_default_max_cycles
    FROM clinics WHERE id = ${input.clinicId}::uuid LIMIT 1
  `;
  const clinic = clinicRows[0];
  if (!clinic || !clinic.ativo) {
    throw new Error('Clínica não encontrada ou inativa.');
  }

  const globalSmartEnabled = Boolean(settings.smart_installment_enabled ?? true);
  const globalSmartMaxCycles = Math.max(
    SMART_MIN_CYCLES,
    Math.min(SMART_MAX_CYCLES_LIMIT, Number(settings.smart_installment_max_cycles ?? 12))
  );
  const clinicDefaultSmart = Boolean(clinic.smart_installment_default_enabled ?? false);
  const clinicDefaultCycles = Math.max(
    SMART_MIN_CYCLES,
    Math.min(globalSmartMaxCycles, Number(clinic.smart_installment_default_max_cycles ?? 12))
  );

  const smartEnabledForLink =
    globalSmartEnabled &&
    (typeof input.smartInstallmentEnabled === 'boolean'
      ? input.smartInstallmentEnabled
      : clinicDefaultSmart);
  const smartMaxCyclesForLink = smartEnabledForLink
    ? Math.max(
        SMART_MIN_CYCLES,
        Math.min(
          globalSmartMaxCycles,
          Math.round(Number(input.smartInstallmentMaxCycles ?? clinicDefaultCycles))
        )
      )
    : null;

  const meta = getCardLinkProviderMeta(activeProvider);
  const feePassThrough =
    typeof input.feePassThrough === 'boolean' ? input.feePassThrough : settings.fee_pass_through;

  const pricing = calculateCardLinkPricing({
    netAmount,
    provider: activeProvider,
    feePassThrough,
    mdrPercent:
      activeProvider === settings.active_provider ? settings.mdr_percent : meta.defaultMdrPercent,
    fixedFeeBrl:
      activeProvider === settings.active_provider
        ? settings.fixed_fee_brl
        : meta.defaultFixedFeeBrl,
    benaveraTakeRatePercent: settings.benavera_take_rate_percent,
    maxInstallments: input.maxInstallments ?? settings.default_max_installments,
    monthlyInterestEstimatePercent: settings.monthly_interest_estimate_percent,
  });

  const code = generateLinkCode();
  const orderNsu = `bvcard_${code}_${Date.now()}`;
  const expiresDays = Math.max(1, Math.min(30, Number(input.expiresInDays || 7)));
  const expiresAt = new Date(Date.now() + expiresDays * 24 * 60 * 60 * 1000);

  const createdCheckout = await createProviderCardCheckout(activeProvider, {
    code,
    orderNsu,
    descricao,
    grossAmount: pricing.grossAmount,
    maxInstallments: pricing.maxInstallments,
    patientNome,
    patientEmail: input.patientEmail,
    patientCelular: input.patientCelular,
    patientCpf: input.patientCpf,
    settings,
  });

  const smartInstallmentOptions = smartEnabledForLink && smartMaxCyclesForLink
    ? calculateSmartInstallmentOptions({
        netTotalAmount: pricing.netAmount,
        maxCycles: smartMaxCyclesForLink,
        feePassThrough,
        gatewayMonthlyFeePercent: Number(settings.smart_installment_monthly_fee_percent ?? 2.99),
        gatewayFixedFeeBrl: 0.49,
        benaveraTakeRatePercent: settings.benavera_take_rate_percent,
      })
    : [];

  const metadataJson = JSON.stringify({
    installmentPreview: pricing.installmentPreview,
    nativePassThrough: pricing.nativePassThrough,
    mdrPercentUsed:
      activeProvider === settings.active_provider ? settings.mdr_percent : meta.defaultMdrPercent,
    benaveraTakeRateUsed: settings.benavera_take_rate_percent,
    smartInstallmentEnabled: smartEnabledForLink,
    smartInstallmentMaxCycles: smartMaxCyclesForLink,
    smartInstallmentOptions,
    smartMonthlyFeePercentUsed: Number(settings.smart_installment_monthly_fee_percent ?? 2.99),
    smartFinePercentUsed: Number(settings.smart_installment_fine_percent ?? 2.0),
    smartInterestMonthlyPercentUsed: Number(settings.smart_installment_interest_monthly_percent ?? 1.0),
  });

  const inserted = await sql`
    INSERT INTO card_payment_links (
      code, clinic_id, patient_id, application_id, created_by_user_id,
      provider, provider_order_nsu, provider_preference_id, checkout_url,
      patient_nome, patient_cpf, patient_email, patient_celular,
      descricao, net_amount, gross_amount, gateway_fee_estimated, benavera_fee_amount,
      fee_pass_through, max_installments, status, payout_status, expires_at, metadata,
      smart_installment_enabled, smart_installment_max_cycles, payment_mode
    ) VALUES (
      ${code},
      ${input.clinicId}::uuid,
      ${input.patientId || null}::uuid,
      ${input.applicationId || null}::uuid,
      ${input.createdByUserId || null}::uuid,
      ${activeProvider},
      ${orderNsu},
      ${createdCheckout.providerPreferenceId},
      ${createdCheckout.checkoutUrl},
      ${patientNome},
      ${input.patientCpf || null},
      ${input.patientEmail ? input.patientEmail.trim().toLowerCase() : null},
      ${input.patientCelular || null},
      ${descricao},
      ${pricing.netAmount},
      ${pricing.grossAmount},
      ${pricing.gatewayFeeEstimated},
      ${pricing.benaveraFeeAmount},
      ${pricing.feePassThrough},
      ${pricing.maxInstallments},
      'PENDING',
      'NOT_READY',
      ${expiresAt.toISOString()},
      ${metadataJson}::jsonb,
      ${smartEnabledForLink},
      ${smartMaxCyclesForLink},
      'STANDARD'
    )
    RETURNING *
  `;

  const row = inserted[0];
  const publicUrl = buildCardLinkPublicUrl(code, getBaseUrl());
  const whatsappUrl = buildCardLinkWhatsAppUrl({
    phone: input.patientCelular,
    patientName: patientNome,
    clinicName: String(clinic.nome_fantasia || 'Clínica Parceira'),
    descricao,
    netAmount: pricing.netAmount,
    maxInstallments: pricing.maxInstallments,
    payUrl: publicUrl,
  });

  return {
    link: row,
    publicUrl,
    checkoutUrl: createdCheckout.checkoutUrl,
    whatsappUrl,
    pricing,
  };
}

export async function applyCardLinkPaymentStatus(params: {
  orderNsu: string;
  status: CardLinkStatus;
  providerPaymentId?: string | null;
  paidAmount?: number | null;
  paidInstallments?: number | null;
  cardBrand?: string | null;
  webhookPayload?: unknown;
}): Promise<{ updated: boolean; linkId?: string; newlyPaid?: boolean }> {
  const rows = await sql`
    SELECT l.*, c.nome_fantasia AS clinic_nome
    FROM card_payment_links l
    LEFT JOIN clinics c ON c.id = l.clinic_id
    WHERE l.provider_order_nsu = ${params.orderNsu}
    LIMIT 1
  `;
  const existing = rows[0];
  if (!existing) return { updated: false };

  const prevStatus = String(existing.status || 'PENDING');
  const newlyPaid = prevStatus !== 'PAID' && params.status === 'PAID';
  const payloadJson = params.webhookPayload ? JSON.stringify(params.webhookPayload) : null;

  await sql`
    UPDATE card_payment_links
    SET
      status = ${params.status},
      provider_payment_id = COALESCE(${params.providerPaymentId || null}, provider_payment_id),
      paid_amount = COALESCE(${params.paidAmount ?? null}, paid_amount),
      paid_installments = COALESCE(${params.paidInstallments ?? null}, paid_installments),
      card_brand = COALESCE(${params.cardBrand || null}, card_brand),
      paid_at = CASE WHEN ${params.status === 'PAID'} AND paid_at IS NULL THEN NOW() ELSE paid_at END,
      payout_status = CASE
        WHEN ${params.status === 'PAID'} AND payout_status = 'NOT_READY' THEN 'PENDING_PAYOUT'
        ELSE payout_status
      END,
      webhook_payload = COALESCE(${payloadJson}::jsonb, webhook_payload),
      updated_at = NOW()
    WHERE id = ${String(existing.id)}::uuid
  `;

  if (newlyPaid) {
    try {
      const recipients = await sql`
        SELECT id, role::text AS role FROM users
        WHERE ativo = true
          AND (
            clinic_id = ${String(existing.clinic_id)}::uuid
            OR role::text IN ('BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO')
          )
      `;
      const netBrl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
        Number(existing.net_amount || 0)
      );
      const parcLabel = params.paidInstallments ? ` em ${params.paidInstallments}x` : '';
      await Promise.all(
        recipients.map(u => {
          const isStaff = String(u.role).startsWith('BENAVERA_');
          return createNotification({
            userId: String(u.id),
            clinicId: String(existing.clinic_id),
            tipo: 'CARD_LINK_PAID',
            titulo: `💳 Cartão pago${parcLabel} — ${String(existing.patient_nome)}`,
            mensagem: `Pagamento de ${netBrl} líquidos confirmado (${String(existing.descricao)}).`,
            link: isStaff ? '/admin/cartao-links' : '/cartao-link',
          });
        })
      );
    } catch (err) {
      console.error('[CardLink Paid Notification]', err);
    }
  }

  return { updated: true, linkId: String(existing.id), newlyPaid };
}

/**
 * Atualiza o status de uma das partes (Cartão 1 ou Cartão 2) de um pagamento dividido.
 * Só conclui o link como `PAID` (e libera o repasse à clínica) quando AMBOS os cartões estão `PAID`.
 */
export async function applyCardLinkSplitPartStatus(params: {
  orderNsu: string;
  part: 1 | 2;
  patch: Partial<SplitCardPart>;
  stateOverride?: SplitPaymentState;
  webhookPayload?: unknown;
}): Promise<{
  updated: boolean;
  bothPaid: boolean;
  splitState: SplitPaymentState | null;
}> {
  const rows = await sql`
    SELECT id, status, metadata, provider_order_nsu
    FROM card_payment_links
    WHERE provider_order_nsu = ${params.orderNsu}
    LIMIT 1
  `;
  const existing = rows[0];
  if (!existing) return { updated: false, bothPaid: false, splitState: null };

  const meta =
    existing.metadata && typeof existing.metadata === 'object'
      ? ({ ...(existing.metadata as Record<string, unknown>) } as Record<string, unknown>)
      : {};

  const currentSplit = params.stateOverride || readSplitPaymentState(meta);
  if (!currentSplit) return { updated: false, bothPaid: false, splitState: null };

  const { nextState, bothPaid, totalPaidAmount, combinedBrand } = applySplitPartUpdate(
    currentSplit,
    params.part,
    params.patch
  );

  meta.splitPayment = nextState;

  await sql`
    UPDATE card_payment_links
    SET
      metadata = ${JSON.stringify(meta)}::jsonb,
      provider_payment_id = COALESCE(${params.patch.paymentId || null}, provider_payment_id),
      updated_at = NOW()
    WHERE id = ${String(existing.id)}::uuid
  `;

  if (bothPaid && String(existing.status) !== 'PAID') {
    const combinedPaymentIds = [nextState.card1.paymentId, nextState.card2.paymentId]
      .filter(Boolean)
      .join(',');

    await applyCardLinkPaymentStatus({
      orderNsu: params.orderNsu,
      status: 'PAID',
      providerPaymentId: combinedPaymentIds || null,
      paidAmount: totalPaidAmount,
      paidInstallments: nextState.card1.installments ?? nextState.card2.installments ?? 1,
      cardBrand: combinedBrand,
      webhookPayload: params.webhookPayload ?? { splitPayment: nextState },
    });
  }

  return { updated: true, bothPaid, splitState: nextState };
}

export async function syncCardPaymentLinkById(id: string) {
  const rows = await sql`SELECT * FROM card_payment_links WHERE id = ${id}::uuid LIMIT 1`;
  const link = rows[0];
  if (!link) return null;

  if (String(link.status) === 'PAID') {
    return { link, synced: false };
  }

  // Se o link foi ativado em Cartão em Parcela Inteligente (Asaas Recorrente), sincronizar todos os ciclos
  if (String(link.payment_mode || '') === 'SMART_INSTALLMENT' && link.asaas_subscription_id) {
    return syncSmartInstallmentLinkById(id);
  }

  // Se há pagamento dividido em 2 cartões com alguma parte PENDING, sincronizar cada parte no Mercado Pago
  const splitState = readSplitPaymentState(link.metadata);
  if (splitState && normalizeCardLinkProvider(link.provider) === 'mercadopago') {
    let anySynced = false;
    for (const part of [1, 2] as const) {
      const cardPart = part === 1 ? splitState.card1 : splitState.card2;
      if (cardPart.paymentId && cardPart.status === 'PENDING') {
        try {
          const mp = await getMpPayment(cardPart.paymentId);
          const st = String(mp.status || '').toLowerCase();
          if (st === 'approved') {
            await applyCardLinkSplitPartStatus({
              orderNsu: String(link.provider_order_nsu),
              part,
              patch: {
                status: 'PAID',
                paymentId: String(mp.id),
                installments: mp.installments ? Number(mp.installments) : cardPart.installments,
                brand: mp.payment_method_id ? String(mp.payment_method_id) : cardPart.brand,
                paidAt: new Date().toISOString(),
              },
              webhookPayload: mp,
            });
            anySynced = true;
          } else if (st === 'rejected' || st === 'cancelled') {
            await applyCardLinkSplitPartStatus({
              orderNsu: String(link.provider_order_nsu),
              part,
              patch: { status: 'REJECTED' },
            });
            anySynced = true;
          }
        } catch {
          // silencioso
        }
      }
    }
    if (anySynced) {
      const freshSplit = await sql`SELECT * FROM card_payment_links WHERE id = ${id}::uuid LIMIT 1`;
      return { link: freshSplit[0] || link, synced: true, paid: String(freshSplit[0]?.status) === 'PAID' };
    }
    return { link, synced: false };
  }

  const settings = await getCardLinkSettings();
  const check = await checkProviderPaymentStatus({
    provider: normalizeCardLinkProvider(link.provider),
    orderNsu: String(link.provider_order_nsu),
    providerPaymentId: link.provider_payment_id ? String(link.provider_payment_id) : null,
    providerPreferenceId: link.provider_preference_id ? String(link.provider_preference_id) : null,
    settings,
  });

  if (check.paid || check.status !== String(link.status)) {
    await applyCardLinkPaymentStatus({
      orderNsu: String(link.provider_order_nsu),
      status: check.status,
      providerPaymentId: check.providerPaymentId,
      paidAmount: check.paidAmount,
      paidInstallments: check.paidInstallments,
      cardBrand: check.cardBrand,
      webhookPayload: check.raw,
    });
  }

  const fresh = await sql`SELECT * FROM card_payment_links WHERE id = ${id}::uuid LIMIT 1`;
  return { link: fresh[0] || link, synced: true, paid: check.paid };
}

export async function markCardLinkPayoutCompleted(
  id: string,
  actor: SessionPayload,
  note?: string
) {
  const rows = await sql`SELECT id, status, clinic_id, patient_nome, net_amount FROM card_payment_links WHERE id = ${id}::uuid LIMIT 1`;
  const link = rows[0];
  if (!link) return { success: false, error: 'Cobrança não encontrada.' };
  if (String(link.status) !== 'PAID') {
    return { success: false, error: 'Só é possível marcar repasse concluído após o pagamento ser confirmado.' };
  }
  const cleanNote = note?.trim() || `Repasse PIX confirmado por ${actor.name}.`;
  await sql`
    UPDATE card_payment_links
    SET payout_status = 'PAID_OUT', payout_paid_at = NOW(), payout_note = ${cleanNote}, updated_at = NOW()
    WHERE id = ${id}::uuid
  `;
  return { success: true };
}

export { getProvidersAvailability };
