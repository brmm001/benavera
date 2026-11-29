// src/app/api/painel/autopilot/route.ts
// API: Benavera AI, Autopilot (Níveis 0-4 + Kill Switch), Sales Intelligence e Consultas Auditáveis em Linguagem Natural
import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/benavera-db';
import { requireClinicModule } from '@/lib/clinic-modules';
import { isValidUuid } from '@/lib/core/security';
import { checkAndConsumeQuota, getClinicQuotaSummary } from '@/lib/core/quotas';
import { recordCoreAudit } from '@/lib/core/events';
import { scoreClinicDeal } from '@/lib/sales/intelligence';
import {
  AUTONOMY_LABELS,
  detectPromptInjection,
  evaluateAutonomyGate,
  resolveActiveAiProvider,
} from '@/lib/ai/governance';

export async function GET() {
  const g = await requireClinicModule('benavera_autopilot');
  if (!g.ok) return g.response;

  const cid = g.ctx.clinicId;
  const [settingsRows, logsRows, dealsRows, appsRows, recRows, quotas] = await Promise.all([
    sql`SELECT * FROM core_autopilot_settings WHERE clinic_id = ${cid}::uuid ORDER BY module_id ASC`,
    sql`SELECT * FROM ai_execution_logs WHERE clinic_id = ${cid}::uuid ORDER BY created_at DESC LIMIT 30`,
    sql`SELECT * FROM clinic_crm_deals WHERE clinic_id = ${cid}::uuid ORDER BY updated_at DESC LIMIT 100`,
    sql`SELECT id, status::text AS status, valor_tratamento, valor_financiado, procedimento, created_at FROM applications WHERE clinic_id = ${cid}::uuid ORDER BY created_at DESC LIMIT 200`,
    sql`SELECT COUNT(*) AS c, COALESCE(SUM(valor), 0) AS total FROM clinic_recovery_items WHERE clinic_id = ${cid}::uuid AND status IN ('ABERTA', 'EM_CONTATO')`,
    getClinicQuotaSummary(cid),
  ]);

  const now = Date.now();
  const scoredDeals = dealsRows
    .map((d) => {
      const updatedMs = d.updated_at ? Date.parse(String(d.updated_at)) : now;
      const days = Math.max(0, Math.floor((now - updatedMs) / (1000 * 60 * 60 * 24)));
      return scoreClinicDeal(
        {
          id: String(d.id),
          patientName: String(d.patient_name || 'Paciente'),
          valor: Number(d.valor || 0),
          stage: String(d.stage || 'novo_paciente'),
          hasPhone: Boolean(d.patient_phone),
          hasEmail: Boolean(d.patient_email),
          hasFinancingApplication: Boolean(d.application_id),
          daysSinceLastUpdate: days,
          procedimento: d.procedimento ? String(d.procedimento) : null,
        },
        dealsRows.length
      );
    })
    .sort((a, b) => b.leadScore - a.leadScore)
    .slice(0, 15);

  const globalSetting = settingsRows.find((s) => String(s.module_id) === 'global') || {
    module_id: 'global',
    autonomy_level: 2,
    max_allowed_level: 3,
    kill_switch_active: false,
    require_approval_for_sensitive: true,
    monthly_token_budget: 250000,
  };

  const approvedStatuses = new Set(['APPROVED', 'CONTRACT_SIGNED', 'PAYOUT_SCHEDULED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED']);
  const totalFinanced = appsRows.reduce((acc, a) => acc + Number(a.valor_financiado || 0), 0);
  const approvedApps = appsRows.filter((a) => approvedStatuses.has(String(a.status)));
  const approvedVolume = approvedApps.reduce((acc, a) => acc + Number(a.valor_financiado || 0), 0);

  return NextResponse.json(
    {
      success: true,
      provider: resolveActiveAiProvider(),
      autonomyLabels: AUTONOMY_LABELS,
      globalSetting,
      moduleSettings: settingsRows,
      logs: logsRows,
      scoredDeals,
      quotas,
      diagnostics: {
        totalApplications: appsRows.length,
        totalFinanced,
        approvedCount: approvedApps.length,
        approvedVolume,
        openRecoveryCount: Number(recRows[0]?.c || 0),
        openRecoveryValue: Number(recRows[0]?.total || 0),
        openDealsCount: dealsRows.filter((d) => !['fechado', 'perdido'].includes(String(d.stage))).length,
      },
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: NextRequest) {
  const g = await requireClinicModule('benavera_autopilot');
  if (!g.ok) return g.response;

  const cid = g.ctx.clinicId;
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || 'ask');

  // 1. Aprovação / Rejeição Humana de ação pendente
  if (action === 'approve_log' || action === 'reject_log') {
    const logId = String(body.log_id || '');
    if (!isValidUuid(logId)) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 });
    const nextStatus = action === 'approve_log' ? 'APPROVED' : 'REJECTED';
    const rows = await sql`
      UPDATE ai_execution_logs
      SET status = ${nextStatus}, approved_by = ${g.ctx.session.name}, approved_at = NOW()
      WHERE id = ${logId}::uuid AND clinic_id = ${cid}::uuid AND status = 'AWAITING_APPROVAL'
      RETURNING *
    `;
    if (!rows[0]) return NextResponse.json({ error: 'Ação pendente não encontrada.' }, { status: 404 });
    return NextResponse.json({ success: true, log: rows[0] });
  }

  // 2. Consulta Analítica Auditável em Linguagem Natural (Benavera Data + AI)
  if (action === 'ask') {
    const question = String(body.question || '').trim();
    if (question.length < 4) {
      return NextResponse.json({ error: 'Digite uma pergunta com pelo menos 4 caracteres.' }, { status: 400 });
    }

    const injectionCheck = detectPromptInjection(question);
    if (injectionCheck.flagged) {
      await sql`
        INSERT INTO ai_execution_logs (clinic_id, agent_key, provider, model, autonomy_level, input_summary, output_summary, status, actor_id)
        VALUES (${cid}::uuid, 'data_analyst', 'benavera_guard', 'injection-shield', 0, ${question.slice(0, 300)}, ${injectionCheck.reason || 'Bloqueado'}, 'BLOCKED', ${g.ctx.session.userId}::uuid)
      `;
      return NextResponse.json({ error: injectionCheck.reason }, { status: 400 });
    }

    const settingRows = await sql`
      SELECT autonomy_level, max_allowed_level, kill_switch_active
      FROM core_autopilot_settings WHERE clinic_id = ${cid}::uuid AND module_id = 'global' LIMIT 1
    `;
    const gate = evaluateAutonomyGate({
      configuredLevel: settingRows[0] ? Number(settingRows[0].autonomy_level) : 2,
      adminMaxLevel: settingRows[0] ? Number(settingRows[0].max_allowed_level) : 3,
      killSwitchActive: Boolean(settingRows[0]?.kill_switch_active),
      operationKey: 'analytics_query',
      riskTier: 'LOW_RISK',
    });
    if (gate.decision === 'DENY') {
      return NextResponse.json({ error: gate.reason }, { status: 403 });
    }

    const estimatedTokens = Math.max(150, Math.ceil(question.length * 1.5) + 250);
    const quota = await checkAndConsumeQuota({
      clinicId: cid,
      moduleId: 'benavera_autopilot',
      metricKey: 'ai_tokens',
      quantity: estimatedTokens,
      actorId: g.ctx.session.userId,
      metadata: { action: 'ask' },
    });
    if (!quota.allowed) return NextResponse.json({ error: quota.reason, quota }, { status: 429 });

    // Consultas reais e estritamente isoladas ao tenant (clinic_id)
    const [byProc, byRep, lostRec, finApps] = await Promise.all([
      sql`
        SELECT COALESCE(procedimento, 'Não especificado') AS procedimento,
               COUNT(*) AS total,
               COALESCE(SUM(valor_tratamento), 0) AS soma_tratamento,
               COALESCE(SUM(valor_financiado), 0) AS soma_financiado
        FROM applications
        WHERE clinic_id = ${cid}::uuid AND created_at >= NOW() - INTERVAL '90 days'
        GROUP BY 1
        ORDER BY soma_tratamento DESC
        LIMIT 8
      `,
      sql`
        SELECT COALESCE(responsavel, 'Sem responsável') AS responsavel,
               COUNT(*) AS total_deals,
               COUNT(*) FILTER (WHERE stage = 'fechado') AS fechados,
               COALESCE(SUM(CASE WHEN stage = 'fechado' THEN valor ELSE 0 END), 0) AS valor_fechado
        FROM clinic_crm_deals
        WHERE clinic_id = ${cid}::uuid
        GROUP BY 1
        ORDER BY fechados DESC, valor_fechado DESC
        LIMIT 8
      `,
      sql`
        SELECT COUNT(*) AS abertos, COALESCE(SUM(valor), 0) AS valor_aberto
        FROM clinic_recovery_items
        WHERE clinic_id = ${cid}::uuid AND status IN ('ABERTA', 'EM_CONTATO')
      `,
      sql`
        SELECT COUNT(*) AS total,
               COUNT(*) FILTER (WHERE status::text IN ('APPROVED','CONTRACT_SIGNED','PAYOUT_SCHEDULED','PAYOUT_COMPLETED','TREATMENT_RELEASED')) AS aprovadas,
               COALESCE(SUM(valor_financiado), 0) AS volume_solicitado
        FROM applications
        WHERE clinic_id = ${cid}::uuid
      `,
    ]);

    const qLower = question.toLowerCase();
    const brl = (n: unknown) =>
      new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(n || 0));

    let answer = '';
    const sources: string[] = [];
    let formula = '';

    if (qLower.includes('recepcion') || qLower.includes('vendedor') || qLower.includes('convers') || qLower.includes('respons')) {
      sources.push('clinic_crm_deals (filtrado por clinic_id)');
      formula = 'taxa_conversao = COUNT(stage = fechado) / COUNT(total_deals)';
      if (byRep.length === 0) {
        answer = 'Ainda não há oportunidades cadastradas no CRM desta clínica para calcular a taxa de conversão por responsável.';
      } else {
        const lines = byRep.map((r) => {
          const total = Number(r.total_deals || 0);
          const closed = Number(r.fechados || 0);
          const pct = total > 0 ? ((closed / total) * 100).toFixed(1) : '0.0';
          return `• ${String(r.responsavel)}: ${closed}/${total} fechadas (${pct}%) — ${brl(r.valor_fechado)}`;
        });
        answer = `Desempenho real por responsável no CRM:\n${lines.join('\n')}`;
      }
    } else if (qLower.includes('perdi') || qLower.includes('recupera') || qLower.includes('orçamento') || qLower.includes('orcamento')) {
      sources.push('clinic_recovery_items (status IN ABERTA, EM_CONTATO; filtrado por clinic_id)');
      formula = 'valor_em_aberto = SUM(valor) WHERE status IN (ABERTA, EM_CONTATO)';
      answer = `Você tem atualmente ${Number(lostRec[0]?.abertos || 0)} orçamento(s) em aberto para recuperação, totalizando ${brl(lostRec[0]?.valor_aberto)} em receita potencial ainda não recuperada.`;
    } else if (qLower.includes('tratamento') || qLower.includes('procedimento') || qLower.includes('margem') || qLower.includes('90 dias')) {
      sources.push('applications (últimos 90 dias; filtrado por clinic_id)');
      formula = 'volume_por_procedimento = SUM(valor_tratamento) GROUP BY procedimento';
      if (byProc.length === 0) {
        answer = 'Não há solicitações de financiamento nos últimos 90 dias para ranquear tratamentos.';
      } else {
        const lines = byProc.map(
          (p) => `• ${String(p.procedimento)}: ${Number(p.total)} solicitação(ões) — ${brl(p.soma_tratamento)} total (${brl(p.soma_financiado)} financiado)`
        );
        answer = `Tratamentos com maior volume nos últimos 90 dias:\n${lines.join('\n')}`;
      }
    } else {
      sources.push('applications + clinic_recovery_items + clinic_crm_deals (filtrado por clinic_id)');
      formula = 'Resumo consolidado sobre registros reais da clínica';
      const totalApps = Number(finApps[0]?.total || 0);
      const approved = Number(finApps[0]?.aprovadas || 0);
      const rate = totalApps > 0 ? ((approved / totalApps) * 100).toFixed(1) : '0.0';
      answer = `Panorama real da clínica:\n• Financiamentos: ${totalApps} solicitações (${approved} aprovadas/contratadas — ${rate}%), volume solicitado de ${brl(finApps[0]?.volume_solicitado)}.\n• Orçamentos pendentes de recuperação: ${Number(lostRec[0]?.abertos || 0)} (${brl(lostRec[0]?.valor_aberto)}).\n• Top procedimento (90d): ${byProc[0] ? `${String(byProc[0].procedimento)} (${brl(byProc[0].soma_tratamento)})` : 'sem solicitações recentes'}.`;
    }

    const activeProvider = resolveActiveAiProvider();
    await sql`
      INSERT INTO ai_execution_logs (
        clinic_id, agent_key, provider, model, autonomy_level, input_summary, output_summary, tokens_in, tokens_out, status, actor_id
      ) VALUES (
        ${cid}::uuid, 'data_analyst', ${activeProvider.provider}, ${activeProvider.model},
        ${settingRows[0] ? Number(settingRows[0].autonomy_level) : 2},
        ${question.slice(0, 300)}, ${answer.slice(0, 1000)},
        ${Math.ceil(question.length * 1.5)}, 250, 'COMPLETED', ${g.ctx.session.userId}::uuid
      )
    `;

    return NextResponse.json({
      success: true,
      answer,
      sources,
      formula,
      provider: activeProvider,
      quota,
    });
  }

  return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
}

export async function PATCH(request: NextRequest) {
  const g = await requireClinicModule('benavera_autopilot');
  if (!g.ok) return g.response;
  if (g.ctx.session.role !== 'CLINIC_ADMIN') {
    return NextResponse.json({ error: 'Apenas o administrador da clínica pode alterar níveis de autonomia.' }, { status: 403 });
  }

  const cid = g.ctx.clinicId;
  const body = await request.json().catch(() => ({}));
  const moduleId = String(body.module_id || 'global').slice(0, 64);

  const curRows = await sql`
    SELECT max_allowed_level, autonomy_level, kill_switch_active
    FROM core_autopilot_settings WHERE clinic_id = ${cid}::uuid AND module_id = ${moduleId} LIMIT 1
  `;
  const adminMax = curRows[0] ? Number(curRows[0].max_allowed_level) : 3;
  const requestedLevel = body.autonomy_level !== undefined
    ? Math.max(0, Math.min(adminMax, Math.floor(Number(body.autonomy_level))))
    : (curRows[0] ? Number(curRows[0].autonomy_level) : 2);
  const killSwitch = typeof body.kill_switch_active === 'boolean'
    ? body.kill_switch_active
    : Boolean(curRows[0]?.kill_switch_active);

  const rows = await sql`
    INSERT INTO core_autopilot_settings (
      clinic_id, module_id, autonomy_level, max_allowed_level, kill_switch_active, updated_by, updated_at
    ) VALUES (
      ${cid}::uuid, ${moduleId}, ${requestedLevel}, ${adminMax}, ${killSwitch}, ${g.ctx.session.name}, NOW()
    )
    ON CONFLICT (clinic_id, module_id) DO UPDATE SET
      autonomy_level = LEAST(core_autopilot_settings.max_allowed_level, EXCLUDED.autonomy_level),
      kill_switch_active = EXCLUDED.kill_switch_active,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
    RETURNING *
  `;

  await recordCoreAudit({
    clinicId: cid,
    actorId: g.ctx.session.userId,
    actorName: g.ctx.session.name,
    actorRole: g.ctx.session.role,
    moduleId: 'benavera_autopilot',
    action: killSwitch ? 'CLINIC_KILL_SWITCH_ON' : 'UPDATE_AUTONOMY_LEVEL',
    entityType: 'core_autopilot_settings',
    entityId: moduleId,
    afterState: rows[0],
  });

  return NextResponse.json({
    success: true,
    setting: rows[0],
    cappedByAdmin: body.autonomy_level !== undefined && Number(body.autonomy_level) > adminMax,
  });
}
