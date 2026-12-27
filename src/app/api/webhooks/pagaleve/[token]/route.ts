// src/app/api/webhooks/pagaleve/[token]/route.ts
// Receptor autenticado de webhooks diretos da API REST com token secreto no path

import { NextRequest, NextResponse } from 'next/server';
import { processDirectPagaleveWebhook } from '@/lib/pix-parcelado/service';

export const dynamic = 'force-dynamic';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const rawBody = await request.text();
    const headerToken = request.headers.get('x-webhook-token');

    const result = await processDirectPagaleveWebhook({
      rawBody,
      pathToken: token,
      headerToken,
    });

    return NextResponse.json(result.body, { status: result.httpStatus });
  } catch (err) {
    console.error(
      '[Webhook PixParcelado Token] Erro:',
      err instanceof Error ? err.message : 'erro_desconhecido'
    );
    return NextResponse.json({ error: 'Falha transitória ao processar webhook.' }, { status: 500 });
  }
}
