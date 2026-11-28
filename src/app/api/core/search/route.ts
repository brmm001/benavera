// src/app/api/core/search/route.ts
// Busca global multi-entidade isolada por clínica (Benavera Core)
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { runTenantGlobalSearch } from '@/lib/core/search';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!session.clinicId) {
    return NextResponse.json({ error: 'Busca do painel exclusiva para contas de clínica.' }, { status: 403 });
  }

  const q = request.nextUrl.searchParams.get('q') || '';
  const hits = await runTenantGlobalSearch(session.clinicId, q);
  return NextResponse.json(
    { success: true, query: q, count: hits.length, results: hits },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}
