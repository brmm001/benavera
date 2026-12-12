// lib/application-service.ts
// Serviço de solicitações de financiamento — regras de negócio e state machine

import { sql } from './benavera-db';
import type { ApplicationStatus, InternalDecision } from './benavera-db';
import { isBenaveraStaff, type SessionPayload } from './auth';
import { notifyApplicationStatusEmails, notifyNewFinancingAdminAlerts } from './email-reports';
import {
  FINANCING_CONSENT_VERSION,
  normalizeCreditModality,
  validateStage2ComplementaryPayload,
  type CreditModality,
  type Stage2FinancingData,
} from './financing-fields';
import {
  applyStage2OfferSelection,
  normalizeStage2Offer,
  resolveStage2OfferFromApp,
  type Stage2CreditOffer,
} from './stage2-offer';

// ── State Machine ────────────────────────────────────────────────────────────
// Define transições válidas de status
const VALID_TRANSITIONS: Record<ApplicationStatus, ApplicationStatus[]> = {
  DRAFT: ['SUBMITTED'],
  SUBMITTED: ['PRE_ANALYSIS', 'INTERNAL_REVIEW', 'APPROVED', 'DECLINED', 'CANCELLED'],
  PRE_ANALYSIS: ['PRE_ANALYSIS_APPROVED', 'PRE_ANALYSIS_REVIEW', 'PRE_ANALYSIS_DECLINED', 'INTERNAL_REVIEW', 'DECLINED'],
  PRE_ANALYSIS_APPROVED: ['INTERNAL_REVIEW', 'READY_FOR_LENDERS', 'APPROVED', 'DECLINED'],
  PRE_ANALYSIS_REVIEW: ['INTERNAL_REVIEW', 'READY_FOR_LENDERS', 'DECLINED', 'CANCELLED'],
  PRE_ANALYSIS_DECLINED: ['DECLINED', 'INTERNAL_REVIEW'],
  AWAITING_PATIENT: ['SUBMITTED', 'INTERNAL_REVIEW', 'DECLINED', 'CANCELLED'],
  AWAITING_CLINIC: ['AWAITING_DOCUMENTS', 'INTERNAL_REVIEW', 'READY_FOR_LENDERS', 'APPROVED', 'DECLINED', 'CANCELLED'],
  AWAITING_DOCUMENTS: ['INTERNAL_REVIEW', 'READY_FOR_LENDERS', 'APPROVED', 'DECLINED', 'CANCELLED'],
  INTERNAL_REVIEW: ['READY_FOR_LENDERS', 'AWAITING_CLINIC', 'AWAITING_DOCUMENTS', 'OFFERS_AVAILABLE', 'APPROVED', 'DECLINED', 'CANCELLED'],
  READY_FOR_LENDERS: ['SUBMITTED_TO_LENDER', 'OFFERS_AVAILABLE', 'APPROVED', 'DECLINED', 'CANCELLED', 'INTERNAL_REVIEW'],
  SUBMITTED_TO_LENDER: ['LENDER_ANALYSIS', 'OFFERS_AVAILABLE', 'APPROVED', 'DECLINED', 'CANCELLED'],
  LENDER_ANALYSIS: ['PRE_APPROVED', 'OFFERS_AVAILABLE', 'APPROVED', 'DECLINED', 'INTERNAL_REVIEW'],
  PRE_APPROVED: ['OFFERS_AVAILABLE', 'APPROVED', 'DECLINED'],
  OFFERS_AVAILABLE: ['OFFER_SELECTED', 'APPROVED', 'DECLINED', 'EXPIRED', 'CANCELLED'],
  OFFER_SELECTED: ['CONTRACT_PENDING', 'OFFERS_AVAILABLE', 'APPROVED', 'DECLINED', 'CANCELLED'],
  CONTRACT_PENDING: ['CONTRACT_SENT', 'CONTRACT_SIGNED', 'OFFERS_AVAILABLE', 'APPROVED', 'DECLINED', 'EXPIRED', 'CANCELLED'],
  CONTRACT_SENT: ['CONTRACT_SIGNED', 'APPROVED', 'DECLINED', 'CANCELLED'],
  CONTRACT_SIGNED: ['APPROVED', 'DECLINED'],
  APPROVED: ['PAYOUT_SCHEDULED', 'INTERNAL_REVIEW', 'DECLINED'],
  PAYOUT_SCHEDULED: ['PAYOUT_COMPLETED'],
  PAYOUT_COMPLETED: ['TREATMENT_RELEASED'],
  TREATMENT_RELEASED: [],
  DECLINED: ['INTERNAL_REVIEW'],
  CANCELLED: ['INTERNAL_REVIEW'],
  EXPIRED: ['INTERNAL_REVIEW'],
};

export function resolveStatusForInternalDecision(
  decision: InternalDecision
): { nextStatus: ApplicationStatus | null; eventName: string } {
  switch (decision) {
    case 'APPROVED_TO_PROCEED':
      return { nextStatus: 'READY_FOR_LENDERS', eventName: 'MOVED_TO_READY_FOR_LENDERS' };
    case 'REJECTED':
      return { nextStatus: 'DECLINED', eventName: 'APPLICATION_DECLINED' };
    case 'NEEDS_INFORMATION':
      return { nextStatus: 'AWAITING_CLINIC', eventName: 'MOVED_TO_AWAITING_CLINIC' };
    case 'CANCELLED':
      return { nextStatus: 'CANCELLED', eventName: 'APPLICATION_CANCELLED' };
    default:
      return { nextStatus: null, eventName: 'INTERNAL_DECISION' };
  }
}

export function canTransition(from: ApplicationStatus, to: ApplicationStatus): boolean {
  return VALID_TRANSITIONS[from]?.includes(to) ?? false;
}

// ── Gerar protocolo único ────────────────────────────────────────────────────
export function generateProtocol(): string {
  const year = new Date().getFullYear();
  const random = Math.floor(Math.random() * 900000) + 100000;
  return `BEN-${year}-${random}`;
}

export class NewApplicationsBlockedError extends Error {
  readonly code = 'NEW_APPLICATIONS_BLOCKED';
  constructor(message?: string) {
    super(
      message ||
        'A criação de novos financiamentos está temporariamente bloqueada para esta clínica. Todas as demais ferramentas do painel permanecem liberadas.'
    );
    this.name = 'NewApplicationsBlockedError';
  }
}

// ── Criar solicitação ────────────────────────────────────────────────────────
export async function createApplication(data: {
  clinicId: string;
  patientId: string;
  categoria: string;
  procedimento: string;
  valorTratamento: number;
  entrada: number;
  createdByUserId?: string | null;
  consentIp?: string;
  origin?: 'CLINIC_PANEL' | 'CLIENT_LINK' | 'API';
  creditModality?: CreditModality | string | null;
}): Promise<{ id: string; protocol: string }> {
  // Defesa em profundidade: impedir criação de novos financiamentos para clínicas bloqueadas, inativas ou inadimplentes
  const clinicCheck = await sql`
    SELECT c.ativo, c.allow_new_applications, c.new_applications_block_reason,
           cs.status AS sub_status, cs.is_exempt AS sub_exempt, cs.current_period_end AS sub_period_end
    FROM clinics c
    LEFT JOIN clinic_subscriptions cs ON cs.clinic_id = c.id
    WHERE c.id = ${data.clinicId}
    LIMIT 1
  `;
  const clinicRow = clinicCheck[0];
  if (!clinicRow || !clinicRow.ativo) {
    throw new NewApplicationsBlockedError('Clínica inativa ou não autorizada para novos financiamentos.');
  }
  const subStatus = String(clinicRow.sub_status || 'EXEMPT');
  const subExempt = clinicRow.sub_exempt === undefined || clinicRow.sub_exempt === null ? true : Boolean(clinicRow.sub_exempt);
  const periodEndMs = clinicRow.sub_period_end ? Date.parse(String(clinicRow.sub_period_end)) : NaN;
  const subBlocked = !subExempt && (subStatus === 'SUSPENDED' || subStatus === 'PAST_DUE' || (subStatus === 'CANCELLED' && !(Number.isFinite(periodEndMs) && periodEndMs > Date.now())));
  if (subBlocked) {
    throw new NewApplicationsBlockedError(
      'Assinatura suspensa por pendência financeira. Regularize o pagamento em Assinatura e Faturas para criar novos financiamentos.'
    );
  }
  if (clinicRow.allow_new_applications === false) {
    throw new NewApplicationsBlockedError(
      clinicRow.new_applications_block_reason ? String(clinicRow.new_applications_block_reason) : undefined
    );
  }

  const protocol = generateProtocol();
  const valorFinanciado = Math.max(0, data.valorTratamento - data.entrada);

  // Garantir protocolo único
  let finalProtocol = protocol;
  let attempts = 0;
  while (attempts < 5) {
    const existing = await sql`SELECT id FROM applications WHERE protocol = ${finalProtocol}`;
    if (existing.length === 0) break;
    finalProtocol = generateProtocol();
    attempts++;
  }

  const now = new Date();
  const safeCreatorId = data.createdByUserId || null;
  const normalizedModality = normalizeCreditModality(data.creditModality);
  const rows = await sql`
    INSERT INTO applications (
      protocol, clinic_id, patient_id, created_by_user_id,
      categoria, procedimento, valor_tratamento, entrada, valor_financiado,
      credit_modality, status, internal_decision, lender_decision,
      created_at, submitted_at, pre_analysis_started_at
    ) VALUES (
      ${finalProtocol}, ${data.clinicId}, ${data.patientId}, ${safeCreatorId},
      ${data.categoria}, ${data.procedimento}, ${data.valorTratamento}, ${data.entrada}, ${valorFinanciado},
      ${normalizedModality}, 'SUBMITTED', 'PENDING', 'NOT_SUBMITTED',
      ${now.toISOString()}, ${now.toISOString()}, ${now.toISOString()}
    )
    RETURNING id, protocol
  `;

  const app = rows[0];

  // Registrar consentimento (consulta de dados + contato Benavera se crédito disponível)
  await sql`
    INSERT INTO consent_records (application_id, patient_id, user_id, consent_version, ip_address)
    VALUES (${app.id}, ${data.patientId}, ${safeCreatorId}, ${FINANCING_CONSENT_VERSION}, ${data.consentIp || null})
  `;

  // Registrar evento
  await logEvent({
    applicationId: String(app.id),
    actorType: safeCreatorId ? 'USER' : 'PATIENT',
    actorId: safeCreatorId || undefined,
    event: 'APPLICATION_CREATED',
    newStatus: 'SUBMITTED',
  });
  await logEvent({
    applicationId: String(app.id),
    actorType: 'SYSTEM',
    event: 'CONSENT_ACCEPTED',
    metadata: {
      consentVersion: FINANCING_CONSENT_VERSION,
      dataQueryAuthorized: true,
      benaveraContactIfCreditAuthorized: true,
    },
  });

  // Iniciar pré-análise automaticamente (sandbox/simulado)
  await startPreAnalysis(String(app.id), data.clinicId, valorFinanciado, data.categoria);

  // 1) Prioridade máxima: disparar alerta garantido para diretoria (rhuangumbi@gmail.com + admins)
  // Executa ANTES do e-mail do paciente para nunca disputar limite de taxa (2 req/s) no Resend.
  await notifyNewFinancingAdminAlerts(String(app.id), {
    origin: data.origin || 'CLINIC_PANEL',
    source: 'realtime',
  }).catch(err => {
    console.error('[createApplication] Falha crítica ao disparar alerta de novo financiamento:', err);
  });

  // 2) Disparar e-mail de confirmação para o paciente (sem duplicar alerta admin)
  await notifyApplicationStatusEmails(String(app.id), 'SUBMITTED', { notifyAdminNew: false }).catch(err => {
    console.warn('[createApplication] Falha ao disparar e-mail de confirmação ao paciente:', err);
  });

  return { id: String(app.id), protocol: finalProtocol };
}

// ── Pré-análise simulada ─────────────────────────────────────────────────────
export async function startPreAnalysis(
  applicationId: string,
  clinicId: string,
  valorFinanciado: number,
  categoria: string
): Promise<void> {
  // Simular tempo de processamento (instantâneo no sandbox)
  await logEvent({
    applicationId,
    actorType: 'SYSTEM',
    event: 'PRE_ANALYSIS_STARTED',
    oldStatus: 'SUBMITTED',
    newStatus: 'PRE_ANALYSIS',
  });

  await sql`
    UPDATE applications
    SET status = 'PRE_ANALYSIS', pre_analysis_started_at = NOW()
    WHERE id = ${applicationId}
  `;

  // Regras básicas de elegibilidade (sandbox)
  const elegivel = valorFinanciado >= 500 && valorFinanciado <= 150000;

  const newStatus: ApplicationStatus = elegivel ? 'PRE_ANALYSIS_APPROVED' : 'PRE_ANALYSIS_DECLINED';

  await sql`
    UPDATE applications
    SET status = ${newStatus}::application_status, pre_analysis_completed_at = NOW()
    WHERE id = ${applicationId}
  `;

  await logEvent({
    applicationId,
    actorType: 'SYSTEM',
    event: 'PRE_ANALYSIS_COMPLETED',
    oldStatus: 'PRE_ANALYSIS',
    newStatus,
  });

  if (elegivel) {
    // Mover para revisão interna
    await sql`
      UPDATE applications SET status = 'INTERNAL_REVIEW' WHERE id = ${applicationId}
    `;
    await logEvent({
      applicationId,
      actorType: 'SYSTEM',
      event: 'MOVED_TO_INTERNAL_REVIEW',
      oldStatus: newStatus,
      newStatus: 'INTERNAL_REVIEW',
    });
  }
}

// ── Transição de status ──────────────────────────────────────────────────────
export async function transitionStatus(
  applicationId: string,
  newStatus: ApplicationStatus,
  actor: SessionPayload,
  options?: {
    note?: string;
    declineReason?: string;
    cancelReason?: string;
  }
): Promise<{ success: boolean; error?: string }> {
  const rows = await sql`SELECT status FROM applications WHERE id = ${applicationId}`;
  if (!rows[0]) return { success: false, error: 'Solicitação não encontrada.' };

  const currentStatus = rows[0].status as ApplicationStatus;

  if (!canTransition(currentStatus, newStatus)) {
    return {
      success: false,
      error: `Transição inválida: ${currentStatus} → ${newStatus}`,
    };
  }

  const updateFields: Record<string, unknown> = {
    status: newStatus,
    updated_at: new Date().toISOString(),
  };

  if (options?.declineReason) updateFields.decline_reason = options.declineReason;
  if (options?.cancelReason) updateFields.cancel_reason = options.cancelReason;

  // Timestamps de SLA
  if (newStatus === 'LENDER_ANALYSIS') updateFields.analysis_started_at = new Date().toISOString();
  if (newStatus === 'OFFERS_AVAILABLE') updateFields.proposal_generated_at = new Date().toISOString();
  if (newStatus === 'CONTRACT_SIGNED') updateFields.contract_signed_at = new Date().toISOString();

  await sql`
    UPDATE applications
    SET status = ${newStatus}::application_status, updated_at = NOW()
    WHERE id = ${applicationId}
  `;

  if (options?.declineReason) {
    await sql`UPDATE applications SET decline_reason = ${options.declineReason} WHERE id = ${applicationId}`;
  }
  if (options?.cancelReason) {
    await sql`UPDATE applications SET cancel_reason = ${options.cancelReason} WHERE id = ${applicationId}`;
  }

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: `STATUS_CHANGED_TO_${newStatus}`,
    oldStatus: currentStatus,
    newStatus,
    metadata: options?.note ? { note: options.note } : undefined,
  });

  notifyApplicationStatusEmails(applicationId, newStatus).catch(() => {});

  return { success: true };
}

// ── Decisão interna Benavera ─────────────────────────────────────────────────
export async function setInternalDecision(
  applicationId: string,
  decision: InternalDecision,
  actor: SessionPayload,
  note?: string
): Promise<{ success: boolean; status?: ApplicationStatus; error?: string }> {
  const existingRows = await sql`SELECT status FROM applications WHERE id = ${applicationId} LIMIT 1`;
  if (!existingRows[0]) return { success: false, error: 'Solicitação não encontrada.' };
  const oldStatus = String(existingRows[0].status) as ApplicationStatus;

  const trimmedNote = note?.trim() || null;
  const { nextStatus, eventName } = resolveStatusForInternalDecision(decision);

  if (nextStatus === 'DECLINED') {
    await sql`
      UPDATE applications
      SET
        internal_decision = ${decision}::internal_decision,
        internal_decision_note = ${trimmedNote},
        internal_decision_at = NOW(),
        internal_decision_by = ${actor.userId},
        lender_decision = 'REJECTED'::lender_decision,
        decline_reason = ${trimmedNote || 'Recusado na análise de crédito'},
        status = 'DECLINED'::application_status,
        updated_at = NOW()
      WHERE id = ${applicationId}
    `;
  } else if (nextStatus === 'CANCELLED') {
    await sql`
      UPDATE applications
      SET
        internal_decision = ${decision}::internal_decision,
        internal_decision_note = ${trimmedNote},
        internal_decision_at = NOW(),
        internal_decision_by = ${actor.userId},
        cancel_reason = ${trimmedNote || 'Cancelado pela administração'},
        status = 'CANCELLED'::application_status,
        updated_at = NOW()
      WHERE id = ${applicationId}
    `;
  } else if (nextStatus) {
    await sql`
      UPDATE applications
      SET
        internal_decision = ${decision}::internal_decision,
        internal_decision_note = ${trimmedNote},
        internal_decision_at = NOW(),
        internal_decision_by = ${actor.userId},
        status = ${nextStatus}::application_status,
        updated_at = NOW()
      WHERE id = ${applicationId}
    `;
  } else {
    await sql`
      UPDATE applications
      SET
        internal_decision = ${decision}::internal_decision,
        internal_decision_note = ${trimmedNote},
        internal_decision_at = NOW(),
        internal_decision_by = ${actor.userId},
        updated_at = NOW()
      WHERE id = ${applicationId}
    `;
  }

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: eventName,
    oldStatus,
    newStatus: nextStatus || oldStatus,
    metadata: { decision, note: trimmedNote },
  });

  if (nextStatus === 'DECLINED' || nextStatus === 'AWAITING_CLINIC' || nextStatus === 'CANCELLED') {
    notifyApplicationStatusEmails(applicationId, nextStatus).catch(() => {});
  }

  return { success: true, status: nextStatus || oldStatus };
}

// ── Aprovar crédito diretamente (Admin / Analista) ───────────────────────────
export async function approveCreditDirectly(
  applicationId: string,
  actor: SessionPayload,
  note?: string
): Promise<{ success: boolean; error?: string }> {
  const existingRows = await sql`SELECT status FROM applications WHERE id = ${applicationId} LIMIT 1`;
  if (!existingRows[0]) return { success: false, error: 'Solicitação não encontrada.' };
  const oldStatus = String(existingRows[0].status) as ApplicationStatus;
  if (['PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(oldStatus)) {
    return { success: false, error: 'Esta solicitação já foi paga/concluída.' };
  }

  const trimmedNote = note?.trim() || null;
  await sql`
    UPDATE applications
    SET
      status = 'APPROVED'::application_status,
      internal_decision = 'APPROVED_TO_PROCEED'::internal_decision,
      lender_decision = 'APPROVED'::lender_decision,
      stage2_status = CASE WHEN credit_stage >= 2 OR stage2_status = 'SUBMITTED' THEN 'APPROVED' ELSE stage2_status END,
      internal_decision_note = COALESCE(${trimmedNote}, internal_decision_note),
      internal_decision_at = NOW(),
      internal_decision_by = ${actor.userId},
      decline_reason = NULL,
      updated_at = NOW()
    WHERE id = ${applicationId}
  `;

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: 'CREDIT_APPROVED',
    oldStatus,
    newStatus: 'APPROVED',
    metadata: { note: trimmedNote },
  });

  notifyApplicationStatusEmails(applicationId, 'APPROVED').catch(() => {});
  return { success: true };
}

// ── Negar / Recusar crédito em qualquer etapa ativa ──────────────────────────
export async function declineCreditDirectly(
  applicationId: string,
  actor: SessionPayload,
  reason?: string
): Promise<{ success: boolean; error?: string }> {
  const existingRows = await sql`SELECT status FROM applications WHERE id = ${applicationId} LIMIT 1`;
  if (!existingRows[0]) return { success: false, error: 'Solicitação não encontrada.' };
  const oldStatus = String(existingRows[0].status) as ApplicationStatus;
  if (['PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(oldStatus)) {
    return { success: false, error: 'Não é possível recusar uma solicitação já paga/concluída.' };
  }

  const finalReason = reason?.trim() || 'Crédito não aprovado na análise.';
  await sql`
    UPDATE applications
    SET
      status = 'DECLINED'::application_status,
      internal_decision = 'REJECTED'::internal_decision,
      lender_decision = 'REJECTED'::lender_decision,
      internal_decision_note = ${finalReason},
      decline_reason = ${finalReason},
      internal_decision_at = NOW(),
      internal_decision_by = ${actor.userId},
      updated_at = NOW()
    WHERE id = ${applicationId}
  `;

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: 'CREDIT_DECLINED',
    oldStatus,
    newStatus: 'DECLINED',
    metadata: { reason: finalReason },
  });

  notifyApplicationStatusEmails(applicationId, 'DECLINED').catch(() => {});
  return { success: true };
}

// ── Reabrir solicitação para revisão interna ─────────────────────────────────
export async function reopenApplicationForReview(
  applicationId: string,
  actor: SessionPayload,
  note?: string
): Promise<{ success: boolean; error?: string }> {
  const existingRows = await sql`SELECT status FROM applications WHERE id = ${applicationId} LIMIT 1`;
  if (!existingRows[0]) return { success: false, error: 'Solicitação não encontrada.' };
  const oldStatus = String(existingRows[0].status) as ApplicationStatus;
  if (['PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(oldStatus)) {
    return { success: false, error: 'Não é possível reabrir uma solicitação já paga/concluída.' };
  }

  const trimmedNote = note?.trim() || 'Reaberto para nova análise de crédito.';
  await sql`
    UPDATE applications
    SET
      status = 'INTERNAL_REVIEW'::application_status,
      internal_decision = 'PENDING'::internal_decision,
      lender_decision = 'NOT_SUBMITTED'::lender_decision,
      decline_reason = NULL,
      cancel_reason = NULL,
      internal_decision_note = ${trimmedNote},
      updated_at = NOW()
    WHERE id = ${applicationId}
  `;

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: 'APPLICATION_REOPENED_FOR_REVIEW',
    oldStatus,
    newStatus: 'INTERNAL_REVIEW',
    metadata: { note: trimmedNote },
  });

  return { success: true };
}

// ── Liberar Etapa 1 e solicitar Etapa 2 (+ oferta pré-aprovada: total liberado e parcelas) ──
export async function requestFinancingStage2(
  applicationId: string,
  actor: SessionPayload,
  note?: string,
  rawStage2Offer?: unknown
): Promise<{ success: boolean; error?: string; stage2Offer?: Stage2CreditOffer | null }> {
  const existingRows = await sql`
    SELECT id, protocol, clinic_id, status, credit_stage, stage2_status, stage2_offer
    FROM applications
    WHERE id = ${applicationId}::uuid
    LIMIT 1
  `;
  const app = existingRows[0];
  if (!app) return { success: false, error: 'Solicitação não encontrada.' };

  const oldStatus = String(app.status) as ApplicationStatus;
  if (['PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(oldStatus)) {
    return { success: false, error: 'Esta solicitação já foi paga/concluída.' };
  }

  let validatedOffer: Stage2CreditOffer | null = null;
  if (rawStage2Offer !== undefined && rawStage2Offer !== null) {
    const check = normalizeStage2Offer(rawStage2Offer);
    if (!check.ok) {
      return { success: false, error: check.error };
    }
    validatedOffer = check.data;
  }

  const offerSummary = validatedOffer
    ? ` Total pré-aprovado: ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(validatedOffer.totalLiberado)} (${validatedOffer.opcoesParcelamento.length} opção(ões) de parcelamento).`
    : '';

  const trimmedNote =
    note?.trim() ||
    `Etapa 1 liberada!${offerSummary} Confira o total liberado e as opções de parcelamento, preencha a ficha cadastral completa e anexe os documentos na Etapa 2 para concluirmos o financiamento.`;

  const offerJson = validatedOffer ? JSON.stringify(validatedOffer) : null;

  await sql`
    UPDATE applications
    SET
      credit_stage = 2,
      stage2_status = 'PENDING',
      stage2_requested_at = NOW(),
      stage2_requested_by = ${actor.userId}::uuid,
      stage2_note = ${trimmedNote},
      stage2_offer = CASE WHEN ${offerJson !== null} THEN ${offerJson}::jsonb ELSE stage2_offer END,
      status = 'AWAITING_CLINIC'::application_status,
      internal_decision = 'NEEDS_INFORMATION'::internal_decision,
      internal_decision_note = ${trimmedNote},
      internal_decision_at = NOW(),
      internal_decision_by = ${actor.userId}::uuid,
      decline_reason = NULL,
      updated_at = NOW()
    WHERE id = ${applicationId}::uuid
  `;

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: 'STAGE2_REQUESTED',
    oldStatus,
    newStatus: 'AWAITING_CLINIC',
    metadata: {
      creditStage: 2,
      note: trimmedNote,
      totalLiberado: validatedOffer?.totalLiberado ?? null,
      opcoesCount: validatedOffer?.opcoesParcelamento.length ?? 0,
    },
  });

  // Notificar usuários ativos da clínica no painel
  try {
    const clinicUsers = await sql`
      SELECT id FROM users WHERE clinic_id = ${String(app.clinic_id)}::uuid AND ativo = true
    `;
    await Promise.all(
      clinicUsers.map(u =>
        createNotification({
          userId: String(u.id),
          clinicId: String(app.clinic_id),
          tipo: 'STAGE2_REQUESTED',
          titulo: validatedOffer
            ? `Etapa 2 + crédito liberado — ${String(app.protocol)}`
            : `Etapa 2 liberada — ${String(app.protocol)}`,
          mensagem: trimmedNote,
          link: `/financiamentos/${applicationId}`,
        })
      )
    );
  } catch (err) {
    console.error('[Stage2 Request Notification]', err);
  }

  return {
    success: true,
    stage2Offer: validatedOffer ?? resolveStage2OfferFromApp(app.stage2_offer, null),
  };
}

// ── Atualizar oferta pré-aprovada da Etapa 2 (total liberado + opções de parcelamento) ──
export async function updateFinancingStage2Offer(
  applicationId: string,
  actor: SessionPayload,
  rawStage2Offer: unknown
): Promise<{ success: boolean; error?: string; stage2Offer?: Stage2CreditOffer }> {
  const existingRows = await sql`
    SELECT id, protocol, status, stage2_offer
    FROM applications
    WHERE id = ${applicationId}::uuid
    LIMIT 1
  `;
  const app = existingRows[0];
  if (!app) return { success: false, error: 'Solicitação não encontrada.' };

  const check = normalizeStage2Offer(rawStage2Offer);
  if (!check.ok) {
    return { success: false, error: check.error };
  }
  const offer = check.data;
  const offerJson = JSON.stringify(offer);

  await sql`
    UPDATE applications
    SET
      stage2_offer = ${offerJson}::jsonb,
      updated_at = NOW()
    WHERE id = ${applicationId}::uuid
  `;

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: 'STAGE2_OFFER_UPDATED',
    metadata: {
      totalLiberado: offer.totalLiberado,
      opcoesCount: offer.opcoesParcelamento.length,
    },
  });

  return { success: true, stage2Offer: offer };
}

// ── Enviar dados completos da Etapa 2 (clínica ou admin) ─────────────────────
export async function submitFinancingStage2(
  applicationId: string,
  actor: SessionPayload,
  rawPayload: unknown
): Promise<{
  success: boolean;
  statusCode?: number;
  error?: string;
  errors?: string[];
  stage2Data?: Stage2FinancingData;
}> {
  const existingRows = await sql`
    SELECT id, protocol, clinic_id, patient_id, status, credit_stage, stage2_status, stage2_offer
    FROM applications
    WHERE id = ${applicationId}::uuid
    LIMIT 1
  `;
  const app = existingRows[0];
  if (!app) {
    return { success: false, statusCode: 404, error: 'Solicitação não encontrada.' };
  }

  const staff = isBenaveraStaff(actor.role);
  if (!staff && String(app.clinic_id) !== String(actor.clinicId || '')) {
    return { success: false, statusCode: 403, error: 'Acesso negado.' };
  }

  const oldStatus = String(app.status) as ApplicationStatus;
  if (['PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(oldStatus)) {
    return { success: false, statusCode: 400, error: 'Esta solicitação já foi paga/concluída.' };
  }

  const currentStage2Status = String(app.stage2_status || 'NOT_REQUESTED');
  if (!staff && currentStage2Status !== 'PENDING') {
    return {
      success: false,
      statusCode: 409,
      error:
        currentStage2Status === 'NOT_REQUESTED'
          ? 'A Etapa 2 ainda não foi liberada pela Benavera para esta solicitação.'
          : 'Os dados da Etapa 2 já foram enviados e estão em análise pela Benavera.',
    };
  }

  const validation = validateStage2ComplementaryPayload(rawPayload, {
    requireExtraInfo: !staff,
  });
  if (!validation.ok) {
    return {
      success: false,
      statusCode: 400,
      error: validation.errors[0],
      errors: validation.errors,
    };
  }

  const d = validation.data;
  const referenciasJson = JSON.stringify(d.referencias);

  // Atualizar escolha da opção de parcelamento na oferta da Etapa 2, se informada
  const rawInputObj = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<string, unknown>;
  const currentOffer = resolveStage2OfferFromApp(app.stage2_offer, null);
  const updatedOffer = applyStage2OfferSelection(
    currentOffer,
    rawInputObj.selectedParcelas ?? rawInputObj.selected_parcelas
  );
  const updatedOfferJson = updatedOffer ? JSON.stringify(updatedOffer) : null;
  const stage2Json = JSON.stringify({
    ...d,
    ...(updatedOffer?.selectedParcelas
      ? {
          selectedParcelas: updatedOffer.selectedParcelas,
          selectedValorParcela: updatedOffer.selectedValorParcela,
        }
      : {}),
  });

  // Atualizar cadastro completo do paciente/titular + informações complementares (renda, profissão, vínculo)
  if (app.patient_id) {
    await sql`
      UPDATE patients
      SET
        cpf = ${d.cpfCnpj},
        nome = ${d.nome},
        data_nascimento = ${d.dataNascimento}::date,
        sexo = ${d.sexo},
        estado_civil = ${d.estadoCivil || null},
        nacionalidade = ${d.nacionalidade},
        naturalidade = ${d.naturalidade},
        alfabetizado = ${d.alfabetizado},
        telefone = ${d.telefone || null},
        celular = ${d.celular},
        email = ${d.email},
        nome_mae = ${d.nomeMae},
        nome_pai = ${d.nomePai || null},
        rg_numero = ${d.rgNumero},
        rg_orgao_emissor = ${d.rgOrgaoEmissor},
        rg_data_emissao = ${d.rgDataEmissao}::date,
        rg_estado = ${d.rgEstado},
        beneficio_matricula = ${d.beneficioMatricula},
        cep = ${d.cep},
        logradouro = ${d.logradouro},
        numero = ${d.numero},
        bairro = ${d.bairro},
        complemento = ${d.complemento || null},
        cidade = ${d.cidade},
        estado = ${d.estado},
        referencias = ${referenciasJson}::jsonb,
        profissao = COALESCE(${d.profissao || null}, profissao),
        vinculo = COALESCE(${d.vinculo || null}, vinculo),
        renda_mensal = COALESCE(${d.rendaMensal ?? null}, renda_mensal),
        updated_at = NOW()
      WHERE id = ${String(app.patient_id)}::uuid
    `;
  }

  // Atualizar solicitação: se estava aguardando Etapa 2 ou enviado pela clínica, retorna para INTERNAL_REVIEW
  const moveBackToReview = !staff || currentStage2Status === 'PENDING' || oldStatus === 'AWAITING_CLINIC';
  const nextStatus: ApplicationStatus = moveBackToReview ? 'INTERNAL_REVIEW' : oldStatus;
  const nextStage2Status = oldStatus === 'APPROVED' && staff ? 'APPROVED' : 'SUBMITTED';

  await sql`
    UPDATE applications
    SET
      credit_stage = 2,
      stage2_status = ${nextStage2Status},
      stage2_submitted_at = NOW(),
      stage2_data = ${stage2Json}::jsonb,
      stage2_offer = CASE WHEN ${updatedOfferJson !== null} THEN ${updatedOfferJson}::jsonb ELSE stage2_offer END,
      status = ${nextStatus}::application_status,
      internal_decision = CASE WHEN ${moveBackToReview} THEN 'PENDING'::internal_decision ELSE internal_decision END,
      updated_at = NOW()
    WHERE id = ${applicationId}::uuid
  `;

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: 'STAGE2_SUBMITTED',
    oldStatus,
    newStatus: nextStatus,
    metadata: {
      creditStage: 2,
      referenciasCount: d.referencias.length,
      rgOrgaoEmissor: d.rgOrgaoEmissor,
      rgEstado: d.rgEstado,
      selectedParcelas: updatedOffer?.selectedParcelas ?? null,
      selectedValorParcela: updatedOffer?.selectedValorParcela ?? null,
    },
  });

  // Notificar analistas/admins da Benavera quando a clínica envia a Etapa 2
  if (!staff) {
    try {
      const staffUsers = await sql`
        SELECT id FROM users
        WHERE role::text IN ('BENAVERA_ADMIN', 'BENAVERA_ANALYST') AND ativo = true
      `;
      await Promise.all(
        staffUsers.map(u =>
          createNotification({
            userId: String(u.id),
            clinicId: String(app.clinic_id),
            tipo: 'STAGE2_SUBMITTED',
            titulo: `Etapa 2 recebida — ${String(app.protocol)}`,
            mensagem: `A clínica enviou a ficha completa da Etapa 2 para ${d.nome}. Pronto para análise final.`,
            link: `/admin/solicitacoes/${applicationId}`,
          })
        )
      );
    } catch (err) {
      console.error('[Stage2 Submit Notification]', err);
    }
  }

  return { success: true, stage2Data: d };
}

// ── Encaminhar para parceiro ─────────────────────────────────────────────────
export async function submitToPartner(
  applicationId: string,
  partnerId: string,
  actor: SessionPayload
): Promise<{ success: boolean; attemptId?: string; error?: string }> {
  const appRows = await sql`SELECT * FROM applications WHERE id = ${applicationId}`;
  const app = appRows[0];
  if (!app) return { success: false, error: 'Solicitação não encontrada.' };

  // Criar tentativa
  const attemptRows = await sql`
    INSERT INTO funding_attempts (application_id, partner_id, status, valor_solicitado, submitted_at)
    VALUES (${applicationId}, ${partnerId}, 'PENDING', ${app.valor_financiado}, NOW())
    RETURNING id
  `;
  const attemptId = String(attemptRows[0].id);

  // Atualizar status da solicitação
  await sql`
    UPDATE applications SET status = 'SUBMITTED_TO_LENDER', updated_at = NOW()
    WHERE id = ${applicationId}
  `;

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: 'PARTNER_SUBMITTED',
    newStatus: 'SUBMITTED_TO_LENDER',
    metadata: { partnerId, attemptId },
  });

  return { success: true, attemptId };
}

// ── Registrar resposta do parceiro ───────────────────────────────────────────
export async function recordPartnerResponse(
  attemptId: string,
  applicationId: string,
  result: {
    status: 'PRE_APPROVED' | 'APPROVED' | 'REJECTED' | 'PENDING' | 'NEEDS_DOCS';
    limiteAprovado?: number;
    prazo?: number;
    taxa?: number;
    cet?: number;
    parcelas?: number;
    valorParcela?: number;
    validade?: string;
    motivo?: string;
    observacao?: string;
  },
  actor: SessionPayload
): Promise<{ success: boolean; error?: string }> {
  const respondedAt = new Date();

  await sql`
    UPDATE funding_attempts
    SET status = ${result.status}, motivo = ${result.motivo || null},
        resposta = ${JSON.stringify(result)}, responded_at = ${respondedAt.toISOString()}
    WHERE id = ${attemptId}
  `;

  // Atualizar status da solicitação
  let newAppStatus: ApplicationStatus = 'LENDER_ANALYSIS';
  if (result.status === 'PRE_APPROVED' || result.status === 'APPROVED') {
    newAppStatus = 'OFFERS_AVAILABLE';
  } else if (result.status === 'REJECTED') {
    newAppStatus = 'DECLINED';
  }

  await sql`
    UPDATE applications
    SET status = ${newAppStatus}::application_status,
        lender_decision = ${result.status === 'APPROVED' ? 'APPROVED' : result.status === 'PRE_APPROVED' ? 'PRE_APPROVED' : result.status === 'REJECTED' ? 'REJECTED' : 'PENDING'}::lender_decision,
        updated_at = NOW()
    WHERE id = ${applicationId}
  `;

  await logEvent({
    applicationId,
    actorType: 'USER',
    actorId: actor.userId,
    actorName: actor.name,
    event: 'PARTNER_RESPONSE_RECEIVED',
    newStatus: newAppStatus,
    metadata: { result, attemptId },
  });

  notifyApplicationStatusEmails(applicationId, newAppStatus).catch(() => {});

  return { success: true };
}

// ── Criar proposta manualmente ───────────────────────────────────────────────
export async function createProposal(data: {
  applicationId: string;
  partnerId: string;
  valorFinanciado: number;
  entrada: number;
  parcelas: number;
  valorParcela: number;
  taxaMensal?: number;
  cetAnual?: number;
  valorTotal?: number;
  validade?: string;
  urlExterna?: string;
  observacoes?: string;
  createdBy: string;
}): Promise<{ id: string }> {
  const rows = await sql`
    INSERT INTO proposals (
      application_id, partner_id, valor_financiado, entrada, parcelas, valor_parcela,
      taxa_mensal, cet_anual, valor_total, validade, url_externa, observacoes, created_by
    ) VALUES (
      ${data.applicationId}, ${data.partnerId}, ${data.valorFinanciado}, ${data.entrada},
      ${data.parcelas}, ${data.valorParcela}, ${data.taxaMensal || null}, ${data.cetAnual || null},
      ${data.valorTotal || null}, ${data.validade || null}, ${data.urlExterna || null},
      ${data.observacoes || null}, ${data.createdBy}
    )
    RETURNING id
  `;

  // Atualizar status para OFFERS_AVAILABLE
  await sql`
    UPDATE applications
    SET status = 'OFFERS_AVAILABLE', proposal_generated_at = NOW(), updated_at = NOW()
    WHERE id = ${data.applicationId}
  `;

  await logEvent({
    applicationId: data.applicationId,
    actorType: 'USER',
    actorId: data.createdBy,
    event: 'OFFER_GENERATED',
    newStatus: 'OFFERS_AVAILABLE',
    metadata: { proposalId: String(rows[0].id) },
  });

  notifyApplicationStatusEmails(data.applicationId, 'OFFERS_AVAILABLE').catch(() => {});

  return { id: String(rows[0].id) };
}

// ── Gerar token de proposta para paciente ────────────────────────────────────
export async function generateProposalToken(
  applicationId: string,
  createdBy: string
): Promise<string> {
  const { randomBytes } = await import('crypto');
  const token = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 dias

  // Revogar tokens anteriores
  await sql`
    UPDATE proposal_tokens SET revogado = true WHERE application_id = ${applicationId}
  `;

  await sql`
    INSERT INTO proposal_tokens (token, application_id, created_by, expires_at)
    VALUES (${token}, ${applicationId}, ${createdBy}, ${expiresAt.toISOString()})
  `;

  return token;
}

// ── Selecionar proposta (paciente) ───────────────────────────────────────────
export async function selectProposal(
  token: string,
  proposalId: string
): Promise<{ success: boolean; applicationId?: string; error?: string }> {
  // Validar token
  const tokenRows = await sql`
    SELECT * FROM proposal_tokens
    WHERE token = ${token} AND revogado = false AND expires_at > NOW()
  `;
  if (!tokenRows[0]) return { success: false, error: 'Link inválido ou expirado.' };

  const applicationId = String(tokenRows[0].application_id);

  // Desmarcar propostas anteriores
  await sql`UPDATE proposals SET selecionada = false WHERE application_id = ${applicationId}`;

  // Marcar proposta selecionada
  await sql`
    UPDATE proposals SET selecionada = true, selecionada_at = NOW()
    WHERE id = ${proposalId} AND application_id = ${applicationId}
  `;

  // Avançar status
  await sql`
    UPDATE applications SET status = 'OFFER_SELECTED', updated_at = NOW()
    WHERE id = ${applicationId}
  `;

  // Incrementar acesso
  await sql`UPDATE proposal_tokens SET acessos = acessos + 1 WHERE token = ${token}`;

  await logEvent({
    applicationId,
    actorType: 'PATIENT',
    event: 'OFFER_SELECTED',
    newStatus: 'OFFER_SELECTED',
    metadata: { proposalId, token: token.substring(0, 8) + '...' },
  });

  return { success: true, applicationId };
}

// ── Log de evento de auditoria ───────────────────────────────────────────────
export async function logEvent(data: {
  applicationId: string;
  actorType: 'USER' | 'SYSTEM' | 'PATIENT';
  actorId?: string;
  actorName?: string;
  event: string;
  oldStatus?: string;
  newStatus?: string;
  metadata?: Record<string, unknown>;
  ip?: string;
}): Promise<void> {
  try {
    await sql`
      INSERT INTO event_logs (
        application_id, actor_id, actor_type, actor_name,
        event, old_status, new_status, metadata, ip_address
      ) VALUES (
        ${data.applicationId}, ${data.actorId || null}, ${data.actorType},
        ${data.actorName || null}, ${data.event}, ${data.oldStatus || null},
        ${data.newStatus || null}, ${data.metadata ? JSON.stringify(data.metadata) : null},
        ${data.ip || null}
      )
    `;
  } catch (err) {
    // Logs nunca devem quebrar o fluxo principal
    console.error('[EventLog] Erro ao registrar evento:', err);
  }
}

// ── Notificações ─────────────────────────────────────────────────────────────
export async function createNotification(data: {
  userId: string;
  clinicId?: string;
  tipo: string;
  titulo: string;
  mensagem?: string;
  link?: string;
}): Promise<void> {
  try {
    await sql`
      INSERT INTO notifications (user_id, clinic_id, tipo, titulo, mensagem, link)
      VALUES (${data.userId}, ${data.clinicId || null}, ${data.tipo}, ${data.titulo}, ${data.mensagem || null}, ${data.link || null})
    `;
  } catch (err) {
    console.error('[Notification] Erro:', err);
  }
}

// ── Calcular taxas Benavera ───────────────────────────────────────────────────
export async function calculateFees(clinicId: string, valorFinanciado: number, partnerId?: string) {
  const feeRows = await sql`SELECT * FROM fee_configs WHERE clinic_id = ${clinicId}`;
  const feeConfig = feeRows[0];
  const feePercent = feeConfig?.clinic_transaction_fee_percent
    ? Number(feeConfig.clinic_transaction_fee_percent)
    : 0.0249;

  let partnerCommissionPercent = 0.02;
  if (partnerId) {
    const partnerRows = await sql`SELECT comissao_benavera_percent FROM financial_partners WHERE id = ${partnerId}`;
    if (partnerRows[0]) partnerCommissionPercent = Number(partnerRows[0].comissao_benavera_percent);
  }

  const clinicFee = valorFinanciado * feePercent;
  const partnerCommission = valorFinanciado * partnerCommissionPercent;
  const totalBenaveraRevenue = clinicFee + partnerCommission;
  const effectiveTakeRate = valorFinanciado > 0 ? totalBenaveraRevenue / valorFinanciado : 0;
  const valorLiquidoClinica = valorFinanciado - clinicFee;

  return {
    clinicFee: Math.round(clinicFee * 100) / 100,
    partnerCommission: Math.round(partnerCommission * 100) / 100,
    totalBenaveraRevenue: Math.round(totalBenaveraRevenue * 100) / 100,
    effectiveTakeRate: Math.round(effectiveTakeRate * 10000) / 10000,
    valorLiquidoClinica: Math.round(valorLiquidoClinica * 100) / 100,
    feePercent,
    partnerCommissionPercent,
  };
}
