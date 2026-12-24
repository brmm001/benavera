// src/lib/pix-parcelado/woo-client.ts
// Cliente HTTP server-only para a API REST v3 do WooCommerce (pagamentos.benavera.com.br)
// Protege credenciais via variáveis de ambiente, nunca registra segredos ou PII em logs,
// e verifica assinaturas HMAC-SHA256 Base64 dos webhooks com comparação timing-safe.

import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  buildWooGuestOrderPayUrl,
  onlyDigits,
  roundBrl,
  type WooHealthStatusDTO,
} from './types';

const DEFAULT_WOO_BASE_URL = 'https://pagamentos.benavera.com.br';
const DEFAULT_BASE_PRODUCT_SKU = 'BENAVERA-TRATAMENTO';

let _cachedBaseProductId: number | null = null;

export interface WooClientConfig {
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
  webhookSecret: string;
  timeoutMs: number;
  baseProductId: number | null;
}

export interface WooOrderResponse {
  id: number;
  order_key: string;
  status: string;
  currency: string;
  total: string;
  payment_method: string;
  payment_method_title: string;
  transaction_id: string;
  payment_url?: string;
  date_paid_gmt?: string | null;
  meta_data?: Array<{ id?: number; key: string; value: unknown }>;
}

export class WooCommerceApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = 'WOO_API_ERROR') {
    super(message);
    this.name = 'WooCommerceApiError';
    this.status = status;
    this.code = code;
  }
}

export function getWooClientConfig(baseUrlOverride?: string | null): WooClientConfig {
  const rawBase = (
    baseUrlOverride ||
    process.env.WOO_PAGALEVE_BASE_URL ||
    DEFAULT_WOO_BASE_URL
  )
    .trim()
    .replace(/\/+$/, '');
  const consumerKey = String(process.env.WOO_PAGALEVE_CONSUMER_KEY || '').trim();
  const consumerSecret = String(process.env.WOO_PAGALEVE_CONSUMER_SECRET || '').trim();
  const webhookSecret = String(process.env.WOO_PAGALEVE_WEBHOOK_SECRET || '').trim();
  const parsedTimeout = Number(process.env.WOO_PAGALEVE_TIMEOUT_MS || 15000);
  const timeoutMs = Number.isFinite(parsedTimeout)
    ? Math.max(3000, Math.min(30000, parsedTimeout))
    : 15000;
  const rawProdId = Number(process.env.WOO_PAGALEVE_BASE_PRODUCT_ID || 0);
  const baseProductId = Number.isInteger(rawProdId) && rawProdId > 0 ? rawProdId : null;

  return {
    baseUrl: rawBase || DEFAULT_WOO_BASE_URL,
    consumerKey,
    consumerSecret,
    webhookSecret,
    timeoutMs,
    baseProductId,
  };
}

export function isValidWooBaseUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:') return true;
    // Permite http apenas em localhost para desenvolvimento/testes Docker locais
    if (
      parsed.protocol === 'http:' &&
      process.env.NODE_ENV !== 'production' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isWooPagaleveConfigured(baseUrlOverride?: string | null): boolean {
  const cfg = getWooClientConfig(baseUrlOverride);
  return Boolean(
    isValidWooBaseUrl(cfg.baseUrl) &&
      cfg.consumerKey.length >= 10 &&
      cfg.consumerSecret.length >= 10
  );
}

export function isWooWebhookSecretConfigured(): boolean {
  return String(process.env.WOO_PAGALEVE_WEBHOOK_SECRET || '').trim().length >= 16;
}

function buildBasicAuthHeader(key: string, secret: string): string {
  const token = Buffer.from(`${key}:${secret}`, 'utf8').toString('base64');
  return `Basic ${token}`;
}

async function wooRequest<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT';
    body?: Record<string, unknown>;
    baseUrlOverride?: string | null;
  } = {}
): Promise<T> {
  const cfg = getWooClientConfig(options.baseUrlOverride);
  if (!isValidWooBaseUrl(cfg.baseUrl)) {
    throw new WooCommerceApiError(
      'URL do WooCommerce auxiliar inválida ou sem HTTPS.',
      503,
      'WOO_INVALID_URL'
    );
  }
  if (!cfg.consumerKey || !cfg.consumerSecret) {
    throw new WooCommerceApiError(
      'Credenciais da API REST do WooCommerce (WOO_PAGALEVE_CONSUMER_KEY / WOO_PAGALEVE_CONSUMER_SECRET) não configuradas.',
      503,
      'WOO_NOT_CONFIGURED'
    );
  }

  const url = `${cfg.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      Accept: 'application/json',
      Authorization: buildBasicAuthHeader(cfg.consumerKey, cfg.consumerSecret),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    signal: AbortSignal.timeout(cfg.timeoutMs),
    cache: 'no-store',
  });

  const text = await res.text().catch(() => '');
  let parsed: any = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const safeMsg =
      typeof parsed?.message === 'string' && parsed.message.length > 0
        ? parsed.message.slice(0, 240)
        : `WooCommerce respondeu HTTP ${res.status}.`;
    const safeCode = typeof parsed?.code === 'string' ? parsed.code : `WOO_HTTP_${res.status}`;
    throw new WooCommerceApiError(safeMsg, res.status, safeCode);
  }

  return parsed as T;
}

/**
 * Localiza (ou cria de forma idempotente) o produto virtual oculto BENAVERA-TRATAMENTO.
 * Necessário porque o plugin oficial wc-pagaleve envia `order.items[]` a partir dos line_items do pedido.
 */
async function resolveDynamicBaseProductId(baseUrlOverride?: string | null): Promise<number> {
  const cfg = getWooClientConfig(baseUrlOverride);
  if (cfg.baseProductId) return cfg.baseProductId;
  if (_cachedBaseProductId) return _cachedBaseProductId;

  const found = await wooRequest<Array<{ id: number; sku?: string }>>(
    `/wp-json/wc/v3/products?sku=${encodeURIComponent(DEFAULT_BASE_PRODUCT_SKU)}&per_page=1`,
    { baseUrlOverride }
  );

  if (Array.isArray(found) && found[0]?.id) {
    _cachedBaseProductId = Number(found[0].id);
    return _cachedBaseProductId;
  }

  const created = await wooRequest<{ id: number }>('/wp-json/wc/v3/products', {
    method: 'POST',
    baseUrlOverride,
    body: {
      name: 'Serviço Clínico Benavera',
      type: 'simple',
      sku: DEFAULT_BASE_PRODUCT_SKU,
      regular_price: '1.00',
      virtual: true,
      catalog_visibility: 'hidden',
      status: 'publish',
    },
  });

  if (!created?.id) {
    throw new WooCommerceApiError(
      'Não foi possível localizar ou inicializar o item virtual base no WooCommerce.',
      502,
      'WOO_BASE_PRODUCT_ERROR'
    );
  }

  _cachedBaseProductId = Number(created.id);
  return _cachedBaseProductId;
}

function splitName(fullName: string): { firstName: string; lastName: string } {
  const parts = String(fullName || 'Paciente').trim().split(/\s+/).filter(Boolean);
  return {
    firstName: (parts[0] || 'Paciente').slice(0, 60),
    lastName: (parts.slice(1).join(' ') || 'Benavera').slice(0, 60),
  };
}

/**
 * Cria um pedido dinâmico no WooCommerce com o valor exato informado pela clínica,
 * sem exigir conta de cliente (`customer_id: 0`) e sem enviar dados clínicos sensíveis.
 */
export async function createDynamicWooOrder(params: {
  operationCode: string;
  clinicId: string;
  patientId?: string | null;
  patientName: string;
  patientEmail?: string | null;
  patientPhone?: string | null;
  patientCpfDigits?: string | null;
  serviceLabel: string;
  amountBrl: number;
  paymentMethod?: string;
  environment: 'sandbox' | 'production';
  baseUrlOverride?: string | null;
}): Promise<{
  wooOrderId: number;
  wooOrderKey: string;
  wooOrderStatus: string;
  paymentUrl: string;
}> {
  const cfg = getWooClientConfig(params.baseUrlOverride);
  const amountFormatted = roundBrl(params.amountBrl).toFixed(2);
  const productId = await resolveDynamicBaseProductId(params.baseUrlOverride);
  const { firstName, lastName } = splitName(params.patientName);
  const phoneDigits = onlyDigits(params.patientPhone);
  const cpfDigits = onlyDigits(params.patientCpfDigits);
  const requested = String(params.paymentMethod || '').trim();
  const methodId = !requested || requested === 'pagaleve' ? 'pagaleve-pix' : requested;

  const metaData: Array<{ key: string; value: string }> = [
    { key: '_benavera_operation_code', value: params.operationCode },
    { key: '_benavera_clinic_id', value: params.clinicId },
    { key: '_benavera_environment', value: params.environment },
    { key: '_benavera_split_mode', value: 'NONE_PENDING_APPROVAL' },
  ];
  if (params.patientId) {
    metaData.push({ key: '_benavera_patient_id', value: params.patientId });
  }
  if (cpfDigits.length === 11) {
    metaData.push({ key: '_billing_cpf', value: cpfDigits });
    metaData.push({ key: 'billing_cpf', value: cpfDigits });
  }

  const payload = {
    status: 'pending',
    currency: 'BRL',
    customer_id: 0,
    set_paid: false,
    payment_method: methodId,
    payment_method_title: 'Pix Parcelado — Pagaleve',
    billing: {
      first_name: firstName,
      last_name: lastName,
      email: (params.patientEmail || '').trim().toLowerCase() || `pagamentos+${params.operationCode.toLowerCase()}@benavera.com.br`,
      phone: phoneDigits || '',
      country: 'BR',
    },
    line_items: [
      {
        product_id: productId,
        name: params.serviceLabel,
        quantity: 1,
        subtotal: amountFormatted,
        total: amountFormatted,
      },
    ],
    meta_data: metaData,
  };

  const order = await wooRequest<WooOrderResponse>('/wp-json/wc/v3/orders', {
    method: 'POST',
    body: payload,
    baseUrlOverride: params.baseUrlOverride,
  });

  if (!order?.id || !order?.order_key) {
    throw new WooCommerceApiError(
      'WooCommerce não retornou identificador ou chave do pedido.',
      502,
      'WOO_INVALID_ORDER_RESPONSE'
    );
  }

  const paymentUrl = buildWooGuestOrderPayUrl({
    baseUrl: cfg.baseUrl,
    wooOrderId: order.id,
    orderKey: order.order_key,
    operationCode: params.operationCode,
  });

  return {
    wooOrderId: Number(order.id),
    wooOrderKey: String(order.order_key),
    wooOrderStatus: String(order.status || 'pending'),
    paymentUrl,
  };
}

/**
 * Busca a situação autoritativa de um pedido diretamente no servidor WooCommerce.
 * Usado antes de marcar qualquer pagamento como aprovado (tanto no webhook quanto no sync manual).
 */
export async function getWooOrderById(
  wooOrderId: number,
  baseUrlOverride?: string | null
): Promise<WooOrderResponse> {
  const safeId = Math.floor(Number(wooOrderId));
  if (!Number.isFinite(safeId) || safeId <= 0) {
    throw new WooCommerceApiError('ID de pedido WooCommerce inválido.', 400, 'WOO_INVALID_ORDER_ID');
  }
  return wooRequest<WooOrderResponse>(`/wp-json/wc/v3/orders/${safeId}`, {
    method: 'GET',
    baseUrlOverride,
  });
}

export async function cancelWooOrder(
  wooOrderId: number,
  baseUrlOverride?: string | null
): Promise<WooOrderResponse> {
  const safeId = Math.floor(Number(wooOrderId));
  if (!Number.isFinite(safeId) || safeId <= 0) {
    throw new WooCommerceApiError('ID de pedido WooCommerce inválido.', 400, 'WOO_INVALID_ORDER_ID');
  }
  return wooRequest<WooOrderResponse>(`/wp-json/wc/v3/orders/${safeId}`, {
    method: 'PUT',
    body: { status: 'cancelled' },
    baseUrlOverride,
  });
}

/**
 * Extrai metadados relevantes do Pagaleve/Benavera gravados no pedido WooCommerce.
 */
export function extractWooOrderMeta(order: WooOrderResponse): {
  operationCode: string | null;
  clinicId: string | null;
  pagaleveCheckoutId: string | null;
  pagalevePaymentId: string | null;
  pagaleveState: string | null;
} {
  const entries = Array.isArray(order.meta_data) ? order.meta_data : [];
  const findVal = (keys: string[]): string | null => {
    for (const k of keys) {
      const hit = entries.find(m => String(m.key || '').toLowerCase() === k.toLowerCase());
      if (hit && hit.value !== null && hit.value !== undefined && String(hit.value).trim() !== '') {
        return String(hit.value).trim();
      }
    }
    return null;
  };

  return {
    operationCode: findVal(['_benavera_operation_code', 'benavera_operation_code']),
    clinicId: findVal(['_benavera_clinic_id', 'benavera_clinic_id']),
    pagaleveCheckoutId: findVal([
      '_pagaleve_checkout_id',
      'pagaleve_checkout_id',
      '_wc_pagaleve_checkout_id',
    ]),
    pagalevePaymentId: findVal([
      '_pagaleve_payment_id',
      'pagaleve_payment_id',
      '_wc_pagaleve_payment_id',
    ]) || (order.transaction_id ? String(order.transaction_id).trim() : null),
    pagaleveState: findVal(['_pagaleve_state', 'pagaleve_state', '_pagaleve_status']),
  };
}

/**
 * Valida a assinatura HMAC-SHA256 Base64 do WooCommerce (`X-WC-Webhook-Signature`) sobre o raw body.
 */
export function verifyWooWebhookSignature(
  rawBody: string | Buffer,
  signatureHeader: string | null | undefined,
  secretOverride?: string
): boolean {
  const secret = String(
    secretOverride !== undefined ? secretOverride : process.env.WOO_PAGALEVE_WEBHOOK_SECRET || ''
  ).trim();
  const signature = String(signatureHeader || '').trim();
  if (!secret || !signature) return false;

  const expectedB64 = createHmac('sha256', secret).update(rawBody).digest('base64');

  try {
    const providedBuf = Buffer.from(signature, 'base64');
    const expectedBuf = Buffer.from(expectedB64, 'base64');
    if (providedBuf.length === 0 || providedBuf.length !== expectedBuf.length) {
      return false;
    }
    return timingSafeEqual(providedBuf, expectedBuf);
  } catch {
    return false;
  }
}

/**
 * Detecta o ping inicial enviado pelo WooCommerce ao cadastrar/ativar um webhook (`webhook_id=N`).
 */
export function isWooWebhookPing(
  rawBody: string,
  topicHeader: string | null | undefined
): boolean {
  const topic = String(topicHeader || '').trim().toLowerCase();
  if (topic === 'ping') return true;
  const trimmed = rawBody.trim();
  return /^webhook_id=\d+$/i.test(trimmed);
}

/**
 * Testa conectividade completa com o serviço auxiliar WordPress + WooCommerce + plugin Pagaleve.
 */
export async function testWooPagaleveConnection(
  baseUrlOverride?: string | null
): Promise<WooHealthStatusDTO> {
  const cfg = getWooClientConfig(baseUrlOverride);
  const checkedAt = new Date().toISOString();

  if (!isValidWooBaseUrl(cfg.baseUrl)) {
    return {
      reachable: false,
      apiAuthenticated: false,
      wordpressVersion: null,
      woocommerceActive: false,
      woocommerceVersion: null,
      pagalevePluginActive: false,
      pagalevePluginVersion: null,
      pagaleveGateways: [],
      guestCheckoutEnabled: null,
      environment: null,
      checkedAt,
      error: 'URL do WordPress/WooCommerce inválida ou sem HTTPS.',
    };
  }

  let healthJson: any = null;
  let reachable = false;
  let healthErr: string | null = null;

  try {
    const res = await fetch(`${cfg.baseUrl}/wp-json/benavera-pagamentos/v1/health`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(Math.min(cfg.timeoutMs, 8000)),
      cache: 'no-store',
    });
    if (res.ok) {
      reachable = true;
      healthJson = await res.json().catch(() => null);
    } else {
      healthErr = `Endpoint de saúde respondeu HTTP ${res.status}.`;
    }
  } catch (err: any) {
    healthErr =
      err?.name === 'TimeoutError'
        ? 'Tempo limite excedido ao conectar em ' + cfg.baseUrl
        : 'Não foi possível alcançar o servidor WordPress em ' + cfg.baseUrl;
  }

  let apiAuthenticated = false;
  let pagaleveGateways: Array<{ id: string; enabled: boolean; title: string }> =
    Array.isArray(healthJson?.pagaleveGateways) ? healthJson.pagaleveGateways : [];
  let apiErr: string | null = null;

  if (cfg.consumerKey && cfg.consumerSecret) {
    try {
      const gateways = await wooRequest<Array<{ id: string; enabled: boolean; title: string }>>(
        '/wp-json/wc/v3/payment_gateways',
        { baseUrlOverride: cfg.baseUrl }
      );
      reachable = true;
      apiAuthenticated = true;
      if (Array.isArray(gateways)) {
        const pg = gateways
          .filter(g => String(g.id || '').toLowerCase().includes('pagaleve'))
          .map(g => ({
            id: String(g.id),
            enabled: Boolean(g.enabled),
            title: String(g.title || g.id),
          }));
        if (pg.length > 0) pagaleveGateways = pg;
      }
    } catch (err: any) {
      apiErr = err instanceof WooCommerceApiError ? err.message : 'Falha na autenticação REST do WooCommerce.';
    }
  } else {
    apiErr = 'Chaves REST do WooCommerce ainda não configuradas no ambiente.';
  }

  return {
    reachable,
    apiAuthenticated,
    wordpressVersion: healthJson?.wordpress ? String(healthJson.wordpress) : null,
    woocommerceActive: Boolean(healthJson?.woocommerceActive || apiAuthenticated),
    woocommerceVersion: healthJson?.woocommerce ? String(healthJson.woocommerce) : null,
    pagalevePluginActive: Boolean(healthJson?.pagaleveActive || pagaleveGateways.length > 0),
    pagalevePluginVersion: healthJson?.pagaleveVersion ? String(healthJson.pagaleveVersion) : null,
    pagaleveGateways,
    guestCheckoutEnabled:
      typeof healthJson?.guestCheckout === 'boolean' ? healthJson.guestCheckout : null,
    environment: healthJson?.environment ? String(healthJson.environment) : null,
    checkedAt,
    error: apiErr || healthErr,
  };
}
