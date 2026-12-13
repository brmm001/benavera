// src/lib/card-links/providers.ts
// Adaptadores server-only para InfinitePay, Mercado Pago (Checkout Pro) e Asaas (Payment Links v3)

import { getBaseUrl } from '@/lib/email-engine';
import {
  getMercadoPagoApiBase,
  isMercadoPagoConfigured,
  sanitizeMercadoPagoUrl,
} from '@/lib/mercadopago';
import type { CardLinkProvider, CardLinkSettingsDTO, CardLinkStatus } from './pricing';

export interface ProviderCreateLinkInput {
  code: string;
  orderNsu: string;
  descricao: string;
  grossAmount: number;
  maxInstallments: number;
  patientNome: string;
  patientEmail?: string | null;
  patientCelular?: string | null;
  patientCpf?: string | null;
  settings: CardLinkSettingsDTO;
}

export interface ProviderCreateLinkOutput {
  provider: CardLinkProvider;
  checkoutUrl: string;
  providerPreferenceId: string | null;
  raw?: unknown;
}

export interface ProviderPaymentCheckResult {
  paid: boolean;
  status: CardLinkStatus;
  providerPaymentId?: string | null;
  paidAmount?: number | null;
  paidInstallments?: number | null;
  cardBrand?: string | null;
  raw?: unknown;
}

export interface ProviderAvailability {
  id: CardLinkProvider;
  configured: boolean;
  reason: string;
}

function getInfinitePayHandle(settings?: CardLinkSettingsDTO | null): string {
  const fromSettings = (settings?.infinitepay_handle || '').trim().replace(/^@/, '');
  if (fromSettings) return fromSettings;
  return (process.env.INFINITEPAY_HANDLE || '').trim().replace(/^@/, '');
}

function getAsaasApiKey(): string {
  return (process.env.ASAAS_API_KEY || '').trim();
}

function getAsaasApiBase(): string {
  const env = (process.env.ASAAS_API_BASE || '').trim().replace(/\/$/, '');
  if (env) return env;
  const isSandbox = String(process.env.ASAAS_SANDBOX || '').toLowerCase() === 'true';
  return isSandbox ? 'https://sandbox.asaas.com/api/v3' : 'https://api.asaas.com/v3';
}

function getInfinitePayApiBase(): string {
  return (process.env.INFINITEPAY_API_BASE || 'https://api.infinitepay.io').replace(/\/$/, '');
}

export function getProvidersAvailability(settings?: CardLinkSettingsDTO | null): ProviderAvailability[] {
  const ipHandle = getInfinitePayHandle(settings);
  const mpOk = isMercadoPagoConfigured();
  const asaasOk = Boolean(getAsaasApiKey());

  return [
    {
      id: 'infinitepay',
      configured: Boolean(ipHandle),
      reason: ipHandle
        ? `Conectado (InfiniteTag: @${ipHandle})`
        : 'Informe sua InfiniteTag abaixo ou defina INFINITEPAY_HANDLE na Vercel',
    },
    {
      id: 'mercadopago',
      configured: mpOk,
      reason: mpOk
        ? 'Conectado via MERCADOPAGO_ACCESS_TOKEN (Checkout Pro pronto)'
        : 'Defina MERCADOPAGO_ACCESS_TOKEN na Vercel',
    },
    {
      id: 'asaas',
      configured: asaasOk,
      reason: asaasOk
        ? 'Conectado via ASAAS_API_KEY (Links até 21x prontos)'
        : 'Defina ASAAS_API_KEY na Vercel',
    },
  ];
}

export function resolveConfiguredProvider(
  preferred: CardLinkProvider,
  settings?: CardLinkSettingsDTO | null
): CardLinkProvider | null {
  const list = getProvidersAvailability(settings);
  const pref = list.find(p => p.id === preferred && p.configured);
  if (pref) return pref.id;
  // Fallback para o primeiro provedor já conectado
  const first = list.find(p => p.configured);
  return first ? first.id : null;
}

function sanitizeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol === 'https:') return u.toString();
    return null;
  } catch {
    return null;
  }
}

// ── 1. INFINITEPAY (Checkout Integrado) ──────────────────────────────────────

async function createInfinitePayLink(input: ProviderCreateLinkInput): Promise<ProviderCreateLinkOutput> {
  const handle = getInfinitePayHandle(input.settings);
  if (!handle) {
    throw new Error('InfinitePay não configurado. Informe sua InfiniteTag em /admin/cartao-links ou INFINITEPAY_HANDLE.');
  }
  const baseUrl = getBaseUrl();
  const phoneDigits = String(input.patientCelular || '').replace(/\D/g, '');
  const phoneFormatted = phoneDigits ? (phoneDigits.startsWith('55') ? `+${phoneDigits}` : `+55${phoneDigits}`) : undefined;

  const payload: Record<string, unknown> = {
    handle,
    order_nsu: input.orderNsu,
    redirect_url: `${baseUrl}/pagar/${encodeURIComponent(input.code)}?status=approved`,
    webhook_url: `${baseUrl}/api/webhooks/card-links/infinitepay`,
    items: [
      {
        quantity: 1,
        price: Math.round(input.grossAmount * 100),
        description: input.descricao.slice(0, 120),
      },
    ],
  };

  if (input.patientNome || input.patientEmail || phoneFormatted) {
    payload.customer = {
      ...(input.patientNome ? { name: input.patientNome.slice(0, 120) } : {}),
      ...(input.patientEmail ? { email: input.patientEmail.trim().toLowerCase() } : {}),
      ...(phoneFormatted ? { phone_number: phoneFormatted } : {}),
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const apiKey = (process.env.INFINITEPAY_API_KEY || '').trim();
  if (apiKey) {
    headers['X-Api-Key'] = apiKey;
  }

  const res = await fetch(`${getInfinitePayApiBase()}/invoices/public/checkout/links`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });

  const data = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok) {
    const msg =
      (typeof data.message === 'string' && data.message) ||
      (typeof data.error === 'string' && data.error) ||
      `InfinitePay retornou HTTP ${res.status}`;
    throw new Error(`Erro InfinitePay: ${msg}`);
  }

  const checkoutUrl = sanitizeHttpsUrl(data.url || data.checkout_url || data.link);
  if (!checkoutUrl) {
    throw new Error('InfinitePay não retornou uma URL de checkout HTTPS válida.');
  }

  return {
    provider: 'infinitepay',
    checkoutUrl,
    providerPreferenceId: typeof data.slug === 'string' ? data.slug : input.orderNsu,
    raw: data,
  };
}

export async function checkInfinitePayPaymentStatus(params: {
  handle: string;
  orderNsu: string;
  transactionNsu?: string | null;
  slug?: string | null;
}): Promise<ProviderPaymentCheckResult> {
  const res = await fetch(`${getInfinitePayApiBase()}/invoices/public/checkout/payment_check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      handle: params.handle,
      order_nsu: params.orderNsu,
      ...(params.transactionNsu ? { transaction_nsu: params.transactionNsu } : {}),
      ...(params.slug ? { slug: params.slug } : {}),
    }),
    signal: AbortSignal.timeout(12000),
  });
  const data = await res.json().catch(() => ({} as Record<string, unknown>));
  const isPaid = Boolean(data.paid === true || String(data.status || '').toLowerCase() === 'paid');
  const amountCents = Number(data.paid_amount ?? data.amount ?? 0);
  return {
    paid: isPaid,
    status: isPaid ? 'PAID' : 'PENDING',
    providerPaymentId:
      typeof data.transaction_nsu === 'string'
        ? data.transaction_nsu
        : params.transactionNsu || null,
    paidAmount: amountCents > 0 ? Math.round(amountCents) / 100 : null,
    paidInstallments: Number(data.installments || 0) > 0 ? Number(data.installments) : null,
    cardBrand: typeof data.capture_method === 'string' ? data.capture_method : null,
    raw: data,
  };
}

// ── 2. MERCADO PAGO (Checkout Pro — Cartão Parcelado) ────────────────────────

async function createMercadoPagoCardLink(input: ProviderCreateLinkInput): Promise<ProviderCreateLinkOutput> {
  const token = (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
  if (!token) {
    throw new Error('MERCADOPAGO_ACCESS_TOKEN não configurado.');
  }
  const baseUrl = getBaseUrl();
  const publicPayUrl = `${baseUrl}/pagar/${encodeURIComponent(input.code)}`;
  const nameParts = input.patientNome.trim().split(/\s+/).filter(Boolean);
  const firstName = (nameParts[0] || 'Cliente').slice(0, 60);
  const lastName = (nameParts.slice(1).join(' ') || 'Benavera').slice(0, 60);
  const docDigits = String(input.patientCpf || '').replace(/\D/g, '');

  const payload: Record<string, unknown> = {
    items: [
      {
        id: input.code,
        title: input.descricao.slice(0, 200),
        description: `Pagamento parcelado no cartão — ${input.descricao}`.slice(0, 250),
        quantity: 1,
        currency_id: 'BRL',
        unit_price: Number(input.grossAmount.toFixed(2)),
      },
    ],
    payer: {
      name: firstName,
      surname: lastName,
      ...(input.patientEmail ? { email: input.patientEmail.trim().toLowerCase() } : {}),
      ...(docDigits.length === 11 || docDigits.length === 14
        ? {
            identification: {
              type: docDigits.length === 11 ? 'CPF' : 'CNPJ',
              number: docDigits,
            },
          }
        : {}),
    },
    payment_methods: {
      installments: Math.max(1, Math.min(12, input.maxInstallments)),
      // Foca no cartão de crédito (exclui boleto/lotérica/caixa eletrônico para liquidação imediata)
      excluded_payment_types: [{ id: 'ticket' }, { id: 'atm' }],
    },
    external_reference: input.orderNsu,
    notification_url: `${baseUrl}/api/webhooks/card-links/mercadopago`,
    back_urls: {
      success: `${publicPayUrl}?status=approved`,
      pending: `${publicPayUrl}?status=pending`,
      failure: `${publicPayUrl}?status=failure`,
    },
    auto_return: 'approved',
    statement_descriptor: 'BENAVERA',
  };

  const res = await fetch(`${getMercadoPagoApiBase()}/checkout/preferences`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-Idempotency-Key': input.orderNsu,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });

  const data = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok) {
    const msg =
      (typeof data.message === 'string' && data.message) ||
      (typeof data.error === 'string' && data.error) ||
      `Mercado Pago retornou HTTP ${res.status}`;
    throw new Error(`Erro Mercado Pago: ${msg}`);
  }

  const checkoutUrl = sanitizeMercadoPagoUrl(data.init_point || data.sandbox_init_point);
  if (!checkoutUrl) {
    throw new Error('Mercado Pago não retornou uma URL de checkout válida.');
  }

  return {
    provider: 'mercadopago',
    checkoutUrl,
    providerPreferenceId: typeof data.id === 'string' ? data.id : null,
    raw: data,
  };
}

export function mapMercadoPagoStatus(mpStatus: string): CardLinkStatus {
  const s = String(mpStatus || '').toLowerCase();
  if (s === 'approved') return 'PAID';
  if (s === 'refunded') return 'REFUNDED';
  if (s === 'charged_back') return 'CHARGEBACK';
  if (s === 'cancelled' || s === 'rejected') return 'PENDING';
  return 'PENDING';
}

export async function checkMercadoPagoPaymentByOrderNsu(
  orderNsu: string,
  paymentId?: string | null
): Promise<ProviderPaymentCheckResult> {
  const token = (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
  if (!token) {
    return { paid: false, status: 'PENDING' };
  }
  const base = getMercadoPagoApiBase();
  const headers = { Authorization: `Bearer ${token}` };

  let payment: Record<string, unknown> | null = null;
  if (paymentId) {
    const res = await fetch(`${base}/v1/payments/${encodeURIComponent(paymentId)}`, {
      headers,
      signal: AbortSignal.timeout(12000),
    });
    if (res.ok) {
      payment = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    }
  }

  if (orderNsu && (!payment || String(payment.status || '').toLowerCase() !== 'approved')) {
    const res = await fetch(
      `${base}/v1/payments/search?external_reference=${encodeURIComponent(orderNsu)}&sort=date_created&criteria=desc&limit=5`,
      { headers, signal: AbortSignal.timeout(12000) }
    );
    if (res.ok) {
      const search = (await res.json().catch(() => ({}))) as { results?: Array<Record<string, unknown>> };
      const list = Array.isArray(search.results) ? search.results : [];
      const approved = list.find(p => String(p.status || '').toLowerCase() === 'approved');
      if (approved) {
        payment = approved;
      } else if (!payment && list[0]) {
        payment = list[0];
      }
    }
  }

  if (!payment) {
    return { paid: false, status: 'PENDING' };
  }

  const status = mapMercadoPagoStatus(String(payment.status || ''));
  return {
    paid: status === 'PAID',
    status,
    providerPaymentId: payment.id ? String(payment.id) : null,
    paidAmount: Number(payment.transaction_amount || 0) > 0 ? Number(payment.transaction_amount) : null,
    paidInstallments: Number(payment.installments || 0) > 0 ? Number(payment.installments) : null,
    cardBrand: typeof payment.payment_method_id === 'string' ? payment.payment_method_id : null,
    raw: payment,
  };
}

// ── 3. ASAAS (Links de Pagamento v3 — até 21x) ───────────────────────────────

async function createAsaasCardLink(input: ProviderCreateLinkInput): Promise<ProviderCreateLinkOutput> {
  const apiKey = getAsaasApiKey();
  if (!apiKey) {
    throw new Error('ASAAS_API_KEY não configurada na Vercel.');
  }
  const baseUrl = getBaseUrl();
  const publicPayUrl = `${baseUrl}/pagar/${encodeURIComponent(input.code)}`;

  const payload = {
    name: input.descricao.slice(0, 100),
    description: `Benavera — ${input.descricao} (${input.patientNome})`.slice(0, 500),
    value: Number(input.grossAmount.toFixed(2)),
    billingType: 'CREDIT_CARD',
    chargeType: 'INSTALLMENT',
    maxInstallmentCount: Math.max(1, Math.min(21, input.maxInstallments)),
    dueDateLimitDays: 7,
    externalReference: input.orderNsu,
    notificationEnabled: true,
    callback: {
      successUrl: `${publicPayUrl}?status=approved`,
      autoRedirect: true,
    },
  };

  const res = await fetch(`${getAsaasApiBase()}/paymentLinks`, {
    method: 'POST',
    headers: {
      access_token: apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });

  const data = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok) {
    const errorsArr = Array.isArray(data.errors) ? data.errors : [];
    const firstDesc =
      errorsArr[0] && typeof (errorsArr[0] as any).description === 'string'
        ? String((errorsArr[0] as any).description)
        : `Asaas retornou HTTP ${res.status}`;
    throw new Error(`Erro Asaas: ${firstDesc}`);
  }

  const checkoutUrl = sanitizeHttpsUrl(data.url);
  if (!checkoutUrl) {
    throw new Error('Asaas não retornou uma URL de pagamento válida.');
  }

  return {
    provider: 'asaas',
    checkoutUrl,
    providerPreferenceId: typeof data.id === 'string' ? data.id : null,
    raw: data,
  };
}

export function mapAsaasStatus(asaasStatus: string): CardLinkStatus {
  const s = String(asaasStatus || '').toUpperCase();
  if (s === 'CONFIRMED' || s === 'RECEIVED' || s === 'RECEIVED_IN_CASH') return 'PAID';
  if (s === 'REFUNDED' || s === 'REFUND_REQUESTED') return 'REFUNDED';
  if (s === 'CHARGEBACK_REQUESTED' || s === 'CHARGEBACK_DISPUTE') return 'CHARGEBACK';
  return 'PENDING';
}

export async function checkAsaasPaymentByOrderNsu(orderNsu: string): Promise<ProviderPaymentCheckResult> {
  const apiKey = getAsaasApiKey();
  if (!apiKey) return { paid: false, status: 'PENDING' };

  const res = await fetch(
    `${getAsaasApiBase()}/payments?externalReference=${encodeURIComponent(orderNsu)}&limit=5`,
    {
      headers: { access_token: apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(12000),
    }
  );
  if (!res.ok) return { paid: false, status: 'PENDING' };
  const payload = (await res.json().catch(() => ({}))) as { data?: Array<Record<string, unknown>> };
  const list = Array.isArray(payload.data) ? payload.data : [];
  const match =
    list.find(p => mapAsaasStatus(String(p.status || '')) === 'PAID') || list[0] || null;
  if (!match) return { paid: false, status: 'PENDING' };

  const status = mapAsaasStatus(String(match.status || ''));
  return {
    paid: status === 'PAID',
    status,
    providerPaymentId: match.id ? String(match.id) : null,
    paidAmount: Number(match.value || 0) > 0 ? Number(match.value) : null,
    paidInstallments: Number(match.installmentCount || 0) > 0 ? Number(match.installmentCount) : null,
    cardBrand:
      match.creditCard && typeof (match.creditCard as any).creditCardBrand === 'string'
        ? String((match.creditCard as any).creditCardBrand)
        : null,
    raw: match,
  };
}

// ── Dispatcher Unificado ─────────────────────────────────────────────────────

export async function createProviderCardCheckout(
  provider: CardLinkProvider,
  input: ProviderCreateLinkInput
): Promise<ProviderCreateLinkOutput> {
  if (provider === 'infinitepay') {
    return createInfinitePayLink(input);
  }
  if (provider === 'asaas') {
    return createAsaasCardLink(input);
  }
  return createMercadoPagoCardLink(input);
}

export async function checkProviderPaymentStatus(params: {
  provider: CardLinkProvider;
  orderNsu: string;
  providerPaymentId?: string | null;
  providerPreferenceId?: string | null;
  settings: CardLinkSettingsDTO;
}): Promise<ProviderPaymentCheckResult> {
  if (params.provider === 'infinitepay') {
    const handle = getInfinitePayHandle(params.settings);
    if (!handle) return { paid: false, status: 'PENDING' };
    return checkInfinitePayPaymentStatus({
      handle,
      orderNsu: params.orderNsu,
      transactionNsu: params.providerPaymentId,
      slug: params.providerPreferenceId,
    });
  }
  if (params.provider === 'asaas') {
    return checkAsaasPaymentByOrderNsu(params.orderNsu);
  }
  return checkMercadoPagoPaymentByOrderNsu(params.orderNsu, params.providerPaymentId);
}
