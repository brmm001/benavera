// src/app/api/admin/clinicas/[id]/quotas/route.ts
// Central Administrativa Modular: Quotas de Consumo, Custos Unitários, Limites de IA & Kill Switch por Clínica
import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { isValidUuid } from '@/lib/core/security';
import { getClinicQuotaSummary, QUOTA_METRICS, type QuotaMetricKey } from '@/lib/core/quotas';
import { logModuleAudit } from '@/lib/clinic-modules';
import { recordCoreAudit } from '@/lib/core/events';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session || session.role !== 'BENAVERA_ADMIN') {
    return NextResponse.json({ error: 'Acesso restrito ao Superadministrador.' }, { status: 403 });
  }
  const { id } = await params;
  if (!isValidUuid(id)) return NextResponse.json({ error: 'ID de clínica inválido.' }, { status: 400 });

  try {
    const [summary, autopilotRows] = await Promise.all([
      getClinicQuotaSummary(id),
      sql`SELECT * FROM core_autopilot_settings WHERE clinic_id = ${id}::uuid ORDER BY module_id ASC`,
    ]);
    return NextResponse.json(
      { success: true, ...summary, autopilot: autopilotRows },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Admin Quotas GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar quotas da clínica (verifique se a migração Benavera One foi aplicada).' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session || session.role !== 'BENAVERA_ADMIN') {
    return NextResponse.json({ error: 'Acesso restrito ao Superadministrador.' }, { status: 403 });
  }
  const { id } = await params;
  if (!isValidUuid(id)) return NextResponse.json({ error: 'ID de clínica inválido.' }, { status: 400 });

  try {
    const body = await request.json().catch(() => ({}));

    if (body.kind === 'quota') {
      const metricKey = String(body.metric_key || '') as QuotaMetricKey;
      if (!(metricKey in QUOTA_METRICS)) {
        return NextResponse.json({ error: 'Métrica de quota inválida.' }, { status: 400 });
      }
      const monthlyLimit = Math.max(0, Math.floor(Number(body.monthly_limit) || 0));
      const hardStop = body.hard_stop !== false;
      const alertPct = Math.min(100, Math.max(10, Math.floor(Number(body.alert_threshold_pct) || 80)));
      const unitCost = Math.max(0, Number(body.unit_cost_brl) || 0);

      await sql`
        INSERT INTO core_usage_quotas (clinic_id, metric_key, monthly_limit, hard_stop, alert_threshold_pct, unit_cost_brl, updated_by, updated_at)
        VALUES (${id}::uuid, ${metricKey}, ${monthlyLimit}, ${hardStop}, ${alertPct}, ${unitCost}, ${session.name}, NOW())
        ON CONFLICT (clinic_id, metric_key) DO UPDATE SET
          monthly_limit = EXCLUDED.monthly_limit,
          hard_stop = EXCLUDED.hard_stop,
          alert_threshold_pct = EXCLUDED.alert_threshold_pct,
          unit_cost_brl = EXCLUDED.unit_cost_brl,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
      `;

      await Promise.all([
        logModuleAudit({
          clinicId: id,
          actorId: session.userId,
          actorName: session.name,
          scope: 'OVERRIDE',
          targetId: `quota:${metricKey}`,
          action: 'UPDATE_QUOTA',
          newValue: { monthlyLimit, hardStop, alertPct, unitCost },
        }),
        recordCoreAudit({
          clinicId: id,
          actorId: session.userId,
          actorName: session.name,
          actorRole: session.role,
          moduleId: 'benavera_core',
          action: 'UPDATE_QUOTA',
          entityType: 'core_usage_quotas',
          entityId: metricKey,
          afterState: { monthlyLimit, hardStop, alertPct, unitCost },
        }),
      ]);
    } else if (body.kind === 'autopilot') {
      const moduleId = String(body.module_id || 'global').slice(0, 64);
      const maxAllowed = Math.max(0, Math.min(4, Math.floor(Number(body.max_allowed_level ?? 3))));
      const killSwitch = Boolean(body.kill_switch_active);
      const tokenBudget = Math.max(0, Math.floor(Number(body.monthly_token_budget ?? 250000)));

      await sql`
        INSERT INTO core_autopilot_settings (
          clinic_id, module_id, autonomy_level, max_allowed_level, kill_switch_active, monthly_token_budget, updated_by, updated_at
        ) VALUES (
          ${id}::uuid, ${moduleId}, LEAST(1, ${maxAllowed}), ${maxAllowed}, ${killSwitch}, ${tokenBudget}, ${session.name}, NOW()
        )
        ON CONFLICT (clinic_id, module_id) DO UPDATE SET
          max_allowed_level = EXCLUDED.max_allowed_level,
          autonomy_level = LEAST(core_autopilot_settings.autonomy_level, EXCLUDED.max_allowed_level),
          kill_switch_active = EXCLUDED.kill_switch_active,
          monthly_token_budget = EXCLUDED.monthly_token_budget,
          updated_by = EXCLUDED.updated_by,
          updated_at = NOW()
      `;

      await recordCoreAudit({
        clinicId: id,
        actorId: session.userId,
        actorName: session.name,
        actorRole: session.role,
        moduleId: 'benavera_autopilot',
        action: killSwitch ? 'ADMIN_KILL_SWITCH_ON' : 'ADMIN_UPDATE_AUTOPILOT_CAP',
        entityType: 'core_autopilot_settings',
        entityId: moduleId,
        afterState: { maxAllowed, killSwitch, tokenBudget },
      });
    } else {
      return NextResponse.json({ error: 'Operação inválida.' }, { status: 400 });
    }

    const [summary, autopilotRows] = await Promise.all([
      getClinicQuotaSummary(id),
      sql`SELECT * FROM core_autopilot_settings WHERE clinic_id = ${id}::uuid ORDER BY module_id ASC`,
    ]);
    return NextResponse.json({ success: true, ...summary, autopilot: autopilotRows });
  } catch (err) {
    console.error('[Admin Quotas PATCH]', err);
    return NextResponse.json({ error: 'Erro ao salvar limites da clínica.' }, { status: 500 });
  }
}
