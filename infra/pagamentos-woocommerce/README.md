# Benavera — Infraestrutura Auxiliar de Pagamentos (WordPress + WooCommerce + Pagaleve)

Serviço isolado em Docker para hospedar **WordPress + WooCommerce + Plugin Oficial Pagaleve (`wc-pagaleve`)** no subdomínio `pagamentos.benavera.com.br`, sem modificar nem interromper o site principal da Benavera (`www.benavera.com.br`).

## Arquitetura Isolada

- **`db` (MariaDB 11.4 LTS)**: banco relacional com volume persistente `mariadb_data`, acessível somente na rede interna Docker.
- **`wordpress` (WordPress 6.7 + PHP 8.3 + Apache + WP-CLI)**: imagem endurecida (`expose_php=Off`, `memory_limit=384M`, XML-RPC bloqueado, `DISALLOW_FILE_EDIT=true`) com Must-Use Plugin `benavera-pagaleve-bridge.php`.
- **`wp-bootstrap`**: provisiona automaticamente na 1ª subida:
  - WordPress em `pt_BR` (`America/Sao_Paulo`, `noindex`);
  - WooCommerce em BRL com **Guest Checkout obrigatório** (paciente nunca precisa criar conta);
  - Plugin oficial **`wc-pagaleve`** ativado em modo **Sandbox**;
  - Produto virtual oculto `BENAVERA-TRATAMENTO`;
  - Webhooks `order.created` e `order.updated` apontando para `https://www.benavera.com.br/api/webhooks/pagaleve-woo`.
- **`caddy` (Caddy 2.9)**: proxy reverso com **HTTPS automático Let's Encrypt (TLS 1.3)**, HSTS e cabeçalhos de segurança.
- **`backup`**: dump diário automático do MariaDB + `wp-content` com retenção de 14 dias em `./backups/`.

---

## Opção 0 — Deploy Mais Rápido (5 min, R$ 0/mês): Render Free + TiDB Cloud Starter (sem cartão)

A imagem Docker já vem com **WordPress + WooCommerce + Plugin Oficial Pagaleve (`wc-pagaleve`) pré-empacotados** e suporte a porta dinâmica `$PORT` + MySQL SSL.

1. **Banco MySQL gratuito (sem cartão):** crie um cluster **TiDB Cloud Starter** (`https://tidbcloud.com`, 5 GB grátis) ou **Layerbase MariaDB** grátis e anote `Host:Porta`, `Database`, `User` e `Password`.
2. **Subir no Render pelo Blueprint (`render.yaml` na raiz do repositório):**
   - Acesse `https://dashboard.render.com` → **New + → Blueprint** → selecione o repositório **`brmm001/benavera`**.
   - O Render detectará automaticamente o serviço **`benavera-pagamentos`** (`plan: free`, Docker).
   - Preencha `WORDPRESS_DB_HOST` (com `:4000` no TiDB), `WORDPRESS_DB_NAME`, `WORDPRESS_DB_USER`, `WORDPRESS_DB_PASSWORD`, `WP_ADMIN_PASSWORD` e (opcional) `BENAVERA_WC_WEBHOOK_SECRET`. Deixe `WP_SITE_URL` vazio inicialmente para usar a URL `https://benavera-pagamentos.onrender.com` na hora!
3. **Acessar o WordPress e criar a conta Pagaleve:**
   - Aguarde o deploy ficar **Live** e abra **`https://benavera-pagamentos.onrender.com/wp-admin`** (usuário `benavera_admin` + senha que você definiu em `WP_ADMIN_PASSWORD`).
   - Vá em **Plugins → Pix 4x sem juros - Pagaleve → Configurações** e conclua o cadastro da conta Pagaleve em **Sandbox**.
4. **Conectar o subdomínio `pagamentos.benavera.com.br`:**
   - No Render (**Settings → Custom Domains**), adicione `pagamentos.benavera.com.br` e crie o registro CNAME/A indicado no DNS da Vercel.
   - Depois defina `WP_SITE_URL=https://pagamentos.benavera.com.br` nas Environment Variables do Render.

---

## Opção 1 — Hospedagem 100% Gratuita em Produção (Oracle Cloud Always Free)

A Vercel não executa containers PHP + MariaDB com disco persistente. Para operar `pagamentos.benavera.com.br` com **custo zero** sem contratar serviços pagos:

1. Crie uma VM **Ubuntu 24.04** no plano **Oracle Cloud Always Free** (VM.Standard.A1.Flex — até 4 OCPUs, 24 GB RAM e 200 GB de disco persistente gratuitos permanentemente) e libere as portas TCP `80` e `443` na Security List + `ufw`.
2. Instale Docker + Docker Compose:
   ```bash
   curl -fsSL https://get.docker.com | sh
   sudo usermod -aG docker "$USER"
   ```
3. Copie a pasta `infra/pagamentos-woocommerce` para o servidor (ex.: `/opt/benavera-pagamentos`), gere os segredos e suba a stack:
   ```bash
   cd /opt/benavera-pagamentos
   chmod +x scripts/*.sh
   ./scripts/generate-secrets.sh
   docker compose up -d --build
   docker compose logs -f wp-bootstrap
   ```

## Opção 2 — Subir Localmente para Testes (Docker Desktop)

```bash
cd infra/pagamentos-woocommerce
cp .env.example .env
# Edite no .env:
#   PAGAMENTOS_SITE_ADDRESS=:8088
#   WP_SITE_URL=http://localhost:8088
#   WP_FORCE_SSL_ADMIN=false
#   HTTP_PORT=8088
docker compose up -d --build
```

---

## Configuração de DNS (`pagamentos.benavera.com.br`)

O domínio `benavera.com.br` utiliza DNS gerenciado pela **Vercel** (`ns1.vercel-dns.com` / `ns2.vercel-dns.com`).

1. No painel da Vercel onde `benavera.com.br` está configurado (**Domains → benavera.com.br → DNS Records**):
   - Crie/atualize o registro:
     - **Type**: `A`
     - **Name**: `pagamentos`
     - **Value**: `<IP_PUBLICO_DO_SERVIDOR_DOCKER>`
     - **TTL**: `300`
2. Aguarde a propagação (~2–5 minutos). O **Caddy** emitirá automaticamente o certificado SSL Let's Encrypt para `https://pagamentos.benavera.com.br`.
3. Valide o healthcheck:
   ```bash
   curl -s https://pagamentos.benavera.com.br/wp-json/benavera-pagamentos/v1/health
   ```

---

## Conclusão do Cadastro e Conexão Pagaleve (Sandbox → Produção)

1. Acesse **`https://pagamentos.benavera.com.br/wp-admin`** com `WP_ADMIN_USER` e `WP_ADMIN_PASSWORD` do `.env`.
2. Vá em **Plugins → Plugins instalados → Pix 4x sem juros - Pagaleve → Configurações**:
   - Caso apareça o fluxo de criação de conta Pagaleve, complete o cadastro comercial da Benavera ou informe as credenciais recebidas da equipe Pagaleve (`lojista@pagaleve.com.br`).
   - Mantenha **Ambiente = Sandbox**, **Tempo da Cron = 15 minutos**, **Logs = Habilitado** e **Tipo de checkout = Checkout transparente** (ou Redirect conforme orientação Pagaleve).
3. Gere chaves da API REST do WooCommerce para a Benavera:
   - Vá em **WooCommerce → Configurações → Avançado → API REST → Adicionar chave**.
   - Descrição: `Benavera Backend Integration`, Permissão: **Leitura/Gravação**.
   - Copie `Consumer key (ck_...)` e `Consumer secret (cs_...)`.
4. Configure na Vercel (projeto principal da Benavera):
   - `WOO_PAGALEVE_BASE_URL=https://pagamentos.benavera.com.br`
   - `WOO_PAGALEVE_CONSUMER_KEY=ck_...`
   - `WOO_PAGALEVE_CONSUMER_SECRET=cs_...`
   - `WOO_PAGALEVE_WEBHOOK_SECRET=<mesmo valor de BENAVERA_WC_WEBHOOK_SECRET>`
5. No painel da Benavera (`/admin/pix-parcelado`), clique em **Testar conexão WooCommerce + Pagaleve** para confirmar que o plugin oficial está ativo e o webhook validado.
6. Realize compras de teste em **Sandbox** usando o Simulador Sandbox da Pagaleve (documentação: `https://docs.pagaleve.com.br/docs/woocommerce`) antes de autorizar operações reais.

## Manutenção

- **Backup manual**: `docker compose exec backup /bin/bash /usr/local/bin/benavera-backup.sh`
- **Restore**: `./scripts/restore.sh backups/mariadb_YYYYMMDDTHHMMSSZ.sql.gz`
- **Atualização controlada**: `./scripts/update.sh`
