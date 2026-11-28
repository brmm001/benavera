# API_DOCUMENTATION.md — Documentação de APIs Benavera One

**Última atualização:** 2026-11-28  
Todas as rotas privadas retornam `Cache-Control: no-store`, validam sessão via `getSession()` / `getAdminSession()` / `requireClinicModule()` e garantem escopo estrito por `clinic_id`.

---

## 1. Benavera Core

### `GET /api/core/search?q=<termo>`
- **Acesso:** Clínica autenticada (`session.clinicId` obrigatório).
- **Descrição:** Busca global unificada e isolada no tenant em: Pacientes (`patients`), Financiamentos (`applications`), CRM (`clinic_crm_deals`), Propostas Digitais (`clinic_digital_proposals`), Chamados (`service_tickets`) e Registros Studio (`studio_records`).

### `GET /api/core/trash` & `POST /api/core/trash`
- **Acesso:** Clínica autenticada (`CLINIC_ADMIN` ou `CLINIC_ATTENDANT`).
- **GET:** Lista itens excluídos (não restaurados) da clínica.
- **POST `{ trashId }`:** Restaura o registro original (ex.: `clinic_crm_deals`, `studio_records`) a partir do snapshot e grava evento em `core_audit_logs`.

### `GET / POST / PATCH /api/core/units`
- **Acesso:** Clínica autenticada (`POST`/`PATCH` restrito a `CLINIC_ADMIN`).
- **Descrição:** Gestão de filiais/unidades da clínica (nome, CNPJ, cidade/UF, fuso horário, moeda, matriz/filial).

---

## 2. Central Administrativa Modular & Controle de Custos

### `GET / PATCH /api/admin/clinicas/[id]/quotas`
- **Acesso:** `BENAVERA_ADMIN` (`getAdminSession()`).
- **GET:** Retorna quotas configuradas (`core_usage_quotas`), consumo do mês atual (`core_usage_ledger`), custo estimado mensal e configurações de autonomia/kill switch (`core_autopilot_settings`).
- **PATCH:** Atualiza limites mensais por métrica (`ai_tokens`, `flow_runs`, `seo_crawls`, `studio_records`, `service_tickets`), `hard_stop`, `alert_threshold_pct`, `unit_cost_brl`, teto de autonomia (`max_allowed_level`) e kill switch global da clínica — com registro em `module_audit_logs` e `core_audit_logs`.

---

## 3. Benavera Flow (`/api/painel/flow`)
- **Módulo exigido:** `benavera_flow` (`requireClinicModule('benavera_flow')`).
- **GET:** Lista fluxos (`flow_definitions`), templates prontos de clínicas e execuções recentes (`flow_runs`).
- **POST:**
  - `action: 'compile_nl'`: converte descrição em linguagem natural em grafo visual validado e editável.
  - `action: 'create'`: cria fluxo, valida DAG e grava versão 1 em `flow_versions`.
  - `action: 'run'`: executa fluxo em modo `DRY_RUN` (simulação segura) ou `LIVE` (respeitando quota `flow_runs`, idempotência e limite de passos).
- **PATCH:** Atualiza nós/arestas/status (`DRAFT`, `ACTIVE`, `PAUSED`), incrementa versão e salva snapshot de rollback.
- **DELETE `?id=<uuid>`:** Move fluxo para `core_trash` (soft-delete recuperável).

---

## 4. Benavera Studio (`/api/painel/studio`)
- **Módulo exigido:** `benavera_studio`.
- **GET:** Lista objetos personalizados, campos e registros (opcional `?objectId=<uuid>`).
- **POST:**
  - `kind: 'object'`: cria objeto personalizado com classificação de dado (`COMMERCIAL | CLINICAL | FINANCIAL | OPERATIONAL`) e campos tipados.
  - `kind: 'field'`: adiciona novo campo ao objeto.
  - `kind: 'record'`: valida payload contra schema dinâmico do objeto e grava em `studio_records`.
- **DELETE `?kind=record&id=<uuid>`:** Move registro para `core_trash`.

---

## 5. Benavera Search — SEO Técnico (`/api/painel/search`)
- **Módulo exigido:** `benavera_search`.
- **GET:** Lista projetos, execuções de crawl (`search_crawl_runs`) e páginas/problemas do último crawl (`?projectId=<uuid>`).
- **POST:**
  - `action: 'create_project'`: valida URL via `assertSafeExternalUrl()` e cria projeto.
  - `action: 'crawl'`: verifica quota `seo_crawls`, lê `robots.txt` e `sitemap.xml`, rastreia páginas respeitando `Disallow` e SSRF guard, executa 20+ auditorias técnicas reais, grava páginas/score/evidências e contabiliza consumo em `core_usage_ledger`.

---

## 6. Benavera Service (`/api/painel/service`)
- **Módulo exigido:** `benavera_service`.
- **GET:** Lista chamados, SLA, indicadores (abertos, fora do SLA, CSAT médio, NPS), mensagens (`?ticketId=<uuid>`) e artigos da Base de Conhecimento.
- **POST:** Cria chamado (com protocolo e SLA automático por prioridade), adiciona mensagem/nota interna ou cria artigo KB.
- **PATCH:** Atualiza status, prioridade, responsável, CSAT/NPS e marca `first_response_at` / `resolved_at`.

---

## 7. Benavera AI & Autopilot (`/api/painel/autopilot`)
- **Módulo exigido:** `benavera_autopilot`.
- **GET:** Retorna configurações de autonomia (0–4), status do Kill Switch, consumo de tokens, diagnóstico real do funil/receita (sem dados mockados), score de oportunidades do CRM (`Benavera Sales Intelligence`) e histórico `ai_execution_logs`.
- **POST:**
  - `action: 'ask'`: responde perguntas em linguagem natural sobre os dados **reais e autorizados** da clínica (margem, conversão, orçamentos não recuperados, financiamentos, SLA), retornando a resposta + **origem das tabelas e cálculo transparente** (com defesa contra prompt injection e contabilização de quota).
  - `action: 'approve_log' | 'reject_log'`: aprovação humana explícita para ações em `AWAITING_APPROVAL`.
- **PATCH:** Altera nível de autonomia (respeitando `max_allowed_level` definido pelo admin) ou aciona/desativa o **Kill Switch**.
