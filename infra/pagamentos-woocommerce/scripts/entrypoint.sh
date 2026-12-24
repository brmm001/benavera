#!/usr/bin/env bash
# Benavera Pagamentos — Entrypoint unificado (Render Free Docker Web Service + Docker Compose)
# 1. Ajusta a porta do Apache dinamicamente para ${PORT:-80} (exigência do Render / Cloud Run / Koyeb).
# 2. Injeta hardening + suporte SSL MySQL (TiDB Cloud / Managed MySQL) em WORDPRESS_CONFIG_EXTRA.
# 3. Sincroniza plugins pré-instalados (WooCommerce + wc-pagaleve) e MU-plugin Benavera em /var/www/html.
# 4. Opcionalmente executa benavera-wp-bootstrap.sh em segundo plano para deixar WP + WooCommerce + Pagaleve prontos.

set -euo pipefail

LISTEN_PORT="${PORT:-80}"

echo "[Benavera Entrypoint] Configurando Apache na porta ${LISTEN_PORT}..."
sed -ri "s/^Listen [0-9]+/Listen ${LISTEN_PORT}/g" /etc/apache2/ports.conf
sed -ri "s/<VirtualHost \*:[0-9]+>/<VirtualHost *:${LISTEN_PORT}>/g" /etc/apache2/sites-available/000-default.conf

# Prepara WORDPRESS_CONFIG_EXTRA padrão caso não tenha sido definido pelo docker-compose
if [ -z "${WORDPRESS_CONFIG_EXTRA:-}" ]; then
  SSL_SNIPPET=""
  if [ "${WORDPRESS_DB_SSL:-false}" = "true" ]; then
    SSL_SNIPPET="if (!defined('MYSQL_CLIENT_FLAGS')) { define('MYSQL_CLIENT_FLAGS', MYSQLI_CLIENT_SSL); }"
  fi

  export WORDPRESS_CONFIG_EXTRA="
if (isset(\$_SERVER['HTTP_X_FORWARDED_PROTO']) && strpos(\$_SERVER['HTTP_X_FORWARDED_PROTO'], 'https') !== false) {
  \$_SERVER['HTTPS'] = 'on';
}
${SSL_SNIPPET}
define('DISALLOW_FILE_EDIT', true);
define('WP_AUTO_UPDATE_CORE', 'minor');
define('WP_POST_REVISIONS', 5);
define('EMPTY_TRASH_DAYS', 15);
define('FORCE_SSL_ADMIN', filter_var(getenv('WP_FORCE_SSL_ADMIN') ?: 'true', FILTER_VALIDATE_BOOLEAN));
define('BENAVERA_MAIN_SITE_URL', getenv('BENAVERA_MAIN_SITE_URL') ?: 'https://www.benavera.com.br');
define('BENAVERA_PAGALEVE_MODE', getenv('PAGALEVE_ENVIRONMENT') ?: 'sandbox');
"
fi

# Sincroniza arquivos pré-empacotados (healthz, MU-plugin, WooCommerce e wc-pagaleve) após o entrypoint oficial copiar o core
sync_bundled_assets() {
  local wp_path="/var/www/html"
  for _ in $(seq 1 45); do
    if [ -f "${wp_path}/wp-load.php" ]; then
      break
    fi
    sleep 1
  done

  cp -f /usr/src/benavera-healthz.php "${wp_path}/benavera-healthz.php"

  mkdir -p "${wp_path}/wp-content/mu-plugins" "${wp_path}/wp-content/plugins"
  cp -f /usr/src/benavera-mu-plugins/benavera-pagaleve-bridge.php \
        "${wp_path}/wp-content/mu-plugins/benavera-pagaleve-bridge.php"

  for plugin_dir in woocommerce woocommerce-extra-checkout-fields-for-brazil wc-pagaleve; do
    if [ -d "/usr/src/benavera-plugins/${plugin_dir}" ] && [ ! -d "${wp_path}/wp-content/plugins/${plugin_dir}" ]; then
      echo "[Benavera Entrypoint] Copiando plugin pré-instalado: ${plugin_dir}..."
      cp -a "/usr/src/benavera-plugins/${plugin_dir}" "${wp_path}/wp-content/plugins/${plugin_dir}"
    fi
  done

  chown -R www-data:www-data "${wp_path}/wp-content/mu-plugins" "${wp_path}/wp-content/plugins" "${wp_path}/benavera-healthz.php" 2>/dev/null || true

  if [ "${WP_AUTO_BOOTSTRAP:-true}" = "true" ]; then
    /usr/local/bin/benavera-wp-bootstrap.sh || echo "[Benavera Entrypoint] Aviso: auto-bootstrap aguardando configuração de banco/credenciais."
  fi
}

sync_bundled_assets &

# Executa entrypoint oficial da imagem WordPress
exec docker-entrypoint.sh "$@"
