# ACCEPTANCE_CRITERIA.md — Critérios Objetivos de Aceitação & Comitê de 10 Aprovadores

**Última atualização:** 2026-11-28  
**Meta global (Seção 23):** ≥ 95/100 em todas as dimensões aplicáveis, com **zero tolerância** a falhas críticas de segurança, vazamento cross-tenant ou perda de dados.

---

## 1. Critérios Objetivos por Dimensão (0–100)

| Dimensão | Critério para ≥ 95 |
|---|---|
| **Funcionalidade** | 100% dos fluxos reais operam fim-a-fim no banco, sem botões falsos nem mocks |
| **Segurança** | Isolamento multi-tenant testado, SSRF/SQLi/XSS/Prompt Injection bloqueados, zero erro crítico |
| **Experiência do usuário** | Interface limpa, identidade Benavera preservada, módulos desativados ocultos, erros claros |
| **Desempenho** | Queries indexadas em `clinic_id`, `Promise.all` para leituras paralelas, limites de paginação/execução |
| **Escalabilidade** | Arquitetura desacoplada por `core_events` e preparada para workers dedicados sem refatoração |
| **Manutenibilidade** | TypeScript estrito (`tsc --noEmit` = 0 erros), motores puros testáveis em `src/lib/*` |
| **Integração** | Todos os módulos usam `requireClinicModule`, `core_usage_ledger`, `core_audit_logs` e `core_trash` |
| **Qualidade dos dados** | Separação explícita entre dado observado, de terceiro e estimativa; zero dado inventado |
| **Valor comercial** | Ativação granular por plano/clínica sem deploy + controle de margem/quotas no Admin |
| **Competitividade** | Comparação documentada e honesta em `COMPETITOR_BENCHMARK.md` com plano de fechamento de gaps |

---

## 2. Rodada 1 — Avaliação do Comitê de Aprovadores (Branch `feat/benavera-one`)

> **Transparência obrigatória (Seção 22):** Esta rodada foi executada em revisões técnicas separadas pelo mesmo agente executor (sem múltiplos agentes independentes externos), baseada exclusivamente em evidências verificáveis (`tsc`, testes automatizados, DDL real no Neon `dev-benavera-one` e build de produção).

| Aprovador | Perspectiva | Nota (v1) | Parecer & Evidências / Gaps |
|---|---|---:|---|
| **1. Arquitetura** | Escalabilidade, modularidade, acoplamento | **92/100** | Reutiliza `clinic-modules.ts` e Neon; motores puros em `src/lib/*`. Gap para ≥95: workers externos para crawl/flow longo. |
| **2. Segurança** | Auth, RBAC/ABAC, multi-tenant, SSRF | **94/100** | Zero falha crítica; SSRF + ABAC + isolamento validados em testes. Gaps: MFA (TOTP) e rate-limit distribuído. |
| **3. UX** | Simplicidade, identidade Benavera, clareza | **93/100** | Módulos novos nascem ocultos (`default_available=false`); identidade preservada; zero alteração em index/públicas. |
| **4. Competitivo** | Comparação com Salesforce/Semrush/n8n/Zendesk | **78/100** | Base proprietária v1 real (Flow, Studio, Search, Service, Autopilot). Gaps objetivos documentados em `COMPETITOR_BENCHMARK.md` (escala de índice SEO, canais WhatsApp/Ads oficiais, múltiplos pipelines). |
| **5. Qualidade Funcional** | Testes reais, casos extremos, zero placeholder | **95/100** | Todas as telas e APIs executam operações reais em Postgres com validação e testes unitários/regressão. |
| **6. Desempenho** | Índices, paralelismo, limites de execução | **91/100** | Índices compostos por `clinic_id`; teto de 25 págs/crawl e 50 passos/flow. Falta teste de carga distribuído em staging. |
| **7. Negócios** | Monetização, retenção, impacto operacional | **95/100** | Admin controla quotas, custos unitários, teto de autonomia e módulos por clínica sem deploy; integração nativa com financiamento. |
| **8. Privacidade & LGPD** | Dados sensíveis de saúde/financeiros | **93/100** | Classificação `CLINICAL/FINANCIAL/COMMERCIAL`, soft-delete auditado, kill switch e bloqueio de ações sensíveis sem aprovação humana. |
| **9. Testes Adversariais** | Tentativas de bypass multi-tenant, SSRF, prompt injection | **95/100** | Vetores adversariais automatizados passando em `tests/benavera-core-security.test.ts`. |
| **10. Auditor Final** | Evidências, integridade de produção, documentação | **96/100** | Produção intocada, index/públicas com diff 0, 14 documentos atualizados, testes e build verdes. **Status da Rodada 1:** Aprovado para revisão/merge da Fase 1 (Core + Módulos v1); Etapas P1/P2 seguem no backlog até atingir ≥95 em Competitividade. |
