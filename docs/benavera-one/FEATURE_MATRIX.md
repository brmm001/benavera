# FEATURE_MATRIX.md — Matriz de Funcionalidades Benavera One

**Última atualização:** 2026-11-28  
**Legenda de Status:** `Não implementada` | `Planejada` | `Em desenvolvimento` | `Implementada` | `Validada` | `Equivalente` | `Superior`

| Módulo | Funcionalidade | Status | Evidência / Localização |
|---|---|---|---|
| **Benavera Core** | Multi-tenant isolado por `clinic_id` + revalidação DB de sessão | **Validada** | `src/lib/auth.ts`, `src/lib/clinic-modules.ts`, `tests/benavera-core-security.test.ts` |
| **Benavera Core** | Filiais e Unidades por organização (fuso/moeda) | **Implementada** | `core_units`, `src/app/api/core/units/route.ts` |
| **Benavera Core** | Motor RBAC + ABAC + classificação Comercial/Clínico/Financeiro | **Validada** | `src/lib/core/security.ts`, `core_abac_policies` |
| **Benavera Core** | Feature Flags 7 níveis sem deploy | **Validada** | `src/lib/clinic-modules.ts`, `/admin/planos`, `/admin/clinicas/[id]` |
| **Benavera Core** | Quotas, controle de consumo, alertas 80% e hard-stop 100% | **Validada** | `src/lib/core/quotas.ts`, `/api/admin/clinicas/[id]/quotas` |
| **Benavera Core** | Barramento central de eventos com idempotência | **Implementada** | `core_events`, `src/lib/core/events.ts` |
| **Benavera Core** | Auditoria estruturada unificada (before/after + IP) | **Implementada** | `core_audit_logs`, `src/lib/core/events.ts` |
| **Benavera Core** | Lixeira e recuperação de registros (soft-delete 90d) | **Validada** | `core_trash`, `/api/core/trash`, `DELETE /api/painel/crm` |
| **Benavera Core** | Busca global multi-entidade isolada por tenant | **Implementada** | `src/lib/core/search.ts`, `GET /api/core/search` |
| **Benavera Core** | MFA (TOTP), gestão de dispositivos e SSO SAML/OIDC | **Planejada** | Tabela `user_sessions` existente; sprint dedicado no backlog |
| **Benavera Sales** | CRM Kanban integrado ao financiamento de saúde | **Validada** | `/painel/crm`, `/api/painel/crm`, `/financiamentos` |
| **Benavera Sales** | Lead scoring explicável + probabilidade de fechamento com confiança | **Validada** | `src/lib/sales/intelligence.ts`, `tests/benavera-studio-data.test.ts` |
| **Benavera Sales** | Propostas digitais com aceite e PDF + links seguros | **Validada** | `/painel/propostas-digitais`, `/orcamento/[token]`, `/painel/links` |
| **Benavera Sales** | Recuperação de orçamentos perdidos e metas/comissões | **Validada** | `/painel/recuperacao`, `/painel/metas`, `/representante`, `/atendente` |
| **Benavera Sales** | Múltiplos pipelines customizados e assinatura ICP/jurídica integrada | **Planejada** | Backlog Etapa 5b |
| **Benavera Flow** | Construtor visual de automações (gatilhos, condições, ações, esperas) | **Validada** | `src/lib/flow/engine.ts`, `/api/painel/flow`, `/painel/flow` |
| **Benavera Flow** | Compilador Linguagem Natural → Fluxo visual editável | **Validada** | `compileNaturalLanguageToFlow` em `src/lib/flow/engine.ts` |
| **Benavera Flow** | Simulação (Dry-Run), versionamento e proteção anti-loop/SSRF | **Validada** | `tests/benavera-flow-engine.test.ts` |
| **Benavera Studio** | Object Builder, Field Builder, Form & Record CRUD validado | **Validada** | `src/lib/studio/engine.ts`, `/api/painel/studio`, `/painel/studio` |
| **Benavera Studio** | Page Builder, Dashboard Builder e API Builder visual | **Planejada** | Backlog Etapa 4b |
| **Benavera Search** | Crawler proprietário SSRF-safe com respeito a `robots.txt` e sitemap | **Validada** | `src/lib/search/auditor.ts`, `/api/painel/search`, `/painel/search` |
| **Benavera Search** | Auditoria técnica SEO (20+ verificações com evidência e correção) | **Validada** | `auditHtmlDocument` em `src/lib/search/auditor.ts`, `tests/benavera-search-seo.test.ts` |
| **Benavera Search** | Crawler distribuído, grafo global de backlinks e Common Crawl | **Planejada** | Requer workers dedicados e storage (ver `COST_CONTROL.md`) |
| **Benavera Search** | GEO (visibilidade em IA) e SEO Local (Google Business Profile) | **Em desenvolvimento** | Base `bv_geo_observations` e `/admin/aquisicao` existentes |
| **Benavera Service** | Caixa unificada, chamados, SLA, notas internas, CSAT/NPS e Base KB | **Implementada** | `/api/painel/service`, `/painel/service`, `service_*` |
| **Benavera Marketing** | Campanhas, atribuição first-party (`bv_web_*`) e UTMs | **Em desenvolvimento** | `/painel/campanhas`, `/admin/aquisicao`, `src/lib/acquisition.ts` |
| **Benavera Marketing** | Integrações oficiais Google Ads, Meta Ads e WhatsApp Business API | **Planejada** | Aguarda credenciais OAuth/API oficiais |
| **Benavera Data** | Indicadores comerciais + consultas em linguagem natural auditáveis | **Em desenvolvimento** | `/painel/indicadores`, `/painel/autopilot` (Q&A auditável) |
| **Benavera AI & Autopilot** | Roteador agnóstico de LLM + defesa contra prompt injection | **Validada** | `src/lib/ai/governance.ts` |
| **Benavera AI & Autopilot** | Autonomia níveis 0–4, bloqueio de alto risco e Kill Switch | **Validada** | `core_autopilot_settings`, `/api/painel/autopilot`, `/painel/autopilot` |
| **Benavera Sites** | Construtor visual de sites e LPs integrado ao Search | **Planejada** | Etapa 9 |
| **Benavera Radar** | Monitoramento contínuo de concorrência, preços públicos e alertas | **Planejada** | Etapa 10 |
| **Benavera Finance** | Financiamento multi-parceiro (Parcelex + Konsiga), repasses, assinaturas MP | **Validada** | Produção ativa (`applications`, `financial_partners`, `payouts`, `saas_invoices`) |
| **Benavera Finance** | Contas a pagar/receber, fluxo de caixa e DRE gerencial | **Planejada** | Etapa 13 |
