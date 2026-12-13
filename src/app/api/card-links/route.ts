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

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const staff = isBenaveraStaff(session.role);
  const clinicId = session.clinicId;
  if (!staff && !clinicId) {
    return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });
  }

  try {
    const sp = request.nextUrl.searchParams;
    const statusFilter = (sp.get('status') || '').trim().toUpperCase() || null;
    const clinicFilter = staff ? (sp.get('clinicId') || '').trim() || null : clinicId;

    const [settings, rows, aggRows, clinicsList] = await Promise.all([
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
          COALESCE(SUM(net_amount) FILTER (WHERE status = 'PAID' AND payout_status = 'PAID_OUT'), 0) AS paid_out_net
        FROM card_payment_links
        WHERE (${clinicFilter}::uuid IS NULL OR clinic_id = ${clinicFilter}::uuid)
      `,
      staff
        ? sql`SELECT id, nome_fantasia FROM clinics WHERE ativo = true ORDER BY nome_fantasia ASC LIMIT 200`
        : Promise.resolve([]),
    ]);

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
    };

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
