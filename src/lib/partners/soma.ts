// src/lib/partners/soma.ts
// Conector oficial da API Soma BP2 v2.2.0 (Crédito Consignado Privado CLT — Multi-Banca)
// Especificação oficial: https://api.somabp2.com.br/docs/soma/json
//
// Autenticação oficial:
//   POST /auth/oauth/token { grantType: "client_credentials", clientId, clientSecret }
//   → Bearer JWT válido por 15 minutos (reutilizado em cache com renovação automática).
//
// Variáveis de ambiente:
//   SOMA_CLIENT_ID       (obrigatória) Credencial pública (soma_live_...) gerada em Gestão → Integração
//   SOMA_CLIENT_SECRET   (obrigatória) Segredo da credencial (soma_sk_...)
//   SOMA_WEBHOOK_SECRET  (recomendada) Secret HMAC-SHA256 (obtido em GET /integracao/externo/webhook)
//   SOMA_WEBHOOK_TOKEN   (opcional)    Token Bearer / x-api-key extra se configurado no webhook
//   SOMA_BASE_URL        (opcional)    Padrão: https://api.somabp2.com.br
//   SOMA_TIMEOUT_MS      (opcional)    Timeout em ms (1000..60000, padrão 15000)

import { sql } from '@/lib/benavera-db';
import { onlyDigits, PartnerHttpError } from './http';
import {
  getSomaJornadaStatusMeta,
  getSomaPropostaStatusMeta,
  normalizeSomaEstadoCivil,
  resolveIbgeUfCode,
  SOMA_BUSINESS_ERROR_CODES,
  type SomaBancarizadora,
  type SomaDirectBancarizadora,
  type SomaEstadoCivil,
  type SomaJornadaAcao,
  type SomaTipoCalculo,
  type SomaTipoConta,
  type SomaTipoPix,
} from './soma-catalogs';
import type {
  AuthorizeResult,
  HubApplicant,
  HubOffer,
  PartnerAdapter,
  PartnerStatus,
  QuoteResult,
} from './types';

export const SOMA_DEFAULT_BASE_URL = 'https://api.somabp2.com.br';
const DEFAULT_TIMEOUT_MS = 15000;

// ─── Tipos da API Soma BP2 v2.2.0 ────────────────────────────────────────────

export interface SomaConfig {
  clientId: string;
  clientSecret: string;
  baseUrl: string;
  timeoutMs: number;
  environment: 'live' | 'hml' | 'custom';
}

export interface SomaEnvStatus {
  configured: boolean;
  environment: 'live' | 'hml' | 'custom' | 'unconfigured';
  baseUrl: string;
  webhookConfigured: boolean;
  webhookPath: string;
  items: Array<{
    key: string;
    label: string;
    required: boolean;
    configured: boolean;
    hint?: string;
  }>;
}

export class SomaApiError extends PartnerHttpError {
  readonly code?: string;
  readonly detalhes?: Array<{ campo?: string; mensagem?: string }>;
  readonly camposFaltantes?: string[];
  readonly rawBody?: unknown;

  constructor(
    message: string,
    status: number,
    opts: {
      code?: string;
      detalhes?: Array<{ campo?: string; mensagem?: string }>;
      camposFaltantes?: string[];
      rawBody?: unknown;
    } = {}
  ) {
    super(message, status, opts.code);
    this.name = 'SomaApiError';
    this.code = opts.code;
    this.detalhes = opts.detalhes;
    this.camposFaltantes = opts.camposFaltantes;
    this.rawBody = opts.rawBody;
  }
}

interface SomaTokenResponse {
  accessToken: string;
  tokenType: string;
  accessExpiraEm: string;
}

export interface SomaSimulacao {
  simId: string;
  simConsultaId: string;
  simBancarizadora: string;
  simValorDivida?: number;
  simValorLiquido: number;
  simValorSolicitado?: number;
  simTaxaMensal?: number;
  simTipoCalculo?: string | null;
  simPrimeiraParcela?: string | null;
  simUltimaParcela?: string | null;
  simValorIof?: number;
  simCetMensal?: number;
  simValorSeguro?: number;
  simComSeguroAplicado?: boolean;
  simComSeguroMotivo?: string | null;
  simValorParcela: number;
  simPrazo: number;
  simRegraComissaoId?: number;
  simRegraComissaoNome?: string;
  simParcelas?: Array<{ vencimento: string; parcela: number }>;
}

export interface SomaJornadaEtapa {
  ordem: number;
  banca: SomaBancarizadora;
  status: string;
  margem: number | null;
  mensagem: string | null;
  motivosMapeados: Array<{ mtcCodigo: string | null; mtcNome: string }>;
}

export interface SomaJornadaInitResponse {
  jornadaId: string;
  statusId: number;
  statusNome: string;
  cpf: string;
  nome: string;
  celular: string;
  linkAceite: string | null;
  assinadoEm: string | null;
  reaproveitada: boolean;
  acoes: SomaJornadaAcao[];
  criadoEm: string;
}

export interface SomaJornadaDetailResponse {
  jornadaId: string;
  statusId: number;
  statusNome: string;
  cpf: string;
  nome: string;
  celular: string | null;
  linkAceite: string | null;
  assinadoEm: string | null;
  finalizadoEm: string | null;
  bancaElegivel: SomaBancarizadora | null;
  margemDisponivel: number | null;
  margemValidaAte: string | null;
  proximaBanca: SomaBancarizadora | null;
  vinculo?: {
    empregador: string | null;
    cnpj: string | null;
    admissao: string | null;
    salarioLiquido: number | null;
  } | null;
  acoes: SomaJornadaAcao[];
  etapas: SomaJornadaEtapa[];
  simulacoes: SomaSimulacao[];
  criadoEm: string;
}

export interface SomaConsultaDirectResponse {
  conId: string;
  conBancarizadora: string;
  conStatusId: number;
  conStatusNome: string;
  conCpf: string;
  conNome: string;
  conCelular: string;
  conLinkAssinatura: string;
  conAssinadoEm: string | null;
  conMargemDisponivel: number | null;
  conEmpregador: string | null;
  conCnpj: string | null;
  conMatricula: string | null;
  conMensagem: string | null;
  motivosMapeados: Array<{ mtcCodigo: string; mtcNome: string }>;
  simulacoes: SomaSimulacao[];
}

export interface SomaContaBancariaPayload {
  conTipoConta: SomaTipoConta | null;
  conBancoId: number | null;
  conConta: string | null;
  conDigitoConta: string | null;
  conAgencia: string | null;
  conDigitoAgencia: string | null;
  conTipoPix: SomaTipoPix | null;
  conChavePix: string | null;
}

export interface SomaSalvarClientePayload {
  cliente: {
    cliCpf: string;
    cliNome: string;
    cliNascimento: string; // DD/MM/AAAA
    cliNomeMae: string;
    cliProfissao: string;
    cliNacionalidade: string;
    cliSexo: 'MASCULINO' | 'FEMININO';
    cliEstadoCivil: SomaEstadoCivil;
    cliPoliticamenteExposta: boolean;
    cliEmail: string;
    cliCelular: string;
    complementaresJ17?: {
      documentoNumero: string;
    };
  };
  endereco?: {
    endCep: string;
    endRua: string;
    endNumero: string;
    endBairro: string;
    endComplemento: string | null;
    endCidadeId: number;
    endEstadoId: number;
  };
  contaBancaria?: SomaContaBancariaPayload;
}

export interface SomaSalvarClienteResponse {
  clienteId: string;
  enderecoSalvo: boolean;
  contaSalva: boolean;
  contaBancariaId: string | null;
}

export interface SomaPropostaResponse {
  proId: string | null;
  proBancarizadora: string;
  proNumBancarizadora: string | null;
  proStatusId: number;
  proStatusNome: string;
  proRegraId?: number;
  proRegraNome?: string;
  proValorLiquido: number;
  proValorTotal: number | null;
  proPeriodo: number | null;
  proValorSeguro?: number | null;
  proValorIof?: number | null;
  proTipoPagamento?: string;
  proLinkAssinatura: string | null;
  proScoreAssinatura?: number | null;
  proCriadoEm?: string;
  proMotivoCancelamento: string | null;
  proCanceladaEm: string | null;
  proIntegradaEm: string | null;
  proUltimaAtt?: string;
  proEventos?: Array<{
    data: string;
    statusId: number;
    statusNome: string;
    mensagem: string | null;
  }>;
  proDocumentos?: Array<{
    id: string;
    tipo: string;
    nome: string;
    statusAssinatura: string;
    criadoEm: string;
  }>;
}

export interface SomaWebhookConfigResponse {
  url: string | null;
  secret: string | null;
  authTipo: string | null;
  authTokenDefinido: boolean;
  authHeader: string | null;
  eventos: string[];
  ativo: boolean;
}

// ─── Configuração & Cache de Token OAuth2 ────────────────────────────────────

let cachedToken: { cacheKey: string; token: string; expiresAt: number } | null = null;

/** Limpa o cache de token OAuth2 em memória (útil para testes e rotação de chave). */
export function clearSomaTokenCache(): void {
  cachedToken = null;
}

export function detectSomaEnvironment(clientId: string): 'live' | 'hml' | 'custom' {
  const lower = clientId.trim().toLowerCase();
  if (lower.startsWith('soma_live_')) return 'live';
  if (lower.startsWith('soma_hml_') || lower.startsWith('soma_test_')) return 'hml';
  return 'custom';
}

export function getSomaConfig(): SomaConfig | null {
  const clientId = (process.env.SOMA_CLIENT_ID || '').trim();
  const clientSecret = (process.env.SOMA_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) return null;

  const rawBase = (process.env.SOMA_BASE_URL || SOMA_DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, '');

  try {
    const parsed = new URL(rawBase);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }

  const timeoutRaw = Number(process.env.SOMA_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw >= 1000 && timeoutRaw <= 60000
      ? timeoutRaw
      : DEFAULT_TIMEOUT_MS;

  return {
    clientId,
    clientSecret,
    baseUrl: rawBase,
    timeoutMs,
    environment: detectSomaEnvironment(clientId),
  };
}

/**
 * Diagnóstico seguro (sem expor segredos) para `/admin/parceiros`.
 */
export function getSomaEnvStatus(): SomaEnvStatus {
  const cfg = getSomaConfig();
  const hasClientId = Boolean((process.env.SOMA_CLIENT_ID || '').trim());
  const hasClientSecret = Boolean((process.env.SOMA_CLIENT_SECRET || '').trim());
  const hasWebhookSecret = Boolean((process.env.SOMA_WEBHOOK_SECRET || '').trim());
  const customBaseUrl = (process.env.SOMA_BASE_URL || '').trim();

  return {
    configured: Boolean(cfg),
    environment: cfg ? cfg.environment : 'unconfigured',
    baseUrl: cfg?.baseUrl || SOMA_DEFAULT_BASE_URL,
    webhookConfigured: hasWebhookSecret,
    webhookPath: '/api/webhooks/soma',
    items: [
      {
        key: 'SOMA_CLIENT_ID',
        label: 'Client ID OAuth2 (soma_live_...)',
        required: true,
        configured: hasClientId,
        hint: 'Gerado no Painel Soma BP2 em Gestão → Integração',
      },
      {
        key: 'SOMA_CLIENT_SECRET',
        label: 'Client Secret OAuth2 (soma_sk_...)',
        required: true,
        configured: hasClientSecret,
        hint: 'Exibido uma única vez na criação da credencial',
      },
      {
        key: 'SOMA_WEBHOOK_SECRET',
        label: 'Webhook Secret (validação HMAC-SHA256)',
        required: false,
        configured: hasWebhookSecret,
        hint: hasWebhookSecret
          ? 'Validação x-webhook-signature ativa'
          : 'Obtido no Painel Soma ou em GET /integracao/externo/webhook',
      },
      {
        key: 'SOMA_BASE_URL',
        label: 'URL base da API (opcional)',
        required: false,
        configured: Boolean(customBaseUrl),
        hint: customBaseUrl || `Padrão oficial: ${SOMA_DEFAULT_BASE_URL}`,
      },
    ],
  };
}

// ─── Helpers puros de formatação & validação ─────────────────────────────────

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function normalizeSomaCpf(raw: string | null | undefined): string {
  const digits = onlyDigits(raw);
  if (!digits) return '';
  if (digits.length > 11) return digits.slice(0, 11);
  return digits.padStart(11, '0');
}

export function normalizeSomaPhone(raw: string | null | undefined): string {
  let digits = onlyDigits(raw);
  if (digits.length >= 12 && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  return digits.slice(0, 11);
}

/**
 * Regra oficial Soma BP2 (Consulta Unificada): nome com apenas letras, espaços e apóstrofo entre letras.
 */
export function sanitizeSomaPersonName(raw: string | null | undefined): string {
  return String(raw || '')
    .replace(/[^A-Za-zÀ-ÖØ-öø-ÿ'\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Formata data para `DD/MM/AAAA` (padrão exigido em `cliNascimento` e aceito na consulta).
 */
export function formatSomaDateBR(raw: string | Date | null | undefined): string {
  if (!raw) return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    const iso = raw.toISOString().slice(0, 10);
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  const s = String(raw).trim();
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) return s;
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) {
    const iso = dt.toISOString().slice(0, 10);
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  }
  return '';
}

export function normalizeSomaSexo(raw: string | null | undefined): 'MASCULINO' | 'FEMININO' {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper.startsWith('F')) return 'FEMININO';
  return 'MASCULINO';
}

export function sanitizeSomaHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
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

/**
 * Classifica chave PIX para o formato oficial Soma BP2 (`CPF`, `TELEFONE`, `EMAIL`, `CHAVE_ALEATORIA`).
 */
export function resolveSomaPix(
  rawKey: string | null | undefined,
  fallbackCpf?: string | null
): { conTipoPix: Exclude<SomaTipoPix, 'AGENCIA_CONTA'>; conChavePix: string } | null {
  const trimmed = String(rawKey || '').trim();
  const candidate = trimmed || normalizeSomaCpf(fallbackCpf);
  if (!candidate) return null;

  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(candidate)) {
    return { conTipoPix: 'EMAIL', conChavePix: candidate.toLowerCase() };
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)) {
    return { conTipoPix: 'CHAVE_ALEATORIA', conChavePix: candidate.toLowerCase() };
  }

  const digits = onlyDigits(candidate);
  const looksLikePhone =
    candidate.startsWith('+') ||
    candidate.includes('(') ||
    (digits.length === 13 && digits.startsWith('55'));
  if (looksLikePhone) {
    const phone = normalizeSomaPhone(candidate);
    if (phone.length >= 10) {
      return { conTipoPix: 'TELEFONE', conChavePix: phone };
    }
  }

  if (digits.length === 11) {
    return { conTipoPix: 'CPF', conChavePix: digits };
  }
  if (digits.length === 10) {
    return { conTipoPix: 'TELEFONE', conChavePix: digits };
  }

  const cpf = normalizeSomaCpf(fallbackCpf);
  if (cpf.length === 11) {
    return { conTipoPix: 'CPF', conChavePix: cpf };
  }
  return null;
}

/**
 * Monta objeto `contaBancaria` respeitando as regras por bancarizadora da Soma BP2:
 *  - 321BANK exige `conTipoPix: 'AGENCIA_CONTA'` (com banco, agência e conta).
 *  - CELCOIN, UY3 e J17 aceitam PIX por chave (`CPF`, `TELEFONE`, `EMAIL`, `CHAVE_ALEATORIA`) ou `AGENCIA_CONTA`.
 */
export function buildSomaContaBancaria(input: {
  bancarizadora?: SomaBancarizadora | string | null;
  chavePix?: string | null;
  fallbackCpf?: string | null;
  tipoConta?: SomaTipoConta | null;
  codigoBanco?: string | number | null;
  agencia?: string | null;
  digitoAgencia?: string | null;
  conta?: string | null;
  digitoConta?: string | null;
}): SomaContaBancariaPayload {
  const bancaUpper = String(input.bancarizadora || '').trim().toUpperCase();
  const bancoNum = Number(onlyDigits(String(input.codigoBanco ?? '')));
  const hasBankId = Number.isInteger(bancoNum) && bancoNum > 0;
  const agenciaDigits = onlyDigits(input.agencia);

  let contaDigits = String(input.conta || '').trim();
  let digitoConta = String(input.digitoConta || '').trim();
  if (!digitoConta && contaDigits.includes('-')) {
    const [cPart, dPart] = contaDigits.split('-');
    contaDigits = onlyDigits(cPart);
    digitoConta = String(dPart || '').trim().slice(0, 2);
  } else {
    contaDigits = onlyDigits(contaDigits);
    digitoConta = digitoConta.replace(/[^0-9Xx]/g, '').slice(0, 2);
  }

  const hasAccountDetails = hasBankId && Boolean(agenciaDigits) && Boolean(contaDigits);

  // 321BANK aceita APENAS PIX AGENCIA_CONTA
  if (bancaUpper === '321BANK' || (!input.chavePix && hasAccountDetails)) {
    if (hasAccountDetails) {
      return {
        conTipoConta: input.tipoConta || 'CONTA_CORRENTE',
        conBancoId: bancoNum,
        conConta: contaDigits,
        conDigitoConta: digitoConta || '0',
        conAgencia: agenciaDigits,
        conDigitoAgencia: input.digitoAgencia ? onlyDigits(input.digitoAgencia).slice(0, 2) || null : null,
        conTipoPix: 'AGENCIA_CONTA',
        conChavePix: null,
      };
    }
  }

  // PIX por chave (padrão para CELCOIN, UY3 e J17)
  const pix = resolveSomaPix(input.chavePix, input.fallbackCpf);
  if (pix) {
    return {
      conTipoConta: hasAccountDetails ? input.tipoConta || 'CONTA_CORRENTE' : null,
      conBancoId: hasBankId ? bancoNum : null,
      conConta: contaDigits || null,
      conDigitoConta: digitoConta || null,
      conAgencia: agenciaDigits || null,
      conDigitoAgencia: input.digitoAgencia ? onlyDigits(input.digitoAgencia).slice(0, 2) || null : null,
      conTipoPix: pix.conTipoPix,
      conChavePix: pix.conChavePix,
    };
  }

  return {
    conTipoConta: null,
    conBancoId: null,
    conConta: null,
    conDigitoConta: null,
    conAgencia: null,
    conDigitoAgencia: null,
    conTipoPix: null,
    conChavePix: null,
  };
}

export function encodeSomaOptionId(params: {
  mode: 'jornada' | 'consulta';
  parentId: string;
  simId: string;
  bancarizadora: string;
}): string {
  const banca = params.bancarizadora.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return `soma:${params.mode}:${params.parentId}:${params.simId}:${banca}`;
}

export function parseSomaOptionId(externalOptionId: string): {
  mode: 'jornada' | 'consulta';
  parentId: string;
  simId: string;
  bancarizadora: string;
} | null {
  const parts = String(externalOptionId || '').trim().split(':');
  if (parts.length < 5 || parts[0] !== 'soma') return null;
  const mode = parts[1];
  if (mode !== 'jornada' && mode !== 'consulta') return null;
  const parentId = parts[2];
  const simId = parts[3];
  const bancarizadora = parts[4];
  if (!parentId || !simId || !bancarizadora) return null;
  return { mode, parentId, simId, bancarizadora };
}

/**
 * Resolve o código IBGE do município (7 dígitos) pelo CEP via ViaCEP (necessário em `endCidadeId`).
 */
export async function resolveIbgeCityCodeByCep(
  cepRaw: string | null | undefined,
  signal?: AbortSignal
): Promise<number | null> {
  const cep = onlyDigits(cepRaw).slice(0, 8);
  if (cep.length !== 8) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const res = await fetch(`https://viacep.com.br/ws/${cep}/json/`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Record<string, unknown>;
    if (data.erro) return null;
    const ibge = Number(onlyDigits(String(data.ibge ?? '')));
    return Number.isInteger(ibge) && ibge >= 1000000 ? ibge : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

// ─── Cliente HTTP OAuth2 Soma BP2 ────────────────────────────────────────────

function createCombinedSignal(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`Timeout após ${timeoutMs}ms`));
  }, timeoutMs);

  const onExternalAbort = () => controller.abort(externalSignal?.reason);

  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      controller.abort(externalSignal.reason);
      return { signal: controller.signal, cleanup: () => {} };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
    },
  };
}

async function parseSomaError(res: Response): Promise<SomaApiError> {
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    rawText = '';
  }

  if (!rawText) {
    return new SomaApiError(`HTTP ${res.status}`, res.status);
  }

  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (isRecord(parsed)) {
      const code =
        typeof parsed.code === 'string' && parsed.code.trim()
          ? parsed.code.trim()
          : typeof parsed.error === 'string' && parsed.error.trim()
            ? parsed.error.trim()
            : undefined;

      const detalhes = Array.isArray(parsed.detalhes)
        ? parsed.detalhes
            .filter(isRecord)
            .map(d => ({
              campo: typeof d.campo === 'string' ? d.campo : undefined,
              mensagem: typeof d.mensagem === 'string' ? d.mensagem : undefined,
            }))
        : undefined;

      const camposFaltantes = Array.isArray(parsed.camposFaltantes)
        ? parsed.camposFaltantes.filter((c): c is string => typeof c === 'string')
        : undefined;

      const baseMsg =
        (typeof parsed.message === 'string' && parsed.message.trim()) ||
        (typeof parsed.errorDescription === 'string' && parsed.errorDescription.trim()) ||
        (code && SOMA_BUSINESS_ERROR_CODES[code]) ||
        `HTTP ${res.status}`;

      const detalhesSuffix =
        detalhes && detalhes.length > 0
          ? ` (${detalhes
              .map(d => [d.campo, d.mensagem].filter(Boolean).join(': '))
              .filter(Boolean)
              .slice(0, 3)
              .join('; ')})`
          : camposFaltantes && camposFaltantes.length > 0
            ? ` (campos faltantes: ${camposFaltantes.slice(0, 4).join(', ')})`
            : '';

      return new SomaApiError(`${baseMsg}${detalhesSuffix}`.slice(0, 340), res.status, {
        code,
        detalhes,
        camposFaltantes,
        rawBody: parsed,
      });
    }
  } catch {
    // Plain text error
  }

  return new SomaApiError(rawText.slice(0, 260) || `HTTP ${res.status}`, res.status, {
    rawBody: rawText.slice(0, 400),
  });
}

async function getSomaAccessToken(
  cfg: SomaConfig,
  options: { signal?: AbortSignal; forceRefresh?: boolean } = {}
): Promise<string> {
  const cacheKey = `${cfg.baseUrl}|${cfg.clientId}`;
  const now = Date.now();

  // Reutilizar token em cache (renova 90s antes do vencimento de 15 min)
  if (
    !options.forceRefresh &&
    cachedToken &&
    cachedToken.cacheKey === cacheKey &&
    cachedToken.expiresAt > now + 90_000
  ) {
    return cachedToken.token;
  }

  const { signal: attemptSignal, cleanup } = createCombinedSignal(cfg.timeoutMs, options.signal);
  try {
    const res = await fetch(`${cfg.baseUrl}/auth/oauth/token`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        grantType: 'client_credentials',
        clientId: cfg.clientId,
        clientSecret: cfg.clientSecret,
      }),
      signal: attemptSignal,
      cache: 'no-store',
    });

    cleanup();

    if (!res.ok) {
      throw await parseSomaError(res);
    }

    const data = (await res.json()) as Partial<SomaTokenResponse>;
    if (!data.accessToken) {
      throw new SomaApiError('API Soma BP2 não retornou accessToken no OAuth2.', 401);
    }

    let expiresAt = now + 13 * 60 * 1000; // fallback seguro de 13 min
    if (data.accessExpiraEm) {
      const parsedExp = new Date(data.accessExpiraEm).getTime();
      if (Number.isFinite(parsedExp) && parsedExp > now) {
        expiresAt = parsedExp;
      }
    }

    cachedToken = { cacheKey, token: data.accessToken, expiresAt };
    return data.accessToken;
  } catch (err) {
    cleanup();
    if (err instanceof SomaApiError) throw err;
    throw new SomaApiError(
      err instanceof Error ? err.message.slice(0, 200) : 'Falha na autenticação OAuth2 com a Soma BP2.',
      502
    );
  }
}

async function somaRequest<T>(
  cfg: SomaConfig,
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    signal?: AbortSignal;
    retryOnTransient?: boolean;
  } = {}
): Promise<T> {
  const method = options.method ?? 'POST';
  const url = `${cfg.baseUrl}${path.startsWith('/') ? path : `/${path}`}`;

  const execOnce = async (token: string): Promise<T> => {
    const maxAttempts = options.retryOnTransient ? 2 : 1;
    let lastError: unknown;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (options.signal?.aborted) {
        throw new SomaApiError('Requisição cancelada por timeout.', 408);
      }

      const { signal: attemptSignal, cleanup } = createCombinedSignal(cfg.timeoutMs, options.signal);
      try {
        const res = await fetch(url, {
          method,
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
            ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: attemptSignal,
          cache: 'no-store',
        });

        cleanup();

        if (!res.ok) {
          const err = await parseSomaError(res);
          if (res.status >= 400 && res.status < 500) {
            throw err;
          }
          lastError = err;
          if (attempt < maxAttempts) continue;
          throw err;
        }

        const text = await res.text();
        if (!text.trim()) return {} as T;
        return JSON.parse(text) as T;
      } catch (err) {
        cleanup();
        if (err instanceof SomaApiError && err.status >= 400 && err.status < 500) {
          throw err;
        }
        if (options.signal?.aborted) {
          throw new SomaApiError('Timeout na comunicação com a Soma BP2.', 408);
        }
        lastError = err;
        if (attempt < maxAttempts) continue;
      }
    }

    if (lastError instanceof SomaApiError) throw lastError;
    throw new SomaApiError(
      lastError instanceof Error ? lastError.message.slice(0, 200) : 'Erro de comunicação com a Soma BP2.',
      502
    );
  };

  const token = await getSomaAccessToken(cfg, { signal: options.signal });
  try {
    return await execOnce(token);
  } catch (err) {
    // Renovação automática única em caso de token expirado (401)
    if (err instanceof SomaApiError && err.status === 401) {
      const refreshed = await getSomaAccessToken(cfg, {
        signal: options.signal,
        forceRefresh: true,
      });
      return execOnce(refreshed);
    }
    throw err;
  }
}

function requireSomaConfig(): SomaConfig {
  const cfg = getSomaConfig();
  if (!cfg) {
    throw new SomaApiError(
      'Integração Soma BP2 não configurada (defina SOMA_CLIENT_ID e SOMA_CLIENT_SECRET na Vercel).',
      503
    );
  }
  return cfg;
}

// ─── Endpoints Oficiais Soma BP2 v2.2.0 ──────────────────────────────────────

/** POST /v2/privado/externo/consultas-unificadas */
export async function startSomaUnifiedJourney(
  input: { cpf: string; nome: string; celular: string; dataNascimento?: string | null },
  signal?: AbortSignal
): Promise<SomaJornadaInitResponse> {
  const cfg = requireSomaConfig();
  const cpf = normalizeSomaCpf(input.cpf);
  const nome = sanitizeSomaPersonName(input.nome);
  const celular = normalizeSomaPhone(input.celular);
  const dataNascimento = formatSomaDateBR(input.dataNascimento);

  if (cpf.length !== 11 || nome.length < 3 || celular.length < 10) {
    throw new SomaApiError(
      'CPF (11 dígitos), nome completo e celular com DDD são obrigatórios na Soma BP2.',
      400
    );
  }

  return somaRequest<SomaJornadaInitResponse>(cfg, '/v2/privado/externo/consultas-unificadas', {
    method: 'POST',
    body: {
      cpf,
      nome,
      celular,
      ...(dataNascimento ? { dataNascimento } : {}),
    },
    signal,
  });
}

/** GET /v2/privado/externo/consultas-unificadas/{jornadaId} */
export async function getSomaUnifiedJourney(
  jornadaId: string,
  signal?: AbortSignal
): Promise<SomaJornadaDetailResponse> {
  const cfg = requireSomaConfig();
  return somaRequest<SomaJornadaDetailResponse>(
    cfg,
    `/v2/privado/externo/consultas-unificadas/${encodeURIComponent(jornadaId)}`,
    { method: 'GET', signal, retryOnTransient: true }
  );
}

/** POST /v2/privado/externo/consultas-unificadas/simulacoes */
export async function simulateSomaUnifiedJourney(
  input: {
    jornadaId: string;
    bancarizadora: SomaBancarizadora;
    tipoCalculo: SomaTipoCalculo;
    valor: number;
    parcelas?: number;
    comSeguro?: boolean;
    catRegraId?: number | null;
  },
  signal?: AbortSignal
): Promise<SomaSimulacao> {
  const cfg = requireSomaConfig();
  return somaRequest<SomaSimulacao>(cfg, '/v2/privado/externo/consultas-unificadas/simulacoes', {
    method: 'POST',
    body: {
      jornadaId: input.jornadaId,
      bancarizadora: input.bancarizadora,
      tipoCalculo: input.tipoCalculo,
      valor: Math.round(input.valor * 100) / 100,
      ...(input.parcelas && input.parcelas > 0 ? { parcelas: input.parcelas } : {}),
      comSeguro: input.comSeguro ?? true,
      ...(input.catRegraId !== undefined ? { catRegraId: input.catRegraId } : {}),
    },
    signal,
  });
}

/** POST /v2/privado/externo/consultas-unificadas/propostas */
export async function createSomaUnifiedProposal(
  input: { jornadaId: string; simulacaoId: string; contaBancariaId: string },
  signal?: AbortSignal
): Promise<SomaPropostaResponse> {
  const cfg = requireSomaConfig();
  return somaRequest<SomaPropostaResponse>(
    cfg,
    '/v2/privado/externo/consultas-unificadas/propostas',
    { method: 'POST', body: input, signal }
  );
}

/** POST /v2/privado/externo/consultas-unificadas/proxima-banca */
export async function exploreSomaNextBank(
  jornadaId: string,
  signal?: AbortSignal
): Promise<{ ok: boolean }> {
  const cfg = requireSomaConfig();
  return somaRequest<{ ok: boolean }>(
    cfg,
    '/v2/privado/externo/consultas-unificadas/proxima-banca',
    { method: 'POST', body: { jornadaId }, signal }
  );
}

/** POST /v2/privado/externo/consultas-unificadas/reprocessar-margem */
export async function reprocessSomaJourneyMargin(
  jornadaId: string,
  bancarizadora: SomaBancarizadora,
  signal?: AbortSignal
): Promise<{ ok: boolean }> {
  const cfg = requireSomaConfig();
  return somaRequest<{ ok: boolean }>(
    cfg,
    '/v2/privado/externo/consultas-unificadas/reprocessar-margem',
    { method: 'POST', body: { jornadaId, bancarizadora, modo: 'atualizar' }, signal }
  );
}

/** POST /v2/privado/externo/consultas-unificadas/gerar-nova-proposta */
export async function retrySomaJourneyProposal(
  jornadaId: string,
  bancarizadora: SomaBancarizadora,
  signal?: AbortSignal
): Promise<{ ok: boolean }> {
  const cfg = requireSomaConfig();
  return somaRequest<{ ok: boolean }>(
    cfg,
    '/v2/privado/externo/consultas-unificadas/gerar-nova-proposta',
    { method: 'POST', body: { jornadaId, bancarizadora }, signal }
  );
}

/** POST /v2/privado/externo/consultas (fluxo direto UY3 / CELCOIN) */
export async function createSomaDirectConsulta(
  input: {
    bancarizadora: SomaDirectBancarizadora;
    cpf: string;
    nome: string;
    celular: string;
    dataNascimento?: string | null;
  },
  signal?: AbortSignal
): Promise<SomaConsultaDirectResponse> {
  const cfg = requireSomaConfig();
  const dataNascimento = formatSomaDateBR(input.dataNascimento);
  return somaRequest<SomaConsultaDirectResponse>(cfg, '/v2/privado/externo/consultas', {
    method: 'POST',
    body: {
      bancarizadora: input.bancarizadora,
      cpf: normalizeSomaCpf(input.cpf),
      nome: sanitizeSomaPersonName(input.nome),
      celular: normalizeSomaPhone(input.celular),
      ...(dataNascimento ? { dataNascimento } : {}),
    },
    signal,
  });
}

/** POST /v2/privado/externo/simulacoes (fluxo direto por bancarizadora) */
export async function createSomaDirectSimulacao(
  input: {
    bancarizadora: SomaBancarizadora;
    consultaId: string;
    tipoCalculo: SomaTipoCalculo;
    valor: number;
    parcelas?: number;
    comSeguro?: boolean;
  },
  signal?: AbortSignal
): Promise<SomaSimulacao> {
  const cfg = requireSomaConfig();
  return somaRequest<SomaSimulacao>(cfg, '/v2/privado/externo/simulacoes', {
    method: 'POST',
    body: {
      bancarizadora: input.bancarizadora,
      consultaId: input.consultaId,
      tipoCalculo: input.tipoCalculo,
      valor: Math.round(input.valor * 100) / 100,
      ...(input.parcelas && input.parcelas > 0 ? { parcelas: input.parcelas } : {}),
      comSeguro: input.comSeguro ?? true,
    },
    signal,
  });
}

/** POST /v2/externo/clientes */
export async function saveSomaCustomer(
  payload: SomaSalvarClientePayload,
  signal?: AbortSignal
): Promise<SomaSalvarClienteResponse> {
  const cfg = requireSomaConfig();
  return somaRequest<SomaSalvarClienteResponse>(cfg, '/v2/externo/clientes', {
    method: 'POST',
    body: payload,
    signal,
  });
}

/** POST /v2/privado/externo/propostas (fluxo direto por bancarizadora) */
export async function createSomaDirectProposal(
  input: {
    bancarizadora: SomaBancarizadora;
    clienteId: string;
    consultaId: string;
    simulacaoId: string;
    contaBancariaId: string;
  },
  signal?: AbortSignal
): Promise<SomaPropostaResponse> {
  const cfg = requireSomaConfig();
  return somaRequest<SomaPropostaResponse>(cfg, '/v2/privado/externo/propostas', {
    method: 'POST',
    body: input,
    signal,
  });
}

/** GET /v2/privado/externo/propostas/{proId} */
export async function getSomaProposal(
  proId: string,
  signal?: AbortSignal
): Promise<SomaPropostaResponse> {
  const cfg = requireSomaConfig();
  return somaRequest<SomaPropostaResponse>(
    cfg,
    `/v2/privado/externo/propostas/${encodeURIComponent(proId)}`,
    { method: 'GET', signal, retryOnTransient: true }
  );
}

/** GET /v2/privado/externo/propostas/{proId}/documentos/{docId} */
export async function getSomaProposalDocumentUrl(
  proId: string,
  docId: string,
  signal?: AbortSignal
): Promise<{ url: string; expiraEm: string }> {
  const cfg = requireSomaConfig();
  return somaRequest<{ url: string; expiraEm: string }>(
    cfg,
    `/v2/privado/externo/propostas/${encodeURIComponent(proId)}/documentos/${encodeURIComponent(docId)}`,
    { method: 'GET', signal, retryOnTransient: true }
  );
}

/** POST /v2/privado/externo/propostas/cancelar */
export async function cancelSomaProposal(
  propostaId: string,
  motivoCancelamento: string,
  signal?: AbortSignal
): Promise<{ sucesso: boolean }> {
  const cfg = requireSomaConfig();
  return somaRequest<{ sucesso: boolean }>(cfg, '/v2/privado/externo/propostas/cancelar', {
    method: 'POST',
    body: {
      propostaId,
      motivoCancelamento: motivoCancelamento.trim() || 'Cancelado pela mesa Benavera',
    },
    signal,
  });
}

/** POST /v2/privado/externo/propostas/atualizar-conta */
export async function updateSomaProposalBankAccount(
  propostaId: string,
  contaBancaria: SomaContaBancariaPayload,
  signal?: AbortSignal
): Promise<{ sucesso: boolean }> {
  const cfg = requireSomaConfig();
  return somaRequest<{ sucesso: boolean }>(cfg, '/v2/privado/externo/propostas/atualizar-conta', {
    method: 'POST',
    body: { propostaId, contaBancaria },
    signal,
  });
}

/** GET /integracao/externo/webhook */
export async function getSomaWebhookConfig(
  signal?: AbortSignal
): Promise<SomaWebhookConfigResponse> {
  const cfg = requireSomaConfig();
  return somaRequest<SomaWebhookConfigResponse>(cfg, '/integracao/externo/webhook', {
    method: 'GET',
    signal,
    retryOnTransient: true,
  });
}

/** POST /integracao/externo/webhook */
export async function upsertSomaWebhookConfig(
  input: {
    url: string;
    eventos: string[];
    ativo: boolean;
    authTipo?: 'none' | 'bearer' | 'api_key' | 'basic';
    authToken?: string | null;
    authHeader?: string | null;
  },
  signal?: AbortSignal
): Promise<{ sucesso: boolean }> {
  const cfg = requireSomaConfig();
  return somaRequest<{ sucesso: boolean }>(cfg, '/integracao/externo/webhook', {
    method: 'POST',
    body: {
      url: input.url,
      authTipo: input.authTipo ?? 'none',
      authToken: input.authToken ?? null,
      authHeader: input.authHeader ?? null,
      eventos: input.eventos,
      ativo: input.ativo,
    },
    signal,
  });
}

/**
 * Testa a credencial OAuth2 da Soma BP2 e lê a configuração atual de webhook em 1 clique.
 */
export async function testSomaConnection(): Promise<{
  ok: boolean;
  environment: SomaEnvStatus['environment'];
  baseUrl: string;
  latencyMs: number;
  webhookActive?: boolean;
  webhookUrl?: string | null;
  webhookSecretConfiguredOnSoma?: boolean;
  error?: string;
}> {
  const cfg = getSomaConfig();
  if (!cfg) {
    return {
      ok: false,
      environment: 'unconfigured',
      baseUrl: SOMA_DEFAULT_BASE_URL,
      latencyMs: 0,
      error: 'SOMA_CLIENT_ID e SOMA_CLIENT_SECRET não configurados na Vercel.',
    };
  }

  const startedAt = Date.now();
  try {
    // Valida OAuth2 + GET /integracao/externo/webhook
    const wh = await getSomaWebhookConfig();
    return {
      ok: true,
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      latencyMs: Date.now() - startedAt,
      webhookActive: Boolean(wh.ativo),
      webhookUrl: wh.url ?? null,
      webhookSecretConfiguredOnSoma: Boolean(wh.secret),
    };
  } catch (err) {
    return {
      ok: false,
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : 'Erro ao conectar na API Soma BP2.',
    };
  }
}

// ─── Conversão de Simulações & Orquestração de Banco Benavera ────────────────

export function mapSomaSimulacoesToHubOffers(
  simulacoes: SomaSimulacao[],
  ctx: { mode: 'jornada' | 'consulta'; parentId: string; entrada?: number }
): HubOffer[] {
  return simulacoes
    .filter(s => s.simId && s.simPrazo > 0 && s.simValorParcela > 0)
    .map(s => {
      const valorFinanciado =
        s.simValorLiquido > 0 ? s.simValorLiquido : s.simValorParcela * s.simPrazo;
      const valorTotal =
        s.simValorDivida && s.simValorDivida > 0
          ? s.simValorDivida
          : Math.round(s.simValorParcela * s.simPrazo * 100) / 100;

      const cetAnual =
        typeof s.simCetMensal === 'number' && s.simCetMensal > 0
          ? Math.round(((Math.pow(1 + s.simCetMensal / 100, 12) - 1) * 100) * 100) / 100
          : undefined;

      return {
        externalOptionId: encodeSomaOptionId({
          mode: ctx.mode,
          parentId: ctx.parentId,
          simId: s.simId,
          bancarizadora: s.simBancarizadora,
        }),
        parcelas: s.simPrazo,
        valorParcela: Math.round(s.simValorParcela * 100) / 100,
        entrada: Math.round((ctx.entrada || 0) * 100) / 100,
        valorFinanciado: Math.round(valorFinanciado * 100) / 100,
        valorTotal: Math.round(valorTotal * 100) / 100,
        taxaMensal:
          typeof s.simTaxaMensal === 'number' && s.simTaxaMensal > 0 ? s.simTaxaMensal : undefined,
        cetAnual,
        validadeHoras: 12,
      };
    });
}

async function resolveSomaPartnerId(): Promise<string | null> {
  const rows = await sql`
    SELECT id FROM financial_partners WHERE api_slug = 'soma' LIMIT 1
  `;
  return rows[0] ? String(rows[0].id) : null;
}

export async function resolveSomaAttemptByApplication(applicationId: string): Promise<{
  attemptId: string;
  partnerId: string;
  externalId: string | null;
  transactionId: string | null;
  externalStatus: string | null;
  externalStep: string | null;
  resposta: Record<string, unknown>;
} | null> {
  const rows = await sql`
    SELECT
      fa.id AS attempt_id,
      fa.partner_id,
      fa.external_id,
      fa.external_transaction_id,
      fa.external_status,
      fa.external_step,
      fa.resposta
    FROM funding_attempts fa
    JOIN financial_partners fp ON fp.id = fa.partner_id
    WHERE fa.application_id = ${applicationId}::uuid
      AND fp.api_slug = 'soma'
    ORDER BY
      (fa.external_transaction_id IS NOT NULL) DESC,
      fa.updated_at DESC NULLS LAST,
      fa.submitted_at DESC
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) return null;

  return {
    attemptId: String(row.attempt_id),
    partnerId: String(row.partner_id),
    externalId: row.external_id ? String(row.external_id) : null,
    transactionId: row.external_transaction_id ? String(row.external_transaction_id) : null,
    externalStatus: row.external_status ? String(row.external_status) : null,
    externalStep: row.external_step ? String(row.external_step) : null,
    resposta: isRecord(row.resposta) ? row.resposta : {},
  };
}

async function ensureSomaAttempt(
  applicationId: string,
  valorSolicitado: number
): Promise<{ attemptId: string; partnerId: string; existingResposta: Record<string, unknown> }> {
  const existing = await resolveSomaAttemptByApplication(applicationId);
  if (existing) {
    return {
      attemptId: existing.attemptId,
      partnerId: existing.partnerId,
      existingResposta: existing.resposta,
    };
  }

  const partnerId = await resolveSomaPartnerId();
  if (!partnerId) {
    throw new SomaApiError('Parceiro Soma BP2 não cadastrado em financial_partners.', 404);
  }

  const inserted = await sql`
    INSERT INTO funding_attempts (application_id, partner_id, status, valor_solicitado, submitted_at)
    VALUES (${applicationId}::uuid, ${partnerId}::uuid, 'PENDING', ${valorSolicitado}, NOW())
    RETURNING id
  `;

  return {
    attemptId: String(inserted[0].id),
    partnerId,
    existingResposta: {},
  };
}

interface LoadedApplicationForSoma {
  id: string;
  protocol: string;
  valorFinanciado: number;
  entrada: number;
  stage2Data: Record<string, unknown>;
  patient: {
    nome: string;
    cpf: string;
    email: string;
    celular: string;
    dataNascimento: string;
    nomeMae: string;
    sexo: 'MASCULINO' | 'FEMININO';
    estadoCivil: SomaEstadoCivil;
    profissao: string;
    nacionalidade: string;
    rgNumero: string;
    cep: string;
    logradouro: string;
    numero: string;
    complemento: string;
    bairro: string;
    cidade: string;
    estado: string;
    chavePix: string;
    bancoNome: string;
    bancoAgencia: string;
    bancoConta: string;
  };
}

async function loadApplicationForSoma(where: {
  applicationId?: string;
  protocol?: string;
}): Promise<LoadedApplicationForSoma | null> {
  const rows = where.applicationId
    ? await sql`
        SELECT
          a.id, a.protocol, a.valor_financiado, a.entrada, a.stage2_data,
          p.nome, p.cpf, p.email, p.celular, p.telefone, p.data_nascimento,
          p.nome_mae, p.sexo, p.estado_civil, p.profissao, p.nacionalidade,
          p.rg_numero, p.cep, p.logradouro, p.numero, p.complemento,
          p.bairro, p.cidade, p.estado
        FROM applications a
        JOIN patients p ON p.id = a.patient_id
        WHERE a.id = ${where.applicationId}::uuid
        LIMIT 1
      `
    : await sql`
        SELECT
          a.id, a.protocol, a.valor_financiado, a.entrada, a.stage2_data,
          p.nome, p.cpf, p.email, p.celular, p.telefone, p.data_nascimento,
          p.nome_mae, p.sexo, p.estado_civil, p.profissao, p.nacionalidade,
          p.rg_numero, p.cep, p.logradouro, p.numero, p.complemento,
          p.bairro, p.cidade, p.estado
        FROM applications a
        JOIN patients p ON p.id = a.patient_id
        WHERE a.protocol = ${where.protocol || ''}
        LIMIT 1
      `;

  const row = rows[0];
  if (!row) return null;

  const s2 = isRecord(row.stage2_data) ? row.stage2_data : {};
  const str = (primary: unknown, fallback: unknown) => String(primary ?? fallback ?? '').trim();

  return {
    id: String(row.id),
    protocol: String(row.protocol),
    valorFinanciado: Number(row.valor_financiado ?? 0),
    entrada: Number(row.entrada ?? 0),
    stage2Data: s2,
    patient: {
      nome: sanitizeSomaPersonName(str(s2.nome, row.nome)),
      cpf: normalizeSomaCpf(str(s2.cpfCnpj, row.cpf)),
      email: str(s2.email, row.email).toLowerCase(),
      celular: normalizeSomaPhone(str(s2.celular, row.celular || row.telefone)),
      dataNascimento: formatSomaDateBR((s2.dataNascimento ?? row.data_nascimento) as string | Date | null),
      nomeMae: sanitizeSomaPersonName(str(s2.nomeMae, row.nome_mae)),
      sexo: normalizeSomaSexo(str(s2.sexo, row.sexo)),
      estadoCivil: normalizeSomaEstadoCivil(str(s2.estadoCivil, row.estado_civil)),
      profissao: str(s2.profissao, row.profissao) || 'Trabalhador CLT',
      nacionalidade: str(s2.nacionalidade, row.nacionalidade) || 'Brasileira',
      rgNumero: str(s2.rgNumero, row.rg_numero),
      cep: onlyDigits(str(s2.cep, row.cep)).slice(0, 8),
      logradouro: str(s2.logradouro, row.logradouro),
      numero: str(s2.numero, row.numero),
      complemento: str(s2.complemento, row.complemento),
      bairro: str(s2.bairro, row.bairro),
      cidade: str(s2.cidade, row.cidade),
      estado: str(s2.estado, row.estado).toUpperCase().slice(0, 2),
      chavePix: str(s2.chavePix, ''),
      bancoNome: str(s2.bancoNome, ''),
      bancoAgencia: str(s2.bancoAgencia, ''),
      bancoConta: str(s2.bancoConta, ''),
    },
  };
}

async function persistSomaOffersForApplication(params: {
  applicationId: string;
  partnerId: string;
  attemptId: string;
  offers: HubOffer[];
  createdByUserId?: string | null;
}): Promise<number> {
  if (params.offers.length === 0) return 0;

  await sql`
    UPDATE proposals
    SET ativa = false
    WHERE application_id = ${params.applicationId}::uuid
      AND funding_attempt_id = ${params.attemptId}::uuid
      AND selecionada = false
  `;

  let inserted = 0;
  for (const offer of params.offers) {
    const validadeAt = new Date(Date.now() + (offer.validadeHoras || 12) * 3600 * 1000).toISOString();
    await sql`
      INSERT INTO proposals (
        application_id, partner_id, funding_attempt_id,
        valor_financiado, entrada, parcelas, valor_parcela,
        taxa_mensal, cet_anual, valor_total, validade,
        external_option_id, ativa, created_by
      ) VALUES (
        ${params.applicationId}::uuid, ${params.partnerId}::uuid, ${params.attemptId}::uuid,
        ${offer.valorFinanciado}, ${offer.entrada}, ${offer.parcelas}, ${offer.valorParcela},
        ${offer.taxaMensal ?? null}, ${offer.cetAnual ?? null}, ${offer.valorTotal}, ${validadeAt},
        ${offer.externalOptionId}, true, ${params.createdByUserId || null}
      )
    `;
    inserted++;
  }
  return inserted;
}

// ─── Operações de Backoffice (Admin) ─────────────────────────────────────────

/**
 * Inicia (ou reaproveita) a Consulta Unificada Soma BP2 (CELCOIN → J17 → UY3 → 321BANK).
 */
export async function startSomaJourneyForApplication(
  applicationId: string
): Promise<{
  attemptId: string;
  jornada: SomaJornadaInitResponse;
  detail: SomaJornadaDetailResponse | null;
}> {
  const app = await loadApplicationForSoma({ applicationId });
  if (!app) throw new SomaApiError('Solicitação não encontrada.', 404);

  const startedAt = Date.now();
  const { attemptId, partnerId, existingResposta } = await ensureSomaAttempt(
    applicationId,
    app.valorFinanciado
  );

  const jornada = await startSomaUnifiedJourney({
    cpf: app.patient.cpf,
    nome: app.patient.nome,
    celular: app.patient.celular,
    dataNascimento: app.patient.dataNascimento,
  });

  // Busca detalhe completo imediatamente (especialmente útil se reaproveitada=true)
  const detail = await getSomaUnifiedJourney(jornada.jornadaId).catch(() => null);
  const effectiveStatusId = detail?.statusId ?? jornada.statusId;
  const effectiveStatusNome = detail?.statusNome ?? jornada.statusNome;
  const meta = getSomaJornadaStatusMeta(effectiveStatusId, effectiveStatusNome);

  const simulacoes = detail?.simulacoes ?? [];
  if (simulacoes.length > 0) {
    const offers = mapSomaSimulacoesToHubOffers(simulacoes, {
      mode: 'jornada',
      parentId: jornada.jornadaId,
      entrada: app.entrada,
    });
    await persistSomaOffersForApplication({ applicationId, partnerId, attemptId, offers });
  }

  const mergedResposta = {
    ...existingResposta,
    mode: 'jornada',
    jornadaId: jornada.jornadaId,
    jornada: detail ?? jornada,
    updatedAt: new Date().toISOString(),
  };

  await sql`
    UPDATE funding_attempts
    SET
      external_id = ${jornada.jornadaId},
      status = ${effectiveStatusId === 2 ? 'PRE_APPROVED' : effectiveStatusId === 5 ? 'REJECTED' : 'PENDING'},
      external_status = ${effectiveStatusNome},
      external_step = ${meta.step},
      resposta = ${JSON.stringify(mergedResposta)}::jsonb,
      motivo = ${effectiveStatusId === 7 ? 'Aguardando assinatura do termo de aceite Soma BP2 pelo cliente.' : null},
      response_time_ms = ${Date.now() - startedAt},
      updated_at = NOW()
    WHERE id = ${attemptId}::uuid
  `;

  return { attemptId, jornada, detail };
}

/**
 * Atualiza o estado da Consulta Unificada Soma BP2 sob demanda (GET /consultas-unificadas/{jornadaId}).
 */
export async function refreshSomaJourneyForApplication(
  applicationId: string,
  createdByUserId?: string | null
): Promise<{ detail: SomaJornadaDetailResponse; offersInserted: number }> {
  const attempt = await resolveSomaAttemptByApplication(applicationId);
  const jornadaId =
    (typeof attempt?.resposta?.jornadaId === 'string' && attempt.resposta.jornadaId) ||
    attempt?.externalId ||
    null;

  if (!attempt || !jornadaId) {
    throw new SomaApiError('Nenhuma Consulta Unificada Soma BP2 iniciada nesta solicitação.', 400);
  }

  const app = await loadApplicationForSoma({ applicationId });
  const detail = await getSomaUnifiedJourney(jornadaId);
  const meta = getSomaJornadaStatusMeta(detail.statusId, detail.statusNome);

  let offersInserted = 0;
  if (detail.simulacoes && detail.simulacoes.length > 0) {
    const offers = mapSomaSimulacoesToHubOffers(detail.simulacoes, {
      mode: 'jornada',
      parentId: jornadaId,
      entrada: app?.entrada ?? 0,
    });
    offersInserted = await persistSomaOffersForApplication({
      applicationId,
      partnerId: attempt.partnerId,
      attemptId: attempt.attemptId,
      offers,
      createdByUserId,
    });
  }

  const mergedResposta = {
    ...attempt.resposta,
    mode: 'jornada',
    jornadaId,
    jornada: detail,
    updatedAt: new Date().toISOString(),
  };

  await sql`
    UPDATE funding_attempts
    SET
      status = ${detail.statusId === 2 ? 'PRE_APPROVED' : detail.statusId === 5 ? 'REJECTED' : detail.statusId === 4 ? 'APPROVED' : 'PENDING'},
      external_status = ${detail.statusNome},
      external_step = ${meta.step},
      resposta = ${JSON.stringify(mergedResposta)}::jsonb,
      responded_at = COALESCE(responded_at, NOW()),
      updated_at = NOW()
    WHERE id = ${attempt.attemptId}::uuid
  `;

  return { detail, offersInserted };
}

/**
 * Executa simulação dentro da Consulta Unificada Soma BP2 e grava a proposta em `proposals`.
 */
export async function simulateSomaForApplication(
  applicationId: string,
  input: {
    bancarizadora?: SomaBancarizadora;
    tipoCalculo?: SomaTipoCalculo;
    valor?: number;
    parcelas?: number;
    comSeguro?: boolean;
    createdByUserId?: string | null;
  } = {}
): Promise<{ simulacao: SomaSimulacao; offersInserted: number }> {
  const attempt = await resolveSomaAttemptByApplication(applicationId);
  const app = await loadApplicationForSoma({ applicationId });
  if (!attempt || !app) {
    throw new SomaApiError('Inicie a Consulta Unificada Soma BP2 antes de simular.', 400);
  }

  const jornadaObj = isRecord(attempt.resposta.jornada)
    ? (attempt.resposta.jornada as unknown as SomaJornadaDetailResponse)
    : null;
  const jornadaId =
    (typeof attempt.resposta.jornadaId === 'string' && attempt.resposta.jornadaId) ||
    attempt.externalId ||
    null;

  if (!jornadaId) {
    throw new SomaApiError('ID da jornada Soma BP2 não encontrado.', 400);
  }

  const detail = jornadaObj?.bancaElegivel ? jornadaObj : await getSomaUnifiedJourney(jornadaId);
  const bancarizadora = input.bancarizadora || detail.bancaElegivel;
  if (!bancarizadora) {
    throw new SomaApiError(
      'Ainda não há bancarizadora elegível nesta jornada Soma BP2 (aguarde o aceite/margem).',
      400
    );
  }

  const tipoCalculo: SomaTipoCalculo = input.tipoCalculo || 'VALOR_PARCELA';
  const defaultVal =
    tipoCalculo === 'VALOR_PARCELA'
      ? Number(detail.margemDisponivel || 0)
      : Number(app.valorFinanciado || 0);
  const valor = input.valor && input.valor > 0 ? input.valor : defaultVal;

  if (!Number.isFinite(valor) || valor <= 0) {
    throw new SomaApiError('Informe um valor válido maior que zero para simular na Soma BP2.', 400);
  }

  const simulacao = await simulateSomaUnifiedJourney({
    jornadaId,
    bancarizadora,
    tipoCalculo,
    valor,
    parcelas: input.parcelas,
    comSeguro: input.comSeguro ?? true,
  });

  const existingSims = Array.isArray(detail.simulacoes) ? detail.simulacoes : [];
  const nextSims = [simulacao, ...existingSims.filter(s => s.simId !== simulacao.simId)];

  const offers = mapSomaSimulacoesToHubOffers(nextSims, {
    mode: 'jornada',
    parentId: jornadaId,
    entrada: app.entrada,
  });
  const offersInserted = await persistSomaOffersForApplication({
    applicationId,
    partnerId: attempt.partnerId,
    attemptId: attempt.attemptId,
    offers,
    createdByUserId: input.createdByUserId,
  });

  const mergedResposta = {
    ...attempt.resposta,
    jornadaId,
    jornada: { ...detail, simulacoes: nextSims },
    lastSimulation: simulacao,
    updatedAt: new Date().toISOString(),
  };

  await sql`
    UPDATE funding_attempts
    SET
      status = 'PRE_APPROVED',
      external_step = 'SIMULACAO_PRONTA',
      resposta = ${JSON.stringify(mergedResposta)}::jsonb,
      updated_at = NOW()
    WHERE id = ${attempt.attemptId}::uuid
  `;

  return { simulacao, offersInserted };
}

/**
 * Salva cliente/endereço/conta (`POST /v2/externo/clientes`) e efetiva a proposta na Soma BP2.
 */
export async function createSomaProposalForApplication(
  applicationId: string,
  input: {
    simulacaoId: string;
    bancarizadora?: SomaBancarizadora | string;
    jornadaId?: string;
    consultaId?: string;
    chavePix?: string;
    codigoBanco?: string;
    agencia?: string;
    conta?: string;
    digitoConta?: string;
    tipoConta?: SomaTipoConta;
  }
): Promise<{ proposta: SomaPropostaResponse; signingUrl: string | null }> {
  const app = await loadApplicationForSoma({ applicationId });
  if (!app) throw new SomaApiError('Solicitação não encontrada.', 404);

  const attempt = await resolveSomaAttemptByApplication(applicationId);
  if (!attempt) {
    throw new SomaApiError('Nenhuma consulta Soma BP2 localizada nesta solicitação.', 400);
  }

  const jornadaId =
    input.jornadaId ||
    (typeof attempt.resposta.jornadaId === 'string' ? attempt.resposta.jornadaId : attempt.externalId);

  if (!app.patient.dataNascimento || !app.patient.nomeMae || !app.patient.email) {
    throw new SomaApiError(
      'Data de nascimento, nome da mãe e e-mail do cliente são obrigatórios para cadastrar a proposta na Soma BP2.',
      400
    );
  }

  const endEstadoId = resolveIbgeUfCode(app.patient.estado);
  const endCidadeId = await resolveIbgeCityCodeByCep(app.patient.cep);

  const contaBancaria = buildSomaContaBancaria({
    bancarizadora: input.bancarizadora,
    chavePix: input.chavePix || app.patient.chavePix,
    fallbackCpf: app.patient.cpf,
    tipoConta: input.tipoConta,
    codigoBanco: input.codigoBanco || app.patient.bancoNome,
    agencia: input.agencia || app.patient.bancoAgencia,
    conta: input.conta || app.patient.bancoConta,
    digitoConta: input.digitoConta,
  });

  if (!contaBancaria.conTipoPix && !contaBancaria.conBancoId) {
    throw new SomaApiError(
      'Informe uma chave PIX ou dados bancários válidos para receber o crédito na Soma BP2.',
      400
    );
  }

  const customerPayload: SomaSalvarClientePayload = {
    cliente: {
      cliCpf: app.patient.cpf,
      cliNome: app.patient.nome,
      cliNascimento: app.patient.dataNascimento,
      cliNomeMae: app.patient.nomeMae,
      cliProfissao: app.patient.profissao,
      cliNacionalidade: app.patient.nacionalidade,
      cliSexo: app.patient.sexo,
      cliEstadoCivil: app.patient.estadoCivil,
      cliPoliticamenteExposta: false,
      cliEmail: app.patient.email,
      cliCelular: app.patient.celular,
      ...(app.patient.rgNumero
        ? { complementaresJ17: { documentoNumero: app.patient.rgNumero } }
        : {}),
    },
    ...(endEstadoId && endCidadeId && app.patient.cep && app.patient.logradouro
      ? {
          endereco: {
            endCep: app.patient.cep,
            endRua: app.patient.logradouro,
            endNumero: app.patient.numero || 'S/N',
            endBairro: app.patient.bairro || 'Centro',
            endComplemento: app.patient.complemento || null,
            endCidadeId,
            endEstadoId,
          },
        }
      : {}),
    contaBancaria,
  };

  const savedCustomer = await saveSomaCustomer(customerPayload);
  if (!savedCustomer.contaBancariaId) {
    throw new SomaApiError('Soma BP2 não retornou contaBancariaId ao salvar o cliente.', 422);
  }

  const proposta = jornadaId
    ? await createSomaUnifiedProposal({
        jornadaId,
        simulacaoId: input.simulacaoId,
        contaBancariaId: savedCustomer.contaBancariaId,
      })
    : await createSomaDirectProposal({
        bancarizadora: (input.bancarizadora as SomaBancarizadora) || 'UY3',
        clienteId: savedCustomer.clienteId,
        consultaId: input.consultaId || '',
        simulacaoId: input.simulacaoId,
        contaBancariaId: savedCustomer.contaBancariaId,
      });

  const proId = proposta.proId || input.simulacaoId;
  const signingUrl = sanitizeSomaHttpsUrl(proposta.proLinkAssinatura);
  const meta = getSomaPropostaStatusMeta(proposta.proStatusNome, {
    proIntegradaEm: proposta.proIntegradaEm,
    proCanceladaEm: proposta.proCanceladaEm,
  });

  const mergedResposta = {
    ...attempt.resposta,
    clienteId: savedCustomer.clienteId,
    contaBancariaId: savedCustomer.contaBancariaId,
    proposta,
    updatedAt: new Date().toISOString(),
  };

  await sql`
    UPDATE funding_attempts
    SET
      external_transaction_id = ${proId},
      external_status = ${proposta.proStatusNome},
      external_step = ${signingUrl ? 'ASSINATURA_DISPONIVEL' : meta.step},
      resposta = ${JSON.stringify(mergedResposta)}::jsonb,
      updated_at = NOW()
    WHERE id = ${attempt.attemptId}::uuid
  `;

  if (signingUrl) {
    await sql`
      UPDATE applications
      SET
        contract_url = ${signingUrl},
        contract_provider = 'Soma BP2',
        contract_id = ${proId},
        contract_status = CASE
          WHEN contract_status = 'SIGNED' THEN contract_status
          ELSE 'SENT'::contract_status
        END,
        updated_at = NOW()
      WHERE id = ${applicationId}::uuid
    `;
  }

  return { proposta, signingUrl };
}

// ─── PartnerAdapter (Hub Multi-Financeiras Benavera) ─────────────────────────

export const somaAdapter: PartnerAdapter = {
  slug: 'soma',

  isConfigured(): boolean {
    return getSomaConfig() !== null;
  },

  async quote(applicant: HubApplicant, signal: AbortSignal): Promise<QuoteResult> {
    const cfg = getSomaConfig();
    if (!cfg) {
      return {
        status: 'ERROR',
        offers: [],
        motivo: 'Integração Soma BP2 não configurada (SOMA_CLIENT_ID / SOMA_CLIENT_SECRET pendentes).',
        raw: { error: 'NOT_CONFIGURED' },
      };
    }

    if (applicant.creditModality === 'CREDITO_PESSOAL_CONTA_LUZ') {
      return {
        status: 'REJECTED',
        offers: [],
        motivo: 'Soma BP2 atua em Crédito Consignado Privado (CLT).',
        raw: { skippedByModality: applicant.creditModality },
      };
    }

    try {
      const init = await startSomaUnifiedJourney(
        {
          cpf: applicant.patient.cpf,
          nome: applicant.patient.nome,
          celular: applicant.patient.celular,
          dataNascimento: applicant.patient.dataNascimento,
        },
        signal
      );

      // Se a jornada já foi reaproveitada (cliente já aceitou termo), busca o detalhe para ver simulações
      const detail =
        init.reaproveitada || init.statusId === 2
          ? await getSomaUnifiedJourney(init.jornadaId, signal).catch(() => null)
          : null;

      const statusId = detail?.statusId ?? init.statusId;
      const statusNome = detail?.statusNome ?? init.statusNome;

      // Caso elegível: se ainda não tem simulações, dispara 1 simulação padrão com a margem disponível!
      let simulacoes = detail?.simulacoes ?? [];
      if (
        statusId === 2 &&
        simulacoes.length === 0 &&
        detail?.bancaElegivel &&
        detail?.margemDisponivel &&
        detail.margemDisponivel > 0 &&
        detail.acoes?.includes('SIMULAR')
      ) {
        try {
          const sim = await simulateSomaUnifiedJourney(
            {
              jornadaId: init.jornadaId,
              bancarizadora: detail.bancaElegivel,
              tipoCalculo: 'VALOR_PARCELA',
              valor: detail.margemDisponivel,
              comSeguro: true,
            },
            signal
          );
          simulacoes = [sim];
        } catch {
          // Mantém o retorno da jornada mesmo se a simulação automática falhar
        }
      }

      if (simulacoes.length > 0) {
        const offers = mapSomaSimulacoesToHubOffers(simulacoes, {
          mode: 'jornada',
          parentId: init.jornadaId,
          entrada: applicant.entrada,
        });
        return {
          status: 'OFFERS',
          externalId: init.jornadaId,
          offers,
          raw: {
            mode: 'jornada',
            jornadaId: init.jornadaId,
            jornada: detail ? { ...detail, simulacoes } : init,
          },
        };
      }

      if (statusId === 5) {
        return {
          status: 'REJECTED',
          externalId: init.jornadaId,
          offers: [],
          motivo: 'Nenhuma bancarizadora aprovou margem na Consulta Unificada Soma BP2.',
          raw: { mode: 'jornada', jornadaId: init.jornadaId, jornada: detail ?? init },
        };
      }

      return {
        status: 'ERROR',
        externalId: init.jornadaId,
        offers: [],
        motivo:
          statusId === 7 && init.linkAceite
            ? 'Aguardando assinatura do Termo de Aceite Soma BP2 pelo cliente (link gerado no Painel Soma).'
            : `Jornada Soma BP2 em andamento (${statusNome}) — resultado será entregue via webhook.`,
        raw: {
          mode: 'jornada',
          jornadaId: init.jornadaId,
          jornada: detail ?? init,
        },
      };
    } catch (err) {
      if (err instanceof SomaApiError) {
        const isDefinitiveBlock =
          err.code === 'NAO_PERTURBE_CPF' || err.code === 'NAO_PERTURBE_TELEFONE';
        return {
          status: isDefinitiveBlock ? 'REJECTED' : 'ERROR',
          offers: [],
          motivo: err.message,
          raw: { code: err.code, message: err.message, status: err.status },
        };
      }
      const msg = err instanceof Error ? err.message : 'Erro desconhecido na Soma BP2.';
      return {
        status: 'ERROR',
        offers: [],
        motivo: msg.slice(0, 200),
        raw: { error: msg.slice(0, 200) },
      };
    }
  },

  async authorize(externalOptionId: string, orderId: string): Promise<AuthorizeResult> {
    const parsed = parseSomaOptionId(externalOptionId);
    if (!parsed) {
      throw new SomaApiError(`externalOptionId inválido para Soma BP2: ${externalOptionId}`, 400);
    }

    const app = await loadApplicationForSoma({ protocol: orderId });
    if (!app) {
      throw new SomaApiError(`Solicitação ${orderId} não localizada.`, 404);
    }

    const created = await createSomaProposalForApplication(app.id, {
      simulacaoId: parsed.simId,
      bancarizadora: parsed.bancarizadora,
      jornadaId: parsed.mode === 'jornada' ? parsed.parentId : undefined,
      consultaId: parsed.mode === 'consulta' ? parsed.parentId : undefined,
    });

    const proId = created.proposta.proId || parsed.simId;
    return {
      externalTransactionId: proId,
      redirectUrl: created.signingUrl || undefined,
      raw: {
        proId,
        status: created.proposta.proStatusNome,
        bancarizadora: created.proposta.proBancarizadora,
        linkAssinatura: created.signingUrl,
      },
    };
  },

  async getStatus(externalTransactionId: string): Promise<PartnerStatus> {
    const proposta = await getSomaProposal(externalTransactionId);
    const meta = getSomaPropostaStatusMeta(proposta.proStatusNome, {
      proIntegradaEm: proposta.proIntegradaEm,
      proCanceladaEm: proposta.proCanceladaEm,
    });
    const signingUrl = sanitizeSomaHttpsUrl(proposta.proLinkAssinatura);

    return {
      normalized: meta.normalized,
      externalStatus: proposta.proStatusNome || meta.label,
      step: signingUrl && meta.normalized === 'IN_PROGRESS' ? 'ASSINATURA_DISPONIVEL' : meta.step,
      raw: {
        proId: proposta.proId,
        proBancarizadora: proposta.proBancarizadora,
        proStatusId: proposta.proStatusId,
        proStatusNome: proposta.proStatusNome,
        proValorLiquido: proposta.proValorLiquido,
        proLinkAssinatura: signingUrl,
        proMotivoCancelamento: proposta.proMotivoCancelamento,
        proCanceladaEm: proposta.proCanceladaEm,
        proIntegradaEm: proposta.proIntegradaEm,
        isDisbursed: Boolean(meta.isDisbursed),
      },
    };
  },

  async cancel(externalTransactionId: string): Promise<void> {
    await cancelSomaProposal(externalTransactionId, 'Cancelado pela plataforma Benavera');
  },
};
