// src/lib/pix-parcelado/service.ts
// Serviço de domínio Pix Parcelado — suporta API Direta (padrão) e WooCommerce auxiliar (opcional).
// Regras de segurança e white-label:
// - Experiência 100% white-label ("Pix Parcelado") para clínicas e pacientes (sem citar nome de provedor).
// - Isolamento multi-tenant rigoroso por clinic_id.
// - Idempotência na criação de pedidos, captura e webhooks.
// - Reconfirmação obrigatória no servidor antes de marcar qualquer pagamento como PAID.
// - LGPD: dados clínicos sensíveis nunca são enviados à API externa; sem PII em logs.

import { createHash, randomBytes } from 'node:crypto';
import { sql } from '@/lib/benavera-db';
import { createNotification } from '@/lib/application-service';
import type { SessionPayload } from '@/lib/auth';
import { getBaseUrl } from '@/lib/email-engine';
import {
  buildPixParceladoPublicPayUrl,
  buildPixParceladoReturnUrl,
  buildPixParceladoWhatsAppUrl,
  buildSanitizedExternalServiceLabel,
  calculateBiweeklyInstallmentsPreview,
  isValidCpfDigits,
  isValidPixParceladoCode,
  mapWooOrderStatusToPixParcelado,
  maskCpfForStorage,
  normalizeIdempotencyKey,
  onlyDigits,
  roundBrl,
  toCents,
  type PixParceladoBillingAddress,
  type PixParceladoEnvironment,
  type PixParceladoIntegrationMode,
  type PixParceladoOrderDTO,
  type PixParceladoSettingsDTO,
  type PixParceladoStatus,
  type SplitAuthorizationStatus,
} from './types';
import {
  buildPagaleveSplitBlueprint,
  evaluatePagaleveSplitReadiness,
} from './split-architecture';
import {
  PagaleveApiError,
  createPagaleveCheckout,
  createPagalevePaymentCapture,
  getPagaleveApiConfig,
  getPagaleveCheckout,
  getPagalevePayment,
  isPagaleveApiConfigured,
  isPagaleveWebhookSecretConfigured,
  mapPagaleveStateToPixParcelado,
  refundPagalevePayment,
  verifyPagaleveWebhookToken,
} from './pagaleve-api-client';
import {
  WooCommerceApiError,
  cancelWooOrder,
  createDynamicWooOrder,
  extractWooOrderMeta,
  getWooOrderById,
  isWooPagaleveConfigured,
  isWooWebhookPing,
  isWooWebhookSecretConfigured,
  verifyWooWebhookSignature,
} from './woo-client';

let _schemaEnsured = false;

export async function ensurePixParceladoSchema(): Promise<void> {
  if (_schemaEnsured) return;
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS pix_parcelado_settings (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        enabled_global BOOLEAN NOT NULL DEFAULT FALSE,
        integration_mode VARCHAR(20) NOT NULL DEFAULT 'direct_api',
        environment VARCHAR(20) NOT NULL DEFAULT 'sandbox',
        allow_real_transactions BOOLEAN NOT NULL DEFAULT FALSE,
        woo_base_url TEXT NOT NULL DEFAULT 'https://pagamentos.benavera.com.br',
        default_payment_method VARCHAR(60) NOT NULL DEFAULT 'pagaleve',
        min_amount NUMERIC(12,2) NOT NULL DEFAULT 50.00,
        max_amount NUMERIC(12,2) NOT NULL DEFAULT 15000.00,
        max_installments SMALLINT NOT NULL DEFAULT 4,
        marketplace_split_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        marketplace_provider_id VARCHAR(100) NULL,
        default_benavera_fee_percent NUMERIC(5,2) NOT NULL DEFAULT 0.00,
        split_authorization_status VARCHAR(40) NOT NULL DEFAULT 'PENDING_PAGALEVE_APPROVAL',
        split_authorized_at TIMESTAMPTZ NULL,
        split_authorization_reference VARCHAR(120) NULL,
        updated_by UUID NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      ALTER TABLE pix_parcelado_settings
        ADD COLUMN IF NOT EXISTS integration_mode VARCHAR(20) NOT NULL DEFAULT 'direct_api'
    `;
    await sql`
      INSERT INTO pix_parcelado_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING
    `;
    await sql`
      ALTER TABLE clinics
        ADD COLUMN IF NOT EXISTS pix_parcelado_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS pagaleve_seller_provider_id VARCHAR(100) NULL,
        ADD COLUMN IF NOT EXISTS pagaleve_seller_status VARCHAR(30) NOT NULL DEFAULT 'NOT_ONBOARDED',
        ADD COLUMN IF NOT EXISTS pagaleve_benavera_fee_percent NUMERIC(5,2) NULL
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS pix_parcelado_orders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        operation_code VARCHAR(32) NOT NULL UNIQUE,
        idempotency_key VARCHAR(120) NOT NULL UNIQUE,
        clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
        created_by_user_id UUID NULL,
        patient_id UUID NULL,
        patient_name VARCHAR(160) NOT NULL,
        patient_cpf_masked VARCHAR(24) NULL,
        patient_email VARCHAR(160) NULL,
        patient_phone VARCHAR(30) NULL,
        service_label VARCHAR(160) NOT NULL,
        internal_reference VARCHAR(180) NULL,
        amount NUMERIC(12,2) NOT NULL,
        currency VARCHAR(3) NOT NULL DEFAULT 'BRL',
        installments_plan SMALLINT NOT NULL DEFAULT 4,
        integration_mode VARCHAR(20) NOT NULL DEFAULT 'direct_api',
        environment VARCHAR(20) NOT NULL DEFAULT 'sandbox',
        woo_order_id BIGINT NULL UNIQUE,
        woo_order_key VARCHAR(120) NULL,
        woo_order_status VARCHAR(40) NULL,
        pagaleve_checkout_id VARCHAR(120) NULL,
        pagaleve_payment_id VARCHAR(120) NULL,
        payment_url TEXT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
        verified_on_server BOOLEAN NOT NULL DEFAULT FALSE,
        verified_at TIMESTAMPTZ NULL,
        checkout_expires_at TIMESTAMPTZ NULL,
        capture_attempted_at TIMESTAMPTZ NULL,
        paid_at TIMESTAMPTZ NULL,
        cancelled_at TIMESTAMPTZ NULL,
        refunded_at TIMESTAMPTZ NULL,
        refund_id VARCHAR(120) NULL,
        split_mode VARCHAR(40) NOT NULL DEFAULT 'NONE_PENDING_APPROVAL',
        split_plan_preview JSONB NULL,
        last_webhook_delivery_id VARCHAR(120) NULL,
        metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      ALTER TABLE pix_parcelado_orders
        ADD COLUMN IF NOT EXISTS integration_mode VARCHAR(20) NOT NULL DEFAULT 'direct_api',
        ADD COLUMN IF NOT EXISTS checkout_expires_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS capture_attempted_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS refund_id VARCHAR(120) NULL
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_pix_parcelado_orders_clinic_created
        ON pix_parcelado_orders (clinic_id, created_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_pix_parcelado_orders_status
        ON pix_parcelado_orders (status, created_at DESC)
    `;
    await sql`
      CREATE INDEX IF NOT EXISTS idx_pix_parcelado_orders_checkout_id
        ON pix_parcelado_orders (pagaleve_checkout_id)
        WHERE pagaleve_checkout_id IS NOT NULL
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS pix_parcelado_webhook_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        delivery_id VARCHAR(120) NOT NULL UNIQUE,
        topic VARCHAR(60) NOT NULL,
        woo_order_id BIGINT NULL,
        event_hash VARCHAR(64) NOT NULL,
        mapped_status VARCHAR(30) NULL,
        server_verified BOOLEAN NOT NULL DEFAULT FALSE,
        processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    _schemaEnsured = true;
  } catch (err) {
    console.error('[PixParcelado] Falha ao garantir schema:', err instanceof Error ? err.message : 'erro');
    throw err;
  }
}

function getSiteOrigin(): string {
  try {
    const raw = getBaseUrl();
    if (raw && raw.startsWith('http')) return raw.replace(/\/+$/, '');
  } catch {
    // fallback
  }
  return String(process.env.NEXT_PUBLIC_SITE_URL || 'https://www.benavera.com.br')
    .trim()
    .replace(/\/+$/, '');
}

function mapSettingsRow(row: any): PixParceladoSettingsDTO {
  const mode: PixParceladoIntegrationMode =
    row?.integration_mode === 'woocommerce' ? 'woocommerce' : 'direct_api';
  return {
    enabled_global: Boolean(row?.enabled_global),
    integration_mode: mode,
    environment: row?.environment === 'production' ? 'production' : 'sandbox',
    allow_real_transactions: Boolean(row?.allow_real_transactions),
    woo_base_url: String(
      row?.woo_base_url || process.env.WOO_PAGALEVE_BASE_URL || 'https://pagamentos.benavera.com.br'
    ).trim(),
    default_payment_method: String(row?.default_payment_method || 'pagaleve').trim() || 'pagaleve',
    min_amount: Number(row?.min_amount ?? 50),
    max_amount: Number(row?.max_amount ?? 15000),
    max_installments: Math.max(1, Math.min(4, Number(row?.max_installments ?? 4))),
    marketplace_split_enabled: Boolean(row?.marketplace_split_enabled),
    marketplace_provider_id: row?.marketplace_provider_id ? String(row.marketplace_provider_id) : null,
    default_benavera_fee_percent: Number(row?.default_benavera_fee_percent ?? 0),
    split_authorization_status: (row?.split_authorization_status ||
      'PENDING_PAGALEVE_APPROVAL') as SplitAuthorizationStatus,
    split_authorized_at: row?.split_authorized_at ? String(row.split_authorized_at) : null,
    split_authorization_reference: row?.split_authorization_reference
      ? String(row.split_authorization_reference)
      : null,
    updated_at: row?.updated_at ? String(row.updated_at) : null,
  };
}

function mapOrderRow(row: any): PixParceladoOrderDTO {
  const operationCode = String(row.operation_code);
  const paymentUrl = row.payment_url ? String(row.payment_url) : null;
  const amount = Number(row.amount || 0);
  const env: PixParceladoEnvironment = row.environment === 'production' ? 'production' : 'sandbox';
  const mode: PixParceladoIntegrationMode =
    row.integration_mode === 'woocommerce' ? 'woocommerce' : 'direct_api';
  const publicUrl =
    mode === 'direct_api'
      ? buildPixParceladoPublicPayUrl(operationCode, getSiteOrigin())
      : paymentUrl || buildPixParceladoPublicPayUrl(operationCode, getSiteOrigin());

  return {
    id: String(row.id),
    operation_code: operationCode,
    clinic_id: String(row.clinic_id),
    clinic_nome: row.clinic_nome ? String(row.clinic_nome) : null,
    patient_id: row.patient_id ? String(row.patient_id) : null,
    patient_name: String(row.patient_name || ''),
    patient_cpf_masked: row.patient_cpf_masked ? String(row.patient_cpf_masked) : null,
    patient_email: row.patient_email ? String(row.patient_email) : null,
    patient_phone: row.patient_phone ? String(row.patient_phone) : null,
    service_label: String(row.service_label || ''),
    internal_reference: row.internal_reference ? String(row.internal_reference) : null,
    amount,
    currency: String(row.currency || 'BRL'),
    installments_plan: Number(row.installments_plan || 4),
    integration_mode: mode,
    environment: env,
    woo_order_id: row.woo_order_id ? Number(row.woo_order_id) : null,
    woo_order_status: row.woo_order_status ? String(row.woo_order_status) : null,
    pagaleve_checkout_id: row.pagaleve_checkout_id ? String(row.pagaleve_checkout_id) : null,
    pagaleve_payment_id: row.pagaleve_payment_id ? String(row.pagaleve_payment_id) : null,
    public_url: publicUrl,
    payment_url: paymentUrl,
    whatsapp_url: buildPixParceladoWhatsAppUrl({
      phone: row.patient_phone ? String(row.patient_phone) : null,
      patientName: String(row.patient_name || ''),
      clinicName: row.clinic_nome ? String(row.clinic_nome) : null,
      amount,
      installments: Number(row.installments_plan || 4),
      paymentUrl: publicUrl,
      isSandbox: env !== 'production',
    }),
    status: (row.status || 'PENDING') as PixParceladoStatus,
    verified_on_server: Boolean(row.verified_on_server),
    verified_at: row.verified_at ? String(row.verified_at) : null,
    checkout_expires_at: row.checkout_expires_at ? String(row.checkout_expires_at) : null,
    paid_at: row.paid_at ? String(row.paid_at) : null,
    cancelled_at: row.cancelled_at ? String(row.cancelled_at) : null,
    refunded_at: row.refunded_at ? String(row.refunded_at) : null,
    refund_id: row.refund_id ? String(row.refund_id) : null,
    split_mode: String(row.split_mode || 'NONE_PENDING_APPROVAL'),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export async function getPixParceladoSettings(): Promise<PixParceladoSettingsDTO> {
  await ensurePixParceladoSchema();
  const rows = await sql`SELECT * FROM pix_parcelado_settings WHERE id = 1 LIMIT 1`;
  return mapSettingsRow(rows[0]);
}

export async function updatePixParceladoSettings(
  input: Partial<PixParceladoSettingsDTO>,
  actorUserId?: string | null
): Promise<PixParceladoSettingsDTO> {
  await ensurePixParceladoSchema();
  const current = await getPixParceladoSettings();

  const productionEnvAllowed =
    String(process.env.PIX_PARCELADO_ALLOW_PRODUCTION || '').trim().toLowerCase() === 'true';
  const splitEnvAllowed =
    String(process.env.PAGALEVE_MARKETPLACE_SPLIT_AUTHORIZED || '').trim().toLowerCase() === 'true';

  const requestedMode: PixParceladoIntegrationMode =
    input.integration_mode === 'woocommerce'
      ? 'woocommerce'
      : input.integration_mode === 'direct_api'
        ? 'direct_api'
        : current.integration_mode;

  const requestedEnv: PixParceladoEnvironment =
    input.environment === 'production'
      ? 'production'
      : input.environment === 'sandbox'
        ? 'sandbox'
        : current.environment;
  const requestedAllowReal =
    input.allow_real_transactions !== undefined
      ? Boolean(input.allow_real_transactions)
      : current.allow_real_transactions;

  if ((requestedEnv === 'production' || requestedAllowReal) && !productionEnvAllowed) {
    throw new Error(
      'Transações reais em produção estão bloqueadas por trava de segurança. Defina PIX_PARCELADO_ALLOW_PRODUCTION=true nas variáveis de ambiente somente após homologação.'
    );
  }

  const requestedSplitEnabled =
    input.marketplace_split_enabled !== undefined
      ? Boolean(input.marketplace_split_enabled)
      : current.marketplace_split_enabled;

  if (requestedSplitEnabled && !splitEnvAllowed) {
    throw new Error(
      'Split oficial permanece bloqueado até autorização formal (PAGALEVE_MARKETPLACE_SPLIT_AUTHORIZED=true).'
    );
  }

  const enabledGlobal =
    input.enabled_global !== undefined ? Boolean(input.enabled_global) : current.enabled_global;
  const wooBaseUrl = String(input.woo_base_url || current.woo_base_url)
    .trim()
    .replace(/\/+$/, '');
  const defaultMethod =
    String(input.default_payment_method || current.default_payment_method).trim() || 'pagaleve';
  const minAmount = Math.max(10, roundBrl(Number(input.min_amount ?? current.min_amount)));
  const maxAmount = Math.max(minAmount, roundBrl(Number(input.max_amount ?? current.max_amount)));
  const maxInstallments = Math.max(
    1,
    Math.min(4, Math.round(Number(input.max_installments ?? current.max_installments)))
  );
  const marketplaceProviderId =
    input.marketplace_provider_id !== undefined
      ? String(input.marketplace_provider_id || '').trim() || null
      : current.marketplace_provider_id;
  const defaultFee = Math.max(
    0,
    Math.min(30, Number(input.default_benavera_fee_percent ?? current.default_benavera_fee_percent))
  );
  const splitStatus: SplitAuthorizationStatus =
    input.split_authorization_status &&
    ['PENDING_PAGALEVE_APPROVAL', 'HOMOLOGATING', 'AUTHORIZED', 'SUSPENDED'].includes(
      input.split_authorization_status
    )
      ? input.split_authorization_status
      : current.split_authorization_status;
  const splitAuthRef =
    input.split_authorization_reference !== undefined
      ? String(input.split_authorization_reference || '').trim() || null
      : current.split_authorization_reference;

  const updated = await sql`
    UPDATE pix_parcelado_settings
    SET
      enabled_global = ${enabledGlobal},
      integration_mode = ${requestedMode},
      environment = ${requestedEnv},
      allow_real_transactions = ${requestedAllowReal},
      woo_base_url = ${wooBaseUrl},
      default_payment_method = ${defaultMethod},
      min_amount = ${minAmount},
      max_amount = ${maxAmount},
      max_installments = ${maxInstallments},
      marketplace_split_enabled = ${requestedSplitEnabled},
      marketplace_provider_id = ${marketplaceProviderId},
      default_benavera_fee_percent = ${defaultFee},
      split_authorization_status = ${splitStatus},
      split_authorization_reference = ${splitAuthRef},
      split_authorized_at = CASE
        WHEN ${splitStatus} = 'AUTHORIZED' AND split_authorized_at IS NULL THEN NOW()
        ELSE split_authorized_at
      END,
      updated_by = ${actorUserId || null},
      updated_at = NOW()
    WHERE id = 1
    RETURNING *
  `;
  return mapSettingsRow(updated[0]);
}

export function isProviderReadyForMode(settings: PixParceladoSettingsDTO): {
  apiReady: boolean;
  webhookReady: boolean;
} {
  if (settings.integration_mode === 'direct_api') {
    return {
      apiReady: isPagaleveApiConfigured(settings.environment),
      webhookReady: isPagaleveWebhookSecretConfigured(),
    };
  }
  return {
    apiReady: isWooPagaleveConfigured(settings.woo_base_url),
    webhookReady: isWooWebhookSecretConfigured(),
  };
}

export async function getClinicPixParceladoEligibility(clinicId: string): Promise<{
  available: boolean;
  clinicEnabled: boolean;
  globalEnabled: boolean;
  providerConfigured: boolean;
  webhookConfigured: boolean;
  integrationMode: PixParceladoIntegrationMode;
  environment: PixParceladoEnvironment;
  allowRealTransactions: boolean;
  reason: string;
  settings: PixParceladoSettingsDTO;
  clinic: {
    id: string;
    nome_fantasia: string;
    pix_parcelado_enabled: boolean;
    pagaleve_seller_provider_id: string | null;
    pagaleve_seller_status: string;
    pagaleve_benavera_fee_percent: number | null;
  } | null;
}> {
  await ensurePixParceladoSchema();
  const [settings, clinicRows] = await Promise.all([
    getPixParceladoSettings(),
    sql`
      SELECT id, nome_fantasia, pix_parcelado_enabled,
             pagaleve_seller_provider_id, pagaleve_seller_status, pagaleve_benavera_fee_percent
      FROM clinics
      WHERE id = ${clinicId}
      LIMIT 1
    `,
  ]);

  const c = clinicRows[0];
  const clinic = c
    ? {
        id: String(c.id),
        nome_fantasia: String(c.nome_fantasia || 'Clínica'),
        pix_parcelado_enabled: Boolean(c.pix_parcelado_enabled),
        pagaleve_seller_provider_id: c.pagaleve_seller_provider_id
          ? String(c.pagaleve_seller_provider_id)
          : null,
        pagaleve_seller_status: String(c.pagaleve_seller_status || 'NOT_ONBOARDED'),
        pagaleve_benavera_fee_percent:
          c.pagaleve_benavera_fee_percent !== null && c.pagaleve_benavera_fee_percent !== undefined
            ? Number(c.pagaleve_benavera_fee_percent)
            : null,
      }
    : null;

  const { apiReady, webhookReady } = isProviderReadyForMode(settings);
  const productionEnvAllowed =
    String(process.env.PIX_PARCELADO_ALLOW_PRODUCTION || '').trim().toLowerCase() === 'true';

  // Mensagens 100% white-label para clínicas (sem citar nome de provedor externo)
  let reason = 'Pronto para gerar links de Pix Parcelado em ambiente de testes.';
  let available = true;

  if (!settings.enabled_global) {
    available = false;
    reason =
      'A modalidade Pix Parcelado está aguardando liberação administrativa para a sua conta.';
  } else if (!clinic || !clinic.pix_parcelado_enabled) {
    available = false;
    reason =
      'Sua clínica ainda não foi habilitada para gerar cobranças em Pix Parcelado. Solicite liberação ao suporte Benavera.';
  } else if (!apiReady) {
    available = false;
    reason =
      'A integração de Pix Parcelado está aguardando ativação técnica das credenciais no servidor.';
  } else if (
    settings.environment === 'production' &&
    (!settings.allow_real_transactions || !productionEnvAllowed)
  ) {
    available = false;
    reason =
      'As operações reais de Pix Parcelado permanecem bloqueadas aguardando autorização final da administração.';
  } else if (settings.environment === 'production') {
    reason = 'Modalidade Pix Parcelado ativa.';
  }

  return {
    available,
    clinicEnabled: Boolean(clinic?.pix_parcelado_enabled),
    globalEnabled: settings.enabled_global,
    providerConfigured: apiReady,
    webhookConfigured: webhookReady,
    integrationMode: settings.integration_mode,
    environment: settings.environment,
    allowRealTransactions: settings.allow_real_transactions && productionEnvAllowed,
    reason,
    settings,
    clinic,
  };
}

function generateOperationCode(): string {
  const suffix = randomBytes(5).toString('hex').toUpperCase();
  return `PIXPG-${suffix}`;
}

function buildDirectWebhookUrl(): string {
  const origin = getSiteOrigin();
  const secret = String(process.env.PAGALEVE_WEBHOOK_SECRET || '').trim();
  if (secret.length >= 16) {
    return `${origin}/api/webhooks/pagaleve/${encodeURIComponent(secret)}`;
  }
  return `${origin}/api/webhooks/pagaleve`;
}

export async function createPixParceladoOrder(params: {
  session?: SessionPayload | null;
  clinicId: string;
  idempotencyKey?: string | null;
  patientId?: string | null;
  patientName: string;
  patientCpf?: string | null;
  patientEmail?: string | null;
  patientPhone?: string | null;
  billingAddress?: PixParceladoBillingAddress | null;
  internalReference?: string | null;
  amount: number;
  installmentsPlan?: number;
  linkedCardLinkCode?: string | null;
}): Promise<{ order: PixParceladoOrderDTO; idempotentReplay: boolean }> {
  await ensurePixParceladoSchema();

  const eligibility = await getClinicPixParceladoEligibility(params.clinicId);
  if (!eligibility.available || !eligibility.clinic) {
    throw new Error(eligibility.reason);
  }

  const { settings, clinic } = eligibility;
  const amount = roundBrl(Number(params.amount));
  if (!Number.isFinite(amount) || amount < settings.min_amount || amount > settings.max_amount) {
    throw new Error(
      `O valor deve estar entre R$ ${settings.min_amount.toFixed(2).replace('.', ',')} e R$ ${settings.max_amount.toFixed(2).replace('.', ',')}.`
    );
  }

  const patientName = String(params.patientName || '').trim();
  if (patientName.length < 3) {
    throw new Error('Informe o nome completo do paciente.');
  }

  const cpfDigits = onlyDigits(params.patientCpf);
  const cleanEmail = String(params.patientEmail || '').trim().toLowerCase().slice(0, 160) || null;
  const cleanPhone = onlyDigits(params.patientPhone).replace(/^55(?=\d{10,11}$)/, '').slice(0, 20) || null;
  const cleanZip = onlyDigits(params.billingAddress?.zipCode);

  // Na integração direta via API, dados cadastrais completos (CPF, celular, e-mail e CEP)
  // são essenciais para consulta nos birôs de crédito e aprovação do parcelamento.
  if (settings.integration_mode === 'direct_api') {
    if (!isValidCpfDigits(cpfDigits)) {
      throw new Error('Informe um CPF válido do paciente (obrigatório para análise do Pix Parcelado).');
    }
    if (!cleanPhone || cleanPhone.length < 10) {
      throw new Error('Informe um celular/WhatsApp com DDD do paciente para o Pix Parcelado.');
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw new Error('Informe um e-mail real do paciente para a análise do Pix Parcelado.');
    }
    if (cleanZip.length !== 8) {
      throw new Error('Informe o CEP completo (8 dígitos) do paciente para validação cadastral.');
    }
  }

  const installmentsPlan = Math.max(
    1,
    Math.min(
      settings.max_installments,
      Math.round(Number(params.installmentsPlan || settings.max_installments))
    )
  );

  // Idempotência: evita criação duplicada em cliques repetidos ou retentativas
  const normalizedKey =
    normalizeIdempotencyKey(params.idempotencyKey) ||
    `auto_${params.clinicId}_${createHash('sha256')
      .update(
        `${params.clinicId}|${patientName}|${amount.toFixed(2)}|${Date.now()}|${randomBytes(8).toString('hex')}`
      )
      .digest('hex')
      .slice(0, 32)}`;

  const existing = await sql`
    SELECT o.*, c.nome_fantasia AS clinic_nome
    FROM pix_parcelado_orders o
    JOIN clinics c ON c.id = o.clinic_id
    WHERE o.idempotency_key = ${normalizedKey}
      AND o.clinic_id = ${params.clinicId}
    LIMIT 1
  `;
  if (existing[0]) {
    return { order: mapOrderRow(existing[0]), idempotentReplay: true };
  }

  const operationCode = generateOperationCode();
  // LGPD Art. 11: envia apenas rótulo comercial genérico — nunca dados clínicos
  const serviceLabel = buildSanitizedExternalServiceLabel(operationCode);
  const internalRef = String(params.internalReference || '').trim().slice(0, 180) || null;
  const cpfMasked = maskCpfForStorage(cpfDigits);

  // Blueprint arquitetural de split (NUNCA executado nem simulado antes de aprovação formal)
  const splitBlueprint = buildPagaleveSplitBlueprint({
    amountBrl: amount,
    settings,
    clinicName: clinic.nome_fantasia,
    clinicSellerProviderId: clinic.pagaleve_seller_provider_id,
    clinicCustomFeePercent: clinic.pagaleve_benavera_fee_percent,
  });

  let wooOrderId: number | null = null;
  let wooOrderKey: string | null = null;
  let wooOrderStatus: string | null = null;
  let checkoutId: string | null = null;
  let paymentUrl: string | null = null;
  let checkoutExpiresAt: string | null = null;
  let initialStatus: PixParceladoStatus = 'PENDING';

  if (settings.integration_mode === 'direct_api') {
    const origin = getSiteOrigin();
    const created = await createPagaleveCheckout({
      environment: settings.environment,
      operationCode,
      idempotencyKey: normalizedKey,
      amountBrl: amount,
      serviceLabel,
      approveUrl: buildPixParceladoReturnUrl(operationCode, 'approved', origin),
      cancelUrl: buildPixParceladoReturnUrl(operationCode, 'cancelled', origin),
      webhookUrl: buildDirectWebhookUrl(),
      patientName,
      patientEmail: cleanEmail,
      patientPhone: cleanPhone,
      patientCpfDigits: cpfDigits.length === 11 ? cpfDigits : null,
      billingAddress:
        cleanZip.length === 8
          ? {
              zipCode: cleanZip,
              street: params.billingAddress?.street,
              number: params.billingAddress?.number,
              neighborhood: params.billingAddress?.neighborhood,
              city: params.billingAddress?.city,
              state: params.billingAddress?.state,
            }
          : null,
    });
    checkoutId = created.checkoutId;
    paymentUrl = created.checkoutUrl;
    checkoutExpiresAt = created.expirationDate;
    initialStatus = mapPagaleveStateToPixParcelado(created.state);
  } else {
    const wooOrder = await createDynamicWooOrder({
      operationCode,
      clinicId: params.clinicId,
      patientId: params.patientId || null,
      patientName,
      patientEmail: cleanEmail,
      patientPhone: cleanPhone,
      patientCpfDigits: cpfDigits.length === 11 ? cpfDigits : null,
      serviceLabel,
      amountBrl: amount,
      paymentMethod: settings.default_payment_method,
      environment: settings.environment,
      baseUrlOverride: settings.woo_base_url,
    });
    wooOrderId = wooOrder.wooOrderId;
    wooOrderKey = wooOrder.wooOrderKey;
    wooOrderStatus = wooOrder.wooOrderStatus;
    paymentUrl = wooOrder.paymentUrl;
    initialStatus = mapWooOrderStatusToPixParcelado(wooOrder.wooOrderStatus);
  }

  const inserted = await sql`
    INSERT INTO pix_parcelado_orders (
      operation_code, idempotency_key, clinic_id, created_by_user_id, patient_id,
      patient_name, patient_cpf_masked, patient_email, patient_phone,
      service_label, internal_reference, amount, currency, installments_plan,
      integration_mode, environment, woo_order_id, woo_order_key, woo_order_status,
      pagaleve_checkout_id, payment_url, status, verified_on_server,
      checkout_expires_at, split_mode, split_plan_preview, metadata
    ) VALUES (
      ${operationCode}, ${normalizedKey}, ${params.clinicId}, ${params.session?.userId || null}, ${params.patientId || null},
      ${patientName}, ${cpfMasked}, ${cleanEmail}, ${cleanPhone},
      ${serviceLabel}, ${internalRef}, ${amount}, 'BRL', ${installmentsPlan},
      ${settings.integration_mode}, ${settings.environment}, ${wooOrderId}, ${wooOrderKey}, ${wooOrderStatus},
      ${checkoutId}, ${paymentUrl}, ${initialStatus}, FALSE,
      ${checkoutExpiresAt}, ${splitBlueprint.mode}, ${JSON.stringify(splitBlueprint)}::jsonb,
      ${JSON.stringify({
        integrationMode: settings.integration_mode,
        linkedCardLinkCode: params.linkedCardLinkCode || null,
      })}::jsonb
    )
    RETURNING *
  `;

  const row = { ...inserted[0], clinic_nome: clinic.nome_fantasia };
  return { order: mapOrderRow(row), idempotentReplay: false };
}

async function notifyClinicPaymentConfirmed(order: {
  clinic_id: string;
  created_by_user_id: string | null;
  operation_code: string;
  amount: number;
}): Promise<void> {
  try {
    const recipients = await sql`
      SELECT id FROM users
      WHERE clinic_id = ${order.clinic_id}
        AND ativo = TRUE
        AND role IN ('CLINIC_ADMIN', 'CLINIC_FINANCIAL')
      LIMIT 10
    `;
    const userIds = new Set<string>(recipients.map((r: any) => String(r.id)));
    if (order.created_by_user_id) {
      userIds.add(String(order.created_by_user_id));
    }
    await Promise.all(
      Array.from(userIds).map(uid =>
        createNotification({
          userId: uid,
          clinicId: order.clinic_id,
          tipo: 'PAGAMENTO_CONFIRMADO',
          titulo: 'Pix Parcelado confirmado',
          mensagem: `Operação ${order.operation_code} no valor de R$ ${Number(order.amount).toFixed(2).replace('.', ',')} confirmada no servidor.`,
          link: '/pix-parcelado',
        }).catch(() => {})
      )
    );
  } catch {
    // Falha de notificação nunca bloqueia a confirmação financeira
  }
}

/**
 * Sincroniza o status de um pedido diretamente no servidor da API (ou WooCommerce no modo legado).
 * No modo API Direta:
 * 1. Consulta GET /v1/checkouts/{id} para verificar estado autoritativo no servidor.
 * 2. Se AUTHORIZED e valor conferido, executa captura idempotente POST /v1/payments (intent: CAPTURE).
 * 3. Se já houver payment_id, consulta GET /v1/payments/{id} para detectar reembolsos externos.
 */
export async function syncPixParceladoOrderById(
  orderId: string,
  options?: { clinicId?: string | null; deliveryId?: string | null }
): Promise<{ order: PixParceladoOrderDTO; changed: boolean }> {
  await ensurePixParceladoSchema();

  const rows = options?.clinicId
    ? await sql`
        SELECT o.*, c.nome_fantasia AS clinic_nome
        FROM pix_parcelado_orders o
        JOIN clinics c ON c.id = o.clinic_id
        WHERE o.id = ${orderId} AND o.clinic_id = ${options.clinicId}
        LIMIT 1
      `
    : await sql`
        SELECT o.*, c.nome_fantasia AS clinic_nome
        FROM pix_parcelado_orders o
        JOIN clinics c ON c.id = o.clinic_id
        WHERE o.id = ${orderId}
        LIMIT 1
      `;

  const current = rows[0];
  if (!current) {
    throw new Error('Operação de Pix Parcelado não encontrada.');
  }

  const mode: PixParceladoIntegrationMode =
    current.integration_mode === 'woocommerce' ? 'woocommerce' : 'direct_api';
  const env: PixParceladoEnvironment = current.environment === 'production' ? 'production' : 'sandbox';
  const previousStatus = String(current.status);

  // ── FLUXO API DIRETA ───────────────────────────────────────────────────────
  if (mode === 'direct_api') {
    if (!current.pagaleve_checkout_id) {
      return { order: mapOrderRow(current), changed: false };
    }

    const checkoutId = String(current.pagaleve_checkout_id);
    const checkout = await getPagaleveCheckout(checkoutId, env);

    let paymentId: string | null =
      (checkout.payment?.id ? String(checkout.payment.id) : null) ||
      (current.pagaleve_payment_id ? String(current.pagaleve_payment_id) : null);
    let paymentState: string | null = checkout.payment?.state
      ? String(checkout.payment.state)
      : null;
    let captureAttempted = Boolean(current.capture_attempted_at);

    // Verifica integridade de valor antes de capturar ou aprovar
    const expectedCents = toCents(Number(current.amount || 0));
    const remoteCents =
      checkout.order?.amount !== undefined ? Math.round(Number(checkout.order.amount)) : expectedCents;
    const amountMatches = Math.abs(remoteCents - expectedCents) <= 5;

    let nextStatus = mapPagaleveStateToPixParcelado(checkout.state, paymentState);
    let serverVerified = true;

    // Quando o cliente paga a 1ª parcela, checkout vai para AUTHORIZED -> dispara captura automática
    if (String(checkout.state || '').toUpperCase() === 'AUTHORIZED' && amountMatches && !paymentId) {
      captureAttempted = true;
      const captured = await createPagalevePaymentCapture({
        environment: env,
        checkoutId,
        amountBrl: Number(current.amount),
        operationCode: String(current.operation_code),
        idempotencyKey: `capture_${current.operation_code}`,
      });
      paymentId = String(captured.id || '').trim() || paymentId;
      paymentState = String(captured.state || '');
      nextStatus = mapPagaleveStateToPixParcelado(checkout.state, paymentState);
    } else if (paymentId && (previousStatus === 'PAID' || nextStatus === 'PAID')) {
      // Se já existe pagamento, consulta status para detectar reembolso ou atualização
      try {
        const pay = await getPagalevePayment(paymentId, env);
        paymentState = String(pay.state || paymentState || '');
        nextStatus = mapPagaleveStateToPixParcelado(checkout.state, paymentState);
      } catch {
        // Mantém estado do checkout se endpoint de pagamento oscilar
      }
    }

    if (nextStatus === 'PAID' && !amountMatches) {
      serverVerified = false;
      nextStatus = 'PENDING';
      console.error(
        `[PixParcelado] Divergência de valor na confirmação da operação ${current.operation_code}`
      );
    }

    const changed = previousStatus !== nextStatus || String(current.pagaleve_payment_id || '') !== String(paymentId || '');
    const paidAtSql =
      nextStatus === 'PAID' ? current.paid_at || new Date().toISOString() : current.paid_at;
    const cancelledAtSql =
      nextStatus === 'CANCELLED' ? current.cancelled_at || new Date().toISOString() : current.cancelled_at;
    const refundedAtSql =
      nextStatus === 'REFUNDED' ? current.refunded_at || new Date().toISOString() : current.refunded_at;

    const updated = await sql`
      UPDATE pix_parcelado_orders
      SET
        pagaleve_payment_id = COALESCE(${paymentId}, pagaleve_payment_id),
        woo_order_status = ${String(checkout.state || '')},
        status = ${nextStatus},
        verified_on_server = ${serverVerified},
        verified_at = NOW(),
        capture_attempted_at = CASE
          WHEN ${captureAttempted} AND capture_attempted_at IS NULL THEN NOW()
          ELSE capture_attempted_at
        END,
        paid_at = ${paidAtSql},
        cancelled_at = ${cancelledAtSql},
        refunded_at = ${refundedAtSql},
        last_webhook_delivery_id = COALESCE(${options?.deliveryId || null}, last_webhook_delivery_id),
        updated_at = NOW()
      WHERE id = ${current.id}
      RETURNING *
    `;

    if (previousStatus !== 'PAID' && nextStatus === 'PAID' && serverVerified) {
      const linkedCode =
        current.metadata && typeof current.metadata === 'object'
          ? String((current.metadata as Record<string, any>).linkedCardLinkCode || '').trim()
          : '';
      if (linkedCode) {
        await sql`
          UPDATE card_payment_links
          SET
            status = 'PAID',
            paid_at = COALESCE(paid_at, NOW()),
            paid_amount = ${Number(current.amount)},
            paid_installments = ${Number(current.installments_plan || 4)},
            card_brand = 'pix_parcelado',
            updated_at = NOW()
          WHERE code = ${linkedCode} AND status = 'PENDING'
        `.catch(() => {});
      }
      await notifyClinicPaymentConfirmed({
        clinic_id: String(current.clinic_id),
        created_by_user_id: current.created_by_user_id ? String(current.created_by_user_id) : null,
        operation_code: String(current.operation_code),
        amount: Number(current.amount),
      });
    }

    return {
      order: mapOrderRow({ ...updated[0], clinic_nome: current.clinic_nome }),
      changed,
    };
  }

  // ── FLUXO WOOCOMMERCE AUXILIAR (LEGADO/OPCIONAL) ───────────────────────────
  if (!current.woo_order_id) {
    return { order: mapOrderRow(current), changed: false };
  }

  const settings = await getPixParceladoSettings();
  const wooOrder = await getWooOrderById(Number(current.woo_order_id), settings.woo_base_url);
  const meta = extractWooOrderMeta(wooOrder);

  let nextStatus = mapWooOrderStatusToPixParcelado(wooOrder.status, meta.pagaleveState);
  let serverVerified = true;

  if (nextStatus === 'PAID') {
    const wooTotal = roundBrl(Number(wooOrder.total || 0));
    const expectedTotal = roundBrl(Number(current.amount || 0));
    const currencyOk = String(wooOrder.currency || 'BRL').toUpperCase() === 'BRL';
    const amountOk = Math.abs(wooTotal - expectedTotal) <= 0.05;
    if (!currencyOk || !amountOk) {
      serverVerified = false;
      nextStatus = 'PENDING';
      console.error(
        `[PixParcelado] Divergência de valor/moeda na verificação do pedido ${current.operation_code}`
      );
    }
  }

  const changed =
    previousStatus !== nextStatus ||
    String(current.woo_order_status || '') !== String(wooOrder.status || '');

  const paidAtSql =
    nextStatus === 'PAID'
      ? current.paid_at || wooOrder.date_paid_gmt || new Date().toISOString()
      : current.paid_at;
  const cancelledAtSql =
    nextStatus === 'CANCELLED' ? current.cancelled_at || new Date().toISOString() : current.cancelled_at;
  const refundedAtSql =
    nextStatus === 'REFUNDED' ? current.refunded_at || new Date().toISOString() : current.refunded_at;

  const updated = await sql`
    UPDATE pix_parcelado_orders
    SET
      woo_order_status = ${String(wooOrder.status || '')},
      pagaleve_checkout_id = COALESCE(${meta.pagaleveCheckoutId}, pagaleve_checkout_id),
      pagaleve_payment_id = COALESCE(${meta.pagalevePaymentId}, pagaleve_payment_id),
      status = ${nextStatus},
      verified_on_server = ${serverVerified},
      verified_at = NOW(),
      paid_at = ${paidAtSql},
      cancelled_at = ${cancelledAtSql},
      refunded_at = ${refundedAtSql},
      last_webhook_delivery_id = COALESCE(${options?.deliveryId || null}, last_webhook_delivery_id),
      updated_at = NOW()
    WHERE id = ${current.id}
    RETURNING *
  `;

  if (previousStatus !== 'PAID' && nextStatus === 'PAID' && serverVerified) {
    await notifyClinicPaymentConfirmed({
      clinic_id: String(current.clinic_id),
      created_by_user_id: current.created_by_user_id ? String(current.created_by_user_id) : null,
      operation_code: String(current.operation_code),
      amount: Number(current.amount),
    });
  }

  return {
    order: mapOrderRow({ ...updated[0], clinic_nome: current.clinic_nome }),
    changed,
  };
}

export async function cancelPixParceladoOrder(
  orderId: string,
  clinicId?: string | null
): Promise<PixParceladoOrderDTO> {
  await ensurePixParceladoSchema();

  const rows = clinicId
    ? await sql`
        SELECT o.*, c.nome_fantasia AS clinic_nome
        FROM pix_parcelado_orders o
        JOIN clinics c ON c.id = o.clinic_id
        WHERE o.id = ${orderId} AND o.clinic_id = ${clinicId}
        LIMIT 1
      `
    : await sql`
        SELECT o.*, c.nome_fantasia AS clinic_nome
        FROM pix_parcelado_orders o
        JOIN clinics c ON c.id = o.clinic_id
        WHERE o.id = ${orderId}
        LIMIT 1
      `;

  const current = rows[0];
  if (!current) {
    throw new Error('Operação de Pix Parcelado não encontrada.');
  }
  if (['PAID', 'REFUNDED'].includes(String(current.status))) {
    throw new Error('Operações já pagas devem ser estornadas em vez de canceladas.');
  }

  if (current.integration_mode === 'woocommerce' && current.woo_order_id) {
    const settings = await getPixParceladoSettings();
    try {
      await cancelWooOrder(Number(current.woo_order_id), settings.woo_base_url);
    } catch (err) {
      if (!(err instanceof WooCommerceApiError && err.status === 404)) {
        throw err;
      }
    }
  }

  const updated = await sql`
    UPDATE pix_parcelado_orders
    SET
      status = 'CANCELLED',
      woo_order_status = 'cancelled',
      cancelled_at = COALESCE(cancelled_at, NOW()),
      updated_at = NOW()
    WHERE id = ${current.id}
    RETURNING *
  `;

  return mapOrderRow({ ...updated[0], clinic_nome: current.clinic_nome });
}

export async function refundPixParceladoOrder(
  orderId: string,
  options?: {
    clinicId?: string | null;
    reason?: 'REQUESTED_BY_CUSTOMER' | 'DUPLICATE' | 'FRAUDULENT';
  }
): Promise<PixParceladoOrderDTO> {
  await ensurePixParceladoSchema();

  const rows = options?.clinicId
    ? await sql`
        SELECT o.*, c.nome_fantasia AS clinic_nome
        FROM pix_parcelado_orders o
        JOIN clinics c ON c.id = o.clinic_id
        WHERE o.id = ${orderId} AND o.clinic_id = ${options.clinicId}
        LIMIT 1
      `
    : await sql`
        SELECT o.*, c.nome_fantasia AS clinic_nome
        FROM pix_parcelado_orders o
        JOIN clinics c ON c.id = o.clinic_id
        WHERE o.id = ${orderId}
        LIMIT 1
      `;

  const current = rows[0];
  if (!current) {
    throw new Error('Operação de Pix Parcelado não encontrada.');
  }
  if (String(current.status) !== 'PAID') {
    throw new Error('Apenas operações confirmadas/pagas podem ser estornadas.');
  }
  if (current.integration_mode !== 'direct_api' || !current.pagaleve_payment_id) {
    throw new Error(
      'Estorno automático via API disponível apenas para operações capturadas na integração direta.'
    );
  }

  const env: PixParceladoEnvironment = current.environment === 'production' ? 'production' : 'sandbox';
  const refund = await refundPagalevePayment({
    environment: env,
    paymentId: String(current.pagaleve_payment_id),
    amountBrl: Number(current.amount),
    reason: options?.reason || 'REQUESTED_BY_CUSTOMER',
    reference: `REF-${current.operation_code}`,
    description: `Estorno operação ${current.operation_code}`,
    idempotencyKey: `refund_${current.operation_code}`,
  });

  const updated = await sql`
    UPDATE pix_parcelado_orders
    SET
      status = 'REFUNDED',
      refund_id = ${String(refund.id || '') || null},
      refunded_at = COALESCE(refunded_at, NOW()),
      updated_at = NOW()
    WHERE id = ${current.id}
    RETURNING *
  `;

  return mapOrderRow({ ...updated[0], clinic_nome: current.clinic_nome });
}

/**
 * Processa webhooks diretos da API REST (POST /api/webhooks/pagaleve e /api/webhooks/pagaleve/[token]).
 * 1. Se PAGALEVE_WEBHOOK_SECRET estiver configurado, valida token por comparação timing-safe.
 * 2. Garante idempotência em pix_parcelado_webhook_events.
 * 3. Revalida o checkout diretamente via GET /v1/checkouts/{id} e captura automaticamente se AUTHORIZED.
 */
export async function processDirectPagaleveWebhook(params: {
  rawBody: string;
  pathToken?: string | null;
  headerToken?: string | null;
}): Promise<{ httpStatus: number; body: Record<string, unknown> }> {
  await ensurePixParceladoSchema();

  if (isPagaleveWebhookSecretConfigured()) {
    const provided = params.pathToken || params.headerToken;
    if (!verifyPagaleveWebhookToken(provided)) {
      return { httpStatus: 401, body: { error: 'Token de webhook inválido.' } };
    }
  }

  let payload: any;
  try {
    payload = JSON.parse(params.rawBody);
  } catch {
    return { httpStatus: 400, body: { error: 'Payload JSON inválido.' } };
  }

  const checkoutId = String(payload?.id || payload?.checkout_id || '').trim();
  const orderReference = String(payload?.orderReference || payload?.reference || '').trim();
  const state = String(payload?.state || payload?.status || '').trim().toUpperCase();

  if (!checkoutId && !orderReference) {
    return { httpStatus: 200, body: { ok: true, ignored: true } };
  }

  const eventHash = createHash('sha256').update(params.rawBody, 'utf8').digest('hex');
  const deliveryId = `pgapi_${checkoutId || orderReference}_${state || eventHash.slice(0, 12)}`.slice(
    0,
    120
  );

  const dup = await sql`
    SELECT id, mapped_status FROM pix_parcelado_webhook_events
    WHERE delivery_id = ${deliveryId}
    LIMIT 1
  `;
  if (dup[0]) {
    return {
      httpStatus: 200,
      body: { ok: true, duplicate: true, status: dup[0].mapped_status },
    };
  }

  let matchedRows: any[] = [];
  if (checkoutId) {
    matchedRows = await sql`
      SELECT id FROM pix_parcelado_orders
      WHERE pagaleve_checkout_id = ${checkoutId}
      LIMIT 1
    `;
  }
  if (!matchedRows[0] && orderReference) {
    matchedRows = await sql`
      SELECT id FROM pix_parcelado_orders
      WHERE operation_code = ${orderReference}
      LIMIT 1
    `;
  }

  if (!matchedRows[0]) {
    await sql`
      INSERT INTO pix_parcelado_webhook_events (
        delivery_id, topic, woo_order_id, event_hash, mapped_status, server_verified
      ) VALUES (
        ${deliveryId}, ${`direct_api.${state || 'EVENT'}`}, NULL, ${eventHash}, 'IGNORED', FALSE
      )
      ON CONFLICT (delivery_id) DO NOTHING
    `;
    return { httpStatus: 200, body: { ok: true, ignored: true } };
  }

  // Reconfirmação obrigatória no servidor (e captura automática se AUTHORIZED)
  const synced = await syncPixParceladoOrderById(String(matchedRows[0].id), { deliveryId });

  await sql`
    INSERT INTO pix_parcelado_webhook_events (
      delivery_id, topic, woo_order_id, event_hash, mapped_status, server_verified
    ) VALUES (
      ${deliveryId}, ${`direct_api.${state || 'EVENT'}`}, NULL, ${eventHash},
      ${synced.order.status}, ${synced.order.verified_on_server}
    )
    ON CONFLICT (delivery_id) DO NOTHING
  `;

  return {
    httpStatus: 200,
    body: {
      ok: true,
      operationCode: synced.order.operation_code,
      status: synced.order.status,
      serverVerified: synced.order.verified_on_server,
      changed: synced.changed,
    },
  };
}

/**
 * Consulta pública sanitizada (sem PII e 100% white-label) para as telas do paciente
 * `/pix-parcelado/pagar/[code]` e `/pix-parcelado/retorno/[code]`.
 */
export async function getPublicPixParceladoByCode(
  operationCode: string,
  forceSync = false
): Promise<{
  operationCode: string;
  status: PixParceladoStatus;
  clinicNome: string;
  clinicCidade: string | null;
  clinicEstado: string | null;
  patientFirstName: string;
  amount: number;
  installmentsPlan: number;
  schedule: Array<{ numero: number; dias: number; valor: number; rotulo: string }>;
  environment: PixParceladoEnvironment;
  verifiedOnServer: boolean;
  paidAt: string | null;
  checkoutUrl: string | null;
} | null> {
  await ensurePixParceladoSchema();
  const cleanCode = String(operationCode || '').trim().toUpperCase();
  if (!isValidPixParceladoCode(cleanCode)) return null;

  const rows = await sql`
    SELECT o.id, o.operation_code, o.patient_name, o.amount, o.installments_plan,
           o.environment, o.status, o.verified_on_server, o.paid_at, o.payment_url,
           c.nome_fantasia AS clinic_nome, c.cidade AS clinic_cidade, c.estado AS clinic_estado
    FROM pix_parcelado_orders o
    JOIN clinics c ON c.id = o.clinic_id
    WHERE UPPER(o.operation_code) = ${cleanCode}
    LIMIT 1
  `;
  let row = rows[0];
  if (!row) return null;

  if (forceSync && ['PENDING', 'AUTHORIZED'].includes(String(row.status))) {
    try {
      const synced = await syncPixParceladoOrderById(String(row.id));
      row = {
        ...row,
        status: synced.order.status,
        verified_on_server: synced.order.verified_on_server,
        paid_at: synced.order.paid_at,
        payment_url: synced.order.payment_url,
      };
    } catch {
      // Mantém último estado conhecido em caso de oscilação de rede
    }
  }

  const amount = Number(row.amount || 0);
  const installmentsPlan = Number(row.installments_plan || 4);
  const status = (row.status || 'PENDING') as PixParceladoStatus;
  const firstName = String(row.patient_name || '').trim().split(/\s+/)[0] || '';

  return {
    operationCode: String(row.operation_code),
    status,
    clinicNome: String(row.clinic_nome || 'Clínica Parceira'),
    clinicCidade: row.clinic_cidade ? String(row.clinic_cidade) : null,
    clinicEstado: row.clinic_estado ? String(row.clinic_estado) : null,
    patientFirstName: firstName,
    amount,
    installmentsPlan,
    schedule: calculateBiweeklyInstallmentsPreview(amount, installmentsPlan),
    environment: row.environment === 'production' ? 'production' : 'sandbox',
    verifiedOnServer: Boolean(row.verified_on_server),
    paidAt: row.paid_at ? String(row.paid_at) : null,
    checkoutUrl: status === 'PENDING' && row.payment_url ? String(row.payment_url) : null,
  };
}

/**
 * Processa webhooks autenticados do WooCommerce (modo auxiliar opcional).
 */
export async function processWooWebhookEvent(params: {
  rawBody: string;
  signatureHeader: string | null;
  topicHeader: string | null;
  deliveryIdHeader: string | null;
}): Promise<{
  httpStatus: number;
  body: Record<string, unknown>;
}> {
  await ensurePixParceladoSchema();

  if (isWooWebhookPing(params.rawBody, params.topicHeader)) {
    return {
      httpStatus: 200,
      body: { ok: true, event: 'ping', message: 'Webhook endpoint Benavera pronto.' },
    };
  }

  if (!isWooWebhookSecretConfigured()) {
    return {
      httpStatus: 503,
      body: { error: 'WOO_PAGALEVE_WEBHOOK_SECRET não configurado no servidor.' },
    };
  }

  const validSig = verifyWooWebhookSignature(params.rawBody, params.signatureHeader);
  if (!validSig) {
    return {
      httpStatus: 401,
      body: { error: 'Assinatura de webhook WooCommerce inválida.' },
    };
  }

  let payload: any;
  try {
    payload = JSON.parse(params.rawBody);
  } catch {
    return { httpStatus: 400, body: { error: 'Payload JSON inválido.' } };
  }

  const topic = String(params.topicHeader || 'order.updated').trim().slice(0, 60);
  const wooOrderId = Number(payload?.id || 0);
  const eventHash = createHash('sha256').update(params.rawBody, 'utf8').digest('hex');
  const deliveryId =
    String(params.deliveryIdHeader || '').trim().slice(0, 120) ||
    `hash_${eventHash.slice(0, 48)}`;

  const dup = await sql`
    SELECT id, mapped_status FROM pix_parcelado_webhook_events
    WHERE delivery_id = ${deliveryId}
    LIMIT 1
  `;
  if (dup[0]) {
    return {
      httpStatus: 200,
      body: { ok: true, duplicate: true, status: dup[0].mapped_status },
    };
  }

  const meta = extractWooOrderMeta(payload);
  let matchedRows: any[] = [];
  if (wooOrderId > 0) {
    matchedRows = await sql`
      SELECT id FROM pix_parcelado_orders WHERE woo_order_id = ${wooOrderId} LIMIT 1
    `;
  }
  if (!matchedRows[0] && meta.operationCode) {
    matchedRows = await sql`
      SELECT id FROM pix_parcelado_orders WHERE operation_code = ${meta.operationCode} LIMIT 1
    `;
  }

  if (!matchedRows[0]) {
    await sql`
      INSERT INTO pix_parcelado_webhook_events (
        delivery_id, topic, woo_order_id, event_hash, mapped_status, server_verified
      ) VALUES (
        ${deliveryId}, ${topic}, ${wooOrderId > 0 ? wooOrderId : null}, ${eventHash}, 'IGNORED', FALSE
      )
      ON CONFLICT (delivery_id) DO NOTHING
    `;
    return {
      httpStatus: 200,
      body: { ok: true, ignored: true, reason: 'Pedido não pertence à fila Benavera.' },
    };
  }

  const synced = await syncPixParceladoOrderById(String(matchedRows[0].id), { deliveryId });

  await sql`
    INSERT INTO pix_parcelado_webhook_events (
      delivery_id, topic, woo_order_id, event_hash, mapped_status, server_verified
    ) VALUES (
      ${deliveryId}, ${topic}, ${wooOrderId > 0 ? wooOrderId : null}, ${eventHash},
      ${synced.order.status}, ${synced.order.verified_on_server}
    )
    ON CONFLICT (delivery_id) DO NOTHING
  `;

  return {
    httpStatus: 200,
    body: {
      ok: true,
      operationCode: synced.order.operation_code,
      status: synced.order.status,
      serverVerified: synced.order.verified_on_server,
      changed: synced.changed,
    },
  };
}

export async function listPixParceladoOrders(options: {
  clinicId?: string | null;
  limit?: number;
}): Promise<{
  orders: PixParceladoOrderDTO[];
  stats: {
    total: number;
    pending: number;
    paid: number;
    cancelledOrDeclined: number;
    refunded: number;
    volumePaid: number;
    volumePending: number;
  };
}> {
  await ensurePixParceladoSchema();
  const limit = Math.max(1, Math.min(200, Number(options.limit || 100)));

  const rows = options.clinicId
    ? await sql`
        SELECT o.*, c.nome_fantasia AS clinic_nome
        FROM pix_parcelado_orders o
        JOIN clinics c ON c.id = o.clinic_id
        WHERE o.clinic_id = ${options.clinicId}
        ORDER BY o.created_at DESC
        LIMIT ${limit}
      `
    : await sql`
        SELECT o.*, c.nome_fantasia AS clinic_nome
        FROM pix_parcelado_orders o
        JOIN clinics c ON c.id = o.clinic_id
        ORDER BY o.created_at DESC
        LIMIT ${limit}
      `;

  const orders = rows.map(mapOrderRow);
  const stats = orders.reduce(
    (acc, o) => {
      acc.total += 1;
      if (o.status === 'PENDING' || o.status === 'AUTHORIZED') {
        acc.pending += 1;
        acc.volumePending = roundBrl(acc.volumePending + o.amount);
      } else if (o.status === 'PAID') {
        acc.paid += 1;
        acc.volumePaid = roundBrl(acc.volumePaid + o.amount);
      } else if (o.status === 'REFUNDED') {
        acc.refunded += 1;
      } else {
        acc.cancelledOrDeclined += 1;
      }
      return acc;
    },
    {
      total: 0,
      pending: 0,
      paid: 0,
      cancelledOrDeclined: 0,
      refunded: 0,
      volumePaid: 0,
      volumePending: 0,
    }
  );

  return { orders, stats };
}

export async function listClinicsPixParceladoAccess() {
  await ensurePixParceladoSchema();
  const rows = await sql`
    SELECT id, nome_fantasia, cidade, estado, ativo,
           pix_parcelado_enabled, pagaleve_seller_provider_id,
           pagaleve_seller_status, pagaleve_benavera_fee_percent
    FROM clinics
    ORDER BY nome_fantasia ASC
    LIMIT 200
  `;
  return rows.map((r: any) => ({
    id: String(r.id),
    nome_fantasia: String(r.nome_fantasia || 'Clínica'),
    cidade: r.cidade ? String(r.cidade) : null,
    estado: r.estado ? String(r.estado) : null,
    ativo: Boolean(r.ativo),
    pix_parcelado_enabled: Boolean(r.pix_parcelado_enabled),
    pagaleve_seller_provider_id: r.pagaleve_seller_provider_id
      ? String(r.pagaleve_seller_provider_id)
      : null,
    pagaleve_seller_status: String(r.pagaleve_seller_status || 'NOT_ONBOARDED'),
    pagaleve_benavera_fee_percent:
      r.pagaleve_benavera_fee_percent !== null && r.pagaleve_benavera_fee_percent !== undefined
        ? Number(r.pagaleve_benavera_fee_percent)
        : null,
  }));
}

export async function setClinicPixParceladoConfig(params: {
  clinicId: string;
  enabled?: boolean;
  sellerProviderId?: string | null;
  sellerStatus?: string;
  benaveraFeePercent?: number | null;
}) {
  await ensurePixParceladoSchema();
  const currentRows = await sql`
    SELECT pix_parcelado_enabled, pagaleve_seller_provider_id, pagaleve_seller_status, pagaleve_benavera_fee_percent
    FROM clinics WHERE id = ${params.clinicId} LIMIT 1
  `;
  const cur = currentRows[0];
  if (!cur) throw new Error('Clínica não encontrada.');

  const nextEnabled =
    params.enabled !== undefined ? Boolean(params.enabled) : Boolean(cur.pix_parcelado_enabled);
  const nextSellerId =
    params.sellerProviderId !== undefined
      ? String(params.sellerProviderId || '').trim() || null
      : cur.pagaleve_seller_provider_id;
  const nextSellerStatus =
    params.sellerStatus &&
    ['NOT_ONBOARDED', 'PENDING_REVIEW', 'APPROVED', 'SUSPENDED'].includes(params.sellerStatus)
      ? params.sellerStatus
      : String(cur.pagaleve_seller_status || 'NOT_ONBOARDED');
  const nextFee =
    params.benaveraFeePercent !== undefined
      ? params.benaveraFeePercent === null
        ? null
        : Math.max(0, Math.min(30, Number(params.benaveraFeePercent)))
      : cur.pagaleve_benavera_fee_percent;

  await sql`
    UPDATE clinics
    SET
      pix_parcelado_enabled = ${nextEnabled},
      pagaleve_seller_provider_id = ${nextSellerId},
      pagaleve_seller_status = ${nextSellerStatus},
      pagaleve_benavera_fee_percent = ${nextFee}
    WHERE id = ${params.clinicId}
  `;

  const settings = await getPixParceladoSettings();
  return {
    clinicId: params.clinicId,
    pix_parcelado_enabled: nextEnabled,
    pagaleve_seller_provider_id: nextSellerId,
    pagaleve_seller_status: nextSellerStatus,
    pagaleve_benavera_fee_percent: nextFee,
    splitReadiness: evaluatePagaleveSplitReadiness(settings),
  };
}

export function getDirectApiDiagnosticsMeta(environment: PixParceladoEnvironment) {
  const cfg = getPagaleveApiConfig(environment);
  return {
    baseUrl: cfg.baseUrl,
    credentialsConfigured: isPagaleveApiConfigured(environment),
    webhookSecretConfigured: isPagaleveWebhookSecretConfigured(),
    webhookEndpoint: '/api/webhooks/pagaleve/[token]',
  };
}

export { PagaleveApiError };
