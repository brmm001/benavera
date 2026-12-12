// src/app/api/boletos/anticipations/route.ts
// Listagem e solicitação de venda/antecipação de boletos parcelados para recebimento adiantado

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { createBoletoAnticipation } from '@/lib/boletos/service';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const staff = isBenaveraStaff(session.role);
  const { searchParams } = new URL(request.url);
  const clinicIdParam = searchParams.get('clinicId') || null;
  const effectiveClinicId = staff ? clinicIdParam : session.clinicId;

  if (!staff && !effectiveClinicId) {
    return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });
  }

  try {
    const rows = await sql`
      SELECT
        ba.*,
        bp.protocol AS plan_protocol,
        bp.code AS plan_code,
        bp.patient_nome,
        bp.patient_cpf,
        bp.descricao AS plan_descricao,
        c.nome_fantasia AS clinic_nome,
        c.cnpj AS clinic_cnpj
      FROM boleto_anticipations ba
      JOIN boleto_plans bp ON bp.id = ba.plan_id
      LEFT JOIN clinics c ON c.id = ba.clinic_id
      WHERE (${effectiveClinicId || null}::uuid IS NULL OR ba.clinic_id = ${effectiveClinicId || null}::uuid)
      ORDER BY ba.created_at DESC
      LIMIT 150
    `;

    const anticipations = rows.map(r => ({
      ...r,
      status: String(r.status || ''),
      face_value: Number(r.face_value || 0),
      monthly_rate_percent: Number(r.monthly_rate_percent || 0),
      discount_amount: Number(r.discount_amount || 0),
      fixed_fee_amount: Number(r.fixed_fee_amount || 0),
      net_advance_amount: Number(r.net_advance_amount || 0),
      average_days_to_due: Number(r.average_days_to_due || 0),
    }));

    const stats = {
      totalRequests: anticipations.length,
      pendingCount: anticipations.filter(a => a.status === 'REQUESTED' || a.status === 'COUNTER_OFFER').length,
      approvedCount: anticipations.filter(a => a.status === 'APPROVED').length,
      paidOutCount: anticipations.filter(a => a.status === 'PAID_OUT').length,
      totalPaidOutNet: anticipations
        .filter(a => a.status === 'PAID_OUT')
        .reduce((acc, a) => acc + a.net_advance_amount, 0),
      totalPendingNet: anticipations
        .filter(a => a.status === 'REQUESTED' || a.status === 'APPROVED' || a.status === 'COUNTER_OFFER')
        .reduce((acc, a) => acc + a.net_advance_amount, 0),
    };

    return NextResponse.json(
      { anticipations, stats },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[API Boletos Anticipations GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar vendas/antecipações de boletos.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const allowedRoles = ['CLINIC_ADMIN', 'CLINIC_ATTENDANT', 'BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'];
  if (!allowedRoles.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para solicitar venda de boletos.' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const staff = isBenaveraStaff(session.role);
    const clinicId = staff && body.clinicId ? String(body.clinicId) : session.clinicId;
    if (!clinicId) {
      return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });
    }
    if (!body.planId) {
      return NextResponse.json({ error: 'Informe o carnê de boletos que deseja vender.' }, { status: 400 });
    }

    const acceptedIp =
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      null;

    const result = await createBoletoAnticipation({
      planId: String(body.planId),
      clinicId,
      requestedByUserId: session.userId,
      installmentIds: Array.isArray(body.installmentIds) ? body.installmentIds.map(String) : undefined,
      pixKeyType: body.pixKeyType,
      pixKey: body.pixKey,
      clinicNotes: body.clinicNotes,
      termsAccepted: Boolean(body.termsAccepted),
      acceptedIp,
    });

    return NextResponse.json({ success: true, ...result }, { status: 201 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao solicitar venda/antecipação de boletos.';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
