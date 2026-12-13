-- Migration: 2026-12-13-financial-backup-and-18x.sql
-- 1) Libera até 18x no Mercado Pago para Cartão Parcelado via Link
-- 2) Cria log de execuções do backup financeiro horário (1h) no banco primário
-- OBS: As tabelas de destino (`backup_snapshots`, `backup_clinic_balances`, `backup_financial_records`)
-- foram criadas no projeto Neon SEPARADO `benavera-financial-backup` (`little-salad-25306357`, região aws-us-east-1, DB `benavera_backup`).

UPDATE card_link_settings
SET default_max_installments = 18, updated_at = NOW()
WHERE id = 1 AND active_provider = 'mercadopago' AND default_max_installments < 18;

CREATE TABLE IF NOT EXISTS financial_backup_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_key VARCHAR(80) NOT NULL,
  backup_snapshot_id UUID,
  trigger_source VARCHAR(30) NOT NULL DEFAULT 'cron_hourly',
  status VARCHAR(20) NOT NULL DEFAULT 'OK',
  target_host VARCHAR(160),
  clinics_count INTEGER NOT NULL DEFAULT 0,
  records_count INTEGER NOT NULL DEFAULT 0,
  grand_total_clinic_net NUMERIC(14,2) NOT NULL DEFAULT 0,
  payload_sha256 VARCHAR(64),
  duration_ms INTEGER,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fin_backup_runs_created ON financial_backup_runs(created_at DESC);
