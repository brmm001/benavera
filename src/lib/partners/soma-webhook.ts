// src/lib/partners/soma-webhook.ts
// Validação oficial HMAC-SHA256 e parser dos eventos de webhook da Soma BP2 v2.2.0
//
// Regra oficial (https://sistema.somabp2.com.br/developers/webhooks):
//   - Headers: `x-webhook-timestamp` (Unix seconds), `x-webhook-signature` (hex), `x-webhook-event-id`
//   - Assinatura: HMAC-SHA256(secret, `${timestamp}.${rawBody}`).digest('hex')
//   - Janela anti-replay: rejeitar se |Date.now()/1000 - Number(timestamp)| > 300s (5 minutos)
//   - Auth adicional opcional: Bearer / Basic / api_key (x-api-key) conforme configuração

import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { SomaBancarizadora, SomaJornadaAcao } from './soma-catalogs';

export const SOMA_WEBHOOK_MAX_SKEW_SECONDS = 300;

function safeCompareStrings(a: string, b: string): boolean {
  const hashA = createHash('sha256').update(a, 'utf8').digest();
  const hashB = createHash('sha256').update(b, 'utf8').digest();
  return timingSafeEqual(hashA, hashB);
}

/**
 * Valida a assinatura HMAC-SHA256 oficial da Soma BP2 (`x-webhook-timestamp` + `x-webhook-signature`).
 */
export function verifySomaWebhookSignature(
  rawBody: string,
  headers: {
    timestamp: string | null | undefined;
    signature: string | null | undefined;
  },
  secretOverride?: string,
  nowSeconds: number = Date.now() / 1000
): boolean {
  const secret = (secretOverride ?? process.env.SOMA_WEBHOOK_SECRET ?? '').trim();
  const timestamp = (headers.timestamp ?? '').trim();
  const signature = (headers.signature ?? '').trim().toLowerCase();

  if (!secret || !timestamp || !signature) return false;

  const tsNum = Number(timestamp);
  if (!Number.isFinite(tsNum) || Math.abs(nowSeconds - tsNum) > SOMA_WEBHOOK_MAX_SKEW_SECONDS) {
    return false;
  }

  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`, 'utf8')
    .digest('hex')
    .toLowerCase();

  if (signature.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(signature, 'utf8'), Buffer.from(expected, 'utf8'));
}

/**
 * Valida autenticação opcional do webhook (Bearer ou x-api-key) caso `SOMA_WEBHOOK_TOKEN` esteja configurado.
 */
export function verifySomaWebhookAuthToken(
  headers: {
    authorization?: string | null;
    apiKey?: string | null;
  },
  expectedTokenOverride?: string
): boolean {
  const expected = (expectedTokenOverride ?? process.env.SOMA_WEBHOOK_TOKEN ?? '').trim();
  if (!expected) return true; // Token opcional quando não configurado

  const authHeader = (headers.authorization ?? '').trim();
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && safeCompareStrings(token, expected)) return true;
  }

  const apiKey = (headers.apiKey ?? '').trim();
  if (apiKey && safeCompareStrings(apiKey, expected)) return true;

  return false;
}

export interface SomaPropostaWebhookEvent {
  kind: 'PROPOSTA_STATUS_ALTERADO';
  eventId: string;
  criadoEm: string | null;
  proId: string;
  proCpf: string | null;
  proStatusId: number | null;
  proStatusNome: string;
  proLinkAssinatura: string | null;
  proMotivoCancelamento: string | null;
  proCanceladaEm: string | null;
  proIntegradaEm: string | null;
}

export interface SomaJornadaWebhookEvent {
  kind: 'JORNADA_STATUS_ALTERADO';
  eventId: string;
  criadoEm: string | null;
  jornadaId: string;
  statusId: number;
  statusNome: string;
  cpf: string;
  nome: string;
  linkAceite: string | null;
  assinadoEm: string | null;
  bancaElegivel: SomaBancarizadora | null;
  margemDisponivel: number | null;
  margemValidaAte: string | null;
  proximaBanca: SomaBancarizadora | null;
  acoes: SomaJornadaAcao[];
  etapas: unknown[];
  simulacoes: unknown[];
  rawDados: Record<string, unknown>;
}

export interface SomaConsultaWebhookEvent {
  kind: 'CONSULTA_STATUS_ALTERADO';
  eventId: string;
  criadoEm: string | null;
  conId: string;
  conBancarizadora: string | null;
  conStatusId: number | null;
  conStatusNome: string;
  conCpf: string | null;
  conLinkAssinatura: string | null;
  conMargemDisponivel: number | null;
  conMensagem: string | null;
  simulacoes: unknown[];
  rawDados: Record<string, unknown>;
}

export interface SomaNotificacaoWebhookEvent {
  kind: 'NOTIFICACAO_STATUS_ALTERADO';
  eventId: string;
  criadoEm: string | null;
  notId: string;
  notPropostaId: string | null;
  notStatusNome: string | null;
  notCanal: string | null;
}

export type ParsedSomaWebhookEvent =
  | SomaPropostaWebhookEvent
  | SomaJornadaWebhookEvent
  | SomaConsultaWebhookEvent
  | SomaNotificacaoWebhookEvent
  | { kind: 'invalid'; reason: 'invalid_json' | 'unknown_schema' };

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function sanitizeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function toBanca(val: unknown): SomaBancarizadora | null {
  if (typeof val !== 'string') return null;
  const upper = val.trim().toUpperCase();
  if (upper === 'CELCOIN' || upper === 'J17' || upper === 'UY3' || upper === '321BANK') {
    return upper;
  }
  return null;
}

/**
 * Interpreta qualquer evento oficial enviado pelo webhook da Soma BP2.
 */
export function parseSomaWebhookPayload(rawBody: string): ParsedSomaWebhookEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { kind: 'invalid', reason: 'invalid_json' };
  }

  if (!isRecord(parsed)) {
    return { kind: 'invalid', reason: 'unknown_schema' };
  }

  const tipoRaw = String(parsed.tipo ?? parsed.evento ?? '').trim().toUpperCase();
  const eventId =
    typeof parsed.id === 'string' && parsed.id.trim()
      ? parsed.id.trim()
      : createHash('sha256').update(rawBody, 'utf8').digest('hex').slice(0, 40);
  const criadoEm = typeof parsed.criadoEm === 'string' ? parsed.criadoEm : null;
  const dados = isRecord(parsed.dados) ? parsed.dados : null;

  if (!dados) {
    return { kind: 'invalid', reason: 'unknown_schema' };
  }

  if (tipoRaw === 'PROPOSTA_STATUS_ALTERADO') {
    const proId = typeof dados.proId === 'string' ? dados.proId.trim() : '';
    if (!proId) return { kind: 'invalid', reason: 'unknown_schema' };

    return {
      kind: 'PROPOSTA_STATUS_ALTERADO',
      eventId,
      criadoEm,
      proId,
      proCpf: typeof dados.proCpf === 'string' ? dados.proCpf : null,
      proStatusId: toFiniteNumber(dados.proStatusId),
      proStatusNome: typeof dados.proStatusNome === 'string' ? dados.proStatusNome.trim() : 'Atualizada',
      proLinkAssinatura: sanitizeHttpsUrl(dados.proLinkAssinatura),
      proMotivoCancelamento:
        typeof dados.proMotivoCancelamento === 'string' ? dados.proMotivoCancelamento.slice(0, 400) : null,
      proCanceladaEm: typeof dados.proCanceladaEm === 'string' ? dados.proCanceladaEm : null,
      proIntegradaEm: typeof dados.proIntegradaEm === 'string' ? dados.proIntegradaEm : null,
    };
  }

  if (tipoRaw === 'JORNADA_STATUS_ALTERADO') {
    const jornadaId = typeof dados.jornadaId === 'string' ? dados.jornadaId.trim() : '';
    const statusId = toFiniteNumber(dados.statusId);
    if (!jornadaId || statusId === null) return { kind: 'invalid', reason: 'unknown_schema' };

    return {
      kind: 'JORNADA_STATUS_ALTERADO',
      eventId,
      criadoEm,
      jornadaId,
      statusId,
      statusNome: typeof dados.statusNome === 'string' ? dados.statusNome.trim() : `Status ${statusId}`,
      cpf: typeof dados.cpf === 'string' ? dados.cpf.replace(/\D/g, '') : '',
      nome: typeof dados.nome === 'string' ? dados.nome.trim() : '',
      linkAceite: sanitizeHttpsUrl(dados.linkAceite),
      assinadoEm: typeof dados.assinadoEm === 'string' ? dados.assinadoEm : null,
      bancaElegivel: toBanca(dados.bancaElegivel),
      margemDisponivel: toFiniteNumber(dados.margemDisponivel),
      margemValidaAte: typeof dados.margemValidaAte === 'string' ? dados.margemValidaAte : null,
      proximaBanca: toBanca(dados.proximaBanca),
      acoes: Array.isArray(dados.acoes)
        ? dados.acoes.filter((a): a is SomaJornadaAcao => typeof a === 'string')
        : [],
      etapas: Array.isArray(dados.etapas) ? dados.etapas : [],
      simulacoes: Array.isArray(dados.simulacoes) ? dados.simulacoes : [],
      rawDados: dados,
    };
  }

  if (tipoRaw === 'CONSULTA_STATUS_ALTERADO') {
    const conId = typeof dados.conId === 'string' ? dados.conId.trim() : '';
    if (!conId) return { kind: 'invalid', reason: 'unknown_schema' };

    return {
      kind: 'CONSULTA_STATUS_ALTERADO',
      eventId,
      criadoEm,
      conId,
      conBancarizadora: typeof dados.conBancarizadora === 'string' ? dados.conBancarizadora : null,
      conStatusId: toFiniteNumber(dados.conStatusId),
      conStatusNome: typeof dados.conStatusNome === 'string' ? dados.conStatusNome.trim() : 'Atualizada',
      conCpf: typeof dados.conCpf === 'string' ? dados.conCpf.replace(/\D/g, '') : null,
      conLinkAssinatura: sanitizeHttpsUrl(dados.conLinkAssinatura),
      conMargemDisponivel: toFiniteNumber(dados.conMargemDisponivel),
      conMensagem: typeof dados.conMensagem === 'string' ? dados.conMensagem.slice(0, 400) : null,
      simulacoes: Array.isArray(dados.simulacoes) ? dados.simulacoes : [],
      rawDados: dados,
    };
  }

  if (tipoRaw === 'NOTIFICACAO_STATUS_ALTERADO') {
    const notObj = isRecord(dados.notificacao) ? dados.notificacao : null;
    const notId = notObj && typeof notObj.notId === 'string' ? notObj.notId.trim() : '';
    if (!notId) return { kind: 'invalid', reason: 'unknown_schema' };

    return {
      kind: 'NOTIFICACAO_STATUS_ALTERADO',
      eventId,
      criadoEm,
      notId,
      notPropostaId: typeof notObj?.notPropostaId === 'string' ? notObj.notPropostaId : null,
      notStatusNome: typeof notObj?.notStatusNome === 'string' ? notObj.notStatusNome : null,
      notCanal: typeof notObj?.notCanal === 'string' ? notObj.notCanal : null,
    };
  }

  return { kind: 'invalid', reason: 'unknown_schema' };
}
