#!/usr/bin/env bash
# Benavera Pagamentos — Restauração segura de backup MariaDB
# Uso: ./scripts/restore.sh backups/mariadb_YYYYMMDDTHHMMSSZ.sql.gz

set -euo pipefail

if [ $# -lt 1 ]; then
  echo "Uso: $0 <arquivo_mariadb.sql.gz>"
  exit 1
fi

DUMP_FILE="$1"
if [ ! -f "${DUMP_FILE}" ]; then
  echo "Arquivo não encontrado: ${DUMP_FILE}"
  exit 1
fi

# Carrega .env local (sem expor valores)
if [ -f ".env" ]; then
  set -a
  source .env
  set +a
fi

echo "[Restore] Restaurando ${DUMP_FILE} no container benavera_pagamentos_db..."
gunzip -c "${DUMP_FILE}" | docker compose exec -T -e MYSQL_PWD="${WORDPRESS_DB_PASSWORD}" db \
  mariadb -u "${WORDPRESS_DB_USER:-benavera_wp}" "${WORDPRESS_DB_NAME:-benavera_pagamentos}"

echo "[Restore] Restauração concluída. Reiniciando container WordPress..."
docker compose restart wordpress
echo "[Restore] Concluído."
