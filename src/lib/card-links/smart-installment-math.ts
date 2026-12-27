// src/lib/card-links/smart-installment-math.ts
// Funções puras (client-safe, sem node:crypto nem banco) para o Cartão em Parcela Inteligente.

import { roundCents, roundUpCents } from './pricing';

export const SMART_CONTRACT_VERSION = 'v1.0-smart-card';
export const SMART_MIN_CYCLES = 2;
export const SMART_MAX_CYCLES_LIMIT = 24;
export const SMART_MIN_CYCLE_AMOUNT_BRL = 20;

export type SmartCycleStatus =
  | 'SCHEDULED'
  | 'CONFIRMED'
  | 'RECEIVED'
  | 'OVERDUE'
  | 'DUNNING_REQUESTED'
  | 'DUNNING_RECEIVED'
  | 'REFUNDED'
  | 'CHARGEBACK'
  | 'CANCELLED';

export interface SmartInstallmentPlanParams {
  netTotalAmount: number;
  cycles: number;
  feePassThrough: boolean;
  /** Taxa base do Asaas cartão recorrente (padrão ~2.99%) */
  gatewayMonthlyFeePercent?: number;
  /** Taxa fixa por parcela cobrada pelo Asaas (padrão R$ 0,49) */
  gatewayFixedFeeBrl?: number;
  /** Take rate opcional da Benavera (%) */
  benaveraTakeRatePercent?: number;
  /** Data base da 1ª cobrança (YYYY-MM-DD); padrão hoje */
  firstDueDate?: string;
}

export interface SmartScheduleItem {
  cycleNumber: number;
  dueDate: string;
  grossAmount: number;
  netClinicAmount: number;
}

export interface SmartInstallmentPlan {
  cycles: number;
  netTotalAmount: number;
  grossTotalAmount: number;
  cycleGrossAmount: number;
  cycleNetClinicAmount: number;
  estimatedFeeTotal: number;
  feePassThrough: boolean;
  schedule: SmartScheduleItem[];
}

export interface SmartInstallmentOptionSummary {
  cycles: number;
  cycleGrossAmount: number;
  grossTotalAmount: number;
  cycleNetClinicAmount: number;
}

export interface SmartCycleRecord {
  id: string;
  card_link_id: string;
  clinic_id: string;
  cycle_number: number;
  total_cycles: number;
  asaas_payment_id: string | null;
  due_date: string;
  amount: number;
  net_clinic_amount: number;
  status: SmartCycleStatus;
  paid_at: string | null;
  anticipation_id: string | null;
  anticipation_status: string | null;
  dunning_id: string | null;
  dunning_status: string | null;
  dunning_type: string | null;
  dunning_requested_at: string | null;
  payout_status: 'NOT_READY' | 'PENDING_PAYOUT' | 'PAID_OUT';
  payout_paid_at: string | null;
  payout_note: string | null;
  invoice_url: string | null;
}

export interface DebtConfessionContractParams {
  clinicName: string;
  clinicCnpj?: string | null;
  patientName: string;
  patientCpf: string;
  descricao: string;
  cycles: number;
  cycleAmount: number;
  totalAmount: number;
  finePercent: number;
  interestMonthlyPercent: number;
  firstDueDate: string;
}

// ── Validações e Utilitários Puros ───────────────────────────────────────────

export function onlyDigits(val: unknown): string {
  return String(val ?? '').replace(/\D/g, '');
}

export function isValidCpfDigits(raw: string): boolean {
  const digits = onlyDigits(raw);
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits[i]) * (10 - i);
  }
  let check1 = (sum * 10) % 11;
  if (check1 === 10) check1 = 0;
  if (check1 !== Number(digits[9])) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += Number(digits[i]) * (11 - i);
  }
  let check2 = (sum * 10) % 11;
  if (check2 === 10) check2 = 0;
  return check2 === Number(digits[10]);
}

export function formatIsoDateUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addMonthsIso(baseIso: string, monthsToAdd: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseIso);
  const base = match
    ? new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])))
    : new Date();
  const targetDay = base.getUTCDate();
  const next = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + monthsToAdd, 1));
  const lastDayOfMonth = new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)
  ).getUTCDate();
  next.setUTCDate(Math.min(targetDay, lastDayOfMonth));
  return formatIsoDateUtc(next);
}

/**
 * Calcula a estrutura da Parcela Inteligente (cobrança recorrente mensal sem ocupar o limite total).
 * Cada parcela é processada como uma transação mensal autônoma (Asaas Subscription com maxPayments).
 */
export function calculateSmartInstallmentPlan(
  params: SmartInstallmentPlanParams
): SmartInstallmentPlan {
  const netTotalAmount = roundCents(params.netTotalAmount);
  const cycles = Math.max(
    SMART_MIN_CYCLES,
    Math.min(SMART_MAX_CYCLES_LIMIT, Math.round(Number(params.cycles || 12)))
  );
  const feeRate = Math.max(0, Math.min(25, Number(params.gatewayMonthlyFeePercent ?? 2.99))) / 100;
  const fixedFeePerCycle = Math.max(0, Math.min(50, Number(params.gatewayFixedFeeBrl ?? 0.49)));
  const takeRate = Math.max(0, Math.min(25, Number(params.benaveraTakeRatePercent ?? 0))) / 100;
  const firstDueDate = params.firstDueDate || formatIsoDateUtc(new Date());

  const cycleNetClinicAmount = roundCents(netTotalAmount / cycles);
  let cycleGrossAmount = cycleNetClinicAmount;

  if (netTotalAmount > 0 && params.feePassThrough) {
    const denom = Math.max(0.2, 1 - feeRate - takeRate);
    cycleGrossAmount = roundUpCents((cycleNetClinicAmount + fixedFeePerCycle) / denom);
  }

  const grossTotalAmount = roundCents(cycleGrossAmount * cycles);
  const estimatedFeeTotal = roundCents(Math.max(0, grossTotalAmount - netTotalAmount));

  const schedule: SmartScheduleItem[] = [];
  let remainingNet = netTotalAmount;
  for (let i = 1; i <= cycles; i++) {
    const netForCycle = i === cycles ? roundCents(Math.max(0, remainingNet)) : cycleNetClinicAmount;
    remainingNet = roundCents(remainingNet - netForCycle);
    schedule.push({
      cycleNumber: i,
      dueDate: addMonthsIso(firstDueDate, i - 1),
      grossAmount: cycleGrossAmount,
      netClinicAmount: netForCycle,
    });
  }

  return {
    cycles,
    netTotalAmount,
    grossTotalAmount,
    cycleGrossAmount,
    cycleNetClinicAmount,
    estimatedFeeTotal,
    feePassThrough: params.feePassThrough,
    schedule,
  };
}

export function calculateSmartInstallmentOptions(params: {
  netTotalAmount: number;
  maxCycles: number;
  feePassThrough: boolean;
  gatewayMonthlyFeePercent?: number;
  gatewayFixedFeeBrl?: number;
  benaveraTakeRatePercent?: number;
}): SmartInstallmentOptionSummary[] {
  const maxC = Math.max(
    SMART_MIN_CYCLES,
    Math.min(SMART_MAX_CYCLES_LIMIT, Math.round(Number(params.maxCycles || 12)))
  );
  if (!Number.isFinite(params.netTotalAmount) || params.netTotalAmount < SMART_MIN_CYCLE_AMOUNT_BRL * 2) {
    return [];
  }

  const out: SmartInstallmentOptionSummary[] = [];
  for (let c = SMART_MIN_CYCLES; c <= maxC; c++) {
    const plan = calculateSmartInstallmentPlan({
      netTotalAmount: params.netTotalAmount,
      cycles: c,
      feePassThrough: params.feePassThrough,
      gatewayMonthlyFeePercent: params.gatewayMonthlyFeePercent,
      gatewayFixedFeeBrl: params.gatewayFixedFeeBrl,
      benaveraTakeRatePercent: params.benaveraTakeRatePercent,
    });
    if (plan.cycleGrossAmount >= SMART_MIN_CYCLE_AMOUNT_BRL) {
      out.push({
        cycles: c,
        cycleGrossAmount: plan.cycleGrossAmount,
        grossTotalAmount: plan.grossTotalAmount,
        cycleNetClinicAmount: plan.cycleNetClinicAmount,
      });
    }
  }
  return out;
}

/**
 * Monta o texto canônico do Termo Eletrônico de Confissão de Dívida e Autorização de Cobrança Recorrente.
 * Usado tanto na pré-visualização no navegador do paciente quanto no cálculo do SHA-256 no servidor.
 */
export function buildDebtConfessionContractText(params: DebtConfessionContractParams): string {
  const fmtBrl = (v: number) =>
    new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
  const cpfDigits = onlyDigits(params.patientCpf);
  const cpfMaskedOrFmt =
    cpfDigits.length === 11
      ? `${cpfDigits.slice(0, 3)}.${cpfDigits.slice(3, 6)}.${cpfDigits.slice(6, 9)}-${cpfDigits.slice(9)}`
      : params.patientCpf || '___.___.___-__';

  return [
    `TERMO ELETRÔNICO DE CONFISSÃO DE DÍVIDA, PRESTAÇÃO DE SERVIÇOS E AUTORIZAÇÃO DE COBRANÇA RECORRENTE NO CARTÃO (PARCELA INTELIGENTE) — VERSÃO ${SMART_CONTRACT_VERSION}`,
    '',
    `1. PARTES E OBJETO:`,
    `CREDORA (CLÍNICA): ${params.clinicName}${params.clinicCnpj ? ` (CNPJ/CPF: ${params.clinicCnpj})` : ''}.`,
    `DEVEDOR(A) / PACIENTE: ${params.patientName || '[Titular do Cartão]'}, inscrito(a) no CPF sob nº ${cpfMaskedOrFmt}.`,
    `INTERMEDIADORA TECNOLÓGICA DE PAGAMENTO: Benavera Tecnologia e Gestão / Asaas Gestão Financeira Instituição de Pagamento S.A.`,
    `SERVIÇO / TRATAMENTO CONTRATADO: ${params.descricao}.`,
    '',
    `2. CONFISSÃO DE DÍVIDA LÍQUIDA, CERTA E EXIGÍVEL:`,
    `O(A) DEVEDOR(A) reconhece e confessa dever à CREDORA o valor total de ${fmtBrl(params.totalAmount)}, dividido em ${params.cycles} (${params.cycles}) parcelas mensais sucessivas de ${fmtBrl(params.cycleAmount)}, com início em ${params.firstDueDate}, mediante cobrança recorrente programada no cartão de crédito informado.`,
    '',
    `3. FUNCIONAMENTO DA PARCELA INTELIGENTE (SEM COMPROMETER O LIMITE TOTAL):`,
    `A modalidade autorizada realiza lançamentos mensais individuais de ${fmtBrl(params.cycleAmount)} durante ${params.cycles} ciclos consecutivos (encerrando-se automaticamente ao término da ${params.cycles}ª parcela). O procedimento não bloqueia integralmente o limite do cartão no ato da adesão, sendo responsabilidade exclusiva do(a) DEVEDOR(A) manter o cartão ativo e com limite mensal disponível nas datas de vencimento.`,
    '',
    `4. BLOQUEIO OU CANCELAMENTO DO CARTÃO NÃO EXTINGUE A DÍVIDA:`,
    `Fica expressamente pactuado que o bloqueio, cancelamento, perda, expiração, troca do cartão de crédito junto ao banco emissor ou contestação indevida (chargeback) após a contratação/realização do serviço NÃO cancela o contrato nem quita o saldo devedor remanescente.`,
    '',
    `5. INADIMPLÊNCIA, ENCARGOS, COBRANÇA ALTERNATIVA E NEGATIVAÇÃO (SERASA/SPC):`,
    `Em caso de falha de cobrança ou atraso superior a 5 (cinco) dias corridos após as retentativas automáticas no cartão, incidirão multa moratória de ${params.finePercent.toFixed(2).replace('.', ',')}% (art. 52, §1º do CDC) e juros de mora de ${params.interestMonthlyPercent.toFixed(2).replace('.', ',')}% ao mês pro rata die, ficando a CREDORA e a intermediadora autorizadas a:`,
    `(a) emitir cobrança substitutiva via PIX ou Boleto Bancário para regularização imediata;`,
    `(b) declarar o vencimento antecipado das parcelas vincendas em caso de inadimplemento reiterado ou fraude;`,
    `(c) encaminhar o débito vencido para cobrança extrajudicial, negativação nos órgãos de proteção ao crédito (Serasa Experian / SPC Brasil) e protesto em cartório ou execução judicial, observada a notificação prévia legal.`,
    '',
    `6. VALIDADE JURÍDICA DO ACEITE ELETRÔNICO (MP 2.200-2/2001 E ART. 784 CPC):`,
    `As partes reconhecem a integridade, autenticidade e força probatória deste aceite eletrônico registrado com CPF, endereço IP, data/hora UTC, agente de navegador e resumo criptográfico SHA-256, resguardados os direitos legais do consumidor aplicáveis (incluindo o art. 49 do CDC quando contratado fora do estabelecimento antes da execução do serviço).`,
  ].join('\n');
}

export function mapAsaasCycleStatus(rawStatus: string): SmartCycleStatus {
  const s = String(rawStatus || '').trim().toUpperCase();
  if (s === 'CONFIRMED') return 'CONFIRMED';
  if (s === 'RECEIVED' || s === 'RECEIVED_IN_CASH') return 'RECEIVED';
  if (s === 'OVERDUE') return 'OVERDUE';
  if (s === 'DUNNING_REQUESTED') return 'DUNNING_REQUESTED';
  if (s === 'DUNNING_RECEIVED') return 'DUNNING_RECEIVED';
  if (s === 'REFUNDED' || s === 'REFUND_REQUESTED' || s === 'REFUND_IN_PROGRESS') return 'REFUNDED';
  if (s === 'CHARGEBACK_REQUESTED' || s === 'CHARGEBACK_DISPUTE' || s === 'AWAITING_CHARGEBACK_REVERSAL') {
    return 'CHARGEBACK';
  }
  if (s === 'DELETED' || s === 'CANCELLED') return 'CANCELLED';
  return 'SCHEDULED';
}

export function isCyclePaidStatus(status: string): boolean {
  return status === 'CONFIRMED' || status === 'RECEIVED' || status === 'DUNNING_RECEIVED';
}

export function isCycleOverdueStatus(status: string): boolean {
  return status === 'OVERDUE' || status === 'DUNNING_REQUESTED';
}

export function summarizeSmartCycles(
  cycles: Array<{
    cycle_number: number;
    status: string;
    amount: number;
    net_clinic_amount: number;
    due_date: string;
    payout_status?: string;
  }>,
  totalCycles: number
) {
  const paidCount = cycles.filter(c => isCyclePaidStatus(c.status)).length;
  const overdueCount = cycles.filter(c => isCycleOverdueStatus(c.status)).length;
  const chargebackCount = cycles.filter(c => c.status === 'CHARGEBACK').length;
  const paidGrossTotal = roundCents(
    cycles.filter(c => isCyclePaidStatus(c.status)).reduce((acc, c) => acc + Number(c.amount || 0), 0)
  );
  const paidNetTotal = roundCents(
    cycles
      .filter(c => isCyclePaidStatus(c.status))
      .reduce((acc, c) => acc + Number(c.net_clinic_amount || 0), 0)
  );
  const paidOutNetTotal = roundCents(
    cycles
      .filter(c => c.payout_status === 'PAID_OUT')
      .reduce((acc, c) => acc + Number(c.net_clinic_amount || 0), 0)
  );
  const nextScheduled = cycles
    .filter(c => c.status === 'SCHEDULED' || isCycleOverdueStatus(c.status))
    .sort((a, b) => a.cycle_number - b.cycle_number)[0];

  const allPaid = totalCycles > 0 && paidCount >= totalCycles;
  let linkStatus: 'PENDING' | 'ACTIVE_RECURRING' | 'OVERDUE_RECURRING' | 'PAID' | 'CHARGEBACK' =
    'PENDING';
  if (chargebackCount > 0) {
    linkStatus = 'CHARGEBACK';
  } else if (allPaid) {
    linkStatus = 'PAID';
  } else if (overdueCount > 0) {
    linkStatus = 'OVERDUE_RECURRING';
  } else if (paidCount > 0) {
    linkStatus = 'ACTIVE_RECURRING';
  }

  return {
    totalCycles,
    paidCount,
    overdueCount,
    chargebackCount,
    remainingCount: Math.max(0, totalCycles - paidCount),
    paidGrossTotal,
    paidNetTotal,
    paidOutNetTotal,
    nextDueDate: nextScheduled ? String(nextScheduled.due_date).slice(0, 10) : null,
    allPaid,
    linkStatus,
  };
}
