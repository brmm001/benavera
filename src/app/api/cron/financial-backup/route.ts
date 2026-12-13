// GET & POST /api/cron/financial-backup
// Executado automaticamente a cada 1 hora (0 * * * *) para replicar os saldos exatos de cada clínica
// e todos os registros financeiros no banco de dados SEPARADO (`FINANCIAL_BACKUP_DATABASE_URL`).

import { NextRequest, NextResponse } from 'next/server';
import { safeEqual } from '@/lib/secrets';
import { runFinancialBackupToSeparateDb } from '@/lib/financial-backup';

function isAuthorized(request: NextRequest): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return false;
  const auth = request.headers.get('authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  return Boolean(bearer && safeEqual(bearer, secret));
}

async function handle(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }

  try {
    const result = await runFinancialBackupToSeparateDb({
      triggerSource: 'cron_hourly',
      forceNewSnapshot: false,
    });
    return NextResponse.json(
      { success: true, backup: result },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao executar backup financeiro horário.';
    console.error('[Cron Financial Backup]', err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
