-- Migration: Pix Parcelado via Pagaleve (WooCommerce como intermediário auxiliar)
-- Data: 2026-12-21
-- Mantém a modalidade DESABILITADA por padrão para operações reais até homologação e autorização formal.
-- Prepara arquitetura de Marketplace/Split Pagaleve sem executar split ou repasses automáticos até aprovação.

CREATE TABLE IF NOT EXISTS pix_parcelado_settings (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled_global BOOLEAN NOT NULL DEFAULT FALSE,
  environment VARCHAR(20) NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox', 'production')),
  allow_real_transactions BOOLEAN NOT NULL DEFAULT FALSE,
  woo_base_url TEXT NOT NULL DEFAULT 'https://pagamentos.benavera.com.br',
  default_payment_method VARCHAR(60) NOT NULL DEFAULT 'pagaleve',
  min_amount NUMERIC(12,2) NOT NULL DEFAULT 50.00,
  max_amount NUMERIC(12,2) NOT NULL DEFAULT 15000.00,
  max_installments SMALLINT NOT NULL DEFAULT 4,
  -- Preparação para futuro Split oficial Pagaleve (somente leitura/inativo até autorização formal)
  marketplace_split_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  marketplace_provider_id VARCHAR(100) NULL,
  default_benavera_fee_percent NUMERIC(5,2) NOT NULL DEFAULT 0.00,
  split_authorization_status VARCHAR(40) NOT NULL DEFAULT 'PENDING_PAGALEVE_APPROVAL',
  split_authorized_at TIMESTAMPTZ NULL,
  split_authorization_reference VARCHAR(120) NULL,
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO pix_parcelado_settings (id)
VALUES (1)
ON CONFLICT (id) DO NOTHING;

-- Colunas opcionais na tabela clinics (isolamento multi-tenant + futura identificação de seller Pagaleve)
ALTER TABLE clinics
  ADD COLUMN IF NOT EXISTS pix_parcelado_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS pagaleve_seller_provider_id VARCHAR(100) NULL,
  ADD COLUMN IF NOT EXISTS pagaleve_seller_status VARCHAR(30) NOT NULL DEFAULT 'NOT_ONBOARDED',
  ADD COLUMN IF NOT EXISTS pagaleve_benavera_fee_percent NUMERIC(5,2) NULL;

-- Pedidos dinâmicos Pix Parcelado vinculados à clínica, paciente e operação interna Benavera
CREATE TABLE IF NOT EXISTS pix_parcelado_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operation_code VARCHAR(32) NOT NULL UNIQUE,
  idempotency_key VARCHAR(120) NOT NULL UNIQUE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  created_by_user_id UUID NULL,
  patient_id UUID NULL,
  patient_name VARCHAR(160) NOT NULL,
  patient_cpf_masked VARCHAR(24) NULL,
  patient_email VARCHAR(160) NULL,
  patient_phone VARCHAR(30) NULL,
  -- Rótulo genérico não-clínico enviado ao WooCommerce/Pagaleve (LGPD Art. 11)
  service_label VARCHAR(160) NOT NULL,
  -- Referência interna armazenada apenas na Benavera (NUNCA enviada ao gateway/WooCommerce)
  internal_reference VARCHAR(180) NULL,
  amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(3) NOT NULL DEFAULT 'BRL',
  installments_plan SMALLINT NOT NULL DEFAULT 4,
  environment VARCHAR(20) NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox', 'production')),
  woo_order_id BIGINT NULL UNIQUE,
  woo_order_key VARCHAR(120) NULL,
  woo_order_status VARCHAR(40) NULL,
  pagaleve_checkout_id VARCHAR(120) NULL,
  pagaleve_payment_id VARCHAR(120) NULL,
  payment_url TEXT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'AUTHORIZED', 'PAID', 'CANCELLED', 'DECLINED', 'REFUNDED', 'EXPIRED')),
  verified_on_server BOOLEAN NOT NULL DEFAULT FALSE,
  verified_at TIMESTAMPTZ NULL,
  paid_at TIMESTAMPTZ NULL,
  cancelled_at TIMESTAMPTZ NULL,
  refunded_at TIMESTAMPTZ NULL,
  -- Arquitetura futura de Split Pagaleve (nunca executa nem simula repasse automático antes de aprovação formal)
  split_mode VARCHAR(40) NOT NULL DEFAULT 'NONE_PENDING_APPROVAL',
  split_plan_preview JSONB NULL,
  last_webhook_delivery_id VARCHAR(120) NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pix_parcelado_orders_clinic_created
  ON pix_parcelado_orders (clinic_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pix_parcelado_orders_status
  ON pix_parcelado_orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pix_parcelado_orders_woo_order
  ON pix_parcelado_orders (woo_order_id)
  WHERE woo_order_id IS NOT NULL;

-- Registro de idempotência e auditoria de webhooks WooCommerce (sem armazenar PII ou segredos)
CREATE TABLE IF NOT EXISTS pix_parcelado_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id VARCHAR(120) NOT NULL UNIQUE,
  topic VARCHAR(60) NOT NULL,
  woo_order_id BIGINT NULL,
  event_hash VARCHAR(64) NOT NULL,
  mapped_status VARCHAR(30) NULL,
  server_verified BOOLEAN NOT NULL DEFAULT FALSE,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pix_parcelado_webhook_order
  ON pix_parcelado_webhook_events (woo_order_id, processed_at DESC);
