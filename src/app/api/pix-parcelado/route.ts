// src/app/api/pix-parcelado/route.ts
// API autenticada (clínicas e admin) para listar e gerar cobranças dinâmicas de Pix Parcelado via Pagaleve (WooCommerce)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import {
  createPixParceladoOrder,
  getClinicPixParceladoEligibility,
  getPixParceladoSettings,
  listPixParceladoOrders,
} from '@/lib/pix-parcelado/service';
import {
  WooCommerceApiError,
  isWooPagaleveConfigured,
  isWooWebhookSecretConfigured,
} from '@/lib/pix-parcelado/woo-client';
import { evaluatePagaleveSplitReadiness } from '@/lib/pix-parcelado/split-architecture';

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  }

  try {
    const staff = isBenaveraStaff(session.role);
    if (!staff && !session.clinicId) {
      return NextResponse.json({ error: 'Usuário não vinculado a uma clínica.' }, { status: 403 });
    }

    const scopeClinicId = staff ? null : session.clinicId;
    const [listing, settings] = await Promise.all([
      listPixParceladoOrders({ clinicId: scopeClinicId }),
      getPixParceladoSettings(),
    ]);

    const eligibility = !staff && session.clinicId
      ? await getClinicPixParceladoEligibility(session.clinicId)
      : {
          available: settings.enabled_global && isWooPagaleveConfigured(settings.woo_base_url),
          clinicEnabled: true,
          globalEnabled: settings.enabled_global,
          wooConfigured: isWooPagaleveConfigured(settings.woo_base_url),
          webhookConfigured: isWooWebhookSecretConfigured(),
          environment: settings.environment,
          allowRealTransactions:
            settings.allow_real_transactions &&
            String(process.env.PIX_PARCELADO_ALLOW_PRODUCTION || '').toLowerCase() === 'true',
          reason: settings.enabled_global
            ? 'Configuração global ativa.'
            : 'Modalidade desabilitada globalmente para operações reais.',
        };

    return NextResponse.json(
      {
        orders: listing.orders,
        stats: listing.stats,
        config: {
          available: eligibility.available,
          globalEnabled: eligibility.globalEnabled,
          clinicEnabled: eligibility.clinicEnabled,
          wooConfigured: eligibility.wooConfigured,
          webhookConfigured: eligibility.webhookConfigured,
          environment: eligibility.environment,
          allowRealTransactions: eligibility.allowRealTransactions,
          reason: eligibility.reason,
          minAmount: settings.min_amount,
          maxAmount: settings.max_amount,
          maxInstallments: settings.max_installments,
          wooBaseUrl: settings.woo_base_url,
          splitStatus: settings.split_authorization_status,
          splitReady: evaluatePagaleveSplitReadiness(settings).canExecuteLiveSplit,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[API PixParcelado GET] Erro:', err instanceof Error ? err.message : 'erro');
    return NextResponse.json(
      { error: 'Não foi possível carregar as operações de Pix Parcelado.' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  }

  const staff = isBenaveraStaff(session.role);
  const body = await request.json().catch(() => ({} as Record<string, any>));
  const targetClinicId = staff ? String(body.clinicId || '').trim() : String(session.clinicId || '');

  if (!targetClinicId) {
    return NextResponse.json(
      { error: 'Clínica não identificada para emissão da cobrança.' },
      { status: 400 }
    );
  }

  // Isolamento multi-tenant estrito: clínica nunca pode emitir em nome de outra clínica
  if (!staff && body.clinicId && String(body.clinicId) !== session.clinicId) {
    return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
  }

  try {
    const idempotencyKey =
      request.headers.get('idempotency-key') ||
      request.headers.get('x-idempotency-key') ||
      (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : null);

    const result = await createPixParceladoOrder({
      session,
      clinicId: targetClinicId,
      idempotencyKey,
      patientId: body.patientId ? String(body.patientId).trim() : null,
      patientName: String(body.patientName || ''),
      patientCpf: body.patientCpf ? String(body.patientCpf) : null,
      patientEmail: body.patientEmail ? String(body.patientEmail) : null,
      patientPhone: body.patientPhone ? String(body.patientPhone) : null,
      internalReference: body.internalReference ? String(body.internalReference) : null,
      amount: Number(body.amount),
      installmentsPlan: body.installmentsPlan ? Number(body.installmentsPlan) : undefined,
    });

    return NextResponse.json(
      {
        order: result.order,
        idempotentReplay: result.idempotentReplay,
      },
      { status: result.idempotentReplay ? 200 : 201 }
    );
  } catch (err) {
    if (err instanceof WooCommerceApiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status >= 400 && err.status < 600 ? err.status : 502 }
      );
    }
    const message = err instanceof Error ? err.message : 'Erro ao criar cobrança Pix Parcelado.';
    const isClientRule =
      message.includes('desabilitada') ||
      message.includes('habilitada') ||
      message.includes('valor deve') ||
      message.includes('Informe') ||
      message.includes('bloqueadas') ||
      message.includes('aguardando');
    return NextResponse.json({ error: message }, { status: isClientRule ? 400 : 500 });
  }
}
