// tests/pix-parcelado-pagaleve.test.ts
// Testes unitários do módulo Pix Parcelado (API Direta Pagaleve white-label + modo auxiliar WooCommerce + travas de Split)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  buildPixParceladoPublicPayUrl,
  buildPixParceladoReturnUrl,
  buildPixParceladoWhatsAppUrl,
  buildSanitizedExternalServiceLabel,
  buildWooGuestOrderPayUrl,
  calculateBiweeklyInstallmentsPreview,
  isValidPixParceladoCode,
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
  clearPagaleveTokenCache,
  createPagaleveCheckout,
  createPagalevePaymentCapture,
  isPagaleveApiConfigured,
  mapPagaleveStateToPixParcelado,
  refundPagalevePayment,
  verifyPagaleveWebhookToken,
} from '../src/lib/pix-parcelado/pagaleve-api-client';
import {
  createDynamicWooOrder,
  extractWooOrderMeta,
  isValidWooBaseUrl,
  isWooWebhookPing,
  verifyWooWebhookSignature,
} from '../src/lib/pix-parcelado/woo-client';

function makeDefaultSettings(
  overrides: Partial<PixParceladoSettingsDTO> = {}
): PixParceladoSettingsDTO {
  return {
    enabled_global: false,
    integration_mode: 'direct_api',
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

describe('Pix Parcelado — White-Label (Sem citar provedor), LGPD e Cronograma 4x', () => {
  it('Gera rótulo comercial não-clínico, links Benavera e WhatsApp 100% white-label (sem mencionar Pagaleve)', () => {
    const code = 'PIXPG-AB12CD34EF';
    assert.equal(isValidPixParceladoCode(code), true);
    assert.equal(isValidPixParceladoCode('invalido'), false);

    const label = buildSanitizedExternalServiceLabel(code);
    assert.equal(label, `Serviço Clínico Benavera (${code})`);
    assert.equal(label.toLowerCase().includes('pagaleve'), false);

    const publicUrl = buildPixParceladoPublicPayUrl(code, 'https://www.benavera.com.br/');
    assert.equal(publicUrl, 'https://www.benavera.com.br/pagar-pix/PIXPG-AB12CD34EF');
    assert.equal(publicUrl.toLowerCase().includes('pagaleve'), false);

    const returnUrl = buildPixParceladoReturnUrl(code, 'approved', 'https://www.benavera.com.br');
    assert.equal(
      returnUrl,
      'https://www.benavera.com.br/pagar-pix/PIXPG-AB12CD34EF?outcome=approved'
    );

    const wa = buildPixParceladoWhatsAppUrl({
      phone: '(11) 99999-8888',
      patientName: 'Carlos Eduardo',
      clinicName: 'Clínica Vida',
      amount: 1200,
      installments: 4,
      paymentUrl: publicUrl,
      isSandbox: false,
    });
    assert.ok(wa.startsWith('https://wa.me/5511999998888?text='));
    const decoded = decodeURIComponent(wa.split('?text=')[1]);
    assert.ok(decoded.includes('Pix Parcelado'));
    assert.ok(decoded.includes(publicUrl));
    assert.equal(decoded.toLowerCase().includes('pagaleve'), false);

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

  it('Mapeia estados da API Direta e do WooCommerce corretamente', () => {
    assert.equal(mapPagaleveStateToPixParcelado('NEW'), 'PENDING');
    assert.equal(mapPagaleveStateToPixParcelado('AUTHORIZED'), 'AUTHORIZED');
    assert.equal(mapPagaleveStateToPixParcelado('COMPLETED'), 'PAID');
    assert.equal(mapPagaleveStateToPixParcelado('AUTHORIZED', 'CAPTURED'), 'PAID');
    assert.equal(mapPagaleveStateToPixParcelado('COMPLETED', 'REFUNDED'), 'REFUNDED');
    assert.equal(mapPagaleveStateToPixParcelado('CANCELED'), 'CANCELLED');
    assert.equal(mapPagaleveStateToPixParcelado('EXPIRED'), 'EXPIRED');
    assert.equal(mapPagaleveStateToPixParcelado('DECLINED'), 'DECLINED');

    assert.equal(mapWooOrderStatusToPixParcelado('pending'), 'PENDING');
    assert.equal(mapWooOrderStatusToPixParcelado('processing'), 'PAID');
    assert.equal(mapWooOrderStatusToPixParcelado('refunded'), 'REFUNDED');
    assert.equal(mapWooOrderStatusToPixParcelado('failed'), 'DECLINED');
  });

  it('Valida chaves de idempotência e token de webhook com comparação timing-safe', () => {
    assert.equal(normalizeIdempotencyKey('bv_pixpg_1234567890abcdef'), 'bv_pixpg_1234567890abcdef');
    assert.equal(normalizeIdempotencyKey('curta'), null);
    assert.equal(normalizeIdempotencyKey('chave invalida'), null);

    const mockEnv = {
      PAGALEVE_WEBHOOK_SECRET: 'segredo_webhook_direto_benavera_2026_32chars',
    } as unknown as NodeJS.ProcessEnv;
    assert.equal(
      verifyPagaleveWebhookToken('segredo_webhook_direto_benavera_2026_32chars', mockEnv),
      true
    );
    assert.equal(verifyPagaleveWebhookToken('errado', mockEnv), false);
    assert.equal(verifyPagaleveWebhookToken('', mockEnv), false);
  });
});

describe('Pix Parcelado — API Direta REST (Auth JWT + Checkout + Captura + Reembolso)', () => {
  it('Autentica com cache JWT, renova automaticamente em 401, cria checkout 4x, captura e estorna com Idempotency-Key', async () => {
    clearPagaleveTokenCache();
    const originalFetch = globalThis.fetch;
    const prevUser = process.env.PAGALEVE_API_USERNAME;
    const prevPass = process.env.PAGALEVE_API_PASSWORD;
    const prevBase = process.env.PAGALEVE_SANDBOX_BASE_URL;

    process.env.PAGALEVE_API_USERNAME = 'merchant_sandbox_key';
    process.env.PAGALEVE_API_PASSWORD = 'merchant_sandbox_secret';
    process.env.PAGALEVE_SANDBOX_BASE_URL = 'https://sandbox-api.pagaleve.io';

    assert.equal(isPagaleveApiConfigured('sandbox'), true);

    const calls: Array<{ url: string; method: string; auth?: string; idem?: string; body?: any }> = [];
    let authCount = 0;
    let captureCalls = 0;

    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      const method = String(init?.method || 'GET');
      const headers = (init?.headers || {}) as Record<string, string>;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({
        url,
        method,
        auth: headers.Authorization,
        idem: headers['Idempotency-Key'],
        body,
      });

      if (url.endsWith('/v1/authentication')) {
        authCount += 1;
        return new Response(
          JSON.stringify(
            authCount === 1
              ? {
                  token: `jwt_token_${authCount}`,
                  refresh_token: 'ref_tok',
                  expiration_date: new Date(Date.now() + 3600 * 1000).toISOString(),
                }
              : {
                  access_token: `jwt_token_${authCount}`,
                  token_type: 'Bearer',
                  expires_in: 3600,
                }
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/v1/checkouts')) {
        return new Response(
          JSON.stringify({
            id: 'chk_pg_001',
            state: 'NEW',
            redirect_checkout_url: 'https://sandbox-checkout.pagaleve.io/chk_pg_001',
            expiration_date: '2026-12-27T01:00:00Z',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/v1/payments')) {
        captureCalls += 1;
        // Simula 401 na 1ª tentativa de captura para testar renovação automática do JWT
        if (captureCalls === 1) {
          return new Response(JSON.stringify({ message: 'Expired token' }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            id: 'pay_pg_001',
            checkout_id: 'chk_pg_001',
            state: 'CAPTURED',
            amount: 160000,
            currency: 'BRL',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.endsWith('/v1/payments/pay_pg_001/refund')) {
        return new Response(
          JSON.stringify({
            id: 'ref_pg_001',
            payment_id: 'pay_pg_001',
            amount: 160000,
            state: 'REFUNDED',
          }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    try {
      // 1. Checkout 4x
      const chk = await createPagaleveCheckout({
        environment: 'sandbox',
        operationCode: 'PIXPG-API00001',
        idempotencyKey: 'idem_chk_001',
        amountBrl: 1600,
        serviceLabel: buildSanitizedExternalServiceLabel('PIXPG-API00001'),
        approveUrl: 'https://www.benavera.com.br/pagar-pix/PIXPG-API00001?outcome=approved',
        cancelUrl: 'https://www.benavera.com.br/pagar-pix/PIXPG-API00001?outcome=cancelled',
        webhookUrl: 'https://www.benavera.com.br/api/webhooks/pagaleve/tok123',
        patientName: 'Beatriz Oliveira',
        patientEmail: 'beatriz@example.com',
        patientPhone: '(11) 98765-4321',
        patientCpfDigits: '52998224725',
        billingAddress: {
          zipCode: '01001000',
          street: 'Praça da Sé',
          number: '100',
          neighborhood: 'Sé',
          city: 'São Paulo',
          state: 'SP',
        },
      });

      assert.equal(chk.checkoutId, 'chk_pg_001');
      assert.equal(chk.checkoutUrl, 'https://sandbox-checkout.pagaleve.io/chk_pg_001');
      assert.equal(authCount, 1);

      const chkCall = calls.find(c => c.url.endsWith('/v1/checkouts'))!;
      assert.equal(chkCall.auth, 'Bearer jwt_token_1');
      assert.equal(chkCall.idem, 'idem_chk_001');
      assert.equal(chkCall.body.is_pix_upfront, false);
      assert.equal(chkCall.body.order.amount, 160000);
      assert.equal(chkCall.body.order.items[0].price, 160000);
      assert.equal(chkCall.body.order.shipping.pickup, true);
      assert.equal(chkCall.body.order.shipping.address.zip_code, '01001000');
      assert.equal(chkCall.body.shopper.cpf, '52998224725');
      assert.equal(chkCall.body.shopper.billing_address.zip_code, '01001000');
      assert.equal(chkCall.body.shopper.billing_address.phone_number, '11987654321');

      // 2. Captura (simula 401 -> renova JWT automaticamente -> sucesso com jwt_token_2)
      const payment = await createPagalevePaymentCapture({
        environment: 'sandbox',
        checkoutId: 'chk_pg_001',
        amountBrl: 1600,
        operationCode: 'PIXPG-API00001',
        idempotencyKey: 'capture_PIXPG-API00001',
      });
      assert.equal(payment.id, 'pay_pg_001');
      assert.equal(payment.state, 'CAPTURED');
      assert.equal(authCount, 2);

      // 3. Reembolso (reutiliza jwt_token_2 em cache sem nova chamada /v1/authentication)
      const refund = await refundPagalevePayment({
        environment: 'sandbox',
        paymentId: 'pay_pg_001',
        amountBrl: 1600,
        reason: 'REQUESTED_BY_CUSTOMER',
        reference: 'REF-PIXPG-API00001',
        idempotencyKey: 'refund_PIXPG-API00001',
      });
      assert.equal(refund.id, 'ref_pg_001');
      assert.equal(authCount, 2);

      const refCall = calls.find(c => c.url.endsWith('/refund'))!;
      assert.equal(refCall.auth, 'Bearer jwt_token_2');
      assert.equal(refCall.idem, 'refund_PIXPG-API00001');
      assert.equal(refCall.body.amount, 160000);
    } finally {
      clearPagaleveTokenCache();
      globalThis.fetch = originalFetch;
      if (prevUser === undefined) delete process.env.PAGALEVE_API_USERNAME;
      else process.env.PAGALEVE_API_USERNAME = prevUser;
      if (prevPass === undefined) delete process.env.PAGALEVE_API_PASSWORD;
      else process.env.PAGALEVE_API_PASSWORD = prevPass;
      if (prevBase === undefined) delete process.env.PAGALEVE_SANDBOX_BASE_URL;
      else process.env.PAGALEVE_SANDBOX_BASE_URL = prevBase;
    }
  });
});

describe('Pix Parcelado — Arquitetura Futura de Split (Travas Regulatórias)', () => {
  it('Bloqueia execução de split por padrão e exige dupla trava formal antes de liberar', () => {
    const settings = makeDefaultSettings();
    const readiness = evaluatePagaleveSplitReadiness(settings, {} as NodeJS.ProcessEnv);

    assert.equal(readiness.canExecuteLiveSplit, false);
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
    assert.equal(blueprint.totalAmountCents, toCents(1000));
    assert.equal(blueprint.marketplaceCommissionCents + blueprint.clinicNetCents, blueprint.totalAmountCents);

    const authorizedSettings = makeDefaultSettings({
      marketplace_split_enabled: true,
      split_authorization_status: 'AUTHORIZED',
      split_authorization_reference: 'CONTRATO-MKT-2026-01',
      marketplace_provider_id: 'benavera-mkt',
    });
    assert.doesNotThrow(() =>
      assertPagaleveSplitExecutionAllowed(authorizedSettings, 'seller-01', {
        PAGALEVE_MARKETPLACE_SPLIT_AUTHORIZED: 'true',
      } as unknown as NodeJS.ProcessEnv)
    );
  });
});

describe('Pix Parcelado — Modo Auxiliar WooCommerce (HMAC + Guest Order)', () => {
  it('Valida assinatura HMAC-SHA256 Base64, ping e criação guest sem conta', async () => {
    const secret = 'segredo_super_forte_benavera_woo_2026';
    const rawBody = JSON.stringify({ id: 501, status: 'processing', total: '1200.00' });
    const validSig = createHmac('sha256', secret).update(rawBody, 'utf8').digest('base64');

    assert.equal(verifyWooWebhookSignature(rawBody, validSig, secret), true);
    assert.equal(verifyWooWebhookSignature(rawBody + ' ', validSig, secret), false);
    assert.equal(isWooWebhookPing('webhook_id=14', 'ping'), true);
    assert.equal(isValidWooBaseUrl('https://pagamentos.benavera.com.br'), true);
    assert.equal(isValidWooBaseUrl('http://pagamentos.benavera.com.br'), false);

    const guestUrl = buildWooGuestOrderPayUrl({
      baseUrl: 'https://pagamentos.benavera.com.br/',
      wooOrderId: 482,
      orderKey: 'wc_order_abc123XYZ',
      operationCode: 'PIXPG-99AA11BB',
    });
    assert.equal(
      guestUrl,
      'https://pagamentos.benavera.com.br/checkout/order-pay/482/?pay_for_order=true&key=wc_order_abc123XYZ&bv_op=PIXPG-99AA11BB'
    );

    const originalFetch = globalThis.fetch;
    const prevKey = process.env.WOO_PAGALEVE_CONSUMER_KEY;
    const prevSecret = process.env.WOO_PAGALEVE_CONSUMER_SECRET;
    const prevBase = process.env.WOO_PAGALEVE_BASE_URL;
    const prevProd = process.env.WOO_PAGALEVE_BASE_PRODUCT_ID;

    process.env.WOO_PAGALEVE_CONSUMER_KEY = 'ck_test_benavera_key_12345';
    process.env.WOO_PAGALEVE_CONSUMER_SECRET = 'cs_test_benavera_secret_67890';
    process.env.WOO_PAGALEVE_BASE_URL = 'https://pagamentos.benavera.com.br';
    process.env.WOO_PAGALEVE_BASE_PRODUCT_ID = '99';

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          id: 777,
          order_key: 'wc_order_mock777',
          status: 'pending',
          currency: 'BRL',
          total: '1850.50',
          payment_method: 'pagaleve',
          payment_method_title: 'Pix Parcelado',
          transaction_id: '',
          meta_data: [{ key: '_benavera_operation_code', value: 'PIXPG-TEST01' }],
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    try {
      const created = await createDynamicWooOrder({
        operationCode: 'PIXPG-TEST01',
        clinicId: '11111111-1111-4111-8111-111111111111',
        patientName: 'Ana Clara Souza',
        serviceLabel: buildSanitizedExternalServiceLabel('PIXPG-TEST01'),
        amountBrl: 1850.5,
        environment: 'sandbox',
      });
      assert.equal(created.wooOrderId, 777);
      const meta = extractWooOrderMeta({
        id: 777,
        order_key: 'wc_order_mock777',
        status: 'processing',
        currency: 'BRL',
        total: '1850.50',
        payment_method: 'pagaleve',
        payment_method_title: 'Pix Parcelado',
        transaction_id: 'pg_pay_999',
        meta_data: [{ key: '_benavera_operation_code', value: 'PIXPG-TEST01' }],
      });
      assert.equal(meta.operationCode, 'PIXPG-TEST01');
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
