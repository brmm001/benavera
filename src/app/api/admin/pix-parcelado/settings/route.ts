// src/app/api/admin/pix-parcelado/settings/route.ts
// Backoffice Benavera: configurações globais, liberação por clínica, teste de saúde WooCommerce/Pagaleve e readiness de Split

import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/auth';
import {
  getPixParceladoSettings,
  listClinicsPixParceladoAccess,
  setClinicPixParceladoConfig,
  updatePixParceladoSettings,
} from '@/lib/pix-parcelado/service';
import {
  isWooPagaleveConfigured,
  isWooWebhookSecretConfigured,
  testWooPagaleveConnection,
} from '@/lib/pix-parcelado/woo-client';
import { evaluatePagaleveSplitReadiness } from '@/lib/pix-parcelado/split-architecture';

export async function GET() {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: 'Acesso restrito a administradores Benavera.' }, { status: 403 });
  }

  try {
    const [settings, clinics] = await Promise.all([
      getPixParceladoSettings(),
      listClinicsPixParceladoAccess(),
    ]);

    const productionEnvUnlocked =
      String(process.env.PIX_PARCELADO_ALLOW_PRODUCTION || '').trim().toLowerCase() === 'true';

    return NextResponse.json(
      {
        settings,
        clinics,
        envStatus: {
          wooBaseUrl: settings.woo_base_url,
          wooRestKeysConfigured: isWooPagaleveConfigured(settings.woo_base_url),
          wooWebhookSecretConfigured: isWooWebhookSecretConfigured(),
          productionEnvUnlocked,
          splitEnvAuthorized:
            String(process.env.PAGALEVE_MARKETPLACE_SPLIT_AUTHORIZED || '').trim().toLowerCase() ===
            'true',
        },
        splitReadiness: evaluatePagaleveSplitReadiness(settings),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[API Admin PixParcelado GET] Erro:', err instanceof Error ? err.message : 'erro');
    return NextResponse.json({ error: 'Erro ao carregar configurações do Pix Parcelado.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getAdminSession();
  if (!session) {
    return NextResponse.json({ error: 'Acesso restrito a administradores Benavera.' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({} as Record<string, any>));
  const action = String(body.action || 'update_settings').trim().toLowerCase();

  try {
    if (action === 'test_connection') {
      const settings = await getPixParceladoSettings();
      const targetUrl =
        typeof body.woo_base_url === 'string' && body.woo_base_url.trim()
          ? body.woo_base_url.trim()
          : settings.woo_base_url;
      const health = await testWooPagaleveConnection(targetUrl);
      return NextResponse.json({ health });
    }

    if (action === 'toggle_clinic') {
      const clinicId = String(body.clinicId || '').trim();
      if (!clinicId) {
        return NextResponse.json({ error: 'Informe clinicId.' }, { status: 400 });
      }
      const updated = await setClinicPixParceladoConfig({
        clinicId,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : undefined,
        sellerProviderId:
          body.sellerProviderId !== undefined ? (body.sellerProviderId as string | null) : undefined,
        sellerStatus: typeof body.sellerStatus === 'string' ? body.sellerStatus : undefined,
        benaveraFeePercent:
          body.benaveraFeePercent !== undefined
            ? body.benaveraFeePercent === '' || body.benaveraFeePercent === null
              ? null
              : Number(body.benaveraFeePercent)
            : undefined,
      });
      return NextResponse.json({ clinic: updated });
    }

    const settings = await updatePixParceladoSettings(body, session.userId);
    return NextResponse.json({
      settings,
      splitReadiness: evaluatePagaleveSplitReadiness(settings),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro ao salvar configurações.';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
