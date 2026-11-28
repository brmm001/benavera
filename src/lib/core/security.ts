// src/lib/core/security.ts
// Fundação de Segurança Benavera Core:
// - Isolamento multi-tenant
// - Validação estrita de UUID
// - Motor ABAC + RBAC + separação de dados clínicos / comerciais / financeiros (LGPD)
// - Proteção anti-SSRF para crawler (Benavera Search) e nós HTTP (Benavera Flow)

import { lookup } from 'dns/promises';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export type DataClassification = 'COMMERCIAL' | 'CLINICAL' | 'FINANCIAL' | 'OPERATIONAL';

export interface AbacPolicy {
  clinicId?: string | null;
  role: string;
  resource: string;
  action: string;
  fieldScope?: string;
  effect: 'ALLOW' | 'DENY';
  conditions?: Record<string, unknown>;
}

export interface AccessContext {
  actorRole: string;
  actorClinicId: string | null;
  targetClinicId: string | null;
  resource: string;
  action: 'read' | 'create' | 'update' | 'delete' | 'export' | 'execute';
  fieldScope?: string;
  dataClassification?: DataClassification;
}

export interface AccessDecision {
  allowed: boolean;
  reason: string;
}

const SENSITIVE_CLINICAL_ROLES = new Set(['CLINIC_ADMIN', 'BENAVERA_COMPLIANCE']);
const SENSITIVE_FINANCIAL_ROLES = new Set([
  'CLINIC_ADMIN',
  'CLINIC_FINANCIAL',
  'BENAVERA_ADMIN',
  'BENAVERA_FINANCEIRO',
  'BENAVERA_ANALYST',
]);

/**
 * Avalia isolamento multi-tenant + classificação LGPD + regras ABAC explícitas.
 * Princípios:
 * 1. Isolamento multi-tenant jamais pode ser violado por um usuário de clínica.
 * 2. Regras explícitas DENY sempre têm precedência sobre ALLOW.
 * 3. Dados CLINICAL e FINANCIAL possuem restrições por finalidade e papel.
 */
export function evaluateAccessPolicy(
  ctx: AccessContext,
  policies: AbacPolicy[] = []
): AccessDecision {
  const isStaff = ctx.actorRole.startsWith('BENAVERA_');

  // 1. Isolamento estrito multi-tenant
  if (!isStaff) {
    if (!ctx.actorClinicId || !ctx.targetClinicId || ctx.actorClinicId !== ctx.targetClinicId) {
      return {
        allowed: false,
        reason: 'Violação de isolamento multi-tenant bloqueada.',
      };
    }
  }

  // 2. Separação de dados clínicos sensíveis (LGPD Art. 11)
  // Mesmo o admin da plataforma não tem acesso irrestrito a dados clínicos sem permissão de compliance.
  if (ctx.dataClassification === 'CLINICAL' && !SENSITIVE_CLINICAL_ROLES.has(ctx.actorRole)) {
    return {
      allowed: false,
      reason: 'Acesso a dados clínicos sensíveis restrito por finalidade (LGPD).',
    };
  }

  // 3. Separação de dados financeiros
  if (ctx.dataClassification === 'FINANCIAL' && !SENSITIVE_FINANCIAL_ROLES.has(ctx.actorRole)) {
    return {
      allowed: false,
      reason: 'Acesso a dados financeiros restrito ao perfil financeiro ou administrador.',
    };
  }

  // 4. Políticas ABAC específicas (DENY vence ALLOW)
  const matching = policies.filter((p) => {
    const clinicMatch = !p.clinicId || p.clinicId === ctx.targetClinicId;
    const roleMatch = p.role === '*' || p.role === ctx.actorRole;
    const resMatch = p.resource === '*' || p.resource === ctx.resource;
    const actMatch = p.action === '*' || p.action === ctx.action;
    const fieldMatch = !p.fieldScope || p.fieldScope === '*' || p.fieldScope === ctx.fieldScope;
    return clinicMatch && roleMatch && resMatch && actMatch && fieldMatch;
  });

  if (matching.some((p) => p.effect === 'DENY')) {
    return {
      allowed: false,
      reason: 'Operação negada explicitamente por política ABAC.',
    };
  }

  if (matching.some((p) => p.effect === 'ALLOW')) {
    return { allowed: true, reason: 'Permitido por política ABAC.' };
  }

  // Default seguro para administradores e papéis operacionais já validados pelo módulo
  if (ctx.actorRole === 'CLINIC_ADMIN' || ctx.actorRole === 'BENAVERA_ADMIN') {
    return { allowed: true, reason: 'Permitido por perfil administrador dentro do escopo autorizado.' };
  }

  if (ctx.action === 'delete' || ctx.action === 'export') {
    return {
      allowed: false,
      reason: 'Exclusão ou exportação em massa exige perfil administrador ou política ABAC explícita.',
    };
  }

  return { allowed: true, reason: 'Permitido dentro do escopo do tenant.' };
}

/**
 * Mascara ou remove campos sensíveis de acordo com a classificação e papel do usuário.
 */
export function redactSensitiveFields<T extends Record<string, unknown>>(
  record: T,
  actorRole: string,
  fieldClassification: Record<string, DataClassification>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(record)) {
    const cls = fieldClassification[key];
    if (cls === 'CLINICAL' && !SENSITIVE_CLINICAL_ROLES.has(actorRole)) {
      out[key] = '[RESTRITO_CLINICO]';
    } else if (cls === 'FINANCIAL' && !SENSITIVE_FINANCIAL_ROLES.has(actorRole)) {
      out[key] = '[RESTRITO_FINANCEIRO]';
    } else {
      out[key] = val;
    }
  }
  return out;
}

// ── Proteção Anti-SSRF ────────────────────────────────────────────────────────

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
]);

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '');

  // IPv6 checks
  if (clean.includes(':')) {
    if (
      clean === '::' ||
      clean === '::1' ||
      clean.startsWith('fe80:') ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('::ffff:')
    ) {
      // Se for IPv4-mapped IPv6 (::ffff:127.0.0.1), validar a parte IPv4 também
      if (clean.startsWith('::ffff:')) {
        const mapped = clean.slice(7);
        if (/^\d+\.\d+\.\d+\.\d+$/.test(mapped)) {
          return isPrivateOrReservedIp(mapped);
        }
      }
      return true;
    }
    return false;
  }

  // IPv4 checks
  const parts = clean.split('.');
  if (parts.length !== 4) return true;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;

  const [a, b] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / Cloud Metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 192 && b === 0) return true; // IETF / TEST-NET
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
  if (a >= 224) return true; // Multicast & Reserved

  return false;
}

export interface SafeUrlResult {
  safe: boolean;
  normalizedUrl?: string;
  hostname?: string;
  error?: string;
}

/**
 * Validação síncrona de URL externa (scheme, credenciais, hostnames privados e IPs reservados).
 */
export function validateExternalUrlSyntax(rawUrl: string): SafeUrlResult {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed || trimmed.length > 2048) {
    return { safe: false, error: 'URL vazia ou excede limite de tamanho.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { safe: false, error: 'URL inválida.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { safe: false, error: 'Apenas protocolos HTTP e HTTPS são permitidos.' };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, error: 'URLs com credenciais embutidas não são permitidas.' };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname || BLOCKED_HOSTNAMES.has(hostname)) {
    return { safe: false, error: 'Destino interno ou reservado bloqueado (SSRF).' };
  }

  if (
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.lan')
  ) {
    return { safe: false, error: 'Domínios internos não são permitidos (SSRF).' };
  }

  // IP literal (IPv4, IPv6 ou inteiro decimal/hexadecimal)
  if (
    /^\d+$/.test(hostname) ||
    /^0x[0-9a-f]+$/i.test(hostname) ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname) ||
    hostname.includes(':')
  ) {
    if (isPrivateOrReservedIp(hostname)) {
      return { safe: false, error: 'Endereço IP privado ou reservado bloqueado (SSRF).' };
    }
  }

  if (!hostname.includes('.')) {
    return { safe: false, error: 'Informe um domínio público completo (ex.: https://suaclinica.com.br).' };
  }

  return { safe: true, normalizedUrl: parsed.toString(), hostname };
}

/**
 * Validação completa (sintaxe + resolução DNS para mitigar DNS rebinding).
 */
export async function assertSafeExternalUrl(rawUrl: string): Promise<SafeUrlResult> {
  const syntax = validateExternalUrlSyntax(rawUrl);
  if (!syntax.safe || !syntax.hostname) return syntax;

  try {
    const records = await lookup(syntax.hostname, { all: true });
    if (!records || records.length === 0) {
      return { safe: false, error: 'Não foi possível resolver o domínio informado.' };
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address)) {
        return { safe: false, error: 'Domínio resolve para endereço IP interno/reservado (SSRF).' };
      }
    }
  } catch {
    return { safe: false, error: 'Falha na resolução DNS do domínio informado.' };
  }

  return syntax;
}
