// src/lib/partners/presenca-webhook.ts
// Helpers puros de autenticação (token secreto no path) e parsing dos eventos de webhook do Presença Bank

import { createHash, timingSafeEqual } from 'node:crypto';

export const PRESENCA_MIN_WEBHOOK_TOKEN_LENGTH = 32;

/**
 * Valida o token secreto do path `/api/webhooks/presenca/[token]` em tempo constante.
 */
export function isValidPresencaWebhookToken(
  provided: string | undefined | null,
  expectedOverride?: string
): boolean {
  const expected = (expectedOverride ?? process.env.PRESENCA_WEBHOOK_TOKEN ?? '').trim();
  const candidate = (provided ?? '').trim();

  if (!expected || expected.length < PRESENCA_MIN_WEBHOOK_TOKEN_LENGTH) return false;
  if (!candidate || candidate.length < PRESENCA_MIN_WEBHOOK_TOKEN_LENGTH) return false;

  const hashA = createHash('sha256').update(candidate, 'utf8').digest();
  const hashB = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(hashA, hashB);
}

export interface PresencaOperationStatusWebhookEvent {
  kind: 'operation_status';
  operacaoId: string;
  statusId: number | null;
  statusNome: string | null;
  dataStatus: string | null;
  observacao: string | null;
  linkFormalizacao: string | null;
}

export interface PresencaAsyncCltConsultationWebhookEvent {
  kind: 'clt_async_consultation';
  requestKey: string;
  status: string;
  cpf: string;
  termo: {
    autorizacaoId?: string | null;
    link?: string | null;
    dataAceite?: string | null;
    dataExpiracao?: string | null;
  } | null;
  vinculos: Array<{
    matricula: string;
    cnpjEmpregador: string;
    elegivel: boolean;
    margem?: {
      balanceCheckId?: string | null;
      valorMargemDisponivel?: number | null;
      valorMargemBase?: number | null;
      valorTotalDevido?: number | null;
      dataAdmissao?: string | null;
      dataInicioAtividadeEmpregador?: string | null;
      cnae?: string | null;
      dataNascimento?: string | null;
      nomeMae?: string | null;
      sexo?: string | null;
      nome?: string | null;
    } | null;
  }>;
  consultadoEm: string | null;
  validoAte: string | null;
  mensagem: string | null;
}

export type ParsedPresencaWebhookEvent =
  | PresencaOperationStatusWebhookEvent
  | PresencaAsyncCltConsultationWebhookEvent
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

/**
 * Interpreta os dois formatos oficiais de webhook enviados pelo Presença Bank para a mesma URL cadastrada:
 * 1) Webhook de Status de Operação: { operacaoId, status: { id, nome }, dataStatus, observacao, linkFormalizacao }
 * 2) Webhook Assíncrono de Consulta CLT (respostaPorWebhook=true): { status, cpf, termo, vinculos, requestKey, ... }
 */
export function parsePresencaWebhookPayload(rawBody: string): ParsedPresencaWebhookEvent {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { kind: 'invalid', reason: 'invalid_json' };
  }

  if (!isRecord(parsed)) {
    return { kind: 'invalid', reason: 'unknown_schema' };
  }

  // Formato 1: Evento de mudança de status de operação
  const rawOperacaoId = parsed.operacaoId ?? parsed.OperacaoId ?? parsed.id;
  if (
    rawOperacaoId !== undefined &&
    rawOperacaoId !== null &&
    String(rawOperacaoId).trim() !== '' &&
    !('requestKey' in parsed)
  ) {
    const operacaoId = String(rawOperacaoId).trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(operacaoId)) {
      return { kind: 'invalid', reason: 'unknown_schema' };
    }

    const rawStatus = isRecord(parsed.status)
      ? parsed.status
      : isRecord(parsed.Status)
        ? parsed.Status
        : null;

    const statusId = rawStatus ? toFiniteNumber(rawStatus.id ?? rawStatus.Id) : null;
    const statusNomeRaw = rawStatus
      ? rawStatus.nome ?? rawStatus.name ?? rawStatus.Nome ?? rawStatus.Name
      : typeof parsed.status === 'string'
        ? parsed.status
        : null;
    const statusNome = typeof statusNomeRaw === 'string' && statusNomeRaw.trim() ? statusNomeRaw.trim() : null;

    const dataStatus =
      typeof parsed.dataStatus === 'string' && parsed.dataStatus.trim() ? parsed.dataStatus.trim() : null;
    const observacao =
      typeof parsed.observacao === 'string' && parsed.observacao.trim()
        ? parsed.observacao.trim().slice(0, 500)
        : null;
    const linkFormalizacao = sanitizeHttpsUrl(parsed.linkFormalizacao ?? parsed.LinkFormalizacao);

    return {
      kind: 'operation_status',
      operacaoId,
      statusId,
      statusNome,
      dataStatus,
      observacao,
      linkFormalizacao,
    };
  }

  // Formato 2: Retorno assíncrono da consulta CLT (respostaPorWebhook: true)
  const requestKey =
    typeof parsed.requestKey === 'string' && parsed.requestKey.trim() ? parsed.requestKey.trim() : '';
  const cpfDigits = typeof parsed.cpf === 'string' ? parsed.cpf.replace(/\D/g, '') : '';
  if (requestKey && cpfDigits.length >= 11) {
    const rawTermo = isRecord(parsed.termo) ? parsed.termo : null;
    const rawVinculos = Array.isArray(parsed.vinculos) ? parsed.vinculos : [];

    const vinculos = rawVinculos
      .filter(isRecord)
      .map(v => {
        const m = isRecord(v.margem) ? v.margem : null;
        return {
          matricula: String(v.matricula ?? '').trim(),
          cnpjEmpregador: String(v.cnpjEmpregador ?? v.numeroInscricaoEmpregador ?? '').trim(),
          elegivel: Boolean(v.elegivel),
          margem: m
            ? {
                balanceCheckId: typeof m.balanceCheckId === 'string' ? m.balanceCheckId : null,
                valorMargemDisponivel: toFiniteNumber(m.valorMargemDisponivel),
                valorMargemBase: toFiniteNumber(m.valorMargemBase),
                valorTotalDevido: toFiniteNumber(m.valorTotalDevido),
                dataAdmissao: typeof m.dataAdmissao === 'string' ? m.dataAdmissao : null,
                dataInicioAtividadeEmpregador:
                  typeof m.dataInicioAtividadeEmpregador === 'string'
                    ? m.dataInicioAtividadeEmpregador
                    : null,
                cnae: typeof m.cnae === 'string' ? m.cnae : null,
                dataNascimento: typeof m.dataNascimento === 'string' ? m.dataNascimento : null,
                nomeMae: typeof m.nomeMae === 'string' ? m.nomeMae : null,
                sexo: typeof m.sexo === 'string' ? m.sexo : null,
                nome: typeof m.nome === 'string' ? m.nome : null,
              }
            : null,
        };
      });

    return {
      kind: 'clt_async_consultation',
      requestKey,
      status: typeof parsed.status === 'string' ? parsed.status.trim().toUpperCase() : 'DESCONHECIDO',
      cpf: cpfDigits.slice(0, 11).padStart(11, '0'),
      termo: rawTermo
        ? {
            autorizacaoId: typeof rawTermo.autorizacaoId === 'string' ? rawTermo.autorizacaoId : null,
            link: sanitizeHttpsUrl(rawTermo.link ?? rawTermo.shortUrl),
            dataAceite: typeof rawTermo.dataAceite === 'string' ? rawTermo.dataAceite : null,
            dataExpiracao: typeof rawTermo.dataExpiracao === 'string' ? rawTermo.dataExpiracao : null,
          }
        : null,
      vinculos,
      consultadoEm: typeof parsed.consultadoEm === 'string' ? parsed.consultadoEm : null,
      validoAte: typeof parsed.validoAte === 'string' ? parsed.validoAte : null,
      mensagem: typeof parsed.mensagem === 'string' ? parsed.mensagem.slice(0, 500) : null,
    };
  }

  return { kind: 'invalid', reason: 'unknown_schema' };
}
