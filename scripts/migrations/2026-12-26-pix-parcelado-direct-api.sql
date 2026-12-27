-- Migration: Pix Parcelado via API Direta (White-Label na Benavera)
-- Data: 2026-12-26
-- Adiciona modo 'direct_api' (padrão) ao módulo pix_parcelado mantendo compatibilidade com registros anteriores.

ALTER TABLE pix_parcelado_settings
  ADD COLUMN IF NOT EXISTS integration_mode VARCHAR(20) NOT NULL DEFAULT 'direct_api';

ALTER TABLE pix_parcelado_orders
  ADD COLUMN IF NOT EXISTS integration_mode VARCHAR(20) NOT NULL DEFAULT 'direct_api',
  ADD COLUMN IF NOT EXISTS checkout_expires_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS capture_attempted_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS refund_id VARCHAR(120) NULL;

CREATE INDEX IF NOT EXISTS idx_pix_parcelado_orders_checkout_id
  ON pix_parcelado_orders (pagaleve_checkout_id)
  WHERE pagaleve_checkout_id IS NOT NULL;
