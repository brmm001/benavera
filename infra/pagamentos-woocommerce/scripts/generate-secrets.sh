#!/usr/bin/env bash
# Gera um arquivo .env com segredos criptográficos fortes (não sobrescreve .env existente).

set -euo pipefail

if [ -f ".env" ]; then
  echo "Arquivo .env já existe. Remova ou renomeie antes de gerar um novo."
  exit 1
fi

gen_secret() {
  openssl rand -hex "$1"
}

cp .env.example .env

DB_PASS="$(gen_secret 24)"
ROOT_PASS="$(gen_secret 24)"
ADMIN_PASS="$(gen_secret 18)"
WEBHOOK_SECRET="$(gen_secret 32)"

sed -i.bak \
  -e "s|CHANGE_ME_DB_PASSWORD|${DB_PASS}|g" \
  -e "s|CHANGE_ME_ROOT_PASSWORD|${ROOT_PASS}|g" \
  -e "s|CHANGE_ME_WP_ADMIN_PASSWORD|${ADMIN_PASS}|g" \
  -e "s|CHANGE_ME_WC_WEBHOOK_SECRET|${WEBHOOK_SECRET}|g" \
  .env && rm -f .env.bak

chmod 600 .env
echo "Arquivo .env gerado com permissões 600."
echo "Guarde BENAVERA_WC_WEBHOOK_SECRET para configurar WOO_PAGALEVE_WEBHOOK_SECRET na Vercel (Benavera)."
