// src/lib/core/quotas.ts
// Controle de Consumo, Quotas, Limites por Organização e Estimativa de Custos (Seção 26)

import { sql } from '../benavera-db';

export type QuotaMetricKey =
  | 'ai_tokens'
  | 'flow_runs'
  | 'seo_crawls'
  | 'studio_records'
  | 'service_tickets';

export interface QuotaDefaultSpec {
  key: QuotaMetricKey;
  label: string;
  unit: string;
  defaultLimit: number;
  defaultUnitCostBrl: number;
}

export const QUOTA_METRICS: Record<QuotaMetricKey, QuotaDefaultSpec> = {
  ai_tokens: {
    key: 'ai_tokens',
    label: 'Tokens de IA (Benavera AI & Autopilot)',
    unit: 'tokens/mês',
    defaultLimit: 100_000,
    defaultUnitCostBrl: 0.000015,
  },
  flow_runs: {
    key: 'flow_runs',
    label: 'Execuções de Automação (Benavera Flow)',
    unit: 'execuções/mês',
    defaultLimit: 500,
    defaultUnitCostBrl: 0.002,
  },
  seo_crawls: {
    key: 'seo_crawls',
    label: 'Páginas Rastreadas (Benavera Search)',
    unit: 'páginas/mês',
    defaultLimit: 100,
    defaultUnitCostBrl: 0.005,
  },
  studio_records: {
    key: 'studio_records',
    label: 'Registros Personalizados (Benavera Studio)',
    unit: 'registros/mês',
    defaultLimit: 5_000,
    defaultUnitCostBrl: 0.0001,
  },
  service_tickets: {
    key: 'service_tickets',
    label: 'Chamados de Atendimento (Benavera Service)',
    unit: 'chamados/mês',
    defaultLimit: 1_000,
    defaultUnitCostBrl: 0.0005,
  },
};

export interface QuotaEvaluationInput {
  used: number;
  requested: number;
  monthlyLimit: number;
  hardStop: boolean;
  alertThresholdPct: number;
}

export interface QuotaEvaluationResult {
  allowed: boolean;
  projectedUsed: number;
  limit: number;
  usagePct: number;
  alertTriggered: boolean;
  reason: string;
}

/** Função pura e testável de avaliação de quota e corte automático. */
export function evaluateQuotaLimit(input: QuotaEvaluationInput): QuotaEvaluationResult {
  const limit = Math.max(0, Math.floor(input.monthlyLimit));
  const used = Math.max(0, Math.floor(input.used));
  const requested = Math.max(0, Math.floor(input.requested));
  const projectedUsed = used + requested;

  // Limite 0 com hardStop = true significa recurso explicitamente bloqueado (quota zerada)
  if (limit === 0) {
    return {
      allowed: !input.hardStop,
      projectedUsed,
      limit,
      usagePct: 100,
      alertTriggered: true,
      reason: input.hardStop
        ? 'Limite mensal configurado como 0 para esta organização.'
        : 'Quota zerada em modo aviso (sem bloqueio).',
    };
  }

  const usagePct = Math.round((projectedUsed / limit) * 100);
  const threshold = Math.min(100, Math.max(1, input.alertThresholdPct || 80));
  const alertTriggered = usagePct >= threshold;

  if (projectedUsed > limit && input.hardStop) {
    return {
      allowed: false,
      projectedUsed,
      limit,
      usagePct,
      alertTriggered: true,
      reason: `Limite mensal atingido (${used.toLocaleString('pt-BR')} / ${limit.toLocaleString('pt-BR')}). Solicite ampliação ao administrador.`,
    };
  }

  return {
    allowed: true,
    projectedUsed,
    limit,
    usagePct,
    alertTriggered,
    reason: alertTriggered
      ? `Alerta: consumo em ${usagePct}% da quota mensal.`
      : 'Dentro da quota mensal.',
  };
}

export function currentPeriodMonth(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export async function checkAndConsumeQuota(params: {
  clinicId: string;
  moduleId: string;
  metricKey: QuotaMetricKey;
  quantity: number;
  actorId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<QuotaEvaluationResult> {
  const period = currentPeriodMonth();
  const spec = QUOTA_METRICS[params.metricKey];

  try {
    const [quotaRows, usedRows] = await Promise.all([
      sql`
        SELECT monthly_limit, hard_stop, alert_threshold_pct, unit_cost_brl
        FROM core_usage_quotas
        WHERE clinic_id = ${params.clinicId}::uuid AND metric_key = ${params.metricKey}
        LIMIT 1
      `,
      sql`
        SELECT COALESCE(SUM(quantity), 0) AS total
        FROM core_usage_ledger
        WHERE clinic_id = ${params.clinicId}::uuid
          AND metric_key = ${params.metricKey}
          AND period_month = ${period}
      `,
    ]);

    const q = quotaRows[0];
    const monthlyLimit = q ? Number(q.monthly_limit) : spec.defaultLimit;
    const hardStop = q ? Boolean(q.hard_stop) : true;
    const alertThresholdPct = q ? Number(q.alert_threshold_pct) : 80;
    const unitCost = q ? Number(q.unit_cost_brl) : spec.defaultUnitCostBrl;
    const used = Number(usedRows[0]?.total || 0);

    const evaluation = evaluateQuotaLimit({
      used,
      requested: params.quantity,
      monthlyLimit,
      hardStop,
      alertThresholdPct,
    });

    if (!evaluation.allowed) {
      return evaluation;
    }

    const estimatedCost = Number((params.quantity * unitCost).toFixed(6));
    await sql`
      INSERT INTO core_usage_ledger (
        clinic_id, module_id, metric_key, quantity, estimated_cost_brl, actor_id, metadata, period_month
      ) VALUES (
        ${params.clinicId}::uuid,
        ${params.moduleId},
        ${params.metricKey},
        ${Math.max(1, Math.floor(params.quantity))},
        ${estimatedCost},
        ${params.actorId || null},
        ${JSON.stringify(params.metadata || {})}::jsonb,
        ${period}
      )
    `;

    return evaluation;
  } catch (err) {
    console.error('[CoreQuotas] Erro ao verificar/registrar consumo:', err);
    return {
      allowed: true,
      projectedUsed: params.quantity,
      limit: spec.defaultLimit,
      usagePct: 0,
      alertTriggered: false,
      reason: 'Fallback temporário de quota.',
    };
  }
}

export interface ClinicQuotaSummary {
  metricKey: QuotaMetricKey;
  label: string;
  unit: string;
  used: number;
  monthlyLimit: number;
  hardStop: boolean;
  alertThresholdPct: number;
  unitCostBrl: number;
  estimatedCostBrl: number;
  usagePct: number;
}

export async function getClinicQuotaSummary(clinicId: string): Promise<{
  periodMonth: string;
  items: ClinicQuotaSummary[];
  totalEstimatedCostBrl: number;
}> {
  const period = currentPeriodMonth();
  const [quotaRows, ledgerRows] = await Promise.all([
    sql`SELECT * FROM core_usage_quotas WHERE clinic_id = ${clinicId}::uuid`,
    sql`
      SELECT metric_key, COALESCE(SUM(quantity), 0) AS used, COALESCE(SUM(estimated_cost_brl), 0) AS cost
      FROM core_usage_ledger
      WHERE clinic_id = ${clinicId}::uuid AND period_month = ${period}
      GROUP BY metric_key
    `,
  ]);

  const qMap = new Map(quotaRows.map((r) => [String(r.metric_key), r]));
  const lMap = new Map(ledgerRows.map((r) => [String(r.metric_key), r]));

  let totalCost = 0;
  const items: ClinicQuotaSummary[] = (Object.keys(QUOTA_METRICS) as QuotaMetricKey[]).map((key) => {
    const spec = QUOTA_METRICS[key];
    const q = qMap.get(key);
    const l = lMap.get(key);
    const used = Number(l?.used || 0);
    const cost = Number(l?.cost || 0);
    const limit = q ? Number(q.monthly_limit) : spec.defaultLimit;
    totalCost += cost;
    return {
      metricKey: key,
      label: spec.label,
      unit: spec.unit,
      used,
      monthlyLimit: limit,
      hardStop: q ? Boolean(q.hard_stop) : true,
      alertThresholdPct: q ? Number(q.alert_threshold_pct) : 80,
      unitCostBrl: q ? Number(q.unit_cost_brl) : spec.defaultUnitCostBrl,
      estimatedCostBrl: Number(cost.toFixed(4)),
      usagePct: limit > 0 ? Math.round((used / limit) * 100) : used > 0 ? 100 : 0,
    };
  });

  return {
    periodMonth: period,
    items,
    totalEstimatedCostBrl: Number(totalCost.toFixed(4)),
  };
}
