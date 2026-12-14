// app/api/applications/[id]/action/route.ts
// Ações do analista Benavera na solicitação

import { NextRequest, NextResponse } from 'next/server';
import { getSession, hasPermission } from '@/lib/auth';
import {
  setInternalDecision,
  approveCreditDirectly,
  declineCreditDirectly,
  reopenApplicationForReview,
  requestFinancingStage2,
  updateFinancingStage2Offer,
  submitToPartner,
  recordPartnerResponse,
  createProposal,
  generateProposalToken,
  transitionStatus,
  logEvent,
} from '@/lib/application-service';
import { quoteAllPartners, syncPartnerStatus } from '@/lib/partners/hub';
import {
  normalizeBase64Document,
  resolveKonsigaAttemptByApplication,
  sendKonsigaConfirmationToken,
  uploadKonsigaInvoice,
} from '@/lib/partners/konsiga';
import {
  createPresencaCltOperationForApplication,
  generatePresencaTermForApplication,
  PresencaApiError,
  runPresencaCltSimulationForApplication,
  runPresencaFgtsSimulationForApplication,
} from '@/lib/partners/presenca';
import type { PresencaFormaCredito } from '@/lib/partners/presenca-catalogs';
import {
  cancelSomaProposal,
  createSomaProposalForApplication,
  exploreSomaNextBank,
  refreshSomaJourneyForApplication,
  resolveSomaAttemptByApplication,
  simulateSomaForApplication,
  SomaApiError,
  startSomaJourneyForApplication,
} from '@/lib/partners/soma';
import type { SomaBancarizadora, SomaTipoCalculo } from '@/lib/partners/soma-catalogs';
import { sql, type InternalDecision, type ApplicationStatus } from '@/lib/benavera-db';
import { notifyApplicationStatusEmails } from '@/lib/email-reports';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const { id } = await params;
  const body = await request.json();
  const { action } = body;

  try {
    switch (action) {
      // ── Decisão interna Benavera ──────────────────────────────────────────
      case 'set_internal_decision': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { decision, note } = body as { decision: InternalDecision; note?: string };
        const result = await setInternalDecision(id, decision, session, note);
        return NextResponse.json(result);
      }

      // ── Aprovar crédito diretamente ───────────────────────────────────────
      case 'approve_credit': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { note } = body as { note?: string };
        const result = await approveCreditDirectly(id, session, note);
        return NextResponse.json(result, { status: result.success ? 200 : 400 });
      }

      // ── Negar / recusar crédito em qualquer etapa ativa ───────────────────
      case 'decline_credit': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { reason, note } = body as { reason?: string; note?: string };
        const result = await declineCreditDirectly(id, session, reason || note);
        return NextResponse.json(result, { status: result.success ? 200 : 400 });
      }

      // ── Reabrir solicitação para nova análise ─────────────────────────────
      case 'reopen_review': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { note } = body as { note?: string };
        const result = await reopenApplicationForReview(id, session, note);
        return NextResponse.json(result, { status: result.success ? 200 : 400 });
      }

      // ── Liberar Etapa 1 e solicitar Etapa 2 (+ oferta pré-aprovada) ───────
      case 'request_stage2': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { note, stage2Offer } = body as { note?: string; stage2Offer?: unknown };
        const result = await requestFinancingStage2(id, session, note, stage2Offer);
        return NextResponse.json(result, { status: result.success ? 200 : 400 });
      }

      // ── Atualizar oferta pré-aprovada da Etapa 2 (total liberado + parcelas)
      case 'update_stage2_offer': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { stage2Offer } = body as { stage2Offer?: unknown };
        const result = await updateFinancingStage2Offer(id, session, stage2Offer);
        return NextResponse.json(result, { status: result.success ? 200 : 400 });
      }

      // ── Consultar todas as financeiras integradas (fan-out) ───────────────
      case 'quote_all_partners': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const result = await quoteAllPartners(id, session);
        return NextResponse.json(result);
      }

      // ── Encaminhar para parceiro ──────────────────────────────────────────
      case 'submit_to_partner': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { partnerId } = body as { partnerId: string };
        if (!partnerId) return NextResponse.json({ error: 'Parceiro obrigatório.' }, { status: 400 });
        const result = await submitToPartner(id, partnerId, session);
        return NextResponse.json(result);
      }

      // ── Registrar retorno do parceiro ─────────────────────────────────────
      case 'record_partner_response': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { attemptId, result: partnerResult } = body;
        const result = await recordPartnerResponse(attemptId, id, partnerResult, session);
        return NextResponse.json(result);
      }

      // ── Criar proposta ────────────────────────────────────────────────────
      case 'create_proposal': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { proposalData } = body;
        const result = await createProposal({ ...proposalData, applicationId: id, createdBy: session.userId });
        return NextResponse.json(result);
      }

      // ── Gerar link para paciente ──────────────────────────────────────────
      case 'generate_patient_link': {
        const allowedRoles = ['CLINIC_ADMIN', 'CLINIC_ATTENDANT', 'BENAVERA_ADMIN', 'BENAVERA_ANALYST'];
        if (!allowedRoles.includes(session.role)) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const token = await generateProposalToken(id, session.userId);
        const baseUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://www.benavera.com.br';
        await notifyApplicationStatusEmails(id, 'OFFERS_AVAILABLE', { proposalToken: token }).catch(() => {});
        return NextResponse.json({ token, url: `${baseUrl}/proposta/${token}` });
      }

      // ── Transição de status geral ─────────────────────────────────────────
      case 'transition_status': {
        const { newStatus, note, declineReason, cancelReason } = body as {
          newStatus: ApplicationStatus;
          note?: string;
          declineReason?: string;
          cancelReason?: string;
        };

        // Verificar permissão para cancelar (clínica pode cancelar suas próprias)
        if (newStatus === 'CANCELLED') {
          const allowedRoles = ['CLINIC_ADMIN', 'BENAVERA_ADMIN', 'BENAVERA_ANALYST'];
          if (!allowedRoles.includes(session.role)) {
            return NextResponse.json({ error: 'Sem permissão para cancelar.' }, { status: 403 });
          }
        } else if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }

        const result = await transitionStatus(id, newStatus, session, { note, declineReason, cancelReason });
        return NextResponse.json(result);
      }

      // ── Registrar contrato ────────────────────────────────────────────────
      case 'register_contract': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { contractUrl, contractProvider, contractId } = body;
        const { sql } = await import('@/lib/benavera-db');
        await sql`
          UPDATE applications
          SET contract_url = ${contractUrl || null},
              contract_provider = ${contractProvider || null},
              contract_id = ${contractId || null},
              contract_status = 'SENT',
              status = 'CONTRACT_SENT',
              updated_at = NOW()
          WHERE id = ${id}
        `;
        notifyApplicationStatusEmails(id, 'CONTRACT_SENT', { contractUrl: contractUrl || null }).catch(() => {});
        return NextResponse.json({ success: true });
      }

      // ── Confirmar assinatura do contrato ──────────────────────────────────
      case 'confirm_contract_signed': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        await sql`
          UPDATE applications
          SET contract_status = 'SIGNED',
              contract_signed_at = NOW(),
              status = 'CONTRACT_SIGNED',
              updated_at = NOW()
          WHERE id = ${id}
        `;
        notifyApplicationStatusEmails(id, 'CONTRACT_SIGNED').catch(() => {});
        return NextResponse.json({ success: true });
      }

      // ── Konsiga: sincronizar status e capturar link de assinatura (apenas backoffice) ─
      case 'konsiga_sync_status': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const result = await syncPartnerStatus(id, 'konsiga');
        if (!result.success) {
          return NextResponse.json(result, { status: 400 });
        }
        return NextResponse.json(result);
      }

      // ── Konsiga: reenviar token SMS de confirmação ao paciente (apenas backoffice) ─
      case 'konsiga_send_sms': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const ctx = await resolveKonsigaAttemptByApplication(id);
        if (!ctx) {
          return NextResponse.json(
            { success: false, error: 'Nenhuma transação Konsiga ativa nesta solicitação.' },
            { status: 400 }
          );
        }
        const smsRes = await sendKonsigaConfirmationToken(ctx.transactionId, ctx.clinicCnpj);
        if (!smsRes.sucesso) {
          return NextResponse.json(
            {
              success: false,
              error: smsRes.erros?.join('; ') || smsRes.mensagem || 'Falha ao enviar SMS.',
            },
            { status: 422 }
          );
        }
        await sql`
          UPDATE funding_attempts
          SET
            external_step = CASE
              WHEN external_step IN ('PROPOSTA_COMPLETA_ENVIADA', 'ASSINATURA_DISPONIVEL', 'NF_ENVIADA', 'CREDITO_EFETUADO')
                THEN external_step
              ELSE 'TOKEN_SMS_ENVIADO'
            END,
            updated_at = NOW()
          WHERE id = ${ctx.attemptId}
        `;
        await logEvent({
          applicationId: id,
          actorType: 'USER',
          actorId: session.userId,
          actorName: session.name,
          event: 'KONSIGA_SMS_SENT',
          metadata: { partner: 'konsiga', transactionId: ctx.transactionId },
        });
        return NextResponse.json({
          success: true,
          message: 'Token SMS reenviado ao celular do paciente.',
        });
      }

      // ── Konsiga: enviar Nota Fiscal / Recibo (Base64) para liberar repasse (apenas backoffice) ─
      case 'konsiga_upload_invoice': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { nfBase64, fileName } = body as { nfBase64?: string; fileName?: string };
        const norm = normalizeBase64Document(nfBase64 || '', 8 * 1024 * 1024);
        if (!norm.ok) {
          return NextResponse.json({ success: false, error: norm.error }, { status: 400 });
        }
        const ctx = await resolveKonsigaAttemptByApplication(id);
        if (!ctx) {
          return NextResponse.json(
            { success: false, error: 'Nenhuma transação Konsiga ativa nesta solicitação.' },
            { status: 400 }
          );
        }
        const invRes = await uploadKonsigaInvoice(ctx.transactionId, ctx.clinicCnpj, norm.base64);
        if (!invRes.sucesso || invRes.data?.salvo === false) {
          return NextResponse.json(
            {
              success: false,
              error: invRes.erros?.join('; ') || invRes.mensagem || 'A Konsiga recusou o envio da NF.',
            },
            { status: 422 }
          );
        }
        await sql`
          UPDATE funding_attempts
          SET external_step = 'NF_ENVIADA', updated_at = NOW()
          WHERE id = ${ctx.attemptId}
        `;
        await logEvent({
          applicationId: id,
          actorType: 'USER',
          actorId: session.userId,
          actorName: session.name,
          event: 'KONSIGA_INVOICE_UPLOADED',
          metadata: {
            partner: 'konsiga',
            transactionId: ctx.transactionId,
            fileName: fileName ? String(fileName).slice(0, 120) : null,
            bytes: norm.bytes,
          },
        });
        return NextResponse.json({
          success: true,
          salvo: true,
          message: 'Nota Fiscal enviada com sucesso para a Konsiga.',
        });
      }

      // ── Presença Bank: gerar link de Termo Dataprev (CLT — Passo 01) ──────
      case 'presenca_generate_term': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        try {
          const termo = await generatePresencaTermForApplication(id);
          await logEvent({
            applicationId: id,
            actorType: 'USER',
            actorId: session.userId,
            actorName: session.name,
            event: 'PRESENCA_TERM_GENERATED',
            metadata: {
              partner: 'presenca',
              autorizacaoId: termo.autorizacaoId,
            },
          });
          return NextResponse.json({
            success: true,
            autorizacaoId: termo.autorizacaoId,
            shortUrl: termo.shortUrl,
            message: 'Link do Termo Dataprev gerado! Envie ao cliente para autorizar a consulta CLT.',
          });
        } catch (err) {
          const status = err instanceof PresencaApiError && err.status >= 400 && err.status < 500 ? err.status : 400;
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao gerar Termo Dataprev no Presença Bank.',
              ...(err instanceof PresencaApiError && err.code ? { code: err.code } : {}),
            },
            { status }
          );
        }
      }

      // ── Presença Bank: consultar vínculos, margem e tabelas CLT (v6) ──────
      case 'presenca_simulate_clt': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { valorParcelaDesejado } = body as { valorParcelaDesejado?: number };
        try {
          const sim = await runPresencaCltSimulationForApplication(id, {
            valorParcelaDesejado:
              typeof valorParcelaDesejado === 'number' && valorParcelaDesejado > 0
                ? valorParcelaDesejado
                : undefined,
            createdByUserId: session.userId,
          });
          await logEvent({
            applicationId: id,
            actorType: 'USER',
            actorId: session.userId,
            actorName: session.name,
            event: 'PRESENCA_CLT_SIMULATED',
            metadata: {
              partner: 'presenca',
              margemDisponivel: sim.margem.valorMargemDisponivel,
              tablesCount: sim.tables.length,
              offersInserted: sim.offersInserted,
            },
          });
          return NextResponse.json({
            success: true,
            vinculo: sim.vinculo,
            margem: sim.margem,
            tables: sim.tables,
            offersInserted: sim.offersInserted,
            message:
              sim.tables.length > 0
                ? `${sim.tables.length} tabela(s) CLT encontrada(s) no Presença Bank!`
                : 'Margem consultada, mas nenhuma tabela CLT elegível retornada.',
          });
        } catch (err) {
          const status = err instanceof PresencaApiError && err.status >= 400 && err.status < 500 ? err.status : 400;
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao consultar tabelas CLT no Presença Bank.',
              ...(err instanceof PresencaApiError && err.code ? { code: err.code } : {}),
            },
            { status }
          );
        }
      }

      // ── Presença Bank: consultar agrupamentos e simulação FGTS ────────────
      case 'presenca_simulate_fgts': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        try {
          const fgts = await runPresencaFgtsSimulationForApplication(id);
          await logEvent({
            applicationId: id,
            actorType: 'USER',
            actorId: session.userId,
            actorName: session.name,
            event: 'PRESENCA_FGTS_SIMULATED',
            metadata: {
              partner: 'presenca',
              agrupamentosCount: fgts.agrupamentos.length,
              simulacoesCount: fgts.simulacoes.length,
            },
          });
          return NextResponse.json({
            success: true,
            agrupamentos: fgts.agrupamentos,
            simulacoes: fgts.simulacoes,
            message:
              fgts.simulacoes.length > 0
                ? `${fgts.simulacoes.length} opção(ões) FGTS disponível(is) no Presença Bank!`
                : 'Nenhuma oferta FGTS disponível para este CPF no momento.',
          });
        } catch (err) {
          const status = err instanceof PresencaApiError && err.status >= 400 && err.status < 500 ? err.status : 400;
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao consultar FGTS no Presença Bank.',
              ...(err instanceof PresencaApiError && err.code ? { code: err.code } : {}),
            },
            { status }
          );
        }
      }

      // ── Presença Bank: criar operação CLT (POST /v3/operacoes) ────────────
      case 'presenca_create_operation': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const {
          tabelaId,
          prazo,
          valorParcela,
          type,
          formaCredito,
          chavePix,
          codigoBanco,
          agencia,
          conta,
          digitoConta,
        } = body as {
          tabelaId?: number;
          prazo?: number;
          valorParcela?: number;
          type?: string;
          formaCredito?: PresencaFormaCredito;
          chavePix?: string;
          codigoBanco?: string;
          agencia?: string;
          conta?: string;
          digitoConta?: string;
        };

        if (!tabelaId || !prazo || !valorParcela) {
          return NextResponse.json(
            { success: false, error: 'Selecione uma tabela (tabelaId, prazo e valorParcela).' },
            { status: 400 }
          );
        }

        try {
          const created = await createPresencaCltOperationForApplication(id, {
            tabelaId: Number(tabelaId),
            prazo: Number(prazo),
            valorParcela: Number(valorParcela),
            type,
            formaCredito,
            chavePix,
            codigoBanco,
            agencia,
            conta,
            digitoConta,
          });
          await logEvent({
            applicationId: id,
            actorType: 'USER',
            actorId: session.userId,
            actorName: session.name,
            event: 'PRESENCA_OPERATION_CREATED',
            metadata: {
              partner: 'presenca',
              operacaoId: created.operacaoId,
              tabelaId: Number(tabelaId),
              prazo: Number(prazo),
              hasFormalizationLink: Boolean(created.formalizationLink),
            },
          });
          return NextResponse.json({
            success: true,
            operacaoId: created.operacaoId,
            formalizationLink: created.formalizationLink,
            message: created.formalizationLink
              ? `Operação #${created.operacaoId} criada e link de formalização pronto!`
              : `Operação #${created.operacaoId} criada no Presença Bank! Sincronize em instantes para obter o link de formalização.`,
          });
        } catch (err) {
          const status = err instanceof PresencaApiError && err.status >= 400 && err.status < 500 ? err.status : 400;
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao criar operação no Presença Bank.',
              ...(err instanceof PresencaApiError && err.code ? { code: err.code } : {}),
            },
            { status }
          );
        }
      }

      // ── Presença Bank: sincronizar status e link de formalização ──────────
      case 'presenca_sync_status': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const result = await syncPartnerStatus(id, 'presenca');
        if (!result.success) {
          return NextResponse.json(result, { status: 400 });
        }
        return NextResponse.json(result);
      }

      // ── Soma BP2: iniciar (ou reaproveitar) Consulta Unificada multi-banca ─
      case 'soma_start_journey': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        try {
          const res = await startSomaJourneyForApplication(id);
          await logEvent({
            applicationId: id,
            actorType: 'USER',
            actorId: session.userId,
            actorName: session.name,
            event: 'SOMA_JOURNEY_STARTED',
            metadata: {
              partner: 'soma',
              jornadaId: res.jornada.jornadaId,
              statusId: res.detail?.statusId ?? res.jornada.statusId,
              reaproveitada: res.jornada.reaproveitada,
            },
          });
          return NextResponse.json({
            success: true,
            jornada: res.detail ?? res.jornada,
            message: res.jornada.linkAceite
              ? 'Consulta Unificada iniciada! Envie o link de aceite ao cliente.'
              : `Consulta Unificada atualizada (${res.detail?.statusNome || res.jornada.statusNome}).`,
          });
        } catch (err) {
          const status = err instanceof SomaApiError && err.status >= 400 && err.status < 500 ? err.status : 400;
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao iniciar Consulta Unificada na Soma BP2.',
              ...(err instanceof SomaApiError && err.code ? { code: err.code } : {}),
            },
            { status }
          );
        }
      }

      // ── Soma BP2: atualizar estado da Consulta Unificada ──────────────────
      case 'soma_refresh_journey': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        try {
          const res = await refreshSomaJourneyForApplication(id, session.userId);
          return NextResponse.json({
            success: true,
            jornada: res.detail,
            offersInserted: res.offersInserted,
            message: `Jornada Soma: ${res.detail.statusNome}${res.detail.bancaElegivel ? ` (${res.detail.bancaElegivel})` : ''}.`,
          });
        } catch (err) {
          const status = err instanceof SomaApiError && err.status >= 400 && err.status < 500 ? err.status : 400;
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao atualizar jornada Soma BP2.',
            },
            { status }
          );
        }
      }

      // ── Soma BP2: simular na bancarizadora elegível da jornada ────────────
      case 'soma_simulate': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { bancarizadora, tipoCalculo, valor, parcelas, comSeguro } = body as {
          bancarizadora?: SomaBancarizadora;
          tipoCalculo?: SomaTipoCalculo;
          valor?: number;
          parcelas?: number;
          comSeguro?: boolean;
        };
        try {
          const res = await simulateSomaForApplication(id, {
            bancarizadora,
            tipoCalculo,
            valor: typeof valor === 'number' && valor > 0 ? valor : undefined,
            parcelas: typeof parcelas === 'number' && parcelas > 0 ? parcelas : undefined,
            comSeguro,
            createdByUserId: session.userId,
          });
          await logEvent({
            applicationId: id,
            actorType: 'USER',
            actorId: session.userId,
            actorName: session.name,
            event: 'SOMA_SIMULATED',
            metadata: {
              partner: 'soma',
              simId: res.simulacao.simId,
              bancarizadora: res.simulacao.simBancarizadora,
              valorLiquido: res.simulacao.simValorLiquido,
              prazo: res.simulacao.simPrazo,
            },
          });
          return NextResponse.json({
            success: true,
            simulacao: res.simulacao,
            offersInserted: res.offersInserted,
            message: `Simulação Soma (${res.simulacao.simBancarizadora}): ${res.simulacao.simPrazo}x de R$ ${res.simulacao.simValorParcela.toFixed(2)} — libera R$ ${res.simulacao.simValorLiquido.toFixed(2)}.`,
          });
        } catch (err) {
          const status = err instanceof SomaApiError && err.status >= 400 && err.status < 500 ? err.status : 400;
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao simular na Soma BP2.',
            },
            { status }
          );
        }
      }

      // ── Soma BP2: explorar próxima bancarizadora da cascata ───────────────
      case 'soma_next_bank': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        try {
          const attempt = await resolveSomaAttemptByApplication(id);
          const jornadaId =
            (typeof attempt?.resposta?.jornadaId === 'string' && attempt.resposta.jornadaId) ||
            attempt?.externalId ||
            null;
          if (!jornadaId) {
            return NextResponse.json(
              { success: false, error: 'Nenhuma jornada Soma BP2 ativa nesta solicitação.' },
              { status: 400 }
            );
          }
          await exploreSomaNextBank(jornadaId);
          await logEvent({
            applicationId: id,
            actorType: 'USER',
            actorId: session.userId,
            actorName: session.name,
            event: 'SOMA_EXPLORE_NEXT_BANK',
            metadata: { partner: 'soma', jornadaId },
          });
          return NextResponse.json({
            success: true,
            message: 'Consulta enviada para a próxima bancarizadora da cascata Soma BP2!',
          });
        } catch (err) {
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao explorar próxima bancarizadora.',
            },
            { status: 400 }
          );
        }
      }

      // ── Soma BP2: cadastrar cliente + proposta na bancarizadora ───────────
      case 'soma_create_proposal': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const {
          simulacaoId,
          bancarizadora,
          chavePix,
          codigoBanco,
          agencia,
          conta,
          digitoConta,
        } = body as {
          simulacaoId?: string;
          bancarizadora?: SomaBancarizadora;
          chavePix?: string;
          codigoBanco?: string;
          agencia?: string;
          conta?: string;
          digitoConta?: string;
        };
        if (!simulacaoId) {
          return NextResponse.json(
            { success: false, error: 'Selecione uma simulação (simulacaoId) para cadastrar a proposta.' },
            { status: 400 }
          );
        }
        try {
          const created = await createSomaProposalForApplication(id, {
            simulacaoId,
            bancarizadora,
            chavePix,
            codigoBanco,
            agencia,
            conta,
            digitoConta,
          });
          await logEvent({
            applicationId: id,
            actorType: 'USER',
            actorId: session.userId,
            actorName: session.name,
            event: 'SOMA_PROPOSAL_CREATED',
            metadata: {
              partner: 'soma',
              proId: created.proposta.proId,
              bancarizadora: created.proposta.proBancarizadora,
              hasSigningUrl: Boolean(created.signingUrl),
            },
          });
          return NextResponse.json({
            success: true,
            proposta: created.proposta,
            signingUrl: created.signingUrl,
            message: created.signingUrl
              ? `Proposta Soma (${created.proposta.proBancarizadora}) cadastrada com link de assinatura pronto!`
              : `Proposta Soma (${created.proposta.proBancarizadora}) cadastrada (${created.proposta.proStatusNome}).`,
          });
        } catch (err) {
          const status = err instanceof SomaApiError && err.status >= 400 && err.status < 500 ? err.status : 400;
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao cadastrar proposta na Soma BP2.',
              ...(err instanceof SomaApiError && err.camposFaltantes
                ? { camposFaltantes: err.camposFaltantes }
                : {}),
            },
            { status }
          );
        }
      }

      // ── Soma BP2: sincronizar status da proposta ──────────────────────────
      case 'soma_sync_status': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const result = await syncPartnerStatus(id, 'soma');
        if (!result.success) {
          return NextResponse.json(result, { status: 400 });
        }
        return NextResponse.json(result);
      }

      // ── Soma BP2: cancelar proposta ativa ─────────────────────────────────
      case 'soma_cancel_proposal': {
        if (!hasPermission(session.role, 'APPROVE_REJECT_INTERNAL')) {
          return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
        }
        const { motivoCancelamento } = body as { motivoCancelamento?: string };
        try {
          const attempt = await resolveSomaAttemptByApplication(id);
          if (!attempt?.transactionId) {
            return NextResponse.json(
              { success: false, error: 'Nenhuma proposta Soma BP2 ativa para cancelar.' },
              { status: 400 }
            );
          }
          await cancelSomaProposal(
            attempt.transactionId,
            motivoCancelamento || 'Cancelado pela mesa Benavera'
          );
          await sql`
            UPDATE funding_attempts
            SET external_status = 'Cancelada', external_step = 'PROPOSTA_CANCELADA', updated_at = NOW()
            WHERE id = ${attempt.attemptId}::uuid
          `;
          await logEvent({
            applicationId: id,
            actorType: 'USER',
            actorId: session.userId,
            actorName: session.name,
            event: 'SOMA_PROPOSAL_CANCELLED',
            metadata: { partner: 'soma', proId: attempt.transactionId },
          });
          return NextResponse.json({
            success: true,
            message: 'Proposta cancelada na Soma BP2.',
          });
        } catch (err) {
          return NextResponse.json(
            {
              success: false,
              error: err instanceof Error ? err.message : 'Falha ao cancelar proposta na Soma BP2.',
            },
            { status: 400 }
          );
        }
      }

      default:
        return NextResponse.json({ error: 'Ação desconhecida.' }, { status: 400 });
    }
  } catch (err) {
    console.error('[Application Action]', err);
    return NextResponse.json({ error: 'Erro ao executar ação.' }, { status: 500 });
  }
}
