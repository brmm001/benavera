# DEVELOPMENT_PROGRESS.md — Progresso Contínuo de Desenvolvimento

## 2026-11-28 — Rollout Incremental (Uma Função por Vez)

| Lote | Função | Banco Produção | Branch `master` |
|---|---|---|---|
| **Lote 1** | **Benavera Core** (`core_*`, Busca Global, Lixeira soft-delete no CRM, Unidades/Filiais, Quotas & Custos no Admin) | **Aplicado (`72 → 79 tabelas`)** | **Publicado (`56522ea`)** |
| **Lote 2** | **Benavera Flow** (Automações visuais + NL-to-Flow + Dry-Run) | **Aplicado (`79 → 82 tabelas` + módulo `benavera_flow`)** | **Publicado (`115b1f3`)** |
| **Lote 3** | **Benavera Studio** (Object/Field/Form Builder) | **Aplicado (`82 → 85 tabelas` + módulo `benavera_studio`)** | **Publicado (`355ab6d`)** |
| **Lote 4** | **Benavera Search** (Crawler SEO Técnico SSRF-safe) | **Aplicado (`85 → 88 tabelas` + módulo `benavera_search`)** | **Publicado (`e0cccf1`)** |
| **Lote 5** | **Benavera Service** (Inbox, Chamados, SLA e KB) | **Aplicado (`88 → 91 tabelas` + módulo `benavera_service`)** | **Publicado (`d9df956`)** |
| **Lote 6** | **Benavera AI & Autopilot + Sales Intelligence** | **Aplicado (`91 → 93 tabelas` + módulo `benavera_autopilot`)** | **Em publicação agora** |

---

## 2026-11-28 — Ciclo 1 (Branch `feat/benavera-one` + Neon `dev-benavera-one`)

### Concluído
- **Etapa 1 (Auditoria & Continuidade):**
  - Mapeamento integral das 72 tabelas do Neon, 100+ APIs, 14 módulos existentes, `auth.ts`, `middleware.ts`, `clinic-modules.ts`, `billing-service.ts` e débitos técnicos.
  - Criação dos 14 documentos permanentes em `docs/benavera-one/`.
- **Etapa 2 (Isolamento, Regressão & Segurança):**
  - Branch git `feat/benavera-one` e branch Neon `dev-benavera-one` (`br-calm-field-axkbqy3k`) criadas sem tocar em produção.
  - Zero alterações na página inicial (`src/app/page.tsx`) ou em páginas públicas (`src/app/(public)/**`, `src/content/**`).
  - Criação de `src/lib/core/security.ts` (UUID, SSRF Guard, RBAC+ABAC, classificação de dados e redação LGPD).
  - Atualização de `DELETE /api/painel/crm` para soft-delete em `core_trash` com trilha em `core_audit_logs` (sem exclusão irreversível).
- **Etapa 3 (Benavera Core & Central Admin Modular):**
  - Migração aditiva `scripts/migrations/2026-11-28-benavera-one-core.sql` (21 novas tabelas + 5 módulos Benavera One registrados com `default_available = false`).
  - `src/lib/core/quotas.ts`, `src/lib/core/events.ts`, `src/lib/core/search.ts`.
  - APIs `/api/core/search`, `/api/core/trash`, `/api/core/units` e `/api/admin/clinicas/[id]/quotas`.
  - Controle de quotas, custos unitários, teto de autonomia IA e Kill Switch integrado em `/admin/clinicas/[id]`.
- **Etapas 4, 5, 6, 8 & 12 (Motores + APIs + UIs v1 Reais no Painel Pago):**
  - **Benavera Flow:** `src/lib/flow/engine.ts`, `/api/painel/flow`, `/painel/flow` (construtor visual, NL-to-Flow, dry-run, versionamento, templates clínicos).
  - **Benavera Studio:** `src/lib/studio/engine.ts`, `/api/painel/studio`, `/painel/studio` (Object/Field/Form/Record Builder tipado).
  - **Benavera Search (SEO):** `src/lib/search/auditor.ts`, `/api/painel/search`, `/painel/search` (crawler proprietário SSRF-safe + `robots.txt` + auditoria técnica 20+ checks com evidências).
  - **Benavera Service:** `/api/painel/service`, `/painel/service` (caixa unificada, chamados, SLA, notas internas, CSAT/NPS, Base de Conhecimento).
  - **Benavera Sales Intelligence:** `src/lib/sales/intelligence.ts` (lead scoring explicável + probabilidade de fechamento com índice de confiança).
  - **Benavera AI & Autopilot:** `src/lib/ai/governance.ts`, `/api/painel/autopilot`, `/painel/autopilot` (roteador agnóstico, defesa prompt injection, autonomia 0–4, aprovação humana, Kill Switch, Q&A auditável sobre dados reais da clínica).

### Como Continuar no Próximo Ciclo (Para Qualquer Novo Agente)
1. Verificar `git checkout feat/benavera-one` e ler `docs/benavera-one/MASTER_PLAN.md`, `BACKLOG.md` e `KNOWN_LIMITATIONS.md`.
2. Após autorização do usuário, aplicar `scripts/migrations/2026-11-28-benavera-one-core.sql` no Neon `production` e fazer merge para `master`.
3. Seguir os itens P0/P1 em `docs/benavera-one/BACKLOG.md` (MFA/sessões, rate-limit distribuído, múltiplos pipelines Sales, Cron de execução assíncrona Flow, Benavera Sites v1, Benavera Finance v2).
