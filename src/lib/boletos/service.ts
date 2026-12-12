// src/lib/boletos/service.ts
// Serviço de domínio para Boleto Parcelado sem Garantia + Venda / Antecipação de Boletos

import { randomBytes } from 'node:crypto';
import { sql } from '@/lib/benavera-db';
import {
  dispatchEmail,
  getBaseUrl,
  resolveNewFinancingAlertEmails,
} from '@/lib/email-engine';
import { createNotification } from '@/lib/application-service';
import {
  addDaysIso,
  buildBoletoPublicUrl,
  buildBoletoWhatsAppUrl,
  calculateAnticipationQuote,
  generateInstallmentSchedule,
  getRecourseModeLabel,
  normalizeBoletoProvider,
  normalizeRecourseMode,
  todayIsoDateOnly,
  type BoletoProvider,
  type BoletoSettingsDTO,
  type RecourseMode,
} from './pricing';
import {
  checkInstallmentProviderStatus,
  issueBankSlipForInstallment,
  resolveConfiguredBoletoProvider,
} from './providers';

const DEFAULT_BOLETO_SETTINGS: BoletoSettingsDTO = {
  active_provider: 'mercadopago',
  max_installments: 24,
  default_monthly_interest_percent: 0,
  anticipation_enabled: true,
  anticipation_monthly_rate_percent: 3.49,
  anticipation_min_discount_percent: 3.0,
  anticipation_fixed_fee_brl: 0,
  anticipation_recourse_mode: 'WITH_RECOURSE',
  anticipation_min_days_to_due: 5,
  anticipation_allow_overdue: false,
  anticipation_sla_label: 'PIX na conta em até 1 dia útil após aprovação',
  updated_at: null,
};

function fmtBrl(v: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function escapeHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function generateCode(prefix = ''): string {
  return `${prefix}${randomBytes(7).toString('hex')}`;
}

function generateProtocol(): string {
  const now = new Date();
  const y = now.getUTCFullYear();
  const rand = randomBytes(3).toString('hex').toUpperCase();
  return `BOL-${y}-${rand}`;
}

function normalizeDateColumn(raw: unknown): string {
  if (!raw) return '';
  if (raw instanceof Date) {
    return raw.toISOString().slice(0, 10);
  }
  return String(raw).slice(0, 10);
}

// ── Configurações Globais ────────────────────────────────────────────────────

export async function getBoletoSettings(): Promise<BoletoSettingsDTO> {
  try {
    const rows = await sql`SELECT * FROM boleto_settings WHERE id = 1 LIMIT 1`;
    const r = rows[0];
    if (!r) return DEFAULT_BOLETO_SETTINGS;
    return {
      active_provider: normalizeBoletoProvider(r.active_provider),
      max_installments: Math.max(2, Math.min(24, Number(r.max_installments || 24))),
      default_monthly_interest_percent: Math.max(0, Number(r.default_monthly_interest_percent ?? 0)),
      anticipation_enabled: Boolean(r.anticipation_enabled ?? true),
      anticipation_monthly_rate_percent: Math.max(0, Number(r.anticipation_monthly_rate_percent ?? 3.49)),
      anticipation_min_discount_percent: Math.max(0, Number(r.anticipation_min_discount_percent ?? 3.0)),
      anticipation_fixed_fee_brl: Math.max(0, Number(r.anticipation_fixed_fee_brl ?? 0)),
      anticipation_recourse_mode: normalizeRecourseMode(r.anticipation_recourse_mode),
      anticipation_min_days_to_due: Math.max(0, Number(r.anticipation_min_days_to_due ?? 5)),
      anticipation_allow_overdue: Boolean(r.anticipation_allow_overdue ?? false),
      anticipation_sla_label: String(
        r.anticipation_sla_label || DEFAULT_BOLETO_SETTINGS.anticipation_sla_label
      ),
      updated_at: r.updated_at ? String(r.updated_at) : null,
    };
  } catch (err) {
    console.warn('[Boletos] Falha ao ler boleto_settings, usando defaults:', err);
    return DEFAULT_BOLETO_SETTINGS;
  }
}

export async function updateBoletoSettings(
  patch: Partial<BoletoSettingsDTO>,
  updatedByUserId?: string | null
): Promise<BoletoSettingsDTO> {
  const cur = await getBoletoSettings();
  const nextProvider = patch.active_provider
    ? normalizeBoletoProvider(patch.active_provider)
    : cur.active_provider;
  const nextMaxInst = Math.max(2, Math.min(24, Math.round(Number(patch.max_installments ?? cur.max_installments))));
  const nextDefaultInterest = Math.max(
    0,
    Math.min(15, Number(patch.default_monthly_interest_percent ?? cur.default_monthly_interest_percent))
  );
  const nextAntEnabled =
    typeof patch.anticipation_enabled === 'boolean' ? patch.anticipation_enabled : cur.anticipation_enabled;
  const nextAntRate = Math.max(
    0,
    Math.min(25, Number(patch.anticipation_monthly_rate_percent ?? cur.anticipation_monthly_rate_percent))
  );
  const nextAntMin = Math.max(
    0,
    Math.min(40, Number(patch.anticipation_min_discount_percent ?? cur.anticipation_min_discount_percent))
  );
  const nextAntFixed = Math.max(
    0,
    Math.min(500, Number(patch.anticipation_fixed_fee_brl ?? cur.anticipation_fixed_fee_brl))
  );
  const nextRecourse = patch.anticipation_recourse_mode
    ? normalizeRecourseMode(patch.anticipation_recourse_mode)
    : cur.anticipation_recourse_mode;
  const nextMinDays = Math.max(
    0,
    Math.min(90, Math.round(Number(patch.anticipation_min_days_to_due ?? cur.anticipation_min_days_to_due)))
  );
  const nextAllowOverdue =
    typeof patch.anticipation_allow_overdue === 'boolean'
      ? patch.anticipation_allow_overdue
      : cur.anticipation_allow_overdue;
  const nextSla = String(patch.anticipation_sla_label ?? cur.anticipation_sla_label).trim().slice(0, 160) || cur.anticipation_sla_label;

  await sql`
    INSERT INTO boleto_settings (
      id, active_provider, max_installments, default_monthly_interest_percent,
      anticipation_enabled, anticipation_monthly_rate_percent, anticipation_min_discount_percent,
      anticipation_fixed_fee_brl, anticipation_recourse_mode, anticipation_min_days_to_due,
      anticipation_allow_overdue, anticipation_sla_label, updated_by, updated_at
    ) VALUES (
      1, ${nextProvider}, ${nextMaxInst}, ${nextDefaultInterest},
      ${nextAntEnabled}, ${nextAntRate}, ${nextAntMin},
      ${nextAntFixed}, ${nextRecourse}, ${nextMinDays},
      ${nextAllowOverdue}, ${nextSla}, ${updatedByUserId || null}::uuid, NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      active_provider = EXCLUDED.active_provider,
      max_installments = EXCLUDED.max_installments,
      default_monthly_interest_percent = EXCLUDED.default_monthly_interest_percent,
      anticipation_enabled = EXCLUDED.anticipation_enabled,
      anticipation_monthly_rate_percent = EXCLUDED.anticipation_monthly_rate_percent,
      anticipation_min_discount_percent = EXCLUDED.anticipation_min_discount_percent,
      anticipation_fixed_fee_brl = EXCLUDED.anticipation_fixed_fee_brl,
      anticipation_recourse_mode = EXCLUDED.anticipation_recourse_mode,
      anticipation_min_days_to_due = EXCLUDED.anticipation_min_days_to_due,
      anticipation_allow_overdue = EXCLUDED.anticipation_allow_overdue,
      anticipation_sla_label = EXCLUDED.anticipation_sla_label,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
  `;

  return getBoletoSettings();
}

// ── Emissão de Carnê (Boleto Parcelado sem Garantia) ─────────────────────────

export interface CreateBoletoPlanInput {
  clinicId: string;
  createdByUserId?: string | null;
  patientId?: string | null;
  applicationId?: string | null;
  patientNome: string;
  patientCpf: string;
  patientEmail?: string | null;
  patientCelular?: string | null;
  patientCep?: string | null;
  patientLogradouro?: string | null;
  patientNumero?: string | null;
  patientBairro?: string | null;
  patientCidade?: string | null;
  patientEstado?: string | null;
  descricao: string;
  valorTratamento: number;
  valorEntrada?: number;
  installmentsCount: number;
  monthlyInterestPercent?: number;
  firstDueDate?: string;
  unsecuredRiskAccepted: boolean;
  providerOverride?: BoletoProvider;
}

export async function createBoletoPlan(input: CreateBoletoPlanInput) {
  if (!input.unsecuredRiskAccepted) {
    throw new Error(
      'É necessário confirmar ciência de que o Boleto Parcelado é emitido sem garantia bancária.'
    );
  }

  const settings = await getBoletoSettings();
  const activeProvider = resolveConfiguredBoletoProvider(
    input.providerOverride || settings.active_provider
  );

  const patientNome = String(input.patientNome || '').trim();
  if (patientNome.length < 3) {
    throw new Error('Informe o nome completo do paciente.');
  }

  const cpfDigits = String(input.patientCpf || '').replace(/\D/g, '');
  if (cpfDigits.length !== 11 && cpfDigits.length !== 14) {
    throw new Error('Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido do paciente.');
  }

  const descricao = String(input.descricao || '').trim();
  if (descricao.length < 3) {
    throw new Error('Informe a descrição do procedimento/tratamento.');
  }

  const valorTratamento = Number(input.valorTratamento);
  if (!Number.isFinite(valorTratamento) || valorTratamento < 100 || valorTratamento > 250000) {
    throw new Error('Informe um valor total entre R$ 100,00 e R$ 250.000,00.');
  }

  const valorEntrada = Math.max(0, Number(input.valorEntrada || 0));
  if (valorEntrada >= valorTratamento) {
    throw new Error('A entrada não pode ser maior ou igual ao valor total do tratamento.');
  }

  const installmentsCount = Math.max(
    2,
    Math.min(settings.max_installments, Math.round(Number(input.installmentsCount || 6)))
  );

  const firstDueDate =
    input.firstDueDate && /^\d{4}-\d{2}-\d{2}$/.test(input.firstDueDate)
      ? input.firstDueDate
      : addDaysIso(todayIsoDateOnly(), 30);

  const clinicRows = await sql`
    SELECT id, nome_fantasia, ativo FROM clinics WHERE id = ${input.clinicId}::uuid LIMIT 1
  `;
  const clinic = clinicRows[0];
  if (!clinic || !clinic.ativo) {
    throw new Error('Clínica não encontrada ou inativa.');
  }

  const schedule = generateInstallmentSchedule({
    valorTratamento,
    valorEntrada,
    installmentsCount,
    monthlyInterestPercent:
      input.monthlyInterestPercent ?? settings.default_monthly_interest_percent,
    firstDueDate,
  });

  if (schedule.installments.length === 0 || schedule.valorFinanciado < 50) {
    throw new Error('O saldo parcelado no boleto precisa ser de no mínimo R$ 50,00.');
  }

  const code = generateCode();
  const protocol = generateProtocol();

  const planRows = await sql`
    INSERT INTO boleto_plans (
      code, protocol, clinic_id, patient_id, application_id, created_by_user_id,
      provider, guarantee_type,
      patient_nome, patient_cpf, patient_email, patient_celular,
      patient_cep, patient_logradouro, patient_numero, patient_bairro, patient_cidade, patient_estado,
      descricao, valor_tratamento, valor_entrada, valor_financiado, valor_total_parcelas,
      installments_count, monthly_interest_percent, first_due_date, status,
      unsecured_risk_accepted, unsecured_risk_accepted_at, metadata
    ) VALUES (
      ${code}, ${protocol}, ${input.clinicId}::uuid, ${input.patientId || null}::uuid,
      ${input.applicationId || null}::uuid, ${input.createdByUserId || null}::uuid,
      ${activeProvider}, 'UNSECURED',
      ${patientNome}, ${cpfDigits}, ${input.patientEmail ? input.patientEmail.trim().toLowerCase() : null},
      ${input.patientCelular || null},
      ${input.patientCep ? String(input.patientCep).replace(/\D/g, '') : null},
      ${input.patientLogradouro?.trim() || null},
      ${input.patientNumero?.trim() || null},
      ${input.patientBairro?.trim() || null},
      ${input.patientCidade?.trim() || null},
      ${input.patientEstado ? input.patientEstado.trim().toUpperCase().slice(0, 2) : null},
      ${descricao}, ${schedule.valorTratamento}, ${schedule.valorEntrada},
      ${schedule.valorFinanciado}, ${schedule.valorTotalParcelas},
      ${schedule.installmentsCount}, ${schedule.monthlyInterestPercent},
      ${firstDueDate}::date, 'ACTIVE',
      TRUE, NOW(), '{}'::jsonb
    )
    RETURNING *
  `;
  const plan = planRows[0];

  const insertedInstallments: Array<Record<string, unknown>> = [];
  let slipWarning: string | null = null;
  let asaasCustomerId: string | null = null;

  for (const inst of schedule.installments) {
    const extRef = `bvbol_${code}_p${inst.installmentNumber}`;
    let slipProvider: BoletoProvider = 'manual';
    let providerPaymentId: string | null = null;
    let digitableLine: string | null = null;
    let barcode: string | null = null;
    let pdfUrl: string | null = null;
    let expiresAt: string | null = null;

    // Emissão bancária automática:
    // - Asaas: emite cada parcela (até 12 automaticamente na criação; demais sob demanda para manter latência rápida)
    // - Mercado Pago: emite a 1ª parcela imediatamente (bolbradesco tem limite de 30 dias de vencimento); demais sob demanda em 1 clique
    const shouldIssueNow =
      (activeProvider === 'asaas' && inst.installmentNumber <= 12) ||
      (activeProvider === 'mercadopago' && inst.installmentNumber === 1);

    if (shouldIssueNow) {
      try {
        const slip = await issueBankSlipForInstallment(activeProvider, {
          externalReference: extRef,
          amount: inst.amount,
          dueDate: inst.dueDate,
          description: `${descricao} — Parcela ${inst.installmentNumber}/${schedule.installmentsCount} (${protocol})`,
          patientNome,
          patientCpf: cpfDigits,
          patientEmail: input.patientEmail,
          patientCelular: input.patientCelular,
          patientAddress: {
            cep: input.patientCep,
            logradouro: input.patientLogradouro,
            numero: input.patientNumero,
            bairro: input.patientBairro,
            cidade: input.patientCidade,
            estado: input.patientEstado,
          },
          providerCustomerId: asaasCustomerId,
        });
        slipProvider = slip.provider;
        providerPaymentId = slip.providerPaymentId;
        digitableLine = slip.digitableLine;
        barcode = slip.barcode;
        pdfUrl = slip.pdfUrl;
        expiresAt = slip.expiresAt;
        if (slip.providerCustomerId) asaasCustomerId = slip.providerCustomerId;
        if (slip.warning && !slipWarning) slipWarning = slip.warning;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Erro na emissão bancária';
        console.warn(`[Boletos] Falha na emissão bancária parcela ${inst.installmentNumber}:`, msg);
        if (!slipWarning) {
          slipWarning = `Carnê criado com sucesso, mas a emissão bancária automática da parcela ${inst.installmentNumber} retornou: ${msg}. Você pode tentar emitir novamente em 1 clique.`;
        }
      }
    }

    const row = await sql`
      INSERT INTO boleto_installments (
        plan_id, clinic_id, installment_number, due_date, amount, status,
        provider, provider_payment_id, external_reference,
        digitable_line, barcode, pdf_url, bank_slip_expires_at
      ) VALUES (
        ${plan.id}::uuid, ${input.clinicId}::uuid, ${inst.installmentNumber},
        ${inst.dueDate}::date, ${inst.amount}, 'PENDING',
        ${slipProvider}, ${providerPaymentId}, ${extRef},
        ${digitableLine}, ${barcode}, ${pdfUrl},
        ${expiresAt ? new Date(expiresAt) : null}
      )
      RETURNING *
    `;
    insertedInstallments.push(row[0]);
  }

  if (asaasCustomerId) {
    await sql`
      UPDATE boleto_plans SET provider_customer_id = ${asaasCustomerId}, updated_at = NOW()
      WHERE id = ${plan.id}::uuid
    `;
  }

  const baseUrl = getBaseUrl();
  const publicUrl = buildBoletoPublicUrl(code, baseUrl);
  const whatsappUrl = buildBoletoWhatsAppUrl({
    phone: input.patientCelular,
    patientName: patientNome,
    clinicName: String(clinic.nome_fantasia || 'Clínica'),
    descricao,
    installmentsCount: schedule.installmentsCount,
    installmentAmount: schedule.installmentAmount,
    publicUrl,
  });

  return {
    plan,
    installments: insertedInstallments,
    schedule,
    publicUrl,
    whatsappUrl,
    slipWarning,
  };
}

// ── Emissão sob demanda de boleto bancário para 1 parcela ────────────────────

export async function issueInstallmentBankSlip(installmentId: string, clinicIdFilter?: string | null) {
  const rows = await sql`
    SELECT bi.*, bp.patient_nome, bp.patient_cpf, bp.patient_email, bp.patient_celular,
           bp.patient_cep, bp.patient_logradouro, bp.patient_numero, bp.patient_bairro,
           bp.patient_cidade, bp.patient_estado, bp.descricao, bp.protocol,
           bp.installments_count, bp.provider AS plan_provider, bp.provider_customer_id
    FROM boleto_installments bi
    JOIN boleto_plans bp ON bp.id = bi.plan_id
    WHERE bi.id = ${installmentId}::uuid
      AND (${clinicIdFilter || null}::uuid IS NULL OR bi.clinic_id = ${clinicIdFilter || null}::uuid)
    LIMIT 1
  `;
  const row = rows[0];
  if (!row) throw new Error('Parcela não encontrada.');
  if (row.status === 'PAID' || row.status === 'CANCELLED') {
    throw new Error('Não é possível emitir boleto para uma parcela paga ou cancelada.');
  }

  const settings = await getBoletoSettings();
  const provider = resolveConfiguredBoletoProvider(
    normalizeBoletoProvider(row.plan_provider || settings.active_provider)
  );
  if (provider === 'manual') {
    throw new Error(
      'Nenhuma intermediadora bancária de boleto está configurada (configure Mercado Pago ou Asaas em /admin/boletos).'
    );
  }

  const extRef = String(row.external_reference || `bvbol_${row.plan_id}_p${row.installment_number}`);
  const slip = await issueBankSlipForInstallment(provider, {
    externalReference: extRef,
    amount: Number(row.amount),
    dueDate: normalizeDateColumn(row.due_date),
    description: `${row.descricao} — Parcela ${row.installment_number}/${row.installments_count} (${row.protocol})`,
    patientNome: String(row.patient_nome),
    patientCpf: String(row.patient_cpf),
    patientEmail: row.patient_email ? String(row.patient_email) : null,
    patientCelular: row.patient_celular ? String(row.patient_celular) : null,
    patientAddress: {
      cep: row.patient_cep ? String(row.patient_cep) : null,
      logradouro: row.patient_logradouro ? String(row.patient_logradouro) : null,
      numero: row.patient_numero ? String(row.patient_numero) : null,
      bairro: row.patient_bairro ? String(row.patient_bairro) : null,
      cidade: row.patient_cidade ? String(row.patient_cidade) : null,
      estado: row.patient_estado ? String(row.patient_estado) : null,
    },
    providerCustomerId: row.provider_customer_id ? String(row.provider_customer_id) : null,
  });

  if (slip.warning && !slip.providerPaymentId) {
    throw new Error(slip.warning);
  }

  const updated = await sql`
    UPDATE boleto_installments
    SET provider = ${slip.provider},
        provider_payment_id = ${slip.providerPaymentId},
        digitable_line = ${slip.digitableLine},
        barcode = ${slip.barcode},
        pdf_url = ${slip.pdfUrl},
        bank_slip_expires_at = ${slip.expiresAt ? new Date(slip.expiresAt) : null},
        updated_at = NOW()
    WHERE id = ${installmentId}::uuid
    RETURNING *
  `;

  if (slip.providerCustomerId && !row.provider_customer_id) {
    await sql`
      UPDATE boleto_plans SET provider_customer_id = ${slip.providerCustomerId}, updated_at = NOW()
      WHERE id = ${row.plan_id}::uuid
    `;
  }

  return updated[0];
}

// ── Recálculo do status agregado do carnê ────────────────────────────────────

export async function refreshBoletoPlanStatus(planId: string) {
  const rows = await sql`
    SELECT status, anticipation_status FROM boleto_installments WHERE plan_id = ${planId}::uuid
  `;
  if (rows.length === 0) return;

  const allCancelled = rows.every(r => r.status === 'CANCELLED');
  const activeRows = rows.filter(r => r.status !== 'CANCELLED');
  const allPaid = activeRows.length > 0 && activeRows.every(r => r.status === 'PAID');
  const allAnticipatedOrPaid =
    activeRows.length > 0 &&
    activeRows.every(r => r.status === 'PAID' || r.anticipation_status === 'ANTICIPATED');

  const nextStatus = allCancelled
    ? 'CANCELLED'
    : allPaid
      ? 'PAID_OFF'
      : allAnticipatedOrPaid
        ? 'ANTICIPATED'
        : 'ACTIVE';

  await sql`
    UPDATE boleto_plans SET status = ${nextStatus}, updated_at = NOW()
    WHERE id = ${planId}::uuid
  `;
}

// ── Baixa / Pagamento de Parcela (Manual ou Webhook) ─────────────────────────

export async function markInstallmentPaid(params: {
  installmentId?: string;
  externalReference?: string;
  providerPaymentId?: string;
  paidAmount?: number | null;
  clinicIdFilter?: string | null;
}) {
  const rows = params.installmentId
    ? await sql`
        SELECT bi.*, bp.protocol, bp.patient_nome, bp.clinic_id
        FROM boleto_installments bi
        JOIN boleto_plans bp ON bp.id = bi.plan_id
        WHERE bi.id = ${params.installmentId}::uuid
          AND (${params.clinicIdFilter || null}::uuid IS NULL OR bi.clinic_id = ${params.clinicIdFilter || null}::uuid)
        LIMIT 1
      `
    : params.externalReference
      ? await sql`
          SELECT bi.*, bp.protocol, bp.patient_nome, bp.clinic_id
          FROM boleto_installments bi
          JOIN boleto_plans bp ON bp.id = bi.plan_id
          WHERE bi.external_reference = ${params.externalReference}
          LIMIT 1
        `
      : params.providerPaymentId
        ? await sql`
            SELECT bi.*, bp.protocol, bp.patient_nome, bp.clinic_id
            FROM boleto_installments bi
            JOIN boleto_plans bp ON bp.id = bi.plan_id
            WHERE bi.provider_payment_id = ${params.providerPaymentId}
            LIMIT 1
          `
        : [];

  const inst = rows[0];
  if (!inst) return { updated: false, reason: 'not_found' };
  if (inst.status === 'PAID') return { updated: false, reason: 'already_paid', installment: inst };

  const paidToBuyer = inst.anticipation_status === 'ANTICIPATED';
  const finalAmount =
    params.paidAmount && Number(params.paidAmount) > 0 ? Number(params.paidAmount) : Number(inst.amount);

  const updatedRows = await sql`
    UPDATE boleto_installments
    SET status = 'PAID',
        paid_at = NOW(),
        paid_amount = ${finalAmount},
        paid_to_buyer = ${paidToBuyer},
        updated_at = NOW()
    WHERE id = ${inst.id}::uuid
    RETURNING *
  `;

  await refreshBoletoPlanStatus(String(inst.plan_id));

  try {
    const clinicUsers = await sql`
      SELECT id FROM users
      WHERE clinic_id = ${inst.clinic_id}::uuid AND ativo = TRUE
      LIMIT 5
    `;
    for (const u of clinicUsers) {
      await createNotification({
        userId: String(u.id),
        tipo: 'BOLETO_PAID',
        titulo: `Boleto pago — Parcela ${inst.installment_number} (${inst.protocol})`,
        mensagem: paidToBuyer
          ? `${inst.patient_nome} pagou a parcela ${inst.installment_number} (${fmtBrl(finalAmount)}), já liquidada antecipadamente via venda de boletos.`
          : `${inst.patient_nome} pagou a parcela ${inst.installment_number} no valor de ${fmtBrl(finalAmount)}.`,
      });
    }
  } catch (err) {
    console.warn('[Boletos] Falha ao notificar pagamento de parcela:', err);
  }

  return { updated: true, installment: updatedRows[0] };
}

export async function syncBoletoPlanWithProvider(planId: string, clinicIdFilter?: string | null) {
  const installments = await sql`
    SELECT id, provider, provider_payment_id, status
    FROM boleto_installments
    WHERE plan_id = ${planId}::uuid
      AND (${clinicIdFilter || null}::uuid IS NULL OR clinic_id = ${clinicIdFilter || null}::uuid)
      AND status IN ('PENDING', 'OVERDUE')
      AND provider_payment_id IS NOT NULL
  `;

  let paidUpdates = 0;
  for (const inst of installments) {
    const check = await checkInstallmentProviderStatus({
      provider: normalizeBoletoProvider(inst.provider),
      providerPaymentId: String(inst.provider_payment_id),
    });
    if (check.paid) {
      const res = await markInstallmentPaid({
        installmentId: String(inst.id),
        paidAmount: check.paidAmount,
      });
      if (res.updated) paidUpdates++;
    } else if (check.status === 'OVERDUE' && inst.status !== 'OVERDUE') {
      await sql`
        UPDATE boleto_installments SET status = 'OVERDUE', updated_at = NOW()
        WHERE id = ${inst.id}::uuid
      `;
    }
  }

  return { checked: installments.length, paidUpdates };
}

export async function cancelBoletoPlan(planId: string, clinicIdFilter?: string | null) {
  const planRows = await sql`
    SELECT * FROM boleto_plans
    WHERE id = ${planId}::uuid
      AND (${clinicIdFilter || null}::uuid IS NULL OR clinic_id = ${clinicIdFilter || null}::uuid)
    LIMIT 1
  `;
  const plan = planRows[0];
  if (!plan) throw new Error('Carnê não encontrado.');

  const blockedRows = await sql`
    SELECT COUNT(*)::int AS cnt FROM boleto_installments
    WHERE plan_id = ${planId}::uuid
      AND (status = 'PAID' OR anticipation_status IN ('REQUESTED', 'APPROVED', 'ANTICIPATED'))
  `;
  if (Number(blockedRows[0]?.cnt || 0) > 0) {
    throw new Error(
      'Não é possível cancelar este carnê porque já existem parcelas pagas ou em processo/concluídas de venda antecipada.'
    );
  }

  await sql`
    UPDATE boleto_installments SET status = 'CANCELLED', updated_at = NOW()
    WHERE plan_id = ${planId}::uuid AND status != 'PAID'
  `;
  await sql`
    UPDATE boleto_plans SET status = 'CANCELLED', updated_at = NOW()
    WHERE id = ${planId}::uuid
  `;
  return { cancelled: true };
}

// ── Venda / Antecipação de Boletos para Receber Adiantado ────────────────────

export interface CreateBoletoAnticipationInput {
  planId: string;
  clinicId: string;
  requestedByUserId?: string | null;
  installmentIds?: string[]; // se vazio/omitido, seleciona todas as parcelas elegíveis do carnê
  pixKeyType?: string | null;
  pixKey: string;
  clinicNotes?: string | null;
  termsAccepted: boolean;
  acceptedIp?: string | null;
}

export async function createBoletoAnticipation(input: CreateBoletoAnticipationInput) {
  if (!input.termsAccepted) {
    throw new Error('É obrigatório aceitar o Termo de Cessão de Crédito / Venda de Boletos.');
  }

  const pixKey = String(input.pixKey || '').trim();
  if (pixKey.length < 4) {
    throw new Error('Informe a chave PIX da clínica para receber o valor adiantado.');
  }

  const settings = await getBoletoSettings();
  if (!settings.anticipation_enabled) {
    throw new Error('A venda/antecipação de boletos está temporariamente indisponível.');
  }

  const planRows = await sql`
    SELECT bp.*, c.nome_fantasia AS clinic_nome, c.cnpj AS clinic_cnpj, c.email_financeiro, c.email AS clinic_email
    FROM boleto_plans bp
    JOIN clinics c ON c.id = bp.clinic_id
    WHERE bp.id = ${input.planId}::uuid AND bp.clinic_id = ${input.clinicId}::uuid
    LIMIT 1
  `;
  const plan = planRows[0];
  if (!plan) throw new Error('Carnê de boleto parcelado não encontrado.');
  if (plan.status === 'CANCELLED') {
    throw new Error('Não é possível vender boletos de um carnê cancelado.');
  }

  const allInstallments = await sql`
    SELECT * FROM boleto_installments
    WHERE plan_id = ${input.planId}::uuid
    ORDER BY installment_number ASC
  `;

  const requestedIds = Array.isArray(input.installmentIds) && input.installmentIds.length > 0
    ? new Set(input.installmentIds.map(String))
    : null;

  const selected = allInstallments
    .filter(r => !requestedIds || requestedIds.has(String(r.id)))
    .map(r => ({
      id: String(r.id),
      installmentNumber: Number(r.installment_number),
      dueDate: normalizeDateColumn(r.due_date),
      amount: Number(r.amount),
      status: String(r.status),
      anticipationStatus: String(r.anticipation_status || 'NONE'),
    }));

  const quote = calculateAnticipationQuote({
    installments: selected,
    settings,
  });

  if (!quote.eligible || quote.eligibleIds.length === 0) {
    throw new Error(quote.reason || 'Nenhuma parcela elegível para venda/antecipação.');
  }

  const code = generateCode('ANT');
  const inserted = await sql`
    INSERT INTO boleto_anticipations (
      code, plan_id, clinic_id, requested_by_user_id,
      status, recourse_mode, installment_ids, installments_count,
      face_value, monthly_rate_percent, discount_amount, fixed_fee_amount,
      net_advance_amount, average_days_to_due,
      pix_key_type, pix_key, clinic_notes,
      terms_accepted, terms_accepted_at, terms_accepted_ip, metadata
    ) VALUES (
      ${code}, ${input.planId}::uuid, ${input.clinicId}::uuid, ${input.requestedByUserId || null}::uuid,
      'REQUESTED', ${quote.recourseMode}, ${JSON.stringify(quote.eligibleIds)}::jsonb, ${quote.installmentsCount},
      ${quote.faceValue}, ${quote.monthlyRatePercent}, ${quote.discountAmount}, ${quote.fixedFeeAmount},
      ${quote.netAdvanceAmount}, ${quote.averageDaysToDue},
      ${(input.pixKeyType || 'CNPJ').trim().slice(0, 30)}, ${pixKey.slice(0, 160)},
      ${input.clinicNotes ? String(input.clinicNotes).trim().slice(0, 800) : null},
      TRUE, NOW(), ${input.acceptedIp ? String(input.acceptedIp).slice(0, 80) : null},
      ${JSON.stringify({ breakdown: quote.breakdown, effectiveDiscountPercent: quote.effectiveDiscountPercent })}::jsonb
    )
    RETURNING *
  `;
  const anticipation = inserted[0];

  // Trava as parcelas selecionadas para impedir venda duplicada
  for (const instId of quote.eligibleIds) {
    await sql`
      UPDATE boleto_installments
      SET anticipation_id = ${anticipation.id}::uuid,
          anticipation_status = 'REQUESTED',
          updated_at = NOW()
      WHERE id = ${instId}::uuid AND anticipation_status = 'NONE'
    `;
  }

  // Notificação interna + E-mail de alerta para diretoria/admin Benavera
  try {
    const staff = await sql`
      SELECT id FROM users
      WHERE role IN ('BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO', 'BENAVERA_ANALYST') AND ativo = TRUE
      LIMIT 10
    `;
    for (const s of staff) {
      await createNotification({
        userId: String(s.id),
        tipo: 'BOLETO_ANTICIPATION_REQUESTED',
        titulo: `Nova venda de boletos (${code}) — ${plan.clinic_nome}`,
        mensagem: `${plan.clinic_nome} solicitou vender ${quote.installmentsCount} boleto(s) (${fmtBrl(quote.faceValue)}) de ${plan.patient_nome} para receber ${fmtBrl(quote.netAdvanceAmount)} adiantado via PIX.`,
      });
    }

    const alertEmails = await resolveNewFinancingAlertEmails();
    const adminUrl = `${getBaseUrl()}/admin/boletos`;
    for (const email of alertEmails) {
      await dispatchEmail({
        to: email,
        recipientType: 'ADMIN',
        category: 'ALERT',
        template: 'boleto_anticipation_requested',
        subject: `💰 Nova solicitação de venda de boletos (${fmtBrl(quote.netAdvanceAmount)}) — ${plan.clinic_nome}`,
        dedupeKey: `boleto_ant_req:${anticipation.id}:${email}`,
        html: `
          <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a">
            <h2 style="color:#1c1d4c;margin-bottom:8px">Nova venda / antecipação de boletos</h2>
            <p style="color:#475569">A clínica <strong>${escapeHtml(String(plan.clinic_nome))}</strong> solicitou vender <strong>${quote.installmentsCount} parcela(s)</strong> do carnê <strong>${escapeHtml(String(plan.protocol))}</strong> para receber adiantado.</p>
            <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:14px">
              <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;color:#64748b">Código</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;font-weight:700">${escapeHtml(code)}</td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;color:#64748b">Paciente</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;font-weight:700">${escapeHtml(String(plan.patient_nome))}</td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;color:#64748b">Valor de face dos boletos</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;font-weight:700">${fmtBrl(quote.faceValue)}</td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;color:#64748b">Deságio (${quote.monthlyRatePercent.toFixed(2)}% a.m. · ~${quote.averageDaysToDue}d)</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;color:#b45309;font-weight:700">- ${fmtBrl(quote.discountAmount + quote.fixedFeeAmount)}</td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;color:#64748b">Valor líquido a adiantar (PIX)</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;color:#047857;font-size:16px;font-weight:800">${fmtBrl(quote.netAdvanceAmount)}</td></tr>
              <tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;color:#64748b">Chave PIX da clínica</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;font-weight:700">${escapeHtml(pixKey)}</td></tr>
              <tr><td style="padding:8px;color:#64748b">Modalidade da cessão</td><td style="padding:8px">${escapeHtml(getRecourseModeLabel(quote.recourseMode))}</td></tr>
            </table>
            <p><a href="${adminUrl}" style="display:inline-block;padding:12px 20px;background:#4040ca;color:#fff;text-decoration:none;border-radius:8px;font-weight:700">Analisar e aprovar no painel Benavera →</a></p>
          </div>
        `,
      });
    }
  } catch (err) {
    console.warn('[Boletos] Falha ao disparar alerta de antecipação:', err);
  }

  return { anticipation, quote };
}

// ── Revisão / Contraproposta / Aprovação / Liquidação de Antecipação ─────────

export async function reviewBoletoAnticipation(params: {
  anticipationId: string;
  action: 'approve' | 'counter_offer' | 'accept_counter_offer' | 'mark_paid_out' | 'reject' | 'cancel';
  actorUserId?: string | null;
  actorIsStaff: boolean;
  actorClinicId?: string | null;
  overrideMonthlyRatePercent?: number;
  overrideRecourseMode?: RecourseMode;
  adminNotes?: string | null;
  rejectionReason?: string | null;
  settlementReference?: string | null;
}) {
  const rows = await sql`
    SELECT ba.*, bp.protocol, bp.patient_nome, c.nome_fantasia AS clinic_nome,
           COALESCE(c.email_financeiro, c.email) AS clinic_email
    FROM boleto_anticipations ba
    JOIN boleto_plans bp ON bp.id = ba.plan_id
    JOIN clinics c ON c.id = ba.clinic_id
    WHERE ba.id = ${params.anticipationId}::uuid
    LIMIT 1
  `;
  const ant = rows[0];
  if (!ant) throw new Error('Solicitação de venda de boletos não encontrada.');

  if (!params.actorIsStaff && String(ant.clinic_id) !== String(params.actorClinicId || '')) {
    throw new Error('Sem permissão para operar esta solicitação.');
  }

  const instIds: string[] = Array.isArray(ant.installment_ids)
    ? ant.installment_ids.map(String)
    : [];

  // 1. Clínica cancela enquanto ainda está em análise ou contraproposta
  if (params.action === 'cancel') {
    if (!['REQUESTED', 'COUNTER_OFFER'].includes(String(ant.status))) {
      throw new Error('Só é possível cancelar solicitações ainda em análise ou contraproposta.');
    }
    await sql`
      UPDATE boleto_anticipations
      SET status = 'CANCELLED', updated_at = NOW()
      WHERE id = ${ant.id}::uuid
    `;
    await sql`
      UPDATE boleto_installments
      SET anticipation_id = NULL, anticipation_status = 'NONE', updated_at = NOW()
      WHERE anticipation_id = ${ant.id}::uuid AND anticipation_status != 'ANTICIPATED'
    `;
    return { status: 'CANCELLED' };
  }

  // 2. Clínica aceita contraproposta enviada pela Benavera
  if (params.action === 'accept_counter_offer') {
    if (ant.status !== 'COUNTER_OFFER') {
      throw new Error('Esta solicitação não possui contraproposta pendente.');
    }
    await sql`
      UPDATE boleto_anticipations
      SET status = 'APPROVED', approved_at = COALESCE(approved_at, NOW()), updated_at = NOW()
      WHERE id = ${ant.id}::uuid
    `;
    await sql`
      UPDATE boleto_installments
      SET anticipation_status = 'APPROVED', updated_at = NOW()
      WHERE anticipation_id = ${ant.id}::uuid AND anticipation_status != 'ANTICIPATED'
    `;
    return { status: 'APPROVED' };
  }

  // A partir daqui, apenas staff Benavera
  if (!params.actorIsStaff) {
    throw new Error('Apenas a equipe Benavera pode executar esta ação.');
  }

  // 3. Contraproposta (recalcula taxa / valor líquido)
  if (params.action === 'counter_offer') {
    if (!['REQUESTED', 'COUNTER_OFFER', 'APPROVED'].includes(String(ant.status))) {
      throw new Error('Não é possível enviar contraproposta neste status.');
    }
    const settings = await getBoletoSettings();
    const lockedRows = await sql`
      SELECT * FROM boleto_installments
      WHERE anticipation_id = ${ant.id}::uuid
      ORDER BY installment_number ASC
    `;
    const quote = calculateAnticipationQuote({
      installments: lockedRows.map(r => ({
        id: String(r.id),
        installmentNumber: Number(r.installment_number),
        dueDate: normalizeDateColumn(r.due_date),
        amount: Number(r.amount),
        status: String(r.status),
        anticipationStatus: 'NONE', // já está travada nesta mesma solicitação
      })),
      settings: {
        ...settings,
        anticipation_allow_overdue: true,
        anticipation_min_days_to_due: 0,
        anticipation_recourse_mode: params.overrideRecourseMode || normalizeRecourseMode(ant.recourse_mode),
      },
      overrideMonthlyRatePercent: params.overrideMonthlyRatePercent ?? Number(ant.monthly_rate_percent),
    });

    if (!quote.eligible) {
      throw new Error(quote.reason || 'Não foi possível recalcular a contraproposta.');
    }

    await sql`
      UPDATE boleto_anticipations
      SET status = 'COUNTER_OFFER',
          recourse_mode = ${quote.recourseMode},
          monthly_rate_percent = ${quote.monthlyRatePercent},
          discount_amount = ${quote.discountAmount},
          fixed_fee_amount = ${quote.fixedFeeAmount},
          net_advance_amount = ${quote.netAdvanceAmount},
          admin_notes = ${params.adminNotes ? String(params.adminNotes).trim().slice(0, 1000) : ant.admin_notes},
          updated_at = NOW()
      WHERE id = ${ant.id}::uuid
    `;
    return { status: 'COUNTER_OFFER', quote };
  }

  // 4. Aprovar venda de boletos (pronto para envio do PIX)
  if (params.action === 'approve') {
    if (!['REQUESTED', 'COUNTER_OFFER'].includes(String(ant.status))) {
      throw new Error('Esta solicitação não pode ser aprovada no status atual.');
    }
    await sql`
      UPDATE boleto_anticipations
      SET status = 'APPROVED',
          approved_by_user_id = ${params.actorUserId || null}::uuid,
          approved_at = NOW(),
          admin_notes = ${params.adminNotes ? String(params.adminNotes).trim().slice(0, 1000) : ant.admin_notes},
          updated_at = NOW()
      WHERE id = ${ant.id}::uuid
    `;
    await sql`
      UPDATE boleto_installments
      SET anticipation_status = 'APPROVED', updated_at = NOW()
      WHERE anticipation_id = ${ant.id}::uuid AND anticipation_status != 'ANTICIPATED'
    `;
    return { status: 'APPROVED' };
  }

  // 5. Marcar como Pago / PIX Adiantado na Conta da Clínica
  if (params.action === 'mark_paid_out') {
    if (!['REQUESTED', 'APPROVED', 'COUNTER_OFFER'].includes(String(ant.status))) {
      throw new Error('Esta solicitação não pode ser liquidada no status atual.');
    }
    const ref = params.settlementReference
      ? String(params.settlementReference).trim().slice(0, 160)
      : `PIX-${ant.code}`;

    await sql`
      UPDATE boleto_anticipations
      SET status = 'PAID_OUT',
          approved_by_user_id = COALESCE(approved_by_user_id, ${params.actorUserId || null}::uuid),
          approved_at = COALESCE(approved_at, NOW()),
          settled_by_user_id = ${params.actorUserId || null}::uuid,
          settled_at = NOW(),
          settlement_reference = ${ref},
          admin_notes = ${params.adminNotes ? String(params.adminNotes).trim().slice(0, 1000) : ant.admin_notes},
          updated_at = NOW()
      WHERE id = ${ant.id}::uuid
    `;

    if (instIds.length > 0) {
      for (const id of instIds) {
        await sql`
          UPDATE boleto_installments
          SET anticipation_id = ${ant.id}::uuid,
              anticipation_status = 'ANTICIPATED',
              updated_at = NOW()
          WHERE id = ${id}::uuid
        `;
      }
    } else {
      await sql`
        UPDATE boleto_installments
        SET anticipation_status = 'ANTICIPATED', updated_at = NOW()
        WHERE anticipation_id = ${ant.id}::uuid
      `;
    }

    await refreshBoletoPlanStatus(String(ant.plan_id));

    // Notificar clínica (in-app + e-mail)
    try {
      const clinicUsers = await sql`
        SELECT id FROM users WHERE clinic_id = ${ant.clinic_id}::uuid AND ativo = TRUE LIMIT 5
      `;
      for (const u of clinicUsers) {
        await createNotification({
          userId: String(u.id),
          tipo: 'BOLETO_ANTICIPATION_PAID',
          titulo: `PIX adiantado enviado! (${ant.code})`,
          mensagem: `A venda de ${ant.installments_count} boleto(s) do carnê ${ant.protocol} foi liquidada. Valor líquido enviado via PIX: ${fmtBrl(Number(ant.net_advance_amount))} (ref. ${ref}).`,
        });
      }
      if (ant.clinic_email) {
        await dispatchEmail({
          to: String(ant.clinic_email),
          recipientName: String(ant.clinic_nome),
          recipientType: 'CLINIC',
          recipientId: String(ant.clinic_id),
          category: 'PAYOUT',
          template: 'boleto_anticipation_paid',
          subject: `✅ Adiantamento de boletos pago via PIX (${fmtBrl(Number(ant.net_advance_amount))}) — Benavera`,
          dedupeKey: `boleto_ant_paid:${ant.id}`,
          html: `
            <div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;color:#0f172a">
              <h2 style="color:#047857">Seu adiantamento de boletos foi pago!</h2>
              <p>A venda de <strong>${ant.installments_count} parcela(s)</strong> do carnê <strong>${escapeHtml(String(ant.protocol))}</strong> (${escapeHtml(String(ant.patient_nome))}) foi liquidada pela Benavera.</p>
              <p style="font-size:18px;font-weight:800;color:#047857">Valor enviado via PIX: ${fmtBrl(Number(ant.net_advance_amount))}</p>
              <p style="color:#475569;font-size:13px">Chave PIX: <strong>${escapeHtml(String(ant.pix_key || '—'))}</strong> · Referência: <strong>${escapeHtml(ref)}</strong></p>
            </div>
          `,
        });
      }
    } catch (err) {
      console.warn('[Boletos] Falha ao notificar clínica da liquidação:', err);
    }

    return { status: 'PAID_OUT', settlementReference: ref };
  }

  // 6. Recusar venda de boletos (destrava parcelas)
  if (params.action === 'reject') {
    if (ant.status === 'PAID_OUT') {
      throw new Error('Não é possível recusar uma antecipação já paga.');
    }
    const reason = String(params.rejectionReason || '').trim() || 'Não aprovado na análise de crédito dos recebíveis.';
    await sql`
      UPDATE boleto_anticipations
      SET status = 'REJECTED',
          rejection_reason = ${reason.slice(0, 600)},
          admin_notes = ${params.adminNotes ? String(params.adminNotes).trim().slice(0, 1000) : ant.admin_notes},
          updated_at = NOW()
      WHERE id = ${ant.id}::uuid
    `;
    await sql`
      UPDATE boleto_installments
      SET anticipation_id = NULL, anticipation_status = 'NONE', updated_at = NOW()
      WHERE anticipation_id = ${ant.id}::uuid AND anticipation_status != 'ANTICIPATED'
    `;
    return { status: 'REJECTED' };
  }

  throw new Error('Ação inválida.');
}
