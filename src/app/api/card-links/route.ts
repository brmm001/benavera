// src/app/api/card-links/route.ts
// GET (listar links de cartão parcelado) e POST (criar novo link com valor líquido garantido)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { getBaseUrl } from '@/lib/email-engine';
import {
  buildCardLinkPublicUrl,
  buildCardLinkWhatsAppUrl,
  getCardLinkProviderMeta,
  normalizeCardLinkProvider,
} from '@/lib/card-links/pricing';
import {
  createCardPaymentLink,
  getCardLinkSettings,
  getProvidersAvailability,
} from '@/lib/card-links/service';
import { resolveConfiguredProvider } from '@/lib/card-links/providers';
import {
  ensureSmartInstallmentSchema,
  isAsaasSmartConfigured,
} from '@/lib/card-links/smart-installment';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const staff = isBenaveraStaff(session.role);
  const clinicId = session.clinicId;
  if (!staff && !clinicId) {
    return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });
  }

  try {
    await ensureSmartInstallmentSchema();
    const sp = request.nextUrl.searchParams;
    const statusFilter = (sp.get('status') || '').trim().toUpperCase() || null;
    const clinicFilter = staff ? (sp.get('clinicId') || '').trim() || null : clinicId;

    const [settings, rows, aggRows, clinicsList, currentClinicRows] = await Promise.all([
      getCardLinkSettings(),
      sql`
        SELECT l.*, c.nome_fantasia AS clinic_nome, c.chave_pix AS clinic_chave_pix, c.banco AS clinic_banco
        FROM card_payment_links l
        JOIN clinics c ON c.id = l.clinic_id
        WHERE (${clinicFilter}::uuid IS NULL OR l.clinic_id = ${clinicFilter}::uuid)
          AND (${statusFilter}::text IS NULL OR l.status = ${statusFilter})
        ORDER BY l.created_at DESC
        LIMIT 120
      `,
      sql`
        SELECT
          COUNT(*)::int AS total_links,
          COUNT(*) FILTER (WHERE status = 'PAID')::int AS paid_count,
          COALESCE(SUM(net_amount) FILTER (WHERE status = 'PAID'), 0) AS paid_net_total,
          COALESCE(SUM(COALESCE(paid_amount, gross_amount)) FILTER (WHERE status = 'PAID'), 0) AS paid_gross_total,
          COUNT(*) FILTER (WHERE status = 'PENDING')::int AS pending_count,
          COALESCE(SUM(net_amount) FILTER (WHERE status = 'PENDING'), 0) AS pending_net_total,
          COUNT(*) FILTER (WHERE status = 'PAID' AND payout_status = 'PENDING_PAYOUT')::int AS pending_payout_count,
          COALESCE(SUM(net_amount) FILTER (WHERE status = 'PAID' AND payout_status = 'PENDING_PAYOUT'), 0) AS pending_payout_net,
          COUNT(*) FILTER (WHERE status = 'PAID' AND payout_status = 'PAID_OUT')::int AS paid_out_count,
          COALESCE(SUM(net_amount) FILTER (WHERE status = 'PAID' AND payout_status = 'PAID_OUT'), 0) AS paid_out_net,
          COUNT(*) FILTER (WHERE payment_mode = 'SMART_INSTALLMENT' AND status IN ('ACTIVE_RECURRING', 'OVERDUE_RECURRING', 'PAID'))::int AS smart_active_count,
          COUNT(*) FILTER (WHERE payment_mode = 'SMART_INSTALLMENT' AND status = 'OVERDUE_RECURRING')::int AS smart_overdue_count
        FROM card_payment_links
        WHERE (${clinicFilter}::uuid IS NULL OR clinic_id = ${clinicFilter}::uuid)
      `,
      staff
        ? sql`SELECT id, nome_fantasia FROM clinics WHERE ativo = true ORDER BY nome_fantasia ASC LIMIT 200`
        : Promise.resolve([]),
      clinicFilter
        ? sql`
            SELECT smart_installment_default_enabled, smart_installment_default_max_cycles
            FROM clinics WHERE id = ${clinicFilter}::uuid LIMIT 1
          `
        : Promise.resolve([]),
    ]);

    // Carrega ciclos das cobranças em Parcela Inteligente em uma única query batch (sem N+1)
    const smartLinkIds = rows
      .filter((r: any) => String(r.payment_mode || '') === 'SMART_INSTALLMENT')
      .map((r: any) => String(r.id));
    const cyclesByLinkId = new Map<string, any[]>();
    if (smartLinkIds.length > 0) {
      const cycleRows = await sql`
        SELECT *
        FROM card_smart_installment_cycles
        WHERE card_link_id = ANY(${smartLinkIds}::uuid[])
        ORDER BY cycle_number ASC
      `;
      for (const cy of cycleRows) {
        const lid = String(cy.card_link_id);
        const list = cyclesByLinkId.get(lid) || [];
        list.push({
          ...cy,
          cycle_number: Number(cy.cycle_number),
          total_cycles: Number(cy.total_cycles),
          amount: Number(cy.amount || 0),
          net_clinic_amount: Number(cy.net_clinic_amount || 0),
          due_date: cy.due_date ? String(cy.due_date).slice(0, 10) : '',
        });
        cyclesByLinkId.set(lid, list);
      }
    }

    const baseUrl = getBaseUrl();
    const activeProvider = resolveConfiguredProvider(settings.active_provider, settings);
    const activeMeta = activeProvider ? getCardLinkProviderMeta(activeProvider) : null;

    const links = rows.map((r: any) => {
      const publicUrl = buildCardLinkPublicUrl(String(r.code), baseUrl);
      return {
        ...r,
        net_amount: Number(r.net_amount || 0),
        gross_amount: Number(r.gross_amount || 0),
        gateway_fee_estimated: Number(r.gateway_fee_estimated || 0),
        benavera_fee_amount: Number(r.benavera_fee_amount || 0),
        paid_amount: r.paid_amount ? Number(r.paid_amount) : null,
        smart_installment_enabled: Boolean(r.smart_installment_enabled),
        smart_installment_max_cycles: r.smart_installment_max_cycles
          ? Number(r.smart_installment_max_cycles)
          : null,
        payment_mode: String(r.payment_mode || 'STANDARD'),
        smart_cycles_total: r.smart_cycles_total ? Number(r.smart_cycles_total) : null,
        smart_cycles_paid: Number(r.smart_cycles_paid || 0),
        smart_cycle_amount: r.smart_cycle_amount ? Number(r.smart_cycle_amount) : null,
        smart_next_due_date: r.smart_next_due_date ? String(r.smart_next_due_date).slice(0, 10) : null,
        smart_cycles: cyclesByLinkId.get(String(r.id)) || [],
        public_url: publicUrl,
        whatsapp_url: buildCardLinkWhatsAppUrl({
          phone: r.patient_celular,
          patientName: r.patient_nome,
          clinicName: r.clinic_nome,
          descricao: String(r.descricao || ''),
          netAmount: Number(r.net_amount || 0),
          maxInstallments: Number(r.max_installments || 18),
          payUrl: publicUrl,
        }),
      };
    });

    const agg = aggRows[0] || {};
    const stats = {
      totalLinks: Number(agg.total_links || 0),
      paidCount: Number(agg.paid_count || 0),
      paidNetTotal: Number(agg.paid_net_total || 0),
      paidGrossTotal: Number(agg.paid_gross_total || 0),
      pendingCount: Number(agg.pending_count || 0),
      pendingNetTotal: Number(agg.pending_net_total || 0),
      pendingPayoutCount: Number(agg.pending_payout_count || 0),
      pendingPayoutNet: Number(agg.pending_payout_net || 0),
      paidOutCount: Number(agg.paid_out_count || 0),
      paidOutNet: Number(agg.paid_out_net || 0),
      smartActiveCount: Number(agg.smart_active_count || 0),
      smartOverdueCount: Number(agg.smart_overdue_count || 0),
    };

    const clinicPref = currentClinicRows[0];
    const smartGlobalEnabled = Boolean(settings.smart_installment_enabled ?? true);
    const smartGlobalMaxCycles = Number(settings.smart_installment_max_cycles ?? 12);
    const asaasSmartReady = isAsaasSmartConfigured();

    return NextResponse.json(
      {
        success: true,
        links,
        stats,
        clinics: staff ? clinicsList : undefined,
        pricingConfig: {
          activeProvider,
          activeProviderLabel: activeMeta?.label || null,
          maxInstallments: Math.min(
            settings.default_max_installments,
            activeMeta?.maxInstallments || 12
          ),
          feePassThrough: settings.fee_pass_through,
          nativePassThrough: Boolean(activeMeta?.nativeFeePassThrough && settings.fee_pass_through),
          mdrPercent:
            activeProvider === settings.active_provider
              ? settings.mdr_percent
              : activeMeta?.defaultMdrPercent ?? 4.98,
          fixedFeeBrl:
            activeProvider === settings.active_provider
              ? settings.fixed_fee_brl
              : activeMeta?.defaultFixedFeeBrl ?? 0,
          benaveraTakeRatePercent: settings.benavera_take_rate_percent,
          monthlyInterestEstimatePercent: settings.monthly_interest_estimate_percent,
          settlementLabel: activeMeta?.settlementLabel || 'Conforme intermediadora',
        },
        smartInstallmentConfig: {
          globalEnabled: smartGlobalEnabled,
          asaasConfigured: asaasSmartReady,
          available: smartGlobalEnabled && asaasSmartReady,
          maxCycles: smartGlobalMaxCycles,
          monthlyFeePercent: Number(settings.smart_installment_monthly_fee_percent ?? 2.99),
          finePercent: Number(settings.smart_installment_fine_percent ?? 2.0),
          interestMonthlyPercent: Number(settings.smart_installment_interest_monthly_percent ?? 1.0),
          dunningEnabled: Boolean(settings.smart_installment_dunning_enabled ?? true),
          clinicDefaultEnabled: Boolean(clinicPref?.smart_installment_default_enabled ?? false),
          clinicDefaultMaxCycles: Math.min(
            smartGlobalMaxCycles,
            Number(clinicPref?.smart_installment_default_max_cycles ?? 12)
          ),
        },
        providersAvailability: staff ? getProvidersAvailability(settings) : undefined,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[CardLinks GET]', err);
    return NextResponse.json({ error: 'Erro ao listar links de cartão.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const allowedRoles = [
    'CLINIC_ADMIN',
    'CLINIC_ATTENDANT',
    'CLINIC_FINANCIAL',
    'BENAVERA_ADMIN',
    'BENAVERA_ANALYST',
    'BENAVERA_FINANCEIRO',
  ];
  if (!allowedRoles.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para gerar links de cartão.' }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const staff = isBenaveraStaff(session.role);
    const clinicId = staff ? String(body.clinicId || session.clinicId || '').trim() : String(session.clinicId || '').trim();
    if (!clinicId) {
      return NextResponse.json({ error: 'Selecione a clínica para gerar o link.' }, { status: 400 });
    }

    const netAmount = Number(body.netAmount);
    const created = await createCardPaymentLink({
      clinicId,
      createdByUserId: session.userId,
      patientId: body.patientId ? String(body.patientId) : null,
      applicationId: body.applicationId ? String(body.applicationId) : null,
      patientNome: String(body.patientNome || ''),
      patientCpf: body.patientCpf ? String(body.patientCpf) : null,
      patientEmail: body.patientEmail ? String(body.patientEmail) : null,
      patientCelular: body.patientCelular ? String(body.patientCelular) : null,
      descricao: String(body.descricao || ''),
      netAmount,
      maxInstallments: body.maxInstallments ? Number(body.maxInstallments) : undefined,
      feePassThrough: typeof body.feePassThrough === 'boolean' ? body.feePassThrough : undefined,
      providerOverride:
        staff && body.provider ? normalizeCardLinkProvider(body.provider) : undefined,
      expiresInDays: body.expiresInDays ? Number(body.expiresInDays) : 7,
      smartInstallmentEnabled:
        typeof body.smartInstallmentEnabled === 'boolean'
          ? body.smartInstallmentEnabled
          : undefined,
      smartInstallmentMaxCycles: body.smartInstallmentMaxCycles
        ? Number(body.smartInstallmentMaxCycles)
        : undefined,
    });

    return NextResponse.json(
      {
        success: true,
        ...created,
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[CardLinks POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Erro ao gerar link de cartão parcelado.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
