// src/app/api/card-links/[id]/route.ts
// Ações sobre um link de cartão parcelado: sincronizar status, cancelar ou marcar repasse PIX concluído

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import {
  markCardLinkPayoutCompleted,
  syncCardPaymentLinkById,
} from '@/lib/card-links/service';
import {
  listSmartCyclesForLink,
  markSmartCyclePayoutCompleted,
  triggerSmartCycleAnticipation,
  triggerSmartCycleDunning,
} from '@/lib/card-links/smart-installment';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const { id } = await params;
  if (!UUID_RE.test(id || '')) {
    return NextResponse.json({ error: 'Cobrança inválida.' }, { status: 400 });
  }

  try {
    const rows = await sql`SELECT id, clinic_id, status FROM card_payment_links WHERE id = ${id}::uuid LIMIT 1`;
    const link = rows[0];
    if (!link) return NextResponse.json({ error: 'Cobrança não encontrada.' }, { status: 404 });

    const staff = isBenaveraStaff(session.role);
    if (!staff && String(link.clinic_id) !== String(session.clinicId || '')) {
      return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const action = String(body.action || '').trim();

    if (action === 'sync') {
      const result = await syncCardPaymentLinkById(id);
      return NextResponse.json(
        { success: true, ...result },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (action === 'cancel') {
      if (String(link.status) !== 'PENDING') {
        return NextResponse.json(
          { error: 'Só é possível cancelar links ainda pendentes.' },
          { status: 400 }
        );
      }
      await sql`
        UPDATE card_payment_links
        SET status = 'CANCELLED', updated_at = NOW()
        WHERE id = ${id}::uuid
      `;
      return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (action === 'mark_payout_paid') {
      if (!staff || !['BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(session.role)) {
        return NextResponse.json({ error: 'Apenas financeiro/admin Benavera pode confirmar repasse.' }, { status: 403 });
      }
      const res = await markCardLinkPayoutCompleted(id, session, typeof body.note === 'string' ? body.note : undefined);
      if (!res.success) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (action === 'get_cycles') {
      const cycles = await listSmartCyclesForLink(id);
      return NextResponse.json({ success: true, cycles }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (action === 'request_dunning') {
      if (
        !['CLINIC_ADMIN', 'CLINIC_FINANCIAL', 'BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(
          session.role
        )
      ) {
        return NextResponse.json(
          { error: 'Apenas administrador ou financeiro pode acionar negativação Serasa.' },
          { status: 403 }
        );
      }
      const cycleId = String(body.cycleId || '').trim();
      if (!UUID_RE.test(cycleId)) {
        return NextResponse.json({ error: 'Parcela inválida.' }, { status: 400 });
      }
      const dunningType =
        String(body.dunningType || '').toUpperCase() === 'DEBT_RECOVERY_ASSISTANCE'
          ? 'DEBT_RECOVERY_ASSISTANCE'
          : 'CREDIT_BUREAU';
      const res = await triggerSmartCycleDunning({
        cycleId,
        type: dunningType,
        actor: session,
      });
      if (!res.success) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      return NextResponse.json(
        { success: true, dunning: res.dunning },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (action === 'request_cycle_anticipation') {
      if (!staff || !['BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(session.role)) {
        return NextResponse.json(
          { error: 'Apenas financeiro/admin Benavera pode antecipar parcela no Asaas.' },
          { status: 403 }
        );
      }
      const cycleId = String(body.cycleId || '').trim();
      if (!UUID_RE.test(cycleId)) {
        return NextResponse.json({ error: 'Parcela inválida.' }, { status: 400 });
      }
      const res = await triggerSmartCycleAnticipation({ cycleId, actor: session });
      if (!res.success) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      return NextResponse.json(
        { success: true, anticipation: res.anticipation },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (action === 'mark_cycle_payout_paid') {
      if (!staff || !['BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(session.role)) {
        return NextResponse.json(
          { error: 'Apenas financeiro/admin Benavera pode confirmar repasse da parcela.' },
          { status: 403 }
        );
      }
      const cycleId = String(body.cycleId || '').trim();
      if (!UUID_RE.test(cycleId)) {
        return NextResponse.json({ error: 'Parcela inválida.' }, { status: 400 });
      }
      const res = await markSmartCyclePayoutCompleted({
        cycleId,
        actor: session,
        note: typeof body.note === 'string' ? body.note : undefined,
      });
      if (!res.success) {
        return NextResponse.json({ error: res.error }, { status: 400 });
      }
      return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
    }

    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
  } catch (err) {
    console.error('[CardLink Action POST]', err);
    return NextResponse.json({ error: 'Erro ao executar ação na cobrança.' }, { status: 500 });
  }
}
