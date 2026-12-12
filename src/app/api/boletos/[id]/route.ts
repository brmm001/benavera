// src/app/api/boletos/[id]/route.ts
// Ações em um carnê de boleto parcelado: emitir boleto bancário de parcela, dar baixa manual, sincronizar ou cancelar

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import {
  cancelBoletoPlan,
  issueInstallmentBankSlip,
  markInstallmentPaid,
  syncBoletoPlanWithProvider,
} from '@/lib/boletos/service';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const staff = isBenaveraStaff(session.role);
  const clinicFilter = staff ? null : session.clinicId;
  if (!staff && !clinicFilter) {
    return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });
  }

  const { id } = await params;

  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || '').trim();

    if (action === 'issue_slip') {
      const installmentId = String(body.installmentId || '').trim();
      if (!installmentId) {
        return NextResponse.json({ error: 'Informe a parcela para emitir o boleto.' }, { status: 400 });
      }
      const installment = await issueInstallmentBankSlip(installmentId, clinicFilter);
      return NextResponse.json({ success: true, installment });
    }

    if (action === 'mark_paid') {
      const installmentId = String(body.installmentId || '').trim();
      if (!installmentId) {
        return NextResponse.json({ error: 'Informe a parcela para dar baixa.' }, { status: 400 });
      }
      const res = await markInstallmentPaid({
        installmentId,
        paidAmount: body.paidAmount ? Number(body.paidAmount) : undefined,
        clinicIdFilter: clinicFilter,
      });
      if (!res.updated) {
        return NextResponse.json({ error: 'Parcela não encontrada ou já paga.' }, { status: 400 });
      }
      return NextResponse.json({ success: true, installment: res.installment });
    }

    if (action === 'sync') {
      const res = await syncBoletoPlanWithProvider(id, clinicFilter);
      return NextResponse.json({ success: true, ...res });
    }

    if (action === 'cancel') {
      const res = await cancelBoletoPlan(id, clinicFilter);
      return NextResponse.json({ success: true, ...res });
    }

    return NextResponse.json({ error: 'Ação desconhecida.' }, { status: 400 });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao executar ação no carnê.';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
