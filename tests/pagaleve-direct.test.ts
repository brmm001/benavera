import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildCheckout, makeSandbox, sandboxConfig } from '../src/lib/pix-parcelado/direct-sandbox';

const reference = randomUUID();
const row = { reference, amount: 5000, checkout_id: 'checkout-test' };
const origin = 'https://example.invalid';
function mock(
  state = 'AUTHORIZED',
  amount = 5000,
  paymentAmount = 5000,
  domain = 'sandbox-checkout.pagaleve.io',
) {
  const calls: string[] = [];
  const keys: string[] = [];
  const api = makeSandbox(
    { origin, username: randomUUID(), password: randomUUID() },
    async (url, init) => {
      const path = new URL(String(url)).pathname;
      assert.equal(new URL(String(url)).origin, 'https://sandbox-api.pagaleve.io');
      const h = new Headers(init?.headers);
      calls.push(path);
      if (path === '/v1/authentication') return Response.json({ token: randomUUID() });
      assert.ok(h.get('authorization')?.startsWith('Bearer '));
      if (path === '/v1/checkouts')
        return Response.json({ id: row.checkout_id, checkout_url: 'https://' + domain + '/checkout' });
      if (path === '/v1/checkouts/checkout-test')
        return Response.json({
          id: row.checkout_id,
          order: { reference, amount },
          state,
          payment_id: state === 'COMPLETED' ? 'payment-test' : undefined,
        });
      if (path === '/v1/payments') {
        keys.push(h.get('idempotency-key')!);
        assert.equal(JSON.parse(String(init?.body)).intent, 'CAPTURE');
        return Response.json({ id: 'payment-test' });
      }
      assert.equal(path, '/v1/payments/payment-test');
      return Response.json({
        id: 'payment-test',
        checkout_id: row.checkout_id,
        state: 'CAPTURED',
        amount: paymentAmount,
        currency: 'BRL',
      });
    },
  );
  return { api, calls, keys };
}
test('sem configuração permanece fechado', () => {
  const before = process.env.PAGALEVE_SANDBOX_ENABLED;
  delete process.env.PAGALEVE_SANDBOX_ENABLED;
  try {
    assert.equal(sandboxConfig(), null);
  } finally {
    if (before !== undefined) process.env.PAGALEVE_SANDBOX_ENABLED = before;
  }
});
test('checkout isolado e redirecionamento restrito', async () => {
  // Marcadores apenas para transporte local. Sem envio à rede.
  const payload = buildCheckout(
    reference,
    5000,
    {
      first_name: '-',
      last_name: '-',
      cpf: '0'.repeat(11),
      phone: '0'.repeat(10),
      email: 'x@example.invalid',
      diagnosis: 'omit',
    },
    origin,
  );
  assert.ok(!JSON.stringify(payload).includes('omit'));
  assert.equal((await mock().api.create(payload)).id, row.checkout_id);
  await assert.rejects(mock('AUTHORIZED', 5000, 5000, 'example.invalid').api.create(payload));
});
test('repetição usa a mesma chave e reutiliza o token', async () => {
  const { api, calls, keys } = mock();
  for (let i = 0; i < 2; i++) assert.equal((await api.reconcile(row)).state, 'CAPTURED');
  assert.ok(keys[0] && keys[0] === keys[1]);
  assert.equal(calls.filter((x) => x.endsWith('authentication')).length, 1);
});
test('recupera pagamento já criado sem nova captura', async () => {
  const { api, calls } = mock('COMPLETED');
  assert.equal((await api.reconcile(row)).payment, 'payment-test');
  assert.ok(!calls.includes('/v1/payments'));
});
test('divergência na ordem impede captura e divergência na confirmação impede baixa', async () => {
  const { api, calls } = mock('AUTHORIZED', 4000);
  await assert.rejects(api.reconcile(row));
  assert.ok(!calls.includes('/v1/payments'));
  await assert.rejects(mock('AUTHORIZED', 5000, 4000).api.reconcile(row));
  await assert.rejects(mock().api.reconcile({ ...row, reference: randomUUID() }));
  await assert.rejects(mock('PENDING').api.reconcile(row));
});
test('cancelamento e expiração não capturam', async () => {
  for (const state of ['CANCELED', 'EXPIRED']) {
    const { api, calls } = mock(state);
    assert.deepEqual(await api.reconcile(row), { state, payment: null });
    assert.ok(!calls.includes('/v1/payments'));
  }
});
