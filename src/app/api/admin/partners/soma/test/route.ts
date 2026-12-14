// src/app/api/admin/partners/soma/test/route.ts
// Diagnóstico de configuração, teste OAuth2 e registro de webhook em 1 clique da Soma BP2

import { NextRequest, NextResponse } from 'next/server';
import { getSession, hasPermission } from '@/lib/auth';
import {
  getSomaEnvStatus,
  getSomaWebhookConfig,
  testSomaConnection,
  upsertSomaWebhookConfig,
} from '@/lib/partners/soma';
import { SOMA_WEBHOOK_EVENTS } from '@/lib/partners/soma-catalogs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!hasPermission(session.role, 'MANAGE_PARTNERS')) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  return NextResponse.json(getSomaEnvStatus(), {
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!hasPermission(session.role, 'MANAGE_PARTNERS')) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  let body: { action?: string; webhookUrl?: string } = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  if (body.action === 'register_webhook') {
    try {
      const baseUrl = (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_BASE_URL || 'https://www.benavera.com.br')
        .trim()
        .replace(/\/+$/, '');
      const targetUrl = (body.webhookUrl || `${baseUrl}/api/webhooks/soma`).trim();
      const extraToken = (process.env.SOMA_WEBHOOK_TOKEN || '').trim() || null;

      await upsertSomaWebhookConfig({
        url: targetUrl,
        eventos: [...SOMA_WEBHOOK_EVENTS],
        ativo: true,
        authTipo: extraToken ? 'bearer' : 'none',
        authToken: extraToken,
      });

      const cfg = await getSomaWebhookConfig();
      return NextResponse.json(
        {
          ok: true,
          url: cfg.url,
          ativo: cfg.ativo,
          eventos: cfg.eventos,
          hasSecret: Boolean(cfg.secret),
          // Indica apenas os últimos 6 chars do secret para conferência visual (ou instrui copiar do painel Soma)
          secretHint: cfg.secret ? `...${cfg.secret.slice(-6)}` : null,
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    } catch (err) {
      return NextResponse.json(
        {
          ok: false,
          error: err instanceof Error ? err.message : 'Erro ao registrar webhook na Soma BP2.',
        },
        { status: 400 }
      );
    }
  }

  const result = await testSomaConnection();
  return NextResponse.json(result, {
    status: result.ok ? 200 : 400,
    headers: { 'Cache-Control': 'no-store' },
  });
}
