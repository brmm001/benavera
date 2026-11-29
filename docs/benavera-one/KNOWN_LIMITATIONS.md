# KNOWN_LIMITATIONS.md — Limitações Conhecidas e Impedimentos Documentados

**Última atualização:** 2026-11-28  
Conforme a Seção 3 e a Seção 28, todas as limitações técnicas e dependências de infraestrutura/credenciais estão registradas com total transparência:

1. **Status da Migração Fase 1:**
   - Todos os 6 lotes incrementais (`step1-core` a `step6-autopilot`) foram aplicados de forma 100% aditiva em Neon `production` (`72 → 93 tabelas`) e publicados em `master`, preservando integralmente index, páginas públicas e operações financeiras.
   - Os próximos itens (P0/P1/P2 em `BACKLOG.md`) seguem na fila incremental.
2. **Escala do Crawler Benavera Search (v1):**
   - Executa em runtime serverless (Next.js/Vercel) com limite seguro de até 25 páginas por execução síncrona e timeout controlado por página (8s), sem renderização headless de JavaScript (Playwright) nem índice distribuído de bilhões de URLs/backlinks.
   - Expansão para crawl em massa + Common Crawl + grafo global de backlinks depende de aprovação de workers dedicados e storage externo (ver `COST_CONTROL.md`).
3. **Provedores de LLM Comerciais / Chaves Externas:**
   - O roteador `src/lib/ai/governance.ts` suporta provedores externos configuráveis via variáveis de ambiente (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `OLLAMA_BASE_URL`), mas quando nenhuma chave está configurada ele opera exclusivamente com o motor analítico determinístico sobre os dados reais da clínica — nunca inventa métricas.
4. **Integrações Oficiais de Terceiros Pendentes de Credenciais:**
   - Google Search Console, Google Business Profile, Google Ads, Meta Ads, WhatsApp Business API oficial e provedores de telefonia/assinatura ICP dependem de credenciais OAuth/API oficiais autorizadas pelo administrador.
5. **Rate Limiting e MFA:**
   - `src/lib/rateLimit.ts` usa memória local do processo serverless.
   - MFA (TOTP), gestão de dispositivos em `user_sessions` e SSO SAML/OIDC estão no backlog P0/P2.
6. **Comitê de Aprovadores (Seção 22):**
   - A revisão da Rodada 1 foi conduzida em avaliações separadas pelo agente de desenvolvimento com base em evidências verificáveis (sem 10 agentes independentes externos).
7. **Testes E2E com Browser Real / Carga Distribuída:**
   - Esta entrega valida integralmente `tsc --noEmit`, suite de testes unitários/regressão/segurança/adversariais (`node --import tsx --test`), `npm run build` e execução SQL real no Neon `dev-benavera-one`. Testes de carga distribuída (k6/Artillery) devem rodar em ambiente staging dedicado.
