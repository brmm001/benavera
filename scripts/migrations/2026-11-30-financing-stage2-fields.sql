-- Migração aditiva: Campos completos de crédito + Financiamento em 2 etapas
-- Data: 2026-11-30
-- Seguro e idempotente (apenas ADD COLUMN IF NOT EXISTS e ampliação de VARCHAR sem perda de dados).

-- 1) Ampliar patients.cpf de VARCHAR(14) para VARCHAR(24) para comportar CPF e CNPJ formatados
ALTER TABLE patients
  ALTER COLUMN cpf TYPE VARCHAR(24);

-- 2) Campos adicionais do titular/paciente (Dados Pessoais, RG, Benefício, Referências)
ALTER TABLE patients
  ADD COLUMN IF NOT EXISTS sexo VARCHAR(20),
  ADD COLUMN IF NOT EXISTS estado_civil VARCHAR(40),
  ADD COLUMN IF NOT EXISTS nacionalidade VARCHAR(40),
  ADD COLUMN IF NOT EXISTS naturalidade VARCHAR(120),
  ADD COLUMN IF NOT EXISTS alfabetizado VARCHAR(10),
  ADD COLUMN IF NOT EXISTS telefone VARCHAR(30),
  ADD COLUMN IF NOT EXISTS nome_mae VARCHAR(180),
  ADD COLUMN IF NOT EXISTS nome_pai VARCHAR(180),
  ADD COLUMN IF NOT EXISTS rg_numero VARCHAR(40),
  ADD COLUMN IF NOT EXISTS rg_orgao_emissor VARCHAR(160),
  ADD COLUMN IF NOT EXISTS rg_data_emissao DATE,
  ADD COLUMN IF NOT EXISTS rg_estado VARCHAR(4),
  ADD COLUMN IF NOT EXISTS beneficio_matricula VARCHAR(80),
  ADD COLUMN IF NOT EXISTS referencias JSONB NOT NULL DEFAULT '[]'::jsonb;

-- 3) Controle do fluxo de financiamento em 2 etapas na tabela applications
ALTER TABLE applications
  ADD COLUMN IF NOT EXISTS credit_stage SMALLINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS stage2_status VARCHAR(24) NOT NULL DEFAULT 'NOT_REQUESTED',
  ADD COLUMN IF NOT EXISTS stage2_requested_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stage2_requested_by UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS stage2_submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS stage2_note TEXT,
  ADD COLUMN IF NOT EXISTS stage2_data JSONB;

CREATE INDEX IF NOT EXISTS idx_applications_stage2_status
  ON applications (clinic_id, stage2_status, created_at DESC);
