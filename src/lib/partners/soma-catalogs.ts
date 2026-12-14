// src/lib/partners/soma-catalogs.ts
// Catálogos oficiais da API Soma BP2 v2.2.0 (https://api.somabp2.com.br/docs/soma/json)

import type { PartnerStatus } from './types';

export const SOMA_BANCARIZADORAS = ['CELCOIN', 'J17', 'UY3', '321BANK'] as const;
export type SomaBancarizadora = (typeof SOMA_BANCARIZADORAS)[number];

export const SOMA_DIRECT_BANCARIZADORAS = ['UY3', 'CELCOIN'] as const;
export type SomaDirectBancarizadora = (typeof SOMA_DIRECT_BANCARIZADORAS)[number];

export type SomaTipoCalculo = 'VALOR_PARCELA' | 'VALOR_LIQUIDO' | 'VALOR_BRUTO';
export type SomaTipoConta = 'POUPANCA' | 'CONTA_CORRENTE' | 'CONTA_PAGAMENTO';
export type SomaTipoPix = 'CPF' | 'TELEFONE' | 'EMAIL' | 'CHAVE_ALEATORIA' | 'AGENCIA_CONTA';
export type SomaEstadoCivil =
  | 'SOLTEIRO'
  | 'CASADO'
  | 'DIVORCIADO'
  | 'VIUVO'
  | 'SEPARADO'
  | 'UNIAO_ESTAVEL';

export type SomaJornadaAcao =
  | 'SIMULAR'
  | 'GERAR_PROPOSTA'
  | 'EXPLORAR_PROXIMA_BANCA'
  | 'GERAR_NOVA_PROPOSTA';

export const SOMA_WEBHOOK_EVENTS = [
  'PROPOSTA_STATUS_ALTERADO',
  'CONSULTA_STATUS_ALTERADO',
  'JORNADA_STATUS_ALTERADO',
  'NOTIFICACAO_STATUS_ALTERADO',
] as const;

/**
 * Códigos oficiais IBGE das 27 Unidades Federativas (campo `endEstadoId` em POST /v2/externo/clientes).
 */
export const IBGE_UF_CODES: Readonly<Record<string, number>> = {
  RO: 11,
  AC: 12,
  AM: 13,
  RR: 14,
  PA: 15,
  AP: 16,
  TO: 17,
  MA: 21,
  PI: 22,
  CE: 23,
  RN: 24,
  PB: 25,
  PE: 26,
  AL: 27,
  SE: 28,
  BA: 29,
  MG: 31,
  ES: 32,
  RJ: 33,
  SP: 35,
  PR: 41,
  SC: 42,
  RS: 43,
  MS: 50,
  MT: 51,
  GO: 52,
  DF: 53,
};

export function resolveIbgeUfCode(uf: string | null | undefined): number | null {
  const clean = String(uf || '').trim().toUpperCase().slice(0, 2);
  return IBGE_UF_CODES[clean] ?? null;
}

export interface SomaStatusMeta {
  label: string;
  normalized: PartnerStatus['normalized'];
  step: string;
  tone: 'info' | 'warning' | 'success' | 'danger';
  description: string;
  isDisbursed?: boolean;
}

/**
 * Catálogo oficial de status da Consulta Unificada (Jornada — statusId 1..9).
 */
export const SOMA_JORNADA_STATUSES: Readonly<Record<number, SomaStatusMeta>> = {
  7: {
    label: 'Aguardando Aceite',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_ACEITE',
    tone: 'warning',
    description: 'Assinatura do termo pendente pelo cliente no linkAceite (expira em 24h).',
  },
  1: {
    label: 'Em Andamento',
    normalized: 'IN_PROGRESS',
    step: 'CONSULTA_EM_ANDAMENTO',
    tone: 'info',
    description: 'Consulta em andamento na cascata de bancarizadoras (CELCOIN → J17 → UY3 → 321BANK).',
  },
  2: {
    label: 'Elegível',
    normalized: 'IN_PROGRESS',
    step: 'MARGEM_ELEGIVEL',
    tone: 'success',
    description: 'Margem aprovada! Simulação e cadastro de proposta liberados.',
  },
  3: {
    label: 'Gerou Proposta',
    normalized: 'IN_PROGRESS',
    step: 'PROPOSTA_CRIADA',
    tone: 'info',
    description: 'Proposta cadastrada na bancarizadora — acompanhe a formalização e o pagamento.',
  },
  4: {
    label: 'Proposta Paga',
    normalized: 'APPROVED',
    step: 'PROPOSTA_PAGA',
    tone: 'success',
    description: 'Crédito pago / integrado pela bancarizadora via Soma BP2.',
    isDisbursed: true,
  },
  5: {
    label: 'Não Elegível',
    normalized: 'DENIED',
    step: 'NAO_ELEGIVEL',
    tone: 'danger',
    description: 'Nenhuma bancarizadora da cascata aprovou margem para este CPF.',
  },
  6: {
    label: 'Erro',
    normalized: 'IN_PROGRESS',
    step: 'ERRO_CONSULTA',
    tone: 'warning',
    description: 'Sem resultado das bancarizadoras — a plataforma retenta ou permite reprocessar.',
  },
  8: {
    label: 'Expirada',
    normalized: 'ABANDONED',
    step: 'JORNADA_EXPIRADA',
    tone: 'danger',
    description: 'Termo de aceite não foi assinado no prazo de 24 horas.',
  },
  9: {
    label: 'Proposta Cancelada',
    normalized: 'CANCELLED',
    step: 'PROPOSTA_CANCELADA',
    tone: 'danger',
    description: 'Proposta cancelada — é possível gerar nova proposta ou explorar a próxima bancarizadora.',
  },
};

/**
 * Catálogo oficial de status da Consulta por Bancarizadora (conStatusId 1..8).
 */
export const SOMA_CONSULTA_STATUSES: Readonly<Record<number, SomaStatusMeta>> = {
  1: {
    label: 'Aguardando Aceite',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_ACEITE',
    tone: 'warning',
    description: 'Enviar o link de aceite ao cliente.',
  },
  2: {
    label: 'Aguardando Margem',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_MARGEM',
    tone: 'info',
    description: 'Cliente aceitou o termo; aguardando retorno da margem pela bancarizadora.',
  },
  3: {
    label: 'Elegível',
    normalized: 'IN_PROGRESS',
    step: 'MARGEM_ELEGIVEL',
    tone: 'success',
    description: 'Margem disponível aprovada — pronto para simular.',
  },
  4: {
    label: 'Não Elegível',
    normalized: 'DENIED',
    step: 'NAO_ELEGIVEL',
    tone: 'danger',
    description: 'Cliente não elegível nesta bancarizadora.',
  },
  5: {
    label: 'Gerou Proposta',
    normalized: 'IN_PROGRESS',
    step: 'PROPOSTA_CRIADA',
    tone: 'info',
    description: 'Proposta cadastrada a partir desta consulta.',
  },
  6: {
    label: 'Erro',
    normalized: 'IN_PROGRESS',
    step: 'ERRO_CONSULTA',
    tone: 'warning',
    description: 'Bancarizadora não retornou resultado.',
  },
  7: {
    label: 'Proposta Paga',
    normalized: 'APPROVED',
    step: 'PROPOSTA_PAGA',
    tone: 'success',
    description: 'Proposta paga com sucesso.',
    isDisbursed: true,
  },
  8: {
    label: 'Proposta Cancelada',
    normalized: 'CANCELLED',
    step: 'PROPOSTA_CANCELADA',
    tone: 'danger',
    description: 'Proposta cancelada ou estornada.',
  },
};

/**
 * Códigos oficiais de bloqueio de negócio (HTTP 422) da Soma BP2.
 */
export const SOMA_BUSINESS_ERROR_CODES: Readonly<Record<string, string>> = {
  CONSULTAS_BLOQUEADAS: 'Consultas temporariamente pausadas na Soma BP2 para manutenção.',
  MACICA_DATAPREV: 'Janela de manutenção periódica (maciça) da Dataprev — tente novamente após a janela.',
  NAO_PERTURBE_CPF: 'CPF bloqueado na lista de restrição Não Perturbe.',
  NAO_PERTURBE_TELEFONE: 'Telefone bloqueado na lista de restrição Não Perturbe.',
  CLIENTE_DADOS_INCOMPLETOS: 'Faltam dados cadastrais complementares obrigatórios para esta bancarizadora.',
  BANCA_COM_PROPOSTA: 'Já existe proposta nesta bancarizadora — use gerar nova proposta.',
};

function stripAccentsUpper(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
}

export function getSomaJornadaStatusMeta(
  statusId?: number | null,
  statusNome?: string | null
): SomaStatusMeta {
  if (typeof statusId === 'number' && SOMA_JORNADA_STATUSES[statusId]) {
    return SOMA_JORNADA_STATUSES[statusId];
  }
  return getSomaPropostaStatusMeta(statusNome);
}

export function getSomaConsultaStatusMeta(
  statusId?: number | null,
  statusNome?: string | null
): SomaStatusMeta {
  if (typeof statusId === 'number' && SOMA_CONSULTA_STATUSES[statusId]) {
    return SOMA_CONSULTA_STATUSES[statusId];
  }
  return getSomaPropostaStatusMeta(statusNome);
}

/**
 * Normaliza status de proposta da Soma BP2 (que unifica CELCOIN, J17, UY3 e 321BANK).
 */
export function getSomaPropostaStatusMeta(
  statusNome?: string | null,
  opts: { proIntegradaEm?: string | null; proCanceladaEm?: string | null } = {}
): SomaStatusMeta {
  const rawLabel = (statusNome || '').trim() || 'Em andamento';
  const upper = stripAccentsUpper(rawLabel);

  if (
    opts.proIntegradaEm ||
    upper === 'PAGA' ||
    upper === 'PROPOSTA PAGA' ||
    upper.includes('INTEGRADA') ||
    upper.includes('DESEMBOLSAD') ||
    upper.includes('LIQUIDAD') ||
    upper.includes('CREDITO LIBERADO') ||
    upper.includes('PAGO')
  ) {
    return {
      label: rawLabel,
      normalized: 'APPROVED',
      step: 'PROPOSTA_PAGA',
      tone: 'success',
      description: 'Proposta paga e integrada na Soma BP2.',
      isDisbursed: true,
    };
  }

  if (
    opts.proCanceladaEm ||
    upper.includes('CANCELAD') ||
    upper.includes('ESTORNAD')
  ) {
    return {
      label: rawLabel,
      normalized: 'CANCELLED',
      step: 'PROPOSTA_CANCELADA',
      tone: 'danger',
      description: 'Proposta cancelada na bancarizadora.',
    };
  }

  if (
    upper.includes('REPROVAD') ||
    upper.includes('RECUSAD') ||
    upper.includes('NEGAD') ||
    upper.includes('NAO ELEGIVEL') ||
    upper.includes('INELEGIVEL')
  ) {
    return {
      label: rawLabel,
      normalized: 'DENIED',
      step: 'RECUSADA',
      tone: 'danger',
      description: 'Proposta reprovada na bancarizadora.',
    };
  }

  if (upper.includes('EXPIRAD') || upper.includes('ABANDONAD')) {
    return {
      label: rawLabel,
      normalized: 'ABANDONED',
      step: 'EXPIRADA',
      tone: 'danger',
      description: 'Proposta expirada por falta de formalização no prazo.',
    };
  }

  if (
    upper.includes('APROVAD') ||
    upper.includes('AVERBAD') ||
    (upper.includes('DESEMBOLSO') && !upper.includes('FALHA') && !upper.includes('ERRO')) ||
    upper.includes('PAGAMENTO AGENDADO')
  ) {
    return {
      label: rawLabel,
      normalized: 'APPROVED',
      step: 'APROVADA_AG_PAGAMENTO',
      tone: 'success',
      description: 'Proposta aprovada e averbada, aguardando desembolso.',
    };
  }

  if (
    upper.includes('ASSINAT') ||
    upper.includes('FORMALIZ') ||
    upper.includes('ACEITE')
  ) {
    return {
      label: rawLabel,
      normalized: 'IN_PROGRESS',
      step: 'AGUARDANDO_ASSINATURA',
      tone: 'warning',
      description: 'Aguardando assinatura digital do cliente no link da bancarizadora.',
    };
  }

  if (
    upper.includes('PENDENC') ||
    upper.includes('REAPRESENT') ||
    upper.includes('DADOS BANC') ||
    upper.includes('FALHA') ||
    upper.includes('ERRO')
  ) {
    return {
      label: rawLabel,
      normalized: 'IN_PROGRESS',
      step: 'PENDENCIA_OPERACIONAL',
      tone: 'warning',
      description: 'Proposta com pendência operacional — verificar detalhe ou atualizar conta.',
    };
  }

  return {
    label: rawLabel,
    normalized: 'IN_PROGRESS',
    step: 'EM_PROCESSAMENTO',
    tone: 'info',
    description: 'Proposta em processamento na bancarizadora via Soma BP2.',
  };
}

export function normalizeSomaPropostaStatus(
  statusNome?: string | null,
  opts: { proIntegradaEm?: string | null; proCanceladaEm?: string | null } = {}
): PartnerStatus['normalized'] {
  return getSomaPropostaStatusMeta(statusNome, opts).normalized;
}

/**
 * Mapeia estado civil do formulário Benavera para o enum exato da Soma BP2.
 */
export function normalizeSomaEstadoCivil(raw: string | null | undefined): SomaEstadoCivil {
  const upper = stripAccentsUpper(raw || '');
  if (upper.startsWith('CASAD')) return 'CASADO';
  if (upper.startsWith('DIVORCIAD')) return 'DIVORCIADO';
  if (upper.startsWith('VIUV')) return 'VIUVO';
  if (upper.startsWith('SEPARAD') || upper.startsWith('DESQUITAD')) return 'SEPARADO';
  if (upper.includes('UNIAO')) return 'UNIAO_ESTAVEL';
  return 'SOLTEIRO';
}
