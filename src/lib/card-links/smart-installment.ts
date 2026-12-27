// src/lib/card-links/smart-installment.ts
// Motor de Cartão em Parcela Inteligente (Asaas Recorrente sem ocupar limite total)
// Inclui: precificação por ciclo, Termo de Confissão de Dívida com SHA-256,
// Asaas Subscriptions v3 (maxPayments), antecipação por ciclo capturado e Dunning Serasa.

import { createHash } from 'node:crypto';
import { sql } from '@/lib/benavera-db';
import { createNotification } from '@/lib/application-service';
import type { SessionPayload } from '@/lib/auth';
import { roundCents } from './pricing';
import {
  SMART_CONTRACT_VERSION,
  SMART_MIN_CYCLES,
  SMART_MAX_CYCLES_LIMIT,
  SMART_MIN_CYCLE_AMOUNT_BRL,
  type SmartCycleStatus,
  type SmartInstallmentPlanParams,
  type SmartScheduleItem,
  type SmartInstallmentPlan,
  type SmartInstallmentOptionSummary,
  type SmartCycleRecord,
  type DebtConfessionContractParams,
  onlyDigits,
  isValidCpfDigits,
  formatIsoDateUtc,
  addMonthsIso,
  calculateSmartInstallmentPlan,
  calculateSmartInstallmentOptions,
  buildDebtConfessionContractText,
  mapAsaasCycleStatus,
  isCyclePaidStatus,
  isCycleOverdueStatus,
  summarizeSmartCycles,
} from './smart-installment-math';

export {
  SMART_CONTRACT_VERSION,
  SMART_MIN_CYCLES,
  SMART_MAX_CYCLES_LIMIT,
  SMART_MIN_CYCLE_AMOUNT_BRL,
  type SmartCycleStatus,
  type SmartInstallmentPlanParams,
  type SmartScheduleItem,
  type SmartInstallmentPlan,
  type SmartInstallmentOptionSummary,
  type SmartCycleRecord,
  type DebtConfessionContractParams,
  onlyDigits,
  isValidCpfDigits,
  formatIsoDateUtc,
  addMonthsIso,
  calculateSmartInstallmentPlan,
  calculateSmartInstallmentOptions,
  buildDebtConfessionContractText,
  mapAsaasCycleStatus,
  isCyclePaidStatus,
  isCycleOverdueStatus,
  summarizeSmartCycles,
};

/**
 * Gera o Termo Eletrônico de Confissão de Dívida e Autorização de Cobrança Recorrente
 * com hash SHA-256 imutável para trilha jurídica e proteção contra cancelamento/bloqueio do cartão.
 */
export function buildDebtConfessionContract(
  params: DebtConfessionContractParams
): { version: string; text: string; sha256: string } {
  const text = buildDebtConfessionContractText(params);
  const sha256 = createHash('sha256').update(text, 'utf8').digest('hex');
  return { version: SMART_CONTRACT_VERSION, text, sha256 };
}

// ── Auto-migração idempotente (zero-downtime em deploy Vercel) ───────────────

let _schemaEnsured = false;

export async function ensureSmartInstallmentSchema(): Promise<void> {
  if (_schemaEnsured) return;
  try {
    await sql`
      ALTER TABLE card_link_settings
        ADD COLUMN IF NOT EXISTS smart_installment_enabled BOOLEAN NOT NULL DEFAULT TRUE,
        ADD COLUMN IF NOT EXISTS smart_installment_max_cycles SMALLINT NOT NULL DEFAULT 12,
        ADD COLUMN IF NOT EXISTS smart_installment_monthly_fee_percent NUMERIC(6,3) NOT NULL DEFAULT 2.990,
        ADD COLUMN IF NOT EXISTS smart_installment_fine_percent NUMERIC(5,2) NOT NULL DEFAULT 2.00,
        ADD COLUMN IF NOT EXISTS smart_installment_interest_monthly_percent NUMERIC(5,2) NOT NULL DEFAULT 1.00,
        ADD COLUMN IF NOT EXISTS smart_installment_auto_anticipate_cycle BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS smart_installment_dunning_enabled BOOLEAN NOT NULL DEFAULT TRUE
    `;
    await sql`
      ALTER TABLE clinics
        ADD COLUMN IF NOT EXISTS smart_installment_default_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS smart_installment_default_max_cycles SMALLINT NOT NULL DEFAULT 12
    `;
    await sql`
      ALTER TABLE card_payment_links
        ADD COLUMN IF NOT EXISTS smart_installment_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        ADD COLUMN IF NOT EXISTS smart_installment_max_cycles SMALLINT NULL,
        ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(30) NOT NULL DEFAULT 'STANDARD',
        ADD COLUMN IF NOT EXISTS asaas_customer_id VARCHAR(80) NULL,
        ADD COLUMN IF NOT EXISTS asaas_subscription_id VARCHAR(80) NULL,
        ADD COLUMN IF NOT EXISTS smart_cycles_total SMALLINT NULL,
        ADD COLUMN IF NOT EXISTS smart_cycles_paid SMALLINT NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS smart_cycle_amount NUMERIC(12,2) NULL,
        ADD COLUMN IF NOT EXISTS smart_next_due_date DATE NULL,
        ADD COLUMN IF NOT EXISTS smart_contract_version VARCHAR(40) NULL,
        ADD COLUMN IF NOT EXISTS smart_contract_hash VARCHAR(64) NULL,
        ADD COLUMN IF NOT EXISTS smart_contract_accepted_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS smart_contract_ip VARCHAR(80) NULL,
        ADD COLUMN IF NOT EXISTS smart_contract_user_agent TEXT NULL
    `;
    await sql`
      CREATE TABLE IF NOT EXISTS card_smart_installment_cycles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        card_link_id UUID NOT NULL REFERENCES card_payment_links(id) ON DELETE CASCADE,
        clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
        cycle_number SMALLINT NOT NULL,
        total_cycles SMALLINT NOT NULL,
        asaas_payment_id VARCHAR(80) NULL UNIQUE,
        due_date DATE NOT NULL,
        amount NUMERIC(12,2) NOT NULL,
        net_clinic_amount NUMERIC(12,2) NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'SCHEDULED',
        paid_at TIMESTAMPTZ NULL,
        anticipation_id VARCHAR(80) NULL,
        anticipation_status VARCHAR(30) NULL,
        dunning_id VARCHAR(80) NULL,
        dunning_status VARCHAR(30) NULL,
        dunning_type VARCHAR(30) NULL,
        dunning_requested_at TIMESTAMPTZ NULL,
        payout_status VARCHAR(30) NOT NULL DEFAULT 'NOT_READY',
        payout_paid_at TIMESTAMPTZ NULL,
        payout_note TEXT NULL,
        invoice_url TEXT NULL,
        raw_payload JSONB NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (card_link_id, cycle_number)
      )
    `;
    _schemaEnsured = true;
  } catch (err) {
    console.warn('[SmartInstallment] Falha no ensureSmartInstallmentSchema:', err);
  }
}

// ── Cliente Asaas Subscriptions v3 + Dunning Serasa + Antecipação por Ciclo ──

function getAsaasApiKey(): string {
  return (process.env.ASAAS_API_KEY || '').trim();
}

function getAsaasApiBase(): string {
  const env = (process.env.ASAAS_API_BASE || '').trim().replace(/\/$/, '');
  if (env) return env;
  const isSandbox = String(process.env.ASAAS_SANDBOX || '').toLowerCase() === 'true';
  return isSandbox ? 'https://sandbox.asaas.com/api/v3' : 'https://api.asaas.com/v3';
}

export function isAsaasSmartConfigured(): boolean {
  return Boolean(getAsaasApiKey());
}

async function asaasRequest<T = Record<string, any>>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const apiKey = getAsaasApiKey();
  if (!apiKey) {
    throw new Error(
      'Asaas não está configurado neste ambiente. Defina ASAAS_API_KEY na Vercel para ativar o Cartão em Parcela Inteligente.'
    );
  }
  const res = await fetch(`${getAsaasApiBase()}${path}`, {
    ...init,
    headers: {
      access_token: apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(20000),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const errorsArr = Array.isArray(data.errors) ? data.errors : [];
    const firstDesc =
      errorsArr[0] && typeof errorsArr[0].description === 'string'
        ? String(errorsArr[0].description)
        : typeof data.message === 'string'
          ? data.message
          : `Asaas retornou HTTP ${res.status}`;
    throw new Error(`Asaas: ${firstDesc}`);
  }
  return data as T;
}

export async function findOrCreateAsaasCustomer(params: {
  name: string;
  cpfCnpj: string;
  email: string;
  mobilePhone: string;
  postalCode?: string;
  addressNumber?: string;
}): Promise<string> {
  const cpfCnpj = onlyDigits(params.cpfCnpj);
  const existing = await asaasRequest<{ data?: Array<{ id: string }> }>(
    `/customers?cpfCnpj=${encodeURIComponent(cpfCnpj)}&limit=1`,
    { method: 'GET' }
  );
  if (Array.isArray(existing.data) && existing.data[0]?.id) {
    return String(existing.data[0].id);
  }
  const created = await asaasRequest<{ id: string }>('/customers', {
    method: 'POST',
    body: JSON.stringify({
      name: params.name.trim().slice(0, 120),
      cpfCnpj,
      email: params.email.trim().toLowerCase(),
      mobilePhone: onlyDigits(params.mobilePhone),
      ...(params.postalCode ? { postalCode: onlyDigits(params.postalCode) } : {}),
      ...(params.addressNumber ? { addressNumber: params.addressNumber.trim().slice(0, 20) } : {}),
      notificationDisabled: false,
    }),
  });
  if (!created?.id) {
    throw new Error('Asaas não retornou o identificador do cliente.');
  }
  return String(created.id);
}

export interface CreateAsaasSmartSubscriptionInput {
  customerId: string;
  orderNsu: string;
  description: string;
  cycleGrossAmount: number;
  cycles: number;
  firstDueDate: string;
  finePercent: number;
  interestMonthlyPercent: number;
  remoteIp: string;
  card: {
    holderName: string;
    number: string;
    expiryMonth: string;
    expiryYear: string;
    ccv: string;
  };
  holderInfo: {
    name: string;
    email: string;
    cpfCnpj: string;
    postalCode: string;
    addressNumber: string;
    addressComplement?: string;
    phone: string;
  };
}

export async function createAsaasSmartSubscription(input: CreateAsaasSmartSubscriptionInput) {
  // Segurança PCI: os dados do cartão trafegam apenas em memória via HTTPS direto para a API do Asaas e NUNCA são persistidos.
  const payload = {
    customer: input.customerId,
    billingType: 'CREDIT_CARD',
    value: Number(input.cycleGrossAmount.toFixed(2)),
    nextDueDate: input.firstDueDate,
    cycle: 'MONTHLY',
    maxPayments: input.cycles,
    description: `Benavera Parcela Inteligente (${input.cycles}x) — ${input.description}`.slice(0, 250),
    externalReference: `bvsmart_${input.orderNsu}`,
    fine: {
      value: Math.min(2, Math.max(0, Number(input.finePercent || 2))),
      type: 'PERCENTAGE',
    },
    interest: {
      value: Math.min(2, Math.max(0, Number(input.interestMonthlyPercent || 1))),
    },
    creditCard: {
      holderName: input.card.holderName.trim().toUpperCase().slice(0, 120),
      number: onlyDigits(input.card.number),
      expiryMonth: onlyDigits(input.card.expiryMonth).padStart(2, '0').slice(0, 2),
      expiryYear:
        onlyDigits(input.card.expiryYear).length === 2
          ? `20${onlyDigits(input.card.expiryYear)}`
          : onlyDigits(input.card.expiryYear).slice(0, 4),
      ccv: onlyDigits(input.card.ccv).slice(0, 4),
    },
    creditCardHolderInfo: {
      name: input.holderInfo.name.trim().slice(0, 120),
      email: input.holderInfo.email.trim().toLowerCase(),
      cpfCnpj: onlyDigits(input.holderInfo.cpfCnpj),
      postalCode: onlyDigits(input.holderInfo.postalCode),
      addressNumber: input.holderInfo.addressNumber.trim().slice(0, 20) || 'S/N',
      ...(input.holderInfo.addressComplement
        ? { addressComplement: input.holderInfo.addressComplement.trim().slice(0, 60) }
        : {}),
      phone: onlyDigits(input.holderInfo.phone),
    },
    remoteIp: input.remoteIp || '127.0.0.1',
  };

  return asaasRequest<{
    id: string;
    status: string;
    nextDueDate?: string;
    creditCard?: { creditCardBrand?: string; creditCardNumber?: string; creditCardToken?: string };
  }>('/subscriptions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listAsaasSubscriptionPayments(subscriptionId: string) {
  const data = await asaasRequest<{
    data?: Array<{
      id: string;
      status: string;
      value: number;
      dueDate: string;
      confirmedDate?: string | null;
      paymentDate?: string | null;
      invoiceUrl?: string | null;
      creditCard?: { creditCardBrand?: string; creditCardNumber?: string };
    }>;
  }>(`/subscriptions/${encodeURIComponent(subscriptionId)}/payments?limit=30`, {
    method: 'GET',
  });
  return Array.isArray(data.data) ? data.data : [];
}

/**
 * Solicita antecipação no Asaas para UMA parcela recorrente já confirmada/capturada (D+2).
 */
export async function requestAsaasCycleAnticipation(asaasPaymentId: string) {
  return asaasRequest<{
    id: string;
    status: string;
    netValue?: number;
    fee?: number;
  }>('/anticipations', {
    method: 'POST',
    body: JSON.stringify({ payment: asaasPaymentId }),
  });
}

/**
 * Aciona negativação Serasa (CREDIT_BUREAU) ou recuperação extrajudicial (DEBT_RECOVERY_ASSISTANCE)
 * via Asaas Dunning API quando o paciente bloqueia/cancela o cartão e fica em atraso.
 */
export async function requestAsaasPaymentDunning(params: {
  asaasPaymentId: string;
  type: 'CREDIT_BUREAU' | 'DEBT_RECOVERY_ASSISTANCE';
  description: string;
  customerName: string;
  customerCpfCnpj: string;
  customerPrimaryPhone: string;
  customerPostalCode: string;
  customerAddress: string;
  customerAddressNumber: string;
  customerProvince: string;
}) {
  return asaasRequest<{
    id: string;
    status: string;
    type: string;
  }>('/paymentDunnings', {
    method: 'POST',
    body: JSON.stringify({
      payment: params.asaasPaymentId,
      type: params.type,
      description: params.description.slice(0, 250),
      customerName: params.customerName.trim().slice(0, 120),
      customerCpfCnpj: onlyDigits(params.customerCpfCnpj),
      customerPrimaryPhone: onlyDigits(params.customerPrimaryPhone),
      customerPostalCode: onlyDigits(params.customerPostalCode),
      customerAddress: params.customerAddress.trim().slice(0, 120),
      customerAddressNumber: params.customerAddressNumber.trim().slice(0, 20) || 'S/N',
      customerProvince: params.customerProvince.trim().slice(0, 60),
    }),
  });
}

// ── Serviços de Domínio (Persistência + Sincronização + Webhooks) ────────────

export async function listSmartCyclesForLink(cardLinkId: string): Promise<SmartCycleRecord[]> {
  await ensureSmartInstallmentSchema();
  const rows = await sql`
    SELECT *
    FROM card_smart_installment_cycles
    WHERE card_link_id = ${cardLinkId}::uuid
    ORDER BY cycle_number ASC
  `;
  return rows.map((r: any) => ({
    id: String(r.id),
    card_link_id: String(r.card_link_id),
    clinic_id: String(r.clinic_id),
    cycle_number: Number(r.cycle_number),
    total_cycles: Number(r.total_cycles),
    asaas_payment_id: r.asaas_payment_id ? String(r.asaas_payment_id) : null,
    due_date: r.due_date ? String(r.due_date).slice(0, 10) : '',
    amount: Number(r.amount || 0),
    net_clinic_amount: Number(r.net_clinic_amount || 0),
    status: String(r.status || 'SCHEDULED') as SmartCycleStatus,
    paid_at: r.paid_at ? String(r.paid_at) : null,
    anticipation_id: r.anticipation_id ? String(r.anticipation_id) : null,
    anticipation_status: r.anticipation_status ? String(r.anticipation_status) : null,
    dunning_id: r.dunning_id ? String(r.dunning_id) : null,
    dunning_status: r.dunning_status ? String(r.dunning_status) : null,
    dunning_type: r.dunning_type ? String(r.dunning_type) : null,
    dunning_requested_at: r.dunning_requested_at ? String(r.dunning_requested_at) : null,
    payout_status: String(r.payout_status || 'NOT_READY') as SmartCycleRecord['payout_status'],
    payout_paid_at: r.payout_paid_at ? String(r.payout_paid_at) : null,
    payout_note: r.payout_note ? String(r.payout_note) : null,
    invoice_url: r.invoice_url ? String(r.invoice_url) : null,
  }));
}

export async function recalculateSmartLinkAggregate(cardLinkId: string) {
  const linkRows = await sql`
    SELECT id, clinic_id, patient_nome, descricao, smart_cycles_total, status
    FROM card_payment_links
    WHERE id = ${cardLinkId}::uuid
    LIMIT 1
  `;
  const link = linkRows[0];
  if (!link) return null;

  const cycles = await listSmartCyclesForLink(cardLinkId);
  const totalCycles = Number(link.smart_cycles_total || cycles.length || 0);
  const summary = summarizeSmartCycles(cycles, totalCycles);

  await sql`
    UPDATE card_payment_links
    SET
      status = ${summary.linkStatus},
      smart_cycles_paid = ${summary.paidCount},
      paid_installments = ${summary.paidCount},
      paid_amount = ${summary.paidGrossTotal},
      smart_next_due_date = ${summary.nextDueDate}::date,
      paid_at = CASE WHEN ${summary.paidCount > 0} AND paid_at IS NULL THEN NOW() ELSE paid_at END,
      payout_status = CASE
        WHEN ${summary.allPaid} AND ${cycles.every(c => c.payout_status === 'PAID_OUT')} THEN 'PAID_OUT'
        WHEN ${summary.paidCount > 0} THEN 'PENDING_PAYOUT'
        ELSE payout_status
      END,
      updated_at = NOW()
    WHERE id = ${cardLinkId}::uuid
  `;

  return { summary, cycles };
}

export async function syncSmartInstallmentLinkById(cardLinkId: string) {
  await ensureSmartInstallmentSchema();
  const rows = await sql`
    SELECT * FROM card_payment_links WHERE id = ${cardLinkId}::uuid LIMIT 1
  `;
  const link = rows[0];
  if (!link || !link.asaas_subscription_id) return null;

  const asaasPayments = await listAsaasSubscriptionPayments(String(link.asaas_subscription_id));
  // Ordena por dueDate ascendente para alinhar cycle_number 1..N
  const sorted = [...asaasPayments].sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)));

  const existingCycles = await listSmartCyclesForLink(cardLinkId);
  const totalCycles = Number(link.smart_cycles_total || sorted.length || 1);

  for (let idx = 0; idx < sorted.length; idx++) {
    const p = sorted[idx];
    const mappedStatus = mapAsaasCycleStatus(p.status);
    const byPaymentId = existingCycles.find(c => c.asaas_payment_id === p.id);
    const cycleNumber = byPaymentId ? byPaymentId.cycle_number : idx + 1;
    const isPaid = isCyclePaidStatus(mappedStatus);

    await sql`
      UPDATE card_smart_installment_cycles
      SET
        asaas_payment_id = COALESCE(asaas_payment_id, ${p.id}),
        status = ${mappedStatus},
        amount = COALESCE(${Number(p.value || 0) > 0 ? Number(p.value) : null}, amount),
        due_date = COALESCE(${p.dueDate || null}::date, due_date),
        paid_at = CASE WHEN ${isPaid} AND paid_at IS NULL THEN NOW() ELSE paid_at END,
        payout_status = CASE
          WHEN ${isPaid} AND payout_status = 'NOT_READY' THEN 'PENDING_PAYOUT'
          ELSE payout_status
        END,
        invoice_url = COALESCE(${p.invoiceUrl || null}, invoice_url),
        raw_payload = ${JSON.stringify(p)}::jsonb,
        updated_at = NOW()
      WHERE card_link_id = ${cardLinkId}::uuid
        AND cycle_number = ${cycleNumber}
    `;
  }

  const agg = await recalculateSmartLinkAggregate(cardLinkId);
  const freshRows = await sql`SELECT * FROM card_payment_links WHERE id = ${cardLinkId}::uuid LIMIT 1`;
  return {
    link: freshRows[0] || link,
    synced: true,
    paid: agg?.summary.allPaid ?? false,
    smartSummary: agg?.summary ?? null,
    cycles: agg?.cycles ?? [],
    totalCycles,
  };
}

export async function applyAsaasSmartWebhookPayment(params: {
  asaasSubscriptionId?: string | null;
  asaasPaymentId: string;
  externalReference?: string | null;
  status: string;
  value?: number | null;
  dueDate?: string | null;
  invoiceUrl?: string | null;
  rawPayload?: unknown;
}): Promise<{ matched: boolean; cardLinkId?: string; cycleStatus?: SmartCycleStatus }> {
  await ensureSmartInstallmentSchema();

  let linkRow: any = null;
  if (params.asaasSubscriptionId) {
    const r = await sql`
      SELECT * FROM card_payment_links
      WHERE asaas_subscription_id = ${params.asaasSubscriptionId}
      LIMIT 1
    `;
    linkRow = r[0] || null;
  }
  if (!linkRow && params.externalReference && params.externalReference.startsWith('bvsmart_')) {
    const orderNsu = params.externalReference.slice('bvsmart_'.length);
    const r = await sql`
      SELECT * FROM card_payment_links
      WHERE provider_order_nsu = ${orderNsu}
      LIMIT 1
    `;
    linkRow = r[0] || null;
  }
  if (!linkRow) return { matched: false };

  const cardLinkId = String(linkRow.id);
  const mappedStatus = mapAsaasCycleStatus(params.status);
  const isPaid = isCyclePaidStatus(mappedStatus);

  const existingCycles = await listSmartCyclesForLink(cardLinkId);
  let targetCycle = existingCycles.find(c => c.asaas_payment_id === params.asaasPaymentId);
  if (!targetCycle && params.dueDate) {
    targetCycle = existingCycles.find(c => c.due_date === params.dueDate && !c.asaas_payment_id);
  }
  if (!targetCycle) {
    targetCycle = existingCycles.find(c => !c.asaas_payment_id);
  }

  const prevStatus = targetCycle?.status || 'SCHEDULED';
  if (targetCycle) {
    await sql`
      UPDATE card_smart_installment_cycles
      SET
        asaas_payment_id = COALESCE(asaas_payment_id, ${params.asaasPaymentId}),
        status = ${mappedStatus},
        amount = COALESCE(${params.value && params.value > 0 ? params.value : null}, amount),
        paid_at = CASE WHEN ${isPaid} AND paid_at IS NULL THEN NOW() ELSE paid_at END,
        payout_status = CASE
          WHEN ${isPaid} AND payout_status = 'NOT_READY' THEN 'PENDING_PAYOUT'
          ELSE payout_status
        END,
        invoice_url = COALESCE(${params.invoiceUrl || null}, invoice_url),
        raw_payload = ${JSON.stringify(params.rawPayload || {})}::jsonb,
        updated_at = NOW()
      WHERE id = ${targetCycle.id}::uuid
    `;
  }

  await recalculateSmartLinkAggregate(cardLinkId);

  // Notificações operacionais relevantes (parcela confirmada ou parcela atrasada/bloqueada)
  const newlyPaid = !isCyclePaidStatus(prevStatus) && isPaid;
  const newlyOverdue = !isCycleOverdueStatus(prevStatus) && mappedStatus === 'OVERDUE';

  if (newlyPaid || newlyOverdue) {
    try {
      const recipients = await sql`
        SELECT id, role::text AS role FROM users
        WHERE ativo = true
          AND (
            clinic_id = ${String(linkRow.clinic_id)}::uuid
            OR role::text IN ('BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO')
          )
      `;
      const cycleNum = targetCycle?.cycle_number || 1;
      const totalC = Number(linkRow.smart_cycles_total || existingCycles.length || 1);
      const valFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
        Number(targetCycle?.net_clinic_amount || linkRow.smart_cycle_amount || 0)
      );
      await Promise.all(
        recipients.map(u => {
          const isStaff = String(u.role).startsWith('BENAVERA_');
          return createNotification({
            userId: String(u.id),
            clinicId: String(linkRow.clinic_id),
            tipo: newlyOverdue ? 'SMART_CYCLE_OVERDUE' : 'SMART_CYCLE_PAID',
            titulo: newlyOverdue
              ? `⚠️ Parcela Inteligente ${cycleNum}/${totalC} em atraso — ${String(linkRow.patient_nome)}`
              : `⚡ Parcela Inteligente ${cycleNum}/${totalC} paga — ${String(linkRow.patient_nome)}`,
            mensagem: newlyOverdue
              ? `A cobrança mensal de ${valFmt} falhou ou venceu. Você pode acionar a negativação Serasa no painel de links.`
              : `Parcela ${cycleNum}/${totalC} (${valFmt} líquidos) confirmada no cartão recorrente.`,
            link: isStaff ? '/admin/cartao-links' : '/cartao-link',
          });
        })
      );
    } catch (err) {
      console.error('[SmartInstallment Notification]', err);
    }
  }

  return { matched: true, cardLinkId, cycleStatus: mappedStatus };
}

export async function triggerSmartCycleDunning(params: {
  cycleId: string;
  type: 'CREDIT_BUREAU' | 'DEBT_RECOVERY_ASSISTANCE';
  actor: SessionPayload;
}) {
  await ensureSmartInstallmentSchema();
  const rows = await sql`
    SELECT cy.*, l.patient_nome, l.patient_cpf, l.patient_celular, l.descricao, l.metadata, l.clinic_id
    FROM card_smart_installment_cycles cy
    JOIN card_payment_links l ON l.id = cy.card_link_id
    WHERE cy.id = ${params.cycleId}::uuid
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) return { success: false, error: 'Parcela não encontrada.' };
  if (!row.asaas_payment_id) {
    return {
      success: false,
      error: 'Esta parcela ainda não possui cobrança emitida no Asaas. Sincronize primeiro.',
    };
  }
  if (!isCycleOverdueStatus(String(row.status))) {
    return {
      success: false,
      error: 'A negativação Serasa / recuperação só pode ser acionada para parcelas vencidas (OVERDUE).',
    };
  }
  if (row.dunning_id) {
    return {
      success: false,
      error: `Negativação/recuperação já solicitada anteriormente (protocolo Asaas: ${row.dunning_id}).`,
    };
  }

  const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, any>;
  const holder = (meta.smartHolderAddress && typeof meta.smartHolderAddress === 'object'
    ? meta.smartHolderAddress
    : {}) as Record<string, any>;

  const cpfDigits = onlyDigits(row.patient_cpf || holder.cpfCnpj);
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    return {
      success: false,
      error: 'CPF/CNPJ do pagador ausente para acionar negativação no Serasa.',
    };
  }

  const dunning = await requestAsaasPaymentDunning({
    asaasPaymentId: String(row.asaas_payment_id),
    type: params.type,
    description: `Parcela ${row.cycle_number}/${row.total_cycles} em atraso — ${String(row.descricao)} (Termo assinado eletronicamente)`,
    customerName: String(row.patient_nome),
    customerCpfCnpj: cpfDigits,
    customerPrimaryPhone: String(row.patient_celular || holder.phone || ''),
    customerPostalCode: String(holder.postalCode || '01001000'),
    customerAddress: String(holder.address || 'Endereço informado na contratação'),
    customerAddressNumber: String(holder.addressNumber || 'S/N'),
    customerProvince: String(holder.province || 'Centro'),
  });

  await sql`
    UPDATE card_smart_installment_cycles
    SET
      status = 'DUNNING_REQUESTED',
      dunning_id = ${dunning.id},
      dunning_status = ${dunning.status || 'PENDING'},
      dunning_type = ${params.type},
      dunning_requested_at = NOW(),
      updated_at = NOW()
    WHERE id = ${params.cycleId}::uuid
  `;

  await recalculateSmartLinkAggregate(String(row.card_link_id));
  return { success: true, dunning };
}

export async function triggerSmartCycleAnticipation(params: {
  cycleId: string;
  actor: SessionPayload;
}) {
  await ensureSmartInstallmentSchema();
  const rows = await sql`
    SELECT * FROM card_smart_installment_cycles WHERE id = ${params.cycleId}::uuid LIMIT 1
  `;
  const row = rows[0];
  if (!row) return { success: false, error: 'Parcela não encontrada.' };
  if (!row.asaas_payment_id) {
    return { success: false, error: 'Parcela ainda não faturada no Asaas.' };
  }
  if (!isCyclePaidStatus(String(row.status))) {
    return {
      success: false,
      error: 'Só é possível antecipar no Asaas parcelas já capturadas/confirmadas no cartão.',
    };
  }
  if (row.anticipation_id) {
    return { success: false, error: `Antecipação já solicitada (${row.anticipation_id}).` };
  }

  const ant = await requestAsaasCycleAnticipation(String(row.asaas_payment_id));
  await sql`
    UPDATE card_smart_installment_cycles
    SET
      anticipation_id = ${ant.id},
      anticipation_status = ${ant.status || 'PENDING'},
      updated_at = NOW()
    WHERE id = ${params.cycleId}::uuid
  `;
  return { success: true, anticipation: ant };
}

export async function markSmartCyclePayoutCompleted(params: {
  cycleId: string;
  actor: SessionPayload;
  note?: string;
}) {
  await ensureSmartInstallmentSchema();
  const rows = await sql`
    SELECT * FROM card_smart_installment_cycles WHERE id = ${params.cycleId}::uuid LIMIT 1
  `;
  const row = rows[0];
  if (!row) return { success: false, error: 'Parcela não encontrada.' };
  if (!isCyclePaidStatus(String(row.status))) {
    return { success: false, error: 'Só é possível concluir repasse PIX de parcelas já pagas.' };
  }

  const cleanNote = params.note?.trim() || `Repasse PIX da parcela ${row.cycle_number}/${row.total_cycles} confirmado por ${params.actor.name}.`;
  await sql`
    UPDATE card_smart_installment_cycles
    SET
      payout_status = 'PAID_OUT',
      payout_paid_at = NOW(),
      payout_note = ${cleanNote},
      updated_at = NOW()
    WHERE id = ${params.cycleId}::uuid
  `;
  await recalculateSmartLinkAggregate(String(row.card_link_id));
  return { success: true };
}
