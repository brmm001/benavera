// app/api/dashboard/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const staff = isBenaveraStaff(session.role);
  const clinicId = session.clinicId;

  try {
    if (staff) {
      // Dashboard do backoffice Benavera
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      const [todayApps, inAnalysis, awaitingAction, approvedToday, slaOver15] = await Promise.all([
        sql`SELECT COUNT(*) as count FROM applications WHERE created_at >= ${today.toISOString()}`,
        sql`SELECT COUNT(*) as count FROM applications WHERE status IN ('INTERNAL_REVIEW', 'LENDER_ANALYSIS', 'PRE_ANALYSIS', 'SUBMITTED_TO_LENDER')`,
        sql`SELECT COUNT(*) as count FROM applications WHERE status IN ('INTERNAL_REVIEW', 'AWAITING_CLINIC', 'AWAITING_DOCUMENTS') AND internal_decision = 'PENDING'`,
        sql`SELECT COUNT(*) as count FROM applications WHERE status IN ('APPROVED', 'CONTRACT_SIGNED', 'PAYOUT_SCHEDULED') AND DATE(created_at) = CURRENT_DATE`,
        sql`SELECT COUNT(*) as count FROM applications WHERE status NOT IN ('APPROVED', 'DECLINED', 'CANCELLED', 'EXPIRED', 'CONTRACT_SIGNED', 'PAYOUT_SCHEDULED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED') AND created_at < NOW() - INTERVAL '15 minutes'`,
      ]);

      const volumeStats = await sql`
        SELECT
          COALESCE(SUM(valor_financiado), 0) as volume_solicitado,
          COALESCE(SUM(CASE WHEN status IN ('APPROVED', 'CONTRACT_SIGNED', 'PAYOUT_SCHEDULED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED') THEN valor_financiado END), 0) as volume_aprovado,
          COUNT(*) as total,
          COUNT(CASE WHEN status IN ('APPROVED', 'CONTRACT_SIGNED', 'PAYOUT_SCHEDULED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED') THEN 1 END)::float / NULLIF(COUNT(*), 0) as taxa_aprovacao
        FROM applications
        WHERE created_at >= NOW() - INTERVAL '30 days'
      `;

      const [avgTime, recentApps, recentDigitalProposals] = await Promise.all([
        sql`
          SELECT
            AVG(EXTRACT(EPOCH FROM (pre_analysis_completed_at - created_at))/60) as avg_pre_analysis_min,
            AVG(EXTRACT(EPOCH FROM (proposal_generated_at - created_at))/60) as avg_to_proposal_min
          FROM applications
          WHERE pre_analysis_completed_at IS NOT NULL
        `,
        sql`
          SELECT
            a.id, a.protocol, a.categoria, a.procedimento,
            a.valor_tratamento, a.entrada, a.valor_financiado, a.status::text AS status, a.created_at,
            p.nome AS patient_nome, p.cpf AS patient_cpf, p.celular AS patient_celular, p.email AS patient_email,
            c.nome_fantasia AS clinic_nome,
            u.name AS creator_name
          FROM applications a
          LEFT JOIN patients p ON p.id = a.patient_id
          LEFT JOIN clinics c ON c.id = a.clinic_id
          LEFT JOIN users u ON u.id = a.created_by_user_id
          ORDER BY a.created_at DESC
          LIMIT 15
        `,
        sql`
          SELECT
            dp.id, dp.patient_name, dp.patient_phone, dp.patient_email,
            dp.procedimentos, dp.subtotal, dp.desconto, dp.total, dp.status, dp.created_at,
            c.nome_fantasia AS clinic_nome
          FROM clinic_digital_proposals dp
          LEFT JOIN clinics c ON c.id = dp.clinic_id
          ORDER BY dp.created_at DESC
          LIMIT 10
        `,
      ]);

      return NextResponse.json({
        type: 'benavera',
        today_apps: Number(todayApps[0]?.count || 0),
        in_analysis: Number(inAnalysis[0]?.count || 0),
        awaiting_action: Number(awaitingAction[0]?.count || 0),
        approved_today: Number(approvedToday[0]?.count || 0),
        sla_over_15: Number(slaOver15[0]?.count || 0),
        volume_solicitado: Number(volumeStats[0]?.volume_solicitado || 0),
        volume_aprovado: Number(volumeStats[0]?.volume_aprovado || 0),
        taxa_aprovacao: Number(volumeStats[0]?.taxa_aprovacao || 0),
        avg_pre_analysis_min: Number(avgTime[0]?.avg_pre_analysis_min || 0),
        avg_to_proposal_min: Number(avgTime[0]?.avg_to_proposal_min || 0),
        recent_applications: recentApps,
        recent_digital_proposals: recentDigitalProposals,
      });
    } else {
      // Dashboard da clínica
      if (!clinicId) return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });

      const monthStart = new Date();
      monthStart.setDate(1);
      monthStart.setHours(0, 0, 0, 0);

      const [stats, recentApps, cardStatsRows, boletoStatsRows] = await Promise.all([
        sql`
          SELECT
            COUNT(*) as total_mes,
            COALESCE(SUM(valor_financiado), 0) as volume_solicitado,
            COALESCE(SUM(CASE WHEN status IN ('APPROVED', 'CONTRACT_SIGNED', 'PAYOUT_SCHEDULED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED') THEN valor_financiado END), 0) as volume_aprovado,
            COUNT(CASE WHEN status IN ('APPROVED', 'CONTRACT_SIGNED', 'PAYOUT_SCHEDULED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED') THEN 1 END)::float / NULLIF(COUNT(*), 0) as taxa_aprovacao
          FROM applications
          WHERE clinic_id = ${clinicId} AND created_at >= ${monthStart.toISOString()}
        `,
        sql`
          SELECT a.*, p.nome as patient_nome, p.cpf as patient_cpf, u.name as creator_name
          FROM applications a
          LEFT JOIN patients p ON p.id = a.patient_id
          LEFT JOIN users u ON u.id = a.created_by_user_id
          WHERE a.clinic_id = ${clinicId}
          ORDER BY a.created_at DESC LIMIT 10
        `,
        sql`
          SELECT
            COALESCE(SUM(net_amount) FILTER (WHERE status = 'PAID' AND paid_at >= ${monthStart.toISOString()}), 0) AS card_paid_month,
            COALESCE(SUM(net_amount) FILTER (WHERE status = 'PAID' AND payout_status = 'PENDING_PAYOUT'), 0) AS card_pending_payout,
            COALESCE(SUM(net_amount) FILTER (WHERE status = 'PAID' AND payout_status = 'PAID_OUT'), 0) AS card_paid_out
          FROM card_payment_links
          WHERE clinic_id = ${clinicId}::uuid
        `.catch(() => [{ card_paid_month: 0, card_pending_payout: 0, card_paid_out: 0 }]),
        sql`
          SELECT
            COALESCE(SUM(net_advance_amount) FILTER (WHERE status = 'PAID_OUT'), 0) AS boleto_ant_paid,
            COALESCE(SUM(net_advance_amount) FILTER (WHERE status = 'APPROVED'), 0) AS boleto_ant_pending
          FROM boleto_anticipations
          WHERE clinic_id = ${clinicId}::uuid
        `.catch(() => [{ boleto_ant_paid: 0, boleto_ant_pending: 0 }]),
      ]);

      const s = stats[0];
      const cs = cardStatsRows[0] || {};
      const bs = boletoStatsRows[0] || {};
      return NextResponse.json({
        type: 'clinic',
        total_mes: Number(s?.total_mes || 0),
        volume_solicitado: Number(s?.volume_solicitado || 0),
        volume_aprovado: Number(s?.volume_aprovado || 0),
        taxa_aprovacao: Number(s?.taxa_aprovacao || 0),
        cartao_link_recebido_mes: Number(cs.card_paid_month || 0),
        cartao_link_a_receber: Number(cs.card_pending_payout || 0),
        cartao_link_repassado: Number(cs.card_paid_out || 0),
        boletos_antecipados_pago: Number(bs.boleto_ant_paid || 0),
        boletos_antecipados_pendente: Number(bs.boleto_ant_pending || 0),
        recent_applications: recentApps.map(a => ({
          ...a,
          patient_cpf: String(a.patient_cpf || '').replace(/(\d{3})\.\d{3}\.\d{3}-(\d{2})/, '$1.***.***-$2'),
        })),
      });
    }
  } catch (err) {
    console.error('[Dashboard]', err);
    return NextResponse.json({ error: 'Erro ao carregar dashboard.' }, { status: 500 });
  }
}
