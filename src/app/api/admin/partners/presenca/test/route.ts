// src/app/api/admin/partners/presenca/test/route.ts
// Diagnóstico de configuração e teste de conexão em 1 clique com a API do Presença Bank

import { NextResponse } from 'next/server';
import { getSession, hasPermission } from '@/lib/auth';
import { getPresencaEnvStatus, testPresencaConnection } from '@/lib/partners/presenca';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!hasPermission(session.role, 'MANAGE_PARTNERS')) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  return NextResponse.json(getPresencaEnvStatus(), {
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!hasPermission(session.role, 'MANAGE_PARTNERS')) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  const result = await testPresencaConnection();
  return NextResponse.json(result, {
    status: result.ok ? 200 : 400,
    headers: { 'Cache-Control': 'no-store' },
  });
}
