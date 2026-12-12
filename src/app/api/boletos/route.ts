// src/app/api/boletos/route.ts
// Listagem e criação de carnês de Boleto Parcelado sem Garantia (clínica + staff Benavera)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { getBaseUrl } from '@/lib/email-engine';
import {
  buildBoletoPublicUrl,
  buildBoletoWhatsAppUrl,
  calculateAnticipationQuote,
  type BoletoProvider,
} from '@/lib/boletos/pricing';
import { createBoletoPlan, getBoletoSettings } from '@/lib/boletos/service';
import { getBoletoProvidersAvailability } from '@/lib/boletos/providers';

function normDate(raw: unknown): string {
  if (!raw) return '';
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  return String(raw).slice(0, 10);
}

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
    const [settings, plansRows, clinicInfoRows] = await Promise.all([
      getBoletoSettings(),
      sql`
        SELECT bp.*, c.nome_fantasia AS clinic_nome, c.chave_pix AS clinic_pix, c.tipo_pix AS clinic_pix_type
        FROM boleto_plans bp
        LEFT JOIN clinics c ON c.id = bp.clinic_id
        WHERE (${effectiveClinicId || null}::uuid IS NULL OR bp.clinic_id = ${effectiveClinicId || null}::uuid)
        ORDER BY bp.created_at DESC
        LIMIT 120
      `,
      effectiveClinicId
        ? sql`SELECT id, nome_fantasia, tipo_pix, chave_pix FROM clinics WHERE id = ${effectiveClinicId}::uuid LIMIT 1`
        : Promise.resolve([]),
    ]);

    const planIds = plansRows.map(p => String(p.id));
    const installmentsByPlan = new Map<string, Array<Record<string, unknown>>>();

    if (planIds.length > 0) {
      const instRows = await sql`
        SELECT * FROM boleto_installments
        WHERE (${effectiveClinicId || null}::uuid IS NULL OR clinic_id = ${effectiveClinicId || null}::uuid)
        ORDER BY installment_number ASC
      `;
      const planSet = new Set(planIds);
      for (const r of instRows) {
        const pid = String(r.plan_id);
        if (!planSet.has(pid)) continue;
        const arr = installmentsByPlan.get(pid) || [];
        arr.push({
          ...r,
          due_date: normDate(r.due_date),
          amount: Number(r.amount || 0),
          paid_amount: r.paid_amount !== null && r.paid_amount !== undefined ? Number(r.paid_amount) : null,
        });
        installmentsByPlan.set(pid, arr);
      }
    }

    const baseUrl = getBaseUrl();
    let totalFaceIssued = 0;
    let totalPaid = 0;
    let totalEligibleFace = 0;
    let totalEligibleNet = 0;
    let totalAnticipatedFace = 0;

    const plans = plansRows.map(p => {
      const pid = String(p.id);
      const installments = installmentsByPlan.get(pid) || [];
      const paidCount = installments.filter(i => i.status === 'PAID').length;
      const anticipatedCount = installments.filter(i => i.anticipation_status === 'ANTICIPATED').length;
      const requestedCount = installments.filter(
        i => i.anticipation_status === 'REQUESTED' || i.anticipation_status === 'APPROVED'
      ).length;

      const quote = calculateAnticipationQuote({
        installments: installments.map(i => ({
          id: String(i.id),
          installmentNumber: Number(i.installment_number),
          dueDate: String(i.due_date),
          amount: Number(i.amount),
          status: String(i.status),
          anticipationStatus: String(i.anticipation_status || 'NONE'),
        })),
        settings,
      });

      if (p.status !== 'CANCELLED') {
        totalFaceIssued += Number(p.valor_total_parcelas || 0);
        totalPaid += installments
          .filter(i => i.status === 'PAID')
          .reduce((acc, i) => acc + Number(i.paid_amount ?? i.amount ?? 0), 0);
        totalEligibleFace += quote.faceValue;
        totalEligibleNet += quote.netAdvanceAmount;
        totalAnticipatedFace += installments
          .filter(i => i.anticipation_status === 'ANTICIPATED')
          .reduce((acc, i) => acc + Number(i.amount || 0), 0);
      }

      const publicUrl = buildBoletoPublicUrl(String(p.code), baseUrl);
      const firstAmt = installments[0] ? Number(installments[0].amount) : Number(p.valor_total_parcelas || 0);
      const whatsappUrl = buildBoletoWhatsAppUrl({
        phone: p.patient_celular ? String(p.patient_celular) : null,
        patientName: String(p.patient_nome || ''),
        clinicName: String(p.clinic_nome || 'Clínica'),
        descricao: String(p.descricao || ''),
        installmentsCount: Number(p.installments_count || 1),
        installmentAmount: firstAmt,
        publicUrl,
      });

      return {
        ...p,
        first_due_date: normDate(p.first_due_date),
        valor_tratamento: Number(p.valor_tratamento || 0),
        valor_entrada: Number(p.valor_entrada || 0),
        valor_financiado: Number(p.valor_financiado || 0),
        valor_total_parcelas: Number(p.valor_total_parcelas || 0),
        monthly_interest_percent: Number(p.monthly_interest_percent || 0),
        installments,
        summary: {
          paidCount,
          anticipatedCount,
          requestedCount,
          pendingCount: installments.filter(i => i.status === 'PENDING' || i.status === 'OVERDUE').length,
          anticipationQuote: quote,
        },
        publicUrl,
        whatsappUrl,
      };
    });

    const clinicDefaults = clinicInfoRows[0]
      ? {
          clinicId: String(clinicInfoRows[0].id),
          clinicName: String(clinicInfoRows[0].nome_fantasia || ''),
          pixKeyType: String(clinicInfoRows[0].tipo_pix || 'CNPJ'),
          pixKey: clinicInfoRows[0].chave_pix ? String(clinicInfoRows[0].chave_pix) : '',
        }
      : null;

    return NextResponse.json(
      {
        plans,
        stats: {
          totalPlans: plans.length,
          totalFaceIssued,
          totalPaid,
          totalEligibleFace,
          totalEligibleNet,
          totalAnticipatedFace,
        },
        settings,
        availability: getBoletoProvidersAvailability(),
        clinicDefaults,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[API Boletos GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar carnês de boleto parcelado.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const allowedRoles = ['CLINIC_ADMIN', 'CLINIC_ATTENDANT', 'BENAVERA_ADMIN', 'BENAVERA_ANALYST', 'BENAVERA_FINANCEIRO'];
  if (!allowedRoles.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para emitir boleto parcelado.' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const staff = isBenaveraStaff(session.role);
    const clinicId = staff && body.clinicId ? String(body.clinicId) : session.clinicId;
    if (!clinicId) {
      return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });
    }

    const created = await createBoletoPlan({
      clinicId,
      createdByUserId: session.userId,
      patientId: body.patientId || null,
      applicationId: body.applicationId || null,
      patientNome: body.patientNome,
      patientCpf: body.patientCpf,
      patientEmail: body.patientEmail,
      patientCelular: body.patientCelular,
      patientCep: body.patientCep,
      patientLogradouro: body.patientLogradouro,
      patientNumero: body.patientNumero,
      patientBairro: body.patientBairro,
      patientCidade: body.patientCidade,
      patientEstado: body.patientEstado,
      descricao: body.descricao,
      valorTratamento: Number(body.valorTratamento),
      valorEntrada: Number(body.valorEntrada || 0),
      installmentsCount: Number(body.installmentsCount || 6),
      monthlyInterestPercent:
        body.monthlyInterestPercent !== undefined ? Number(body.monthlyInterestPercent) : undefined,
      firstDueDate: body.firstDueDate,
      unsecuredRiskAccepted: Boolean(body.unsecuredRiskAccepted),
      providerOverride: staff && body.providerOverride ? (body.providerOverride as BoletoProvider) : undefined,
    });

    return NextResponse.json(
      {
        success: true,
        ...created,
      },
      { status: 201 }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao criar carnê de boleto parcelado.';
    console.error('[API Boletos POST]', err);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
