// app/api/payouts/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { notifyPayoutEmails } from '@/lib/email-reports';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const allowedRoles = ['CLINIC_ADMIN', 'CLINIC_FINANCIAL', 'BENAVERA_ADMIN', 'BENAVERA_ANALYST'];
  if (!allowedRoles.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  const isBenaveraStaff = ['BENAVERA_ADMIN', 'BENAVERA_ANALYST', 'BENAVERA_FINANCEIRO'].includes(session.role);
  const clinicId = session.clinicId;
  const requestedClinicId = isBenaveraStaff
    ? (request.nextUrl.searchParams.get('clinicId') || '').trim() || null
    : clinicId;

  if (!isBenaveraStaff && !requestedClinicId) {
    return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });
  }

  try {
    const [financingRows, cardRows, boletoAntRows, finAggRows, cardAggRows, bolAggRows, backupRows] = await Promise.all([
      sql`
        SELECT py.*, a.protocol, p.nome as patient_nome, c.nome_fantasia as clinic_nome, fp.nome as partner_nome
        FROM payouts py
        LEFT JOIN applications a ON a.id = py.application_id
        LEFT JOIN patients p ON p.id = a.patient_id
        LEFT JOIN clinics c ON c.id = py.clinic_id
        LEFT JOIN financial_partners fp ON fp.id = py.partner_id
        WHERE (${requestedClinicId}::uuid IS NULL OR py.clinic_id = ${requestedClinicId}::uuid)
        ORDER BY py.created_at DESC LIMIT 80
      `,
      sql`
        SELECT l.id, l.code, l.clinic_id, l.patient_nome, l.descricao, l.net_amount, l.gross_amount,
               l.paid_amount, l.paid_installments, l.card_brand, l.payout_status, l.paid_at,
               l.payout_paid_at, l.payout_note, l.created_at, c.nome_fantasia AS clinic_nome
        FROM card_payment_links l
        LEFT JOIN clinics c ON c.id = l.clinic_id
        WHERE l.status = 'PAID'
          AND (${requestedClinicId}::uuid IS NULL OR l.clinic_id = ${requestedClinicId}::uuid)
        ORDER BY COALESCE(l.paid_at, l.created_at) DESC LIMIT 80
      `.catch(() => []),
      sql`
        SELECT ba.id, ba.code, ba.clinic_id, ba.status, ba.face_value, ba.discount_amount, ba.fixed_fee_amount,
               ba.net_advance_amount, ba.settled_at, ba.settlement_reference, ba.created_at,
               bp.protocol AS plan_protocol, bp.patient_nome, c.nome_fantasia AS clinic_nome
        FROM boleto_anticipations ba
        JOIN boleto_plans bp ON bp.id = ba.plan_id
        LEFT JOIN clinics c ON c.id = ba.clinic_id
        WHERE ba.status IN ('APPROVED', 'PAID_OUT')
          AND (${requestedClinicId}::uuid IS NULL OR ba.clinic_id = ${requestedClinicId}::uuid)
        ORDER BY COALESCE(ba.settled_at, ba.created_at) DESC LIMIT 80
      `.catch(() => []),
      sql`
        SELECT
          COALESCE(SUM(COALESCE(valor_liquido_clinica, valor_financiado, 0)) FILTER (WHERE status::text = 'PAID'), 0) AS paid_total,
          COALESCE(SUM(COALESCE(valor_liquido_clinica, valor_financiado, 0)) FILTER (WHERE status::text IN ('SCHEDULED','PROCESSING','AWAITING_DISBURSEMENT','AWAITING_CONTRACT')), 0) AS pending_total,
          COUNT(*)::int AS total_count
        FROM payouts
        WHERE (${requestedClinicId}::uuid IS NULL OR clinic_id = ${requestedClinicId}::uuid)
      `,
      sql`
        SELECT
          COALESCE(SUM(net_amount) FILTER (WHERE status = 'PAID' AND payout_status = 'PAID_OUT'), 0) AS paid_total,
          COALESCE(SUM(net_amount) FILTER (WHERE status = 'PAID' AND payout_status != 'PAID_OUT'), 0) AS pending_total,
          COUNT(*) FILTER (WHERE status = 'PAID')::int AS total_count
        FROM card_payment_links
        WHERE (${requestedClinicId}::uuid IS NULL OR clinic_id = ${requestedClinicId}::uuid)
      `.catch(() => [{ paid_total: 0, pending_total: 0, total_count: 0 }]),
      sql`
        SELECT
          COALESCE(SUM(net_advance_amount) FILTER (WHERE status = 'PAID_OUT'), 0) AS paid_total,
          COALESCE(SUM(net_advance_amount) FILTER (WHERE status = 'APPROVED'), 0) AS pending_total,
          COUNT(*) FILTER (WHERE status IN ('APPROVED', 'PAID_OUT'))::int AS total_count
        FROM boleto_anticipations
        WHERE (${requestedClinicId}::uuid IS NULL OR clinic_id = ${requestedClinicId}::uuid)
      `.catch(() => [{ paid_total: 0, pending_total: 0, total_count: 0 }]),
      sql`
        SELECT snapshot_key, status, target_host, payload_sha256, created_at
        FROM financial_backup_runs
        WHERE status = 'OK'
        ORDER BY created_at DESC
        LIMIT 1
      `.catch(() => []),
    ]);

    const financingPayouts = financingRows.map((r: any) => ({
      ...r,
      origem: 'FINANCIAMENTO',
      partner_id: isBenaveraStaff ? r.partner_id : null,
      partner_nome: isBenaveraStaff ? r.partner_nome : 'Benavera',
      valor_bruto: Number(r.valor_financiado ?? r.valor_tratamento ?? 0),
      taxa_benavera: Number(r.taxa_benavera ?? 0),
      valor_liquido: Number(r.valor_liquido_clinica ?? r.valor_financiado ?? 0),
      data_pagamento: r.data_paga || null,
    }));

    const cardPayouts = cardRows.map((r: any) => ({
      id: `card_${r.id}`,
      source_id: r.id,
      origem: 'CARTAO_LINK',
      clinic_id: r.clinic_id,
      clinic_nome: r.clinic_nome,
      protocol: `CARD-${String(r.code || '').slice(0, 8).toUpperCase()}`,
      patient_nome: r.patient_nome,
      descricao: r.descricao,
      partner_nome: r.card_brand ? `${String(r.card_brand).toUpperCase()}${r.paid_installments ? ` ${r.paid_installments}x` : ''}` : 'Cartão via Link',
      valor_bruto: Number(r.net_amount || 0),
      taxa_benavera: 0,
      valor_liquido: Number(r.net_amount || 0),
      valor_liquido_clinica: Number(r.net_amount || 0),
      status: r.payout_status === 'PAID_OUT' ? 'PAID' : 'SCHEDULED',
      data_prevista: null,
      data_pagamento: r.payout_paid_at || null,
      notas: r.payout_note || null,
      created_at: r.paid_at || r.created_at,
    }));

    const boletoPayouts = boletoAntRows.map((r: any) => ({
      id: `bol_${r.id}`,
      source_id: r.id,
      origem: 'ANTECIPACAO_BOLETO',
      clinic_id: r.clinic_id,
      clinic_nome: r.clinic_nome,
      protocol: r.code || r.plan_protocol,
      patient_nome: r.patient_nome,
      partner_nome: 'Antecipação de Boletos',
      valor_bruto: Number(r.face_value || 0),
      taxa_benavera: Number(r.discount_amount || 0) + Number(r.fixed_fee_amount || 0),
      valor_liquido: Number(r.net_advance_amount || 0),
      valor_liquido_clinica: Number(r.net_advance_amount || 0),
      status: r.status === 'PAID_OUT' ? 'PAID' : 'SCHEDULED',
      data_prevista: null,
      data_pagamento: r.settled_at || null,
      notas: r.settlement_reference || null,
      created_at: r.settled_at || r.created_at,
    }));

    const payouts = [...financingPayouts, ...cardPayouts, ...boletoPayouts].sort(
      (a, b) => Date.parse(String(b.created_at || 0)) - Date.parse(String(a.created_at || 0))
    );

    const finAgg = finAggRows[0] || { paid_total: 0, pending_total: 0, total_count: 0 };
    const cardAgg = cardAggRows[0] || { paid_total: 0, pending_total: 0, total_count: 0 };
    const bolAgg = bolAggRows[0] || { paid_total: 0, pending_total: 0, total_count: 0 };

    const clinicBalance = {
      totalLiquidado:
        Number(finAgg.paid_total || 0) +
        Number(cardAgg.paid_total || 0) +
        Number(bolAgg.paid_total || 0),
      totalAReceber:
        Number(finAgg.pending_total || 0) +
        Number(cardAgg.pending_total || 0) +
        Number(bolAgg.pending_total || 0),
      totalOperacoes:
        Number(finAgg.total_count || 0) +
        Number(cardAgg.total_count || 0) +
        Number(bolAgg.total_count || 0),
      porOrigem: {
        financiamento: {
          liquidado: Number(finAgg.paid_total || 0),
          aReceber: Number(finAgg.pending_total || 0),
          operacoes: Number(finAgg.total_count || 0),
        },
        cartaoLink: {
          liquidado: Number(cardAgg.paid_total || 0),
          aReceber: Number(cardAgg.pending_total || 0),
          operacoes: Number(cardAgg.total_count || 0),
        },
        boletoAntecipado: {
          liquidado: Number(bolAgg.paid_total || 0),
          aReceber: Number(bolAgg.pending_total || 0),
          operacoes: Number(bolAgg.total_count || 0),
        },
      },
    };

    const lastBackup = backupRows[0]
      ? {
          snapshotKey: String(backupRows[0].snapshot_key),
          targetHost: backupRows[0].target_host ? String(backupRows[0].target_host) : null,
          sha256: backupRows[0].payload_sha256 ? String(backupRows[0].payload_sha256) : null,
          createdAt: backupRows[0].created_at,
        }
      : null;

    return NextResponse.json(
      { payouts, clinicBalance, lastBackup },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Payouts GET]', err);
    return NextResponse.json({ error: 'Erro ao buscar repasses.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!['BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para atualizar repasses.' }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const id = typeof body.id === 'string' ? body.id.trim() : '';
    const status = typeof body.status === 'string' ? body.status.trim().toUpperCase() : '';
    const dataPrevista = typeof body.dataPrevista === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dataPrevista) ? body.dataPrevista : null;
    const dataPaga = typeof body.dataPaga === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.dataPaga) ? body.dataPaga : null;
    const notas = typeof body.notas === 'string' ? body.notas.slice(0, 1000) : null;

    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json({ error: 'ID de repasse inválido.' }, { status: 400 });
    }
    if (!['SCHEDULED', 'PROCESSING', 'PAID', 'CANCELLED'].includes(status)) {
      return NextResponse.json({ error: 'Status de repasse inválido.' }, { status: 400 });
    }

    const updated = await sql`
      UPDATE payouts
      SET
        status = ${status}::payout_status,
        data_prevista = COALESCE(${dataPrevista}::date, data_prevista),
        data_paga = CASE WHEN ${status} = 'PAID' THEN COALESCE(${dataPaga}::date, CURRENT_DATE) ELSE data_paga END,
        notas = COALESCE(${notas}, notas),
        updated_at = NOW()
      WHERE id = ${id}::uuid
      RETURNING id, application_id, clinic_id, status
    `;
    const row = updated[0];
    if (!row) {
      return NextResponse.json({ error: 'Repasse não encontrado.' }, { status: 404 });
    }

    if (row.application_id && (status === 'SCHEDULED' || status === 'PAID')) {
      const nextAppStatus = status === 'PAID' ? 'PAYOUT_COMPLETED' : 'PAYOUT_SCHEDULED';
      await sql`
        UPDATE applications
        SET status = ${nextAppStatus}::application_status, updated_at = NOW()
        WHERE id = ${row.application_id}::uuid
      `;
    }

    if (status === 'SCHEDULED' || status === 'PAID') {
      await notifyPayoutEmails(id, status).catch(() => {});
    }

    return NextResponse.json({ success: true, payout: row });
  } catch (err) {
    console.error('[Payouts PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar repasse.' }, { status: 500 });
  }
}
