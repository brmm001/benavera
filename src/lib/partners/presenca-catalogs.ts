// src/lib/partners/presenca-catalogs.ts
// Catálogos oficiais da API do Presença Bank (baseados na documentação oficial Portal Presença / MCP)

import type { PartnerStatus } from './types';

export const PRESENCA_PRODUCTS = {
  CLT: { id: 28, slug: 'clt', label: 'Consignado Privado (CLT)' },
  INSS: { id: 1, slug: 'inss', label: 'INSS (Aposentados e Pensionistas)' },
  FGTS: { id: 3, slug: 'fgts', label: 'Antecipação FGTS' },
  HAPVIDA: { id: 92, slug: 'hapvida', label: 'Pacote Benefício · HAPVIDA' },
} as const;

export const PRESENCA_FORMA_CREDITO = {
  POUPANCA: '1',
  CORRENTE: '2',
  PIX: '3',
} as const;

export type PresencaFormaCredito = (typeof PRESENCA_FORMA_CREDITO)[keyof typeof PRESENCA_FORMA_CREDITO];

/**
 * Tipos de chave PIX oficiais do Presença Bank (Endpoint 06 — Criar Operação CLT).
 * Nota oficial: tipo 1 aceita apenas CPF (não CNPJ). Para telefone (4), não enviar só dígitos.
 */
export const PRESENCA_TIPO_CHAVE_PIX = {
  CPF: 1,
  EMAIL: 3,
  CELULAR: 4,
  ALEATORIA: 5,
} as const;

export type PresencaTipoChavePixId = (typeof PRESENCA_TIPO_CHAVE_PIX)[keyof typeof PRESENCA_TIPO_CHAVE_PIX];

export interface PresencaStatusMeta {
  id: number;
  nome: string;
  normalized: PartnerStatus['normalized'];
  step: string;
  tone: 'info' | 'warning' | 'success' | 'danger';
  description: string;
  isDisbursed?: boolean;
  needsFormalizationLink?: boolean;
}

/**
 * Catálogo completo dos 50 status oficiais de operação (GET /operacoes/status-operacao).
 */
export const PRESENCA_OPERATION_STATUSES: Readonly<Record<number, PresencaStatusMeta>> = {
  1: {
    id: 1,
    nome: 'Criada',
    normalized: 'IN_PROGRESS',
    step: 'CRIADA',
    tone: 'info',
    description: 'Operação criada no Presença Bank e aguardando processamento inicial.',
  },
  2: {
    id: 2,
    nome: 'Aguardando bloqueio do cartão de crédito',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_CARTAO',
    tone: 'info',
    description: 'Aguardando bloqueio do cartão de crédito vinculado.',
  },
  3: {
    id: 3,
    nome: 'Aguardando assinaturas',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_ASSINATURA',
    tone: 'warning',
    description: 'Link de formalização pronto — aguardando assinatura digital do cliente.',
    needsFormalizationLink: true,
  },
  4: {
    id: 4,
    nome: 'Análise mesa',
    normalized: 'IN_PROGRESS',
    step: 'ANALISE_MESA',
    tone: 'info',
    description: 'Operação em análise pela mesa de crédito do Presença Bank.',
  },
  5: {
    id: 5,
    nome: 'Aguardando debitar do cartão de crédito',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_DEBITO_CARTAO',
    tone: 'info',
    description: 'Aguardando confirmação de débito no cartão de crédito.',
  },
  6: {
    id: 6,
    nome: 'Aguardando Desembolso',
    normalized: 'APPROVED',
    step: 'AGUARDANDO_DESEMBOLSO',
    tone: 'success',
    description: 'Operação aprovada e averbada, aguardando desembolso financeiro.',
    needsFormalizationLink: true,
  },
  7: {
    id: 7,
    nome: 'Cancelada',
    normalized: 'CANCELLED',
    step: 'CANCELADA',
    tone: 'danger',
    description: 'Operação cancelada no Presença Bank.',
  },
  8: {
    id: 8,
    nome: 'Paga',
    normalized: 'APPROVED',
    step: 'PAGA',
    tone: 'success',
    description: 'Crédito pago / desembolsado pelo Presença Bank.',
    isDisbursed: true,
  },
  9: {
    id: 9,
    nome: 'Revisão de pagamento',
    normalized: 'IN_PROGRESS',
    step: 'REVISAO_PAGAMENTO',
    tone: 'warning',
    description: 'Pagamento em revisão operacional no Presença Bank.',
  },
  10: {
    id: 10,
    nome: 'Aguardando Link Formalizacao',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_LINK_FORMALIZACAO',
    tone: 'info',
    description: 'Aguardando geração do link de formalização digital.',
    needsFormalizationLink: true,
  },
  11: {
    id: 11,
    nome: 'Aguardando geração da Ccb',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_GERACAO_CCB',
    tone: 'info',
    description: 'Aguardando emissão da CCB pelo banco.',
  },
  12: {
    id: 12,
    nome: 'Aguardando assinatura da Ccb',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_ASSINATURA',
    tone: 'warning',
    description: 'CCB emitida — aguardando assinatura digital do tomador.',
    needsFormalizationLink: true,
  },
  13: {
    id: 13,
    nome: 'Aguardando averbação',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_AVERBACAO',
    tone: 'info',
    description: 'Contrato assinado — aguardando averbação na Dataprev / convênio.',
  },
  14: {
    id: 14,
    nome: 'Averbado - Ag. Aprovação Pagamento',
    normalized: 'IN_PROGRESS',
    step: 'AVERBADO_AG_PAGAMENTO',
    tone: 'info',
    description: 'Operação averbada, aguardando liberação do pagamento.',
  },
  15: {
    id: 15,
    nome: 'Falha no Desembolso - Ajustar dados bancarios',
    normalized: 'IN_PROGRESS',
    step: 'PENDENCIA_BANCARIA',
    tone: 'warning',
    description: 'Falha no desembolso — necessário corrigir os dados bancários ou chave PIX.',
  },
  16: {
    id: 16,
    nome: 'Análise crivo automatico',
    normalized: 'IN_PROGRESS',
    step: 'CRIVO_AUTOMATICO',
    tone: 'info',
    description: 'Operação em avaliação automática pelo motor de crédito.',
  },
  17: {
    id: 17,
    nome: 'Ajustar dados bancarios',
    normalized: 'IN_PROGRESS',
    step: 'PENDENCIA_BANCARIA',
    tone: 'warning',
    description: 'Necessário ajustar os dados bancários ou PIX no Presença Bank.',
  },
  18: {
    id: 18,
    nome: 'Aguardando confirmação de cancelamento',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_CANCELAMENTO',
    tone: 'warning',
    description: 'Cancelamento solicitado, aguardando confirmação final.',
  },
  19: {
    id: 19,
    nome: 'Aguardando cancelamento para gerar nova ccb',
    normalized: 'IN_PROGRESS',
    step: 'REEMISSAO_CCB',
    tone: 'warning',
    description: 'Aguardando cancelamento da CCB anterior para emitir uma nova.',
  },
  20: {
    id: 20,
    nome: 'Liquidada - Refinanciamento',
    normalized: 'APPROVED',
    step: 'LIQUIDADA',
    tone: 'success',
    description: 'Operação liquidada por refinanciamento.',
    isDisbursed: true,
  },
  21: {
    id: 21,
    nome: 'Aguardando confirmação do desafio',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_DESAFIO',
    tone: 'warning',
    description: 'Aguardando validação do desafio de segurança pelo cliente.',
    needsFormalizationLink: true,
  },
  22: {
    id: 22,
    nome: 'Desafio validado com sucesso',
    normalized: 'IN_PROGRESS',
    step: 'DESAFIO_VALIDADO',
    tone: 'info',
    description: 'Desafio de segurança concluído com sucesso pelo cliente.',
  },
  23: {
    id: 23,
    nome: 'Falha ao realizar averbação',
    normalized: 'DENIED',
    step: 'FALHA_AVERBACAO',
    tone: 'danger',
    description: 'Não foi possível realizar a averbação da operação.',
  },
  24: {
    id: 24,
    nome: 'Análise promotora',
    normalized: 'IN_PROGRESS',
    step: 'ANALISE_PROMOTORA',
    tone: 'info',
    description: 'Operação em conferência pela promotora.',
  },
  25: {
    id: 25,
    nome: 'Liquidada',
    normalized: 'APPROVED',
    step: 'LIQUIDADA',
    tone: 'success',
    description: 'Operação liquidada com sucesso no Presença Bank.',
    isDisbursed: true,
  },
  26: {
    id: 26,
    nome: 'Operação não assinada devido falta de consulta IN100',
    normalized: 'DENIED',
    step: 'FALTA_IN100',
    tone: 'danger',
    description: 'Operação não assinada por ausência de consulta IN100 válida.',
  },
  27: {
    id: 27,
    nome: 'Aguardando geração recorrente',
    normalized: 'IN_PROGRESS',
    step: 'PROCESSAMENTO_RECORRENTE',
    tone: 'info',
    description: 'Aguardando geração de cobrança recorrente.',
  },
  28: {
    id: 28,
    nome: 'Aguardando confirmação recorrente',
    normalized: 'IN_PROGRESS',
    step: 'PROCESSAMENTO_RECORRENTE',
    tone: 'info',
    description: 'Aguardando confirmação recorrente.',
  },
  29: {
    id: 29,
    nome: 'Aguardando geração automático',
    normalized: 'IN_PROGRESS',
    step: 'PROCESSAMENTO_AUTOMATICO',
    tone: 'info',
    description: 'Aguardando geração automática no banco.',
  },
  30: {
    id: 30,
    nome: 'Aguardando confirmação automático',
    normalized: 'IN_PROGRESS',
    step: 'PROCESSAMENTO_AUTOMATICO',
    tone: 'info',
    description: 'Aguardando confirmação automática.',
  },
  31: {
    id: 31,
    nome: 'Pendente regularização do cpf na receita federal',
    normalized: 'IN_PROGRESS',
    step: 'PENDENCIA_CPF',
    tone: 'warning',
    description: 'CPF do tomador precisa ser regularizado junto à Receita Federal.',
  },
  32: {
    id: 32,
    nome: 'Aguardando retorno dataprev',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_DATAPREV',
    tone: 'info',
    description: 'Aguardando retorno da consulta/averbação na Dataprev.',
  },
  33: {
    id: 33,
    nome: 'Aguardando Vincular Cartão de Crédito',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_CARTAO',
    tone: 'warning',
    description: 'Aguardando vinculação do cartão de crédito.',
  },
  34: {
    id: 34,
    nome: 'Cartão de Crédito Vinculado',
    normalized: 'IN_PROGRESS',
    step: 'CARTAO_VINCULADO',
    tone: 'info',
    description: 'Cartão de crédito vinculado com sucesso.',
  },
  35: {
    id: 35,
    nome: 'CCB +60 - Aguardando assinatura',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_ASSINATURA',
    tone: 'warning',
    description: 'CCB especial (+60) aguardando assinatura do cliente.',
    needsFormalizationLink: true,
  },
  36: {
    id: 36,
    nome: 'Atualizar tabela divergente',
    normalized: 'IN_PROGRESS',
    step: 'PENDENCIA_TABELA',
    tone: 'warning',
    description: 'Tabela divergente — necessária atualização antes de prosseguir.',
  },
  37: {
    id: 37,
    nome: 'Refin Pix - Cobrança',
    normalized: 'IN_PROGRESS',
    step: 'REFIN_PIX',
    tone: 'info',
    description: 'Aguardando cobrança PIX de refinanciamento.',
  },
  38: {
    id: 38,
    nome: 'Aguardando prazo LOAS (5 dias)',
    normalized: 'IN_PROGRESS',
    step: 'PRAZO_LOAS',
    tone: 'info',
    description: 'Em período regulatório de espera LOAS (5 dias).',
  },
  39: {
    id: 39,
    nome: 'Liquidado - Refin',
    normalized: 'APPROVED',
    step: 'LIQUIDADA',
    tone: 'success',
    description: 'Operação liquidada (refinanciamento).',
    isDisbursed: true,
  },
  40: {
    id: 40,
    nome: 'Aguardando Link Agendamento',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_AGENDAMENTO',
    tone: 'info',
    description: 'Aguardando geração do link de agendamento.',
  },
  41: {
    id: 41,
    nome: 'Aguardando Realizar Agendamento',
    normalized: 'IN_PROGRESS',
    step: 'AGUARDANDO_AGENDAMENTO',
    tone: 'warning',
    description: 'Aguardando o cliente realizar o agendamento.',
  },
  42: {
    id: 42,
    nome: 'Pagamento Agendado',
    normalized: 'APPROVED',
    step: 'PAGAMENTO_AGENDADO',
    tone: 'success',
    description: 'Operação aprovada com desembolso já agendado.',
  },
  43: {
    id: 43,
    nome: 'Aumento - Aguardando liberação',
    normalized: 'IN_PROGRESS',
    step: 'AUMENTO_AGUARDANDO',
    tone: 'info',
    description: 'Operação de aumento salarial aguardando liberação.',
  },
  44: {
    id: 44,
    nome: 'Pré-crivo',
    normalized: 'IN_PROGRESS',
    step: 'PRE_CRIVO',
    tone: 'info',
    description: 'Operação em etapa de pré-crivo.',
  },
  45: {
    id: 45,
    nome: 'Necessário Formalizar Novamente',
    normalized: 'IN_PROGRESS',
    step: 'REFORMALIZACAO_NECESSARIA',
    tone: 'warning',
    description: 'Necessário enviar novo link para o cliente formalizar novamente.',
    needsFormalizationLink: true,
  },
  46: {
    id: 46,
    nome: 'Em processo de averbação',
    normalized: 'IN_PROGRESS',
    step: 'EM_AVERBACAO',
    tone: 'info',
    description: 'Averbação em andamento na Dataprev / convênio.',
  },
  47: {
    id: 47,
    nome: 'Averbado - Ag. anuência',
    normalized: 'IN_PROGRESS',
    step: 'AVERBADO_AG_ANUENCIA',
    tone: 'info',
    description: 'Operação averbada, aguardando anuência final.',
  },
  48: {
    id: 48,
    nome: 'Falha na elegibilidade',
    normalized: 'DENIED',
    step: 'FALHA_ELEGIBILIDADE',
    tone: 'danger',
    description: 'Operação reprovada na verificação de elegibilidade.',
  },
  49: {
    id: 49,
    nome: 'Erro no processamento',
    normalized: 'IN_PROGRESS',
    step: 'ERRO_PROCESSAMENTO',
    tone: 'warning',
    description: 'Erro técnico no processamento da operação — verificar pendência no detalhe.',
  },
  50: {
    id: 50,
    nome: 'Análise de crédito',
    normalized: 'IN_PROGRESS',
    step: 'ANALISE_CREDITO',
    tone: 'info',
    description: 'Operação em análise de crédito no Presença Bank.',
  },
};

function stripAccentsUpper(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
}

export function getPresencaStatusMeta(
  statusId?: number | null,
  statusName?: string | null
): PresencaStatusMeta {
  if (typeof statusId === 'number' && Number.isFinite(statusId) && PRESENCA_OPERATION_STATUSES[statusId]) {
    return PRESENCA_OPERATION_STATUSES[statusId];
  }

  const normalizedName = stripAccentsUpper(statusName || '');
  if (normalizedName) {
    for (const meta of Object.values(PRESENCA_OPERATION_STATUSES)) {
      if (stripAccentsUpper(meta.nome) === normalizedName) {
        return meta;
      }
    }

    if (
      normalizedName === 'PAGA' ||
      normalizedName.startsWith('LIQUIDAD') ||
      normalizedName.includes('DESEMBOLSO') && !normalizedName.includes('FALHA') ||
      normalizedName === 'PAGAMENTO AGENDADO'
    ) {
      return {
        id: statusId ?? 0,
        nome: statusName || 'Aprovada',
        normalized: 'APPROVED',
        step: normalizedName === 'PAGA' || normalizedName.startsWith('LIQUIDAD') ? 'PAGA' : 'AGUARDANDO_DESEMBOLSO',
        tone: 'success',
        description: statusName || 'Operação aprovada no Presença Bank.',
        isDisbursed: normalizedName === 'PAGA' || normalizedName.startsWith('LIQUIDAD'),
      };
    }

    if (normalizedName.includes('CANCELAD') && !normalizedName.includes('AGUARDANDO')) {
      return {
        id: statusId ?? 0,
        nome: statusName || 'Cancelada',
        normalized: 'CANCELLED',
        step: 'CANCELADA',
        tone: 'danger',
        description: statusName || 'Operação cancelada no Presença Bank.',
      };
    }

    if (
      normalizedName.includes('FALHA NA ELEGIBILIDADE') ||
      normalizedName.includes('FALHA AO REALIZAR AVERBACAO') ||
      normalizedName.includes('RECUSAD') ||
      normalizedName.includes('REPROVAD')
    ) {
      return {
        id: statusId ?? 0,
        nome: statusName || 'Recusada',
        normalized: 'DENIED',
        step: 'RECUSADA',
        tone: 'danger',
        description: statusName || 'Operação reprovada no Presença Bank.',
      };
    }

    if (normalizedName.includes('ASSINAT') || normalizedName.includes('FORMALIZ')) {
      return {
        id: statusId ?? 0,
        nome: statusName || 'Aguardando formalização',
        normalized: 'IN_PROGRESS',
        step: 'AGUARDANDO_ASSINATURA',
        tone: 'warning',
        description: statusName || 'Aguardando formalização do contrato.',
        needsFormalizationLink: true,
      };
    }
  }

  return {
    id: statusId ?? 0,
    nome: statusName || 'Em andamento',
    normalized: 'IN_PROGRESS',
    step: 'EM_ANDAMENTO',
    tone: 'info',
    description: statusName || 'Acompanhando processamento no Presença Bank.',
  };
}

export function normalizePresencaStatus(
  statusId?: number | null,
  statusName?: string | null
): PartnerStatus['normalized'] {
  return getPresencaStatusMeta(statusId, statusName).normalized;
}

/**
 * Códigos genéricos oficiais de erro do fluxo CLT (Presença Bank).
 */
export const PRESENCA_ERROR_CODES: Readonly<Record<string, string>> = {
  TERMO_INVALIDO_OU_AUSENTE: 'Cliente ainda não assinou o termo Dataprev válido para consulta.',
  DADOS_TERMO_INCONSISTENTES: 'Telefone ou CPF inconsistente na regra antifraude do termo.',
  ELEGIBILIDADE_PRELIMINAR_REPROVADA: 'CPF reprovado na elegibilidade preliminar.',
  ACESSO_BLOQUEADO_TENANT: 'Acesso do parceiro temporariamente bloqueado no Presença Bank.',
  LIMITE_CONSULTAS_DIARIO_PARCEIRO: 'Cota diária de consultas esgotada — aguardar renovação.',
  RATE_LIMIT_REQUISICOES: 'Limite de requisições excedido (HTTP 429) — tente novamente em instantes.',
  CONSULTA_JA_PENDENTE: 'Já existe uma consulta em andamento para este CPF — aguarde o retorno.',
  CONSULTA_RECENTE_COM_ERRO: 'Houve tentativa com erro hoje — nova tentativa permitida amanhã.',
  CPF_NAO_ENCONTRADO_DATAPREV: 'CPF não localizado na base Dataprev / e-Social.',
  VINCULO_NAO_ENCONTRADO: 'Nenhum vínculo empregatício CLT elegível encontrado para este CPF.',
  CONSULTA_EM_PROCESSAMENTO: 'Consulta ainda em processamento na Dataprev — tente novamente em ~5 minutos.',
  DADOS_CADASTRAIS_INVALIDOS: 'Campo cadastral obrigatório do tomador ausente ou inválido.',
  CONSULTA_MARGEM_NAO_REALIZADA: 'Consulta de margem ainda não salva para este CPF.',
  MARGEM_OU_VALOR_INSUFICIENTE: 'Margem ou valor fora do mínimo/máximo permitido pelas tabelas.',
  PRAZO_NAO_PERMITIDO: 'Quantidade de parcelas fora do prazo permitido pela tabela.',
  TEMPO_VINCULO_INSUFICIENTE: 'Tempo de vínculo empregatício abaixo do mínimo exigido.',
  IDADE_FORA_DO_LIMITE: 'Idade do tomador fora da faixa aceita pela tabela.',
  REPRESENTANTE_LEGAL_INVALIDO: 'Dados do representante legal ausentes ou incompatíveis.',
  BENEFICIO_NAO_ELEGIVEL: 'Espécie/categoria do benefício não aceita pela tabela.',
  LOCALIZACAO_NAO_PERMITIDA: 'UF ou DDD bloqueado para esta operação.',
  DADOS_BANCARIOS_NAO_PERMITIDOS: 'Banco ou agência informado está bloqueado.',
  EMPRESA_NAO_ELEGIVEL: 'Empregador não elegível para consignado CLT.',
  ATIVIDADE_ECONOMICA_NAO_PERMITIDA: 'CNAE ou natureza jurídica do empregador não permitido.',
  PRODUTO_TABELA_INCOMPATIVEL: 'Produto ou tipo de crédito incompatível com a tabela selecionada.',
  REGIME_TRIBUTARIO_NAO_PERMITIDO: 'Regime tributário do empregador não permitido para a tabela.',
  REPROVADO_POLITICA_CREDITO: 'Recusado pela política interna de crédito do Presença Bank.',
  PROPOSTA_NAO_ELEGIVEL: 'Checagem pós-simulação reprovou a proposta.',
  TABELA_NAO_ENCONTRADA_OU_INATIVA: 'Tabela selecionada inativa — refaça a simulação.',
  LIMITE_PROPOSTA_POR_CPF: 'CPF atingiu o limite máximo de propostas permitido.',
  DATA_ADMISSAO_INVALIDA: 'Data de admissão não retornada pela consulta de margem.',
  VALOR_PRODUTO_EXCEDE_FINANCIADO: 'Valor do produto excede o valor financiado.',
  FALHA_INTEGRACAO_PARCEIRO: 'Instabilidade técnica externa no Presença Bank — pode tentar novamente.',
  ERRO_INTERNO: 'Erro interno na API do Presença Bank.',
  NAO_CATEGORIZADO: 'Retorno não categorizado pela API do Presença Bank.',
};

const TRANSIENT_CODES = new Set([
  'LIMITE_CONSULTAS_DIARIO_PARCEIRO',
  'RATE_LIMIT_REQUISICOES',
  'CONSULTA_JA_PENDENTE',
  'CONSULTA_EM_PROCESSAMENTO',
  'FALHA_INTEGRACAO_PARCEIRO',
  'NAO_CATEGORIZADO',
  'ERRO_INTERNO',
]);

const REJECTION_CODES = new Set([
  'ELEGIBILIDADE_PRELIMINAR_REPROVADA',
  'CPF_NAO_ENCONTRADO_DATAPREV',
  'VINCULO_NAO_ENCONTRADO',
  'MARGEM_OU_VALOR_INSUFICIENTE',
  'PRAZO_NAO_PERMITIDO',
  'TEMPO_VINCULO_INSUFICIENTE',
  'IDADE_FORA_DO_LIMITE',
  'BENEFICIO_NAO_ELEGIVEL',
  'LOCALIZACAO_NAO_PERMITIDA',
  'EMPRESA_NAO_ELEGIVEL',
  'ATIVIDADE_ECONOMICA_NAO_PERMITIDA',
  'REGIME_TRIBUTARIO_NAO_PERMITIDO',
  'REPROVADO_POLITICA_CREDITO',
  'PROPOSTA_NAO_ELEGIVEL',
  'LIMITE_PROPOSTA_POR_CPF',
]);

export type PresencaErrorClassification = 'TERM_REQUIRED' | 'TRANSIENT' | 'REJECTED' | 'ERROR';

export function classifyPresencaError(
  code?: string | null,
  message?: string | null
): PresencaErrorClassification {
  const upperCode = (code || '').trim().toUpperCase();
  if (upperCode === 'TERMO_INVALIDO_OU_AUSENTE') return 'TERM_REQUIRED';
  if (TRANSIENT_CODES.has(upperCode)) return 'TRANSIENT';
  if (REJECTION_CODES.has(upperCode)) return 'REJECTED';

  const msgNorm = stripAccentsUpper(message || '');
  if (
    msgNorm.includes('TERMO') &&
    (msgNorm.includes('NAO ASSINAD') ||
      msgNorm.includes('AUSENTE') ||
      msgNorm.includes('INVALID') ||
      msgNorm.includes('EXPIRAD') ||
      msgNorm.includes('AUTORIZAC'))
  ) {
    return 'TERM_REQUIRED';
  }
  if (msgNorm.includes('PROCESSAMENTO') || msgNorm.includes('PENDENTE') || msgNorm.includes('RATE LIMIT')) {
    return 'TRANSIENT';
  }
  if (
    msgNorm.includes('NAO ELEGIVEL') ||
    msgNorm.includes('VINCULO NAO ENCONTRADO') ||
    msgNorm.includes('MARGEM INSUFICIENTE') ||
    msgNorm.includes('REPROVAD')
  ) {
    return 'REJECTED';
  }

  return 'ERROR';
}

export function describePresencaError(code?: string | null, fallbackMessage?: string | null): string {
  const upperCode = (code || '').trim().toUpperCase();
  if (fallbackMessage && fallbackMessage.trim()) {
    return fallbackMessage.trim();
  }
  if (upperCode && PRESENCA_ERROR_CODES[upperCode]) {
    return PRESENCA_ERROR_CODES[upperCode];
  }
  return 'Não foi possível concluir a consulta no Presença Bank.';
}
