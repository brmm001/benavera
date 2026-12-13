// src/app/api/admin/financial-backup/route.ts
// GET (status + histórico de backups no banco separado) e POST (executar backup imediato agora)

import { NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/auth';
import {
  getFinancialBackupOverview,
  runFinancialBackupToSeparateDb,
} from '@/lib/financial-backup';

export async function GET() {
  const session = await getAdminSession();
  if (!session || !['BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito.' }, { status: 403 });
  }

  try {
    const overview = await getFinancialBackupOverview();
    return NextResponse.json(
      { success: true, ...overview },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Admin Financial Backup GET]', err);
    return NextResponse.json({ error: 'Erro ao consultar status de backup.' }, { status: 500 });
  }
}

export async function POST() {
  const session = await getAdminSession();
  if (!session || !['BENAVERA_ADMIN', 'BENAVERA_FINANCEIRO'].includes(session.role)) {
    return NextResponse.json({ error: 'Acesso restrito.' }, { status: 403 });
  }

  try {
    const backup = await runFinancialBackupToSeparateDb({
      triggerSource: 'admin_manual',
      forceNewSnapshot: true,
    });
    const overview = await getFinancialBackupOverview();
    return NextResponse.json(
      { success: true, backup, ...overview },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao executar backup financeiro.';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
