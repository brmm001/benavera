// src/lib/pix-parcelado/types.ts
// Tipos puros e helpers client-safe para o módulo Pix Parcelado (white-label na Benavera).

export type PixParceladoStatus =
  | 'PENDING'
  | 'AUTHORIZED'
  | 'PAID'
  | 'CANCELLED'
  | 'DECLINED'
  | 'REFUNDED'
  | 'EXPIRED';

export type PixParceladoEnvironment = 'sandbox' | 'production';

export type PixParceladoIntegrationMode = 'direct_api' | 'woocommerce';

export type SplitAuthorizationStatus =
  | 'PENDING_PAGALEVE_APPROVAL'
  | 'HOMOLOGATING'
  | 'AUTHORIZED'
  | 'SUSPENDED';

export interface PixParceladoSettingsDTO {
  enabled_global: boolean;
  integration_mode: PixParceladoIntegrationMode;
  environment: PixParceladoEnvironment;
  allow_real_transactions: boolean;
  woo_base_url: string;
  default_payment_method: string;
  min_amount: number;
  max_amount: number;
  max_installments: number;
  marketplace_split_enabled: boolean;
  marketplace_provider_id: string | null;
  default_benavera_fee_percent: number;
  split_authorization_status: SplitAuthorizationStatus;
  split_authorized_at: string | null;
  split_authorization_reference: string | null;
  updated_at?: string | null;
}

export interface PixParceladoOrderDTO {
  id: string;
  operation_code: string;
  clinic_id: string;
  clinic_nome?: string | null;
  patient_id: string | null;
  patient_name: string;
  patient_cpf_masked: string | null;
  patient_email: string | null;
  patient_phone: string | null;
  service_label: string;
  internal_reference: string | null;
  amount: number;
  currency: string;
  installments_plan: number;
  integration_mode: PixParceladoIntegrationMode;
  environment: PixParceladoEnvironment;
  woo_order_id: number | null;
  woo_order_status: string | null;
  pagaleve_checkout_id: string | null;
  pagaleve_payment_id: string | null;
  /** Link white-label no domínio Benavera compartilhado com o paciente */
  public_url: string;
  /** URL interna do checkout de pagamento */
  payment_url: string | null;
  whatsapp_url?: string | null;
  status: PixParceladoStatus;
  verified_on_server: boolean;
  verified_at: string | null;
  checkout_expires_at: string | null;
  paid_at: string | null;
  cancelled_at: string | null;
  refunded_at: string | null;
  refund_id: string | null;
  split_mode: string;
  created_at: string;
  updated_at: string;
}

export interface WooHealthStatusDTO {
  reachable: boolean;
  apiAuthenticated: boolean;
  wordpressVersion: string | null;
  woocommerceActive: boolean;
  woocommerceVersion: string | null;
  pagalevePluginActive: boolean;
  pagalevePluginVersion: string | null;
  pagaleveGateways: Array<{ id: string; enabled: boolean; title: string }>;
  guestCheckoutEnabled: boolean | null;
  environment: string | null;
  checkedAt: string;
  error?: string | null;
}

export const PIX_PARCELADO_STATUS_META: Record<
  PixParceladoStatus,
  { label: string; color: string; bg: string; border: string }
> = {
  PENDING: {
    label: 'Aguardando pagamento',
    color: '#b45309',
    bg: '#fffbeb',
    border: '#fcd34d',
  },
  AUTHORIZED: {
    label: 'Autorizado (1ª parcela)',
    color: '#1d4ed8',
    bg: '#eff6ff',
    border: '#bfdbfe',
  },
  PAID: {
    label: 'Confirmado / Pago',
    color: '#047857',
    bg: '#ecfdf5',
    border: '#a7f3d0',
  },
  CANCELLED: {
    label: 'Cancelado',
    color: '#475569',
    bg: '#f1f5f9',
    border: '#cbd5e1',
  },
  DECLINED: {
    label: 'Recusado / Falhou',
    color: '#b91c1c',
    bg: '#fef2f2',
    border: '#fecaca',
  },
  REFUNDED: {
    label: 'Reembolsado',
    color: '#7c2d12',
    bg: '#ffedd5',
    border: '#fdba74',
  },
  EXPIRED: {
    label: 'Expirado',
    color: '#64748b',
    bg: '#f8fafc',
    border: '#e2e8f0',
  },
};

export function roundBrl(value: number): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function toCents(amountBrl: number): number {
  if (!Number.isFinite(amountBrl) || amountBrl < 0) return 0;
  return Math.round((amountBrl + Number.EPSILON) * 100);
}

export function onlyDigits(raw: unknown): string {
  return String(raw ?? '').replace(/\D/g, '');
}

export function isValidCpfDigits(raw: unknown): boolean {
  const digits = onlyDigits(raw);
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
  let check1 = (sum * 10) % 11;
  if (check1 === 10) check1 = 0;
  if (check1 !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
  let check2 = (sum * 10) % 11;
  if (check2 === 10) check2 = 0;
  return check2 === Number(digits[10]);
}

export interface PixParceladoBillingAddress {
  zipCode: string;
  street?: string;
  number?: string;
  neighborhood?: string;
  city?: string;
  state?: string;
}

/**
 * Mascara CPF para exibição/auditoria em conformidade com a LGPD (ex.: "***.456.789-**").
 * Nunca grava CPF em texto claro em logs.
 */
export function maskCpfForStorage(rawCpf: string | null | undefined): string | null {
  const d = onlyDigits(rawCpf);
  if (d.length !== 11) return null;
  return `***.${d.slice(3, 6)}.${d.slice(6, 9)}-**`;
}

/**
 * Valida código público de operação de Pix Parcelado (ex.: PIXPG-A1B2C3D4E5).
 */
export function isValidPixParceladoCode(code: string): boolean {
  return /^PIXPG-[A-F0-9]{8,20}$/i.test(String(code || '').trim());
}

/**
 * Gera um rótulo comercial estritamente NÃO-CLÍNICO para enviar à API de pagamento.
 * Em conformidade com a LGPD (Art. 11 — dados sensíveis de saúde), diagnósticos,
 * procedimentos médicos/odontológicos detalhados ou prontuários NUNCA são enviados.
 */
export function buildSanitizedExternalServiceLabel(operationCode: string): string {
  const safeCode = String(operationCode || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 32);
  return safeCode
    ? `Serviço Clínico Benavera (${safeCode})`
    : 'Serviço Clínico Benavera';
}

/**
 * URL pública white-label no domínio oficial da Benavera enviada ao paciente.
 */
export function buildPixParceladoPublicPayUrl(
  operationCode: string,
  siteBaseUrl = 'https://www.benavera.com.br'
): string {
  const base = String(siteBaseUrl || 'https://www.benavera.com.br')
    .trim()
    .replace(/\/+$/, '');
  return `${base}/pagar-pix/${encodeURIComponent(String(operationCode || '').trim())}`;
}

/**
 * URL de retorno após conclusão ou cancelamento no fluxo de Pix Parcelado.
 */
export function buildPixParceladoReturnUrl(
  operationCode: string,
  outcome: 'approved' | 'cancelled',
  siteBaseUrl = 'https://www.benavera.com.br'
): string {
  const base = String(siteBaseUrl || 'https://www.benavera.com.br')
    .trim()
    .replace(/\/+$/, '');
  return `${base}/pagar-pix/${encodeURIComponent(String(operationCode || '').trim())}?outcome=${outcome}`;
}

/**
 * Mapeia o status oficial de um pedido WooCommerce (modo legado) para o status normalizado.
 */
export function mapWooOrderStatusToPixParcelado(
  wooStatus: string | null | undefined,
  pagaleveState?: string | null
): PixParceladoStatus {
  const pg = String(pagaleveState || '').trim().toUpperCase();
  if (pg === 'EXPIRED') return 'EXPIRED';
  if (pg === 'CANCELED' || pg === 'CANCELLED') return 'CANCELLED';

  const s = String(wooStatus || '').trim().toLowerCase().replace(/^wc-/, '');
  switch (s) {
    case 'completed':
    case 'processing':
      return 'PAID';
    case 'refunded':
      return 'REFUNDED';
    case 'cancelled':
      return 'CANCELLED';
    case 'failed':
      return 'DECLINED';
    case 'on-hold':
      return pg === 'AUTHORIZED' ? 'AUTHORIZED' : 'PENDING';
    case 'pending':
    case 'checkout-draft':
    default:
      return pg === 'AUTHORIZED' ? 'AUTHORIZED' : 'PENDING';
  }
}

/**
 * Monta a URL direta do checkout convidado WooCommerce (`order-pay`) quando o modo auxiliar estiver ativo.
 */
export function buildWooGuestOrderPayUrl(params: {
  baseUrl: string;
  wooOrderId: number | string;
  orderKey: string;
  operationCode?: string;
}): string {
  const base = String(params.baseUrl || 'https://pagamentos.benavera.com.br')
    .trim()
    .replace(/\/+$/, '');
  const id = encodeURIComponent(String(params.wooOrderId));
  const key = encodeURIComponent(String(params.orderKey));
  const opSuffix = params.operationCode
    ? `&bv_op=${encodeURIComponent(String(params.operationCode))}`
    : '';
  return `${base}/checkout/order-pay/${id}/?pay_for_order=true&key=${key}${opSuffix}`;
}

/**
 * Calcula prévia das 4 parcelas quinzenais sem juros (25% no ato + 15, 30 e 45 dias).
 */
export function calculateBiweeklyInstallmentsPreview(
  amountBrl: number,
  installments = 4
): Array<{ numero: number; dias: number; valor: number; rotulo: string }> {
  const safeTotal = roundBrl(amountBrl);
  const count = Math.max(1, Math.min(4, Math.round(installments)));
  if (safeTotal <= 0) return [];

  const totalCents = toCents(safeTotal);
  const baseCents = Math.floor(totalCents / count);
  let remainder = totalCents - baseCents * count;

  const schedule: Array<{ numero: number; dias: number; valor: number; rotulo: string }> = [];
  for (let i = 1; i <= count; i++) {
    const extra = remainder > 0 ? 1 : 0;
    if (remainder > 0) remainder -= 1;
    const cents = baseCents + extra;
    const dias = (i - 1) * 15;
    schedule.push({
      numero: i,
      dias,
      valor: Number((cents / 100).toFixed(2)),
      rotulo: dias === 0 ? 'Hoje (entrada via Pix)' : `Em ${dias} dias`,
    });
  }
  return schedule;
}

/**
 * Monta link de envio via WhatsApp (100% white-label Benavera — sem citar provedor nem dados clínicos).
 */
export function buildPixParceladoWhatsAppUrl(params: {
  phone?: string | null;
  patientName?: string | null;
  clinicName?: string | null;
  amount: number;
  installments?: number;
  paymentUrl: string;
  isSandbox?: boolean;
}): string {
  const firstName = String(params.patientName || '').trim().split(/\s+/)[0] || '';
  const fmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    roundBrl(params.amount)
  );
  const parcelas = Math.max(1, Math.min(4, Math.round(params.installments || 4)));
  const preview = calculateBiweeklyInstallmentsPreview(params.amount, parcelas);
  const parcelaFmt = preview[0]
    ? new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(preview[0].valor)
    : fmt;

  const greeting = firstName ? `Olá, ${firstName}!` : 'Olá!';
  const clinicPart = params.clinicName ? ` da *${params.clinicName}*` : '';
  const sandboxNotice = params.isSandbox ? '\n_[AMBIENTE DE TESTES]_' : '';

  const text =
    `${greeting} Segue o link seguro${clinicPart} para pagamento via *Pix Parcelado* no valor de *${fmt}* (em até *${parcelas}x de ${parcelaFmt}* quinzenais via Pix, sem precisar de cartão de crédito):${sandboxNotice}\n\n${params.paymentUrl}`;

  const digits = onlyDigits(params.phone);
  const target =
    digits.length >= 10 ? (digits.startsWith('55') ? digits : `55${digits}`) : '';

  return target
    ? `https://wa.me/${target}?text=${encodeURIComponent(text)}`
    : `https://wa.me/?text=${encodeURIComponent(text)}`;
}

/**
 * Valida chave de idempotência recebida do cliente (8–120 chars seguros).
 */
export function normalizeIdempotencyKey(raw: unknown): string | null {
  const trimmed = String(raw ?? '').trim();
  if (trimmed.length < 8 || trimmed.length > 120) return null;
  if (!/^[A-Za-z0-9_.:-]+$/.test(trimmed)) return null;
  return trimmed;
}
