// src/app/api/pix-parcelado/[id]/route.ts
// Ações sobre uma cobrança Pix Parcelado: sincronizar no servidor, cancelar ou estornar

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import {
  PagaleveApiError,
  cancelPixParceladoOrder,
  refundPixParceladoOrder,
  syncPixParceladoOrderById,
} from '@/lib/pix-parcelado/service';
import { WooCommerceApiError } from '@/lib/pix-parcelado/woo-client';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  }

  const { id } = await params;
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: 'Identificador de operação inválido.' }, { status: 400 });
  }

  const staff = isBenaveraStaff(session.role);
  if (!staff && !session.clinicId) {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
  }

  const clinicScope = staff ? null : session.clinicId;
  const body = await request.json().catch(() => ({} as Record<string, any>));
  const action = String(body.action || '').trim().toLowerCase();

  try {
    if (action === 'sync') {
      const result = await syncPixParceladoOrderById(id, { clinicId: clinicScope });
      return NextResponse.json(result);
    }

    if (action === 'cancel') {
      const order = await cancelPixParceladoOrder(id, clinicScope);
      return NextResponse.json({ order });
    }

    if (action === 'refund') {
      const reason =
        body.reason === 'DUPLICATE' || body.reason === 'FRAUDULENT'
          ? body.reason
          : 'REQUESTED_BY_CUSTOMER';
      const order = await refundPixParceladoOrder(id, { clinicId: clinicScope, reason });
      return NextResponse.json({ order });
    }

    return NextResponse.json({ error: 'Ação não suportada.' }, { status: 400 });
  } catch (err) {
    if (err instanceof PagaleveApiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status >= 400 && err.status < 600 ? err.status : 502 }
      );
    }
    if (err instanceof WooCommerceApiError) {
      return NextResponse.json(
        { error: 'Não foi possível comunicar com o serviço de Pix Parcelado.', code: err.code },
        { status: err.status >= 400 && err.status < 600 ? err.status : 502 }
      );
    }
    const msg = err instanceof Error ? err.message : 'Erro ao atualizar operação.';
    const status = msg.includes('não encontrada') ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
