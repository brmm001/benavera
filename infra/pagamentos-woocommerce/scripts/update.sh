#!/usr/bin/env bash
# Benavera Pagamentos — Atualização controlada (Backup prévio + WordPress + WooCommerce + wc-pagaleve)

set -euo pipefail

echo "[Update] 1/4 — Executando backup preventivo antes de atualizar..."
docker compose exec -T backup /bin/bash /usr/local/bin/benavera-backup.sh

echo "[Update] 2/4 — Atualizando imagens Docker (MariaDB, Caddy, WordPress base)..."
docker compose pull db caddy
docker compose build --pull wordpress

echo "[Update] 3/4 — Aplicando containers atualizados..."
docker compose up -d db wordpress caddy

echo "[Update] 4/4 — Atualizando plugins oficiais (WooCommerce e wc-pagaleve) + banco WooCommerce..."
docker compose exec -T wordpress wp plugin update woocommerce woocommerce-extra-checkout-fields-for-brazil wc-pagaleve --path=/var/www/html --allow-root
docker compose exec -T wordpress wp wc update --path=/var/www/html --allow-root || true
docker compose exec -T wordpress wp rewrite flush --hard --path=/var/www/html --allow-root || true

echo "[Update] Atualização concluída com sucesso."
