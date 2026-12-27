// src/app/api/pix-parcelado/public/[code]/route.ts
// API pública sanitizada (sem PII e 100% white-label) para consulta e acompanhamento pelo paciente

import { NextRequest, NextResponse } from 'next/server';
import { getPublicPixParceladoByCode } from '@/lib/pix-parcelado/service';
import { isValidPixParceladoCode } from '@/lib/pix-parcelado/types';

export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;
  const trimmed = String(code || '').trim();
  if (!isValidPixParceladoCode(trimmed)) {
    return NextResponse.json({ error: 'Link de Pix Parcelado inválido.' }, { status: 404 });
  }

  try {
    const wantsSync = request.nextUrl.searchParams.get('sync') === '1';
    const data = await getPublicPixParceladoByCode(trimmed, wantsSync);
    if (!data) {
      return NextResponse.json({ error: 'Cobrança não encontrada.' }, { status: 404 });
    }
    return NextResponse.json(data, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error(
      '[API Public PixParcelado GET] Erro:',
      err instanceof Error ? err.message : 'erro'
    );
    return NextResponse.json(
      { error: 'Não foi possível consultar o status da cobrança.' },
      { status: 500 }
    );
  }
}
