// src/app/api/admin/card-links/settings/route.ts
// GET e PATCH das configurações globais de Cartão Parcelado via Link (admin Benavera)

import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/auth';
import { CARD_LINK_PROVIDERS } from '@/lib/card-links/pricing';
import {
  getCardLinkSettings,
  getProvidersAvailability,
  resolveEffectiveMpPublicKey,
  updateCardLinkSettings,
} from '@/lib/card-links/service';

export async function GET() {
  const session = await getAdminSession();
  if (!session || !['BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito.' }, { status: 403 });
  }

  try {
    const settings = await getCardLinkSettings();
    return NextResponse.json(
      {
        success: true,
        settings,
        providers: CARD_LINK_PROVIDERS,
        availability: getProvidersAvailability(settings),
        transparentCheckoutReady: Boolean(resolveEffectiveMpPublicKey(settings)),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Admin CardLinks Settings GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar configurações.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getAdminSession();
  if (!session || !['BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito.' }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const updated = await updateCardLinkSettings(body, session.userId);
    return NextResponse.json(
      {
        success: true,
        settings: updated,
        availability: getProvidersAvailability(updated),
        transparentCheckoutReady: Boolean(resolveEffectiveMpPublicKey(updated)),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Admin CardLinks Settings PATCH]', err);
    return NextResponse.json({ error: 'Erro ao salvar configurações.' }, { status: 500 });
  }
}
