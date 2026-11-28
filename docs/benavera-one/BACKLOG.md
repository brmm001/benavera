# BACKLOG.md — Backlog Priorizado Benavera One

**Última atualização:** 2026-11-28

## Prioridade P0 (Pronto para Aprovação / Próximo Ciclo Imediato)
1. **Aprovação Administrativa & Rollout Controlado:** aplicar `scripts/migrations/2026-11-28-benavera-one-core.sql` em Neon `production` e fazer merge da `feat/benavera-one` para `master`.
2. **MFA (TOTP) + Gestão de Sessões/Dispositivos:** ativar tabela `user_sessions` existente com revogação remota de sessões e autenticação multifator obrigatória para `BENAVERA_ADMIN` e opcional para clínicas.
3. **Rate Limiting Distribuído:** migrar `src/lib/rateLimit.ts` de `Map` em memória para tabela/UPSERT em Postgres (ou Redis gerenciado quando aprovado).
4. **Hardening de Rotas Legadas:** encerrar ou redirecionar `/portal/*` e `/api/p/[token]` (que apontam para schema antigo) após confirmar zero tráfego ativo.

## Prioridade P1 (Expansão Funcional sem Nova Infra Paga)
5. **Benavera Sales v2:** múltiplos pipelines configuráveis por clínica, campos customizados na UI do CRM, vínculo direto de 1 clique `Deal → Solicitação de Financiamento`, previsão de receita mensal e relatórios de motivos de perda.
6. **Benavera Studio v2:** Page Builder (layouts por abas/colunas), Report Builder com filtros dinâmicos e exportação CSV/JSON, Permission Builder conectado a `core_abac_policies`.
7. **Benavera Flow v2:** cron/schedule worker via Vercel Cron (`/api/cron/flows`) para processar `core_events` pendentes e esperas agendadas (`WAIT`), além de subfluxos e rollback visual de versões em `flow_versions`.
8. **Benavera Sites v1 (Etapa 9):** construtor visual de landing pages para clínicas por unidade (em subdomínio/rota dedicada da clínica sem alterar a index pública da Benavera), integrado à auditoria do Benavera Search.
9. **Benavera Finance v2 (Etapa 13):** contas a pagar, contas a receber, fluxo de caixa previsto x realizado e DRE gerencial da clínica integrados aos repasses de financiamento.

## Prioridade P2 (Requer Credenciais Oficiais ou Aprovação de Infra Paga)
10. **Benavera Search v2 (Workers Dedicados):** crawler distribuído multi-worker, renderização JS (Playwright), ingestão incremental de Common Crawl, grafo global de backlinks e histórico de alterações de concorrentes (**Benavera Radar**).
11. **Integrações Oficiais de Marketing e Atendimento:** Google Search Console, Google Business Profile, Google Ads, Meta Ads e WhatsApp Business API oficial.
12. **Benavera Data Warehouse & RAG Vetorial:** habilitar extensão `pgvector` no Neon (ou ClickHouse/OpenSearch em alta escala) para memória empresarial vetorial, análise de coortes avançada e process mining.
13. **SSO Empresarial (SAML 2.0 / OIDC)** e **Sandbox dedicada** por clínica (via Neon branching automatizado).
