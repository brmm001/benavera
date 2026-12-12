-- Migration: Oferta pré-aprovada da Etapa 2 (Total liberado + opções de parcelamento)
-- Data: 2026-12-11
-- Permite ao analista Benavera informar o valor total liberado e as opções de parcelamento
-- já na liberação da Etapa 2, visíveis para a clínica e para o cliente no link /preencher/[token].

ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS stage2_offer JSONB NULL;
