-- Migration: Adicionar modalidade de crédito na Etapa 1 de financiamentos
-- Data: 2026-12-09
-- Modalidades suportadas:
--   - CLT_CONSIGNADO_FGTS_INSS  (Crédito CLT / Consignado / FGTS / INSS)
--   - CREDITO_PESSOAL_CONTA_LUZ (Crédito Pessoal na Conta de Luz)

ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS credit_modality VARCHAR(60);

ALTER TABLE client_financing_links
  ADD COLUMN IF NOT EXISTS credit_modality VARCHAR(60);
