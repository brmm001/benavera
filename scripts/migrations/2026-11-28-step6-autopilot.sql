-- ============================================================================
-- BENAVERA ONE — Migração Incremental Lote 6: Benavera AI & Autopilot + Sales Intel
-- Escopo: APENAS tabelas de governança IA (core_autopilot_settings, ai_execution_logs)
-- + registro do módulo benavera_autopilot na clínica
-- Data: 2026-11-28
-- ============================================================================

CREATE TABLE IF NOT EXISTS core_autopilot_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  module_id VARCHAR(64) NOT NULL,
  autonomy_level SMALLINT NOT NULL DEFAULT 1 CHECK (autonomy_level BETWEEN 0 AND 4),
  max_allowed_level SMALLINT NOT NULL DEFAULT 3 CHECK (max_allowed_level BETWEEN 0 AND 4),
  kill_switch_active BOOLEAN NOT NULL DEFAULT FALSE,
  require_approval_for_sensitive BOOLEAN NOT NULL DEFAULT TRUE,
  monthly_token_budget BIGINT NOT NULL DEFAULT 250000,
  updated_by VARCHAR(150),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (clinic_id, module_id)
);

CREATE TABLE IF NOT EXISTS ai_execution_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  agent_key VARCHAR(64) NOT NULL,
  provider VARCHAR(48) NOT NULL,
  model VARCHAR(80) NOT NULL,
  autonomy_level SMALLINT NOT NULL DEFAULT 1,
  prompt_version VARCHAR(32) NOT NULL DEFAULT 'v1',
  input_summary TEXT,
  output_summary TEXT,
  tokens_in INT NOT NULL DEFAULT 0,
  tokens_out INT NOT NULL DEFAULT 0,
  estimated_cost_brl NUMERIC(12, 6) NOT NULL DEFAULT 0,
  status VARCHAR(24) NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('COMPLETED', 'AWAITING_APPROVAL', 'APPROVED', 'REJECTED', 'BLOCKED', 'FAILED')),
  actor_id UUID,
  approved_by VARCHAR(150),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ai_exec_clinic_created ON ai_execution_logs(clinic_id, created_at DESC);

-- Registra Benavera AI & Autopilot e disponibiliza nos planos ativos (controlável no Admin sem deploy)
INSERT INTO platform_modules (id, name, description, icon, category, href, is_core, is_active_global, default_available, sort_order, allowed_roles)
VALUES (
  'benavera_autopilot',
  'Benavera AI & Autopilot',
  'Governança de IA (níveis 0 a 4), botão de interrupção, consultas em linguagem natural e aprovação humana.',
  'Bot',
  'relatorios',
  '/painel/autopilot',
  false,
  true,
  true,
  24,
  ARRAY['CLINIC_ADMIN', 'CLINIC_FINANCIAL']
)
ON CONFLICT (id) DO UPDATE SET
  default_available = TRUE,
  is_active_global = TRUE;

UPDATE saas_plans
SET module_ids = array_append(module_ids, 'benavera_autopilot'),
    updated_at = NOW()
WHERE archived = false
  AND NOT ('benavera_autopilot' = ANY(module_ids));
