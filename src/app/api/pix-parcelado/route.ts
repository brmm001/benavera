// src/app/api/pix-parcelado/route.ts
// API autenticada (clínicas e admin) para listar e gerar cobranças dinâmicas de Pix Parcelado (white-label)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import {
  PagaleveApiError,
  createPixParceladoOrder,
  getClinicPixParceladoEligibility,
  getPixParceladoSettings,
  isProviderReadyForMode,
  listPixParceladoOrders,
} from '@/lib/pix-parcelado/service';
import { WooCommerceApiError } from '@/lib/pix-parcelado/woo-client';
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

    const ready = isProviderReadyForMode(settings);
    const eligibility = !staff && session.clinicId
      ? await getClinicPixParceladoEligibility(session.clinicId)
      : {
          available: settings.enabled_global && ready.apiReady,
          clinicEnabled: true,
          globalEnabled: settings.enabled_global,
          providerConfigured: ready.apiReady,
          webhookConfigured: ready.webhookReady,
          integrationMode: settings.integration_mode,
          environment: settings.environment,
          allowRealTransactions:
            settings.allow_real_transactions &&
            String(process.env.PIX_PARCELADO_ALLOW_PRODUCTION || '').toLowerCase() === 'true',
          reason: settings.enabled_global
            ? 'Configuração global ativa.'
            : 'Modalidade desabilitada globalmente para operações reais.',
        };

    // Clínicas recebem payload estritamente white-label (sem IDs internos de provedor)
    const sanitizedOrders = staff
      ? listing.orders
      : listing.orders.map(o => ({
          ...o,
          woo_order_id: null,
          woo_order_status: null,
          pagaleve_checkout_id: null,
          pagaleve_payment_id: null,
        }));

    return NextResponse.json(
      {
        orders: sanitizedOrders,
        stats: listing.stats,
        config: {
          available: eligibility.available,
          globalEnabled: eligibility.globalEnabled,
          clinicEnabled: eligibility.clinicEnabled,
          providerConfigured: eligibility.providerConfigured,
          environment: eligibility.environment,
          allowRealTransactions: eligibility.allowRealTransactions,
          reason: eligibility.reason,
          minAmount: settings.min_amount,
          maxAmount: settings.max_amount,
          maxInstallments: settings.max_installments,
          ...(staff
            ? {
                integrationMode: settings.integration_mode,
                webhookConfigured: eligibility.webhookConfigured,
                wooBaseUrl: settings.woo_base_url,
                splitStatus: settings.split_authorization_status,
                splitReady: evaluatePagaleveSplitReadiness(settings).canExecuteLiveSplit,
              }
            : {}),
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

  // Isolamento multi-tenant estrito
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
      billingAddress:
        body.billingAddress && typeof body.billingAddress === 'object'
          ? {
              zipCode: String(body.billingAddress.zipCode || body.billingAddress.cep || ''),
              street: body.billingAddress.street ? String(body.billingAddress.street) : undefined,
              number: body.billingAddress.number ? String(body.billingAddress.number) : undefined,
              neighborhood: body.billingAddress.neighborhood
                ? String(body.billingAddress.neighborhood)
                : undefined,
              city: body.billingAddress.city ? String(body.billingAddress.city) : undefined,
              state: body.billingAddress.state ? String(body.billingAddress.state) : undefined,
            }
          : null,
      internalReference: body.internalReference ? String(body.internalReference) : null,
      amount: Number(body.amount),
      installmentsPlan: body.installmentsPlan ? Number(body.installmentsPlan) : undefined,
    });

    const safeOrder = staff
      ? result.order
      : {
          ...result.order,
          woo_order_id: null,
          woo_order_status: null,
          pagaleve_checkout_id: null,
          pagaleve_payment_id: null,
        };

    return NextResponse.json(
      {
        order: safeOrder,
        idempotentReplay: result.idempotentReplay,
      },
      { status: result.idempotentReplay ? 200 : 201 }
    );
  } catch (err) {
    if (err instanceof PagaleveApiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status >= 400 && err.status < 600 ? err.status : 502 }
      );
    }
    if (err instanceof WooCommerceApiError) {
      return NextResponse.json(
        { error: 'Não foi possível gerar o link de Pix Parcelado no momento.', code: err.code },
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
