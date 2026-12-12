// src/lib/boletos/pricing.ts
// Lógica pura (cliente + servidor) para Boleto Parcelado sem Garantia + Venda / Antecipação de Boletos

export type BoletoProvider = 'mercadopago' | 'asaas' | 'manual';

export type BoletoPlanStatus = 'ACTIVE' | 'PAID_OFF' | 'CANCELLED' | 'ANTICIPATED';

export type BoletoInstallmentStatus = 'PENDING' | 'PAID' | 'OVERDUE' | 'CANCELLED';

export type BoletoInstallmentAnticipationStatus =
  | 'NONE'
  | 'REQUESTED'
  | 'APPROVED'
  | 'ANTICIPATED';

export type BoletoAnticipationStatus =
  | 'REQUESTED'
  | 'COUNTER_OFFER'
  | 'APPROVED'
  | 'PAID_OUT'
  | 'REJECTED'
  | 'CANCELLED';

export type RecourseMode = 'WITH_RECOURSE' | 'WITHOUT_RECOURSE';

export interface BoletoProviderMeta {
  id: BoletoProvider;
  label: string;
  shortLabel: string;
  description: string;
  supportsFullCarneAtOnce: boolean;
  envHint: string;
}

export const BOLETO_PROVIDERS: readonly BoletoProviderMeta[] = [
  {
    id: 'mercadopago',
    label: 'Mercado Pago (Boleto Bradesco registrado)',
    shortLabel: 'Mercado Pago',
    description:
      'Já conectado na Benavera. Emite boleto bancário registrado (linha digitável + PDF) para a 1ª parcela na criação e permite emitir as parcelas seguintes com 1 clique.',
    supportsFullCarneAtOnce: false,
    envHint: 'MERCADOPAGO_ACCESS_TOKEN (já configurado)',
  },
  {
    id: 'asaas',
    label: 'Asaas (Carnê completo de boletos v3)',
    shortLabel: 'Asaas',
    description:
      'Emite todas as parcelas do carnê de boletos bancários de uma só vez com linha digitável, PDF e compensação automática via webhook.',
    supportsFullCarneAtOnce: true,
    envHint: 'ASAAS_API_KEY + ASAAS_WEBHOOK_TOKEN',
  },
  {
    id: 'manual',
    label: 'Carnê Interno Benavera (controle próprio)',
    shortLabel: 'Carnê Interno',
    description:
      'Gera todas as parcelas organizadas na plataforma com link do paciente, controle de baixas e elegibilidade imediata para venda/antecipação.',
    supportsFullCarneAtOnce: true,
    envHint: 'Sem credenciais externas (sempre disponível)',
  },
] as const;

export interface BoletoSettingsDTO {
  active_provider: BoletoProvider;
  max_installments: number;
  default_monthly_interest_percent: number;
  anticipation_enabled: boolean;
  anticipation_monthly_rate_percent: number;
  anticipation_min_discount_percent: number;
  anticipation_fixed_fee_brl: number;
  anticipation_recourse_mode: RecourseMode;
  anticipation_min_days_to_due: number;
  anticipation_allow_overdue: boolean;
  anticipation_sla_label: string;
  updated_at?: string | null;
}

export interface ScheduledInstallment {
  installmentNumber: number;
  dueDate: string; // YYYY-MM-DD
  amount: number;
}

export interface InstallmentScheduleResult {
  valorTratamento: number;
  valorEntrada: number;
  valorFinanciado: number;
  valorTotalParcelas: number;
  installmentsCount: number;
  monthlyInterestPercent: number;
  installmentAmount: number;
  installments: ScheduledInstallment[];
}

export interface AnticipationCandidateInstallment {
  id: string;
  installmentNumber: number;
  dueDate: string; // YYYY-MM-DD
  amount: number;
  status: string;
  anticipationStatus: string;
}

export interface AnticipationLineBreakdown {
  id: string;
  installmentNumber: number;
  dueDate: string;
  daysToDue: number;
  faceValue: number;
  presentValue: number;
  discountAmount: number;
}

export interface AnticipationQuoteResult {
  eligible: boolean;
  reason?: string;
  installmentsCount: number;
  faceValue: number;
  monthlyRatePercent: number;
  discountAmount: number;
  fixedFeeAmount: number;
  netAdvanceAmount: number;
  effectiveDiscountPercent: number;
  averageDaysToDue: number;
  recourseMode: RecourseMode;
  eligibleIds: string[];
  ineligibleItems: Array<{ id: string; installmentNumber: number; reason: string }>;
  breakdown: AnticipationLineBreakdown[];
}

export function normalizeBoletoProvider(raw: unknown): BoletoProvider {
  const v = String(raw ?? '').trim().toLowerCase();
  if (v === 'asaas' || v === 'mercadopago' || v === 'manual') return v;
  return 'mercadopago';
}

export function normalizeRecourseMode(raw: unknown): RecourseMode {
  const v = String(raw ?? '').trim().toUpperCase();
  if (v === 'WITHOUT_RECOURSE') return 'WITHOUT_RECOURSE';
  return 'WITH_RECOURSE';
}

export function getRecourseModeLabel(mode: RecourseMode): string {
  return mode === 'WITHOUT_RECOURSE'
    ? 'Cessão definitiva (sem coobrigação da clínica)'
    : 'Antecipação com coobrigação (recompra em caso de inadimplência)';
}

export function getBoletoProviderMeta(provider: BoletoProvider): BoletoProviderMeta {
  return BOLETO_PROVIDERS.find(p => p.id === provider) || BOLETO_PROVIDERS[0];
}

export function isValidBoletoCode(code: string): boolean {
  return /^[a-z0-9]{10,32}$/i.test(String(code || '').trim());
}

export function roundCents(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Normaliza entrada de data para YYYY-MM-DD (UTC seguro, sem shift de fuso horário).
 */
export function parseIsoDateOnly(raw: string | Date): { year: number; month: number; day: number } | null {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    return {
      year: raw.getUTCFullYear(),
      month: raw.getUTCMonth() + 1,
      day: raw.getUTCDate(),
    };
  }
  const s = String(raw || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function formatIsoDateOnly(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function todayIsoDateOnly(): string {
  const now = new Date();
  // Usa fuso de Brasília (-03:00) para evitar virar o dia cedo demais no servidor UTC
  const brt = new Date(now.getTime() - 3 * 60 * 60 * 1000);
  return formatIsoDateOnly(brt.getUTCFullYear(), brt.getUTCMonth() + 1, brt.getUTCDate());
}

export function addDaysIso(isoDate: string, days: number): string {
  const parsed = parseIsoDateOnly(isoDate);
  if (!parsed) return todayIsoDateOnly();
  const utc = Date.UTC(parsed.year, parsed.month - 1, parsed.day + days);
  const dt = new Date(utc);
  return formatIsoDateOnly(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Soma meses mantendo o dia-alvo e ajustando ao último dia do mês quando necessário
 * (ex: 31/01 + 1 mês = 28/02; + 2 meses = 31/03).
 */
export function addMonthsIso(isoDate: string, monthsToAdd: number): string {
  const parsed = parseIsoDateOnly(isoDate);
  if (!parsed) return todayIsoDateOnly();
  const totalMonths = (parsed.month - 1) + monthsToAdd;
  const targetYear = parsed.year + Math.floor(totalMonths / 12);
  const targetMonthZeroBased = ((totalMonths % 12) + 12) % 12;
  const lastDayOfTargetMonth = new Date(Date.UTC(targetYear, targetMonthZeroBased + 1, 0)).getUTCDate();
  const clampedDay = Math.min(parsed.day, lastDayOfTargetMonth);
  return formatIsoDateOnly(targetYear, targetMonthZeroBased + 1, clampedDay);
}

/**
 * Diferença em dias corridos entre `fromIso` e `toIso` (positivo se `toIso` está no futuro).
 */
export function diffCalendarDays(fromIso: string, toIso: string): number {
  const a = parseIsoDateOnly(fromIso);
  const b = parseIsoDateOnly(toIso);
  if (!a || !b) return 0;
  const msA = Date.UTC(a.year, a.month - 1, a.day);
  const msB = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((msB - msA) / 86_400_000);
}

/**
 * Gera o cronograma de parcelas do carnê de Boleto Parcelado sem Garantia.
 * - Sem juros (`monthlyInterestPercent === 0`): soma exata das parcelas = valorFinanciado (centavos residuais na última parcela).
 * - Com juros (`monthlyInterestPercent > 0`): Tabela Price padrão.
 */
export function generateInstallmentSchedule(params: {
  valorTratamento: number;
  valorEntrada?: number;
  installmentsCount: number;
  monthlyInterestPercent?: number;
  firstDueDate: string;
}): InstallmentScheduleResult {
  const valorTratamento = Math.max(0, roundCents(Number(params.valorTratamento || 0)));
  const valorEntrada = Math.max(0, Math.min(valorTratamento, roundCents(Number(params.valorEntrada || 0))));
  const valorFinanciado = Math.max(0, roundCents(valorTratamento - valorEntrada));
  const installmentsCount = Math.max(1, Math.min(24, Math.round(Number(params.installmentsCount || 1))));
  const monthlyInterestPercent = Math.max(0, Math.min(15, Number(params.monthlyInterestPercent || 0)));
  const firstDue = parseIsoDateOnly(params.firstDueDate)
    ? formatIsoDateOnly(
        parseIsoDateOnly(params.firstDueDate)!.year,
        parseIsoDateOnly(params.firstDueDate)!.month,
        parseIsoDateOnly(params.firstDueDate)!.day
      )
    : addDaysIso(todayIsoDateOnly(), 30);

  if (valorFinanciado <= 0) {
    return {
      valorTratamento,
      valorEntrada,
      valorFinanciado: 0,
      valorTotalParcelas: 0,
      installmentsCount,
      monthlyInterestPercent,
      installmentAmount: 0,
      installments: [],
    };
  }

  const installments: ScheduledInstallment[] = [];
  let installmentAmount = 0;

  if (monthlyInterestPercent <= 0 || installmentsCount === 1) {
    const baseCents = Math.floor((Math.round(valorFinanciado * 100)) / installmentsCount);
    const totalCents = Math.round(valorFinanciado * 100);
    const remainderCents = totalCents - baseCents * installmentsCount;
    installmentAmount = baseCents / 100;

    for (let i = 0; i < installmentsCount; i++) {
      const cents = i === installmentsCount - 1 ? baseCents + remainderCents : baseCents;
      installments.push({
        installmentNumber: i + 1,
        dueDate: addMonthsIso(firstDue, i),
        amount: cents / 100,
      });
    }
  } else {
    const r = monthlyInterestPercent / 100;
    const factor = Math.pow(1 + r, installmentsCount);
    installmentAmount = roundCents((valorFinanciado * r * factor) / (factor - 1));
    for (let i = 0; i < installmentsCount; i++) {
      installments.push({
        installmentNumber: i + 1,
        dueDate: addMonthsIso(firstDue, i),
        amount: installmentAmount,
      });
    }
  }

  const valorTotalParcelas = roundCents(installments.reduce((acc, item) => acc + item.amount, 0));

  return {
    valorTratamento,
    valorEntrada,
    valorFinanciado,
    valorTotalParcelas,
    installmentsCount,
    monthlyInterestPercent,
    installmentAmount: installments[0]?.amount ?? installmentAmount,
    installments,
  };
}

/**
 * Calcula cotação de venda/antecipação de boletos para recebimento adiantado.
 * Usa desconto composto mensal proporcional aos dias corridos até cada vencimento:
 *   VP_i = face_i / (1 + taxaMensal)^(dias_i / 30)
 * com piso de deságio mínimo (`anticipation_min_discount_percent`) + eventual taxa fixa operacional.
 */
export function calculateAnticipationQuote(params: {
  installments: AnticipationCandidateInstallment[];
  settings: Pick<
    BoletoSettingsDTO,
    | 'anticipation_enabled'
    | 'anticipation_monthly_rate_percent'
    | 'anticipation_min_discount_percent'
    | 'anticipation_fixed_fee_brl'
    | 'anticipation_recourse_mode'
    | 'anticipation_min_days_to_due'
    | 'anticipation_allow_overdue'
  >;
  referenceDate?: string;
  overrideMonthlyRatePercent?: number;
}): AnticipationQuoteResult {
  const refDate = params.referenceDate && parseIsoDateOnly(params.referenceDate)
    ? params.referenceDate
    : todayIsoDateOnly();
  const monthlyRatePercent = Math.max(
    0,
    Math.min(
      25,
      Number(params.overrideMonthlyRatePercent ?? params.settings.anticipation_monthly_rate_percent ?? 3.49)
    )
  );
  const monthlyRate = monthlyRatePercent / 100;
  const minDiscountPercent = Math.max(0, Math.min(40, Number(params.settings.anticipation_min_discount_percent ?? 3)));
  const fixedFeeBrl = Math.max(0, Number(params.settings.anticipation_fixed_fee_brl ?? 0));
  const minDaysToDue = Math.max(0, Math.round(Number(params.settings.anticipation_min_days_to_due ?? 5)));
  const allowOverdue = Boolean(params.settings.anticipation_allow_overdue);
  const recourseMode = normalizeRecourseMode(params.settings.anticipation_recourse_mode);

  const ineligibleItems: Array<{ id: string; installmentNumber: number; reason: string }> = [];
  const breakdown: AnticipationLineBreakdown[] = [];

  if (!params.settings.anticipation_enabled) {
    return {
      eligible: false,
      reason: 'A venda/antecipação de boletos está temporariamente desativada pela Benavera.',
      installmentsCount: 0,
      faceValue: 0,
      monthlyRatePercent,
      discountAmount: 0,
      fixedFeeAmount: 0,
      netAdvanceAmount: 0,
      effectiveDiscountPercent: 0,
      averageDaysToDue: 0,
      recourseMode,
      eligibleIds: [],
      ineligibleItems,
      breakdown,
    };
  }

  for (const inst of params.installments) {
    const status = String(inst.status || '').toUpperCase();
    const antStatus = String(inst.anticipationStatus || 'NONE').toUpperCase();
    const amount = roundCents(Number(inst.amount || 0));

    if (amount <= 0) {
      ineligibleItems.push({ id: inst.id, installmentNumber: inst.installmentNumber, reason: 'Valor inválido.' });
      continue;
    }
    if (status === 'PAID') {
      ineligibleItems.push({ id: inst.id, installmentNumber: inst.installmentNumber, reason: 'Parcela já paga.' });
      continue;
    }
    if (status === 'CANCELLED') {
      ineligibleItems.push({ id: inst.id, installmentNumber: inst.installmentNumber, reason: 'Parcela cancelada.' });
      continue;
    }
    if (antStatus !== 'NONE') {
      ineligibleItems.push({
        id: inst.id,
        installmentNumber: inst.installmentNumber,
        reason: antStatus === 'ANTICIPATED' ? 'Boleto já vendido/antecipado.' : 'Boleto já está em processo de venda.',
      });
      continue;
    }

    const daysToDue = diffCalendarDays(refDate, inst.dueDate);
    if (daysToDue < 0 && !allowOverdue) {
      ineligibleItems.push({
        id: inst.id,
        installmentNumber: inst.installmentNumber,
        reason: 'Boleto vencido não elegível para antecipação.',
      });
      continue;
    }
    if (daysToDue >= 0 && daysToDue < minDaysToDue) {
      ineligibleItems.push({
        id: inst.id,
        installmentNumber: inst.installmentNumber,
        reason: `Vence em ${daysToDue} dia(s) (mínimo de ${minDaysToDue} dias para antecipação).`,
      });
      continue;
    }

    const effectiveDays = Math.max(1, daysToDue);
    const months = effectiveDays / 30;
    const pvRaw = monthlyRate > 0 ? amount / Math.pow(1 + monthlyRate, months) : amount;
    const presentValue = roundCents(pvRaw);
    const lineDiscount = roundCents(Math.max(0, amount - presentValue));

    breakdown.push({
      id: inst.id,
      installmentNumber: inst.installmentNumber,
      dueDate: inst.dueDate,
      daysToDue: effectiveDays,
      faceValue: amount,
      presentValue,
      discountAmount: lineDiscount,
    });
  }

  if (breakdown.length === 0) {
    return {
      eligible: false,
      reason:
        ineligibleItems[0]?.reason ||
        'Nenhuma parcela selecionada está elegível para venda/antecipação no momento.',
      installmentsCount: 0,
      faceValue: 0,
      monthlyRatePercent,
      discountAmount: 0,
      fixedFeeAmount: 0,
      netAdvanceAmount: 0,
      effectiveDiscountPercent: 0,
      averageDaysToDue: 0,
      recourseMode,
      eligibleIds: [],
      ineligibleItems,
      breakdown,
    };
  }

  const faceValue = roundCents(breakdown.reduce((acc, b) => acc + b.faceValue, 0));
  const rawDiscount = roundCents(breakdown.reduce((acc, b) => acc + b.discountAmount, 0));
  const minDiscount = roundCents(faceValue * (minDiscountPercent / 100));
  const discountAmount = Math.min(roundCents(Math.max(0, faceValue - 0.01)), Math.max(rawDiscount, minDiscount));
  const fixedFeeAmount = roundCents(Math.min(fixedFeeBrl, Math.max(0, faceValue - discountAmount)));
  const netAdvanceAmount = roundCents(Math.max(0, faceValue - discountAmount - fixedFeeAmount));
  const effectiveDiscountPercent =
    faceValue > 0 ? roundCents(((faceValue - netAdvanceAmount) / faceValue) * 100) : 0;
  const weightedDays = breakdown.reduce((acc, b) => acc + b.faceValue * b.daysToDue, 0);
  const averageDaysToDue = faceValue > 0 ? Math.round(weightedDays / faceValue) : 0;

  return {
    eligible: netAdvanceAmount > 0,
    reason: netAdvanceAmount > 0 ? undefined : 'O valor líquido adiantado precisa ser maior que zero.',
    installmentsCount: breakdown.length,
    faceValue,
    monthlyRatePercent,
    discountAmount,
    fixedFeeAmount,
    netAdvanceAmount,
    effectiveDiscountPercent,
    averageDaysToDue,
    recourseMode,
    eligibleIds: breakdown.map(b => b.id),
    ineligibleItems,
    breakdown,
  };
}

export function buildBoletoPublicUrl(code: string, baseUrl: string): string {
  const cleanBase = String(baseUrl || 'https://www.benavera.com.br').replace(/\/$/, '');
  return `${cleanBase}/boleto/${encodeURIComponent(code)}`;
}

export function buildBoletoWhatsAppUrl(params: {
  phone?: string | null;
  patientName?: string | null;
  clinicName?: string | null;
  descricao: string;
  installmentsCount: number;
  installmentAmount: number;
  publicUrl: string;
}): string {
  const digits = String(params.phone || '').replace(/\D/g, '');
  const phone = digits ? (digits.startsWith('55') ? digits : `55${digits}`) : '';
  const firstName = String(params.patientName || '').trim().split(/\s+/)[0] || '';
  const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    Number(params.installmentAmount || 0)
  );
  const msg = [
    `Olá${firstName ? `, ${firstName}` : ''}!`,
    `Segue o carnê de boleto parcelado da ${params.clinicName || 'clínica'} (via Benavera) referente a: ${params.descricao} (${params.installmentsCount}x de ${brl}).`,
    `Acesse seus boletos e códigos de barras aqui: ${params.publicUrl}`,
  ].join('\n\n');
  const encoded = encodeURIComponent(msg);
  return phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
