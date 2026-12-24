import { getJwtSession } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { buildCheckout, sandbox, sandboxConfig } from '@/lib/pix-parcelado/direct-sandbox';

export async function POST(request: Request) {
  const cfg = sandboxConfig();
  if (!cfg) return new Response(null, { status: 404 });
  if (request.headers.get('origin') !== cfg.origin || (await getJwtSession())?.role !== 'BENAVERA_ADMIN')
    return new Response(null, { status: 403 });
  const body = await request.json().catch(() => null);
  const ref = body?.reference;
  if (
    typeof ref !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(ref)
  )
    return new Response(null, { status: 400 });
  let payload;
  try {
    payload = buildCheckout(ref, body.amount, body.shopper, cfg.origin);
  } catch {
    return new Response(null, { status: 400 });
  }
  try {
    const rows = await sql`INSERT INTO pagaleve_sandbox(reference,amount) VALUES (${ref},${body.amount})
      ON CONFLICT(reference) DO UPDATE SET updated_at=now()
      WHERE pagaleve_sandbox.amount=excluded.amount AND pagaleve_sandbox.state='NEW'
      RETURNING reference`;
    if (!rows.length) return new Response(null, { status: 409 });
    const checkout = await sandbox().create(payload);
    const saved =
      await sql`UPDATE pagaleve_sandbox SET checkout_id=${checkout.id},state='PENDING',updated_at=now()
      WHERE reference=${ref} AND state='NEW' RETURNING reference`;
    if (!saved.length) return new Response(null, { status: 409 });
    return Response.json(checkout, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return new Response(null, { status: 502 });
  }
}

export async function GET(request: Request) {
  if (!sandboxConfig()) return new Response(null, { status: 404 });
  if ((await getJwtSession())?.role !== 'BENAVERA_ADMIN') return new Response(null, { status: 403 });
  const id = new URL(request.url).searchParams.get('id');
  if (!id || id.length > 120) return new Response(null, { status: 400 });
  const [row] = await sql`SELECT state,amount FROM pagaleve_sandbox WHERE checkout_id=${id}`;
  return Response.json(row ?? {}, { status: row ? 200 : 404, headers: { 'Cache-Control': 'no-store' } });
}
