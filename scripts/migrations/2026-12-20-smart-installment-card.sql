-- Migration: Cartão em Parcela Inteligente (Asaas Recorrente sem ocupar limite total)
-- Data: 2026-12-20
-- Adiciona controle em 3 níveis (global Admin, preferência padrão da clínica, toggle por link),
-- trilha de aceite eletrônico do Termo de Confissão de Dívida e tabela de ciclos/parcelas com Dunning Serasa.

-- 1. Configurações globais em card_link_settings
ALTER TABLE card_link_settings
  ADD COLUMN IF NOT EXISTS smart_installment_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS smart_installment_max_cycles SMALLINT NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS smart_installment_monthly_fee_percent NUMERIC(6,3) NOT NULL DEFAULT 2.990,
  ADD COLUMN IF NOT EXISTS smart_installment_fine_percent NUMERIC(5,2) NOT NULL DEFAULT 2.00,
  ADD COLUMN IF NOT EXISTS smart_installment_interest_monthly_percent NUMERIC(5,2) NOT NULL DEFAULT 1.00,
  ADD COLUMN IF NOT EXISTS smart_installment_auto_anticipate_cycle BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS smart_installment_dunning_enabled BOOLEAN NOT NULL DEFAULT TRUE;

-- 2. Preferência padrão por clínica (opcional — desligada por padrão até o dono da clínica habilitar)
ALTER TABLE clinics
  ADD COLUMN IF NOT EXISTS smart_installment_default_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS smart_installment_default_max_cycles SMALLINT NOT NULL DEFAULT 12;

-- 3. Colunas de Parcela Inteligente e trilha jurídica em card_payment_links
ALTER TABLE card_payment_links
  ADD COLUMN IF NOT EXISTS smart_installment_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS smart_installment_max_cycles SMALLINT NULL,
  ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(30) NOT NULL DEFAULT 'STANDARD',
  ADD COLUMN IF NOT EXISTS asaas_customer_id VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS asaas_subscription_id VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS smart_cycles_total SMALLINT NULL,
  ADD COLUMN IF NOT EXISTS smart_cycles_paid SMALLINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS smart_cycle_amount NUMERIC(12,2) NULL,
  ADD COLUMN IF NOT EXISTS smart_next_due_date DATE NULL,
  ADD COLUMN IF NOT EXISTS smart_contract_version VARCHAR(40) NULL,
  ADD COLUMN IF NOT EXISTS smart_contract_hash VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS smart_contract_accepted_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS smart_contract_ip VARCHAR(80) NULL,
  ADD COLUMN IF NOT EXISTS smart_contract_user_agent TEXT NULL;

CREATE INDEX IF NOT EXISTS idx_card_payment_links_asaas_sub
  ON card_payment_links (asaas_subscription_id)
  WHERE asaas_subscription_id IS NOT NULL;

-- 4. Tabela de acompanhamento parcela a parcela (ciclos mensais Asaas + antecipação + negativação Serasa)
CREATE TABLE IF NOT EXISTS card_smart_installment_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  card_link_id UUID NOT NULL REFERENCES card_payment_links(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  cycle_number SMALLINT NOT NULL,
  total_cycles SMALLINT NOT NULL,
  asaas_payment_id VARCHAR(80) NULL UNIQUE,
  due_date DATE NOT NULL,
  amount NUMERIC(12,2) NOT NULL,
  net_clinic_amount NUMERIC(12,2) NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'SCHEDULED',
  -- SCHEDULED | CONFIRMED | RECEIVED | OVERDUE | DUNNING_REQUESTED | DUNNING_RECEIVED | REFUNDED | CHARGEBACK | CANCELLED
  paid_at TIMESTAMPTZ NULL,
  anticipation_id VARCHAR(80) NULL,
  anticipation_status VARCHAR(30) NULL,
  dunning_id VARCHAR(80) NULL,
  dunning_status VARCHAR(30) NULL,
  dunning_type VARCHAR(30) NULL,
  dunning_requested_at TIMESTAMPTZ NULL,
  payout_status VARCHAR(30) NOT NULL DEFAULT 'NOT_READY',
  -- NOT_READY | PENDING_PAYOUT | PAID_OUT
  payout_paid_at TIMESTAMPTZ NULL,
  payout_note TEXT NULL,
  invoice_url TEXT NULL,
  raw_payload JSONB NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (card_link_id, cycle_number)
);

CREATE INDEX IF NOT EXISTS idx_smart_cycles_link ON card_smart_installment_cycles (card_link_id, cycle_number);
CREATE INDEX IF NOT EXISTS idx_smart_cycles_clinic_status ON card_smart_installment_cycles (clinic_id, status, due_date);
CREATE INDEX IF NOT EXISTS idx_smart_cycles_asaas_pay ON card_smart_installment_cycles (asaas_payment_id) WHERE asaas_payment_id IS NOT NULL;
