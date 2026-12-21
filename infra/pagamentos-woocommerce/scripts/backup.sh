#!/usr/bin/env bash
# Benavera Pagamentos — Backup diário do MariaDB + wp-content (sem registrar senhas em logs)

set -euo pipefail

BACKUP_DIR="/backups"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

mkdir -p "${BACKUP_DIR}"

DB_DUMP_FILE="${BACKUP_DIR}/mariadb_${TIMESTAMP}.sql.gz"
FILES_ARCHIVE="${BACKUP_DIR}/wp_content_${TIMESTAMP}.tar.gz"

echo "[Backup] Iniciando dump lógico MariaDB (${TIMESTAMP})..."
MYSQL_PWD="${WORDPRESS_DB_PASSWORD}" mariadb-dump \
  -h "${WORDPRESS_DB_HOST:-db}" \
  -u "${WORDPRESS_DB_USER:-benavera_wp}" \
  --single-transaction \
  --quick \
  --routines \
  --triggers \
  "${WORDPRESS_DB_NAME:-benavera_pagamentos}" | gzip -9 > "${DB_DUMP_FILE}"

echo "[Backup] Compactando wp-content..."
if [ -d "/var/www/html/wp-content" ]; then
  tar -czf "${FILES_ARCHIVE}" -C /var/www/html wp-content
fi

# Remove backups mais antigos que RETENTION_DAYS
find "${BACKUP_DIR}" -type f \( -name "mariadb_*.sql.gz" -o -name "wp_content_*.tar.gz" \) -mtime "+${RETENTION_DAYS}" -delete

echo "[Backup] Concluído com sucesso: $(basename "${DB_DUMP_FILE}") e $(basename "${FILES_ARCHIVE}")."
