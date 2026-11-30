// tests/financing-stage2.test.ts
// Testes de regressão do catálogo completo de crédito, formatação CPF/CNPJ e validação da Etapa 2

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALFABETIZADO_OPTIONS,
  ESTADO_CIVIL_OPTIONS,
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
  getStageBadgeInfo,
  isValidCpfCnpjLength,
  maskCpfCnpj,
  validateStage2ComplementaryPayload,
  validateStage2FinancingPayload,
} from '../src/lib/financing-fields';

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
