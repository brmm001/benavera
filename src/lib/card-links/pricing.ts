// src/lib/card-links/pricing.ts
// Lógica pura (cliente + servidor) para Cartão Parcelado via Link com recebimento líquido sem descontos

export type CardLinkProvider = 'infinitepay' | 'mercadopago' | 'asaas';

export type CardLinkPaymentMode = 'STANDARD' | 'SMART_INSTALLMENT';

export type CardLinkStatus =
  | 'PENDING'
  | 'ACTIVE_RECURRING'
  | 'OVERDUE_RECURRING'
  | 'PAID'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'REFUNDED'
  | 'CHARGEBACK';

export type CardLinkPayoutStatus = 'NOT_READY' | 'PENDING_PAYOUT' | 'PAID_OUT';

export interface CardLinkProviderMeta {
  id: CardLinkProvider;
  label: string;
  shortLabel: string;
  maxInstallments: number;
  nativeFeePassThrough: boolean;
  settlementLabel: string;
  defaultMdrPercent: number;
  defaultFixedFeeBrl: number;
  description: string;
  envHint: string;
}

export const CARD_LINK_PROVIDERS: readonly CardLinkProviderMeta[] = [
  {
    id: 'infinitepay',
    label: 'InfinitePay (Checkout Integrado)',
    shortLabel: 'InfinitePay',
    maxInstallments: 12,
    nativeFeePassThrough: true,
    settlementLabel: 'Na hora ou D+1',
    defaultMdrPercent: 0,
    defaultFixedFeeBrl: 0,
    description:
      'Repasse 100% nativo das taxas ao pagador (configure "Repassar taxas" no app InfinitePay), menor taxa do mercado e recebimento em D+1 ou na hora.',
    envHint: 'INFINITEPAY_HANDLE (ou configure sua InfiniteTag abaixo)',
  },
  {
    id: 'mercadopago',
    label: 'Mercado Pago (Checkout Transparente — até 18x)',
    shortLabel: 'Mercado Pago',
    maxInstallments: 18,
    nativeFeePassThrough: false,
    settlementLabel: 'Na hora (D0) / D+14 / D+30',
    defaultMdrPercent: 4.98,
    defaultFixedFeeBrl: 0,
    description:
      'Já conectado na Benavera com Checkout Transparente (Cartão até 18x + PIX). Comprador paga os juros do parcelamento e o gross-up automático absorve a taxa base (MDR) para cair 100% líquido.',
    envHint: 'MERCADOPAGO_ACCESS_TOKEN (já configurado)',
  },
  {
    id: 'asaas',
    label: 'Asaas (Links de Pagamento v3 — até 21x)',
    shortLabel: 'Asaas',
    maxInstallments: 21,
    nativeFeePassThrough: false,
    settlementLabel: 'D+2 com antecipação / D+30',
    defaultMdrPercent: 3.49,
    defaultFixedFeeBrl: 0.49,
    description:
      'Parcelamento estendido em até 21x (Visa/Mastercard) com gross-up automático da taxa base para recebimento líquido integral.',
    envHint: 'ASAAS_API_KEY + ASAAS_WEBHOOK_TOKEN',
  },
] as const;

export interface CardLinkSettingsDTO {
  active_provider: CardLinkProvider;
  default_max_installments: number;
  fee_pass_through: boolean;
  mdr_percent: number;
  fixed_fee_brl: number;
  benavera_take_rate_percent: number;
  monthly_interest_estimate_percent: number;
  infinitepay_handle: string | null;
  mercadopago_public_key?: string | null;
  allow_free_plan: boolean;
  smart_installment_enabled?: boolean;
  smart_installment_max_cycles?: number;
  smart_installment_monthly_fee_percent?: number;
  smart_installment_fine_percent?: number;
  smart_installment_interest_monthly_percent?: number;
  smart_installment_auto_anticipate_cycle?: boolean;
  smart_installment_dunning_enabled?: boolean;
  updated_at?: string | null;
}

export interface CardInstallmentPreview {
  parcelas: number;
  valorParcelaEstimado: number;
  valorTotalEstimado: number;
}

export interface CardLinkPricingResult {
  netAmount: number;
  grossAmount: number;
  gatewayFeeEstimated: number;
  benaveraFeeAmount: number;
  feePassThrough: boolean;
  nativePassThrough: boolean;
  maxInstallments: number;
  installmentPreview: CardInstallmentPreview[];
}

export function normalizeCardLinkProvider(raw: unknown): CardLinkProvider {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'infinitepay' || v === 'mercadopago' || v === 'asaas') return v;
  return 'mercadopago';
}

export function getCardLinkProviderMeta(provider: CardLinkProvider): CardLinkProviderMeta {
  return CARD_LINK_PROVIDERS.find(p => p.id === provider) || CARD_LINK_PROVIDERS[1];
}

export function isValidCardLinkCode(code: string): boolean {
  return /^[a-z0-9]{10,32}$/i.test(String(code || '').trim());
}

export function roundUpCents(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(Math.round(value * 10000) / 100) / 100;
}

export function roundCents(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Calcula o valor bruto a enviar à intermediadora para garantir que o valor líquido
 * recebido pela clínica/Benavera seja >= `netAmount` (zero descontos sobre o valor combinado).
 *
 * - InfinitePay com repasse nativo: o próprio checkout da InfinitePay aplica 100% da taxa do cartão
 *   sobre o pagador. Só aplicamos gross-up se houver `benaveraTakeRatePercent > 0`.
 * - Mercado Pago / Asaas com repasse ligado: aplicamos gross-up da taxa base (MDR + fixa + take rate),
 *   enquanto os juros do parcelamento ficam por conta do comprador no checkout da intermediadora.
 */
export function calculateCardLinkPricing(params: {
  netAmount: number;
  provider: CardLinkProvider;
  feePassThrough: boolean;
  mdrPercent: number;
  fixedFeeBrl: number;
  benaveraTakeRatePercent: number;
  maxInstallments: number;
  monthlyInterestEstimatePercent?: number;
}): CardLinkPricingResult {
  const meta = getCardLinkProviderMeta(params.provider);
  const netAmount = roundCents(params.netAmount);
  const maxInstallments = Math.max(
    1,
    Math.min(meta.maxInstallments, Math.round(params.maxInstallments || meta.maxInstallments))
  );

  const takeRate = Math.max(0, Math.min(25, Number(params.benaveraTakeRatePercent || 0))) / 100;
  const mdrRate = meta.nativeFeePassThrough
    ? 0
    : Math.max(0, Math.min(25, Number(params.mdrPercent || 0))) / 100;
  const fixedFee = meta.nativeFeePassThrough
    ? 0
    : Math.max(0, Number(params.fixedFeeBrl || 0));

  let grossAmount = netAmount;
  let gatewayFeeEstimated = 0;
  let benaveraFeeAmount = 0;

  if (netAmount > 0) {
    if (params.feePassThrough) {
      const denom = 1 - mdrRate - takeRate;
      const safeDenom = denom > 0.2 ? denom : 0.2;
      grossAmount = roundUpCents((netAmount + fixedFee) / safeDenom);
      gatewayFeeEstimated = meta.nativeFeePassThrough
        ? 0
        : roundCents(grossAmount * mdrRate + fixedFee);
      benaveraFeeAmount = roundCents(grossAmount * takeRate);
    } else {
      grossAmount = netAmount;
      gatewayFeeEstimated = meta.nativeFeePassThrough
        ? 0
        : roundCents(grossAmount * mdrRate + fixedFee);
      benaveraFeeAmount = roundCents(grossAmount * takeRate);
    }
  }

  // Simulação transparente de parcelas estimadas (Tabela Price sobre grossAmount)
  const monthlyRatePct = Math.max(0, Number(params.monthlyInterestEstimatePercent ?? 2.49));
  const monthlyRate = monthlyRatePct / 100;
  const candidateTerms = [1, 2, 3, 6, 10, 12, 15, 18, 21].filter(t => t <= maxInstallments);
  if (!candidateTerms.includes(maxInstallments)) {
    candidateTerms.push(maxInstallments);
  }
  candidateTerms.sort((a, b) => a - b);

  const installmentPreview: CardInstallmentPreview[] =
    grossAmount > 0
      ? candidateTerms.map(parcelas => {
          if (parcelas === 1 || !params.feePassThrough || monthlyRate <= 0) {
            const vp = roundCents(grossAmount / parcelas);
            return {
              parcelas,
              valorParcelaEstimado: vp,
              valorTotalEstimado: roundCents(vp * parcelas),
            };
          }
          const factor = Math.pow(1 + monthlyRate, parcelas);
          const vp = roundCents((grossAmount * monthlyRate * factor) / (factor - 1));
          return {
            parcelas,
            valorParcelaEstimado: vp,
            valorTotalEstimado: roundCents(vp * parcelas),
          };
        })
      : [];

  return {
    netAmount,
    grossAmount,
    gatewayFeeEstimated,
    benaveraFeeAmount,
    feePassThrough: params.feePassThrough,
    nativePassThrough: meta.nativeFeePassThrough && params.feePassThrough,
    maxInstallments,
    installmentPreview,
  };
}

export function calculatePixTransparentAmount(params: {
  netAmount: number;
  feePassThrough: boolean;
  benaveraTakeRatePercent?: number;
  pixMdrPercent?: number;
}): { pixAmount: number; pixFeeEstimated: number } {
  const net = roundCents(params.netAmount);
  if (net <= 0) return { pixAmount: 0, pixFeeEstimated: 0 };
  const pixMdr = Math.max(0, Math.min(10, Number(params.pixMdrPercent ?? 0.99))) / 100;
  const takeRate = Math.max(0, Math.min(25, Number(params.benaveraTakeRatePercent ?? 0))) / 100;
  if (!params.feePassThrough) {
    return { pixAmount: net, pixFeeEstimated: roundCents(net * pixMdr) };
  }
  const denom = Math.max(0.5, 1 - pixMdr - takeRate);
  const pixAmount = roundUpCents(net / denom);
  return {
    pixAmount,
    pixFeeEstimated: roundCents(pixAmount * pixMdr),
  };
}

export function buildCardLinkPublicUrl(code: string, baseUrl: string): string {
  const cleanBase = String(baseUrl || 'https://www.benavera.com.br').replace(/\/$/, '');
  return `${cleanBase}/pagar/${encodeURIComponent(code)}`;
}

export function buildCardLinkWhatsAppUrl(params: {
  phone?: string | null;
  patientName?: string | null;
  clinicName?: string | null;
  descricao: string;
  netAmount: number;
  maxInstallments: number;
  payUrl: string;
}): string {
  const digits = String(params.phone || '').replace(/\D/g, '');
  const phone = digits ? (digits.startsWith('55') ? digits : `55${digits}`) : '';
  const firstName = String(params.patientName || '').trim().split(/\s+/)[0] || '';
  const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    Number(params.netAmount || 0)
  );
  const msg = [
    `Olá${firstName ? `, ${firstName}` : ''}!`,
    `Segue o link seguro da ${params.clinicName || 'clínica'} (via Benavera) para pagamento no cartão de crédito em até ${params.maxInstallments}x referente a: ${params.descricao} (${brl}).`,
    `Acesse para escolher as parcelas e concluir: ${params.payUrl}`,
  ].join('\n\n');
  const encoded = encodeURIComponent(msg);
  return phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
