// src/app/api/applications/client-link/route.ts
// Geração, listagem e revogação de links públicos para o cliente preencher o financiamento (Etapa 1 ou Etapa 2)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { logEvent } from '@/lib/application-service';
import {
  buildClientFinancingUrl,
  buildClientWhatsAppShareUrl,
  generateClientLinkToken,
  type ClientFinancingLinkMode,
} from '@/lib/client-financing-link';
import { formatPhoneBR, normalizeCreditModality } from '@/lib/financing-fields';

const ALLOWED_ROLES = [
  'CLINIC_ADMIN',
  'CLINIC_ATTENDANT',
  'BENAVERA_ADMIN',
  'BENAVERA_ANALYST',
];

async function resolveSafeUserId(userId?: string | null): Promise<string | null> {
  if (!userId) return null;
  try {
    const rows = await sql`SELECT id FROM users WHERE id = ${userId}::uuid LIMIT 1`;
    return rows[0] ? String(rows[0].id) : null;
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!ALLOWED_ROLES.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  const staff = isBenaveraStaff(session.role);
  const { searchParams } = new URL(request.url);
  const applicationId = searchParams.get('applicationId') || null;
  const clinicIdParam = searchParams.get('clinicId') || null;
  const effectiveClinicId = staff ? clinicIdParam : session.clinicId;

  if (!staff && !effectiveClinicId) {
    return NextResponse.json({ links: [] });
  }

  try {
    const rows = await sql`
      SELECT
        l.id, l.token, l.clinic_id, l.application_id, l.mode, l.credit_modality,
        l.categoria, l.procedimento, l.valor_tratamento, l.entrada,
        l.client_hint_name, l.client_hint_phone, l.note,
        l.status, l.opens_count, l.last_opened_at, l.submitted_at, l.expires_at, l.created_at,
        a.protocol, a.status AS application_status, a.stage2_status,
        c.nome_fantasia AS clinic_nome
      FROM client_financing_links l
      LEFT JOIN applications a ON a.id = l.application_id
      LEFT JOIN clinics c ON c.id = l.clinic_id
      WHERE (${effectiveClinicId}::uuid IS NULL OR l.clinic_id = ${effectiveClinicId}::uuid)
        AND (${applicationId}::uuid IS NULL OR l.application_id = ${applicationId}::uuid)
      ORDER BY l.created_at DESC
      LIMIT 40
    `;

    const origin = request.headers.get('origin') || undefined;
    const links = rows.map(r => {
      const expired = r.expires_at ? new Date(String(r.expires_at)).getTime() < Date.now() : false;
      const effectiveStatus = r.status === 'OPEN' && expired ? 'EXPIRED' : String(r.status);
      const url = buildClientFinancingUrl(String(r.token), origin);
      return {
        ...r,
        status: effectiveStatus,
        url,
        whatsappUrl: buildClientWhatsAppShareUrl({
          phone: r.client_hint_phone ? String(r.client_hint_phone) : null,
          clientName: r.client_hint_name ? String(r.client_hint_name) : null,
          clinicName: r.clinic_nome ? String(r.clinic_nome) : null,
          url,
          mode: (String(r.mode || 'STAGE1') as ClientFinancingLinkMode),
          procedimento: r.procedimento ? String(r.procedimento) : null,
        }),
      };
    });

    return NextResponse.json({ links }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Client Financing Link GET]', err);
    return NextResponse.json({ error: 'Erro ao listar links.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!ALLOWED_ROLES.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  const staff = isBenaveraStaff(session.role);

  try {
    const body = await request.json().catch(() => ({}));
    const requestedMode: ClientFinancingLinkMode =
      String(body.mode || 'STAGE1').toUpperCase() === 'STAGE2' ? 'STAGE2' : 'STAGE1';
    const expiresInDays = Math.min(30, Math.max(1, Number(body.expiresInDays) || 7));
    const expiresAt = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
    const safeUserId = await resolveSafeUserId(session.userId);
    const origin = request.headers.get('origin') || undefined;

    if (requestedMode === 'STAGE2') {
      const applicationId = String(body.applicationId || '').trim();
      if (!applicationId) {
        return NextResponse.json({ error: 'Solicitação obrigatória para gerar link da Etapa 2.' }, { status: 400 });
      }

      const appRows = await sql`
        SELECT a.id, a.protocol, a.clinic_id, a.status, a.stage2_status, a.stage2_note,
               a.categoria, a.procedimento, a.valor_tratamento, a.entrada,
               p.nome AS patient_nome, p.celular AS patient_celular,
               c.nome_fantasia AS clinic_nome
        FROM applications a
        LEFT JOIN patients p ON p.id = a.patient_id
        LEFT JOIN clinics c ON c.id = a.clinic_id
        WHERE a.id = ${applicationId}::uuid
        LIMIT 1
      `;
      const app = appRows[0];
      if (!app) {
        return NextResponse.json({ error: 'Solicitação não encontrada.' }, { status: 404 });
      }
      if (!staff && String(app.clinic_id) !== String(session.clinicId || '')) {
        return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
      }
      if (['PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(String(app.status))) {
        return NextResponse.json({ error: 'Esta solicitação já foi concluída.' }, { status: 400 });
      }
      if (String(app.stage2_status || '') !== 'PENDING') {
        return NextResponse.json(
          { error: 'Libere a Etapa 2 primeiro para gerar o link de informações complementares.' },
          { status: 409 }
        );
      }

      const token = generateClientLinkToken();
      const note = body.note ? String(body.note).trim() : (app.stage2_note ? String(app.stage2_note) : null);
      const clientHintName = app.patient_nome ? String(app.patient_nome) : null;
      const clientHintPhone = app.patient_celular ? formatPhoneBR(String(app.patient_celular)) : null;

      const inserted = await sql`
        INSERT INTO client_financing_links (
          token, clinic_id, created_by_user_id, application_id, mode,
          categoria, procedimento, valor_tratamento, entrada,
          client_hint_name, client_hint_phone, note, status, expires_at
        ) VALUES (
          ${token}, ${String(app.clinic_id)}::uuid, ${safeUserId}, ${applicationId}::uuid, 'STAGE2',
          ${app.categoria || null}, ${app.procedimento || null},
          ${app.valor_tratamento ?? null}, ${Number(app.entrada || 0)},
          ${clientHintName}, ${clientHintPhone}, ${note}, 'OPEN', ${expiresAt.toISOString()}
        )
        RETURNING id, token, expires_at
      `;

      await logEvent({
        applicationId,
        actorType: 'USER',
        actorId: safeUserId || undefined,
        actorName: session.name,
        event: 'STAGE2_CLIENT_LINK_GENERATED',
        metadata: { linkId: String(inserted[0].id), expiresAt: expiresAt.toISOString() },
      });

      const url = buildClientFinancingUrl(token, origin);
      const whatsappUrl = buildClientWhatsAppShareUrl({
        phone: clientHintPhone,
        clientName: clientHintName,
        clinicName: app.clinic_nome ? String(app.clinic_nome) : null,
        url,
        mode: 'STAGE2',
        procedimento: app.procedimento ? String(app.procedimento) : null,
      });

      return NextResponse.json(
        {
          success: true,
          id: String(inserted[0].id),
          token,
          mode: 'STAGE2',
          url,
          whatsappUrl,
          expiresAt: expiresAt.toISOString(),
        },
        { status: 201, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // ── MODO STAGE1: Link para cliente preencher novo financiamento completo ──
    const clinicId = staff ? String(body.clinicId || session.clinicId || '').trim() : String(session.clinicId || '').trim();
    if (!clinicId) {
      return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });
    }

    const clinicRows = await sql`
      SELECT c.id, c.nome_fantasia, c.ativo, c.allow_new_applications, c.new_applications_block_reason,
             cs.status AS sub_status, cs.is_exempt AS sub_exempt, cs.current_period_end AS sub_period_end
      FROM clinics c
      LEFT JOIN clinic_subscriptions cs ON cs.clinic_id = c.id
      WHERE c.id = ${clinicId}::uuid
      LIMIT 1
    `;
    const clinic = clinicRows[0];
    if (!clinic || !clinic.ativo) {
      return NextResponse.json({ error: 'Clínica inativa ou não encontrada.' }, { status: 403 });
    }
    const subStatus = String(clinic.sub_status || 'EXEMPT');
    const subExempt = clinic.sub_exempt === undefined || clinic.sub_exempt === null ? true : Boolean(clinic.sub_exempt);
    const periodEndMs = clinic.sub_period_end ? Date.parse(String(clinic.sub_period_end)) : NaN;
    const subBlocked =
      !subExempt &&
      (subStatus === 'SUSPENDED' ||
        subStatus === 'PAST_DUE' ||
        (subStatus === 'CANCELLED' && !(Number.isFinite(periodEndMs) && periodEndMs > Date.now())));

    if (subBlocked) {
      return NextResponse.json(
        { error: 'Assinatura suspensa por pendência financeira. Regularize para enviar novos links de financiamento.' },
        { status: 403 }
      );
    }
    if (clinic.allow_new_applications === false) {
      return NextResponse.json(
        {
          error:
            (clinic.new_applications_block_reason ? String(clinic.new_applications_block_reason) : null) ||
            'A criação de novos financiamentos está temporariamente bloqueada para esta clínica.',
        },
        { status: 403 }
      );
    }

    const valorTratamentoRaw = Number(body.valorTratamento || 0);
    const entradaRaw = Math.max(0, Number(body.entrada || 0));
    const valorTratamento = Number.isFinite(valorTratamentoRaw) && valorTratamentoRaw > 0 ? Math.round(valorTratamentoRaw * 100) / 100 : null;
    const entrada = valorTratamento ? Math.min(valorTratamento, Math.round(entradaRaw * 100) / 100) : 0;

    const categoria = body.categoria ? String(body.categoria).trim().slice(0, 100) : 'odontologia';
    const procedimento = body.procedimento ? String(body.procedimento).trim().slice(0, 255) : null;
    const creditModality = normalizeCreditModality(body.creditModality);
    const clientHintName = body.clientName ? String(body.clientName).trim().slice(0, 200) : null;
    const clientHintPhone = body.clientPhone ? formatPhoneBR(String(body.clientPhone)) : null;
    const note = body.note ? String(body.note).trim().slice(0, 1000) : null;

    const token = generateClientLinkToken();
    const inserted = await sql`
      INSERT INTO client_financing_links (
        token, clinic_id, created_by_user_id, mode, credit_modality,
        categoria, procedimento, valor_tratamento, entrada,
        client_hint_name, client_hint_phone, note, status, expires_at
      ) VALUES (
        ${token}, ${clinicId}::uuid, ${safeUserId}, 'STAGE1', ${creditModality},
        ${categoria}, ${procedimento}, ${valorTratamento}, ${entrada},
        ${clientHintName}, ${clientHintPhone}, ${note}, 'OPEN', ${expiresAt.toISOString()}
      )
      RETURNING id, token, expires_at
    `;

    const url = buildClientFinancingUrl(token, origin);
    const whatsappUrl = buildClientWhatsAppShareUrl({
      phone: clientHintPhone,
      clientName: clientHintName,
      clinicName: clinic.nome_fantasia ? String(clinic.nome_fantasia) : null,
      url,
      mode: 'STAGE1',
      procedimento,
    });

    return NextResponse.json(
      {
        success: true,
        id: String(inserted[0].id),
        token,
        mode: 'STAGE1',
        url,
        whatsappUrl,
        expiresAt: expiresAt.toISOString(),
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Client Financing Link POST]', err);
    return NextResponse.json({ error: 'Erro ao gerar link para o cliente.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!ALLOWED_ROLES.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const id = String(body.id || '').trim();
    if (!id) return NextResponse.json({ error: 'Link inválido.' }, { status: 400 });

    const staff = isBenaveraStaff(session.role);
    if (staff) {
      await sql`
        UPDATE client_financing_links
        SET status = 'REVOKED', updated_at = NOW()
        WHERE id = ${id}::uuid
      `;
    } else {
      await sql`
        UPDATE client_financing_links
        SET status = 'REVOKED', updated_at = NOW()
        WHERE id = ${id}::uuid AND clinic_id = ${String(session.clinicId || '')}::uuid
      `;
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[Client Financing Link PATCH]', err);
    return NextResponse.json({ error: 'Erro ao revogar link.' }, { status: 500 });
  }
}
