// tests/smart-installment.test.ts
// Testes unitários do módulo Cartão em Parcela Inteligente (Asaas recorrente sem limite total + Confissão de Dívida)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SMART_CONTRACT_VERSION,
  SMART_MIN_CYCLE_AMOUNT_BRL,
  addMonthsIso,
  buildDebtConfessionContract,
  buildDebtConfessionContractText,
  calculateSmartInstallmentOptions,
  calculateSmartInstallmentPlan,
  isCycleOverdueStatus,
  isCyclePaidStatus,
  isValidCpfDigits,
  mapAsaasCycleStatus,
  summarizeSmartCycles,
} from '../src/lib/card-links/smart-installment';
import { roundCents } from '../src/lib/card-links/pricing';

describe('Parcela Inteligente — Validação de CPF e Datas Mensais', () => {
  it('Valida dígitos verificadores de CPF corretamente', () => {
    assert.equal(isValidCpfDigits('52998224725'), true);
    assert.equal(isValidCpfDigits('529.982.247-25'), true);
    assert.equal(isValidCpfDigits('111.111.111-11'), false);
    assert.equal(isValidCpfDigits('00000000000'), false);
    assert.equal(isValidCpfDigits('52998224724'), false);
    assert.equal(isValidCpfDigits('12345'), false);
  });

  it('Avança datas mensais sem estourar meses mais curtos (ex.: 31/01 → 28/02)', () => {
    assert.equal(addMonthsIso('2026-01-31', 0), '2026-01-31');
    assert.equal(addMonthsIso('2026-01-31', 1), '2026-02-28');
    assert.equal(addMonthsIso('2026-01-31', 2), '2026-03-31');
    assert.equal(addMonthsIso('2026-01-31', 3), '2026-04-30');
    assert.equal(addMonthsIso('2028-01-31', 1), '2028-02-29'); // ano bissexto
  });
});

describe('Parcela Inteligente — Precificação Recorrente e Cronograma', () => {
  it('Com repasse de taxas ativo, garante recebimento líquido da clínica >= valor combinado em cada ciclo', () => {
    const testCases = [
      { netTotalAmount: 1200, cycles: 12 },
      { netTotalAmount: 3500.5, cycles: 10 },
      { netTotalAmount: 1000, cycles: 3 },
      { netTotalAmount: 9600, cycles: 18 },
    ];

    for (const tc of testCases) {
      const plan = calculateSmartInstallmentPlan({
        netTotalAmount: tc.netTotalAmount,
        cycles: tc.cycles,
        feePassThrough: true,
        gatewayMonthlyFeePercent: 2.99,
        gatewayFixedFeeBrl: 0.49,
        benaveraTakeRatePercent: 1.0,
        firstDueDate: '2026-06-15',
      });

      assert.equal(plan.cycles, tc.cycles);
      assert.equal(plan.schedule.length, tc.cycles);
      assert.ok(plan.cycleGrossAmount > plan.cycleNetClinicAmount);
      assert.ok(plan.grossTotalAmount > plan.netTotalAmount);

      // Soma líquida de todos os ciclos fecha exatamente com netTotalAmount
      const sumNet = roundCents(plan.schedule.reduce((acc, s) => acc + s.netClinicAmount, 0));
      assert.equal(sumNet, roundCents(tc.netTotalAmount));

      // Líquido após taxa Asaas (2.99% + R$ 0,49) + take rate Benavera (1%) cobre o valor da clínica
      const effectiveCycleNetAfterFees = roundCents(
        plan.cycleGrossAmount * (1 - 0.0299 - 0.01) - 0.49
      );
      assert.ok(
        effectiveCycleNetAfterFees >= plan.cycleNetClinicAmount - 0.01,
        `Ciclo líquido após taxas (${effectiveCycleNetAfterFees}) deve cobrir ${plan.cycleNetClinicAmount}`
      );
    }
  });

  it('No modo absorção (feePassThrough = false), parcela bruta equivale à líquida sem acréscimo', () => {
    const plan = calculateSmartInstallmentPlan({
      netTotalAmount: 2400,
      cycles: 12,
      feePassThrough: false,
      gatewayMonthlyFeePercent: 2.99,
      gatewayFixedFeeBrl: 0.49,
    });
    assert.equal(plan.cycleGrossAmount, 200);
    assert.equal(plan.grossTotalAmount, 2400);
    assert.equal(plan.estimatedFeeTotal, 0);
  });

  it('Respeita valor mínimo por parcela mensal ao listar opções', () => {
    const smallOptions = calculateSmartInstallmentOptions({
      netTotalAmount: 100,
      maxCycles: 12,
      feePassThrough: false,
    });
    assert.ok(smallOptions.every(o => o.cycleGrossAmount >= SMART_MIN_CYCLE_AMOUNT_BRL));
    assert.equal(smallOptions[smallOptions.length - 1]?.cycles, 5); // 100 / 5 = 20

    const tinyOptions = calculateSmartInstallmentOptions({
      netTotalAmount: 30,
      maxCycles: 12,
      feePassThrough: false,
    });
    assert.deepEqual(tinyOptions, []);
  });
});

describe('Parcela Inteligente — Termo Eletrônico de Confissão de Dívida (SHA-256)', () => {
  it('Gera texto canônico e hash SHA-256 determinístico contendo cláusulas essenciais', () => {
    const params = {
      clinicName: 'Clínica Odonto Premium Ltda',
      clinicCnpj: '12.345.678/0001-90',
      patientName: 'Maria Aparecida Silva',
      patientCpf: '52998224725',
      descricao: 'Protocolo sobre implantes',
      cycles: 12,
      cycleAmount: 412.5,
      totalAmount: 4950,
      finePercent: 2.0,
      interestMonthlyPercent: 1.0,
      firstDueDate: '2026-06-15',
    };

    const c1 = buildDebtConfessionContract(params);
    const c2 = buildDebtConfessionContract(params);

    assert.equal(c1.version, SMART_CONTRACT_VERSION);
    assert.equal(c1.sha256.length, 64);
    assert.equal(c1.sha256, c2.sha256);
    assert.equal(c1.text, buildDebtConfessionContractText(params));

    assert.ok(c1.text.includes('Clínica Odonto Premium Ltda'));
    assert.ok(c1.text.includes('529.982.247-25'));
    assert.ok(c1.text.includes('12 (12) parcelas mensais'));
    assert.ok(c1.text.includes('NÃO cancela o contrato nem quita o saldo devedor'));
    assert.ok(c1.text.includes('2,00%'));
    assert.ok(c1.text.includes('1,00% ao mês'));
    assert.ok(c1.text.includes('Serasa Experian'));
  });
});

describe('Parcela Inteligente — Mapeamento de Status Asaas e Agregação de Ciclos', () => {
  it('Mapeia corretamente todos os status do Asaas para SmartCycleStatus', () => {
    assert.equal(mapAsaasCycleStatus('CONFIRMED'), 'CONFIRMED');
    assert.equal(mapAsaasCycleStatus('RECEIVED'), 'RECEIVED');
    assert.equal(mapAsaasCycleStatus('RECEIVED_IN_CASH'), 'RECEIVED');
    assert.equal(mapAsaasCycleStatus('OVERDUE'), 'OVERDUE');
    assert.equal(mapAsaasCycleStatus('DUNNING_REQUESTED'), 'DUNNING_REQUESTED');
    assert.equal(mapAsaasCycleStatus('DUNNING_RECEIVED'), 'DUNNING_RECEIVED');
    assert.equal(mapAsaasCycleStatus('CHARGEBACK_REQUESTED'), 'CHARGEBACK');
    assert.equal(mapAsaasCycleStatus('PENDING'), 'SCHEDULED');

    assert.equal(isCyclePaidStatus('CONFIRMED'), true);
    assert.equal(isCyclePaidStatus('RECEIVED'), true);
    assert.equal(isCyclePaidStatus('DUNNING_RECEIVED'), true);
    assert.equal(isCyclePaidStatus('OVERDUE'), false);

    assert.equal(isCycleOverdueStatus('OVERDUE'), true);
    assert.equal(isCycleOverdueStatus('DUNNING_REQUESTED'), true);
    assert.equal(isCycleOverdueStatus('SCHEDULED'), false);
  });

  it('Calcula corretamente status agregado do link (PENDING → ACTIVE_RECURRING → OVERDUE_RECURRING → PAID / CHARGEBACK)', () => {
    const base = [
      { cycle_number: 1, status: 'SCHEDULED', amount: 100, net_clinic_amount: 95, due_date: '2026-06-01', payout_status: 'NOT_READY' },
      { cycle_number: 2, status: 'SCHEDULED', amount: 100, net_clinic_amount: 95, due_date: '2026-07-01', payout_status: 'NOT_READY' },
      { cycle_number: 3, status: 'SCHEDULED', amount: 100, net_clinic_amount: 95, due_date: '2026-08-01', payout_status: 'NOT_READY' },
    ];

    const s0 = summarizeSmartCycles(base, 3);
    assert.equal(s0.linkStatus, 'PENDING');
    assert.equal(s0.paidCount, 0);
    assert.equal(s0.nextDueDate, '2026-06-01');

    const s1 = summarizeSmartCycles(
      [
        { ...base[0], status: 'CONFIRMED', payout_status: 'PAID_OUT' },
        base[1],
        base[2],
      ],
      3
    );
    assert.equal(s1.linkStatus, 'ACTIVE_RECURRING');
    assert.equal(s1.paidCount, 1);
    assert.equal(s1.paidNetTotal, 95);
    assert.equal(s1.paidOutNetTotal, 95);
    assert.equal(s1.nextDueDate, '2026-07-01');

    const s2 = summarizeSmartCycles(
      [
        { ...base[0], status: 'RECEIVED' },
        { ...base[1], status: 'OVERDUE' },
        base[2],
      ],
      3
    );
    assert.equal(s2.linkStatus, 'OVERDUE_RECURRING');
    assert.equal(s2.overdueCount, 1);
    assert.equal(s2.nextDueDate, '2026-07-01');

    const s3 = summarizeSmartCycles(
      [
        { ...base[0], status: 'RECEIVED' },
        { ...base[1], status: 'DUNNING_RECEIVED' },
        { ...base[2], status: 'CONFIRMED' },
      ],
      3
    );
    assert.equal(s3.linkStatus, 'PAID');
    assert.equal(s3.allPaid, true);
    assert.equal(s3.remainingCount, 0);
    assert.equal(s3.nextDueDate, null);

    const sCb = summarizeSmartCycles(
      [
        { ...base[0], status: 'CHARGEBACK' },
        { ...base[1], status: 'RECEIVED' },
        { ...base[2], status: 'RECEIVED' },
      ],
      3
    );
    assert.equal(sCb.linkStatus, 'CHARGEBACK');
  });
});
