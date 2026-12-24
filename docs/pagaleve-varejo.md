# Pagaleve para varejo | Homologação Benavera

Escopo da branch: piloto administrativo isolado. Não habilita cobrança em produção, repasse, split ou baixa de operações reais. Nenhum segredo pertence ao Git, aos logs ou a variáveis NEXT_PUBLIC.

## Cadastro

1. Em [Varejistas](https://www.pagaleve.com.br/varejistas/como-integrar), escolha Quero integrar minha loja, faturamento real e a plataforma usada. Use os contatos corporativos e o CNPJ do vendedor. Não crie propostas duplicadas.
2. No fluxo automático WooCommerce, use o [guia de varejo](https://public-20230921153955282700000001.s3.amazonaws.com/docs/aom/integration/woo-commerce_rev_1.pdf). No painel autenticado, abra `/wp-admin/admin.php?page=wc-settings&tab=pagaleve-settings&wc-pagaleve-onboarding=true`. Confirme os dados de identificação da loja, e-mail do administrador, HTTPS público e proteção dos registros antes de escolher Sim. Quem já tem conta deve usar as chaves do painel do lojista.
3. A URL de cadastro é dinâmica. O plugin envia a solicitação pelo próprio servidor e recebe um link individual. Não compartilhar esse link ou a URL privada de retorno. Concluir verificações, documentação e aceite pelo titular. Confirmar no painel a aprovação e a disponibilização de credenciais separadas de homologação e produção.
4. Solicitar via [canal de integrações](https://docs.pagaleve.com.br/docs/woocommerce) a habilitação de Direct API no cadastro varejista. Identificar a atividade de correspondente e a operação com clínicas. Confirmar por escrito vendedor contratual, serviços elegíveis, limites por transação, planos, MDR, liquidação e política de reembolso. A autorização de uma loja não autoriza receber vendas de terceiros.

## Instalação auxiliar

A imagem inclui WooCommerce, Brazilian Market e wc-pagaleve em versões fixas. O JavaScript administrativo do wc-pagaleve 1.7.0 e 1.7.1 usa o mesmo parâmetro. A opção de redirecionamento é consumida em admin_init. A tela de plugins ganha um atalho para repetir o fluxo sem desativação. O ambiente é lido de wc_pagaleve_settings_environment. A identificação de Pix parcelado no WooCommerce é pagaleve-pix.

Antes de implantar, use imagem e banco descartáveis em homologação. A atualização do core pode exigir migração do banco. Fazer backup e validar restauração, extensões, permissões e compatibilidade. Conferir variáveis de exemplo em infra/pagamentos-woocommerce e usar banco separado. Com Docker Compose local, executar docker compose config --quiet e docker compose up --build dentro desse diretório. Não expor banco ou painel de teste. LocalWP serve para testar a interface. Retornos da Pagaleve precisam de HTTPS público autorizado. Testar reinício e conferir /wp-json/benavera-pagamentos/v1/health, inclusive brazilFieldsActive, woocommerceActive e pagaleveActive. O healthcheck de processo sozinho não cobre o banco. Manter os logs de pagamento sem corpos, tokens, dados de compradores ou URLs privadas. O filtro nesta branch trata mensagens do WC_Logger com origem Pagaleve. Verificar também os logs do proxy e do servidor antes de liberar retornos. A configuração do WooCommerce é independente das chaves da API direta.

## Piloto Direct API

1. Executar scripts/migrations/2026-12-24-pagaleve-sandbox.sql somente em PostgreSQL de teste. No ambiente de homologação já configurado para a Benavera, apontar DATABASE_URL para essa base. Não usar a base real.
2. Definir no gerenciador de segredos do servidor PAGALEVE_SANDBOX_USERNAME (API Key), PAGALEVE_SANDBOX_PASSWORD (API Secret), PAGALEVE_SANDBOX_ORIGIN (origem HTTPS exata, sem barra final), PAGALEVE_SANDBOX_ENABLED=true. Não usar credenciais de produção. Não habilitar em Vercel Production. A URL pública do webhook deve aceitar POST sem a sessão do painel. Não desabilitar proteções gerais do ambiente.
3. Acessar /admin/pagaleve-sandbox com JWT de BENAVERA_ADMIN. Usar apenas dados de homologação autorizados. O valor é em centavos. O callback de aprovação ou cancelamento volta para o painel. A aba guarda os identificadores da tentativa e do último checkout, sem dados do comprador.
4. O servidor chama POST /v1/authentication e reutiliza o Bearer em memória por até 55 minutos. POST /v1/checkouts envia referência, comprador e URLs. Só é permitido abrir um checkout no host sandbox-checkout.pagaleve.io. Se o host devolvido divergir, validar com a Pagaleve antes de qualquer alteração. A URL de checkout é temporária. Não tratá-la como link de cobrança permanente.
5. Seguir a experiência do comprador e o [simulador oficial](https://docs.pagaleve.com.br/docs/ambiente-sandbox) com o QR recebido. Retornar à mesma aba e consultar o último checkout. Confirmar também no [painel de testes](https://sandbox-dashboard.pagaleve.io/). Não considerar o redirecionamento como pagamento.
6. POST /api/webhooks/pagaleve-direct usa somente o id como aviso. GET /v1/checkouts/{id} confere referência e valor local. CANCELED e EXPIRED encerram a tentativa. AUTHORIZED dispara POST /v1/payments com CAPTURE e chave estável. GET /v1/payments/{id} deve confirmar CAPTURED, checkout, valor e BRL. A atualização condicional impede regressão de estado. Em falha, conferir painel e reconciliar o mesmo id, sem gerar outro pedido. Validar repetição, perda do callback, rejeição e timeout antes de liberar produção. Não há rotina de reconciliação periódica nesta branch.
7. Para autorização em duas etapas a API oferece capture e release. Após captura usar refund. Há métodos internos de teste para ajustes, sem exposição ao cliente ou sincronização de estornos. Homologar separadamente. Não conciliar pagamentos de WooCommerce por essa rota.
8. Desativar PAGALEVE_SANDBOX_ENABLED e retirar segredos para interromper o piloto. Sem merge a versão anterior permanece inalterada. Rodar npm ci, npm test e npx tsc --noEmit. Testes locais simulam o provedor.

## Escopo comercial

[API e ambientes](https://docs.pagaleve.com.br/reference/pagaleve-api) · [Fluxo](https://docs.pagaleve.com.br/reference/integration-flow) · [Webhooks](https://docs.pagaleve.com.br/reference/webhook) · [Liquidação por vendedor](https://docs.pagaleve.com.br/reference/fluxo-e-configuracao)

Para repasse direto, negociar habilitação específica, cadastrar cada clínica e confirmar sua elegibilidade para transferências. A especificação descreve seller_id nos itens e recipients no pagamento. Não habilitar repasse com cadastro pendente ou por simples troca de conta bancária. A API de varejo não substitui essa aprovação. Não prometer limites fixos ou parcelas antes da análise da Pagaleve.
