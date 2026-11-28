# COST_CONTROL.md — Controle de Consumo, Quotas e Rentabilidade

**Última atualização:** 2026-11-28

---

## 1. Política de Custos Zero-Surpresa

1. **Nenhuma infraestrutura paga adicional foi contratada ou provisionada nesta etapa.** Toda a implementação atual opera exclusivamente sobre o stack já existente (Next.js/Vercel + Neon PostgreSQL 18 + Resend + Mercado Pago).
2. **Controle nativo por organização e métrica (`core_usage_quotas` + `core_usage_ledger`):**
   - `ai_tokens`: tokens consumidos por clínica/mês;
   - `flow_runs`: execuções LIVE de automações por clínica/mês;
   - `seo_crawls`: páginas rastreadas pelo Benavera Search por clínica/mês;
   - `studio_records`: registros dinâmicos criados no Benavera Studio;
   - `service_tickets`: volume de chamados no Benavera Service.
3. **Alertas e Corte Automático:**
   - Alerta automático ao atingir `alert_threshold_pct` (padrão **80%**).
   - Interrupção automática (**HTTP 429**) ao atingir **100%** quando `hard_stop = true` (configurável individualmente pelo Superadmin em `/admin/clinicas/[id]`).
   - Registro de custo unitário (`unit_cost_brl`) e custo estimado acumulado mensal por clínica no ledger para monitoramento de margem e rentabilidade.
4. **Limites Padrão Conservadores (Seguros para Serverless):**
   - `ai_tokens`: `100.000` tokens/mês por padrão;
   - `flow_runs`: `500` execuções/mês, máx. `50` passos por execução (anti-loop);
   - `seo_crawls`: `100` páginas/mês, máx. `25` páginas por execução síncrona;
   - `studio_records`: `5.000` registros/mês;
   - `service_tickets`: `1.000` chamados/mês.

---

## 2. Infraestrutura Futura Que Exigirá Aprovação Administrativa Prévia

| Componente | Motivo Técnico | Estimativa de Quando Ativar | Status |
|---|---|---|---|
| **Provedor LLM Comercial (OpenAI / Anthropic / Gemini API)** | Respostas generativas avançadas além do motor determinístico local | Quando o Admin definir chaves de API e orçamento mensal por plano | **Não contratado — aguardando aprovação** |
| **Workers Dedicados (Docker / Railway / Fly / VPS)** | Crawler contínuo distribuído (>1.000 págs/domínio), renderização JS com Playwright, automações com esperas de dias | Etapa 8b (Search Escala) / Etapa 9 (Sites) / Etapa 10 (Radar) | **Não contratado — aguardando aprovação** |
| **Storage S3-Compatível (Neon Storage / R2 / S3)** | Arquivamento de HTML/snapshots históricos de crawls e anexos de atendimento | Etapa 8b | **Não contratado — aguardando aprovação** |
| **OpenSearch / ClickHouse / pgvector** | Índice web de milhões de páginas e OLAP multi-ano | Etapas 8c e 11b | **Não contratado — aguardando aprovação** |
| **Google Ads API / Meta Ads API / WhatsApp Business API** | Dados oficiais de campanhas, CPC/volume real e mensageria oficial em tempo real | Etapas 6b, 7b e 8b | **Aguardando credenciais oficiais** |
