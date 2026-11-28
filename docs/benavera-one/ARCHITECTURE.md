# ARCHITECTURE.md — Arquitetura Benavera & Benavera One

**Última atualização:** 2026-11-28

---

## 1. Arquitetura Atual (Preservada)

- **Framework Web / API:** Next.js `16.3.3` (App Router), React `19.2.8`, TypeScript `5.9.3`, Tailwind CSS v4.
- **Hospedagem & Cron:** Vercel (`vercel.json` com `/api/cron/subscriptions` e `/api/cron/emails`).
- **Banco de Dados Principal:** Neon PostgreSQL 18 (`damp-bonus-36259838`, 72 tabelas existentes em produção).
- **Acesso a Dados:** `@neondatabase/serverless` via `src/lib/benavera-db.ts` (queries parametrizadas tagged templates, proteção nativa contra SQL Injection).
- **Autenticação & Autorização:**
  - JWT HS256 (`jose`) no cookie `HttpOnly` `benavera_session` com **revalidação obrigatória no PostgreSQL** a cada request (`src/lib/auth.ts`), invalidando imediatamente usuários/clínicas desativados ou com alteração de role.
  - Middleware de borda (`src/middleware.ts`) removendo headers spoofáveis (`x-user-id`, `x-user-role`, `x-clinic-id`, `x-user-name`) e aplicando roteamento por contexto (`/admin`, `/painel`, `/atendente`, `/representante`).
- **Motor Modular & Assinaturas:** `src/lib/clinic-modules.ts` + `src/lib/billing-service.ts` + `src/lib/mercadopago.ts` (hierarquia de 7 níveis: Global > BLOCKED > REQUIRED > EXCEPTION_FREE > Plano > Preferência da Clínica > Role).
- **Integrações Externas Oficiais:** Parcelex, Konsiga v1.4, Mercado Pago, Resend (webhooks Svix).

### Débitos Técnicos Identificados na Auditoria (Etapa 1)
1. **Artefatos legados não utilizados:** `@libsql/client`, `src/lib/turso.ts`, `src/app/portal/*` e `src/app/api/p/[token]` referenciam schema antigo (`proposals.token`, `clinics.nome`). Mantidos intocados por segurança até janela formal de desativação.
2. **Rate limiting em memória:** `src/lib/rateLimit.ts` usa `Map` por instância serverless (reseta em cold start). Recomendada evolução para Postgres/Redis em escala.
3. **Sessões/MFA:** Tabela `user_sessions` existe no Neon (0 linhas), ainda sem gestão de dispositivos ou TOTP.
4. **Processamento assíncrono pesado:** Crawling em escala de milhões de páginas e execução de agentes contínuos não devem rodar dentro de funções serverless de curta duração na Vercel — requerem workers dedicados quando aprovados.

---

## 2. Arquitetura Benavera One (Camada Modular sobre o Núcleo Existente)

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    CAMADA DE APRESENTAÇÃO (Next.js)                     │
│  [Páginas Públicas - INTOCADAS]  │  [Painel Pago /painel/*]  │ [/admin] │
└──────────────────────────────────┴─────────────┬─────────────┴────┬─────┘
                                                 │                  │
┌────────────────────────────────────────────────▼──────────────────▼─────┐
│                     BENAVERA CORE (src/lib/core/*)                      │
│ • Multi-Tenant + Unidades (core_units)                                  │
│ • RBAC + ABAC + Classificação de Dados (COMMERCIAL/CLINICAL/FINANCIAL)  │
│ • Feature Flags & Entitlements (clinic-modules.ts)                      │
│ • Controle de Consumo, Quotas & Custos (core_usage_quotas / ledger)     │
│ • Barramento Central de Eventos (core_events) + Auditoria Estruturada   │
│ • Lixeira & Recuperação Soft-Delete (core_trash) + Busca Global         │
│ • SSRF Guard + Validação Estrita de UUID & Input                        │
└──────┬──────────────┬──────────────┬──────────────┬───────────────┬─────┘
       │              │              │              │               │
┌──────▼──────┐┌──────▼──────┐┌──────▼──────┐┌──────▼──────┐┌───────▼─────┐
│Benavera Flow││Benav. Studio││Benav. Search││Benav.Service││Benavera AI &│
│Visual DAG   ││Object/Field ││SSRF-safe    ││Inbox, SLA,  ││Autopilot 0-4│
│Dry-Run + NL ││Form Builder ││SEO Auditor  ││Tickets & KB ││+ Sales Intel│
└─────────────┘└─────────────┘└─────────────┘└─────────────┘└─────────────┘
```

### Separação de Processamento Futuro (Escala Progressiva)
- **Fase Atual (Custo Zero Adicional):** Next.js App Router + Neon Postgres 18 (migrations aditivas), execuções síncronas/limitadas (ex.: crawls até 25 páginas por execução sob quota configurável, flows com limite de 50 passos por execução).
- **Fase Escala (Requer Aprovação de Infra Paga):** Workers dedicados (Docker / Node ou Python/Go) consumindo `core_events` e `search_crawl_runs`, Playwright para renderização JS em crawler, `pgvector` para busca semântica RAG e storage S3-compatível para snapshots de crawl.
