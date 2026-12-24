import { sql } from '@/lib/benavera-db';
import { sandbox, sandboxConfig, validId } from '@/lib/pix-parcelado/direct-sandbox';

export async function POST(request: Request) {
  if (!sandboxConfig()) return new Response(null, { status: 404 });
  const id = (await request.json().catch(() => null))?.id;
  if (!validId(id)) return new Response(null, { status: 400 });
  try {
    const [row] =
      await sql`SELECT reference,amount FROM pagaleve_sandbox WHERE checkout_id=${id} AND state='PENDING'`;
    if (row) {
      // O evento é apenas um aviso. A confirmação vem de duas consultas autenticadas.
      const result = await sandbox().reconcile({
        reference: row.reference,
        amount: row.amount,
        checkout_id: id,
      });
      await sql`UPDATE pagaleve_sandbox SET state=${result.state},payment_id=${result.payment},updated_at=now()
        WHERE checkout_id=${id} AND state='PENDING'`;
    }
    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 503 });
  }
}
