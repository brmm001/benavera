// src/app/api/boletos/anticipations/[id]/route.ts
// Revisão, contraproposta, aceite, aprovação, liquidação PIX ou recusa de venda de boletos

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { reviewBoletoAnticipation } from '@/lib/boletos/service';
import { normalizeRecourseMode } from '@/lib/boletos/pricing';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const { id } = await params;

  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || '').trim();
    const validActions = new Set([
      'approve',
      'counter_offer',
      'accept_counter_offer',
      'mark_paid_out',
      'reject',
      'cancel',
    ]);
    if (!validActions.has(action)) {
      return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
    }

    const result = await reviewBoletoAnticipation({
      anticipationId: id,
      action: action as
        | 'approve'
        | 'counter_offer'
        | 'accept_counter_offer'
        | 'mark_paid_out'
        | 'reject'
        | 'cancel',
      actorUserId: session.userId,
      actorIsStaff: isBenaveraStaff(session.role),
      actorClinicId: session.clinicId,
      overrideMonthlyRatePercent:
        body.overrideMonthlyRatePercent !== undefined
          ? Number(body.overrideMonthlyRatePercent)
          : undefined,
      overrideRecourseMode: body.overrideRecourseMode
        ? normalizeRecourseMode(body.overrideRecourseMode)
        : undefined,
      adminNotes: body.adminNotes,
      rejectionReason: body.rejectionReason,
      settlementReference: body.settlementReference,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao atualizar venda de boletos.';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
