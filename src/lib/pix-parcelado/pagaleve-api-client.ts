// src/lib/pix-parcelado/pagaleve-api-client.ts
// Cliente HTTP server-only para integração direta via API REST v1 da Pagaleve
// Documentação oficial: https://docs.pagaleve.com.br/reference/pagaleve-api
//
// Recursos implementados:
// - Autenticação JWT (POST /v1/authentication) com cache em memória e renovação automática em 401
// - Criação de checkout Pix Parcelado 4x quinzenais (POST /v1/checkouts) com Idempotency-Key
// - Consulta autoritativa de checkout no servidor (GET /v1/checkouts/{id})
// - Captura de pagamento após autorização (POST /v1/payments, intent: CAPTURE) com Idempotency-Key
// - Consulta de pagamento (GET /v1/payments/{id}) e reembolso (POST /v1/payments/{id}/refund)
// - Segurança: nunca registra credenciais, tokens ou CPF em logs; suporta trava formal de Split

import { timingSafeEqual } from 'node:crypto';
import {
  onlyDigits,
  roundBrl,
  toCents,
  type PixParceladoEnvironment,
  type PixParceladoStatus,
} from './types';
import type { PagaleveSplitRecipient } from './split-architecture';

const DEFAULT_SANDBOX_BASE_URL = 'https://sandbox-api.pagaleve.io';
const DEFAULT_PRODUCTION_BASE_URL = 'https://api.pagaleve.com.br';

interface CachedToken {
  accessToken: string;
  expiresAtMs: number;
}

// Cache de JWT em memória isolado por (environment + baseUrl + username)
const _tokenCache = new Map<string, CachedToken>();

export interface PagaleveApiConfig {
  environment: PixParceladoEnvironment;
  baseUrl: string;
  username: string;
  password: string;
  webhookSecret: string;
  timeoutMs: number;
}

export interface PagaleveCheckoutResponse {
  id: string;
  state: string;
  checkout_url?: string;
  redirect_checkout_url?: string;
  expiration_date?: string;
  order?: {
    reference?: string;
    amount?: number;
    description?: string;
  };
  payment?: {
    id?: string;
    state?: string;
    amount?: number;
  };
}

export interface PagalevePaymentResponse {
  id: string;
  checkout_id?: string;
  state: string;
  amount: number;
  currency?: string;
  reference?: string;
  created_at?: string;
}

export interface PagaleveRefundResponse {
  id: string;
  payment_id?: string;
  amount: number;
  state?: string;
  reason?: string;
}

export interface PagaleveApiHealthDTO {
  ok: boolean;
  environment: PixParceladoEnvironment;
  baseUrl: string;
  credentialsConfigured: boolean;
  webhookSecretConfigured: boolean;
  authenticated: boolean;
  tokenExpiresIn: number | null;
  checkedAt: string;
  error?: string | null;
}

export class PagaleveApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = 'PIX_PARCELADO_API_ERROR') {
    super(message);
    this.name = 'PagaleveApiError';
    this.status = status;
    this.code = code;
  }
}

export function clearPagaleveTokenCache(): void {
  _tokenCache.clear();
}

export function getPagaleveApiConfig(
  environment: PixParceladoEnvironment = 'sandbox',
  env: NodeJS.ProcessEnv = process.env
): PagaleveApiConfig {
  const isProd = environment === 'production';

  const rawBase = isProd
    ? env.PAGALEVE_PRODUCTION_BASE_URL || env.PAGALEVE_API_BASE_URL || DEFAULT_PRODUCTION_BASE_URL
    : env.PAGALEVE_SANDBOX_BASE_URL || env.PAGALEVE_API_BASE_URL || DEFAULT_SANDBOX_BASE_URL;

  const username = String(
    (isProd ? env.PAGALEVE_PRODUCTION_USERNAME : env.PAGALEVE_SANDBOX_USERNAME) ||
      env.PAGALEVE_API_USERNAME ||
      ''
  ).trim();

  const password = String(
    (isProd ? env.PAGALEVE_PRODUCTION_PASSWORD : env.PAGALEVE_SANDBOX_PASSWORD) ||
      env.PAGALEVE_API_PASSWORD ||
      ''
  ).trim();

  const webhookSecret = String(env.PAGALEVE_WEBHOOK_SECRET || '').trim();
  const parsedTimeout = Number(env.PAGALEVE_TIMEOUT_MS || 15000);
  const timeoutMs = Number.isFinite(parsedTimeout)
    ? Math.max(3000, Math.min(30000, parsedTimeout))
    : 15000;

  return {
    environment,
    baseUrl: String(rawBase).trim().replace(/\/+$/, ''),
    username,
    password,
    webhookSecret,
    timeoutMs,
  };
}

export function isValidPagaleveBaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isPagaleveApiConfigured(
  environment: PixParceladoEnvironment = 'sandbox',
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const cfg = getPagaleveApiConfig(environment, env);
  return Boolean(
    isValidPagaleveBaseUrl(cfg.baseUrl) &&
      cfg.username.length >= 3 &&
      cfg.password.length >= 3
  );
}

export function isPagaleveWebhookSecretConfigured(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return String(env.PAGALEVE_WEBHOOK_SECRET || '').trim().length >= 16;
}

/**
 * Comparação timing-safe do segredo de webhook (URL token ou header x-webhook-token / Bearer).
 */
export function verifyPagaleveWebhookToken(
  providedToken: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  const expected = String(env.PAGALEVE_WEBHOOK_SECRET || '').trim();
  const provided = String(providedToken || '').trim();
  if (!expected || !provided) return false;

  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Mapeia o estado oficial de checkout/pagamento da API para o status interno do Pix Parcelado.
 */
export function mapPagaleveStateToPixParcelado(
  checkoutState: string | null | undefined,
  paymentState?: string | null
): PixParceladoStatus {
  const pay = String(paymentState || '').trim().toUpperCase();
  if (pay === 'REFUNDED') return 'REFUNDED';
  if (pay === 'CAPTURED' || pay === 'COMPLETED' || pay === 'PAID') return 'PAID';
  if (pay === 'CANCELED' || pay === 'CANCELLED' || pay === 'RELEASED') return 'CANCELLED';
  if (pay === 'DECLINED' || pay === 'FAILED') return 'DECLINED';

  const chk = String(checkoutState || '').trim().toUpperCase();
  switch (chk) {
    case 'COMPLETED':
    case 'CAPTURED':
    case 'PAID':
      return 'PAID';
    case 'AUTHORIZED':
      return 'AUTHORIZED';
    case 'CANCELED':
    case 'CANCELLED':
      return 'CANCELLED';
    case 'EXPIRED':
      return 'EXPIRED';
    case 'DECLINED':
    case 'FAILED':
    case 'REJECTED':
      return 'DECLINED';
    case 'REFUNDED':
      return 'REFUNDED';
    case 'NEW':
    case 'PENDING':
    case 'CREATED':
    default:
      return 'PENDING';
  }
}

async function fetchAuthToken(cfg: PagaleveApiConfig, forceRefresh = false): Promise<{
  accessToken: string;
  expiresIn: number;
}> {
  if (!isValidPagaleveBaseUrl(cfg.baseUrl)) {
    throw new PagaleveApiError(
      'URL da API de Pix Parcelado inválida ou sem HTTPS.',
      503,
      'PIX_PARCELADO_INVALID_URL'
    );
  }
  if (!cfg.username || !cfg.password) {
    throw new PagaleveApiError(
      'Credenciais da API de Pix Parcelado não configuradas no ambiente.',
      503,
      'PIX_PARCELADO_NOT_CONFIGURED'
    );
  }

  const cacheKey = `${cfg.environment}|${cfg.baseUrl}|${cfg.username}`;
  const cached = _tokenCache.get(cacheKey);
  if (!forceRefresh && cached && cached.expiresAtMs > Date.now() + 60_000) {
    return {
      accessToken: cached.accessToken,
      expiresIn: Math.max(0, Math.floor((cached.expiresAtMs - Date.now()) / 1000)),
    };
  }

  const res = await fetch(`${cfg.baseUrl}/v1/authentication`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      username: cfg.username,
      password: cfg.password,
    }),
    signal: AbortSignal.timeout(cfg.timeoutMs),
    cache: 'no-store',
  });

  const data = (await res.json().catch(() => null)) as Record<string, any> | null;
  const token = String(data?.access_token || data?.token || '').trim();

  if (!res.ok || !token) {
    throw new PagaleveApiError(
      'Não foi possível autenticar na API de Pix Parcelado. Verifique as credenciais configuradas.',
      res.status === 401 || res.status === 403 ? 401 : 502,
      'PIX_PARCELADO_AUTH_FAILED'
    );
  }

  let ttlSec = Number(data?.expires_in || 0);
  if ((!Number.isFinite(ttlSec) || ttlSec <= 0) && data?.expiration_date) {
    const parsedExpMs = Date.parse(String(data.expiration_date));
    if (Number.isFinite(parsedExpMs) && parsedExpMs > Date.now()) {
      ttlSec = Math.floor((parsedExpMs - Date.now()) / 1000);
    }
  }
  if (!Number.isFinite(ttlSec) || ttlSec <= 0) {
    ttlSec = 3600;
  }

  const ttlMs = Math.max(120, Math.min(7200, ttlSec)) * 1000;
  // Renova com margem de segurança de 5 minutos antes de expirar
  const safeTtlMs = Math.max(60_000, ttlMs - 300_000);
  _tokenCache.set(cacheKey, {
    accessToken: token,
    expiresAtMs: Date.now() + safeTtlMs,
  });

  return { accessToken: token, expiresIn: Math.round(ttlMs / 1000) };
}

async function apiRequest<T>(
  path: string,
  options: {
    environment: PixParceladoEnvironment;
    method?: 'GET' | 'POST';
    body?: Record<string, unknown>;
    idempotencyKey?: string;
    retryOn401?: boolean;
  }
): Promise<T> {
  const cfg = getPagaleveApiConfig(options.environment);
  const { accessToken } = await fetchAuthToken(cfg, options.retryOn401 === false);

  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${accessToken}`,
  };
  if (options.body) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  const url = `${cfg.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(cfg.timeoutMs),
    cache: 'no-store',
  });

  // Se o token expirou no servidor, renova 1 vez automaticamente
  if (res.status === 401 && options.retryOn401 !== false) {
    const cacheKey = `${cfg.environment}|${cfg.baseUrl}|${cfg.username}`;
    _tokenCache.delete(cacheKey);
    return apiRequest<T>(path, { ...options, retryOn401: false });
  }

  const text = await res.text().catch(() => '');
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    // Sanitiza mensagens de erro para nunca expor nome do provedor ou dados sensíveis ao cliente final
    const rawCode = typeof parsed?.code === 'string' ? parsed.code : `HTTP_${res.status}`;
    const rawDetail =
      typeof parsed?.message === 'string'
        ? parsed.message.replace(/pagaleve/gi, 'serviço de Pix Parcelado').slice(0, 220)
        : `Serviço de Pix Parcelado respondeu HTTP ${res.status}.`;
    throw new PagaleveApiError(rawDetail, res.status, rawCode);
  }

  return parsed as T;
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = String(fullName || 'Paciente').trim().split(/\s+/).filter(Boolean);
  return {
    firstName: (parts[0] || 'Paciente').slice(0, 60),
    lastName: (parts.slice(1).join(' ') || 'Benavera').slice(0, 60),
  };
}

/**
 * Cria um checkout direto via API REST (`POST /v1/checkouts`) em modo Pix Parcelado (4x quinzenais).
 * LGPD Art. 11: envia apenas rótulo comercial genérico — nunca dados clínicos.
 */
export async function createPagaleveCheckout(params: {
  environment: PixParceladoEnvironment;
  operationCode: string;
  idempotencyKey: string;
  amountBrl: number;
  serviceLabel: string;
  approveUrl: string;
  cancelUrl: string;
  webhookUrl: string;
  patientName: string;
  patientEmail?: string | null;
  patientPhone?: string | null;
  patientCpfDigits?: string | null;
  billingAddress?: {
    street?: string;
    number?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    zipcode?: string;
  } | null;
}): Promise<{
  checkoutId: string;
  checkoutUrl: string;
  state: string;
  expirationDate: string | null;
}> {
  const amountCents = toCents(roundBrl(params.amountBrl));
  if (amountCents < 100) {
    throw new PagaleveApiError('Valor mínimo inválido para Pix Parcelado.', 400, 'INVALID_AMOUNT');
  }

  const { firstName, lastName } = splitName(params.patientName);
  const fullName = `${firstName} ${lastName}`.trim();
  const phoneDigits = onlyDigits(params.patientPhone).replace(/^55(?=\d{10,11}$)/, '');
  const cpfDigits = onlyDigits(params.patientCpfDigits);
  const cleanEmail = String(params.patientEmail || '').trim().toLowerCase();

  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new PagaleveApiError(
      'Informe um e-mail real do paciente para a análise do Pix Parcelado.',
      400,
      'INVALID_EMAIL'
    );
  }

  const shopper: Record<string, unknown> = {
    first_name: firstName,
    last_name: lastName,
    email: cleanEmail,
  };
  if (phoneDigits.length >= 10) {
    shopper.phone = phoneDigits;
  }
  if (cpfDigits.length === 11) {
    shopper.cpf = cpfDigits;
  }

  const rawZip = onlyDigits(params.billingAddress?.zipCode || params.billingAddress?.zipcode);
  let normalizedAddress: Record<string, string> | null = null;
  if (rawZip.length === 8) {
    normalizedAddress = {
      name: fullName,
      street: String(params.billingAddress?.street || 'Rua não informada').trim().slice(0, 120),
      number: String(params.billingAddress?.number || 'S/N').trim().slice(0, 20),
      neighborhood: String(params.billingAddress?.neighborhood || 'Centro').trim().slice(0, 80),
      city: String(params.billingAddress?.city || 'São Paulo').trim().slice(0, 80),
      state: String(params.billingAddress?.state || 'SP').trim().toUpperCase().slice(0, 2),
      zip_code: rawZip,
      ...(phoneDigits.length >= 10 ? { phone_number: phoneDigits } : {}),
    };
    shopper.billing_address = normalizedAddress;
  }

  const orderObj: Record<string, unknown> = {
    reference: params.operationCode,
    amount: amountCents,
    description: params.serviceLabel,
    items: [
      {
        name: params.serviceLabel,
        price: amountCents,
        quantity: 1,
        sku: 'BENAVERA-SERVICO',
      },
    ],
  };
  if (normalizedAddress) {
    orderObj.shipping = {
      amount: 0,
      pickup: true,
      address: normalizedAddress,
    };
  }

  const payload = {
    approve_url: params.approveUrl,
    cancel_url: params.cancelUrl,
    webhook_url: params.webhookUrl,
    is_pix_upfront: false,
    order: orderObj,
    shopper,
  };

  const res = await apiRequest<PagaleveCheckoutResponse>('/v1/checkouts', {
    environment: params.environment,
    method: 'POST',
    body: payload,
    idempotencyKey: params.idempotencyKey,
  });

  const checkoutId = String(res?.id || '').trim();
  const checkoutUrl = String(res?.redirect_checkout_url || res?.checkout_url || '').trim();

  if (!checkoutId || !checkoutUrl) {
    throw new PagaleveApiError(
      'Resposta incompleta ao gerar link de Pix Parcelado.',
      502,
      'INVALID_CHECKOUT_RESPONSE'
    );
  }

  return {
    checkoutId,
    checkoutUrl,
    state: String(res?.state || 'NEW'),
    expirationDate: res?.expiration_date ? String(res.expiration_date) : null,
  };
}

/**
 * Consulta autoritativa do estado de um checkout no servidor (`GET /v1/checkouts/{id}`).
 */
export async function getPagaleveCheckout(
  checkoutId: string,
  environment: PixParceladoEnvironment
): Promise<PagaleveCheckoutResponse> {
  const safeId = encodeURIComponent(String(checkoutId || '').trim());
  if (!safeId) {
    throw new PagaleveApiError('Identificador de checkout ausente.', 400, 'MISSING_CHECKOUT_ID');
  }
  return apiRequest<PagaleveCheckoutResponse>(`/v1/checkouts/${safeId}`, {
    environment,
    method: 'GET',
  });
}

/**
 * Captura efetivamente um checkout que atingiu o estado AUTHORIZED (`POST /v1/payments`).
 * Envia `recipients[]` SOMENTE quando explicitamente fornecido após validação formal de Split.
 */
export async function createPagalevePaymentCapture(params: {
  environment: PixParceladoEnvironment;
  checkoutId: string;
  amountBrl: number;
  operationCode: string;
  idempotencyKey: string;
  recipients?: PagaleveSplitRecipient[] | null;
}): Promise<PagalevePaymentResponse> {
  const amountCents = toCents(roundBrl(params.amountBrl));
  const body: Record<string, unknown> = {
    checkout_id: params.checkoutId,
    amount: amountCents,
    currency: 'BRL',
    intent: 'CAPTURE',
    reference: params.operationCode,
  };
  if (Array.isArray(params.recipients) && params.recipients.length > 0) {
    body.recipients = params.recipients;
  }

  return apiRequest<PagalevePaymentResponse>('/v1/payments', {
    environment: params.environment,
    method: 'POST',
    body,
    idempotencyKey: params.idempotencyKey,
  });
}

/**
 * Consulta um pagamento específico (`GET /v1/payments/{id}`).
 */
export async function getPagalevePayment(
  paymentId: string,
  environment: PixParceladoEnvironment
): Promise<PagalevePaymentResponse> {
  const safeId = encodeURIComponent(String(paymentId || '').trim());
  if (!safeId) {
    throw new PagaleveApiError('Identificador de pagamento ausente.', 400, 'MISSING_PAYMENT_ID');
  }
  return apiRequest<PagalevePaymentResponse>(`/v1/payments/${safeId}`, {
    environment,
    method: 'GET',
  });
}

/**
 * Solicita estorno/reembolso total ou parcial de um pagamento capturado (`POST /v1/payments/{id}/refund`).
 */
export async function refundPagalevePayment(params: {
  environment: PixParceladoEnvironment;
  paymentId: string;
  amountBrl: number;
  reason?: 'REQUESTED_BY_CUSTOMER' | 'DUPLICATE' | 'FRAUDULENT';
  reference: string;
  description?: string;
  idempotencyKey: string;
}): Promise<PagaleveRefundResponse> {
  const safeId = encodeURIComponent(String(params.paymentId || '').trim());
  if (!safeId) {
    throw new PagaleveApiError('Identificador de pagamento ausente para estorno.', 400, 'MISSING_PAYMENT_ID');
  }
  const amountCents = toCents(roundBrl(params.amountBrl));
  return apiRequest<PagaleveRefundResponse>(`/v1/payments/${safeId}/refund`, {
    environment: params.environment,
    method: 'POST',
    body: {
      amount: amountCents,
      reason: params.reason || 'REQUESTED_BY_CUSTOMER',
      reference: params.reference,
      ...(params.description ? { description: params.description.slice(0, 180) } : {}),
    },
    idempotencyKey: params.idempotencyKey,
  });
}

/**
 * Testa autenticação direta na API REST (usado pelo Backoffice Admin).
 */
export async function testPagaleveApiConnection(
  environment: PixParceladoEnvironment = 'sandbox'
): Promise<PagaleveApiHealthDTO> {
  const cfg = getPagaleveApiConfig(environment);
  const checkedAt = new Date().toISOString();
  const credentialsConfigured = isPagaleveApiConfigured(environment);
  const webhookSecretConfigured = isPagaleveWebhookSecretConfigured();

  if (!credentialsConfigured) {
    return {
      ok: false,
      environment,
      baseUrl: cfg.baseUrl,
      credentialsConfigured: false,
      webhookSecretConfigured,
      authenticated: false,
      tokenExpiresIn: null,
      checkedAt,
      error:
        'Credenciais diretas da API (PAGALEVE_API_USERNAME / PAGALEVE_API_PASSWORD) ainda não configuradas no ambiente.',
    };
  }

  try {
    const auth = await fetchAuthToken(cfg, true);
    return {
      ok: true,
      environment,
      baseUrl: cfg.baseUrl,
      credentialsConfigured: true,
      webhookSecretConfigured,
      authenticated: true,
      tokenExpiresIn: auth.expiresIn,
      checkedAt,
      error: null,
    };
  } catch (err) {
    return {
      ok: false,
      environment,
      baseUrl: cfg.baseUrl,
      credentialsConfigured: true,
      webhookSecretConfigured,
      authenticated: false,
      tokenExpiresIn: null,
      checkedAt,
      error: err instanceof Error ? err.message : 'Falha de autenticação na API.',
    };
  }
}
