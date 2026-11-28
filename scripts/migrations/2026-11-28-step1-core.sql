-- ============================================================================
-- BENAVERA ONE — Migração Incremental Lote 1: Benavera Core
-- Escopo: APENAS fundação Core (7 tabelas aditivas, 0 alterações em tabelas existentes)
-- Data: 2026-11-28
-- ============================================================================

-- 1. Filiais / Unidades por clínica
CREATE TABLE IF NOT EXISTS core_units (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  name VARCHAR(160) NOT NULL,
  code VARCHAR(40),
  cnpj VARCHAR(24),
  phone VARCHAR(30),
  city VARCHAR(100),
  state VARCHAR(4),
  timezone VARCHAR(64) NOT NULL DEFAULT 'America/Sao_Paulo',
  currency VARCHAR(8) NOT NULL DEFAULT 'BRL',
  is_headquarters BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_core_units_clinic ON core_units(clinic_id);

-- 2. Políticas ABAC granulares
CREATE TABLE IF NOT EXISTS core_abac_policies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID REFERENCES clinics(id) ON DELETE CASCADE,
  role VARCHAR(64) NOT NULL,
  resource VARCHAR(80) NOT NULL,
  action VARCHAR(40) NOT NULL,
  field_scope VARCHAR(80) NOT NULL DEFAULT '*',
  effect VARCHAR(12) NOT NULL CHECK (effect IN ('ALLOW', 'DENY')),
  conditions JSONB NOT NULL DEFAULT '{}'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(150),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_core_abac_clinic_role ON core_abac_policies(clinic_id, role, resource);

-- 3. Barramento Central de Eventos & Fila Assíncrona
CREATE TABLE IF NOT EXISTS core_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID REFERENCES clinics(id) ON DELETE CASCADE,
  event_type VARCHAR(120) NOT NULL,
  source_module VARCHAR(64) NOT NULL,
  entity_type VARCHAR(64),
  entity_id VARCHAR(120),
  actor_id UUID,
  actor_name VARCHAR(150),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key VARCHAR(160),
  status VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'PROCESSED', 'FAILED', 'DEAD_LETTER')),
  attempts INT NOT NULL DEFAULT 0,
  last_error TEXT,
  scheduled_for TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_core_events_idempotency ON core_events(clinic_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_core_events_clinic_status ON core_events(clinic_id, status, scheduled_for);

-- 4. Auditoria Estruturada Unificada (before/after + IP)
CREATE TABLE IF NOT EXISTS core_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID REFERENCES clinics(id) ON DELETE SET NULL,
  actor_id UUID,
  actor_name VARCHAR(150),
  actor_role VARCHAR(64),
  module_id VARCHAR(64) NOT NULL,
  action VARCHAR(80) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(120),
  before_state JSONB,
  after_state JSONB,
  ip_address VARCHAR(64),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_core_audit_clinic_created ON core_audit_logs(clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_core_audit_entity ON core_audit_logs(entity_type, entity_id);

-- 5. Lixeira e Recuperação de Registros (Soft Delete 90 dias)
CREATE TABLE IF NOT EXISTS core_trash (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  entity_type VARCHAR(64) NOT NULL,
  entity_id VARCHAR(120) NOT NULL,
  display_label VARCHAR(200) NOT NULL,
  snapshot JSONB NOT NULL,
  deleted_by_id UUID,
  deleted_by_name VARCHAR(150),
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  restored_at TIMESTAMPTZ,
  restored_by_name VARCHAR(150),
  purge_after TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '90 days')
);
CREATE INDEX IF NOT EXISTS idx_core_trash_clinic_active ON core_trash(clinic_id, deleted_at DESC) WHERE restored_at IS NULL;

-- 6. Controle de Quotas por Clínica e Métrica
CREATE TABLE IF NOT EXISTS core_usage_quotas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  metric_key VARCHAR(64) NOT NULL,
  monthly_limit BIGINT NOT NULL DEFAULT 0,
  hard_stop BOOLEAN NOT NULL DEFAULT TRUE,
  alert_threshold_pct INT NOT NULL DEFAULT 80,
  unit_cost_brl NUMERIC(12, 6) NOT NULL DEFAULT 0,
  updated_by VARCHAR(150),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (clinic_id, metric_key)
);

-- 7. Ledger Mensal de Consumo e Custos Estimados
CREATE TABLE IF NOT EXISTS core_usage_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  module_id VARCHAR(64) NOT NULL,
  metric_key VARCHAR(64) NOT NULL,
  quantity BIGINT NOT NULL DEFAULT 1,
  estimated_cost_brl NUMERIC(12, 6) NOT NULL DEFAULT 0,
  actor_id UUID,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  period_month VARCHAR(7) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_core_usage_clinic_period ON core_usage_ledger(clinic_id, metric_key, period_month);
