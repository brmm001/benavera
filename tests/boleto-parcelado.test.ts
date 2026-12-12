// tests/boleto-parcelado.test.ts
// Testes unitários do módulo de Boleto Parcelado sem Garantia + Venda / Antecipação de Boletos

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addMonthsIso,
  buildBoletoPublicUrl,
  buildBoletoWhatsAppUrl,
  calculateAnticipationQuote,
  diffCalendarDays,
  generateInstallmentSchedule,
  isValidBoletoCode,
  normalizeBoletoProvider,
  normalizeRecourseMode,
  roundCents,
} from '../src/lib/boletos/pricing';
import { mapAsaasBoletoStatus, mapMercadoPagoBoletoStatus } from '../src/lib/boletos/providers';

const BASE_SETTINGS = {
  anticipation_enabled: true,
  anticipation_monthly_rate_percent: 3.49,
  anticipation_min_discount_percent: 3.0,
  anticipation_fixed_fee_brl: 0,
  anticipation_recourse_mode: 'WITH_RECOURSE' as const,
  anticipation_min_days_to_due: 5,
  anticipation_allow_overdue: false,
};

describe('Boleto Parcelado sem Garantia — Geração de Cronograma', () => {
  it('Divide sem juros com soma exata até o último centavo (incluindo dízimas)', () => {
    const sched = generateInstallmentSchedule({
      valorTratamento: 1000,
      valorEntrada: 0,
      installmentsCount: 3,
      monthlyInterestPercent: 0,
      firstDueDate: '2026-05-10',
    });

    assert.equal(sched.valorFinanciado, 1000);
    assert.equal(sched.valorTotalParcelas, 1000);
    assert.equal(sched.installments.length, 3);
    assert.equal(sched.installments[0].amount, 333.33);
    assert.equal(sched.installments[1].amount, 333.33);
    assert.equal(sched.installments[2].amount, 333.34);
    assert.equal(sched.installments[0].dueDate, '2026-05-10');
    assert.equal(sched.installments[1].dueDate, '2026-06-10');
    assert.equal(sched.installments[2].dueDate, '2026-07-10');
  });

  it('Respeita vencimentos de fim de mês sem pular fevereiro', () => {
    assert.equal(addMonthsIso('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonthsIso('2026-01-31', 2), '2026-03-31');
    assert.equal(addMonthsIso('2026-01-31', 3), '2026-04-30');
    assert.equal(addMonthsIso('2028-01-31', 1), '2028-02-29'); // ano bissexto
  });

  it('Aplica entrada e juros mensais (Tabela Price) corretamente', () => {
    const sched = generateInstallmentSchedule({
      valorTratamento: 5000,
      valorEntrada: 1000,
      installmentsCount: 10,
      monthlyInterestPercent: 2.0,
      firstDueDate: '2026-06-15',
    });

    assert.equal(sched.valorFinanciado, 4000);
    assert.equal(sched.installments.length, 10);
    assert.ok(sched.valorTotalParcelas > 4000);
    // PMT(2%, 10, 4000) ≈ 445.31
    assert.ok(Math.abs(sched.installmentAmount - 445.31) < 0.05);
  });
});

describe('Venda / Antecipação de Boletos — Cotação de Deságio e Elegibilidade', () => {
  it('Calcula valor presente composto, deságio e prazo médio ponderado corretamente', () => {
    const sched = generateInstallmentSchedule({
      valorTratamento: 6000,
      valorEntrada: 0,
      installmentsCount: 10,
      monthlyInterestPercent: 0,
      firstDueDate: '2026-07-01',
    });

    const quote = calculateAnticipationQuote({
      referenceDate: '2026-06-01',
      settings: BASE_SETTINGS,
      installments: sched.installments.map((i) => ({
        id: `p_${i.installmentNumber}`,
        installmentNumber: i.installmentNumber,
        dueDate: i.dueDate,
        amount: i.amount,
        status: 'PENDING',
        anticipationStatus: 'NONE',
      })),
    });

    assert.equal(quote.eligible, true);
    assert.equal(quote.installmentsCount, 10);
    assert.equal(quote.faceValue, 6000);
    assert.ok(quote.discountAmount > 0);
    assert.equal(roundCents(quote.netAdvanceAmount + quote.discountAmount), 6000);
    assert.ok(quote.netAdvanceAmount > 4500 && quote.netAdvanceAmount < 5800);
    assert.ok(quote.averageDaysToDue >= 150 && quote.averageDaysToDue <= 180);
  });

  it('Aplica piso mínimo de deságio e taxa fixa operacional quando o prazo é curto', () => {
    const quote = calculateAnticipationQuote({
      referenceDate: '2026-06-01',
      settings: {
        ...BASE_SETTINGS,
        anticipation_monthly_rate_percent: 2.0,
        anticipation_min_discount_percent: 5.0,
        anticipation_fixed_fee_brl: 15,
      },
      installments: [
        {
          id: 'p1',
          installmentNumber: 1,
          dueDate: '2026-06-16', // 15 dias -> composto ~1%, mas piso mínimo é 5%
          amount: 1000,
          status: 'PENDING',
          anticipationStatus: 'NONE',
        },
      ],
    });

    assert.equal(quote.eligible, true);
    assert.equal(quote.faceValue, 1000);
    assert.equal(quote.discountAmount, 50); // 5% piso
    assert.equal(quote.fixedFeeAmount, 15);
    assert.equal(quote.netAdvanceAmount, 935);
    assert.equal(quote.effectiveDiscountPercent, 6.5);
  });

  it('Filtra parcelas pagas, já antecipadas, vencidas ou abaixo do prazo mínimo', () => {
    const quote = calculateAnticipationQuote({
      referenceDate: '2026-06-01',
      settings: BASE_SETTINGS,
      installments: [
        { id: 'paid', installmentNumber: 1, dueDate: '2026-07-01', amount: 500, status: 'PAID', anticipationStatus: 'NONE' },
        { id: 'sold', installmentNumber: 2, dueDate: '2026-08-01', amount: 500, status: 'PENDING', anticipationStatus: 'ANTICIPATED' },
        { id: 'overdue', installmentNumber: 3, dueDate: '2026-05-20', amount: 500, status: 'PENDING', anticipationStatus: 'NONE' },
        { id: 'toosoon', installmentNumber: 4, dueDate: '2026-06-03', amount: 500, status: 'PENDING', anticipationStatus: 'NONE' },
        { id: 'ok', installmentNumber: 5, dueDate: '2026-07-15', amount: 500, status: 'PENDING', anticipationStatus: 'NONE' },
      ],
    });

    assert.equal(quote.eligible, true);
    assert.deepEqual(quote.eligibleIds, ['ok']);
    assert.equal(quote.ineligibleItems.length, 4);
    assert.equal(quote.faceValue, 500);
  });

  it('Retorna inelegível quando a antecipação está desativada nas configurações', () => {
    const quote = calculateAnticipationQuote({
      referenceDate: '2026-06-01',
      settings: { ...BASE_SETTINGS, anticipation_enabled: false },
      installments: [
        { id: 'ok', installmentNumber: 1, dueDate: '2026-07-15', amount: 500, status: 'PENDING', anticipationStatus: 'NONE' },
      ],
    });
    assert.equal(quote.eligible, false);
    assert.equal(quote.eligibleIds.length, 0);
  });
});

describe('Boleto Parcelado — Utilitários, Links e Mapeamento de Provedores', () => {
  it('Valida códigos, datas, provedores, URLs e status de webhooks', () => {
    assert.equal(diffCalendarDays('2026-06-01', '2026-07-01'), 30);
    assert.equal(isValidBoletoCode('a1b2c3d4e5f6a7'), true);
    assert.equal(isValidBoletoCode('../bad'), false);
    assert.equal(normalizeBoletoProvider('ASAAS'), 'asaas');
    assert.equal(normalizeBoletoProvider('invalido'), 'mercadopago');
    assert.equal(normalizeRecourseMode('WITHOUT_RECOURSE'), 'WITHOUT_RECOURSE');
    assert.equal(normalizeRecourseMode('outro'), 'WITH_RECOURSE');

    const url = buildBoletoPublicUrl('abc123def45678', 'https://www.benavera.com.br/');
    assert.equal(url, 'https://www.benavera.com.br/boleto/abc123def45678');

    const wa = buildBoletoWhatsAppUrl({
      phone: '(11) 98765-4321',
      patientName: 'Carlos Alberto',
      clinicName: 'Odonto Prime',
      descricao: 'Prótese fixa',
      installmentsCount: 8,
      installmentAmount: 450,
      publicUrl: url,
    });
    assert.ok(wa.startsWith('https://wa.me/5511987654321?text='));
    assert.ok(decodeURIComponent(wa).includes('8x'));

    assert.equal(mapMercadoPagoBoletoStatus('approved'), 'PAID');
    assert.equal(mapMercadoPagoBoletoStatus('pending'), 'PENDING');
    assert.equal(mapAsaasBoletoStatus('RECEIVED'), 'PAID');
    assert.equal(mapAsaasBoletoStatus('OVERDUE'), 'OVERDUE');
    assert.equal(mapAsaasBoletoStatus('DELETED'), 'CANCELLED');
  });
});
