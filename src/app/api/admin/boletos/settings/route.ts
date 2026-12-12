// src/app/api/admin/boletos/settings/route.ts
// Configurações globais do módulo de Boleto Parcelado sem Garantia + Venda/Antecipação (apenas Admin Benavera)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { getBoletoSettings, updateBoletoSettings } from '@/lib/boletos/service';
import { getBoletoProvidersAvailability } from '@/lib/boletos/providers';

export async function GET() {
  const session = await getSession();
  if (!session || !isBenaveraStaff(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito à equipe Benavera.' }, { status: 403 });
  }

  const settings = await getBoletoSettings();
  return NextResponse.json(
    {
      settings,
      availability: getBoletoProvidersAvailability(),
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function PATCH(request: NextRequest) {
  const session = await getSession();
  if (!session || !['BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(session.role)) {
    return NextResponse.json(
      { error: 'Apenas administradores/financeiro Benavera podem alterar configurações de boleto e antecipação.' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();
    const updated = await updateBoletoSettings(body, session.userId);
    return NextResponse.json({
      success: true,
      settings: updated,
      availability: getBoletoProvidersAvailability(),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao atualizar configurações.';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
