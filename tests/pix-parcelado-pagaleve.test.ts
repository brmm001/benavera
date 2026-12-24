// tests/pix-parcelado-pagaleve.test.ts
// Testes unitários da integração auxiliar WordPress + WooCommerce + Pagaleve (Pix Parcelado)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  buildPixParceladoWhatsAppUrl,
  buildSanitizedExternalServiceLabel,
  buildWooGuestOrderPayUrl,
  calculateBiweeklyInstallmentsPreview,
  mapWooOrderStatusToPixParcelado,
  maskCpfForStorage,
  normalizeIdempotencyKey,
  roundBrl,
  toCents,
  type PixParceladoSettingsDTO,
} from '../src/lib/pix-parcelado/types';
import {
  assertPagaleveSplitExecutionAllowed,
  buildPagaleveSplitBlueprint,
  evaluatePagaleveSplitReadiness,
} from '../src/lib/pix-parcelado/split-architecture';
import {
  createDynamicWooOrder,
  extractWooOrderMeta,
  isValidWooBaseUrl,
  isWooWebhookPing,
  verifyWooWebhookSignature,
} from '../src/lib/pix-parcelado/woo-client';

function makeDefaultSettings(overrides: Partial<PixParceladoSettingsDTO> = {}): PixParceladoSettingsDTO {
  return {
    enabled_global: false,
    environment: 'sandbox',
    allow_real_transactions: false,
    woo_base_url: 'https://pagamentos.benavera.com.br',
    default_payment_method: 'pagaleve',
    min_amount: 50,
    max_amount: 15000,
    max_installments: 4,
    marketplace_split_enabled: false,
    marketplace_provider_id: 'benavera-marketplace',
    default_benavera_fee_percent: 3.5,
    split_authorization_status: 'PENDING_PAGALEVE_APPROVAL',
    split_authorized_at: null,
    split_authorization_reference: null,
    ...overrides,
  };
}

describe('Pix Parcelado (Pagaleve via WooCommerce) — Tipos, LGPD e Fluxo Convidado', () => {
  it('Gera rótulo comercial não-clínico e mascara CPF para armazenamento seguro (LGPD)', () => {
    const label = buildSanitizedExternalServiceLabel('PIXPG-AB12CD34');
    assert.equal(label, 'Serviço Clínico Benavera (PIXPG-AB12CD34)');
    assert.equal(maskCpfForStorage('529.982.247-25'), '***.982.247-**');
    assert.equal(maskCpfForStorage('12345'), null);
  });

  it('Calcula 4 parcelas quinzenais com soma exata até o último centavo', () => {
    for (const total of [100, 333.33, 1250.5, 4999.99]) {
      const schedule = calculateBiweeklyInstallmentsPreview(total, 4);
      assert.equal(schedule.length, 4);
      assert.deepEqual(
        schedule.map(s => s.dias),
        [0, 15, 30, 45]
      );
      const sum = roundBrl(schedule.reduce((acc, s) => acc + s.valor, 0));
      assert.equal(sum, roundBrl(total));
    }
  });

  it('Constrói URL direta de pagamento convidado (order-pay) sem exigir conta WooCommerce', () => {
    const url = buildWooGuestOrderPayUrl({
      baseUrl: 'https://pagamentos.benavera.com.br/',
      wooOrderId: 482,
      orderKey: 'wc_order_abc123XYZ',
      operationCode: 'PIXPG-99AA11BB',
    });
    assert.equal(
      url,
      'https://pagamentos.benavera.com.br/checkout/order-pay/482/?pay_for_order=true&key=wc_order_abc123XYZ&bv_op=PIXPG-99AA11BB'
    );

    const wa = buildPixParceladoWhatsAppUrl({
      phone: '(11) 99999-8888',
      patientName: 'Carlos Eduardo',
      clinicName: 'Clínica Vida',
      amount: 1200,
      installments: 4,
      paymentUrl: url,
      isSandbox: true,
    });
    assert.ok(wa.startsWith('https://wa.me/5511999998888?text='));
    const decoded = decodeURIComponent(wa.split('?text=')[1]);
    assert.ok(decoded.includes('Carlos'));
    assert.ok(decoded.includes('Pagaleve'));
    assert.ok(decoded.includes('SANDBOX'));
    assert.ok(decoded.includes(url));
  });

  it('Mapeia todos os estados WooCommerce e Pagaleve (pendente, pago, cancelado, recusado, reembolsado, expirado)', () => {
    assert.equal(mapWooOrderStatusToPixParcelado('pending'), 'PENDING');
    assert.equal(mapWooOrderStatusToPixParcelado('on-hold'), 'PENDING');
    assert.equal(mapWooOrderStatusToPixParcelado('on-hold', 'AUTHORIZED'), 'AUTHORIZED');
    assert.equal(mapWooOrderStatusToPixParcelado('processing'), 'PAID');
    assert.equal(mapWooOrderStatusToPixParcelado('completed'), 'PAID');
    assert.equal(mapWooOrderStatusToPixParcelado('cancelled'), 'CANCELLED');
    assert.equal(mapWooOrderStatusToPixParcelado('failed'), 'DECLINED');
    assert.equal(mapWooOrderStatusToPixParcelado('refunded'), 'REFUNDED');
    assert.equal(mapWooOrderStatusToPixParcelado('pending', 'EXPIRED'), 'EXPIRED');
    assert.equal(mapWooOrderStatusToPixParcelado('pending', 'CANCELED'), 'CANCELLED');
  });

  it('Valida chaves de idempotência e URL HTTPS do WooCommerce', () => {
    assert.equal(normalizeIdempotencyKey('bv_pixpg_1234567890abcdef'), 'bv_pixpg_1234567890abcdef');
    assert.equal(normalizeIdempotencyKey('curta'), null);
    assert.equal(normalizeIdempotencyKey('chave invalida com espaco'), null);
    assert.equal(isValidWooBaseUrl('https://pagamentos.benavera.com.br'), true);
    assert.equal(isValidWooBaseUrl('http://pagamentos.benavera.com.br'), false);
    assert.equal(isValidWooBaseUrl('notaurl'), false);
  });
});

describe('Pix Parcelado — Autenticação HMAC-SHA256 e Ping de Webhooks WooCommerce', () => {
  it('Valida assinatura X-WC-Webhook-Signature Base64 com timingSafeEqual e rejeita adulterações', () => {
    const secret = 'segredo_super_forte_benavera_woo_2026';
    const rawBody = JSON.stringify({ id: 501, status: 'processing', total: '1200.00' });
    const validSig = createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');

    assert.equal(verifyWooWebhookSignature(rawBody, validSig, secret), true);
    assert.equal(verifyWooWebhookSignature(rawBody + ' ', validSig, secret), false);
    assert.equal(verifyWooWebhookSignature(rawBody, validSig, 'outro_segredo'), false);
    assert.equal(verifyWooWebhookSignature(rawBody, '', secret), false);
    assert.equal(verifyWooWebhookSignature(rawBody, 'invalida!!!', secret), false);
  });

  it('Detecta ping inicial de cadastro de webhook sem disparar processamento de pedido', () => {
    assert.equal(isWooWebhookPing('webhook_id=14', 'ping'), true);
    assert.equal(isWooWebhookPing('webhook_id=29', null), true);
    assert.equal(isWooWebhookPing('{"id":501}', 'order.updated'), false);
  });
});

describe('Pix Parcelado — Arquitetura Futura de Split Pagaleve (Travas Regulatórias)', () => {
  it('Bloqueia execução de split por padrão e gera blueprint exato em centavos com executable=false', () => {
    const settings = makeDefaultSettings();
    const readiness = evaluatePagaleveSplitReadiness(settings, {} as NodeJS.ProcessEnv);

    assert.equal(readiness.canExecuteLiveSplit, false);
    assert.ok(readiness.blockingReasons.length >= 3);
    assert.throws(
      () => assertPagaleveSplitExecutionAllowed(settings, 'clinic-seller-01', {} as NodeJS.ProcessEnv),
      /PAGALEVE_SPLIT_NOT_AUTHORIZED/
    );

    const blueprint = buildPagaleveSplitBlueprint({
      amountBrl: 1000,
      settings,
      clinicName: 'Clínica Sorriso Real',
      clinicSellerProviderId: 'clinic-seller-01',
    });

    assert.equal(blueprint.executable, false);
    assert.equal(blueprint.mode, 'NONE_PENDING_APPROVAL');
    assert.equal(blueprint.totalAmountCents, toCents(1000));
    assert.equal(blueprint.marketplaceCommissionCents, 3500);
    assert.equal(blueprint.clinicNetCents, 96500);
    assert.ok(Array.isArray(blueprint.recipientsBlueprint));
    assert.equal(blueprint.recipientsBlueprint?.length, 2);
    assert.equal(
      blueprint.recipientsBlueprint!.reduce((acc, r) => acc + r.amount, 0),
      blueprint.totalAmountCents
    );
    assert.equal(blueprint.recipientsBlueprint![0].role, 'marketplace');
    assert.equal(blueprint.recipientsBlueprint![1].role, 'seller');
  });

  it('Só libera execução quando TODAS as travas formais (env + banco + contrato + seller) estão satisfeitas', () => {
    const authorizedSettings = makeDefaultSettings({
      marketplace_split_enabled: true,
      split_authorization_status: 'AUTHORIZED',
      split_authorization_reference: 'CONTRATO-PAGALEVE-MKT-2026-01',
      marketplace_provider_id: 'benavera-mkt',
    });

    // Sem variável de ambiente, continua bloqueado
    assert.throws(
      () => assertPagaleveSplitExecutionAllowed(authorizedSettings, 'seller-01', {} as NodeJS.ProcessEnv),
      /PAGALEVE_SPLIT_NOT_AUTHORIZED/
    );

    // Com env + banco autorizados mas sem seller_provider_id da clínica, bloqueia
    assert.throws(
      () =>
        assertPagaleveSplitExecutionAllowed(authorizedSettings, null, {
          PAGALEVE_MARKETPLACE_SPLIT_AUTHORIZED: 'true',
        } as unknown as NodeJS.ProcessEnv),
      /PAGALEVE_SELLER_NOT_ONBOARDED/
    );

    // Com todas as autorizações formais presentes, não lança erro
    assert.doesNotThrow(() =>
      assertPagaleveSplitExecutionAllowed(authorizedSettings, 'seller-01', {
        PAGALEVE_MARKETPLACE_SPLIT_AUTHORIZED: 'true',
      } as unknown as NodeJS.ProcessEnv)
    );
  });
});

describe('Pix Parcelado — Cliente REST WooCommerce (Criação Dinâmica de Pedido Guest)', () => {
  it('Envia Basic Auth, customer_id=0, valor exato em line_items e nenhum dado clínico sensível', async () => {
    const originalFetch = globalThis.fetch;
    const prevKey = process.env.WOO_PAGALEVE_CONSUMER_KEY;
    const prevSecret = process.env.WOO_PAGALEVE_CONSUMER_SECRET;
    const prevBase = process.env.WOO_PAGALEVE_BASE_URL;
    const prevProd = process.env.WOO_PAGALEVE_BASE_PRODUCT_ID;

    process.env.WOO_PAGALEVE_CONSUMER_KEY = 'ck_test_benavera_key_12345';
    process.env.WOO_PAGALEVE_CONSUMER_SECRET = 'cs_test_benavera_secret_67890';
    process.env.WOO_PAGALEVE_BASE_URL = 'https://pagamentos.benavera.com.br';
    process.env.WOO_PAGALEVE_BASE_PRODUCT_ID = '99';

    let capturedUrl = '';
    let capturedAuth = '';
    let capturedBody: any = null;

    globalThis.fetch = (async (input: any, init?: any) => {
      capturedUrl = String(input);
      capturedAuth = String(init?.headers?.Authorization || '');
      capturedBody = init?.body ? JSON.parse(String(init.body)) : null;
      return new Response(
        JSON.stringify({
          id: 777,
          order_key: 'wc_order_mock777',
          status: 'pending',
          currency: 'BRL',
          total: '1850.50',
          payment_method: 'pagaleve',
          payment_method_title: 'Pix Parcelado — Pagaleve',
          transaction_id: '',
          meta_data: [
            { key: '_benavera_operation_code', value: 'PIXPG-TEST01' },
            { key: '_pagaleve_checkout_id', value: 'chk_123' },
          ],
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const created = await createDynamicWooOrder({
        operationCode: 'PIXPG-TEST01',
        clinicId: '11111111-1111-4111-8111-111111111111',
        patientName: 'Ana Clara Souza',
        patientEmail: 'ana@example.com',
        patientPhone: '11999990000',
        patientCpfDigits: '52998224725',
        serviceLabel: buildSanitizedExternalServiceLabel('PIXPG-TEST01'),
        amountBrl: 1850.5,
        paymentMethod: 'pagaleve',
        environment: 'sandbox',
      });

      assert.equal(capturedUrl, 'https://pagamentos.benavera.com.br/wp-json/wc/v3/orders');
      assert.ok(capturedAuth.startsWith('Basic '));
      assert.equal(capturedBody.customer_id, 0);
      assert.equal(capturedBody.payment_method, 'pagaleve-pix');
      assert.equal(capturedBody.set_paid, false);
      assert.equal(capturedBody.currency, 'BRL');
      assert.equal(capturedBody.line_items[0].product_id, 99);
      assert.equal(capturedBody.line_items[0].total, '1850.50');
      assert.equal(capturedBody.line_items[0].name, 'Serviço Clínico Benavera (PIXPG-TEST01)');

      assert.equal(created.wooOrderId, 777);
      assert.equal(created.wooOrderKey, 'wc_order_mock777');
      assert.equal(
        created.paymentUrl,
        'https://pagamentos.benavera.com.br/checkout/order-pay/777/?pay_for_order=true&key=wc_order_mock777&bv_op=PIXPG-TEST01'
      );

      const meta = extractWooOrderMeta({
        id: 777,
        order_key: 'wc_order_mock777',
        status: 'processing',
        currency: 'BRL',
        total: '1850.50',
        payment_method: 'pagaleve',
        payment_method_title: 'Pix Parcelado — Pagaleve',
        transaction_id: 'pg_pay_999',
        meta_data: [
          { key: '_benavera_operation_code', value: 'PIXPG-TEST01' },
          { key: '_pagaleve_checkout_id', value: 'chk_123' },
        ],
      });
      assert.equal(meta.operationCode, 'PIXPG-TEST01');
      assert.equal(meta.pagaleveCheckoutId, 'chk_123');
      assert.equal(meta.pagalevePaymentId, 'pg_pay_999');
    } finally {
      globalThis.fetch = originalFetch;
      if (prevKey === undefined) delete process.env.WOO_PAGALEVE_CONSUMER_KEY;
      else process.env.WOO_PAGALEVE_CONSUMER_KEY = prevKey;
      if (prevSecret === undefined) delete process.env.WOO_PAGALEVE_CONSUMER_SECRET;
      else process.env.WOO_PAGALEVE_CONSUMER_SECRET = prevSecret;
      if (prevBase === undefined) delete process.env.WOO_PAGALEVE_BASE_URL;
      else process.env.WOO_PAGALEVE_BASE_URL = prevBase;
      if (prevProd === undefined) delete process.env.WOO_PAGALEVE_BASE_PRODUCT_ID;
      else process.env.WOO_PAGALEVE_BASE_PRODUCT_ID = prevProd;
    }
  });
});
