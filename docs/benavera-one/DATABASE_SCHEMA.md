# DATABASE_SCHEMA.md — Esquema do Banco de Dados (Neon PostgreSQL 18)

**Projeto Neon:** `damp-bonus-36259838` (`Benavera`)  
**Branch Produção (`br-young-hall-ax6i9b83`):** **93 tabelas** (`72` originais preservadas + `21` aditivas migradas gradualmente nos Lotes 1 a 6)  
**Branch Desenvolvimento (`br-calm-field-axkbqy3k`):** `dev-benavera-one` — **93 tabelas**

---

## 1. Inventário das 72 Tabelas Existentes em Produção (Preservadas)

- **Identidade & Clínicas:** `users`, `user_sessions`, `clinics`, `clinic_preferences`, `notifications`
- **Credenciamento PF/PJ:** `clinic_onboardings`, `clinic_leads`, `onboarding_invites`, `onboarding_documents`, `onboarding_document_files`, `onboarding_document_versions`, `onboarding_acceptances`, `onboarding_audit_logs`, `onboarding_field_changes`, `onboarding_otp_attempts`, `prospect_clinics`
- **Financiamento & Parceiros:** `patients`, `patient_leads`, `applications`, `consent_records` (*timestamp em `accepted_at`*), `documents`, `financial_partners` (Parcelex + Konsiga), `partner_required_fields`, `partner_webhook_events`, `funding_attempts`, `proposals`, `proposal_tokens`, `payouts`, `fee_configs`, `event_logs`
- **SaaS, Planos, Módulos & Cobrança MP:** `platform_modules`, `saas_plans`, `clinic_subscriptions`, `clinic_module_overrides`, `module_audit_logs`, `saas_coupons`, `saas_invoices`, `mp_webhook_events`
- **Painel Pago Clínicas (v1):** `clinic_crm_deals`, `clinic_crm_tasks`, `clinic_digital_proposals`, `clinic_saved_simulations`, `clinic_recovery_items`, `recovery_opportunities`, `clinic_campaigns`, `clinic_consultants`, `clinic_referrals`
- **Vendedores (Representantes & Atendentes):** `representantes`, `representante_vinculos`, `representante_comissoes`, `representante_pagamentos`, `atendente_vinculos`, `atendente_saas_comissoes`, `atendimento_notes`, `seller_signup_links`, `commission_rules`, `commissions`, `lead_distribution_log`, `lead_events`
- **CRM Admin & E-mail:** `crm_activities`, `crm_tasks`, `email_settings`, `email_logs`
- **Conteúdo, Simulador & Aquisição:** `blog_articles`, `simulator_config`, `simulator_config_history`, `simulator_leads`, `bv_web_visitors`, `bv_web_sessions`, `bv_web_events`, `bv_lead_attribution`, `bv_geo_observations`

---

## 2. Novas Tabelas Aditivas Benavera One (`scripts/migrations/2026-11-28-benavera-one-core.sql`)

| Tabela | Módulo | Finalidade | Isolamento |
|---|---|---|---|
| `core_units` | Core | Filiais/unidades por clínica, timezone e moeda | `clinic_id` |
| `core_abac_policies` | Core | Políticas granulares ABAC por role/recurso/campo/operação | `clinic_id` |
| `core_events` | Core | Barramento de eventos e fila assíncrona com idempotência | `clinic_id` |
| `core_audit_logs` | Core | Trilha de auditoria estruturada com before/after | `clinic_id` |
| `core_trash` | Core | Lixeira soft-delete com snapshot JSONB e restauração 90d | `clinic_id` |
| `core_usage_quotas` | Core | Limites customizados por clínica e métrica + custo unitário | `clinic_id` |
| `core_usage_ledger` | Core | Registro mensal de consumo e custo estimado | `clinic_id` |
| `core_autopilot_settings` | AI/Autopilot | Nível de autonomia 0–4, teto admin, kill switch e budget IA | `clinic_id` |
| `ai_execution_logs` | AI/Autopilot | Observabilidade, tokens, custo e fila de aprovação humana | `clinic_id` |
| `flow_definitions` | Flow | Definição visual (nós/arestas/gatilho) de automações | `clinic_id` |
| `flow_versions` | Flow | Histórico imutável de versões para rollback | `clinic_id` |
| `flow_runs` | Flow | Histórico de execuções `LIVE` e `DRY_RUN` passo a passo | `clinic_id` |
| `studio_objects` | Studio | Definição de objetos personalizados e classificação de dado | `clinic_id` |
| `studio_fields` | Studio | Campos tipados (text, number, currency, date, select, etc.) | `clinic_id` |
| `studio_records` | Studio | Registros dinâmicos validados em JSONB | `clinic_id` |
| `search_projects` | Search | Projetos de domínio monitorados no crawler SEO | `clinic_id` |
| `search_crawl_runs` | Search | Execuções de rastreamento, pontuação e totais de erros | `clinic_id` |
| `search_pages` | Search | Páginas rastreadas, metadados, links, hash e evidências SEO | `clinic_id` |
| `service_tickets` | Service | Chamados omnichannel com prioridade, SLA, CSAT e NPS | `clinic_id` |
| `service_messages` | Service | Conversas e notas internas por chamado | `clinic_id` |
| `service_kb_articles` | Service | Base de conhecimento e respostas rápidas por clínica | `clinic_id` |

*(Total na migração: 21 novas tabelas + 5 registros `ON CONFLICT DO NOTHING` em `platform_modules` com `default_available = false`.)*
