# Benavera — Infraestrutura Auxiliar de Pagamentos (WordPress + WooCommerce + Pagaleve)
# Compatível tanto com Docker Compose (VPS / Oracle Cloud Always Free) quanto com Render Free Docker Web Service.
# Pré-instala WooCommerce oficial e o plugin oficial Pagaleve (wc-pagaleve) na imagem para boot rápido e resiliência.

FROM wordpress:7.2.0-php8.3-apache

# Utilitários mínimos + CA certificates (para MySQL/MariaDB com SSL como TiDB Cloud) + mariadb-client
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
       ca-certificates \
       curl \
       less \
       mariadb-client \
       unzip \
  && update-ca-certificates \
  && rm -rf /var/lib/apt/lists/*

# Instala WP-CLI oficial
RUN curl -fsSL https://raw.githubusercontent.com/wp-cli/builds/gh-pages/phar/wp-cli.phar -o /usr/local/bin/wp \
  && chmod +x /usr/local/bin/wp \
  && wp --info --allow-root

# Pré-baixa plugins oficiais do WordPress.org (WooCommerce + Pagaleve wc-pagaleve >= 1.6.10)
# Mantidos em /usr/src/benavera-plugins para sobreviver a reinícios mesmo em hosts sem disco persistente (ex.: Render Free)
RUN mkdir -p /usr/src/benavera-plugins \
  && curl -fsSL https://downloads.wordpress.org/plugin/woocommerce.11.4.1.zip -o /tmp/woocommerce.zip \
  && unzip -q /tmp/woocommerce.zip -d /usr/src/benavera-plugins \
  && rm -f /tmp/woocommerce.zip \
  && curl -fsSL https://downloads.wordpress.org/plugin/wc-pagaleve.1.7.1.zip -o /tmp/wc-pagaleve.zip \
  && unzip -q /tmp/wc-pagaleve.zip -d /usr/src/benavera-plugins \
  && rm -f /tmp/wc-pagaleve.zip \
  && curl -fsSL https://downloads.wordpress.org/plugin/woocommerce-extra-checkout-fields-for-brazil.4.0.2.zip -o /tmp/brazil.zip \
  && unzip -q /tmp/brazil.zip -d /usr/src/benavera-plugins \
  && rm -f /tmp/brazil.zip \
  && ls -la /usr/src/benavera-plugins

# Hardening PHP + requisitos recomendados WooCommerce & Pagaleve (>= 256M)
RUN { \
  echo 'expose_php = Off'; \
  echo 'display_errors = Off'; \
  echo 'log_errors = On'; \
  echo 'memory_limit = 384M'; \
  echo 'upload_max_filesize = 32M'; \
  echo 'post_max_size = 32M'; \
  echo 'max_execution_time = 120'; \
  echo 'max_input_vars = 3000'; \
  echo 'session.cookie_httponly = 1'; \
  echo 'session.cookie_secure = 1'; \
  echo 'session.use_strict_mode = 1'; \
  echo 'opcache.enable = 1'; \
  echo 'opcache.memory_consumption = 128'; \
  echo 'opcache.interned_strings_buffer = 16'; \
  echo 'opcache.max_accelerated_files = 10000'; \
  echo 'opcache.revalidate_freq = 60'; \
} > /usr/local/etc/php/conf.d/benavera-hardening.ini

# Oculta assinatura do Apache e bloqueia xmlrpc.php
RUN { \
  echo 'ServerTokens Prod'; \
  echo 'ServerSignature Off'; \
  echo '<Files xmlrpc.php>'; \
  echo '  Require all denied'; \
  echo '</Files>'; \
} > /etc/apache2/conf-available/benavera-security.conf \
  && a2enconf benavera-security \
  && a2enmod rewrite headers expires

# O callback WooCommerce traz token na query. Não copiar a query nem o Referer
# para o stdout do Apache. Mantém método, caminho, status, tempo e tamanho.
RUN echo 'LogFormat "%a %t %m %U %H %>s %B %D" bv_path' >> /etc/apache2/conf-available/benavera-security.conf \
  && sed -ri 's/^([[:space:]]*CustomLog[[:space:]]+[^[:space:]]+)[[:space:]]+combined[[:space:]]*$/\1 bv_path/' /etc/apache2/sites-available/000-default.conf \
  && grep -q 'CustomLog.*bv_path' /etc/apache2/sites-available/000-default.conf \
  && apache2ctl configtest

# Copia Must-Use Plugin, healthcheck leve (sem dependência de DB) e scripts de boot
COPY wp-content/mu-plugins/benavera-pagaleve-bridge.php /usr/src/benavera-mu-plugins/benavera-pagaleve-bridge.php
COPY scripts/benavera-healthz.php /usr/src/benavera-healthz.php
COPY scripts/wp-bootstrap.sh /usr/local/bin/benavera-wp-bootstrap.sh
COPY scripts/entrypoint.sh /usr/local/bin/benavera-entrypoint.sh
RUN sed -i 's/\r$//' /usr/local/bin/benavera-wp-bootstrap.sh /usr/local/bin/benavera-entrypoint.sh \
  && chmod +x /usr/local/bin/benavera-wp-bootstrap.sh /usr/local/bin/benavera-entrypoint.sh

EXPOSE 80 10000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-80}/benavera-healthz.php" >/dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/benavera-entrypoint.sh"]
CMD ["apache2-foreground"]
