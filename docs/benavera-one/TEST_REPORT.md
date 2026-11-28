# TEST_REPORT.md — Relatório de Testes e Evidências Reais

**Data da execução:** 2026-11-28  
**Branch Git:** `feat/benavera-one` (baseada em `master` `821444f`)  
**Branch Neon validada:** `dev-benavera-one` (`br-calm-field-axkbqy3k`) — **Produção intocada (`br-young-hall-ax6i9b83` com 72 tabelas)**

---

## 1. Resumo dos Resultados Reais Verificados

| Verificação | Comando / Origem | Resultado Real |
|---|---|---|
| **Migração SQL Aditiva (Neon Dev)** | `scripts/migrations/2026-11-28-benavera-one-core.sql` via `run_sql_transaction` em `br-calm-field-axkbqy3k` | **PASSOU** — 21 tabelas criadas (`72 → 93 tabelas`); 5 módulos registrados em `platform_modules` com `default_available = false`. |
| **Integridade do Banco de Produção** | `SELECT COUNT(*) FROM information_schema.tables` em `br-young-hall-ax6i9b83` | **INTOCADO** — exatamente `72` tabelas mantidas sem alteração. |
| **TypeScript Estrito** | `npx tsc --noEmit` | **PASSOU (exit code 0)** — 0 erros de tipo. |
| **Suíte de Regressão + Segurança + Motores** | `npm test` (`node --import tsx --test tests/*.test.ts`) | **PASSOU — 60/60 testes, 13 suítes, 0 falhas, 0 pulados (3.204 ms)**. |
| **Build de Produção Next.js 16** | `npm run build` | **PASSOU (exit code 0)** — todas as novas rotas `/api/core/*`, `/api/painel/*`, `/api/admin/clinicas/[id]/quotas` e `/painel/*` compiladas. |
| **Auditoria Zero Alteração Pública** | `git status --short \| Select-String 'src/app/page\.tsx\|src/app/\(public\)\|src/content/\|robots\.ts\|sitemap\.ts'` | **PASSOU — 0 arquivos tocados na index ou páginas públicas.** |

---

## 2. Cobertura dos 60 Testes Executados

### Regressão do Sistema Existente (43 testes preservados — 100% verdes)
- `tests/acquisition.test.ts` (7 testes)
- `tests/article-discovery.test.ts` (5 testes)
- `tests/clinic-credentials.test.ts` (1 teste)
- `tests/email-system.test.ts` (3 testes)
- `tests/konsiga-partner.test.ts` (13 testes)
- `tests/mercadopago-billing.test.ts` (7 testes)
- `tests/onboarding-pf-pj.test.ts` (4 testes)
- `tests/seller-links.test.ts` (3 testes)

### Novas Suítes Benavera One (17 testes — 100% verdes)
- `tests/benavera-core-security.test.ts` (7 testes):
  - Bloqueio cross-tenant entre clínicas distintas;
  - Precedência ABAC `DENY` sobre `ALLOW`;
  - Separação LGPD de dados `CLINICAL` e `FINANCIAL` + redação de campos;
  - Validação estrita de UUID (anti-500 / anti-injeção);
  - Bloqueio de 12 vetores SSRF (`127.0.0.1`, `localhost`, `169.254.169.254`, `10.x`, `172.16.x`, `192.168.x`, `[::1]`, `metadata.google.internal`, `.local`, `file://`, `javascript:`, credenciais na URL);
  - Validação de IPs mapeados IPv6 (`::ffff:127.0.0.1`);
  - Controle de quotas com alerta em 80% e corte automático (`hardStop`) acima de 100%.
- `tests/benavera-flow-engine.test.ts` (3 testes):
  - Compilador Linguagem Natural → Grafo visual do cenário clínico (48h → mensagem → condição financeira → financiamento / 5 dias → tarefa recepção) com execução nos caminhos TRUE e FALSE;
  - Proteção anti-loop infinito (`maxSteps`);
  - Bloqueio de aprovação humana (`WAITING_APPROVAL`), bloqueio SSRF na validação de nó HTTP e interpolação segura de templates.
- `tests/benavera-search-seo.test.ts` (3 testes):
  - Parser de `robots.txt` (`Disallow` + `Sitemap`);
  - Detecção real de falhas críticas SEO (sem HTTPS, sem title, sem H1, sem description, sem canonical, imagens sem ALT, TTFB lento, thin content) com evidências e correções;
  - Pontuação 100/100 em página tecnicamente otimizada com JSON-LD.
- `tests/benavera-studio-data.test.ts` (4 testes):
  - Normalização de slugs e validação dinâmica de campos (`text`, `currency`, `select`, `email`, obrigatoriedade);
  - Lead Scoring explicável e nível de confiança (`LOW`/`MEDIUM`/`HIGH`) do Benavera Sales Intelligence;
  - Governança de autonomia IA níveis 0–4, teto administrativo, Kill Switch e exigência de aprovação humana em operações sensíveis (`credit_decision`);
  - Detecção e bloqueio de tentativas de prompt injection e exfiltração cross-tenant.

---

## 3. Testes Pendentes para Próximas Fases (Documentados em `KNOWN_LIMITATIONS.md`)
- Testes de carga distribuída (k6/Artillery) em staging.
- Testes E2E de browser sobre fluxos autenticados após rollout da migração em ambiente preview/staging dedicado.
