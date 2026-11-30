-- Migração aditiva: Links públicos para o cliente preencher o financiamento (Etapa 1 e Etapa 2)
-- Data: 2026-11-30

CREATE TABLE IF NOT EXISTS client_financing_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  token VARCHAR(80) NOT NULL UNIQUE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  application_id UUID REFERENCES applications(id) ON DELETE SET NULL,
  mode VARCHAR(20) NOT NULL DEFAULT 'STAGE1',
  categoria VARCHAR(100),
  procedimento VARCHAR(255),
  valor_tratamento NUMERIC(12,2),
  entrada NUMERIC(12,2) NOT NULL DEFAULT 0,
  client_hint_name VARCHAR(200),
  client_hint_phone VARCHAR(40),
  note TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'OPEN',
  opens_count INTEGER NOT NULL DEFAULT 0,
  last_opened_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_client_financing_links_clinic
  ON client_financing_links (clinic_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_client_financing_links_app
  ON client_financing_links (application_id);
