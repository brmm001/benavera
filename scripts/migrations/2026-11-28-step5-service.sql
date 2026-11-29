-- ============================================================================
-- BENAVERA ONE — Migração Incremental Lote 5: Benavera Service
-- Escopo: APENAS tabelas de atendimento/chamados/KB (service_*) + registro do módulo
-- Data: 2026-11-28
-- ============================================================================

CREATE TABLE IF NOT EXISTS service_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  protocol VARCHAR(32) NOT NULL,
  channel VARCHAR(24) NOT NULL DEFAULT 'WEB_CHAT' CHECK (channel IN ('WHATSAPP', 'WEB_CHAT', 'EMAIL', 'SMS', 'PHONE', 'INTERNAL')),
  contact_name VARCHAR(160) NOT NULL,
  contact_phone VARCHAR(40),
  contact_email VARCHAR(160),
  subject VARCHAR(200) NOT NULL,
  category VARCHAR(64) NOT NULL DEFAULT 'atendimento',
  priority VARCHAR(16) NOT NULL DEFAULT 'MEDIUM' CHECK (priority IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED')),
  assigned_to VARCHAR(150),
  sla_due_at TIMESTAMPTZ,
  first_response_at TIMESTAMPTZ,
  resolved_at TIMESTAMPTZ,
  csat_score SMALLINT CHECK (csat_score BETWEEN 1 AND 5),
  nps_score SMALLINT CHECK (nps_score BETWEEN 0 AND 10),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_tickets_clinic ON service_tickets(clinic_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS service_messages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id UUID NOT NULL REFERENCES service_tickets(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  sender_type VARCHAR(24) NOT NULL CHECK (sender_type IN ('CUSTOMER', 'AGENT', 'AI_ASSISTANT', 'SYSTEM')),
  sender_name VARCHAR(150) NOT NULL,
  body TEXT NOT NULL,
  is_internal_note BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_messages_ticket ON service_messages(ticket_id, created_at ASC);

CREATE TABLE IF NOT EXISTS service_kb_articles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  title VARCHAR(200) NOT NULL,
  category VARCHAR(80) NOT NULL DEFAULT 'geral',
  content TEXT NOT NULL,
  shortcut VARCHAR(40),
  published BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(150),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_service_kb_clinic ON service_kb_articles(clinic_id, published);

-- Registra Benavera Service e disponibiliza nos planos ativos (100% controlável no Admin sem deploy)
INSERT INTO platform_modules (id, name, description, icon, category, href, is_core, is_active_global, default_available, sort_order, allowed_roles)
VALUES (
  'benavera_service',
  'Benavera Service',
  'Caixa de entrada unificada, chamados com SLA, respostas rápidas, CSAT/NPS e base de conhecimento.',
  'Headphones',
  'pacientes_orcamentos',
  '/painel/service',
  false,
  true,
  true,
  23,
  ARRAY['CLINIC_ADMIN', 'CLINIC_ATTENDANT']
)
ON CONFLICT (id) DO UPDATE SET
  default_available = TRUE,
  is_active_global = TRUE;

UPDATE saas_plans
SET module_ids = array_append(module_ids, 'benavera_service'),
    updated_at = NOW()
WHERE archived = false
  AND NOT ('benavera_service' = ANY(module_ids));
