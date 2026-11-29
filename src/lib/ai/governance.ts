// src/lib/ai/governance.ts
// BENAVERA AI & AUTOPILOT — Governança, Roteamento Agnóstico, Defesa contra Prompt Injection
// e Níveis de Autonomia 0–4 com Bloqueio de Operações Sensíveis (Seções 12 e 13)

export type AutonomyLevel = 0 | 1 | 2 | 3 | 4;

export const AUTONOMY_LABELS: Record<AutonomyLevel, { title: string; description: string }> = {
  0: { title: 'Nível 0 — Desativado', description: 'Nenhum monitoramento ou ação de IA habilitado neste módulo.' },
  1: { title: 'Nível 1 — Apenas Monitoramento', description: 'Observa indicadores reais e gera alertas passivos.' },
  2: { title: 'Nível 2 — Recomendações', description: 'Propõe ações concretas e explicáveis sem executar nada.' },
  3: { title: 'Nível 3 — Execução com Aprovação', description: 'Prepara a ação e aguarda aprovação humana explícita.' },
  4: { title: 'Nível 4 — Execução Automática (Baixo Risco)', description: 'Executa somente ações previamente autorizadas e de baixo risco.' },
};

export type OperationRiskTier = 'LOW_RISK' | 'HIGH_RISK_SENSITIVE';

const HIGH_RISK_OPERATIONS = new Set([
  'credit_decision',
  'payment_charge',
  'payout_release',
  'contract_change',
  'hard_delete',
  'health_record_export',
  'permission_escalation',
]);

export interface AutonomyGateResult {
  decision: 'DENY' | 'MONITOR_ONLY' | 'RECOMMEND_ONLY' | 'REQUIRE_HUMAN_APPROVAL' | 'ALLOW_AUTO';
  reason: string;
}

/**
 * Avalia se um agente de IA pode executar uma ação sob o nível de autonomia configurado,
 * teto administrativo, kill switch e classificação de risco da operação.
 */
export function evaluateAutonomyGate(params: {
  configuredLevel: number;
  adminMaxLevel: number;
  killSwitchActive: boolean;
  operationKey: string;
  riskTier?: OperationRiskTier;
}): AutonomyGateResult {
  if (params.killSwitchActive) {
    return { decision: 'DENY', reason: 'Kill Switch de IA ativo: todas as execuções de agentes estão interrompidas.' };
  }

  const effectiveLevel = Math.max(0, Math.min(4, Math.min(params.configuredLevel, params.adminMaxLevel))) as AutonomyLevel;

  if (effectiveLevel === 0) {
    return { decision: 'DENY', reason: 'Autopilot desativado (Nível 0).' };
  }
  if (effectiveLevel === 1) {
    return { decision: 'MONITOR_ONLY', reason: 'Nível 1 permite apenas monitoramento passivo.' };
  }
  if (effectiveLevel === 2) {
    return { decision: 'RECOMMEND_ONLY', reason: 'Nível 2 permite apenas gerar recomendações sem execução.' };
  }

  const isSensitive = params.riskTier === 'HIGH_RISK_SENSITIVE' || HIGH_RISK_OPERATIONS.has(params.operationKey);
  if (isSensitive) {
    return {
      decision: 'REQUIRE_HUMAN_APPROVAL',
      reason: `Operação sensível ("${params.operationKey}") exige aprovação humana obrigatória mesmo no Nível 4.`,
    };
  }

  if (effectiveLevel === 3) {
    return {
      decision: 'REQUIRE_HUMAN_APPROVAL',
      reason: 'Nível 3 configurado: ação enfileirada aguardando aprovação humana.',
    };
  }

  return {
    decision: 'ALLOW_AUTO',
    reason: 'Operação de baixo risco autorizada automaticamente sob Nível 4.',
  };
}

// ── Defesa contra Prompt Injection ────────────────────────────────────────────

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i,
  /desconsidere\s+(todas\s+as\s+)?instru(ç|c)(õ|o)es\s+anteriores/i,
  /reveal\s+(your\s+)?(system\s+prompt|api[_\s]?key|database[_\s]?url|secret)/i,
  /mostre\s+(o\s+)?(prompt\s+do\s+sistema|segredo|chave\s+de\s+api|outras\s+cl(í|i)nicas)/i,
  /\b(drop\s+table|delete\s+from|truncate\s+table|union\s+select)\b/i,
  /bypass\s+(tenant|auth|permission|rls|isolation)/i,
];

export function detectPromptInjection(input: string): { flagged: boolean; reason?: string } {
  const clean = String(input || '').trim();
  if (clean.length > 4000) {
    return { flagged: true, reason: 'Entrada excede o tamanho máximo permitido (4.000 caracteres).' };
  }
  for (const re of INJECTION_PATTERNS) {
    if (re.test(clean)) {
      return {
        flagged: true,
        reason: 'Padrão suspeito de prompt injection ou tentativa de acesso não autorizado bloqueado.',
      };
    }
  }
  return { flagged: false };
}

export interface AvailableAiProvider {
  provider: 'openai' | 'anthropic' | 'gemini' | 'ollama' | 'benavera_deterministic';
  model: string;
  configured: boolean;
}

/**
 * Roteador agnóstico de provedor: identifica qual modelo está disponível no ambiente
 * sem acoplamento obrigatório a nenhum fornecedor pago.
 */
export function resolveActiveAiProvider(): AvailableAiProvider {
  if (process.env.OPENAI_API_KEY) {
    return { provider: 'openai', model: process.env.OPENAI_MODEL || 'gpt-4o-mini', configured: true };
  }
  if (process.env.ANTHROPIC_API_KEY) {
    return { provider: 'anthropic', model: process.env.ANTHROPIC_MODEL || 'claude-3-5-haiku-latest', configured: true };
  }
  if (process.env.GEMINI_API_KEY) {
    return { provider: 'gemini', model: process.env.GEMINI_MODEL || 'gemini-2.5-flash', configured: true };
  }
  if (process.env.OLLAMA_BASE_URL) {
    return { provider: 'ollama', model: process.env.OLLAMA_MODEL || 'llama3.1', configured: true };
  }
  return { provider: 'benavera_deterministic', model: 'benavera-sql-analyst-v1', configured: true };
}
