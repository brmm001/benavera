-- Migration: Módulo de Cartão Parcelado via Link (recebimento líquido sem descontos)
-- Data: 2026-12-11
-- Suporta múltiplos provedores plugáveis (InfinitePay, Mercado Pago, Asaas),
-- cálculo de gross-up para garantir 100% do valor líquido sem descontos e rastreamento de repasse PIX.

CREATE TABLE IF NOT EXISTS card_link_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  active_provider VARCHAR(30) NOT NULL DEFAULT 'mercadopago',
  default_max_installments SMALLINT NOT NULL DEFAULT 12,
  fee_pass_through BOOLEAN NOT NULL DEFAULT TRUE,
  mdr_percent NUMERIC(6,3) NOT NULL DEFAULT 4.980,
  fixed_fee_brl NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  benavera_take_rate_percent NUMERIC(6,3) NOT NULL DEFAULT 0.000,
  monthly_interest_estimate_percent NUMERIC(6,3) NOT NULL DEFAULT 2.490,
  infinitepay_handle VARCHAR(120) NULL,
  allow_free_plan BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO card_link_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS card_payment_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  patient_id UUID NULL REFERENCES patients(id) ON DELETE SET NULL,
  application_id UUID NULL REFERENCES applications(id) ON DELETE SET NULL,
  created_by_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  provider VARCHAR(30) NOT NULL,
  provider_order_nsu VARCHAR(120) NOT NULL UNIQUE,
  provider_preference_id VARCHAR(160) NULL,
  provider_payment_id VARCHAR(160) NULL,
  checkout_url TEXT NULL,
  patient_nome VARCHAR(200) NOT NULL,
  patient_cpf VARCHAR(30) NULL,
  patient_email VARCHAR(200) NULL,
  patient_celular VARCHAR(40) NULL,
  descricao VARCHAR(255) NOT NULL,
  net_amount NUMERIC(12,2) NOT NULL,
  gross_amount NUMERIC(12,2) NOT NULL,
  gateway_fee_estimated NUMERIC(12,2) NOT NULL DEFAULT 0,
  benavera_fee_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  fee_pass_through BOOLEAN NOT NULL DEFAULT TRUE,
  max_installments SMALLINT NOT NULL DEFAULT 12,
  paid_installments SMALLINT NULL,
  paid_amount NUMERIC(12,2) NULL,
  card_brand VARCHAR(50) NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING',
  payout_status VARCHAR(30) NOT NULL DEFAULT 'NOT_READY',
  payout_paid_at TIMESTAMPTZ NULL,
  payout_note TEXT NULL,
  expires_at TIMESTAMPTZ NULL,
  paid_at TIMESTAMPTZ NULL,
  webhook_payload JSONB NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_card_payment_links_clinic ON card_payment_links (clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_card_payment_links_status ON card_payment_links (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_card_payment_links_app ON card_payment_links (application_id) WHERE application_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_card_payment_links_provider_pay ON card_payment_links (provider, provider_payment_id) WHERE provider_payment_id IS NOT NULL;
