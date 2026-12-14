// src/lib/partners/presenca.ts
// Conector oficial da API do Presença Bank para o Hub multi-financeiras Benavera.
//
// Autenticação oficial (Portal Presença):
//   Header HTTP `X-Bank-API: pbk_<ambiente>_<keyId>_<segredo>` em TODAS as requisições.
//
// Variáveis de ambiente:
//   PRESENCA_API_KEY         (obrigatória) Chave de API gerada no Portal Presença (pbk_live_... ou pbk_hml_...)
//   PRESENCA_BASE_URL        (opcional)    Padrão: https://presenca-bank-api.azurewebsites.net
//   PRESENCA_WEBHOOK_TOKEN   (recomendada) Token secreto (>= 32 chars) na URL /api/webhooks/presenca/<token>
//   PRESENCA_TIMEOUT_MS      (opcional)    Timeout em ms (1000..60000, padrão 15000)
//   PRESENCA_TENANT_ID       (opcional)    Usado apenas no PUT /consultas/termo-inss/{id} (termo próprio)
//   PRESENCA_ANALYTICS_URL   (opcional)    Padrão: https://analytics.grupopresenca.com.br

import { sql } from '@/lib/benavera-db';
import { onlyDigits, PartnerHttpError } from './http';
import {
  classifyPresencaError,
  describePresencaError,
  getPresencaStatusMeta,
  PRESENCA_FORMA_CREDITO,
  PRESENCA_PRODUCTS,
  PRESENCA_TIPO_CHAVE_PIX,
  type PresencaFormaCredito,
  type PresencaTipoChavePixId,
} from './presenca-catalogs';
import type {
  AuthorizeResult,
  HubApplicant,
  HubOffer,
  PartnerAdapter,
  PartnerStatus,
  QuoteResult,
} from './types';

export const PRESENCA_DEFAULT_BASE_URL = 'https://presenca-bank-api.azurewebsites.net';
export const PRESENCA_DEFAULT_ANALYTICS_URL = 'https://analytics.grupopresenca.com.br';
const DEFAULT_TIMEOUT_MS = 15000;

// ─── Tipos da API Presença Bank ──────────────────────────────────────────────

export interface PresencaConfig {
  apiKey: string;
  baseUrl: string;
  analyticsUrl: string;
  timeoutMs: number;
  tenantId?: string;
  environment: 'live' | 'hml' | 'custom';
}

export interface PresencaEnvStatus {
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

export class PresencaApiError extends PartnerHttpError {
  readonly code?: string;
  readonly errorCodes: string[];
  readonly emProcessamento: boolean;
  readonly rawBody?: unknown;

  constructor(
    message: string,
    status: number,
    opts: {
      code?: string;
      errorCodes?: string[];
      emProcessamento?: boolean;
      rawBody?: unknown;
    } = {}
  ) {
    super(message, status, opts.code);
    this.name = 'PresencaApiError';
    this.code = opts.code;
    this.errorCodes = opts.errorCodes ?? (opts.code ? [opts.code] : []);
    this.emProcessamento = Boolean(opts.emProcessamento);
    this.rawBody = opts.rawBody;
  }
}

export interface PresencaTermoResponse {
  autorizacaoId: string;
  shortUrl: string;
}

export interface PresencaCustomTermDevicePayload {
  userAgent: string;
  OperationalSystem: string;
  DeviceModel: string;
  DeviceName: string;
  DeviceType: string;
  GeoLocation: {
    Latitude: string;
    Longitude: string;
  };
}

export interface PresencaCltVinculo {
  matricula: string;
  numeroInscricaoEmpregador: string;
  elegivel: boolean;
  cpf: string;
}

export interface PresencaCltVinculosSyncResponse {
  mode: 'sync';
  vinculos: PresencaCltVinculo[];
}

export interface PresencaCltVinculosAsyncResponse {
  mode: 'async';
  requestKey: string;
  emProcessamento: boolean;
  message?: string;
}

export interface PresencaCltMarginResponse {
  valorMargemDisponivel: number;
  valorMargemBase: number;
  valorTotalDevido: number;
  registroEmpregaticio: string;
  cnpjEmpregador: string;
  dataAdmissao?: string | null;
  dataNascimento?: string | null;
  nomeMae?: string | null;
  sexo?: string | null;
}

export interface PresencaSimulationTable {
  id: number;
  nome: string;
  prazo: number;
  taxaJuros: number;
  valorLiberado: number;
  tipoCredito?: { name?: string; id?: number; type?: string } | null;
  type?: string;
  valorParcela: number;
  taxaSeguro?: number;
  valorSeguro?: number;
  teste?: boolean;
}

export interface PresencaEnderecoPayload {
  cep: string;
  rua: string;
  numero: string;
  complemento: string;
  cidade: string;
  estado: string;
  bairro: string;
}

export interface PresencaDadosBancariosPayload {
  codigoBanco: string | null;
  agencia: string | null;
  conta: string | null;
  digitoConta: string | null;
  formaCredito: PresencaFormaCredito | null;
  chavePix?: string;
  tipoChavePixId?: PresencaTipoChavePixId;
}

export interface PresencaCltSimulationPayload {
  tomador: {
    telefone: { ddd: string; numero: string };
    cpf: string;
    nome: string;
    dataNascimento: string;
    nomeMae: string;
    email: string;
    sexo: 'M' | 'F';
    vinculoEmpregaticio: {
      cnpjEmpregador: string;
      registroEmpregaticio: string;
    };
    dadosBancarios: {
      codigoBanco: null;
      agencia: null;
      conta: null;
      digitoConta: null;
      formaCredito: null;
    };
    endereco: PresencaEnderecoPayload;
  };
  proposta: {
    valorSolicitado: 0;
    quantidadeParcelas: 0;
    produtoId: number;
    valorParcela: number;
  };
  documentos: unknown[];
}

export interface PresencaCreateCltOperationPayload {
  type: string;
  tomador: {
    cpf: string;
    nome: string;
    telefone: { ddd: string; numero: string };
    dataNascimento: string;
    email: string;
    sexo: 'M' | 'F';
    nomeMae: string;
    vinculoEmpregaticio: {
      cnpjEmpregador: string;
      registroEmpregaticio: string;
      valorRenda: number;
    };
    dadosBancarios: PresencaDadosBancariosPayload;
    endereco: PresencaEnderecoPayload;
  };
  proposta: {
    valorSolicitado: 0;
    quantidadeParcelas: number;
    produtoId: number;
    valorParcela: number;
    tabelaId: number;
  };
  documentos: unknown[];
}

export interface PresencaInssSimulationPayload {
  tomador: {
    telefone: { ddd: string; numero: string };
    cpf: string;
    nome: string;
    dataNascimento: string;
    nomeMae: string;
    email: string;
    sexo: 'M' | 'F';
    beneficio: {
      numeroBeneficio: string;
      ufBeneficio: string;
      especieBeneficio: number;
      dataConcessao: string;
    };
    dadosBancarios: {
      codigoBanco: null;
      agencia: null;
      conta: null;
      digitoConta: null;
      formaCredito: null;
    };
    endereco: PresencaEnderecoPayload;
  };
  proposta: {
    valorSolicitado: 0;
    quantidadeParcelas: 0;
    produtoId: number;
    valorParcela: number;
    comboPbTipoId: null;
  };
  documentos: unknown[];
  gerarContratoAumento: false;
  isAumento: false;
}

export interface PresencaFgtsAgrupamento {
  id: number;
  nome: string;
  rentabilidade?: number;
  taxaJuros?: number;
}

export interface PresencaFgtsSimulacaoItem {
  id: number;
  valorLiquido: number;
  saldoTotal: number;
  prazo: number;
  parcelas?: Array<{ dataRepasse: string; valor: number }>;
  agrupamentoId?: number;
  tabelaNome?: string;
  taxaJuros?: number;
}

export interface PresencaCreateFgtsOperationPayload {
  tomador: {
    cpf: string;
    nome: string;
    nomeMae: string;
    email: string;
    dataNascimento: string;
    sexo: 'M' | 'F';
    telefone: { ddd: string; numero: string };
    dadosBancarios: {
      codigoBanco: string;
      agencia: string;
      conta: string;
      digitoConta: string;
      formaCredito: '1' | '2';
    };
    endereco: PresencaEnderecoPayload;
  };
  proposta: {
    produtoId: 3;
    quantidadeParcelas: number;
    tabelaId: number;
    valorSolicitado: number;
    valorParcela: number;
  };
}

export interface PresencaOperationDetail {
  id: number;
  nomeTabela?: string | null;
  quantidadeParcelas?: number | null;
  valorParcela?: number | null;
  taxaJurosMensal?: number | null;
  valorSolicitado?: number | null;
  valorLiberado?: number | null;
  status?: { id?: number; name?: string; nome?: string } | null;
  formalizacao?: {
    id?: number;
    link?: string | null;
    formalizacaoId?: string | null;
    dataExpiracao?: string | null;
    formalizacaoStatus?: { id?: number; name?: string } | null;
  } | null;
  produto?: { id?: number; name?: string } | null;
  motivoCancelamento?: string | null;
  pendencia?: string | null;
  ccbUrl?: string | null;
  dataOperacao?: string | null;
  dataPrimeiroVencimento?: string | null;
  statusHistoricos?: Array<{
    dataStatus?: string;
    status?: { id?: number; name?: string };
    descricao?: string | null;
  }>;
  documentos?: Array<{
    dataCadastro?: string;
    tipoDocumento?: string;
    url?: string;
  }>;
}

export interface PresencaOfflineBatchResultItem {
  Nome?: string;
  CPF: string;
  elegivel_para_proposta: 'SIM' | 'NAO' | string;
}

// ─── Helpers puros de normalização & validação ───────────────────────────────

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function detectPresencaKeyEnvironment(apiKey: string): 'live' | 'hml' | 'custom' {
  const clean = apiKey.trim().toLowerCase();
  if (clean.startsWith('pbk_live_')) return 'live';
  if (clean.startsWith('pbk_hml_')) return 'hml';
  return 'custom';
}

export function getPresencaConfig(): PresencaConfig | null {
  const apiKey = (process.env.PRESENCA_API_KEY || '').trim();
  if (!apiKey) return null;

  const rawBase = (process.env.PRESENCA_BASE_URL || PRESENCA_DEFAULT_BASE_URL)
    .trim()
    .replace(/\/+$/, '');
  const rawAnalytics = (process.env.PRESENCA_ANALYTICS_URL || PRESENCA_DEFAULT_ANALYTICS_URL)
    .trim()
    .replace(/\/+$/, '');

  try {
    const parsedBase = new URL(rawBase);
    if (parsedBase.protocol !== 'https:') return null;
    const parsedAnalytics = new URL(rawAnalytics);
    if (parsedAnalytics.protocol !== 'https:') return null;
  } catch {
    return null;
  }

  const timeoutRaw = Number(process.env.PRESENCA_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  const timeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw >= 1000 && timeoutRaw <= 60000
      ? timeoutRaw
      : DEFAULT_TIMEOUT_MS;

  const tenantId = (process.env.PRESENCA_TENANT_ID || '').trim() || undefined;

  return {
    apiKey,
    baseUrl: rawBase,
    analyticsUrl: rawAnalytics,
    timeoutMs,
    tenantId,
    environment: detectPresencaKeyEnvironment(apiKey),
  };
}

/**
 * Retorna diagnóstico seguro (sem jamais expor segredos) para o painel `/admin/parceiros`.
 */
export function getPresencaEnvStatus(): PresencaEnvStatus {
  const cfg = getPresencaConfig();
  const webhookToken = (process.env.PRESENCA_WEBHOOK_TOKEN || '').trim();
  const webhookConfigured = webhookToken.length >= 32;
  const customBaseUrl = (process.env.PRESENCA_BASE_URL || '').trim();

  return {
    configured: Boolean(cfg),
    environment: cfg ? cfg.environment : 'unconfigured',
    baseUrl: cfg?.baseUrl || PRESENCA_DEFAULT_BASE_URL,
    webhookConfigured,
    webhookPath: '/api/webhooks/presenca/<PRESENCA_WEBHOOK_TOKEN>',
    items: [
      {
        key: 'PRESENCA_API_KEY',
        label: 'Chave de API (header X-Bank-API)',
        required: true,
        configured: Boolean(cfg),
        hint: cfg
          ? cfg.environment === 'live'
            ? 'Chave de Produção (pbk_live_...)'
            : cfg.environment === 'hml'
              ? 'Chave de Homologação (pbk_hml_...)'
              : 'Chave configurada'
          : 'Gerada no Portal Presença em POST /usuarios/me/chaves-api (formato pbk_live_...)',
      },
      {
        key: 'PRESENCA_WEBHOOK_TOKEN',
        label: 'Token secreto da URL de Webhook (mín. 32 caracteres)',
        required: false,
        configured: webhookConfigured,
        hint: webhookConfigured
          ? 'Webhook protegido'
          : 'Cadastre na Vercel e cole a URL em Portal Presença → Perfil → Gestão de Webhook',
      },
      {
        key: 'PRESENCA_BASE_URL',
        label: 'URL base da API (opcional)',
        required: false,
        configured: Boolean(customBaseUrl),
        hint: customBaseUrl || `Usando padrão oficial: ${PRESENCA_DEFAULT_BASE_URL}`,
      },
    ],
  };
}

/**
 * Preserva zeros à esquerda no CPF (regra crítica da API Presença Bank).
 */
export function normalizePresencaCpf(raw: string | null | undefined): string {
  const digits = onlyDigits(raw);
  if (!digits) return '';
  if (digits.length > 11) return digits.slice(0, 11);
  return digits.padStart(11, '0');
}

/**
 * Separa telefone brasileiro em DDD (2 dígitos) e número (8 ou 9 dígitos).
 */
export function splitBrazilianPhone(raw: string | null | undefined): {
  ddd: string;
  numero: string;
  fullDigits: string;
} {
  let digits = onlyDigits(raw);
  if (digits.length >= 12 && digits.startsWith('55')) {
    digits = digits.slice(2);
  }
  const ddd = digits.slice(0, 2);
  const numero = digits.slice(2, 11);
  return { ddd, numero, fullDigits: `${ddd}${numero}` };
}

export function normalizePresencaSexo(raw: string | null | undefined): 'M' | 'F' {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper.startsWith('F')) return 'F';
  return 'M';
}

export function formatPresencaDate(raw: string | Date | null | undefined): string {
  if (!raw) return '';
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return raw.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const brMatch = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
  return '';
}

/**
 * Monta objeto de endereço garantindo string vazia ("") em vez de null (regra oficial Presença).
 */
export function buildPresencaEndereco(input: {
  cep?: string | null;
  logradouro?: string | null;
  rua?: string | null;
  numero?: string | null;
  complemento?: string | null;
  cidade?: string | null;
  estado?: string | null;
  bairro?: string | null;
}): PresencaEnderecoPayload {
  return {
    cep: onlyDigits(input.cep).slice(0, 8),
    rua: String(input.rua ?? input.logradouro ?? '').trim(),
    numero: String(input.numero ?? '').trim(),
    complemento: String(input.complemento ?? '').trim(),
    cidade: String(input.cidade ?? '').trim(),
    estado: String(input.estado ?? '').trim().toUpperCase().slice(0, 2),
    bairro: String(input.bairro ?? '').trim(),
  };
}

/**
 * Detecta automaticamente tipoChavePixId e formata a chave conforme regras oficiais do Presença Bank.
 * Regras oficiais:
 *  - 1 = CPF (apenas CPF, nunca CNPJ)
 *  - 3 = E-mail
 *  - 4 = Celular (NÃO enviar apenas números — formatar com máscara!)
 *  - 5 = Chave Aleatória (EVP/UUID)
 */
export function resolvePresencaPixKey(
  rawKey: string | null | undefined,
  fallbackCpf?: string | null
): { chavePix: string; tipoChavePixId: PresencaTipoChavePixId } | null {
  const trimmed = String(rawKey || '').trim();
  const candidate = trimmed || normalizePresencaCpf(fallbackCpf);
  if (!candidate) return null;

  // 1) E-mail
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(candidate)) {
    return { chavePix: candidate.toLowerCase(), tipoChavePixId: PRESENCA_TIPO_CHAVE_PIX.EMAIL };
  }

  // 2) Chave aleatória UUID
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)) {
    return { chavePix: candidate.toLowerCase(), tipoChavePixId: PRESENCA_TIPO_CHAVE_PIX.ALEATORIA };
  }

  const digits = onlyDigits(candidate);

  // 3) Celular explicitamente formatado com +, parênteses ou começando com 55 (13 dígitos)
  const looksLikePhone =
    candidate.startsWith('+') ||
    candidate.includes('(') ||
    (digits.length === 13 && digits.startsWith('55'));
  if (looksLikePhone) {
    const { ddd, numero } = splitBrazilianPhone(candidate);
    if (ddd.length === 2 && numero.length >= 8) {
      const formatted =
        numero.length === 9
          ? `+55 (${ddd}) ${numero.slice(0, 5)}-${numero.slice(5)}`
          : `+55 (${ddd}) ${numero.slice(0, 4)}-${numero.slice(4)}`;
      return { chavePix: formatted, tipoChavePixId: PRESENCA_TIPO_CHAVE_PIX.CELULAR };
    }
  }

  // 4) CPF (11 dígitos)
  if (digits.length === 11) {
    return { chavePix: digits, tipoChavePixId: PRESENCA_TIPO_CHAVE_PIX.CPF };
  }

  // 5) Telefone 10 dígitos (fixo/celular sem 9)
  if (digits.length === 10) {
    const formatted = `+55 (${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
    return { chavePix: formatted, tipoChavePixId: PRESENCA_TIPO_CHAVE_PIX.CELULAR };
  }

  // Fallback CPF se disponível
  const cpfDigits = normalizePresencaCpf(fallbackCpf);
  if (cpfDigits.length === 11) {
    return { chavePix: cpfDigits, tipoChavePixId: PRESENCA_TIPO_CHAVE_PIX.CPF };
  }

  return null;
}

/**
 * Monta dadosBancarios para Criar Operação CLT:
 *  - Preferência PIX (formaCredito "3") com campos bancários = null (regra oficial).
 *  - Ou Conta Corrente ("2") / Poupança ("1") quando código do banco, agência e conta informados.
 */
export function buildPresencaDadosBancarios(input: {
  formaCredito?: PresencaFormaCredito | null;
  chavePix?: string | null;
  fallbackCpf?: string | null;
  codigoBanco?: string | null;
  agencia?: string | null;
  conta?: string | null;
  digitoConta?: string | null;
}): PresencaDadosBancariosPayload {
  const requestedMode = input.formaCredito || null;
  const bancoDigits = onlyDigits(input.codigoBanco).slice(0, 3);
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

  // Modo Conta Corrente / Poupança explícito ou sem PIX quando dados bancários completos
  if (
    (requestedMode === PRESENCA_FORMA_CREDITO.CORRENTE ||
      requestedMode === PRESENCA_FORMA_CREDITO.POUPANCA) &&
    bancoDigits &&
    agenciaDigits &&
    contaDigits
  ) {
    return {
      codigoBanco: bancoDigits.padStart(3, '0'),
      agencia: agenciaDigits,
      conta: contaDigits,
      digitoConta: digitoConta || '0',
      formaCredito: requestedMode,
    };
  }

  // Modo PIX (padrão recomendado para CLT quando disponível)
  const pix = resolvePresencaPixKey(input.chavePix, input.fallbackCpf);
  if (pix) {
    return {
      codigoBanco: null,
      agencia: null,
      conta: null,
      digitoConta: null,
      formaCredito: PRESENCA_FORMA_CREDITO.PIX,
      chavePix: pix.chavePix,
      tipoChavePixId: pix.tipoChavePixId,
    };
  }

  if (bancoDigits && agenciaDigits && contaDigits) {
    return {
      codigoBanco: bancoDigits.padStart(3, '0'),
      agencia: agenciaDigits,
      conta: contaDigits,
      digitoConta: digitoConta || '0',
      formaCredito: PRESENCA_FORMA_CREDITO.CORRENTE,
    };
  }

  return {
    codigoBanco: null,
    agencia: null,
    conta: null,
    digitoConta: null,
    formaCredito: null,
  };
}

export function sanitizePresencaHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/^"+|"+$/g, '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function encodePresencaOptionId(params: {
  product: 'clt' | 'fgts' | 'inss';
  tabelaId: number;
  prazo: number;
  valorParcela: number;
  type?: string;
}): string {
  const valorFixed = Number(params.valorParcela || 0).toFixed(2);
  const typePart = (params.type || 'credito-privado-v2').replace(/[^A-Za-z0-9_-]/g, '');
  return `presenca:${params.product}:${params.tabelaId}:${params.prazo}:${valorFixed}:${typePart}`;
}

export function parsePresencaOptionId(externalOptionId: string): {
  product: 'clt' | 'fgts' | 'inss';
  tabelaId: number;
  prazo: number;
  valorParcela: number;
  type: string;
} | null {
  const parts = String(externalOptionId || '').trim().split(':');
  if (parts.length < 5 || parts[0] !== 'presenca') return null;
  const product = parts[1];
  if (product !== 'clt' && product !== 'fgts' && product !== 'inss') return null;
  const tabelaId = Number(parts[2]);
  const prazo = Number(parts[3]);
  const valorParcela = Number(parts[4]);
  const type = parts[5] || 'credito-privado-v2';

  if (!Number.isFinite(tabelaId) || tabelaId <= 0) return null;
  if (!Number.isFinite(prazo) || prazo <= 0) return null;
  if (!Number.isFinite(valorParcela) || valorParcela <= 0) return null;

  return { product, tabelaId, prazo, valorParcela, type };
}

// ─── Cliente HTTP Presença Bank (X-Bank-API) ─────────────────────────────────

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
      if (externalSignal) {
        externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

async function parsePresencaError(res: Response): Promise<PresencaApiError> {
  let rawText = '';
  try {
    rawText = await res.text();
  } catch {
    rawText = '';
  }

  if (!rawText) {
    return new PresencaApiError(`HTTP ${res.status}`, res.status);
  }

  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (isRecord(parsed)) {
      const errorCodes: string[] = [];
      if (Array.isArray(parsed.errorCodes)) {
        for (const c of parsed.errorCodes) {
          if (typeof c === 'string' && c.trim()) errorCodes.push(c.trim());
        }
      }
      if (typeof parsed.code === 'string' && parsed.code.trim()) {
        if (!errorCodes.includes(parsed.code.trim())) {
          errorCodes.unshift(parsed.code.trim());
        }
      }

      const messages: string[] = [];
      if (Array.isArray(parsed.errors)) {
        for (const e of parsed.errors) {
          if (typeof e === 'string' && e.trim()) messages.push(e.trim());
        }
      }
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        messages.push(parsed.message.trim());
      }
      if (typeof parsed.result === 'string' && parsed.result.trim()) {
        messages.push(parsed.result.trim());
      }
      if (typeof parsed.title === 'string' && parsed.title.trim() && messages.length === 0) {
        messages.push(parsed.title.trim());
      }

      const primaryCode = errorCodes[0];
      const combinedMessage =
        messages.join('; ').slice(0, 320) ||
        describePresencaError(primaryCode, `HTTP ${res.status}`);

      return new PresencaApiError(combinedMessage, res.status, {
        code: primaryCode,
        errorCodes,
        emProcessamento: Boolean(parsed.emProcessamento),
        rawBody: parsed,
      });
    }
  } catch {
    // Plain text error body
  }

  return new PresencaApiError(rawText.slice(0, 260) || `HTTP ${res.status}`, res.status, {
    rawBody: rawText.slice(0, 400),
  });
}

async function presencaRequest<T>(
  cfg: PresencaConfig,
  pathOrUrl: string,
  options: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    body?: unknown;
    extraHeaders?: Record<string, string>;
    signal?: AbortSignal;
    retryOnTransient?: boolean;
    responseType?: 'json' | 'text';
  } = {}
): Promise<T> {
  const {
    method = 'POST',
    body,
    extraHeaders = {},
    signal,
    retryOnTransient = false,
    responseType = 'json',
  } = options;

  const url = pathOrUrl.startsWith('https://')
    ? pathOrUrl
    : `${cfg.baseUrl}${pathOrUrl.startsWith('/') ? pathOrUrl : `/${pathOrUrl}`}`;

  const maxAttempts = retryOnTransient ? 2 : 1;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (signal?.aborted) {
      throw new PresencaApiError('Requisição cancelada por timeout.', 408);
    }

    const { signal: attemptSignal, cleanup } = createCombinedSignal(cfg.timeoutMs, signal);

    try {
      const res = await fetch(url, {
        method,
        headers: {
          Accept: responseType === 'text' ? 'text/plain, application/json' : 'application/json',
          'X-Bank-API': cfg.apiKey,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...extraHeaders,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: attemptSignal,
        cache: 'no-store',
      });

      cleanup();

      if (!res.ok) {
        const err = await parsePresencaError(res);
        // Não faz retry em 4xx (exceto se 429 com retryOnTransient explícito)
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          throw err;
        }
        lastError = err;
        if (attempt < maxAttempts) continue;
        throw err;
      }

      const text = await res.text();
      if (responseType === 'text') {
        return text as unknown as T;
      }
      if (!text.trim()) return {} as T;
      return JSON.parse(text) as T;
    } catch (err) {
      cleanup();
      if (err instanceof PresencaApiError && err.status >= 400 && err.status < 500 && err.status !== 429) {
        throw err;
      }
      if (signal?.aborted) {
        throw new PresencaApiError('Timeout na comunicação com o Presença Bank.', 408);
      }
      lastError = err;
      if (attempt < maxAttempts) continue;
    }
  }

  if (lastError instanceof PresencaApiError) {
    throw lastError;
  }
  const msg = lastError instanceof Error ? lastError.message.slice(0, 200) : 'Falha de comunicação com o Presença Bank.';
  throw new PresencaApiError(msg, 502);
}

function requirePresencaConfig(): PresencaConfig {
  const cfg = getPresencaConfig();
  if (!cfg) {
    throw new PresencaApiError(
      'Integração Presença Bank não configurada (defina PRESENCA_API_KEY na Vercel).',
      503
    );
  }
  return cfg;
}

// ─── Endpoints Oficiais CLT (Consignado Privado — Produto 28) ────────────────

/**
 * Passo 01 CLT: POST /consultas/termo-inss
 * Gera o link curto (shortUrl) para o tomador assinar o termo de autorização Dataprev.
 */
export async function generatePresencaCltTerm(
  input: { cpf: string; nome: string; telefone: string; produtoId?: number },
  signal?: AbortSignal
): Promise<PresencaTermoResponse> {
  const cfg = requirePresencaConfig();
  const cpf = normalizePresencaCpf(input.cpf);
  const phone = splitBrazilianPhone(input.telefone);
  const nome = String(input.nome || '').trim();

  if (cpf.length !== 11) {
    throw new PresencaApiError('CPF inválido para geração do termo Dataprev.', 400, {
      code: 'DADOS_CADASTRAIS_INVALIDOS',
    });
  }
  if (!nome || phone.fullDigits.length < 10) {
    throw new PresencaApiError('Nome completo e celular com DDD são obrigatórios para gerar o termo.', 400, {
      code: 'DADOS_CADASTRAIS_INVALIDOS',
    });
  }

  const data = await presencaRequest<Record<string, unknown>>(cfg, '/consultas/termo-inss', {
    method: 'POST',
    body: {
      cpf,
      nome,
      telefone: phone.fullDigits,
      produtoId: input.produtoId ?? PRESENCA_PRODUCTS.CLT.id,
    },
    signal,
  });

  const autorizacaoId = String(data.autorizacaoId || '').trim();
  const shortUrl = sanitizePresencaHttpsUrl(typeof data.shortUrl === 'string' ? data.shortUrl : '') || '';
  if (!autorizacaoId || !shortUrl) {
    throw new PresencaApiError('Resposta inesperada ao gerar termo Dataprev no Presença Bank.', 502, {
      rawBody: data,
    });
  }

  return { autorizacaoId, shortUrl };
}

/**
 * Passo 02 CLT (apenas para parceiros com termo próprio): PUT /consultas/termo-inss/{autorizacaoId}
 */
export async function signPresencaCustomTerm(
  autorizacaoId: string,
  payload: PresencaCustomTermDevicePayload,
  tenantIdOverride?: string,
  signal?: AbortSignal
): Promise<void> {
  const cfg = requirePresencaConfig();
  const tenantId = (tenantIdOverride || cfg.tenantId || '').trim();
  const headers: Record<string, string> = {};
  if (tenantId) headers['tenant-id'] = tenantId;

  await presencaRequest<Record<string, unknown>>(
    cfg,
    `/consultas/termo-inss/${encodeURIComponent(autorizacaoId)}`,
    {
      method: 'PUT',
      body: payload,
      extraHeaders: headers,
      signal,
    }
  );
}

/**
 * Passo 03 CLT: POST /v3/operacoes/consignado-privado/consultar-vinculos
 * Suporta modo síncrono (padrão) e modo assíncrono via webhook (`respostaPorWebhook: true`).
 */
export async function consultPresencaCltVinculos(
  cpfRaw: string,
  options: { respostaPorWebhook?: boolean; signal?: AbortSignal } = {}
): Promise<PresencaCltVinculosSyncResponse | PresencaCltVinculosAsyncResponse> {
  const cfg = requirePresencaConfig();
  const cpf = normalizePresencaCpf(cpfRaw);
  if (cpf.length !== 11) {
    throw new PresencaApiError('CPF inválido para consulta de vínculos CLT.', 400, {
      code: 'DADOS_CADASTRAIS_INVALIDOS',
    });
  }

  const body: Record<string, unknown> = { cpf };
  if (options.respostaPorWebhook) {
    body.respostaPorWebhook = true;
  }

  const data = await presencaRequest<Record<string, unknown>>(
    cfg,
    '/v3/operacoes/consignado-privado/consultar-vinculos',
    {
      method: 'POST',
      body,
      signal: options.signal,
      retryOnTransient: true,
    }
  );

  if (options.respostaPorWebhook && data.emProcessamento === true && typeof data.id === 'string') {
    return {
      mode: 'async',
      requestKey: data.id,
      emProcessamento: true,
      message: typeof data.message === 'string' ? data.message : undefined,
    };
  }

  const rawList = Array.isArray(data.id) ? data.id : Array.isArray(data) ? data : [];
  const vinculos: PresencaCltVinculo[] = rawList
    .filter(isRecord)
    .map(item => ({
      matricula: String(item.matricula ?? '').trim(),
      numeroInscricaoEmpregador: String(item.numeroInscricaoEmpregador ?? item.cnpjEmpregador ?? '').trim(),
      elegivel: Boolean(item.elegivel),
      cpf: normalizePresencaCpf(String(item.cpf ?? cpf)),
    }))
    .filter(v => Boolean(v.matricula) && Boolean(v.numeroInscricaoEmpregador));

  return { mode: 'sync', vinculos };
}

/**
 * Passo 04 CLT: POST /v3/operacoes/consignado-privado/consultar-margem
 */
export async function consultPresencaCltMargin(
  input: { cpf: string; matricula: string; cnpj: string },
  signal?: AbortSignal
): Promise<PresencaCltMarginResponse> {
  const cfg = requirePresencaConfig();
  const cpf = normalizePresencaCpf(input.cpf);

  const data = await presencaRequest<Record<string, unknown>>(
    cfg,
    '/v3/operacoes/consignado-privado/consultar-margem',
    {
      method: 'POST',
      body: {
        cpf,
        matricula: String(input.matricula || '').trim(),
        cnpj: onlyDigits(input.cnpj).slice(0, 8) || String(input.cnpj || '').trim(),
      },
      signal,
      retryOnTransient: true,
    }
  );

  return {
    valorMargemDisponivel: Number(data.valorMargemDisponivel ?? 0),
    valorMargemBase: Number(data.valorMargemBase ?? 0),
    valorTotalDevido: Number(data.valorTotalDevido ?? 0),
    registroEmpregaticio: String(data.registroEmpregaticio ?? input.matricula).trim(),
    cnpjEmpregador: String(data.cnpjEmpregador ?? input.cnpj).trim(),
    dataAdmissao: typeof data.dataAdmissao === 'string' ? data.dataAdmissao : null,
    dataNascimento: typeof data.dataNascimento === 'string' ? data.dataNascimento : null,
    nomeMae: typeof data.nomeMae === 'string' ? data.nomeMae : null,
    sexo: typeof data.sexo === 'string' ? data.sexo : null,
  };
}

/**
 * Passo 05 CLT (VERSÃO ATUAL v6): POST /v6/operacoes/simulacao/disponiveis
 */
export async function simulatePresencaCltTables(
  payload: PresencaCltSimulationPayload,
  signal?: AbortSignal
): Promise<PresencaSimulationTable[]> {
  const cfg = requirePresencaConfig();
  const data = await presencaRequest<unknown>(cfg, '/v6/operacoes/simulacao/disponiveis', {
    method: 'POST',
    body: payload,
    signal,
    retryOnTransient: true,
  });

  const list = Array.isArray(data) ? data : [];
  return list
    .filter(isRecord)
    .map(item => ({
      id: Number(item.id ?? 0),
      nome: String(item.nome ?? '').trim(),
      prazo: Number(item.prazo ?? 0),
      taxaJuros: Number(item.taxaJuros ?? 0),
      valorLiberado: Number(item.valorLiberado ?? 0),
      tipoCredito: isRecord(item.tipoCredito)
        ? {
            name: typeof item.tipoCredito.name === 'string' ? item.tipoCredito.name : undefined,
            id: typeof item.tipoCredito.id === 'number' ? item.tipoCredito.id : undefined,
            type: typeof item.tipoCredito.type === 'string' ? item.tipoCredito.type : undefined,
          }
        : null,
      type:
        typeof item.type === 'string' && item.type.trim()
          ? item.type.trim()
          : isRecord(item.tipoCredito) && typeof item.tipoCredito.type === 'string'
            ? item.tipoCredito.type.trim()
            : 'credito-privado-v2',
      valorParcela: Number(item.valorParcela ?? 0),
      taxaSeguro: typeof item.taxaSeguro === 'number' ? item.taxaSeguro : undefined,
      valorSeguro: typeof item.valorSeguro === 'number' ? item.valorSeguro : undefined,
      teste: Boolean(item.teste),
    }))
    .filter(t => t.id > 0 && t.prazo > 0 && (cfg.environment === 'hml' || !t.teste));
}

/**
 * Passo 06 CLT / INSS / SIAPE: POST /v3/operacoes
 */
export async function createPresencaOperation(
  payload: PresencaCreateCltOperationPayload | Record<string, unknown>,
  signal?: AbortSignal
): Promise<{ id: number }> {
  const cfg = requirePresencaConfig();
  const data = await presencaRequest<Record<string, unknown>>(cfg, '/v3/operacoes', {
    method: 'POST',
    body: payload,
    signal,
  });

  const id = Number(data.id ?? 0);
  if (!Number.isFinite(id) || id <= 0) {
    throw new PresencaApiError('API Presença Bank não retornou o ID da operação criada.', 502, {
      rawBody: data,
    });
  }
  return { id };
}

/**
 * Passo 07 CLT: POST https://analytics.grupopresenca.com.br/consulta-clt-lote/ro-off
 * Higienização em lote offline (até 50.000 CPFs por chamada).
 */
export async function consultPresencaCltOfflineBatch(
  cpfs: string[],
  signal?: AbortSignal
): Promise<{ items: PresencaOfflineBatchResultItem[] }> {
  const cfg = requirePresencaConfig();
  const normalized = Array.from(
    new Set(cpfs.map(c => normalizePresencaCpf(c)).filter(c => c.length === 11))
  ).slice(0, 50000);

  if (normalized.length === 0) {
    return { items: [] };
  }

  const data = await presencaRequest<unknown>(
    cfg,
    `${cfg.analyticsUrl}/consulta-clt-lote/ro-off`,
    {
      method: 'POST',
      body: { cpfs: normalized },
      signal,
    }
  );

  const list = Array.isArray(data) ? data : [];
  const items: PresencaOfflineBatchResultItem[] = list
    .filter(isRecord)
    .map(row => ({
      Nome: typeof row.Nome === 'string' ? row.Nome : undefined,
      CPF: String(row.CPF ?? '').trim(),
      elegivel_para_proposta: String(row.elegivel_para_proposta ?? 'NAO').trim(),
    }));

  return { items };
}

// ─── Endpoints Oficiais INSS (v5) e FGTS ─────────────────────────────────────

/**
 * INSS Simulação (v5): POST /v5/operacoes/simulacao/disponiveis
 */
export async function simulatePresencaInssTables(
  payload: PresencaInssSimulationPayload,
  signal?: AbortSignal
): Promise<PresencaSimulationTable[]> {
  const cfg = requirePresencaConfig();
  const data = await presencaRequest<unknown>(cfg, '/v5/operacoes/simulacao/disponiveis', {
    method: 'POST',
    body: payload,
    signal,
    retryOnTransient: true,
  });

  const list = Array.isArray(data) ? data : [];
  return list
    .filter(isRecord)
    .map(item => ({
      id: Number(item.id ?? 0),
      nome: String(item.nome ?? '').trim(),
      prazo: Number(item.prazo ?? 0),
      taxaJuros: Number(item.taxaJuros ?? 0),
      valorLiberado: Number(item.valorLiberado ?? 0),
      tipoCredito: isRecord(item.tipoCredito) ? item.tipoCredito : null,
      type:
        typeof item.type === 'string' && item.type.trim()
          ? item.type.trim()
          : isRecord(item.tipoCredito) && typeof item.tipoCredito.type === 'string'
            ? item.tipoCredito.type.trim()
            : 'inss-n-ft',
      valorParcela: Number(item.valorParcela ?? 0),
      teste: Boolean(item.teste),
    }))
    .filter(t => t.id > 0 && t.prazo > 0);
}

/**
 * FGTS Passo 01: POST /v3/operacoes/fgts/simulacao/agrupamento
 */
export async function consultPresencaFgtsAgrupamento(
  cpfRaw: string,
  cdc = false,
  signal?: AbortSignal
): Promise<PresencaFgtsAgrupamento[]> {
  const cfg = requirePresencaConfig();
  const cpf = normalizePresencaCpf(cpfRaw);
  const data = await presencaRequest<unknown>(cfg, '/v3/operacoes/fgts/simulacao/agrupamento', {
    method: 'POST',
    body: { cpf, cdc },
    signal,
    retryOnTransient: true,
  });

  const list = Array.isArray(data) ? data : [];
  return list
    .filter(isRecord)
    .map(item => ({
      id: Number(item.id ?? 0),
      nome: String(item.nome ?? '').trim(),
      rentabilidade: typeof item.rentabilidade === 'number' ? item.rentabilidade : undefined,
      taxaJuros: typeof item.taxaJuros === 'number' ? item.taxaJuros : undefined,
    }))
    .filter(g => g.id > 0);
}

/**
 * FGTS Passo 02: POST /v3/operacoes/fgts/simulacao
 */
export async function simulatePresencaFgtsTabela(
  cpfRaw: string,
  tabelaId: number,
  cdc = false,
  signal?: AbortSignal
): Promise<PresencaFgtsSimulacaoItem[]> {
  const cfg = requirePresencaConfig();
  const cpf = normalizePresencaCpf(cpfRaw);
  const data = await presencaRequest<unknown>(cfg, '/v3/operacoes/fgts/simulacao', {
    method: 'POST',
    body: { cpf, cdc, tabelaId },
    signal,
    retryOnTransient: true,
  });

  const list = Array.isArray(data) ? data : [];
  return list
    .filter(isRecord)
    .map(item => ({
      id: Number(item.id ?? tabelaId),
      valorLiquido: Number(item.valorLiquido ?? 0),
      saldoTotal: Number(item.saldoTotal ?? 0),
      prazo: Number(item.prazo ?? 0),
      parcelas: Array.isArray(item.parcelas)
        ? item.parcelas
            .filter(isRecord)
            .map(p => ({
              dataRepasse: String(p.dataRepasse ?? ''),
              valor: Number(p.valor ?? 0),
            }))
        : undefined,
    }))
    .filter(sim => sim.valorLiquido > 0 && sim.prazo > 0);
}

/**
 * FGTS Completo (Passos 01 + 02 em TODAS as tabelas retornadas, conforme regra oficial Presença).
 */
export async function simulatePresencaFgtsAllTables(
  cpfRaw: string,
  cdc = false,
  signal?: AbortSignal
): Promise<{ agrupamentos: PresencaFgtsAgrupamento[]; simulacoes: PresencaFgtsSimulacaoItem[] }> {
  const agrupamentos = await consultPresencaFgtsAgrupamento(cpfRaw, cdc, signal);
  if (agrupamentos.length === 0) {
    return { agrupamentos: [], simulacoes: [] };
  }

  const settled = await Promise.allSettled(
    agrupamentos.map(async group => {
      const sims = await simulatePresencaFgtsTabela(cpfRaw, group.id, cdc, signal);
      return sims.map(sim => ({
        ...sim,
        agrupamentoId: group.id,
        tabelaNome: group.nome,
        taxaJuros: group.taxaJuros,
      }));
    })
  );

  const simulacoes: PresencaFgtsSimulacaoItem[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled') {
      simulacoes.push(...res.value);
    }
  }

  simulacoes.sort((a, b) => b.valorLiquido - a.valorLiquido);
  return { agrupamentos, simulacoes };
}

/**
 * FGTS Passo 03: POST /v2/operacoes/fgts
 */
export async function createPresencaFgtsOperation(
  payload: PresencaCreateFgtsOperationPayload,
  signal?: AbortSignal
): Promise<{ id: number }> {
  const cfg = requirePresencaConfig();
  const data = await presencaRequest<Record<string, unknown>>(cfg, '/v2/operacoes/fgts', {
    method: 'POST',
    body: payload,
    signal,
  });

  const id = Number(data.id ?? 0);
  if (!Number.isFinite(id) || id <= 0) {
    throw new PresencaApiError('API Presença Bank não retornou o ID da operação FGTS.', 502, {
      rawBody: data,
    });
  }
  return { id };
}

// ─── Endpoints Utilitários Transversais ──────────────────────────────────────

/**
 * GET /operacoes/{operacaoId}/link-formalizacao
 * Atenção (regra oficial): a resposta é TEXTO PURO (a URL em si), não JSON.
 */
export async function getPresencaFormalizationLink(
  operacaoId: string | number,
  signal?: AbortSignal
): Promise<string | null> {
  const cfg = requirePresencaConfig();
  const idClean = String(operacaoId || '').trim();
  if (!idClean) return null;

  try {
    const rawText = await presencaRequest<string>(
      cfg,
      `/operacoes/${encodeURIComponent(idClean)}/link-formalizacao`,
      {
        method: 'GET',
        responseType: 'text',
        signal,
        retryOnTransient: true,
      }
    );

    const direct = sanitizePresencaHttpsUrl(rawText);
    if (direct) return direct;

    // Caso a API retorne JSON embalado em algum cenário
    try {
      const parsed = JSON.parse(rawText) as unknown;
      if (typeof parsed === 'string') return sanitizePresencaHttpsUrl(parsed);
      if (isRecord(parsed)) {
        const candidate = parsed.link ?? parsed.url ?? parsed.linkFormalizacao;
        if (typeof candidate === 'string') return sanitizePresencaHttpsUrl(candidate);
      }
    } catch {
      // ignore
    }

    return null;
  } catch (err) {
    if (err instanceof PresencaApiError && (err.status === 404 || err.status === 400)) {
      return null;
    }
    throw err;
  }
}

/**
 * GET /operacoes/{operacaoId}/detalhe
 */
export async function getPresencaOperationDetail(
  operacaoId: string | number,
  signal?: AbortSignal
): Promise<PresencaOperationDetail> {
  const cfg = requirePresencaConfig();
  const idClean = String(operacaoId || '').trim();
  if (!idClean) {
    throw new PresencaApiError('ID da operação obrigatório para consulta de detalhe.', 400);
  }

  return presencaRequest<PresencaOperationDetail>(
    cfg,
    `/operacoes/${encodeURIComponent(idClean)}/detalhe`,
    {
      method: 'GET',
      signal,
      retryOnTransient: true,
    }
  );
}

/**
 * GET /operacoes/status-operacao
 */
export async function listPresencaOperationStatuses(
  signal?: AbortSignal
): Promise<Array<{ id: number; nome: string }>> {
  const cfg = requirePresencaConfig();
  const data = await presencaRequest<unknown>(cfg, '/operacoes/status-operacao', {
    method: 'GET',
    signal,
    retryOnTransient: true,
  });

  if (!Array.isArray(data)) return [];
  return data
    .filter(isRecord)
    .map(item => ({
      id: Number(item.id ?? 0),
      nome: String(item.nome ?? item.name ?? '').trim(),
    }))
    .filter(s => s.id > 0 && Boolean(s.nome));
}

/**
 * GET /roteiros/publico/{produtoId} (ex.: produtoId = 28 para CLT)
 */
export async function getPresencaPublicRoteiro(
  produtoId: number = PRESENCA_PRODUCTS.CLT.id,
  signal?: AbortSignal
): Promise<{
  produto: string;
  regras: Array<{
    parametro: string;
    operador: string;
    valorIdeal: string | null;
    valores: string[];
    observacao: string | null;
  }>;
} | null> {
  const cfg = requirePresencaConfig();
  try {
    return await presencaRequest(cfg, `/roteiros/publico/${produtoId}`, {
      method: 'GET',
      signal,
      retryOnTransient: true,
    });
  } catch (err) {
    if (err instanceof PresencaApiError && err.status === 404) {
      return null;
    }
    throw err;
  }
}

/**
 * Valida a conectividade e a chave `X-Bank-API` em 1 clique no painel administrativo.
 */
export async function testPresencaConnection(): Promise<{
  ok: boolean;
  environment: PresencaEnvStatus['environment'];
  baseUrl: string;
  latencyMs: number;
  statusCatalogCount?: number;
  roteiroCltRulesCount?: number;
  error?: string;
}> {
  const cfg = getPresencaConfig();
  if (!cfg) {
    return {
      ok: false,
      environment: 'unconfigured',
      baseUrl: PRESENCA_DEFAULT_BASE_URL,
      latencyMs: 0,
      error: 'PRESENCA_API_KEY não configurada nas variáveis de ambiente da Vercel.',
    };
  }

  const startedAt = Date.now();
  try {
    const [statuses, roteiro] = await Promise.all([
      listPresencaOperationStatuses(),
      getPresencaPublicRoteiro(PRESENCA_PRODUCTS.CLT.id).catch(() => null),
    ]);

    return {
      ok: true,
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      latencyMs: Date.now() - startedAt,
      statusCatalogCount: statuses.length,
      roteiroCltRulesCount: roteiro?.regras?.length ?? 0,
    };
  } catch (err) {
    return {
      ok: false,
      environment: cfg.environment,
      baseUrl: cfg.baseUrl,
      latencyMs: Date.now() - startedAt,
      error: err instanceof Error ? err.message : 'Erro ao conectar no Presença Bank.',
    };
  }
}

// ─── Conversão de Ofertas & Helpers de Banco Benavera ────────────────────────

export function mapCltTablesToHubOffers(
  tables: PresencaSimulationTable[],
  entrada = 0
): HubOffer[] {
  return tables
    .filter(t => t.id > 0 && t.prazo > 0 && t.valorParcela > 0)
    .map(t => {
      const valorFinanciado = Number(t.valorLiberado > 0 ? t.valorLiberado : t.valorParcela * t.prazo);
      const valorTotal = Math.round(t.valorParcela * t.prazo * 100) / 100;
      return {
        externalOptionId: encodePresencaOptionId({
          product: 'clt',
          tabelaId: t.id,
          prazo: t.prazo,
          valorParcela: t.valorParcela,
          type: t.type || 'credito-privado-v2',
        }),
        parcelas: t.prazo,
        valorParcela: Math.round(t.valorParcela * 100) / 100,
        entrada: Math.round(entrada * 100) / 100,
        valorFinanciado: Math.round(valorFinanciado * 100) / 100,
        valorTotal,
        taxaMensal: Number.isFinite(t.taxaJuros) && t.taxaJuros > 0 ? t.taxaJuros : undefined,
        validadeHoras: 24,
      };
    });
}

export interface PresencaAttemptContext {
  attemptId: string;
  applicationId: string;
  partnerId: string;
  externalId: string | null;
  transactionId: string | null;
  externalStatus: string | null;
  externalStep: string | null;
  signingUrl: string | null;
  resposta: Record<string, unknown>;
}

export async function resolvePresencaPartnerId(): Promise<string | null> {
  const rows = await sql`
    SELECT id FROM financial_partners WHERE api_slug = 'presenca' LIMIT 1
  `;
  return rows[0] ? String(rows[0].id) : null;
}

export async function resolvePresencaAttemptByApplication(
  applicationId: string
): Promise<PresencaAttemptContext | null> {
  const rows = await sql`
    SELECT
      fa.id AS attempt_id,
      fa.application_id,
      fa.partner_id,
      fa.external_id,
      fa.external_transaction_id,
      fa.external_status,
      fa.external_step,
      fa.resposta,
      pr.url_externa AS signing_url
    FROM funding_attempts fa
    JOIN financial_partners fp ON fp.id = fa.partner_id
    LEFT JOIN proposals pr
      ON pr.application_id = fa.application_id
     AND pr.funding_attempt_id = fa.id
     AND pr.selecionada = true
    WHERE fa.application_id = ${applicationId}::uuid
      AND fp.api_slug = 'presenca'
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
    applicationId: String(row.application_id),
    partnerId: String(row.partner_id),
    externalId: row.external_id ? String(row.external_id) : null,
    transactionId: row.external_transaction_id ? String(row.external_transaction_id) : null,
    externalStatus: row.external_status ? String(row.external_status) : null,
    externalStep: row.external_step ? String(row.external_step) : null,
    signingUrl: row.signing_url ? String(row.signing_url) : null,
    resposta: isRecord(row.resposta) ? row.resposta : {},
  };
}

interface LoadedApplicationForPresenca {
  id: string;
  protocol: string;
  valorFinanciado: number;
  entrada: number;
  creditModality: string | null;
  stage2Data: Record<string, unknown>;
  patient: {
    nome: string;
    cpf: string;
    email: string;
    celular: string;
    dataNascimento: string;
    nomeMae: string;
    sexo: 'M' | 'F';
    cep: string;
    logradouro: string;
    numero: string;
    complemento: string;
    bairro: string;
    cidade: string;
    estado: string;
    rendaMensal: number;
    chavePix: string;
    bancoNome: string;
    bancoAgencia: string;
    bancoConta: string;
  };
}

async function loadApplicationForPresenca(
  where: { applicationId?: string; protocol?: string }
): Promise<LoadedApplicationForPresenca | null> {
  const rows = where.applicationId
    ? await sql`
        SELECT
          a.id, a.protocol, a.valor_financiado, a.entrada, a.credit_modality, a.stage2_data,
          p.nome, p.cpf, p.email, p.celular, p.telefone, p.data_nascimento,
          p.nome_mae, p.sexo, p.cep, p.logradouro, p.numero, p.complemento,
          p.bairro, p.cidade, p.estado, p.renda_mensal
        FROM applications a
        JOIN patients p ON p.id = a.patient_id
        WHERE a.id = ${where.applicationId}::uuid
        LIMIT 1
      `
    : await sql`
        SELECT
          a.id, a.protocol, a.valor_financiado, a.entrada, a.credit_modality, a.stage2_data,
          p.nome, p.cpf, p.email, p.celular, p.telefone, p.data_nascimento,
          p.nome_mae, p.sexo, p.cep, p.logradouro, p.numero, p.complemento,
          p.bairro, p.cidade, p.estado, p.renda_mensal
        FROM applications a
        JOIN patients p ON p.id = a.patient_id
        WHERE a.protocol = ${where.protocol || ''}
        LIMIT 1
      `;

  const row = rows[0];
  if (!row) return null;

  const s2 = isRecord(row.stage2_data) ? row.stage2_data : {};
  const str = (primary: unknown, fallback: unknown) =>
    String(primary ?? fallback ?? '').trim();

  return {
    id: String(row.id),
    protocol: String(row.protocol),
    valorFinanciado: Number(row.valor_financiado ?? 0),
    entrada: Number(row.entrada ?? 0),
    creditModality: row.credit_modality ? String(row.credit_modality) : null,
    stage2Data: s2,
    patient: {
      nome: str(s2.nome, row.nome),
      cpf: normalizePresencaCpf(str(s2.cpfCnpj, row.cpf)),
      email: str(s2.email, row.email).toLowerCase(),
      celular: str(s2.celular, row.celular || row.telefone),
      dataNascimento: formatPresencaDate((s2.dataNascimento ?? row.data_nascimento) as string | Date | null),
      nomeMae: str(s2.nomeMae, row.nome_mae),
      sexo: normalizePresencaSexo(str(s2.sexo, row.sexo)),
      cep: str(s2.cep, row.cep),
      logradouro: str(s2.logradouro, row.logradouro),
      numero: str(s2.numero, row.numero),
      complemento: str(s2.complemento, row.complemento),
      bairro: str(s2.bairro, row.bairro),
      cidade: str(s2.cidade, row.cidade),
      estado: str(s2.estado, row.estado),
      rendaMensal: Number(s2.rendaMensal ?? row.renda_mensal ?? 0) || 0,
      chavePix: str(s2.chavePix, ''),
      bancoNome: str(s2.bancoNome, ''),
      bancoAgencia: str(s2.bancoAgencia, ''),
      bancoConta: str(s2.bancoConta, ''),
    },
  };
}

async function ensurePresencaAttempt(
  applicationId: string,
  valorSolicitado: number
): Promise<{ attemptId: string; partnerId: string; existingResposta: Record<string, unknown> }> {
  const existing = await resolvePresencaAttemptByApplication(applicationId);
  if (existing) {
    return {
      attemptId: existing.attemptId,
      partnerId: existing.partnerId,
      existingResposta: existing.resposta,
    };
  }

  const partnerId = await resolvePresencaPartnerId();
  if (!partnerId) {
    throw new PresencaApiError('Parceiro Presença Bank não cadastrado em financial_partners.', 404);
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

// ─── Fluxos Operacionais de Backoffice (Admin) ───────────────────────────────

/**
 * Gera (ou renova) o Termo Dataprev (CLT) para uma solicitação e salva na `funding_attempts`.
 */
export async function generatePresencaTermForApplication(
  applicationId: string
): Promise<{ autorizacaoId: string; shortUrl: string; attemptId: string }> {
  const app = await loadApplicationForPresenca({ applicationId });
  if (!app) {
    throw new PresencaApiError('Solicitação não encontrada.', 404);
  }

  const termo = await generatePresencaCltTerm({
    cpf: app.patient.cpf,
    nome: app.patient.nome,
    telefone: app.patient.celular,
  });

  const { attemptId, existingResposta } = await ensurePresencaAttempt(
    applicationId,
    app.valorFinanciado
  );

  const mergedResposta = {
    ...existingResposta,
    termo: {
      autorizacaoId: termo.autorizacaoId,
      shortUrl: termo.shortUrl,
      generatedAt: new Date().toISOString(),
    },
  };

  await sql`
    UPDATE funding_attempts
    SET
      external_id = COALESCE(external_id, ${termo.autorizacaoId}),
      external_step = COALESCE(NULLIF(external_step, ''), 'TERMO_DATAPREV_GERADO'),
      resposta = ${JSON.stringify(mergedResposta)}::jsonb,
      motivo = 'Aguardando assinatura do Termo Dataprev pelo cliente.',
      updated_at = NOW()
    WHERE id = ${attemptId}::uuid
  `;

  return { ...termo, attemptId };
}

/**
 * Executa Passos 03 + 04 + 05 (v6) CLT para uma solicitação e cria/atualiza as propostas no banco.
 */
export async function runPresencaCltSimulationForApplication(
  applicationId: string,
  options: { valorParcelaDesejado?: number; createdByUserId?: string | null } = {}
): Promise<{
  attemptId: string;
  vinculo: PresencaCltVinculo;
  margem: PresencaCltMarginResponse;
  tables: PresencaSimulationTable[];
  offersInserted: number;
}> {
  const app = await loadApplicationForPresenca({ applicationId });
  if (!app) {
    throw new PresencaApiError('Solicitação não encontrada.', 404);
  }

  const startedAt = Date.now();
  const { attemptId, partnerId, existingResposta } = await ensurePresencaAttempt(
    applicationId,
    app.valorFinanciado
  );

  const vinculosRes = await consultPresencaCltVinculos(app.patient.cpf);
  if (vinculosRes.mode === 'async') {
    throw new PresencaApiError(
      vinculosRes.message || 'Consulta CLT enviada em modo assíncrono — aguarde o webhook.',
      202,
      { code: 'CONSULTA_EM_PROCESSAMENTO', emProcessamento: true }
    );
  }

  const chosenVinculo =
    vinculosRes.vinculos.find(v => v.elegivel) || vinculosRes.vinculos[0];
  if (!chosenVinculo) {
    throw new PresencaApiError(
      'Nenhum vínculo empregatício CLT localizado para este CPF na Dataprev.',
      400,
      { code: 'VINCULO_NAO_ENCONTRADO' }
    );
  }

  const margem = await consultPresencaCltMargin({
    cpf: app.patient.cpf,
    matricula: chosenVinculo.matricula,
    cnpj: chosenVinculo.numeroInscricaoEmpregador,
  });

  if (!Number.isFinite(margem.valorMargemDisponivel) || margem.valorMargemDisponivel <= 0) {
    throw new PresencaApiError(
      'Margem consignável disponível zerada ou insuficiente para este vínculo.',
      400,
      { code: 'MARGEM_OU_VALOR_INSUFICIENTE' }
    );
  }

  const phone = splitBrazilianPhone(app.patient.celular);
  const targetInstallment =
    options.valorParcelaDesejado && options.valorParcelaDesejado > 0
      ? Math.min(options.valorParcelaDesejado, margem.valorMargemDisponivel)
      : margem.valorMargemDisponivel;

  const simPayload: PresencaCltSimulationPayload = {
    tomador: {
      telefone: { ddd: phone.ddd, numero: phone.numero },
      cpf: app.patient.cpf,
      nome: app.patient.nome,
      dataNascimento: formatPresencaDate(margem.dataNascimento) || app.patient.dataNascimento,
      nomeMae: String(margem.nomeMae || app.patient.nomeMae || '').trim(),
      email: app.patient.email,
      sexo: normalizePresencaSexo(margem.sexo || app.patient.sexo),
      vinculoEmpregaticio: {
        cnpjEmpregador: margem.cnpjEmpregador,
        registroEmpregaticio: margem.registroEmpregaticio,
      },
      dadosBancarios: {
        codigoBanco: null,
        agencia: null,
        conta: null,
        digitoConta: null,
        formaCredito: null,
      },
      // Regra oficial: nunca enviar null no endereço da simulação
      endereco: buildPresencaEndereco(app.patient),
    },
    proposta: {
      valorSolicitado: 0,
      quantidadeParcelas: 0,
      produtoId: PRESENCA_PRODUCTS.CLT.id,
      valorParcela: Math.round(targetInstallment * 100) / 100,
    },
    documentos: [],
  };

  const tables = await simulatePresencaCltTables(simPayload);
  const offers = mapCltTablesToHubOffers(tables, app.entrada);
  const elapsedMs = Date.now() - startedAt;

  const mergedResposta = {
    ...existingResposta,
    product: 'clt',
    vinculos: vinculosRes.vinculos,
    selectedVinculo: chosenVinculo,
    margem,
    tables,
    simulatedAt: new Date().toISOString(),
  };

  await sql`
    UPDATE funding_attempts
    SET
      status = ${offers.length > 0 ? 'PRE_APPROVED' : 'REJECTED'},
      external_step = ${offers.length > 0 ? 'TABELAS_DISPONIVEIS' : 'SEM_TABELAS'},
      resposta = ${JSON.stringify(mergedResposta)}::jsonb,
      motivo = ${offers.length > 0 ? null : 'Nenhuma tabela CLT disponível para a margem consultada.'},
      responded_at = NOW(),
      response_time_ms = ${elapsedMs},
      updated_at = NOW()
    WHERE id = ${attemptId}::uuid
  `;

  // Inativar propostas anteriores não selecionadas deste attempt antes de gravar as novas
  await sql`
    UPDATE proposals
    SET ativa = false
    WHERE application_id = ${applicationId}::uuid
      AND funding_attempt_id = ${attemptId}::uuid
      AND selecionada = false
  `;

  let offersInserted = 0;
  for (const offer of offers) {
    const validadeAt = new Date(Date.now() + (offer.validadeHoras || 24) * 3600 * 1000).toISOString();
    await sql`
      INSERT INTO proposals (
        application_id, partner_id, funding_attempt_id,
        valor_financiado, entrada, parcelas, valor_parcela,
        taxa_mensal, cet_anual, valor_total, validade,
        external_option_id, ativa, created_by
      ) VALUES (
        ${applicationId}::uuid, ${partnerId}::uuid, ${attemptId}::uuid,
        ${offer.valorFinanciado}, ${offer.entrada}, ${offer.parcelas}, ${offer.valorParcela},
        ${offer.taxaMensal ?? null}, ${offer.cetAnual ?? null}, ${offer.valorTotal}, ${validadeAt},
        ${offer.externalOptionId}, true, ${options.createdByUserId || null}
      )
    `;
    offersInserted++;
  }

  return {
    attemptId,
    vinculo: chosenVinculo,
    margem,
    tables,
    offersInserted,
  };
}

/**
 * Executa simulação completa de Antecipação FGTS para uma solicitação e salva na `funding_attempts`.
 */
export async function runPresencaFgtsSimulationForApplication(
  applicationId: string
): Promise<{
  attemptId: string;
  agrupamentos: PresencaFgtsAgrupamento[];
  simulacoes: PresencaFgtsSimulacaoItem[];
}> {
  const app = await loadApplicationForPresenca({ applicationId });
  if (!app) {
    throw new PresencaApiError('Solicitação não encontrada.', 404);
  }

  const startedAt = Date.now();
  const { attemptId, existingResposta } = await ensurePresencaAttempt(
    applicationId,
    app.valorFinanciado
  );

  const result = await simulatePresencaFgtsAllTables(app.patient.cpf, false);
  const mergedResposta = {
    ...existingResposta,
    fgts: {
      agrupamentos: result.agrupamentos,
      simulacoes: result.simulacoes,
      simulatedAt: new Date().toISOString(),
    },
  };

  await sql`
    UPDATE funding_attempts
    SET
      status = ${result.simulacoes.length > 0 ? 'PRE_APPROVED' : 'REJECTED'},
      external_step = ${result.simulacoes.length > 0 ? 'FGTS_TABELAS_DISPONIVEIS' : 'FGTS_SEM_SALDO'},
      resposta = ${JSON.stringify(mergedResposta)}::jsonb,
      responded_at = NOW(),
      response_time_ms = ${Date.now() - startedAt},
      updated_at = NOW()
    WHERE id = ${attemptId}::uuid
  `;

  return { attemptId, ...result };
}

/**
 * Passo 06 CLT: Cria efetivamente a operação no Presença Bank (`POST /v3/operacoes`) e busca o link de formalização.
 */
export async function createPresencaCltOperationForApplication(
  applicationId: string,
  input: {
    tabelaId: number;
    prazo: number;
    valorParcela: number;
    type?: string;
    formaCredito?: PresencaFormaCredito;
    chavePix?: string;
    codigoBanco?: string;
    agencia?: string;
    conta?: string;
    digitoConta?: string;
  }
): Promise<{ operacaoId: string; formalizationLink: string | null }> {
  const app = await loadApplicationForPresenca({ applicationId });
  if (!app) {
    throw new PresencaApiError('Solicitação não encontrada.', 404);
  }

  const { attemptId, existingResposta } = await ensurePresencaAttempt(
    applicationId,
    app.valorFinanciado
  );

  const cachedMargem = isRecord(existingResposta.margem)
    ? (existingResposta.margem as unknown as PresencaCltMarginResponse)
    : null;
  const cachedVinculo = isRecord(existingResposta.selectedVinculo)
    ? (existingResposta.selectedVinculo as unknown as PresencaCltVinculo)
    : null;

  if (!cachedMargem?.cnpjEmpregador || !cachedMargem?.registroEmpregaticio) {
    throw new PresencaApiError(
      'Consulte primeiro os vínculos e a margem CLT (Passos 3 e 4) antes de criar a operação.',
      400,
      { code: 'CONSULTA_MARGEM_NAO_REALIZADA' }
    );
  }

  const endereco = buildPresencaEndereco(app.patient);
  if (!endereco.cep || !endereco.rua || !endereco.numero || !endereco.cidade || !endereco.estado) {
    throw new PresencaApiError(
      'Endereço completo do paciente (CEP, rua, número, cidade e UF) é obrigatório para criar a operação no Presença Bank.',
      400,
      { code: 'DADOS_CADASTRAIS_INVALIDOS' }
    );
  }

  const phone = splitBrazilianPhone(app.patient.celular);
  if (phone.ddd.length !== 2 || phone.numero.length < 8 || !app.patient.email) {
    throw new PresencaApiError(
      'Telefone com DDD e e-mail do tomador são obrigatórios no Presença Bank.',
      400,
      { code: 'DADOS_CADASTRAIS_INVALIDOS' }
    );
  }

  const dadosBancarios = buildPresencaDadosBancarios({
    formaCredito: input.formaCredito || PRESENCA_FORMA_CREDITO.PIX,
    chavePix: input.chavePix || app.patient.chavePix,
    fallbackCpf: app.patient.cpf,
    codigoBanco: input.codigoBanco || app.patient.bancoNome,
    agencia: input.agencia || app.patient.bancoAgencia,
    conta: input.conta || app.patient.bancoConta,
    digitoConta: input.digitoConta,
  });

  if (!dadosBancarios.formaCredito) {
    throw new PresencaApiError(
      'Informe uma chave PIX ou conta bancária válida para recebimento do crédito.',
      400,
      { code: 'DADOS_CADASTRAIS_INVALIDOS' }
    );
  }

  const payload: PresencaCreateCltOperationPayload = {
    type: (input.type || 'credito-privado-v2').trim(),
    tomador: {
      cpf: app.patient.cpf,
      nome: app.patient.nome,
      telefone: { ddd: phone.ddd, numero: phone.numero },
      dataNascimento: formatPresencaDate(cachedMargem.dataNascimento) || app.patient.dataNascimento,
      email: app.patient.email,
      sexo: normalizePresencaSexo(cachedMargem.sexo || app.patient.sexo),
      nomeMae: String(cachedMargem.nomeMae || app.patient.nomeMae || '').trim(),
      vinculoEmpregaticio: {
        cnpjEmpregador: cachedMargem.cnpjEmpregador || cachedVinculo?.numeroInscricaoEmpregador || '',
        registroEmpregaticio: cachedMargem.registroEmpregaticio || cachedVinculo?.matricula || '',
        valorRenda: Number(cachedMargem.valorMargemBase || app.patient.rendaMensal || 0),
      },
      dadosBancarios,
      endereco,
    },
    proposta: {
      valorSolicitado: 0,
      quantidadeParcelas: input.prazo,
      produtoId: PRESENCA_PRODUCTS.CLT.id,
      valorParcela: Math.round(input.valorParcela * 100) / 100,
      tabelaId: input.tabelaId,
    },
    documentos: [],
  };

  const created = await createPresencaOperation(payload);
  const operacaoId = String(created.id);

  // Tenta obter o link de formalização imediatamente (pode ainda não estar disponível no 1º segundo)
  const formalizationLink = await getPresencaFormalizationLink(operacaoId).catch(() => null);

  const mergedResposta = {
    ...existingResposta,
    operacao: {
      id: created.id,
      tabelaId: input.tabelaId,
      prazo: input.prazo,
      valorParcela: input.valorParcela,
      type: payload.type,
      createdAt: new Date().toISOString(),
      formalizationLink,
    },
  };

  await sql`
    UPDATE funding_attempts
    SET
      external_transaction_id = ${operacaoId},
      external_status = 'Criada',
      external_step = ${formalizationLink ? 'ASSINATURA_DISPONIVEL' : 'AGUARDANDO_LINK_FORMALIZACAO'},
      resposta = ${JSON.stringify(mergedResposta)}::jsonb,
      updated_at = NOW()
    WHERE id = ${attemptId}::uuid
  `;

  if (formalizationLink) {
    await sql`
      UPDATE applications
      SET
        contract_url = ${formalizationLink},
        contract_provider = 'Presença Bank',
        contract_id = ${operacaoId},
        contract_status = CASE
          WHEN contract_status = 'SIGNED' THEN contract_status
          ELSE 'SENT'::contract_status
        END,
        updated_at = NOW()
      WHERE id = ${applicationId}::uuid
    `;
  }

  return { operacaoId, formalizationLink };
}

// ─── PartnerAdapter (Plug-and-Play no Hub multi-financeiras Benavera) ────────

export const presencaAdapter: PartnerAdapter = {
  slug: 'presenca',

  isConfigured(): boolean {
    return getPresencaConfig() !== null;
  },

  async quote(applicant: HubApplicant, signal: AbortSignal): Promise<QuoteResult> {
    const cfg = getPresencaConfig();
    if (!cfg) {
      return {
        status: 'ERROR',
        offers: [],
        motivo: 'Integração Presença Bank não configurada (PRESENCA_API_KEY pendente).',
        raw: { error: 'NOT_CONFIGURED' },
      };
    }

    // Se a modalidade da solicitação for explicitamente Conta de Luz, Presença não atua nessa linha
    if (applicant.creditModality === 'CREDITO_PESSOAL_CONTA_LUZ') {
      return {
        status: 'REJECTED',
        offers: [],
        motivo: 'Presença Bank atua exclusivamente em CLT, Consignado (INSS/SIAPE) e FGTS.',
        raw: { skippedByModality: applicant.creditModality },
      };
    }

    const cpf = normalizePresencaCpf(applicant.patient.cpf);
    if (cpf.length !== 11) {
      return {
        status: 'ERROR',
        offers: [],
        motivo: 'CPF inválido para consulta no Presença Bank.',
        raw: { error: 'INVALID_CPF' },
      };
    }

    try {
      // Passo 3: Consultar vínculos CLT (requer termo Dataprev previamente assinado)
      const vinculosRes = await consultPresencaCltVinculos(cpf, { signal });
      if (vinculosRes.mode === 'async') {
        return {
          status: 'ERROR',
          externalId: vinculosRes.requestKey,
          offers: [],
          motivo: 'Consulta CLT em processamento assíncrono — aguardando retorno via webhook.',
          raw: { asyncRequestKey: vinculosRes.requestKey, emProcessamento: true },
        };
      }

      const chosenVinculo =
        vinculosRes.vinculos.find(v => v.elegivel) || vinculosRes.vinculos[0];
      if (!chosenVinculo) {
        return {
          status: 'REJECTED',
          offers: [],
          motivo: 'Nenhum vínculo empregatício CLT ativo localizado na Dataprev.',
          raw: { code: 'VINCULO_NAO_ENCONTRADO', vinculos: vinculosRes.vinculos },
        };
      }

      // Passo 4: Consultar margem do vínculo
      const margem = await consultPresencaCltMargin(
        {
          cpf,
          matricula: chosenVinculo.matricula,
          cnpj: chosenVinculo.numeroInscricaoEmpregador,
        },
        signal
      );

      if (!Number.isFinite(margem.valorMargemDisponivel) || margem.valorMargemDisponivel <= 0) {
        return {
          status: 'REJECTED',
          offers: [],
          motivo: 'Margem consignável disponível insuficiente no vínculo CLT.',
          raw: { code: 'MARGEM_OU_VALOR_INSUFICIENTE', selectedVinculo: chosenVinculo, margem },
        };
      }

      // Passo 5 (v6): Consultar tabelas disponíveis
      const phone = splitBrazilianPhone(applicant.patient.celular);
      const simPayload: PresencaCltSimulationPayload = {
        tomador: {
          telefone: { ddd: phone.ddd, numero: phone.numero },
          cpf,
          nome: applicant.patient.nome,
          dataNascimento:
            formatPresencaDate(margem.dataNascimento) ||
            formatPresencaDate(applicant.patient.dataNascimento),
          nomeMae: String(margem.nomeMae || applicant.patient.nomeMae || '').trim(),
          email: applicant.patient.email,
          sexo: normalizePresencaSexo(margem.sexo || applicant.patient.sexo),
          vinculoEmpregaticio: {
            cnpjEmpregador: margem.cnpjEmpregador,
            registroEmpregaticio: margem.registroEmpregaticio,
          },
          dadosBancarios: {
            codigoBanco: null,
            agencia: null,
            conta: null,
            digitoConta: null,
            formaCredito: null,
          },
          endereco: buildPresencaEndereco(applicant.patient),
        },
        proposta: {
          valorSolicitado: 0,
          quantidadeParcelas: 0,
          produtoId: PRESENCA_PRODUCTS.CLT.id,
          valorParcela: Math.round(margem.valorMargemDisponivel * 100) / 100,
        },
        documentos: [],
      };

      const tables = await simulatePresencaCltTables(simPayload, signal);
      const offers = mapCltTablesToHubOffers(tables, applicant.entrada);

      if (offers.length === 0) {
        return {
          status: 'REJECTED',
          offers: [],
          motivo: 'Nenhuma tabela de crédito CLT elegível retornada pelo Presença Bank.',
          raw: { selectedVinculo: chosenVinculo, margem, tables },
        };
      }

      return {
        status: 'OFFERS',
        offers,
        raw: {
          product: 'clt',
          selectedVinculo: chosenVinculo,
          margem,
          tables,
        },
      };
    } catch (err) {
      if (err instanceof PresencaApiError) {
        const kind = classifyPresencaError(err.code, err.message);

        // Caso mais comum no CLT: cliente ainda não assinou o Termo Dataprev!
        // Gera o shortUrl automaticamente para a mesa/clínica enviar ao cliente!
        if (kind === 'TERM_REQUIRED') {
          try {
            const termo = await generatePresencaCltTerm(
              {
                cpf,
                nome: applicant.patient.nome,
                telefone: applicant.patient.celular,
              },
              signal
            );
            return {
              status: 'ERROR',
              externalId: termo.autorizacaoId,
              offers: [],
              motivo:
                'Aguardando assinatura do Termo Dataprev pelo cliente (link gerado no Painel Presença Bank).',
              raw: {
                code: err.code || 'TERMO_INVALIDO_OU_AUSENTE',
                termo: {
                  autorizacaoId: termo.autorizacaoId,
                  shortUrl: termo.shortUrl,
                  generatedAt: new Date().toISOString(),
                },
              },
            };
          } catch (termErr) {
            const termMsg = termErr instanceof Error ? termErr.message : err.message;
            return {
              status: 'ERROR',
              offers: [],
              motivo: `Termo Dataprev pendente e falha ao gerar link: ${termMsg.slice(0, 180)}`,
              raw: { code: err.code || 'TERMO_INVALIDO_OU_AUSENTE', error: termMsg },
            };
          }
        }

        if (kind === 'REJECTED') {
          return {
            status: 'REJECTED',
            offers: [],
            motivo: describePresencaError(err.code, err.message),
            raw: { code: err.code, errorCodes: err.errorCodes, message: err.message },
          };
        }

        return {
          status: 'ERROR',
          offers: [],
          motivo: describePresencaError(err.code, err.message),
          raw: {
            code: err.code,
            errorCodes: err.errorCodes,
            emProcessamento: err.emProcessamento,
            message: err.message,
          },
        };
      }

      const message = err instanceof Error ? err.message : 'Erro desconhecido no Presença Bank.';
      return {
        status: 'ERROR',
        offers: [],
        motivo: message.slice(0, 200),
        raw: { error: message.slice(0, 200) },
      };
    }
  },

  async authorize(externalOptionId: string, orderId: string): Promise<AuthorizeResult> {
    const parsed = parsePresencaOptionId(externalOptionId);
    if (!parsed) {
      throw new PresencaApiError(
        `externalOptionId inválido para Presença Bank: ${externalOptionId}`,
        400
      );
    }

    const app = await loadApplicationForPresenca({ protocol: orderId });
    if (!app) {
      throw new PresencaApiError(`Solicitação ${orderId} não localizada para efetivação.`, 404);
    }

    if (parsed.product === 'clt') {
      const created = await createPresencaCltOperationForApplication(app.id, {
        tabelaId: parsed.tabelaId,
        prazo: parsed.prazo,
        valorParcela: parsed.valorParcela,
        type: parsed.type,
      });

      return {
        externalTransactionId: created.operacaoId,
        redirectUrl: created.formalizationLink || undefined,
        raw: {
          operacaoId: created.operacaoId,
          status: created.formalizationLink ? 'Aguardando assinaturas' : 'Criada',
          linkFormalizacao: created.formalizationLink,
        },
      };
    }

    throw new PresencaApiError(
      `Produto ${parsed.product} requer efetivação pelo Painel Operacional Presença Bank.`,
      400
    );
  },

  async getStatus(externalTransactionId: string): Promise<PartnerStatus> {
    const detail = await getPresencaOperationDetail(externalTransactionId);
    const statusId = typeof detail.status?.id === 'number' ? detail.status.id : null;
    const statusName =
      (typeof detail.status?.name === 'string' && detail.status.name.trim()) ||
      (typeof detail.status?.nome === 'string' && detail.status.nome.trim()) ||
      null;

    const meta = getPresencaStatusMeta(statusId, statusName);
    const formalizationLink = sanitizePresencaHttpsUrl(detail.formalizacao?.link || null);

    return {
      normalized: meta.normalized,
      externalStatus: statusName || meta.nome,
      step: meta.step,
      raw: {
        id: detail.id,
        statusId,
        statusName: statusName || meta.nome,
        linkFormalizacao: formalizationLink,
        valorLiberado: detail.valorLiberado ?? null,
        valorParcela: detail.valorParcela ?? null,
        quantidadeParcelas: detail.quantidadeParcelas ?? null,
        motivoCancelamento: detail.motivoCancelamento ?? null,
        pendencia: detail.pendencia ?? null,
        ccbUrl: detail.ccbUrl ?? null,
        isDisbursed: Boolean(meta.isDisbursed),
        needsFormalizationLink: Boolean(meta.needsFormalizationLink),
      },
    };
  },

  async cancel(_externalTransactionId: string): Promise<void> {
    // A API pública oficial do Presença Bank não expõe endpoint DELETE/POST de cancelamento externo;
    // cancelamentos são processados pela mesa no Portal Presença e refletidos via webhook (status 7).
  },
};
