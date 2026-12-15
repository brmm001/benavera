// tests/card-payment-links.test.ts
// Testes unitários do módulo multi-gateway de Cartão Parcelado via Link (recebimento líquido sem descontos)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  CARD_LINK_PROVIDERS,
  buildCardLinkPublicUrl,
  buildCardLinkWhatsAppUrl,
  calculateCardLinkPricing,
  calculatePixTransparentAmount,
  getCardLinkProviderMeta,
  isValidCardLinkCode,
  normalizeCardLinkProvider,
  roundCents,
  roundUpCents,
} from '../src/lib/card-links/pricing';
import { mapAsaasStatus, mapMercadoPagoStatus } from '../src/lib/card-links/providers';
import {
  applySplitPartUpdate,
  canUseSplitPayment,
  computeSplitAmounts,
  createInitialSplitState,
  parseSplitExternalReference,
  readSplitPaymentState,
} from '../src/lib/card-links/split';
import { translateMpPaymentStatusDetail } from '../src/lib/mercadopago';

describe('Cartão Parcelado via Link — Precificação e Gross-Up (Recebimento Líquido Integral)', () => {
  it('Mercado Pago com repasse ativo garante recebimento líquido >= valor combinado em múltiplos valores', () => {
    const testAmounts = [50, 100, 349.9, 1500, 3750.33, 12000, 29999.99];
    for (const netAmount of testAmounts) {
      const result = calculateCardLinkPricing({
        netAmount,
        provider: 'mercadopago',
        feePassThrough: true,
        mdrPercent: 4.98,
        fixedFeeBrl: 0,
        benaveraTakeRatePercent: 0,
        maxInstallments: 12,
        monthlyInterestEstimatePercent: 2.49,
      });

      assert.equal(result.netAmount, roundCents(netAmount));
      assert.equal(result.nativePassThrough, false);
      assert.ok(result.grossAmount > result.netAmount, `grossAmount deve ser maior que netAmount para R$ ${netAmount}`);

      const receivedAfterFees = roundCents(
        result.grossAmount - result.gatewayFeeEstimated - result.benaveraFeeAmount
      );
      assert.ok(
        receivedAfterFees >= result.netAmount,
        `Para R$ ${netAmount}, líquido recebido (${receivedAfterFees}) deve ser >= ${result.netAmount}`
      );
      // Não deve cobrar em excesso (diferença máxima de poucos centavos devido ao arredondamento para cima)
      assert.ok(
        receivedAfterFees - result.netAmount <= 0.05,
        `Para R$ ${netAmount}, excesso (${receivedAfterFees - result.netAmount}) deve ser mínimo`
      );
    }
  });

  it('Asaas com taxa percentual + fixa + take rate Benavera garante recebimento líquido integral em até 21x', () => {
    const result = calculateCardLinkPricing({
      netAmount: 4200,
      provider: 'asaas',
      feePassThrough: true,
      mdrPercent: 3.49,
      fixedFeeBrl: 0.49,
      benaveraTakeRatePercent: 1.5,
      maxInstallments: 21,
      monthlyInterestEstimatePercent: 2.49,
    });

    assert.equal(result.maxInstallments, 21);
    assert.equal(result.nativePassThrough, false);
    assert.ok(result.gatewayFeeEstimated > 0);
    assert.ok(result.benaveraFeeAmount > 0);

    const netClinicReceived = roundCents(
      result.grossAmount - result.gatewayFeeEstimated - result.benaveraFeeAmount
    );
    assert.ok(netClinicReceived >= 4200, `Recebido (${netClinicReceived}) deve cobrir integralmente R$ 4200`);

    const terms = result.installmentPreview.map((p) => p.parcelas);
    assert.ok(terms.includes(1));
    assert.ok(terms.includes(12));
    assert.ok(terms.includes(21));
  });

  it('InfinitePay usa repasse nativo: grossAmount = netAmount quando take rate é 0%', () => {
    const result = calculateCardLinkPricing({
      netAmount: 2500,
      provider: 'infinitepay',
      feePassThrough: true,
      mdrPercent: 4.98, // ignorado no repasse nativo
      fixedFeeBrl: 0.99, // ignorado no repasse nativo
      benaveraTakeRatePercent: 0,
      maxInstallments: 12,
    });

    assert.equal(result.nativePassThrough, true);
    assert.equal(result.grossAmount, 2500);
    assert.equal(result.gatewayFeeEstimated, 0);
    assert.equal(result.benaveraFeeAmount, 0);
    assert.equal(result.maxInstallments, 12);
  });

  it('InfinitePay com take rate Benavera > 0 faz gross-up apenas do take rate para preservar líquido da clínica', () => {
    const result = calculateCardLinkPricing({
      netAmount: 1000,
      provider: 'infinitepay',
      feePassThrough: true,
      mdrPercent: 5,
      fixedFeeBrl: 1,
      benaveraTakeRatePercent: 2,
      maxInstallments: 12,
    });

    assert.equal(result.nativePassThrough, true);
    assert.equal(result.gatewayFeeEstimated, 0);
    assert.ok(result.grossAmount > 1000);
    assert.ok(roundCents(result.grossAmount - result.benaveraFeeAmount) >= 1000);
  });

  it('Modo absorção (feePassThrough = false) mantém grossAmount igual ao netAmount e simula parcelas sem juros', () => {
    const result = calculateCardLinkPricing({
      netAmount: 1200,
      provider: 'mercadopago',
      feePassThrough: false,
      mdrPercent: 4.98,
      fixedFeeBrl: 0,
      benaveraTakeRatePercent: 0,
      maxInstallments: 12,
      monthlyInterestEstimatePercent: 2.99,
    });

    assert.equal(result.grossAmount, 1200);
    assert.equal(result.nativePassThrough, false);
    const p12 = result.installmentPreview.find((p) => p.parcelas === 12);
    assert.ok(p12);
    assert.equal(p12.valorParcelaEstimado, 100);
    assert.equal(p12.valorTotalEstimado, 1200);
  });

  it('Limita parcelas ao máximo permitido por cada intermediadora', () => {
    const mp = calculateCardLinkPricing({
      netAmount: 1000,
      provider: 'mercadopago',
      feePassThrough: true,
      mdrPercent: 4.98,
      fixedFeeBrl: 0,
      benaveraTakeRatePercent: 0,
      maxInstallments: 21,
    });
    assert.equal(mp.maxInstallments, 18);
    assert.ok(mp.installmentPreview.some((p) => p.parcelas === 18));

    const ip = calculateCardLinkPricing({
      netAmount: 1000,
      provider: 'infinitepay',
      feePassThrough: true,
      mdrPercent: 0,
      fixedFeeBrl: 0,
      benaveraTakeRatePercent: 0,
      maxInstallments: 18,
    });
    assert.equal(ip.maxInstallments, 12);

    const asaas = calculateCardLinkPricing({
      netAmount: 1000,
      provider: 'asaas',
      feePassThrough: true,
      mdrPercent: 3.49,
      fixedFeeBrl: 0.49,
      benaveraTakeRatePercent: 0,
      maxInstallments: 36,
    });
    assert.equal(asaas.maxInstallments, 21);
  });

  it('Trata valores nulos ou negativos com segurança', () => {
    const zero = calculateCardLinkPricing({
      netAmount: 0,
      provider: 'mercadopago',
      feePassThrough: true,
      mdrPercent: 4.98,
      fixedFeeBrl: 0,
      benaveraTakeRatePercent: 0,
      maxInstallments: 12,
    });
    assert.equal(zero.netAmount, 0);
    assert.equal(zero.grossAmount, 0);
    assert.deepEqual(zero.installmentPreview, []);
    assert.equal(roundUpCents(-10), 0);
    assert.equal(roundCents(Number.NaN), 0);
  });
});

describe('Cartão Parcelado via Link — Provedores, Validações e Links', () => {
  it('Normaliza provedores e retorna metadados corretos', () => {
    assert.equal(CARD_LINK_PROVIDERS.length, 3);
    assert.equal(normalizeCardLinkProvider('INFINITEPAY'), 'infinitepay');
    assert.equal(normalizeCardLinkProvider('asaas'), 'asaas');
    assert.equal(normalizeCardLinkProvider('desconhecido'), 'mercadopago');
    assert.equal(getCardLinkProviderMeta('asaas').maxInstallments, 21);
    assert.equal(getCardLinkProviderMeta('infinitepay').nativeFeePassThrough, true);
  });

  it('Valida formato do código público de link de pagamento', () => {
    assert.equal(isValidCardLinkCode('abc123def456'), true);
    assert.equal(isValidCardLinkCode('A1B2C3D4E5F67890'), true);
    assert.equal(isValidCardLinkCode('curto'), false);
    assert.equal(isValidCardLinkCode('../etc/passwd'), false);
    assert.equal(isValidCardLinkCode('abc-123-def-456'), false);
  });

  it('Constrói URL pública e link de WhatsApp corretamente', () => {
    const url = buildCardLinkPublicUrl('a1b2c3d4e5f6', 'https://www.benavera.com.br/');
    assert.equal(url, 'https://www.benavera.com.br/pagar/a1b2c3d4e5f6');

    const waWithPhone = buildCardLinkWhatsAppUrl({
      phone: '(11) 98888-7777',
      patientName: 'Maria Souza',
      clinicName: 'Clínica Sorriso',
      descricao: 'Implante dentário',
      netAmount: 2500,
      maxInstallments: 12,
      payUrl: url,
    });
    assert.ok(waWithPhone.startsWith('https://wa.me/5511988887777?text='));
    const decoded = decodeURIComponent(waWithPhone.split('?text=')[1]);
    assert.ok(decoded.includes('Maria'));
    assert.ok(decoded.includes('Clínica Sorriso'));
    assert.ok(decoded.includes('12x'));
    assert.ok(decoded.includes(url));

    const waNoPhone = buildCardLinkWhatsAppUrl({
      descricao: 'Clareamento',
      netAmount: 800,
      maxInstallments: 6,
      payUrl: url,
    });
    assert.ok(waNoPhone.startsWith('https://wa.me/?text='));
  });

  it('Mapeia status do Mercado Pago e do Asaas para CardLinkStatus', () => {
    assert.equal(mapMercadoPagoStatus('approved'), 'PAID');
    assert.equal(mapMercadoPagoStatus('refunded'), 'REFUNDED');
    assert.equal(mapMercadoPagoStatus('charged_back'), 'CHARGEBACK');
    assert.equal(mapMercadoPagoStatus('in_process'), 'PENDING');
    assert.equal(mapMercadoPagoStatus('rejected'), 'PENDING');

    assert.equal(mapAsaasStatus('CONFIRMED'), 'PAID');
    assert.equal(mapAsaasStatus('RECEIVED'), 'PAID');
    assert.equal(mapAsaasStatus('RECEIVED_IN_CASH'), 'PAID');
    assert.equal(mapAsaasStatus('REFUNDED'), 'REFUNDED');
    assert.equal(mapAsaasStatus('CHARGEBACK_REQUESTED'), 'CHARGEBACK');
    assert.equal(mapAsaasStatus('PENDING'), 'PENDING');
  });

  it('Calcula valor PIX transparente com gross-up de 0,99% garantindo líquido integral e economia vs cartão', () => {
    const card = calculateCardLinkPricing({
      netAmount: 2000,
      provider: 'mercadopago',
      feePassThrough: true,
      mdrPercent: 4.98,
      fixedFeeBrl: 0,
      benaveraTakeRatePercent: 0,
      maxInstallments: 12,
    });
    const pix = calculatePixTransparentAmount({
      netAmount: 2000,
      feePassThrough: true,
      benaveraTakeRatePercent: 0,
    });

    assert.ok(roundCents(pix.pixAmount - pix.pixFeeEstimated) >= 2000);
    assert.ok(pix.pixAmount < card.grossAmount, 'PIX transparente deve ser mais barato que cartão com MDR de 4,98%');

    const pixNoPassThrough = calculatePixTransparentAmount({
      netAmount: 2000,
      feePassThrough: false,
    });
    assert.equal(pixNoPassThrough.pixAmount, 2000);
  });

  it('Traduz motivos de aprovação, análise e recusa do Mercado Pago para mensagens amigáveis em português', () => {
    assert.ok(translateMpPaymentStatusDetail('approved', 'accredited').includes('aprovado'));
    assert.ok(translateMpPaymentStatusDetail('in_process', 'pending_contingency').includes('análise'));
    assert.ok(translateMpPaymentStatusDetail('rejected', 'cc_rejected_insufficient_amount').includes('limite'));
    assert.ok(translateMpPaymentStatusDetail('rejected', 'cc_rejected_bad_filled_security_code').includes('CVV'));
    assert.ok(translateMpPaymentStatusDetail('rejected', 'cc_rejected_call_for_authorize').includes('autorização'));
  });
});

describe('Pagamento com 2 Cartões na Mesma Compra (Split)', () => {
  it('Divide com soma exata até o último centavo e valida mínimo de R$ 10 por cartão', () => {
    assert.equal(canUseSplitPayment(19.99), false);
    assert.equal(canUseSplitPayment(20), true);

    // Valor ímpar em centavos: 1578.63 → 789.31 + 789.32 = 1578.63
    const half = computeSplitAmounts(1578.63);
    assert.equal(half.ok, true);
    if (half.ok) {
      assert.equal(half.card1Amount, 789.31);
      assert.equal(half.card2Amount, 789.32);
      assert.equal(Math.round((half.card1Amount + half.card2Amount) * 100), 157863);
    }

    // Valor customizado válido
    const custom = computeSplitAmounts(1500, 1000);
    assert.equal(custom.ok, true);
    if (custom.ok) {
      assert.equal(custom.card1Amount, 1000);
      assert.equal(custom.card2Amount, 500);
    }

    // Rejeita < R$ 10 no cartão 1 ou restante < R$ 10 no cartão 2
    assert.equal(computeSplitAmounts(1500, 9.99).ok, false);
    assert.equal(computeSplitAmounts(1500, 1495).ok, false);
  });

  it('Interpreta external_reference de 2 cartões (_p1 e _p2) e preserva referências normais', () => {
    assert.deepEqual(parseSplitExternalReference('bvcard_a1b2c3d4e5f6_1734000000_p1'), {
      orderNsu: 'bvcard_a1b2c3d4e5f6_1734000000',
      part: 1,
    });
    assert.deepEqual(parseSplitExternalReference('bvcard_a1b2c3d4e5f6_1734000000_p2'), {
      orderNsu: 'bvcard_a1b2c3d4e5f6_1734000000',
      part: 2,
    });
    assert.deepEqual(parseSplitExternalReference('bvcard_a1b2c3d4e5f6_1734000000'), {
      orderNsu: 'bvcard_a1b2c3d4e5f6_1734000000',
      part: null,
    });
  });

  it('Conclui compra apenas quando ambos os cartões estão PAID e nunca regride um cartão já pago', () => {
    const initial = createInitialSplitState(2000, 1200, 800);
    const step1 = applySplitPartUpdate(initial, 1, {
      status: 'PAID',
      paymentId: 'mp-111',
      installments: 10,
      brand: 'visa',
      lastFour: '4242',
    });
    assert.equal(step1.bothPaid, false);
    assert.equal(step1.totalPaidAmount, 1200);

    // Tentativa de regredir card1 de PAID para PENDING é ignorada
    const noRegress = applySplitPartUpdate(step1.nextState, 1, { status: 'PENDING' });
    assert.equal(noRegress.nextState.card1.status, 'PAID');

    // Aprovação do 2º cartão conclui a compra
    const step2 = applySplitPartUpdate(step1.nextState, 2, {
      status: 'PAID',
      paymentId: 'mp-222',
      installments: 6,
      brand: 'master',
      lastFour: '8888',
    });
    assert.equal(step2.bothPaid, true);
    assert.equal(step2.totalPaidAmount, 2000);
    assert.equal(step2.combinedBrand, 'visa + master');

    const restored = readSplitPaymentState({ splitPayment: step2.nextState });
    assert.ok(restored);
    assert.equal(restored.card1.paymentId, 'mp-111');
    assert.equal(restored.card2.paymentId, 'mp-222');
  });
});
