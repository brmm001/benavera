-- Migration: 2026-12-11-boleto-parcelado.sql
-- Módulo de Boleto Parcelado sem Garantia + Venda / Antecipação de Boletos (Recebíveis)

CREATE TABLE IF NOT EXISTS boleto_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active_provider VARCHAR(30) NOT NULL DEFAULT 'mercadopago',
  max_installments INTEGER NOT NULL DEFAULT 24,
  default_monthly_interest_percent NUMERIC(6,3) NOT NULL DEFAULT 0.000,
  anticipation_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  anticipation_monthly_rate_percent NUMERIC(6,3) NOT NULL DEFAULT 3.490,
  anticipation_min_discount_percent NUMERIC(6,3) NOT NULL DEFAULT 3.000,
  anticipation_fixed_fee_brl NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  anticipation_recourse_mode VARCHAR(30) NOT NULL DEFAULT 'WITH_RECOURSE',
  anticipation_min_days_to_due INTEGER NOT NULL DEFAULT 5,
  anticipation_allow_overdue BOOLEAN NOT NULL DEFAULT FALSE,
  anticipation_sla_label VARCHAR(160) NOT NULL DEFAULT 'PIX na conta em até 1 dia útil após aprovação',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO boleto_settings (
  id,
  active_provider,
  max_installments,
  default_monthly_interest_percent,
  anticipation_enabled,
  anticipation_monthly_rate_percent,
  anticipation_min_discount_percent,
  anticipation_fixed_fee_brl,
  anticipation_recourse_mode,
  anticipation_min_days_to_due,
  anticipation_allow_overdue,
  anticipation_sla_label
) VALUES (
  1,
  'mercadopago',
  24,
  0.000,
  TRUE,
  3.490,
  3.000,
  0.00,
  'WITH_RECOURSE',
  5,
  FALSE,
  'PIX na conta em até 1 dia útil após aprovação'
) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS boleto_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  protocol VARCHAR(32) NOT NULL UNIQUE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id UUID REFERENCES patients(id) ON DELETE SET NULL,
  application_id UUID REFERENCES applications(id) ON DELETE SET NULL,
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  provider VARCHAR(30) NOT NULL DEFAULT 'mercadopago',
  guarantee_type VARCHAR(30) NOT NULL DEFAULT 'UNSECURED',
  patient_nome VARCHAR(200) NOT NULL,
  patient_cpf VARCHAR(20) NOT NULL,
  patient_email VARCHAR(200),
  patient_celular VARCHAR(30),
  patient_cep VARCHAR(12),
  patient_logradouro VARCHAR(200),
  patient_numero VARCHAR(30),
  patient_bairro VARCHAR(120),
  patient_cidade VARCHAR(120),
  patient_estado VARCHAR(4),
  descricao TEXT NOT NULL,
  valor_tratamento NUMERIC(12,2) NOT NULL,
  valor_entrada NUMERIC(12,2) NOT NULL DEFAULT 0.00,
  valor_financiado NUMERIC(12,2) NOT NULL,
  valor_total_parcelas NUMERIC(12,2) NOT NULL,
  installments_count INTEGER NOT NULL,
  monthly_interest_percent NUMERIC(6,3) NOT NULL DEFAULT 0.000,
  first_due_date DATE NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'ACTIVE',
  provider_installment_id VARCHAR(120),
  provider_customer_id VARCHAR(120),
  unsecured_risk_accepted BOOLEAN NOT NULL DEFAULT TRUE,
  unsecured_risk_accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_boleto_plans_clinic ON boleto_plans(clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_boleto_plans_status ON boleto_plans(status, created_at DESC);

CREATE TABLE IF NOT EXISTS boleto_installments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id UUID NOT NULL REFERENCES boleto_plans(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  installment_number INTEGER NOT NULL,
  due_date DATE NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  provider VARCHAR(30) NOT NULL DEFAULT 'manual',
  provider_payment_id VARCHAR(120),
  external_reference VARCHAR(120) UNIQUE,
  digitable_line TEXT,
  barcode TEXT,
  pdf_url TEXT,
  bank_slip_expires_at TIMESTAMPTZ,
  paid_at TIMESTAMPTZ,
  paid_amount NUMERIC(12,2),
  paid_to_buyer BOOLEAN NOT NULL DEFAULT FALSE,
  anticipation_id UUID,
  anticipation_status VARCHAR(30) NOT NULL DEFAULT 'NONE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (plan_id, installment_number)
);

CREATE INDEX IF NOT EXISTS idx_boleto_inst_plan ON boleto_installments(plan_id, installment_number ASC);
CREATE INDEX IF NOT EXISTS idx_boleto_inst_clinic_status ON boleto_installments(clinic_id, status, due_date ASC);
CREATE INDEX IF NOT EXISTS idx_boleto_inst_anticipation ON boleto_installments(anticipation_id) WHERE anticipation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_boleto_inst_provider_pay ON boleto_installments(provider_payment_id) WHERE provider_payment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS boleto_anticipations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  plan_id UUID NOT NULL REFERENCES boleto_plans(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  requested_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'REQUESTED',
  recourse_mode VARCHAR(30) NOT NULL DEFAULT 'WITH_RECOURSE',
  installment_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  installments_count INTEGER NOT NULL,
  face_value NUMERIC(12,2) NOT NULL,
  monthly_rate_percent NUMERIC(6,3) NOT NULL,
  discount_amount NUMERIC(12,2) NOT NULL,
  fixed_fee_amount NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  net_advance_amount NUMERIC(12,2) NOT NULL,
  average_days_to_due INTEGER NOT NULL DEFAULT 0,
  pix_key_type VARCHAR(30),
  pix_key VARCHAR(160),
  clinic_notes TEXT,
  admin_notes TEXT,
  rejection_reason TEXT,
  terms_accepted BOOLEAN NOT NULL DEFAULT TRUE,
  terms_accepted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  terms_accepted_ip VARCHAR(80),
  approved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  settled_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  settled_at TIMESTAMPTZ,
  settlement_reference VARCHAR(160),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_boleto_ant_clinic ON boleto_anticipations(clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_boleto_ant_status ON boleto_anticipations(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_boleto_ant_plan ON boleto_anticipations(plan_id, created_at DESC);
