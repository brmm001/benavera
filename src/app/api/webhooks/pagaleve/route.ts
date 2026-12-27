// src/app/api/webhooks/pagaleve/route.ts
// Receptor de webhooks diretos da API REST (sem token no path — valida header se PAGALEVE_WEBHOOK_SECRET estiver definido)

import { NextRequest, NextResponse } from 'next/server';
import { processDirectPagaleveWebhook } from '@/lib/pix-parcelado/service';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const rawBody = await request.text();
    const authHeader = request.headers.get('authorization') || '';
    const bearerToken = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const headerToken = request.headers.get('x-webhook-token') || bearerToken;

    const result = await processDirectPagaleveWebhook({
      rawBody,
      pathToken: null,
      headerToken,
    });

    return NextResponse.json(result.body, { status: result.httpStatus });
  } catch (err) {
    console.error(
      '[Webhook PixParcelado Direct] Erro:',
      err instanceof Error ? err.message : 'erro_desconhecido'
    );
    return NextResponse.json({ error: 'Falha transitória ao processar webhook.' }, { status: 500 });
  }
}
