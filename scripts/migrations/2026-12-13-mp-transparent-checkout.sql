-- Migration: 2026-12-13-mp-transparent-checkout.sql
-- Permite configurar a Public Key do Mercado Pago pelo painel Admin para Checkout Transparente em /pagar/[code]

ALTER TABLE card_link_settings
  ADD COLUMN IF NOT EXISTS mercadopago_public_key VARCHAR(200);
