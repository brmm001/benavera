#!/usr/bin/env bash
# Benavera — Provisionamento Idempotente (WordPress + WooCommerce + Plugin Oficial Pagaleve)
# Executa de forma segura a cada subida de container sem sobrescrever pedidos ou credenciais reais.

set -euo pipefail

WP_PATH="/var/www/html"
EFFECTIVE_SITE_URL="${WP_SITE_URL:-${RENDER_EXTERNAL_URL:-https://pagamentos.benavera.com.br}}"

log() {
  echo "[Benavera WP-Bootstrap] $*"
}

if [ -z "${WORDPRESS_DB_HOST:-}" ] || [ -z "${WORDPRESS_DB_USER:-}" ] || [ -z "${WORDPRESS_DB_NAME:-}" ]; then
  log "Variáveis WORDPRESS_DB_* ausentes — pulando auto-bootstrap."
  exit 0
fi

log "Aguardando wp-config.php e conexão com MySQL/MariaDB..."
for _ in $(seq 1 60); do
  if [ -f "${WP_PATH}/wp-config.php" ] && wp db check --path="${WP_PATH}" --allow-root >/dev/null 2>&1; then
    break
  fi
  sleep 2
done

if ! wp db check --path="${WP_PATH}" --allow-root >/dev/null 2>&1; then
  log "AVISO: Banco MySQL/MariaDB não respondeu ainda. Verifique WORDPRESS_DB_HOST/USER/PASSWORD/NAME."
  exit 1
fi

# Garante Must-Use plugin Benavera e plugins pré-empacotados (WooCommerce + wc-pagaleve)
mkdir -p "${WP_PATH}/wp-content/mu-plugins" "${WP_PATH}/wp-content/plugins"
cp -f /usr/src/benavera-mu-plugins/benavera-pagaleve-bridge.php \
      "${WP_PATH}/wp-content/mu-plugins/benavera-pagaleve-bridge.php"
for plugin_dir in woocommerce wc-pagaleve; do
  if [ -d "/usr/src/benavera-plugins/${plugin_dir}" ] && [ ! -d "${WP_PATH}/wp-content/plugins/${plugin_dir}" ]; then
    cp -a "/usr/src/benavera-plugins/${plugin_dir}" "${WP_PATH}/wp-content/plugins/${plugin_dir}"
  fi
done
chown -R www-data:www-data "${WP_PATH}/wp-content/mu-plugins" "${WP_PATH}/wp-content/plugins" 2>/dev/null || true

# 1. Instala WordPress (somente na primeira execução se WP_ADMIN_PASSWORD estiver preenchida)
if ! wp core is-installed --path="${WP_PATH}" --allow-root >/dev/null 2>&1; then
  if [ -z "${WP_ADMIN_PASSWORD:-}" ]; then
    log "WP_ADMIN_PASSWORD não definida — finalize a instalação pelo navegador em ${EFFECTIVE_SITE_URL}/wp-admin (WooCommerce e Pagaleve já estão pré-instalados)."
    exit 0
  fi

  log "Instalando WordPress em ${EFFECTIVE_SITE_URL}..."
  wp core install \
    --path="${WP_PATH}" \
    --url="${EFFECTIVE_SITE_URL}" \
    --title="${WP_SITE_TITLE:-Benavera Pagamentos}" \
    --admin_user="${WP_ADMIN_USER:-benavera_admin}" \
    --admin_password="${WP_ADMIN_PASSWORD}" \
    --admin_email="${WP_ADMIN_EMAIL:-financeiro@benavera.com.br}" \
    --skip-email \
    --allow-root

  # Idioma pt_BR, fuso São Paulo e bloqueio de indexação pública
  wp language core install pt_BR --path="${WP_PATH}" --allow-root || true
  wp site switch-language pt_BR --path="${WP_PATH}" --allow-root || true
  wp option update timezone_string "America/Sao_Paulo" --path="${WP_PATH}" --allow-root
  wp option update blog_public 0 --path="${WP_PATH}" --allow-root
  wp option update users_can_register 0 --path="${WP_PATH}" --allow-root
  wp option update default_comment_status "closed" --path="${WP_PATH}" --allow-root
  wp option update default_ping_status "closed" --path="${WP_PATH}" --allow-root

  # Remove plugins demo desnecessários (reduz superfície de ataque)
  wp plugin delete hello akismet --path="${WP_PATH}" --allow-root || true
else
  log "WordPress já instalado — preservando base existente."
  # Atualiza siteurl/home caso WP_SITE_URL tenha mudado (ex.: de onrender.com para pagamentos.benavera.com.br)
  if [ -n "${WP_SITE_URL:-}" ]; then
    CURRENT_URL="$(wp option get siteurl --path="${WP_PATH}" --allow-root 2>/dev/null || true)"
    if [ -n "${CURRENT_URL}" ] && [ "${CURRENT_URL}" != "${WP_SITE_URL}" ]; then
      log "Atualizando URL do site para ${WP_SITE_URL}..."
      wp option update siteurl "${WP_SITE_URL}" --path="${WP_PATH}" --allow-root || true
      wp option update home "${WP_SITE_URL}" --path="${WP_PATH}" --allow-root || true
    fi
  fi
fi

# Garante permalinks amigáveis (obrigatório para /wp-json/wc/v3/ e /checkout/order-pay/)
wp rewrite structure '/%postname%/' --hard --path="${WP_PATH}" --allow-root || true

# 2. Ativa WooCommerce oficial (já pré-instalado na imagem Docker; faz fallback para download se ausente)
if ! wp plugin is-installed woocommerce --path="${WP_PATH}" --allow-root >/dev/null 2>&1; then
  log "Baixando WooCommerce oficial..."
  wp plugin install woocommerce --activate --path="${WP_PATH}" --allow-root
else
  wp plugin activate woocommerce --path="${WP_PATH}" --allow-root || true
fi

# Configura WooCommerce para Brasil (BRL) e Checkout Guest-Only (paciente nunca precisa criar conta)
log "Configurando WooCommerce (BRL + Guest Checkout sem conta + páginas de checkout)..."
wp option update woocommerce_default_country "BR:SP" --path="${WP_PATH}" --allow-root
wp option update woocommerce_currency "BRL" --path="${WP_PATH}" --allow-root
wp option update woocommerce_currency_pos "left_space" --path="${WP_PATH}" --allow-root
wp option update woocommerce_price_thousand_sep "." --path="${WP_PATH}" --allow-root
wp option update woocommerce_price_decimal_sep "," --path="${WP_PATH}" --allow-root
wp option update woocommerce_price_num_decimals "2" --path="${WP_PATH}" --allow-root
wp option update woocommerce_enable_guest_checkout "yes" --path="${WP_PATH}" --allow-root
wp option update woocommerce_enable_checkout_login_reminder "no" --path="${WP_PATH}" --allow-root
wp option update woocommerce_enable_signup_and_login_from_checkout "no" --path="${WP_PATH}" --allow-root
wp option update woocommerce_enable_myaccount_registration "no" --path="${WP_PATH}" --allow-root
wp option update woocommerce_coming_soon "no" --path="${WP_PATH}" --allow-root
wp option update woocommerce_store_pages_only "no" --path="${WP_PATH}" --allow-root
wp option update woocommerce_calc_taxes "no" --path="${WP_PATH}" --allow-root
wp option update woocommerce_ship_to_countries "disabled" --path="${WP_PATH}" --allow-root

# Garante criação das páginas essenciais do WooCommerce (incluindo /checkout/)
wp wc tool run install_pages --user="${WP_ADMIN_USER:-benavera_admin}" --path="${WP_PATH}" --allow-root >/dev/null 2>&1 || true

# 3. Ativa o plugin oficial da Pagaleve (slug WordPress.org: wc-pagaleve)
if ! wp plugin is-installed wc-pagaleve --path="${WP_PATH}" --allow-root >/dev/null 2>&1; then
  log "Baixando plugin oficial da Pagaleve (wc-pagaleve)..."
  wp plugin install wc-pagaleve --activate --path="${WP_PATH}" --allow-root
else
  log "Plugin oficial wc-pagaleve pré-instalado — garantindo ativação..."
  wp plugin activate wc-pagaleve --path="${WP_PATH}" --allow-root || true
fi

# Configura Pagaleve em modo SANDBOX por padrão (nunca habilita transações reais sem autorização)
PAGALEVE_ENV="${PAGALEVE_ENVIRONMENT:-sandbox}"
log "Preparando configuração inicial do plugin Pagaleve (ambiente: ${PAGALEVE_ENV})..."
wp eval '
  $env = getenv("PAGALEVE_ENVIRONMENT") ?: "sandbox";
  $isProduction = ($env === "production");
  $apiUser = trim((string) getenv("PAGALEVE_API_USER"));
  $apiPass = trim((string) getenv("PAGALEVE_API_PASSWORD"));

  $opts = get_option("woocommerce_pagaleve_settings", []);
  if (!is_array($opts)) { $opts = []; }

  if (!isset($opts["enabled"])) { $opts["enabled"] = "yes"; }
  if (!isset($opts["title"])) { $opts["title"] = "Pix Parcelado — Pagaleve"; }
  if (!isset($opts["environment"])) { $opts["environment"] = $isProduction ? "production" : "sandbox"; }
  if (!isset($opts["debug"])) { $opts["debug"] = "yes"; }
  if (!isset($opts["cron_time"])) { $opts["cron_time"] = "15"; }
  if ($apiUser !== "" && empty($opts["username"])) { $opts["username"] = $apiUser; }
  if ($apiPass !== "" && empty($opts["password"])) { $opts["password"] = $apiPass; }

  update_option("woocommerce_pagaleve_settings", $opts);
' --path="${WP_PATH}" --allow-root || true

# 4. Cria produto base virtual/oculto para fallback de pedidos dinâmicos Benavera
wp eval '
  if (!class_exists("WC_Product_Simple")) { return; }
  $existingId = wc_get_product_id_by_sku("BENAVERA-TRATAMENTO");
  if (!$existingId) {
    $product = new WC_Product_Simple();
    $product->set_name("Serviço Clínico Benavera");
    $product->set_sku("BENAVERA-TRATAMENTO");
    $product->set_regular_price("1.00");
    $product->set_virtual(true);
    $product->set_catalog_visibility("hidden");
    $product->set_sold_individually(false);
    $product->set_status("publish");
    $id = $product->save();
    echo "Produto base virtual criado (ID=" . $id . ")\n";
  }
' --path="${WP_PATH}" --allow-root || true

# 5. Configura Webhooks WooCommerce -> Benavera automaticamente se BENAVERA_WC_WEBHOOK_SECRET estiver preenchido
if [ -n "${BENAVERA_WC_WEBHOOK_SECRET:-}" ] && [ -n "${BENAVERA_WEBHOOK_URL:-}" ]; then
  log "Verificando webhooks WooCommerce -> ${BENAVERA_WEBHOOK_URL}..."
  wp eval '
    if (!class_exists("WC_Webhook")) { return; }
    $targetUrl = getenv("BENAVERA_WEBHOOK_URL");
    $secret = getenv("BENAVERA_WC_WEBHOOK_SECRET");
    $topics = ["order.updated", "order.created"];
    $dataStore = WC_Data_Store::load("webhook");
    $existingIds = $dataStore->search_webhooks(["limit" => 50]);
    $existingTopics = [];
    foreach ($existingIds as $wid) {
      $wh = wc_get_webhook($wid);
      if ($wh && $wh->get_delivery_url() === $targetUrl) {
        $existingTopics[$wh->get_topic()] = $wid;
      }
    }
    foreach ($topics as $topic) {
      if (isset($existingTopics[$topic])) { continue; }
      $wh = new WC_Webhook();
      $wh->set_name("Benavera Sync (" . $topic . ")");
      $wh->set_topic($topic);
      $wh->set_delivery_url($targetUrl);
      $wh->set_secret($secret);
      $wh->set_status("active");
      $wh->set_api_version("wp_api_v3");
      $wh->set_user_id(1);
      $wh->save();
      echo "Webhook criado: " . $topic . "\n";
    }
  ' --path="${WP_PATH}" --allow-root || true
else
  log "BENAVERA_WC_WEBHOOK_SECRET vazio — cadastre os webhooks após definir o segredo no ambiente."
fi

wp rewrite flush --hard --path="${WP_PATH}" --allow-root || true
chown -R www-data:www-data "${WP_PATH}/wp-content" 2>/dev/null || true

log "Provisionamento concluído com sucesso! Ambiente Pagaleve=${PAGALEVE_ENV}."
log "Painel WordPress: ${EFFECTIVE_SITE_URL}/wp-admin"
log "Healthcheck: ${EFFECTIVE_SITE_URL}/wp-json/benavera-pagamentos/v1/health"
