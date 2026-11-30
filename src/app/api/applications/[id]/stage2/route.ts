// src/app/api/applications/[id]/stage2/route.ts
// Submissão da Etapa 2 do financiamento (dados completos de crédito + referências)

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { submitFinancingStage2 } from '@/lib/application-service';

const ALLOWED_ROLES = ['CLINIC_ADMIN', 'CLINIC_ATTENDANT', 'BENAVERA_ADMIN', 'BENAVERA_ANALYST'];

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  }
  if (!ALLOWED_ROLES.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  const { id } = await params;
  const trimmedId = (id || '').trim();
  if (!trimmedId) {
    return NextResponse.json({ error: 'Solicitação inválida.' }, { status: 400 });
  }

  try {
    const body = await request.json();
    const result = await submitFinancingStage2(trimmedId, session, body);
    if (!result.success) {
      return NextResponse.json(
        { success: false, error: result.error, errors: result.errors },
        { status: result.statusCode || 400, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    return NextResponse.json(
      { success: true, stage2Data: result.stage2Data },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Application Stage2 POST]', err);
    return NextResponse.json(
      { error: 'Erro ao salvar dados da Etapa 2.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
