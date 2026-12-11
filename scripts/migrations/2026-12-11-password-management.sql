-- Migration: Sistema de troca e recuperação de senhas Benavera
-- Data: 2026-12-11
-- 1) Adiciona `password_changed_at` em `users` para revogar sessões JWT antigas após troca/redefinição de senha.
-- 2) Cria tabela `password_reset_tokens` (tokens de uso único armazenados apenas como SHA-256).

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ NULL;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ NULL,
  requested_ip VARCHAR(100) NULL,
  requested_user_agent VARCHAR(300) NULL,
  used_ip VARCHAR(100) NULL,
  origin_portal VARCHAR(40) NOT NULL DEFAULT 'clinic',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user_id
  ON password_reset_tokens (user_id);

CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_expires
  ON password_reset_tokens (expires_at);
