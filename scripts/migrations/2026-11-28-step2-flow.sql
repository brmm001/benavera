-- ============================================================================
-- BENAVERA ONE — Migração Incremental Lote 2: Benavera Flow
-- Escopo: APENAS tabelas de automação visual (flow_*) + registro do módulo na clínica
-- Data: 2026-11-28
-- ============================================================================

CREATE TABLE IF NOT EXISTS flow_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  name VARCHAR(160) NOT NULL,
  description TEXT,
  trigger_type VARCHAR(48) NOT NULL,
  trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  nodes JSONB NOT NULL DEFAULT '[]'::jsonb,
  edges JSONB NOT NULL DEFAULT '[]'::jsonb,
  version INT NOT NULL DEFAULT 1,
  status VARCHAR(24) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'ARCHIVED')),
  max_steps_per_run INT NOT NULL DEFAULT 50,
  created_by VARCHAR(150),
  updated_by VARCHAR(150),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_flow_defs_clinic ON flow_definitions(clinic_id, status);

CREATE TABLE IF NOT EXISTS flow_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_id UUID NOT NULL REFERENCES flow_definitions(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  version INT NOT NULL,
  snapshot JSONB NOT NULL,
  created_by VARCHAR(150),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (flow_id, version)
);

CREATE TABLE IF NOT EXISTS flow_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  flow_id UUID NOT NULL REFERENCES flow_definitions(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  mode VARCHAR(16) NOT NULL DEFAULT 'LIVE' CHECK (mode IN ('LIVE', 'DRY_RUN')),
  status VARCHAR(24) NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'COMPLETED', 'FAILED', 'WAITING_APPROVAL', 'CANCELLED')),
  idempotency_key VARCHAR(160),
  trigger_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  steps_log JSONB NOT NULL DEFAULT '[]'::jsonb,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_flow_runs_clinic ON flow_runs(clinic_id, started_at DESC);

-- Registra o módulo Benavera Flow e habilita nos planos ativos (100% controlável no Admin sem deploy)
INSERT INTO platform_modules (id, name, description, icon, category, href, is_core, is_active_global, default_available, sort_order, allowed_roles)
VALUES (
  'benavera_flow',
  'Benavera Flow',
  'Motor visual de automações com gatilhos, condições, simulação e criação por linguagem natural.',
  'Workflow',
  'ferramentas_comerciais',
  '/painel/flow',
  false,
  true,
  true,
  20,
  ARRAY['CLINIC_ADMIN', 'CLINIC_ATTENDANT']
)
ON CONFLICT (id) DO UPDATE SET
  default_available = TRUE,
  is_active_global = TRUE;

UPDATE saas_plans
SET module_ids = array_append(module_ids, 'benavera_flow'),
    updated_at = NOW()
WHERE archived = false
  AND NOT ('benavera_flow' = ANY(module_ids));
