// Apenas servidor. Nenhuma opção de host de produção ou de split.
import { randomUUID } from 'node:crypto';

const host = 'https://sandbox-api.pagaleve.io/v1';
type Order = { reference: string; amount: number; checkout_id: string };
type Json = Record<string, unknown>;
export const validId = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-zA-Z0-9_-]{1,120}$/.test(v);

function requireOk(ok: unknown): asserts ok {
  if (!ok) throw new Error('Falha na validação Pagaleve');
}

export function sandboxConfig() {
  const {
    PAGALEVE_SANDBOX_USERNAME: username,
    PAGALEVE_SANDBOX_PASSWORD: password,
    PAGALEVE_SANDBOX_ORIGIN: origin,
    PAGALEVE_SANDBOX_ENABLED: enabled,
  } = process.env;
  if (
    enabled !== 'true' ||
    process.env.VERCEL_ENV === 'production' ||
    !username ||
    !password ||
    !origin ||
    !/^https:\/\/[a-z0-9.-]+$/.test(origin)
  )
    return null;
  return { username, password, origin };
}

export function buildCheckout(reference: string, amount: number, shopper: Json, origin: string) {
  const field = (k: string) => {
    const v = shopper[k];
    requireOk(typeof v === 'string' && v.trim() && v.length <= 150);
    return v.trim();
  };
  const cpf = field('cpf'),
    phone = field('phone'),
    email = field('email');
  requireOk(
    /^\d{11}$/.test(cpf) && /^\+?\d{10,13}$/.test(phone) && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email),
  );
  requireOk(Number.isSafeInteger(amount) && amount > 0 && amount <= 2147483647);
  return {
    reference,
    order: { reference, amount },
    is_pix_upfront: false,
    shopper: { first_name: field('first_name'), last_name: field('last_name'), cpf, phone, email },
    approve_url: origin + '/admin/pagaleve-sandbox',
    cancel_url: origin + '/admin/pagaleve-sandbox',
    webhook_url: origin + '/api/webhooks/pagaleve-direct',
  };
}

export function makeSandbox(config: NonNullable<ReturnType<typeof sandboxConfig>>, send = fetch) {
  let token = '',
    until = 0;
  async function call(path: string, body?: Json, key?: string): Promise<Json> {
    const auth = path === '/authentication';
    if (!auth && Date.now() >= until) {
      const result = await call(
        '/authentication',
        { username: config.username, password: config.password },
        randomUUID(),
      );
      requireOk(typeof result.token === 'string' && result.token);
      token = result.token;
      until = Date.now() + 55 * 60000;
    }
    const res = await send(host + path, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
      headers: {
        'Content-Type': 'application/json',
        ...(!auth ? { Authorization: 'Bearer ' + token } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) until = 0;
    if (!res.ok) throw new Error('Pagaleve HTTP ' + res.status);
    return res.json();
  }
  return {
    async create(payload: ReturnType<typeof buildCheckout>) {
      const c = await call('/checkouts', payload, payload.reference);
      requireOk(validId(c.id) && typeof c.checkout_url === 'string');
      const url = new URL(c.checkout_url);
      requireOk(url.origin === 'https://sandbox-checkout.pagaleve.io' && !url.username && !url.password);
      return { id: c.id, url: url.href };
    },
    async reconcile(row: Order) {
      const { reference, amount, checkout_id } = row;
      requireOk(validId(checkout_id));
      const c = await call('/checkouts/' + checkout_id);
      const order = c.order as Json;
      requireOk(c.id === checkout_id && order?.reference === reference && order.amount === amount);
      if (c.state === 'CANCELED' || c.state === 'EXPIRED') return { state: c.state, payment: null };
      let id = c.payment_id;
      if (c.state === 'AUTHORIZED' && !id) {
        const p = await call(
          '/payments',
          { reference, amount, checkout_id, currency: 'BRL', intent: 'CAPTURE' },
          'pay-' + reference,
        );
        id = p.id;
      } else requireOk(c.state === 'COMPLETED' || c.state === 'AUTHORIZED');
      requireOk(validId(id));
      const p = await call('/payments/' + id);
      requireOk(
        p.id === id &&
          p.checkout_id === checkout_id &&
          p.state === 'CAPTURED' &&
          p.amount === amount &&
          p.currency === 'BRL',
      );
      return { state: 'CAPTURED', payment: id };
    },
    async adjust(
      id: string,
      action: 'release' | 'refund' | 'capture',
      amount: number,
      operationId: string,
    ) {
      requireOk(validId(id) && validId(operationId) && Number.isSafeInteger(amount) && amount > 0);
      return call(
        '/payments/' + id + '/' + action,
        action === 'capture' ? { amount, is_partial_capture: false } : { amount },
        action + '-' + operationId,
      );
    },
  };
}
let instance: ReturnType<typeof makeSandbox> | undefined;
export function sandbox() {
  const cfg = sandboxConfig();
  if (!cfg) throw new Error('Sandbox inativo');
  return (instance ??= makeSandbox(cfg));
}
