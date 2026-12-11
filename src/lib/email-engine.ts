// src/lib/email-engine.ts
// Motor centralizado de envio de e-mails via Resend com:
// - Auditoria completa na tabela `email_logs`
// - Deduplicação por `dedupe_key` (seguro contra reexecução de crons/webhooks)
// - Configurações dinâmicas em `email_settings`
// - Verificação criptográfica de webhooks do Resend (Svix HMAC-SHA256)
// - Suporte a `RESEND_API_BASE` para testes E2E isolados com servidor mock

import { createHmac, timingSafeEqual } from 'node:crypto';
import { Resend } from 'resend';
import { sql } from './benavera-db';

export type EmailRecipientType = 'CLINIC' | 'REPRESENTANTE' | 'ATENDENTE' | 'ADMIN' | 'PATIENT' | 'TEST';
export type EmailCategory =
  | 'REPORT'
  | 'BILLING'
  | 'PAYOUT'
  | 'COMMISSION'
  | 'FINANCING'
  | 'CREDENTIAL'
  | 'ALERT'
  | 'ONBOARDING'
  | 'TEST';

export interface EmailDispatchResult {
  sent: boolean;
  simulated: boolean;
  skipped?: boolean;
  skipReason?: string;
  id?: string;
  logId?: string;
  error?: string;
  provider?: 'resend' | 'resend_fallback' | 'brevo' | 'sendgrid' | 'simulated';
  attempts?: number;
  usedFallbackSender?: boolean;
  fromUsed?: string;
  warning?: string;
}

export interface EmailSettings {
  admin_alert_emails: string[];
  reply_to_email: string | null;
  enable_clinic_weekly_report: boolean;
  enable_clinic_monthly_report: boolean;
  enable_rep_weekly_report: boolean;
  enable_rep_monthly_report: boolean;
  enable_atendente_weekly_report: boolean;
  enable_atendente_monthly_report: boolean;
  enable_admin_daily_summary: boolean;
  enable_billing_reminders: boolean;
  enable_patient_emails: boolean;
  enable_financing_emails: boolean;
  enable_payout_emails: boolean;
  enable_commission_emails: boolean;
  updated_by: string | null;
  updated_at: string | null;
}

const DEFAULT_SETTINGS: EmailSettings = {
  admin_alert_emails: [],
  reply_to_email: null,
  enable_clinic_weekly_report: true,
  enable_clinic_monthly_report: true,
  enable_rep_weekly_report: true,
  enable_rep_monthly_report: true,
  enable_atendente_weekly_report: true,
  enable_atendente_monthly_report: true,
  enable_admin_daily_summary: true,
  enable_billing_reminders: true,
  enable_patient_emails: true,
  enable_financing_emails: true,
  enable_payout_emails: true,
  enable_commission_emails: true,
  updated_by: null,
  updated_at: null,
};

export const GUARANTEED_NEW_FINANCING_ALERT_EMAIL = 'rhuangumbi@gmail.com';

export function isResendConfigured(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim());
}

export const DEFAULT_FROM_EMAIL = 'Benavera <noreply@benavera.online>';

export function getFromEmail(): string {
  const configured = (process.env.EMAIL_FROM || process.env.RESEND_FROM_EMAIL || '').trim();
  if (!configured) return DEFAULT_FROM_EMAIL;
  if (/@benavera\.com\.br\b/i.test(configured)) {
    return configured.replace(/@benavera\.com\.br\b/gi, '@benavera.online');
  }
  return configured;
}

export function getFallbackFromEmail(): string {
  const configured = (process.env.EMAIL_FALLBACK_FROM || '').trim();
  return configured || 'Benavera Alertas <onboarding@resend.dev>';
}

export function isDomainNotVerifiedError(errorMessage?: string | null): boolean {
  if (!errorMessage) return false;
  return /domain[\s\S]*not\s+verified|verify\s+your\s+domain|domain\s+is\s+not\s+verified|unverified\s+domain/i.test(errorMessage);
}

const RETRYABLE_HTTP_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);
const RETRYABLE_RESEND_ERROR_NAMES = new Set([
  'rate_limit_exceeded',
  'application_error',
  'internal_server_error',
  'concurrent_idempotent_requests',
]);

export function isRetryableEmailError(info: {
  statusCode?: number | null;
  errorName?: string | null;
  errorMessage?: string | null;
}): boolean {
  if (typeof info.statusCode === 'number' && RETRYABLE_HTTP_STATUSES.has(info.statusCode)) {
    return true;
  }
  const name = (info.errorName || '').trim().toLowerCase();
  if (name && RETRYABLE_RESEND_ERROR_NAMES.has(name)) {
    return true;
  }
  const msg = (info.errorMessage || '').trim().toLowerCase();
  if (!msg) return false;
  return (
    msg.includes('rate limit') ||
    msg.includes('too many requests') ||
    msg.includes('429') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('eai_again') ||
    msg.includes('enotfound') ||
    msg.includes('socket') ||
    msg.includes('temporarily unavailable') ||
    msg.includes('internal server error') ||
    msg.includes('bad gateway') ||
    msg.includes('service unavailable') ||
    msg.includes('gateway timeout')
  );
}

export function getBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_BASE_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://www.benavera.com.br')
    .trim()
    .replace(/\/$/, '');
}

export function isValidEmailAddress(email: unknown): email is string {
  if (typeof email !== 'string') return false;
  const s = email.trim().toLowerCase();
  return s.length >= 5 && s.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);
}

// ── Configurações globais de e-mail (tabela `email_settings`) ────────────────

export async function getEmailSettings(): Promise<EmailSettings> {
  try {
    const rows = await sql`SELECT * FROM email_settings WHERE id = 'default' LIMIT 1`;
    const r = rows[0];
    if (!r) return { ...DEFAULT_SETTINGS };
    return {
      admin_alert_emails: Array.isArray(r.admin_alert_emails) ? (r.admin_alert_emails as string[]).filter(isValidEmailAddress) : [],
      reply_to_email: r.reply_to_email ? String(r.reply_to_email) : null,
      enable_clinic_weekly_report: r.enable_clinic_weekly_report !== false,
      enable_clinic_monthly_report: r.enable_clinic_monthly_report !== false,
      enable_rep_weekly_report: r.enable_rep_weekly_report !== false,
      enable_rep_monthly_report: r.enable_rep_monthly_report !== false,
      enable_atendente_weekly_report: r.enable_atendente_weekly_report !== false,
      enable_atendente_monthly_report: r.enable_atendente_monthly_report !== false,
      enable_admin_daily_summary: r.enable_admin_daily_summary !== false,
      enable_billing_reminders: r.enable_billing_reminders !== false,
      enable_patient_emails: r.enable_patient_emails !== false,
      enable_financing_emails: r.enable_financing_emails !== false,
      enable_payout_emails: r.enable_payout_emails !== false,
      enable_commission_emails: r.enable_commission_emails !== false,
      updated_by: r.updated_by ? String(r.updated_by) : null,
      updated_at: r.updated_at ? String(r.updated_at) : null,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function updateEmailSettings(
  patch: Partial<Omit<EmailSettings, 'updated_at' | 'updated_by'>>,
  actorName: string
): Promise<EmailSettings> {
  const cur = await getEmailSettings();
  const next: EmailSettings = {
    ...cur,
    ...patch,
    admin_alert_emails: patch.admin_alert_emails !== undefined
      ? Array.from(new Set(patch.admin_alert_emails.map(e => e.trim().toLowerCase()).filter(isValidEmailAddress)))
      : cur.admin_alert_emails,
    reply_to_email: patch.reply_to_email !== undefined
      ? (patch.reply_to_email && isValidEmailAddress(patch.reply_to_email) ? patch.reply_to_email.trim().toLowerCase() : null)
      : cur.reply_to_email,
    updated_by: actorName,
    updated_at: new Date().toISOString(),
  };

  await sql`
    INSERT INTO email_settings (
      id, admin_alert_emails, reply_to_email,
      enable_clinic_weekly_report, enable_clinic_monthly_report,
      enable_rep_weekly_report, enable_rep_monthly_report,
      enable_atendente_weekly_report, enable_atendente_monthly_report,
      enable_admin_daily_summary, enable_billing_reminders,
      enable_patient_emails, enable_financing_emails,
      enable_payout_emails, enable_commission_emails,
      updated_by, updated_at
    ) VALUES (
      'default', ${next.admin_alert_emails}, ${next.reply_to_email},
      ${next.enable_clinic_weekly_report}, ${next.enable_clinic_monthly_report},
      ${next.enable_rep_weekly_report}, ${next.enable_rep_monthly_report},
      ${next.enable_atendente_weekly_report}, ${next.enable_atendente_monthly_report},
      ${next.enable_admin_daily_summary}, ${next.enable_billing_reminders},
      ${next.enable_patient_emails}, ${next.enable_financing_emails},
      ${next.enable_payout_emails}, ${next.enable_commission_emails},
      ${actorName}, NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      admin_alert_emails = EXCLUDED.admin_alert_emails,
      reply_to_email = EXCLUDED.reply_to_email,
      enable_clinic_weekly_report = EXCLUDED.enable_clinic_weekly_report,
      enable_clinic_monthly_report = EXCLUDED.enable_clinic_monthly_report,
      enable_rep_weekly_report = EXCLUDED.enable_rep_weekly_report,
      enable_rep_monthly_report = EXCLUDED.enable_rep_monthly_report,
      enable_atendente_weekly_report = EXCLUDED.enable_atendente_weekly_report,
      enable_atendente_monthly_report = EXCLUDED.enable_atendente_monthly_report,
      enable_admin_daily_summary = EXCLUDED.enable_admin_daily_summary,
      enable_billing_reminders = EXCLUDED.enable_billing_reminders,
      enable_patient_emails = EXCLUDED.enable_patient_emails,
      enable_financing_emails = EXCLUDED.enable_financing_emails,
      enable_payout_emails = EXCLUDED.enable_payout_emails,
      enable_commission_emails = EXCLUDED.enable_commission_emails,
      updated_by = EXCLUDED.updated_by,
      updated_at = NOW()
  `;

  return next;
}

export async function resolveAdminAlertEmails(): Promise<string[]> {
  const settings = await getEmailSettings();
  if (settings.admin_alert_emails.length > 0) {
    return settings.admin_alert_emails;
  }
  const envList = (process.env.ADMIN_ALERT_EMAILS || process.env.ADMIN_ALERT_EMAIL || '')
    .split(',')
    .map(s => s.trim().toLowerCase())
    .filter(isValidEmailAddress);
  if (envList.length > 0) return Array.from(new Set(envList));

  try {
    const admins = await sql`
      SELECT email FROM users
      WHERE role = 'BENAVERA_ADMIN' AND ativo = TRUE AND email IS NOT NULL
      ORDER BY created_at ASC
      LIMIT 5
    `;
    return Array.from(new Set(admins.map(a => String(a.email).trim().toLowerCase()).filter(isValidEmailAddress)));
  } catch {
    return [];
  }
}

/**
 * Resolve destinatários para alertas críticos de NOVO FINANCIAMENTO.
 * Garante sempre a inclusão do e-mail principal da diretoria (`rhuangumbi@gmail.com`,
 * salvo desativação explícita via DISABLE_DEFAULT_FINANCING_ALERT_EMAIL=true),
 * mesclado com `email_settings.admin_alert_emails`, variáveis de ambiente e admins ativos.
 */
export async function resolveNewFinancingAlertEmails(): Promise<string[]> {
  const collected: string[] = [];

  if (process.env.DISABLE_DEFAULT_FINANCING_ALERT_EMAIL !== 'true' && isValidEmailAddress(GUARANTEED_NEW_FINANCING_ALERT_EMAIL)) {
    collected.push(GUARANTEED_NEW_FINANCING_ALERT_EMAIL.toLowerCase());
  }

  try {
    const settings = await getEmailSettings();
    for (const email of settings.admin_alert_emails) {
      if (isValidEmailAddress(email)) collected.push(email.trim().toLowerCase());
    }
  } catch {
    // Mesmo se o banco oscilar, o destinatário garantido permanece na lista
  }

  const envRaw = [
    process.env.FINANCING_ALERT_EMAILS || '',
    process.env.ADMIN_ALERT_EMAILS || '',
    process.env.ADMIN_ALERT_EMAIL || '',
  ].join(',');
  for (const candidate of envRaw.split(/[,;\s]+/)) {
    const normalized = candidate.trim().toLowerCase();
    if (isValidEmailAddress(normalized)) collected.push(normalized);
  }

  if (collected.length === 0) {
    try {
      const admins = await sql`
        SELECT email FROM users
        WHERE role = 'BENAVERA_ADMIN' AND ativo = TRUE AND email IS NOT NULL
        ORDER BY created_at ASC
        LIMIT 5
      `;
      for (const a of admins) {
        const normalized = String(a.email || '').trim().toLowerCase();
        if (isValidEmailAddress(normalized)) collected.push(normalized);
      }
    } catch {
      // Fallback já coberto acima
    }
  }

  return Array.from(new Set(collected));
}

// ── Transporte Resend com Retentativas, Backoff, Idempotência e Fallbacks ────

export interface SingleAttemptResult {
  id?: string;
  error?: string;
  errorName?: string | null;
  statusCode?: number | null;
  retryAfterMs?: number | null;
}

export interface ResilientDeliveryResult {
  id?: string;
  simulated: boolean;
  error?: string;
  provider: 'resend' | 'resend_fallback' | 'brevo' | 'sendgrid' | 'simulated';
  attempts: number;
  usedFallbackSender?: boolean;
  fromUsed?: string;
  warning?: string;
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.min(Math.round(secs * 1000), 4000);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const diff = parsedDate - Date.now();
    if (diff > 0) return Math.min(diff, 4000);
  }
  return null;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function normalizeIdempotencyKey(rawKey?: string | null, suffix = ''): string | undefined {
  if (!rawKey) return undefined;
  const clean = `${rawKey}${suffix}`.replace(/[^a-zA-Z0-9:._-]/g, '_').slice(0, 256);
  return clean || undefined;
}

function parseSenderNameAndEmail(fromHeader: string): { name: string; email: string } {
  const match = fromHeader.match(/^\s*(?:"?([^"<]+?)"?\s*)?<\s*([^>\s]+)\s*>\s*$/);
  if (match) {
    return { name: (match[1] || 'Benavera').trim(), email: match[2].trim() };
  }
  return { name: 'Benavera', email: fromHeader.trim() };
}

async function sendSingleResendAttempt(params: {
  key: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  replyTo?: string | null;
  tags?: Array<{ name: string; value: string }>;
  idempotencyKey?: string;
}): Promise<SingleAttemptResult> {
  const customBase = (process.env.RESEND_API_BASE || '').trim().replace(/\/$/, '');
  if (customBase) {
    try {
      const payload: Record<string, unknown> = {
        from: params.from,
        to: [params.to],
        subject: params.subject,
        html: params.html,
      };
      if (params.replyTo) payload.reply_to = params.replyTo;
      if (params.tags && params.tags.length > 0) payload.tags = params.tags;

      const headers: Record<string, string> = {
        Authorization: `Bearer ${params.key}`,
        'Content-Type': 'application/json',
      };
      if (params.idempotencyKey) {
        headers['Idempotency-Key'] = params.idempotencyKey;
      }

      const res = await fetch(`${customBase}/emails`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12000),
        cache: 'no-store',
      });
      const text = await res.text();
      let data: Record<string, unknown> = {};
      try { data = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch {}

      if (!res.ok) {
        return {
          statusCode: res.status,
          errorName: data.name ? String(data.name) : null,
          error: String(data.message || data.error || `Resend HTTP ${res.status}`),
          retryAfterMs: parseRetryAfterMs(res.headers.get('retry-after')),
        };
      }
      return {
        id: data.id ? String(data.id) : undefined,
        statusCode: res.status,
      };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Erro de conexão ao Resend.',
      };
    }
  }

  try {
    const resend = new Resend(params.key);
    const res = await resend.emails.send(
      {
        from: params.from,
        to: params.to,
        subject: params.subject,
        html: params.html,
        ...(params.replyTo ? { replyTo: params.replyTo } : {}),
        ...(params.tags && params.tags.length > 0 ? { tags: params.tags } : {}),
      },
      params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : undefined
    );

    if (res.error) {
      const errObj = res.error as { message?: string; name?: string; statusCode?: number | null };
      return {
        statusCode: typeof errObj.statusCode === 'number' ? errObj.statusCode : null,
        errorName: errObj.name || null,
        error: errObj.message || errObj.name || 'Erro desconhecido no Resend.',
      };
    }
    return {
      id: res.data?.id,
      statusCode: 200,
    };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : 'Erro ao enviar e-mail.',
    };
  }
}

async function sendViaSecondaryProvider(params: {
  to: string;
  subject: string;
  html: string;
  replyTo?: string | null;
  from: string;
}): Promise<{ id?: string; provider?: 'brevo' | 'sendgrid'; error?: string } | null> {
  const brevoKey = (process.env.BREVO_API_KEY || '').trim();
  if (brevoKey) {
    try {
      const senderFrom = (process.env.BREVO_FROM_EMAIL || '').trim() || params.from;
      const sender = parseSenderNameAndEmail(senderFrom);
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender,
          to: [{ email: params.to }],
          subject: params.subject,
          htmlContent: params.html,
          ...(params.replyTo ? { replyTo: { email: params.replyTo } } : {}),
        }),
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
      });
      const text = await res.text();
      let data: Record<string, unknown> = {};
      try { data = text ? (JSON.parse(text) as Record<string, unknown>) : {}; } catch {}
      if (res.ok) {
        return { provider: 'brevo', id: data.messageId ? String(data.messageId) : undefined };
      }
      return { provider: 'brevo', error: String(data.message || `Brevo HTTP ${res.status}`) };
    } catch (err) {
      return { provider: 'brevo', error: err instanceof Error ? err.message : 'Erro ao conectar na Brevo.' };
    }
  }

  const sendgridKey = (process.env.SENDGRID_API_KEY || '').trim();
  if (sendgridKey) {
    try {
      const senderFrom = (process.env.SENDGRID_FROM_EMAIL || '').trim() || params.from;
      const sender = parseSenderNameAndEmail(senderFrom);
      const res = await fetch('https://api.sendgrid.com/v3/mail/send', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sendgridKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          personalizations: [{ to: [{ email: params.to }] }],
          from: sender,
          subject: params.subject,
          content: [{ type: 'text/html', value: params.html }],
          ...(params.replyTo ? { reply_to: { email: params.replyTo } } : {}),
        }),
        signal: AbortSignal.timeout(10000),
        cache: 'no-store',
      });
      if (res.ok) {
        return { provider: 'sendgrid', id: res.headers.get('x-message-id') || undefined };
      }
      const text = await res.text();
      return { provider: 'sendgrid', error: text || `SendGrid HTTP ${res.status}` };
    } catch (err) {
      return { provider: 'sendgrid', error: err instanceof Error ? err.message : 'Erro ao conectar no SendGrid.' };
    }
  }

  return null;
}

/**
 * Orquestrador puro e testável de entrega resiliente:
 * 1) Tenta remetente primário com retentativas exponenciais para erros transitórios (429/5xx/rede).
 * 2) Se o domínio primário não estiver verificado no Resend, faz fallback automático para
 *    o remetente verificado (`onboarding@resend.dev` ou `EMAIL_FALLBACK_FROM`) com chave de idempotência isolada.
 * 3) Se ainda falhar e houver provedor secundário configurado, tenta entrega redundante.
 */
export async function deliverWithResilience(opts: {
  primaryFrom: string;
  fallbackFrom?: string | null;
  enableVerifiedSenderFallback?: boolean;
  maxAttempts?: number;
  baseDelayMs?: number;
  idempotencyKey?: string | null;
  sendOnce: (attemptOpts: { from: string; idempotencyKey?: string; attempt: number }) => Promise<SingleAttemptResult>;
  sendSecondary?: () => Promise<{ id?: string; provider?: 'brevo' | 'sendgrid'; error?: string } | null>;
  sleep?: (ms: number) => Promise<void>;
}): Promise<ResilientDeliveryResult> {
  const maxAttempts = Math.max(1, Math.min(opts.maxAttempts ?? 3, 5));
  const baseDelayMs = Math.max(0, opts.baseDelayMs ?? 650);
  const sleep = opts.sleep || defaultSleep;
  const primaryIdem = normalizeIdempotencyKey(opts.idempotencyKey);

  let totalAttempts = 0;
  let lastPrimaryResult: SingleAttemptResult = {};

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    totalAttempts++;
    const res = await opts.sendOnce({
      from: opts.primaryFrom,
      idempotencyKey: primaryIdem,
      attempt,
    });
    lastPrimaryResult = res;
    if (!res.error) {
      return {
        id: res.id,
        simulated: false,
        provider: 'resend',
        attempts: totalAttempts,
        usedFallbackSender: false,
        fromUsed: opts.primaryFrom,
      };
    }

    const canRetry =
      attempt < maxAttempts &&
      !isDomainNotVerifiedError(res.error) &&
      isRetryableEmailError({
        statusCode: res.statusCode,
        errorName: res.errorName,
        errorMessage: res.error,
      });

    if (!canRetry) break;

    const backoffMs = res.retryAfterMs ?? Math.min(baseDelayMs * Math.pow(2, attempt - 1), 3500);
    if (backoffMs > 0) await sleep(backoffMs);
  }

  // Camada 2: Se o domínio primário ainda não foi verificado no Resend, tentar remetente verificado de fallback
  const fallbackFrom = (opts.fallbackFrom || '').trim();
  const shouldTryFallbackSender =
    opts.enableVerifiedSenderFallback !== false &&
    Boolean(fallbackFrom) &&
    fallbackFrom.toLowerCase() !== opts.primaryFrom.trim().toLowerCase() &&
    isDomainNotVerifiedError(lastPrimaryResult.error);

  if (shouldTryFallbackSender) {
    const fallbackIdem = normalizeIdempotencyKey(opts.idempotencyKey, ':fb');
    const fallbackMaxAttempts = 2;
    let lastFallbackResult: SingleAttemptResult = {};

    for (let attempt = 1; attempt <= fallbackMaxAttempts; attempt++) {
      totalAttempts++;
      const fbRes = await opts.sendOnce({
        from: fallbackFrom,
        idempotencyKey: fallbackIdem,
        attempt,
      });
      lastFallbackResult = fbRes;
      if (!fbRes.error) {
        return {
          id: fbRes.id,
          simulated: false,
          provider: 'resend_fallback',
          attempts: totalAttempts,
          usedFallbackSender: true,
          fromUsed: fallbackFrom,
          warning: lastPrimaryResult.error,
        };
      }

      const canRetryFb =
        attempt < fallbackMaxAttempts &&
        isRetryableEmailError({
          statusCode: fbRes.statusCode,
          errorName: fbRes.errorName,
          errorMessage: fbRes.error,
        });
      if (!canRetryFb) break;

      const backoffMs = fbRes.retryAfterMs ?? Math.min(baseDelayMs * attempt, 2500);
      if (backoffMs > 0) await sleep(backoffMs);
    }

    // Preserva erro principal claro (domínio não verificado) + detalhe do fallback se falhar para terceiros
    if (lastFallbackResult.error) {
      lastPrimaryResult = {
        ...lastPrimaryResult,
        error: `${lastPrimaryResult.error} (fallback ${fallbackFrom}: ${lastFallbackResult.error})`,
      };
    }
  }

  // Camada 3: Provedor secundário independente (Brevo / SendGrid) se configurado
  if (opts.sendSecondary) {
    const secondary = await opts.sendSecondary();
    if (secondary && !secondary.error && secondary.provider) {
      totalAttempts++;
      return {
        id: secondary.id,
        simulated: false,
        provider: secondary.provider,
        attempts: totalAttempts,
        usedFallbackSender: true,
        fromUsed: opts.primaryFrom,
        warning: lastPrimaryResult.error,
      };
    }
  }

  return {
    simulated: false,
    provider: 'resend',
    attempts: totalAttempts,
    fromUsed: opts.primaryFrom,
    error: lastPrimaryResult.error || 'Falha ao enviar e-mail.',
  };
}

async function sendViaResend(params: {
  to: string;
  subject: string;
  html: string;
  replyTo?: string | null;
  tags?: Array<{ name: string; value: string }>;
  idempotencyKey?: string | null;
  maxAttempts?: number;
  enableVerifiedSenderFallback?: boolean;
}): Promise<ResilientDeliveryResult> {
  const key = (process.env.RESEND_API_KEY || '').trim();
  const primaryFrom = getFromEmail();

  if (!key) {
    // Se não há RESEND_API_KEY mas existe provedor secundário (Brevo/SendGrid), usar direto
    const secondary = await sendViaSecondaryProvider({
      to: params.to,
      subject: params.subject,
      html: params.html,
      replyTo: params.replyTo,
      from: primaryFrom,
    });
    if (secondary && !secondary.error && secondary.provider) {
      return {
        id: secondary.id,
        simulated: false,
        provider: secondary.provider,
        attempts: 1,
        fromUsed: primaryFrom,
      };
    }

    console.warn('[Email] RESEND_API_KEY não configurada. Envio simulado para:', params.to);
    return {
      id: 'simulated-email-id',
      simulated: true,
      provider: 'simulated',
      attempts: 1,
      fromUsed: primaryFrom,
      error: 'RESEND_API_KEY não configurada no servidor (envio apenas simulado).',
    };
  }

  return deliverWithResilience({
    primaryFrom,
    fallbackFrom: getFallbackFromEmail(),
    enableVerifiedSenderFallback: params.enableVerifiedSenderFallback ?? true,
    maxAttempts: params.maxAttempts ?? 3,
    idempotencyKey: params.idempotencyKey,
    sendOnce: ({ from, idempotencyKey }) =>
      sendSingleResendAttempt({
        key,
        from,
        to: params.to,
        subject: params.subject,
        html: params.html,
        replyTo: params.replyTo,
        tags: params.tags,
        idempotencyKey,
      }),
    sendSecondary: () =>
      sendViaSecondaryProvider({
        to: params.to,
        subject: params.subject,
        html: params.html,
        replyTo: params.replyTo,
        from: primaryFrom,
      }),
  });
}

// ── Despachante unificado com log + deduplicação ─────────────────────────────

export interface DispatchEmailInput {
  to: string;
  recipientName?: string | null;
  recipientType: EmailRecipientType;
  recipientId?: string | null;
  category: EmailCategory;
  template: string;
  subject: string;
  html: string;
  dedupeKey?: string | null;
  redactBody?: boolean;
  skipLog?: boolean;
  metadata?: Record<string, unknown>;
  replyTo?: string | null;
  maxAttempts?: number;
  enableVerifiedSenderFallback?: boolean;
}

export async function dispatchEmail(input: DispatchEmailInput): Promise<EmailDispatchResult> {
  const to = String(input.to || '').trim().toLowerCase();
  if (!isValidEmailAddress(to)) {
    return { sent: false, simulated: false, skipped: true, skipReason: 'invalid_email', error: 'E-mail de destino inválido.' };
  }

  // Deduplicação (impede envios repetidos em crons ou retries)
  if (input.dedupeKey) {
    try {
      const existing = await sql`
        SELECT id FROM email_logs
        WHERE dedupe_key = ${input.dedupeKey} AND status NOT IN ('FAILED', 'SKIPPED')
        LIMIT 1
      `;
      if (existing.length > 0) {
        return {
          sent: false,
          simulated: false,
          skipped: true,
          skipReason: 'duplicate',
          logId: String(existing[0].id),
        };
      }
    } catch {
      // Se falhar leitura do log, segue com envio para não bloquear transacional
    }
  }

  let replyTo = input.replyTo || (process.env.EMAIL_REPLY_TO || '').trim() || null;
  if (!replyTo) {
    try {
      const s = await getEmailSettings();
      replyTo = s.reply_to_email;
    } catch {}
  }

  const tags = [
    { name: 'category', value: input.category.toLowerCase().replace(/[^a-z0-9_-]/g, '_') },
    { name: 'recipient_type', value: input.recipientType.toLowerCase().replace(/[^a-z0-9_-]/g, '_') },
    { name: 'template', value: input.template.toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 64) },
  ];

  const sendRes = await sendViaResend({
    to,
    subject: input.subject,
    html: input.html,
    replyTo,
    tags,
    idempotencyKey: input.dedupeKey || null,
    maxAttempts: input.maxAttempts,
    enableVerifiedSenderFallback: input.enableVerifiedSenderFallback,
  });

  const status = sendRes.simulated ? 'SIMULATED' : sendRes.error ? 'FAILED' : 'SENT';
  let logId: string | undefined;

  const enrichedMetadata: Record<string, unknown> = {
    ...(input.metadata || {}),
    delivery_provider: sendRes.provider,
    delivery_attempts: sendRes.attempts,
    ...(sendRes.fromUsed ? { from_used: sendRes.fromUsed } : {}),
    ...(sendRes.usedFallbackSender ? { used_fallback_sender: true } : {}),
    ...(sendRes.warning ? { domain_warning: sendRes.warning } : {}),
  };

  if (!input.skipLog) {
    try {
      const bodyToStore = input.redactBody ? null : input.html;
      const inserted = await sql`
        INSERT INTO email_logs (
          recipient_email, recipient_name, recipient_type, recipient_id,
          category, template, subject, html_body, status, provider_id, error, dedupe_key, metadata
        ) VALUES (
          ${to}, ${input.recipientName || null}, ${input.recipientType}, ${input.recipientId || null},
          ${input.category}, ${input.template}, ${input.subject}, ${bodyToStore},
          ${status}, ${sendRes.id && sendRes.id !== 'simulated-email-id' ? sendRes.id : null},
          ${sendRes.error || null}, ${input.dedupeKey || null},
          ${JSON.stringify(enrichedMetadata)}::jsonb
        )
        RETURNING id
      `;
      logId = inserted[0] ? String(inserted[0].id) : undefined;
    } catch (logErr) {
      const code = (logErr as { code?: string })?.code;
      if (code === '23505' && input.dedupeKey) {
        // Outra execução concorrente já gravou o envio bem-sucedido com a mesma dedupe_key
        return {
          sent: status === 'SENT',
          simulated: sendRes.simulated,
          skipped: status !== 'SENT',
          skipReason: status !== 'SENT' ? 'duplicate_concurrent' : undefined,
          id: sendRes.id,
          provider: sendRes.provider,
          attempts: sendRes.attempts,
          usedFallbackSender: sendRes.usedFallbackSender,
          fromUsed: sendRes.fromUsed,
          warning: sendRes.warning,
        };
      }
      console.warn('[EmailLog] Falha ao gravar log:', logErr);
    }
  }

  return {
    sent: status === 'SENT',
    simulated: sendRes.simulated,
    id: sendRes.id,
    logId,
    error: sendRes.error,
    provider: sendRes.provider,
    attempts: sendRes.attempts,
    usedFallbackSender: sendRes.usedFallbackSender,
    fromUsed: sendRes.fromUsed,
    warning: sendRes.warning,
  };
}

export async function resendLoggedEmail(logId: string, actorName: string): Promise<EmailDispatchResult> {
  const rows = await sql`SELECT * FROM email_logs WHERE id = ${logId}::uuid LIMIT 1`;
  const orig = rows[0];
  if (!orig) {
    return { sent: false, simulated: false, error: 'Registro de e-mail não encontrado.' };
  }
  if (!orig.html_body) {
    return {
      sent: false,
      simulated: false,
      error: 'Este e-mail contém dados sensíveis (credencial/OTP) que não são armazenados para reenvio direto. Gere novamente na tela de origem.',
    };
  }

  return dispatchEmail({
    to: String(orig.recipient_email),
    recipientName: orig.recipient_name ? String(orig.recipient_name) : null,
    recipientType: String(orig.recipient_type) as EmailRecipientType,
    recipientId: orig.recipient_id ? String(orig.recipient_id) : null,
    category: String(orig.category) as EmailCategory,
    template: String(orig.template),
    subject: String(orig.subject),
    html: String(orig.html_body),
    metadata: {
      resent_from_log_id: logId,
      resent_by: actorName,
    },
  });
}

// ── Verificação de Webhook Resend (Svix HMAC-SHA256) ─────────────────────────

export interface VerifySvixInput {
  svixId: string | null;
  svixTimestamp: string | null;
  svixSignature: string | null;
  rawBody: string;
  secret: string;
  nowMs?: number;
  maxAgeSeconds?: number;
}

export function verifyResendSvixSignature(input: VerifySvixInput): { valid: boolean; reason?: string } {
  const { svixId, svixTimestamp, svixSignature, rawBody, secret, nowMs = Date.now(), maxAgeSeconds = 300 } = input;
  if (!secret) return { valid: false, reason: 'webhook_secret_missing' };
  if (!svixId || !svixTimestamp || !svixSignature) return { valid: false, reason: 'missing_svix_headers' };

  const tsNum = Number(svixTimestamp);
  if (!Number.isFinite(tsNum) || tsNum <= 0) return { valid: false, reason: 'invalid_timestamp' };
  const tsMs = tsNum > 1e12 ? tsNum : tsNum * 1000;
  if (maxAgeSeconds > 0 && Math.abs(nowMs - tsMs) > maxAgeSeconds * 1000) {
    return { valid: false, reason: 'timestamp_out_of_window' };
  }

  const secretBody = secret.startsWith('whsec_') ? secret.slice(6) : secret;
  const keyBytes = secret.startsWith('whsec_') ? Buffer.from(secretBody, 'base64') : Buffer.from(secretBody, 'utf8');
  const signedPayload = `${svixId}.${svixTimestamp}.${rawBody}`;
  const expected = createHmac('sha256', keyBytes).update(signedPayload, 'utf8').digest('base64');
  const expectedBuf = Buffer.from(expected, 'utf8');

  const candidates = svixSignature.split(/\s+/).filter(Boolean);
  for (const cand of candidates) {
    const comma = cand.indexOf(',');
    if (comma === -1) continue;
    const version = cand.slice(0, comma);
    const sigVal = cand.slice(comma + 1);
    if (version !== 'v1' || !sigVal) continue;
    const providedBuf = Buffer.from(sigVal, 'utf8');
    if (providedBuf.length === expectedBuf.length && timingSafeEqual(providedBuf, expectedBuf)) {
      return { valid: true };
    }
  }

  return { valid: false, reason: 'signature_mismatch' };
}

export async function processResendWebhookEvent(payload: Record<string, unknown>): Promise<{ updated: boolean; eventType: string; emailId: string | null }> {
  const eventType = String(payload.type || '').trim().toLowerCase();
  const data = (payload.data && typeof payload.data === 'object' ? payload.data : {}) as Record<string, unknown>;
  const emailId = data.email_id ? String(data.email_id) : null;

  if (!emailId || !eventType) {
    return { updated: false, eventType, emailId };
  }

  const STATUS_MAP: Record<string, string> = {
    'email.delivered': 'DELIVERED',
    'email.bounced': 'BOUNCED',
    'email.complained': 'COMPLAINED',
    'email.opened': 'OPENED',
    'email.clicked': 'CLICKED',
    'email.delivery_delayed': 'SENT',
  };

  const nextStatus = STATUS_MAP[eventType];
  if (!nextStatus) {
    return { updated: false, eventType, emailId };
  }

  const bounceObj = (data.bounce && typeof data.bounce === 'object' ? data.bounce : {}) as Record<string, unknown>;
  const bounceReason = bounceObj.message ? String(bounceObj.message) : null;

  const updatedRows = await sql`
    UPDATE email_logs
    SET
      status = CASE
        WHEN status IN ('BOUNCED', 'COMPLAINED') AND ${nextStatus} IN ('DELIVERED', 'OPENED', 'CLICKED') THEN status
        ELSE ${nextStatus}
      END,
      delivered_at = CASE WHEN ${eventType} = 'email.delivered' THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
      opened_at = CASE WHEN ${eventType} IN ('email.opened', 'email.clicked') THEN COALESCE(opened_at, NOW()) ELSE opened_at END,
      bounced_at = CASE WHEN ${eventType} IN ('email.bounced', 'email.complained') THEN COALESCE(bounced_at, NOW()) ELSE bounced_at END,
      error = COALESCE(${bounceReason}, error),
      metadata = metadata || ${JSON.stringify({ last_resend_event: eventType, last_event_at: new Date().toISOString() })}::jsonb,
      updated_at = NOW()
    WHERE provider_id = ${emailId}
    RETURNING id
  `;

  return { updated: updatedRows.length > 0, eventType, emailId };
}
