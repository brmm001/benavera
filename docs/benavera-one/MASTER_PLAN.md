# MASTER_PLAN.md — Projeto Benavera One

**Última atualização:** 2026-11-28  
**Branch de desenvolvimento seguro:** `feat/benavera-one`  
**Branch Neon isolada para validação:** `dev-benavera-one` (`br-calm-field-axkbqy3k`)  
**Restrição inegociável:** Zero alterações na página inicial (`src/app/page.tsx`) ou em páginas públicas (`src/app/(public)/**`, `src/content/**`).

---

## 1. Visão Estratégica

Evoluir o plano pago da Benavera em uma plataforma empresarial modular, proprietária e orientada por IA (**Benavera One**), integrando nativamente:
1. Infraestrutura central multi-tenant (**Benavera Core**) e controle administrativo sem deploy;
2. Automação visual + NL-to-Flow (**Benavera Flow**);
3. Construtor low-code/no-code (**Benavera Studio**);
4. CRM comercial nativamente conectado a financiamento de saúde (**Benavera Sales**);
5. Atendimento omnichannel com SLA e Base de Conhecimento (**Benavera Service**);
6. Inteligência proprietária de SEO, crawler e concorrência (**Benavera Search**);
7. Central de marketing, atribuição de receita e sites (**Benavera Marketing** & **Benavera Sites**);
8. Inteligência de mercado (**Benavera Radar**) e BI/Analytics com perguntas em linguagem natural (**Benavera Data**);
9. Camada de IA independente de fornecedor e gestão com autonomia graduada 0–4 (**Benavera AI & Autopilot**);
10. Expansão do núcleo financeiro (**Benavera Finance**).

---

## 2. Preservação Integral do Sistema Atual

Tudo que já opera em produção na Benavera é tratado como núcleo protegido:
- Financiamento completo (`applications`, `proposals`, `proposal_tokens`, `funding_attempts`, `payouts`) com parceiros reais **Parcelex** e **Konsiga**;
- Credenciamento PF/PJ (`clinic_onboardings`, OTP, documentos, trilha de auditoria);
- Representantes (`representantes`, `representante_vinculos`, `representante_comissoes`, `representante_pagamentos`) e Atendentes (`atendente_vinculos`, `atendente_saas_comissoes`, `seller_signup_links`);
- Assinaturas e cobrança recorrente real no **Mercado Pago** (`saas_plans`, `clinic_subscriptions`, `saas_invoices`, `saas_coupons`, cancelamento verificado);
- E-mails transacionais e relatórios semanais/mensais via **Resend**;
- Painel pago atual (14 módulos em `platform_modules` sob `ClinicLayoutShell` + `ModuleGate`);
- Todas as páginas públicas, blog, simuladores públicos e SEO atual (intocados).

---

## 3. Roadmap em 15 Etapas Duráveis

| Etapa | Escopo | Status Atual |
|---|---|---|
| **Etapa 1** | Auditoria completa do repositório, banco Neon (72 tabelas), APIs, riscos e criação dos 14 documentos de continuidade | **Concluída** |
| **Etapa 2** | Proteção contra regressões, endurecimento de segurança (SSRF, UUID, ABAC, soft-delete/lixeira, testes de isolamento multi-tenant) | **Concluída (Base)** |
| **Etapa 3** | **Benavera Core** (filiais/unidades, ABAC, barramento de eventos, auditoria unificada, lixeira com restauração, busca global, quotas/custos e Central Admin sem deploy) | **Implementada na branch `feat/benavera-one`** |
| **Etapa 4** | **Benavera Flow** (construtor visual, runtime com idempotência/dry-run/NL-to-Flow) e **Benavera Studio** (Object/Field/Form/Record Builder) | **Implementada (v1 funcional e testada)** |
| **Etapa 5** | **Benavera Sales** (motor de lead scoring explicável, probabilidade de fechamento com confiança, integração CRM ↔ Financiamento, soft-delete) | **Em desenvolvimento (v1 ativa)** |
| **Etapa 6** | **Benavera Service** (caixa unificada, chamados, SLA, notas internas, CSAT/NPS, Base de Conhecimento) | **Implementada (v1 funcional)** |
| **Etapa 7** | **Benavera Marketing** (campanhas, jornadas, analytics first-party, integrações oficiais Google/Meta Ads) | **Planejada (base existente em `/painel/campanhas` e `bv_web_*`)** |
| **Etapa 8** | **Benavera Search** (crawler proprietário SSRF-safe + `robots.txt` + auditoria técnica SEO 20+ checks + índice inicial; workers distribuídos na fase 2) | **Implementada (v1 crawler & auditor real; escala distribuída no backlog)** |
| **Etapa 9** | **Benavera Sites** (construtor visual de sites/LPs + integração nativa com Benavera Search) | **Planejada** |
| **Etapa 10** | **Benavera Radar** (monitoramento contínuo de concorrência, preços públicos e alertas) | **Planejada** |
| **Etapa 11** | **Benavera Data & Analytics** (warehouse analítico, Customer 360, coortes, consultas SQL auditáveis em linguagem natural) | **Em desenvolvimento (v1 Q&A auditável ativa em Autopilot/Data)** |
| **Etapa 12** | **Benavera AI & Autopilot** (roteador agnóstico de LLM, defesa contra prompt injection, autonomia níveis 0–4, aprovação humana obrigatória para alto risco, kill switch) | **Implementada (v1 governança + diagnóstico real)** |
| **Etapa 13** | Integração profunda com **Benavera Finance** (contas a pagar/receber, fluxo de caixa, DRE gerencial, conciliação) | **Planejada** |
| **Etapa 14** | Auditoria competitiva completa (Comitê 10 Aprovadores) e elevação de todas as dimensões para ≥ 95 | **Rodada 1 executada; contínua** |
| **Etapa 15** | Otimização contínua, workers dedicados e expansão multi-setor/internacional | **Planejada** |

---

## 4. Próximo Marco Exigindo Aprovação Administrativa

1. Revisão e aprovação para aplicar `scripts/migrations/2026-11-28-benavera-one-core.sql` no branch Neon `production` (`br-young-hall-ax6i9b83`).
2. Merge controlado da branch `feat/benavera-one` para `master`.
3. Aprovação prévia antes de contratar qualquer infraestrutura paga adicional (workers distribuídos, OpenSearch/ClickHouse, Redis gerenciado ou provedores de LLM comerciais).
