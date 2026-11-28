-- ============================================================================
-- BENAVERA ONE — Migração Incremental Lote 3: Benavera Studio
-- Escopo: APENAS tabelas low-code/no-code (studio_*) + registro do módulo na clínica
-- Data: 2026-11-28
-- ============================================================================

CREATE TABLE IF NOT EXISTS studio_objects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  slug VARCHAR(64) NOT NULL,
  name VARCHAR(120) NOT NULL,
  plural_name VARCHAR(120) NOT NULL,
  description TEXT,
  icon VARCHAR(40) NOT NULL DEFAULT 'Database',
  data_classification VARCHAR(24) NOT NULL DEFAULT 'COMMERCIAL' CHECK (data_classification IN ('COMMERCIAL', 'CLINICAL', 'FINANCIAL', 'OPERATIONAL')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(150),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (clinic_id, slug)
);

CREATE TABLE IF NOT EXISTS studio_fields (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  object_id UUID NOT NULL REFERENCES studio_objects(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  field_key VARCHAR(64) NOT NULL,
  label VARCHAR(120) NOT NULL,
  field_type VARCHAR(32) NOT NULL CHECK (field_type IN ('text', 'number', 'currency', 'date', 'boolean', 'select', 'email', 'phone', 'url', 'textarea')),
  required BOOLEAN NOT NULL DEFAULT FALSE,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (object_id, field_key)
);

CREATE TABLE IF NOT EXISTS studio_records (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  object_id UUID NOT NULL REFERENCES studio_objects(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by VARCHAR(150),
  updated_by VARCHAR(150),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_studio_records_obj ON studio_records(clinic_id, object_id, created_at DESC);

-- Registra Benavera Studio e disponibiliza nos planos ativos (100% controlável no Admin sem deploy)
INSERT INTO platform_modules (id, name, description, icon, category, href, is_core, is_active_global, default_available, sort_order, allowed_roles)
VALUES (
  'benavera_studio',
  'Benavera Studio',
  'Construtor low-code/no-code de objetos, campos, formulários e registros personalizados.',
  'Blocks',
  'configuracoes',
  '/painel/studio',
  false,
  true,
  true,
  21,
  ARRAY['CLINIC_ADMIN']
)
ON CONFLICT (id) DO UPDATE SET
  default_available = TRUE,
  is_active_global = TRUE;

UPDATE saas_plans
SET module_ids = array_append(module_ids, 'benavera_studio'),
    updated_at = NOW()
WHERE archived = false
  AND NOT ('benavera_studio' = ANY(module_ids));
