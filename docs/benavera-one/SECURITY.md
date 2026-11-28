# SECURITY.md — Segurança, Isolamento Multi-Tenant e Privacidade (LGPD)

**Última atualização:** 2026-11-28

---

## 1. Controles Estruturais Obrigatórios

1. **Isolamento Multi-Tenant Rigoroso:**
   - Toda tabela de negócio possui `clinic_id UUID NOT NULL` com índice composto e filtro explícito `WHERE clinic_id = ${ctx.clinicId}::uuid`.
   - `session.clinicId` é sempre derivado do JWT validado e **revalidado no banco** (`src/lib/auth.ts`), nunca aceito do corpo da requisição em rotas de clínica.
   - `src/middleware.ts` remove `x-user-id`, `x-user-role`, `x-clinic-id` e `x-user-name` de toda requisição recebida (proteção anti-spoofing).
2. **RBAC + ABAC + Segregação de Dados Sensíveis (Saúde/Financeiro):**
   - `src/lib/core/security.ts` implementa `evaluateAccessPolicy()` (regras explícitas `DENY` sempre vencem `ALLOW`), classificação `COMMERCIAL | CLINICAL | FINANCIAL | OPERATIONAL` e redação de campos sensíveis conforme papel e finalidade (LGPD Art. 11).
3. **Proteção Anti-SSRF (Benavera Search & Benavera Flow):**
   - `assertSafeExternalUrl()` em `src/lib/core/security.ts` permite exclusivamente `http:` / `https:` e bloqueia explicitamente `localhost`, `.local`, `.internal`, `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16` (AWS/GCP/Vercel metadata), `0.0.0.0`, `::1`, `fc00::/7`, `fe80::/10` e credenciais embutidas na URL.
   - Em runtime Node.js, resolução DNS também valida o IP resolvido antes de efetuar a conexão HTTP (mitigação contra DNS rebinding).
4. **Defesa contra Prompt Injection e Governança de IA:**
   - `src/lib/ai/governance.ts` sanitiza entradas de usuário, bloqueia padrões conhecidos de override de instruções/exfiltração de segredos, impõe **Níveis de Autonomia 0–4**, bloqueia operações sensíveis (crédito, pagamento, contrato, exclusão irreversível, acesso a dados de saúde) exigindo aprovação humana explícita, e implementa **Kill Switch** imediato por clínica/módulo.
5. **Proteção contra SQL Injection, XSS e Exclusão Acidental:**
   - 100% das queries usam tagged templates parametrizados (`@neondatabase/serverless`).
   - Exclusões de CRM e registros migradas para soft-delete via `core_trash` (retenção 90 dias com restauração auditada).
   - Headers de segurança globais (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` em APIs privadas).
6. **Integridade de Webhooks:**
   - Mercado Pago: HMAC-SHA256 com comparação timing-safe (`verifyMercadoPagoSignature`).
   - Resend: verificação Svix (`verifyResendSvixSignature`).
   - Konsiga: Basic Auth timing-safe (`isValidKonsigaBasicAuth`).

---

## 2. Testes de Segurança e Isolamento Executados

- `tests/benavera-core-security.test.ts` testa explicitamente:
  - Bloqueio cross-tenant (Tenant A tentando ler/alterar recurso de Tenant B);
  - Prioridade `DENY` sobre `ALLOW` no motor ABAC;
  - Separação de campos clínicos/financeiros por role;
  - Bloqueio de 12+ vetores SSRF (IPv4 privado, IPv6 loopback, AWS metadata `169.254.169.254`, `file://`, `javascript:`, credenciais na URL);
  - Bloqueio de prompt injection e tentativas de elevar autonomia acima do teto administrativo;
  - Validação estrita de UUID (prevenção de erro 500 por cast inválido).

---

## 3. Riscos Remanescentes Documentados (Honestidade Técnica)

1. Rate limiting em `src/lib/rateLimit.ts` ainda reside em memória local de processo (sem estado distribuído entre lambdas).
2. MFA (TOTP), revogação individual por dispositivo em `user_sessions` e SSO SAML/OIDC ainda estão planejados.
3. Cookie legado `bv_admin` (senha única estática) permanece ativo para compatibilidade operacional atual — recomenda-se migração gradual para usuários nominativos com JWT + MFA.
