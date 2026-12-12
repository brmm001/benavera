// tests/financing-stage2.test.ts
// Testes de regressão do catálogo completo de crédito, formatação CPF/CNPJ e validação da Etapa 2

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALFABETIZADO_OPTIONS,
  CREDIT_MODALITY_OPTIONS,
  ESTADO_CIVIL_OPTIONS,
  FINANCING_CONSENT_VERSION,
  NACIONALIDADE_OPTIONS,
  ORGAO_EMISSOR_OPTIONS,
  SEXO_OPTIONS,
  TIPO_REFERENCIA_OPTIONS,
  UF_OPTIONS,
  VINCULO_OCUPACAO_OPTIONS,
  createEmptyBorrowerForm,
  formatCep,
  formatCpfCnpj,
  formatPhoneBR,
  getConsentVersionSummary,
  getCreditModalityInfo,
  getCreditModalityLabel,
  getStageBadgeInfo,
  isValidCpfCnpjLength,
  maskCpfCnpj,
  normalizeCreditModality,
  validateStage1BasicPayload,
  validateStage2ComplementaryPayload,
  validateStage2FinancingPayload,
} from '../src/lib/financing-fields';
import {
  buildClientFinancingUrl,
  buildClientWhatsAppShareUrl,
  generateClientLinkToken,
  isValidClientLinkToken,
  validateStage2ExtraOnlyPayload,
} from '../src/lib/client-financing-link';
import {
  deriveUploaderLabel,
  formatDocumentBytes,
  getStage2DocTypeLabel,
  isValidApplicationDocStorageKey,
  MAX_STAGE2_DOC_BYTES,
  normalizeStage2DocType,
  sanitizeDocumentFilename,
  STAGE2_DOCUMENT_TYPES,
} from '../src/lib/stage2-documents';
import { generateApplicationDocumentStorageKey } from '../src/lib/storage-adapter';
import {
  applyStage2OfferSelection,
  computePriceInstallment,
  generateDefaultInstallmentOptions,
  normalizeStage2Offer,
  resolveStage2OfferFromApp,
} from '../src/lib/stage2-offer';

function makeValidPayload(overrides: Record<string, unknown> = {}) {
  return {
    cpfCnpj: '12345678901',
    nome: 'Maria Silva Santos',
    dataNascimento: '1988-05-14',
    sexo: 'FEMININO',
    estadoCivil: 'CASADO(A)',
    nacionalidade: 'BRASILEIRA',
    naturalidade: 'São Paulo - SP',
    alfabetizado: 'SIM',
    telefone: '1133334444',
    celular: '11988887777',
    email: 'maria.santos@exemplo.com.br',
    nomeMae: 'Ana Maria Silva',
    nomePai: 'José Santos',
    rgNumero: '12.345.678-9',
    rgOrgaoEmissor: 'SSP - SECRETARIA DE SEGURANÇA PÚBLICA',
    rgDataEmissao: '2012-03-20',
    rgEstado: 'SP',
    beneficioMatricula: 'MAT-987654',
    cep: '01310100',
    logradouro: 'Avenida Paulista',
    numero: '1000',
    bairro: 'Bela Vista',
    complemento: 'Apto 42',
    cidade: 'São Paulo',
    estado: 'SP',
    referencias: [
      { nome: 'João Carlos', telefone: '11977776666', tipo: 'IRMÃO(A)' },
    ],
    ...overrides,
  };
}

describe('Financiamento Etapa 2 — Catálogo de Opções e Máscaras', () => {
  it('contém todos os 193 órgãos emissores únicos e opções oficiais', () => {
    assert.equal(ORGAO_EMISSOR_OPTIONS.length, 193);
    assert.equal(new Set(ORGAO_EMISSOR_OPTIONS).size, 193);
    assert.ok(ORGAO_EMISSOR_OPTIONS.includes('ABNC - ACADEMIA BRASILEIRA DE NEUROCIRURGIA'));
    assert.ok(ORGAO_EMISSOR_OPTIONS.includes('IIPC - INSTITUTO DE IDENTIFICAÇÃO DA POLÍCIA CIVIL'));
    assert.ok(ORGAO_EMISSOR_OPTIONS.includes('IIPC - INSTITUTO DE IDENTIFICAÇÃO PEDRO MELLO'));
    assert.ok(ORGAO_EMISSOR_OPTIONS.includes('SSP - SECRETARIA DE SEGURANÇA PÚBLICA'));
    assert.ok(ORGAO_EMISSOR_OPTIONS.includes('ZZZ - OUTRO'));

    assert.equal(UF_OPTIONS.length, 27);
    assert.deepEqual([...SEXO_OPTIONS], ['MASCULINO', 'FEMININO']);
    assert.equal(ESTADO_CIVIL_OPTIONS.length, 9);
    assert.deepEqual([...NACIONALIDADE_OPTIONS], ['BRASILEIRA', 'ESTRANGEIRA']);
    assert.deepEqual([...ALFABETIZADO_OPTIONS], ['SIM', 'NÃO']);
    assert.equal(TIPO_REFERENCIA_OPTIONS.length, 12);
  });

  it('formata e mascara CPF (11 dígitos) e CNPJ (14 dígitos), telefone e CEP corretamente', () => {
    assert.equal(formatCpfCnpj('12345678901'), '123.456.789-01');
    assert.equal(formatCpfCnpj('12345678000199'), '12.345.678/0001-99');
    assert.equal(isValidCpfCnpjLength('123.456.789-01'), true);
    assert.equal(isValidCpfCnpjLength('12.345.678/0001-99'), true);
    assert.equal(isValidCpfCnpjLength('123456'), false);
    assert.equal(maskCpfCnpj('123.456.789-01'), '123.***.***-01');
    assert.equal(maskCpfCnpj('12.345.678/0001-99'), '12.***.***/0001-99');
    assert.equal(formatPhoneBR('11988887777'), '(11) 98888-7777');
    assert.equal(formatPhoneBR('1133334444'), '(11) 3333-4444');
    assert.equal(formatCep('01310100'), '01310-100');
  });
});

describe('Financiamento Etapa 2 — Validação Estrita de Payload', () => {
  it('valida payload completo com CPF e múltiplas referências', () => {
    const res = validateStage2FinancingPayload(
      makeValidPayload({
        referencias: [
          { nome: 'João Carlos', telefone: '11977776666', tipo: 'IRMÃO(A)' },
          { nome: 'Clínica Parceira', telefone: '1130304040', tipo: 'COMERCIAL' },
        ],
      })
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.cpfCnpj, '123.456.789-01');
      assert.equal(res.data.cep, '01310-100');
      assert.equal(res.data.referencias.length, 2);
      assert.equal(res.data.referencias[1].telefone, '(11) 3030-4040');
    }
  });

  it('aceita CNPJ e campos opcionais vazios (estadoCivil, telefone, nomePai, complemento)', () => {
    const res = validateStage2FinancingPayload(
      makeValidPayload({
        cpfCnpj: '12345678000199',
        estadoCivil: '',
        telefone: '',
        nomePai: '',
        complemento: '',
      })
    );
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.cpfCnpj, '12.345.678/0001-99');
      assert.equal(res.data.estadoCivil, '');
      assert.equal(res.data.nomePai, '');
    }
  });

  it('rejeita payload incompleto listando erros específicos de campos obrigatórios e referências', () => {
    const res = validateStage2FinancingPayload({
      cpfCnpj: '123',
      nome: '',
      rgOrgaoEmissor: 'ORGAO_INEXISTENTE',
      referencias: [],
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.ok(res.errors.some(e => e.includes('CPF/CNPJ')));
      assert.ok(res.errors.some(e => e.includes('Órgão Emissor')));
      assert.ok(res.errors.some(e => e.includes('Matrícula')));
      assert.ok(res.errors.some(e => e.includes('referência')));
    }
  });

  it('gera badges corretos para cada status das 2 etapas', () => {
    assert.equal(getStageBadgeInfo(1, 'NOT_REQUESTED').shortLabel, 'Etapa 1');
    assert.equal(getStageBadgeInfo(2, 'PENDING').shortLabel, 'Etapa 2 pendente');
    assert.equal(getStageBadgeInfo(2, 'SUBMITTED').shortLabel, 'Etapa 2 enviada');
    assert.equal(getStageBadgeInfo(2, 'APPROVED').shortLabel, 'Etapa 2 aprovada');
  });

  it('valida campos complementares (+ infos) da Etapa 2 e cria formulário vazio com 1 referência', () => {
    const empty = createEmptyBorrowerForm();
    assert.equal(empty.referencias.length, 1);
    assert.ok(VINCULO_OCUPACAO_OPTIONS.length >= 6);

    const missingExtra = validateStage2ComplementaryPayload(makeValidPayload(), { requireExtraInfo: true });
    assert.equal(missingExtra.ok, false);
    if (!missingExtra.ok) {
      assert.ok(missingExtra.errors.some(e => e.includes('Profissão')));
      assert.ok(missingExtra.errors.some(e => e.includes('Renda Mensal')));
    }

    const completeStage2 = validateStage2ComplementaryPayload(
      makeValidPayload({
        profissao: 'Dentista',
        vinculo: 'AUTÔNOMO / PROFISSIONAL LIBERAL',
        rendaMensal: 'R$ 8.500,00',
        empresaNome: 'Consultório Próprio',
        bancoNome: 'Itaú',
        chavePix: 'maria@exemplo.com.br',
      }),
      { requireExtraInfo: true }
    );
    assert.equal(completeStage2.ok, true);
    if (completeStage2.ok) {
      assert.equal(completeStage2.data.rendaMensal, 8500);
      assert.equal(completeStage2.data.profissao, 'Dentista');
    }
  });
});

describe('Link Público de Autopreenchimento pelo Cliente (/preencher/[token])', () => {
  it('gera tokens hex seguros de 64 caracteres, valida formato e constrói URL + WhatsApp', () => {
    const t1 = generateClientLinkToken();
    const t2 = generateClientLinkToken();
    assert.equal(t1.length, 64);
    assert.notEqual(t1, t2);
    assert.equal(isValidClientLinkToken(t1), true);
    assert.equal(isValidClientLinkToken('curto'), false);
    assert.equal(isValidClientLinkToken('../etc/passwd'), false);

    const url = buildClientFinancingUrl(t1, 'https://www.benavera.com.br');
    assert.equal(url, `https://www.benavera.com.br/preencher/${t1}`);

    const wa1 = buildClientWhatsAppShareUrl({
      phone: '(11) 99999-8888',
      clientName: 'Maria Silva',
      clinicName: 'Odonto Prime',
      url,
      mode: 'STAGE1',
      procedimento: 'Implante',
    });
    assert.ok(wa1.startsWith('https://wa.me/5511999998888?text='));
    assert.ok(decodeURIComponent(wa1).includes('Maria'));
    assert.ok(decodeURIComponent(wa1).includes(url));

    const wa2 = buildClientWhatsAppShareUrl({
      url,
      mode: 'STAGE2',
    });
    assert.ok(wa2.startsWith('https://wa.me/?text='));
    assert.ok(decodeURIComponent(wa2).includes('Etapa 2'));
  });

  it('valida dados complementares da Etapa 2 isoladamente sem exigir reenvio de PII', () => {
    const bad = validateStage2ExtraOnlyPayload({ profissao: '', vinculo: '', rendaMensal: '' });
    assert.equal(bad.ok, false);
    if (!bad.ok) {
      assert.equal(bad.errors.length, 3);
    }

    const ok = validateStage2ExtraOnlyPayload({
      profissao: 'Analista de Sistemas',
      vinculo: 'CLT / ASSALARIADO',
      rendaMensal: 'R$ 6.200,50',
      telefoneComercial: '1130304040',
      bancoNome: 'Nubank',
      chavePix: 'maria@exemplo.com',
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.data.rendaMensal, 6200.5);
      assert.equal(ok.data.telefoneComercial, '(11) 3030-4040');
    }
  });
});

describe('Documentos da Etapa 2 — Validação, Sanitização e Chaves de Storage', () => {
  it('normaliza tipos de documento, sanitiza nomes contra path traversal e formata tamanhos', () => {
    assert.ok(STAGE2_DOCUMENT_TYPES.length >= 6);
    assert.equal(MAX_STAGE2_DOC_BYTES, 4 * 1024 * 1024);

    assert.equal(normalizeStage2DocType('rg_cnh_frente'), 'RG_CNH_FRENTE');
    assert.equal(normalizeStage2DocType('conta_luz'), 'CONTA_LUZ');
    assert.equal(getStage2DocTypeLabel('CONTA_LUZ'), 'Fatura / Conta de Luz (Energia)');
    assert.equal(normalizeStage2DocType('tipo_invalido'), 'OUTRO');
    assert.equal(getStage2DocTypeLabel('COMPROVANTE_RENDA'), 'Comprovante de Renda / Holerite');

    assert.equal(sanitizeDocumentFilename('../../etc/passwd'), 'passwd');
    assert.equal(sanitizeDocumentFilename('C:\\fakepath\\RG <script>.jpg'), 'RG script.jpg');
    assert.equal(sanitizeDocumentFilename('..'), 'documento');

    assert.equal(formatDocumentBytes(512), '512 B');
    assert.equal(formatDocumentBytes(430 * 1024), '430 KB');
    assert.equal(formatDocumentBytes(2.5 * 1024 * 1024), '2,5 MB');
  });

  it('gera e valida storage keys seguras de documentos da Etapa 2 e identifica origem do envio', () => {
    const appId = '99b03dbc-645c-4c64-a93f-c7cecb6619b0';
    const key = generateApplicationDocumentStorageKey(appId, 'RG_CNH_FRENTE');
    assert.equal(isValidApplicationDocStorageKey(key), true);
    assert.ok(key.startsWith(`applications/${appId}/stage2/`));
    assert.ok(key.length < 250);

    // Rejeita path traversal e prefixos de outras tabelas
    assert.equal(isValidApplicationDocStorageKey('onboardings/abc/doc.pdf'), false);
    assert.equal(isValidApplicationDocStorageKey(`applications/${appId}/stage2/../../secret`), false);
    assert.equal(isValidApplicationDocStorageKey(''), false);

    assert.deepEqual(
      deriveUploaderLabel({ uploaded_by: null, notas: 'Enviado pelo cliente (link Etapa 2)' }),
      { label: 'Cliente (link Etapa 2)', isClient: true }
    );
    assert.deepEqual(
      deriveUploaderLabel({ uploaded_by: 'user-1', uploader_name: 'Rhuan', uploader_role: 'BENAVERA_ADMIN' }),
      { label: 'Benavera (Rhuan)', isClient: false }
    );
    assert.deepEqual(
      deriveUploaderLabel({ uploaded_by: 'user-2', uploader_name: 'Dra. Ana', uploader_role: 'CLINIC_ADMIN' }),
      { label: 'Clínica (Dra. Ana)', isClient: false }
    );
  });
});

describe('Etapa 1 Simplificada — Modalidade de Crédito e 5 Dados Básicos', () => {
  it('oferece as 2 modalidades oficiais e normaliza labels corretamente', () => {
    assert.equal(CREDIT_MODALITY_OPTIONS.length, 2);
    assert.equal(normalizeCreditModality('clt_consignado_fgts_inss'), 'CLT_CONSIGNADO_FGTS_INSS');
    assert.equal(normalizeCreditModality('CREDITO_PESSOAL_CONTA_LUZ'), 'CREDITO_PESSOAL_CONTA_LUZ');
    assert.equal(normalizeCreditModality('invalida'), null);
    assert.equal(getCreditModalityLabel('CLT_CONSIGNADO_FGTS_INSS'), 'Crédito CLT / Consignado / FGTS / INSS');
    assert.equal(getCreditModalityInfo('CREDITO_PESSOAL_CONTA_LUZ')?.shortLabel, 'Crédito Pessoal (Conta de Luz)');
  });

  it('valida Etapa 1 exigindo modalidade + contato + endereço residencial (sem exigir RG/referências)', () => {
    const missing = validateStage1BasicPayload({});
    assert.equal(missing.ok, false);
    if (!missing.ok) {
      assert.equal(missing.errors.length, 12);
    }

    const okClt = validateStage1BasicPayload({
      creditModality: 'CLT_CONSIGNADO_FGTS_INSS',
      cpfCnpj: '12345678901',
      nome: 'João da Silva',
      dataNascimento: '1988-07-15',
      celular: '11988887777',
      email: 'JOAO@EXEMPLO.COM',
      cep: '01310100',
      logradouro: 'Avenida Paulista',
      numero: '1000',
      bairro: 'Bela Vista',
      complemento: 'Apto 42',
      cidade: 'São Paulo',
      estado: 'sp',
    });
    assert.equal(okClt.ok, true);
    if (okClt.ok) {
      assert.equal(okClt.data.creditModality, 'CLT_CONSIGNADO_FGTS_INSS');
      assert.equal(okClt.data.cpfCnpj, '123.456.789-01');
      assert.equal(okClt.data.celular, '(11) 98888-7777');
      assert.equal(okClt.data.email, 'joao@exemplo.com');
      assert.equal(okClt.data.cep, '01310-100');
      assert.equal(okClt.data.estado, 'SP');
    }

    const okLuz = validateStage1BasicPayload({
      creditModality: 'CREDITO_PESSOAL_CONTA_LUZ',
      cpf: '98765432100',
      nome: 'Maria Souza',
      data_nascimento: '1992-03-22',
      telefone: '21999990000',
      email: 'maria@exemplo.com.br',
      cep: '20040-020',
      logradouro: 'Rua da Assembleia',
      numero: '10',
      bairro: 'Centro',
      cidade: 'Rio de Janeiro',
      estado: 'RJ',
    });
    assert.equal(okLuz.ok, true);
    if (okLuz.ok) {
      assert.equal(okLuz.data.creditModality, 'CREDITO_PESSOAL_CONTA_LUZ');
      assert.equal(okLuz.data.cpfCnpj, '987.654.321-00');
      assert.equal(okLuz.data.cep, '20040-020');
      assert.equal(okLuz.data.complemento, '');
    }
  });

  it('expõe versão v2.0 de consentimento com consulta de dados e contato Benavera se crédito', () => {
    assert.equal(FINANCING_CONSENT_VERSION, 'v2.0');
    assert.ok(getConsentVersionSummary('v2.0').includes('Consulta de dados'));
    assert.ok(getConsentVersionSummary('v2.0').includes('Benavera'));
    assert.ok(getConsentVersionSummary('v1.0').includes('LGPD'));
  });
});

describe('Oferta da Etapa 2 — Total Liberado e Opções de Parcelamento', () => {
  it('calcula parcelas pela Tabela Price e gera tabela padrão ordenada', () => {
    const semJuros = computePriceInstallment(1200, 0, 12);
    assert.equal(semJuros, 100);

    const comJuros = computePriceInstallment(10000, 2.49, 12);
    assert.ok(comJuros > 950 && comJuros < 1000);

    const tabela = generateDefaultInstallmentOptions(8500, 2.49, [24, 6, 12, 18, 12]);
    assert.deepEqual(
      tabela.map(o => o.parcelas),
      [6, 12, 18, 24]
    );
    assert.equal(tabela[1].destaque, 'Mais escolhida');
    assert.ok(tabela[0].valorTotal > 8500);
  });

  it('normaliza, deduplica e ordena oferta da Etapa 2 e aplica seleção de parcelamento', () => {
    const bad = normalizeStage2Offer({ totalLiberado: 0, opcoesParcelamento: [] });
    assert.equal(bad.ok, false);

    const ok = normalizeStage2Offer({
      totalLiberado: 'R$ 8.500,00',
      entradaSugerida: '500,00',
      observacao: '1ª parcela para 30 dias',
      opcoesParcelamento: [
        { parcelas: 24, valorParcela: '480,50', taxaMensal: '2,49' },
        { parcelas: 12, valorParcela: '830,10', taxaMensal: 0.0249 },
      ],
    });
    assert.equal(ok.ok, true);
    if (ok.ok) {
      assert.equal(ok.data.totalLiberado, 8500);
      assert.equal(ok.data.entradaSugerida, 500);
      assert.deepEqual(
        ok.data.opcoesParcelamento.map(o => o.parcelas),
        [12, 24]
      );
      assert.equal(ok.data.opcoesParcelamento[0].taxaMensal, 0.0249);
      assert.equal(ok.data.opcoesParcelamento[1].taxaMensal, 0.0249);

      const selected = applyStage2OfferSelection(ok.data, 24);
      assert.equal(selected?.selectedParcelas, 24);
      assert.equal(selected?.selectedValorParcela, 480.5);
      assert.ok(selected?.selectedAt);
    }
  });

  it('resolve oferta da Etapa 2 via stage2_offer ou faz fallback automático a partir de proposals ativas', () => {
    const fallback = resolveStage2OfferFromApp(null, [
      { valor_financiado: 6000, entrada: 0, parcelas: 12, valor_parcela: 590, taxa_mensal: 0.025, selecionada: false },
      { valor_financiado: 6000, entrada: 0, parcelas: 24, valor_parcela: 345, taxa_mensal: 0.025, selecionada: true },
    ]);
    assert.ok(fallback);
    assert.equal(fallback?.totalLiberado, 6000);
    assert.equal(fallback?.opcoesParcelamento.length, 2);
    assert.equal(fallback?.selectedParcelas, 24);
    assert.equal(fallback?.selectedValorParcela, 345);
  });
});
