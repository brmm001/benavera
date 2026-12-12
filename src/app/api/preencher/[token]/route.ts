// src/app/api/preencher/[token]/route.ts
// API pública (tokenizada) para o próprio cliente preencher o financiamento (Etapa 1 ou Etapa 2)

import { NextRequest, NextResponse, after } from 'next/server';
import { sql } from '@/lib/benavera-db';
import {
  createApplication,
  createNotification,
  logEvent,
  NewApplicationsBlockedError,
} from '@/lib/application-service';
import { reconcilePendingNewFinancingAlertsThrottled } from '@/lib/email-reports';
import {
  isValidClientLinkToken,
  validateStage2ExtraOnlyPayload,
} from '@/lib/client-financing-link';
import {
  FINANCING_CONSENT_VERSION,
  formatCep,
  formatCpfCnpj,
  formatPhoneBR,
  normalizeCreditModality,
  normalizeDateInput,
  validateStage1BasicPayload,
  validateStage2ComplementaryPayload,
} from '@/lib/financing-fields';
import {
  deriveUploaderLabel,
  getStage2DocTypeLabel,
  normalizeStage2DocType,
} from '@/lib/stage2-documents';
import {
  applyStage2OfferSelection,
  resolveStage2OfferFromApp,
} from '@/lib/stage2-offer';

async function loadLinkContext(token: string) {
  const rows = await sql`
    SELECT
      l.*,
      c.nome_fantasia AS clinic_nome,
      c.cidade AS clinic_cidade,
      c.estado AS clinic_estado,
      c.ativo AS clinic_ativo,
      a.protocol AS app_protocol,
      a.status AS app_status,
      a.stage2_status AS app_stage2_status,
      a.stage2_note AS app_stage2_note,
      a.stage2_data AS app_stage2_data,
      a.stage2_offer AS app_stage2_offer,
      a.patient_id AS app_patient_id,
      a.categoria AS app_categoria,
      a.procedimento AS app_procedimento,
      a.credit_modality AS app_credit_modality,
      a.valor_tratamento AS app_valor_tratamento,
      a.entrada AS app_entrada,
      a.valor_financiado AS app_valor_financiado,
      p.nome AS patient_nome,
      p.cpf AS patient_cpf,
      p.data_nascimento AS patient_nasc,
      p.sexo AS patient_sexo,
      p.estado_civil AS patient_estado_civil,
      p.nacionalidade AS patient_nacionalidade,
      p.naturalidade AS patient_naturalidade,
      p.alfabetizado AS patient_alfabetizado,
      p.telefone AS patient_telefone,
      p.celular AS patient_celular,
      p.email AS patient_email,
      p.nome_mae AS patient_nome_mae,
      p.nome_pai AS patient_nome_pai,
      p.rg_numero AS patient_rg_numero,
      p.rg_orgao_emissor AS patient_rg_orgao_emissor,
      p.rg_data_emissao AS patient_rg_data_emissao,
      p.rg_estado AS patient_rg_estado,
      p.beneficio_matricula AS patient_beneficio_matricula,
      p.cep AS patient_cep,
      p.logradouro AS patient_logradouro,
      p.numero AS patient_numero,
      p.bairro AS patient_bairro,
      p.complemento AS patient_complemento,
      p.cidade AS patient_cidade,
      p.estado AS patient_estado,
      p.referencias AS patient_referencias
    FROM client_financing_links l
    JOIN clinics c ON c.id = l.clinic_id
    LEFT JOIN applications a ON a.id = l.application_id
    LEFT JOIN patients p ON p.id = a.patient_id
    WHERE l.token = ${token}
    LIMIT 1
  `;
  return rows[0] || null;
}

function patientHasCompleteStage1(row: Record<string, any>): boolean {
  return Boolean(
    row.patient_cpf &&
      row.patient_nome &&
      row.patient_nasc &&
      row.patient_sexo &&
      row.patient_nacionalidade &&
      row.patient_naturalidade &&
      row.patient_alfabetizado &&
      row.patient_celular &&
      row.patient_email &&
      row.patient_nome_mae &&
      row.patient_rg_numero &&
      row.patient_rg_orgao_emissor &&
      row.patient_rg_data_emissao &&
      row.patient_rg_estado &&
      row.patient_beneficio_matricula &&
      row.patient_cep &&
      row.patient_logradouro &&
      row.patient_numero &&
      row.patient_bairro &&
      row.patient_cidade &&
      row.patient_estado &&
      Array.isArray(row.patient_referencias) &&
      row.patient_referencias.length > 0
  );
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const trimmed = (token || '').trim();
  if (!isValidClientLinkToken(trimmed)) {
    return NextResponse.json({ error: 'Link inválido.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    const row = await loadLinkContext(trimmed);
    if (!row || !row.clinic_ativo) {
      return NextResponse.json({ error: 'Link não encontrado ou indisponível.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }

    if (String(row.status) === 'REVOKED') {
      return NextResponse.json({ error: 'Este link foi cancelado pela clínica. Solicite um novo link.' }, { status: 410, headers: { 'Cache-Control': 'no-store' } });
    }

    const isExpired = row.expires_at ? new Date(String(row.expires_at)).getTime() < Date.now() : false;
    const hasSubmittedApp = Boolean(row.application_id);
    const stage2Pending = hasSubmittedApp && String(row.app_stage2_status || '') === 'PENDING';

    if (isExpired && !hasSubmittedApp) {
      return NextResponse.json({ error: 'Este link expirou. Solicite um novo link à clínica.' }, { status: 410, headers: { 'Cache-Control': 'no-store' } });
    }
    if (isExpired && String(row.mode) === 'STAGE2' && stage2Pending) {
      return NextResponse.json({ error: 'Este link da Etapa 2 expirou. Solicite um novo link à clínica.' }, { status: 410, headers: { 'Cache-Control': 'no-store' } });
    }

    // Registrar abertura
    await sql`
      UPDATE client_financing_links
      SET opens_count = opens_count + 1, last_opened_at = NOW(), updated_at = NOW()
      WHERE id = ${String(row.id)}::uuid
    `.catch(() => {});

    // Determinar estágio ativo para exibição ao cliente (sem vazar PII!)
    if (!hasSubmittedApp && String(row.mode) === 'STAGE1') {
      const valorTratamento = row.valor_tratamento ? Number(row.valor_tratamento) : null;
      const entrada = Number(row.entrada || 0);
      return NextResponse.json(
        {
          activeStage: 'STAGE1',
          creditModality: normalizeCreditModality(row.credit_modality),
          clinicNome: String(row.clinic_nome || 'Clínica Parceira'),
          clinicCidade: row.clinic_cidade ? String(row.clinic_cidade) : null,
          clinicEstado: row.clinic_estado ? String(row.clinic_estado) : null,
          categoria: String(row.categoria || 'odontologia'),
          procedimento: row.procedimento ? String(row.procedimento) : '',
          valorTratamento,
          entrada,
          valorFinanciado: valorTratamento ? Math.max(0, valorTratamento - entrada) : null,
          treatmentLocked: Boolean(valorTratamento && valorTratamento > 0),
          clientHintName: row.client_hint_name ? String(row.client_hint_name) : '',
          clientHintPhone: row.client_hint_phone ? String(row.client_hint_phone) : '',
          note: row.note ? String(row.note) : null,
          expiresAt: row.expires_at,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (stage2Pending) {
      const firstName = String(row.patient_nome || row.client_hint_name || '').trim().split(/\s+/)[0] || '';
      const needsBorrowerFicha = !patientHasCompleteStage1(row);
      const [docRows, proposalRows] = await Promise.all([
        sql`
          SELECT d.id, d.nome, d.tipo, d.tamanho, d.mime_type, d.status, d.notas, d.uploaded_by, d.created_at,
                 u.name AS uploader_name, u.role::text AS uploader_role
          FROM documents d
          LEFT JOIN users u ON u.id = d.uploaded_by
          WHERE d.application_id = ${String(row.application_id)}::uuid
          ORDER BY d.created_at DESC
        `,
        sql`
          SELECT valor_financiado, entrada, parcelas, valor_parcela, taxa_mensal, valor_total, selecionada, selecionada_at
          FROM proposals
          WHERE application_id = ${String(row.application_id)}::uuid AND ativa = true
          ORDER BY parcelas ASC, created_at ASC
        `,
      ]);
      const stage2Offer = resolveStage2OfferFromApp(row.app_stage2_offer, proposalRows);
      const existingDocuments = docRows.map((d: any) => {
        const uploader = deriveUploaderLabel(d);
        return {
          id: String(d.id),
          nome: String(d.nome || 'documento'),
          tipo: normalizeStage2DocType(d.tipo),
          tipo_label: getStage2DocTypeLabel(d.tipo),
          tamanho: Number(d.tamanho || 0),
          mime_type: String(d.mime_type || 'application/octet-stream'),
          status: String(d.status || 'UPLOADED'),
          notas: null,
          uploaded_by_label: uploader.label,
          uploaded_by_client: uploader.isClient,
          created_at: String(d.created_at),
        };
      });
      return NextResponse.json(
        {
          activeStage: 'STAGE2',
          protocol: String(row.app_protocol || ''),
          creditModality: normalizeCreditModality(row.app_credit_modality ?? row.credit_modality),
          clinicNome: String(row.clinic_nome || 'Clínica Parceira'),
          procedimento: String(row.app_procedimento || row.procedimento || ''),
          valorTratamento: Number(row.app_valor_tratamento || row.valor_tratamento || 0),
          entrada: Number(row.app_entrada || row.entrada || 0),
          valorFinanciado: Number(row.app_valor_financiado || 0),
          clientFirstName: firstName,
          stage2Note: row.app_stage2_note ? String(row.app_stage2_note) : (row.note ? String(row.note) : null),
          stage2Offer,
          needsBorrowerFicha,
          borrowerPrefill: needsBorrowerFicha
            ? {
                cpfCnpj: row.patient_cpf ? formatCpfCnpj(String(row.patient_cpf)) : '',
                nome: row.patient_nome ? String(row.patient_nome) : '',
                dataNascimento: normalizeDateInput(row.patient_nasc),
                celular: row.patient_celular ? formatPhoneBR(String(row.patient_celular)) : '',
                email: row.patient_email ? String(row.patient_email) : '',
                cep: row.patient_cep ? formatCep(String(row.patient_cep)) : '',
                logradouro: row.patient_logradouro ? String(row.patient_logradouro) : '',
                numero: row.patient_numero ? String(row.patient_numero) : '',
                bairro: row.patient_bairro ? String(row.patient_bairro) : '',
                complemento: row.patient_complemento ? String(row.patient_complemento) : '',
                cidade: row.patient_cidade ? String(row.patient_cidade) : '',
                estado: row.patient_estado ? String(row.patient_estado) : '',
              }
            : null,
          existingDocuments,
          expiresAt: row.expires_at,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // Já preenchido e enviado
    return NextResponse.json(
      {
        activeStage: 'COMPLETED',
        protocol: String(row.app_protocol || ''),
        clinicNome: String(row.clinic_nome || 'Clínica Parceira'),
        procedimento: String(row.app_procedimento || row.procedimento || ''),
        valorFinanciado: Number(row.app_valor_financiado || 0),
        applicationStatus: String(row.app_status || 'INTERNAL_REVIEW'),
        stage2Status: String(row.app_stage2_status || 'NOT_REQUESTED'),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Public Preencher GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar formulário.' }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const trimmed = (token || '').trim();
  if (!isValidClientLinkToken(trimmed)) {
    return NextResponse.json({ error: 'Link inválido.' }, { status: 404 });
  }

  try {
    const row = await loadLinkContext(trimmed);
    if (!row || !row.clinic_ativo) {
      return NextResponse.json({ error: 'Link não encontrado.' }, { status: 404 });
    }
    if (String(row.status) === 'REVOKED') {
      return NextResponse.json({ error: 'Este link foi cancelado pela clínica.' }, { status: 410 });
    }
    const isExpired = row.expires_at ? new Date(String(row.expires_at)).getTime() < Date.now() : false;
    if (isExpired) {
      return NextResponse.json({ error: 'Este link expirou. Solicite um novo link à clínica.' }, { status: 410 });
    }

    const body = await request.json();
    const ip = request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || '0.0.0.0';
    const clinicId = String(row.clinic_id);
    const hasSubmittedApp = Boolean(row.application_id);
    const stage2Pending = hasSubmittedApp && String(row.app_stage2_status || '') === 'PENDING';

    // ── SUBMISSÃO DA ETAPA 1 PELO PRÓPRIO CLIENTE (MODALIDADE + 5 DADOS BÁSICOS) ──
    if (!hasSubmittedApp && String(row.mode) === 'STAGE1') {
      if (!body.consentAccepted) {
        return NextResponse.json(
          { error: 'É necessário autorizar a consulta dos seus dados cadastrais e de crédito (LGPD).' },
          { status: 400 }
        );
      }
      if (!body.contactIfCreditAuthorized) {
        return NextResponse.json(
          { error: 'É necessário autorizar a Benavera a entrar em contato caso você tenha crédito disponível.' },
          { status: 400 }
        );
      }

      const rawStage1 = {
        ...(body.borrower && typeof body.borrower === 'object' ? body.borrower : body),
        creditModality: body.creditModality ?? body.borrower?.creditModality ?? row.credit_modality,
      };
      const validation = validateStage1BasicPayload(rawStage1);
      if (!validation.ok) {
        return NextResponse.json(
          { error: validation.errors[0], errors: validation.errors },
          { status: 400 }
        );
      }
      const d = validation.data;

      // Resolver dados do tratamento (travados pela clínica ou informados pelo cliente se aberto)
      const lockedValor = row.valor_tratamento ? Number(row.valor_tratamento) : 0;
      const valorTratamento = lockedValor > 0 ? lockedValor : Number(body.valorTratamento || 0);
      const entrada = lockedValor > 0 ? Number(row.entrada || 0) : Math.max(0, Number(body.entrada || 0));
      const valorFinanciado = Math.max(0, valorTratamento - entrada);
      const categoria = String(row.categoria || body.categoria || 'odontologia').slice(0, 100);
      const procedimento = String(row.procedimento || body.procedimento || 'Tratamento clínico').trim().slice(0, 255);

      if (!Number.isFinite(valorTratamento) || valorTratamento <= 0 || valorFinanciado <= 0) {
        return NextResponse.json(
          { error: 'Informe um valor de tratamento válido para financiar.' },
          { status: 400 }
        );
      }

      // Upsert do paciente na clínica com dados iniciais + endereço da Etapa 1 (preservando dados extras já cadastrados)
      const existingPatient = await sql`
        SELECT id FROM patients WHERE clinic_id = ${clinicId}::uuid AND cpf = ${d.cpfCnpj} LIMIT 1
      `;

      let patientId: string;
      if (existingPatient[0]) {
        patientId = String(existingPatient[0].id);
        await sql`
          UPDATE patients
          SET
            nome = ${d.nome},
            data_nascimento = ${d.dataNascimento}::date,
            celular = ${d.celular},
            email = ${d.email},
            cep = ${d.cep},
            logradouro = ${d.logradouro},
            numero = ${d.numero},
            bairro = ${d.bairro},
            complemento = ${d.complemento || null},
            cidade = ${d.cidade},
            estado = ${d.estado},
            updated_at = NOW()
          WHERE id = ${patientId}::uuid AND clinic_id = ${clinicId}::uuid
        `;
      } else {
        const insertedPatient = await sql`
          INSERT INTO patients (
            clinic_id, nome, cpf, data_nascimento, celular, email,
            cep, logradouro, numero, bairro, complemento, cidade, estado
          ) VALUES (
            ${clinicId}::uuid, ${d.nome}, ${d.cpfCnpj}, ${d.dataNascimento}::date, ${d.celular}, ${d.email},
            ${d.cep}, ${d.logradouro}, ${d.numero}, ${d.bairro}, ${d.complemento || null}, ${d.cidade}, ${d.estado}
          )
          RETURNING id
        `;
        patientId = String(insertedPatient[0].id);
      }

      const created = await createApplication({
        clinicId,
        patientId,
        categoria,
        procedimento: procedimento || 'Tratamento clínico',
        valorTratamento,
        entrada,
        createdByUserId: row.created_by_user_id ? String(row.created_by_user_id) : null,
        consentIp: ip,
        origin: 'CLIENT_LINK',
        creditModality: d.creditModality,
      });

      after(async () => {
        await reconcilePendingNewFinancingAlertsThrottled();
      });

      await sql`
        UPDATE client_financing_links
        SET
          application_id = ${created.id}::uuid,
          status = 'SUBMITTED',
          submitted_at = NOW(),
          updated_at = NOW()
        WHERE id = ${String(row.id)}::uuid
      `;

      await logEvent({
        applicationId: created.id,
        actorType: 'PATIENT',
        actorName: d.nome,
        event: 'CLIENT_SELF_SUBMITTED_STAGE1',
        ip,
        metadata: { linkId: String(row.id) },
      });

      // Notificar usuários ativos da clínica
      try {
        const clinicUsers = await sql`
          SELECT id FROM users WHERE clinic_id = ${clinicId}::uuid AND ativo = true
        `;
        await Promise.all(
          clinicUsers.map(u =>
            createNotification({
              userId: String(u.id),
              clinicId,
              tipo: 'CLIENT_LINK_SUBMITTED',
              titulo: `Cliente preencheu ficha — ${created.protocol}`,
              mensagem: `${d.nome} concluiu o preenchimento da Etapa 1 pelo link enviado.`,
              link: `/financiamentos/${created.id}`,
            })
          )
        );
      } catch (err) {
        console.error('[Client Link Stage1 Notification]', err);
      }

      return NextResponse.json(
        {
          success: true,
          stage: 'STAGE1',
          applicationId: created.id,
          protocol: created.protocol,
        },
        { status: 201, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // ── SUBMISSÃO DA ETAPA 2 (+ INFOS) PELO PRÓPRIO CLIENTE ────────────────
    if (stage2Pending && row.application_id) {
      if (body.consentAccepted === false || body.contactIfCreditAuthorized === false) {
        return NextResponse.json(
          {
            error:
              'É necessário confirmar a autorização para consulta dos seus dados e para a Benavera entrar em contato caso haja crédito disponível.',
          },
          { status: 400 }
        );
      }
      const applicationId = String(row.application_id);
      const needsBorrowerFicha = !patientHasCompleteStage1(row);

      let mergedStage2Data: Record<string, unknown>;
      let patientNameForLog = String(row.patient_nome || 'Cliente');

      if (needsBorrowerFicha) {
        const fullCheck = validateStage2ComplementaryPayload(
          { ...(body.borrower || {}), ...(body.extras || body) },
          { requireExtraInfo: true }
        );
        if (!fullCheck.ok) {
          return NextResponse.json(
            { error: fullCheck.errors[0], errors: fullCheck.errors },
            { status: 400 }
          );
        }
        const d = fullCheck.data;
        patientNameForLog = d.nome;
        mergedStage2Data = d as unknown as Record<string, unknown>;

        if (row.app_patient_id) {
          const refsJson = JSON.stringify(d.referencias);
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
              referencias = ${refsJson}::jsonb,
              profissao = ${d.profissao || null},
              vinculo = ${d.vinculo || null},
              renda_mensal = ${d.rendaMensal ?? null},
              updated_at = NOW()
            WHERE id = ${String(row.app_patient_id)}::uuid
          `;
        }
      } else {
        const extraCheck = validateStage2ExtraOnlyPayload(body.extras || body);
        if (!extraCheck.ok) {
          return NextResponse.json(
            { error: extraCheck.errors[0], errors: extraCheck.errors },
            { status: 400 }
          );
        }
        const ex = extraCheck.data;
        const prevStage2 =
          row.app_stage2_data && typeof row.app_stage2_data === 'object'
            ? (row.app_stage2_data as Record<string, unknown>)
            : {};

        mergedStage2Data = {
          ...prevStage2,
          cpfCnpj: String(row.patient_cpf || ''),
          nome: String(row.patient_nome || ''),
          dataNascimento: row.patient_nasc ? String(row.patient_nasc).slice(0, 10) : '',
          sexo: String(row.patient_sexo || ''),
          estadoCivil: String(row.patient_estado_civil || ''),
          nacionalidade: String(row.patient_nacionalidade || ''),
          naturalidade: String(row.patient_naturalidade || ''),
          alfabetizado: String(row.patient_alfabetizado || ''),
          telefone: String(row.patient_telefone || ''),
          celular: String(row.patient_celular || ''),
          email: String(row.patient_email || ''),
          nomeMae: String(row.patient_nome_mae || ''),
          nomePai: String(row.patient_nome_pai || ''),
          rgNumero: String(row.patient_rg_numero || ''),
          rgOrgaoEmissor: String(row.patient_rg_orgao_emissor || ''),
          rgDataEmissao: row.patient_rg_data_emissao ? String(row.patient_rg_data_emissao).slice(0, 10) : '',
          rgEstado: String(row.patient_rg_estado || ''),
          beneficioMatricula: String(row.patient_beneficio_matricula || ''),
          cep: String(row.patient_cep || ''),
          logradouro: String(row.patient_logradouro || ''),
          numero: String(row.patient_numero || ''),
          bairro: String(row.patient_bairro || ''),
          complemento: String(row.patient_complemento || ''),
          cidade: String(row.patient_cidade || ''),
          estado: String(row.patient_estado || ''),
          referencias: Array.isArray(row.patient_referencias) ? row.patient_referencias : [],
          ...ex,
        };

        if (row.app_patient_id) {
          await sql`
            UPDATE patients
            SET
              profissao = ${ex.profissao},
              vinculo = ${ex.vinculo},
              renda_mensal = ${ex.rendaMensal},
              updated_at = NOW()
            WHERE id = ${String(row.app_patient_id)}::uuid
          `;
        }
      }

      const proposalRows = await sql`
        SELECT valor_financiado, entrada, parcelas, valor_parcela, taxa_mensal, valor_total, selecionada, selecionada_at
        FROM proposals
        WHERE application_id = ${applicationId}::uuid AND ativa = true
        ORDER BY parcelas ASC, created_at ASC
      `;
      const currentOffer = resolveStage2OfferFromApp(row.app_stage2_offer, proposalRows);
      const updatedOffer = applyStage2OfferSelection(
        currentOffer,
        body.selectedParcelas ?? body.extras?.selectedParcelas
      );
      const updatedOfferJson = updatedOffer ? JSON.stringify(updatedOffer) : null;

      if (updatedOffer?.selectedParcelas) {
        mergedStage2Data = {
          ...mergedStage2Data,
          selectedParcelas: updatedOffer.selectedParcelas,
          selectedValorParcela: updatedOffer.selectedValorParcela,
        };
      }

      const stage2Json = JSON.stringify(mergedStage2Data);
      const oldStatus = String(row.app_status || 'AWAITING_CLINIC');

      await sql`
        UPDATE applications
        SET
          credit_stage = 2,
          stage2_status = 'SUBMITTED',
          stage2_submitted_at = NOW(),
          stage2_data = ${stage2Json}::jsonb,
          stage2_offer = CASE WHEN ${updatedOfferJson !== null} THEN ${updatedOfferJson}::jsonb ELSE stage2_offer END,
          status = 'INTERNAL_REVIEW'::application_status,
          internal_decision = 'PENDING'::internal_decision,
          updated_at = NOW()
        WHERE id = ${applicationId}::uuid
      `;

      await sql`
        UPDATE client_financing_links
        SET status = 'SUBMITTED', submitted_at = NOW(), updated_at = NOW()
        WHERE id = ${String(row.id)}::uuid
      `;

      await logEvent({
        applicationId,
        actorType: 'PATIENT',
        actorName: patientNameForLog,
        event: 'STAGE2_SUBMITTED',
        oldStatus,
        newStatus: 'INTERNAL_REVIEW',
        ip,
        metadata: {
          submittedByClientLink: true,
          linkId: String(row.id),
          consentVersion: FINANCING_CONSENT_VERSION,
          dataQueryAuthorized: true,
          benaveraContactIfCreditAuthorized: true,
          selectedParcelas: updatedOffer?.selectedParcelas ?? null,
          selectedValorParcela: updatedOffer?.selectedValorParcela ?? null,
        },
      });

      // Registrar consentimento v2.0 caso a etapa 2 tenha sido confirmada pelo cliente
      if (row.app_patient_id) {
        await sql`
          INSERT INTO consent_records (application_id, patient_id, user_id, consent_version, ip_address)
          VALUES (${applicationId}::uuid, ${String(row.app_patient_id)}::uuid, NULL, ${FINANCING_CONSENT_VERSION}, ${ip})
        `.catch(() => {});
      }

      // Notificar clínica e equipe Benavera
      try {
        const recipients = await sql`
          SELECT id, clinic_id, role::text AS role FROM users
          WHERE ativo = true
            AND (
              clinic_id = ${clinicId}::uuid
              OR role::text IN ('BENAVERA_ADMIN', 'BENAVERA_ANALYST')
            )
        `;
        await Promise.all(
          recipients.map(u => {
            const isStaffUser = String(u.role).startsWith('BENAVERA_');
            return createNotification({
              userId: String(u.id),
              clinicId,
              tipo: 'STAGE2_SUBMITTED',
              titulo: `Etapa 2 preenchida pelo cliente — ${String(row.app_protocol || '')}`,
              mensagem: `${patientNameForLog} enviou as informações complementares da Etapa 2 pelo link.`,
              link: isStaffUser ? `/admin/solicitacoes/${applicationId}` : `/financiamentos/${applicationId}`,
            });
          })
        );
      } catch (err) {
        console.error('[Client Link Stage2 Notification]', err);
      }

      return NextResponse.json(
        {
          success: true,
          stage: 'STAGE2',
          protocol: String(row.app_protocol || ''),
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      { error: 'Este formulário já foi enviado anteriormente.' },
      { status: 409 }
    );
  } catch (err) {
    if (err instanceof NewApplicationsBlockedError) {
      return NextResponse.json({ error: err.message }, { status: 403 });
    }
    console.error('[Public Preencher POST]', err);
    return NextResponse.json({ error: 'Não foi possível enviar o formulário.' }, { status: 500 });
  }
}
