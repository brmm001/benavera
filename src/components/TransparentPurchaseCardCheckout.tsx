'use client';
// src/components/TransparentPurchaseCardCheckout.tsx
// Checkout Transparente PCI-DSS SAQ-A para compras parceladas via Mercado Pago JS SDK v2 (CardPayment Brick).
// Suporta 1x até 12x, detecção automática de bandeira/banco emissor e Device Fingerprint antifraude.

import { useEffect, useId, useRef, useState } from 'react';
import { Lock, AlertTriangle, ShieldCheck } from 'lucide-react';

interface MpBrickController {
  unmount?: () => void;
}

interface MpPurchaseCardFormData {
  token?: string;
  payment_method_id?: string;
  issuer_id?: string | number;
  installments?: number;
  payer?: {
    email?: string;
    identification?: {
      type?: string;
      number?: string;
    };
  };
}

interface MpSdkInstance {
  bricks: () => {
    create: (
      brick: string,
      containerId: string,
      settings: Record<string, unknown>
    ) => Promise<MpBrickController>;
  };
}

declare global {
  interface Window {
    MercadoPago?: new (publicKey: string, options?: { locale?: string }) => MpSdkInstance;
    MP_DEVICE_SESSION_ID?: string;
  }
}

let mpSdkPromise: Promise<void> | null = null;

function loadMercadoPagoSdkV2(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.MercadoPago) return Promise.resolve();
  if (mpSdkPromise) return mpSdkPromise;

  mpSdkPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://sdk.mercadopago.com/js/v2"]');
    if (existing) {
      if (window.MercadoPago) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Falha ao carregar SDK do Mercado Pago.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://sdk.mercadopago.com/js/v2';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      mpSdkPromise = null;
      reject(new Error('Não foi possível carregar o SDK oficial do Mercado Pago.'));
    };
    document.head.appendChild(script);
  });

  return mpSdkPromise;
}

function loadMpSecurityFingerprint(): void {
  if (typeof window === 'undefined') return;
  if (document.querySelector('script[src="https://www.mercadopago.com/v2/security.js"]')) return;
  const s = document.createElement('script');
  s.src = 'https://www.mercadopago.com/v2/security.js';
  s.setAttribute('view', 'checkout');
  s.async = true;
  document.head.appendChild(s);
}

export interface TransparentCardSubmitPayload {
  token: string;
  paymentMethodId: string;
  issuerId?: string | number | null;
  installments: number;
  payerEmail?: string;
  payerDocumentType?: 'CPF' | 'CNPJ';
  payerDocumentNumber?: string;
  deviceId?: string | null;
}

interface Props {
  publicKey: string;
  amount: number;
  maxInstallments: number;
  itemTitle: string;
  onSubmitPayment: (payload: TransparentCardSubmitPayload) => Promise<void>;
}

export function TransparentPurchaseCardCheckout({
  publicKey,
  amount,
  maxInstallments,
  itemTitle,
  onSubmitPayment,
}: Props) {
  const reactId = useId().replace(/:/g, '');
  const containerId = `mp-purchase-brick-${reactId}`;
  const submitRef = useRef(onSubmitPayment);
  submitRef.current = onSubmitPayment;

  const [ready, setReady] = useState(false);
  const [sdkError, setSdkError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let controller: MpBrickController | null = null;

    setReady(false);
    setSdkError(null);

    if (!publicKey) {
      setSdkError('Chave pública do Mercado Pago não configurada.');
      return;
    }

    loadMpSecurityFingerprint();

    (async () => {
      try {
        await loadMercadoPagoSdkV2();
        if (!active || !window.MercadoPago) return;

        const mp = new window.MercadoPago(publicKey, { locale: 'pt-BR' });
        const bricks = mp.bricks();
        const safeMax = Math.max(1, Math.min(12, Math.round(maxInstallments || 12)));

        controller = await bricks.create('cardPayment', containerId, {
          initialization: {
            amount: Number(amount.toFixed(2)),
          },
          customization: {
            paymentMethods: {
              minInstallments: 1,
              maxInstallments: safeMax,
              types: {
                excluded: ['debit_card', 'prepaid_card'],
              },
            },
            visual: {
              hideFormTitle: true,
              style: {
                theme: 'default',
                customVariables: {
                  textPrimaryColor: '#0f172a',
                  textSecondaryColor: '#64748b',
                  inputBackgroundColor: '#f8fafc',
                  formBackgroundColor: '#ffffff',
                  baseColor: '#4338ca',
                  baseColorFirstVariant: '#3730a3',
                  baseColorSecondVariant: '#312e81',
                  errorColor: '#dc2626',
                  successColor: '#059669',
                  outlinePrimaryColor: '#cbd5e1',
                  outlineSecondaryColor: '#e2e8f0',
                  buttonTextColor: '#ffffff',
                  borderRadiusSmall: '8px',
                  borderRadiusMedium: '12px',
                  borderRadiusLarge: '14px',
                  fontSizeMedium: '14px',
                  fontWeightSemiBold: '700',
                },
              },
              texts: {
                formSubmit: `Finalizar pagamento seguro`,
              },
            },
          },
          callbacks: {
            onReady: () => {
              if (active) setReady(true);
            },
            onSubmit: async (formData: MpPurchaseCardFormData) => {
              const token = String(formData?.token || '').trim();
              const paymentMethodId = String(formData?.payment_method_id || '').trim();
              if (!token || !paymentMethodId) {
                throw new Error('Revise os dados do cartão e tente novamente.');
              }
              const docTypeRaw = String(formData?.payer?.identification?.type || 'CPF').toUpperCase();
              await submitRef.current({
                token,
                paymentMethodId,
                issuerId: formData?.issuer_id ?? null,
                installments: Math.max(1, Math.min(safeMax, Number(formData?.installments || 1))),
                payerEmail: formData?.payer?.email ? String(formData.payer.email).trim() : undefined,
                payerDocumentType: docTypeRaw === 'CNPJ' ? 'CNPJ' : 'CPF',
                payerDocumentNumber: formData?.payer?.identification?.number
                  ? String(formData.payer.identification.number)
                  : undefined,
                deviceId:
                  typeof window !== 'undefined' && window.MP_DEVICE_SESSION_ID
                    ? String(window.MP_DEVICE_SESSION_ID)
                    : null,
              });
            },
            onError: (err: unknown) => {
              if (!active) return;
              const msg =
                err && typeof err === 'object' && 'message' in err
                  ? String((err as { message?: unknown }).message || '')
                  : '';
              if (msg) setSdkError(msg);
            },
          },
        });
      } catch (err) {
        if (active) {
          setSdkError(err instanceof Error ? err.message : 'Erro ao carregar formulário seguro de cartão.');
        }
      }
    })();

    return () => {
      active = false;
      try {
        controller?.unmount?.();
      } catch {
        // silencioso no unmount
      }
    };
  }, [publicKey, amount, maxInstallments, itemTitle, containerId]);

  if (sdkError) {
    return (
      <div
        style={{
          padding: '16px',
          borderRadius: '12px',
          background: '#fef2f2',
          border: '1px solid #fecaca',
          color: '#991b1b',
          fontSize: '13.5px',
          display: 'flex',
          alignItems: 'flex-start',
          gap: '10px',
          lineHeight: 1.5,
        }}
      >
        <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
        <span>{sdkError}</span>
      </div>
    );
  }

  return (
    <div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          flexWrap: 'wrap',
          padding: '10px 14px',
          borderRadius: '12px',
          background: 'linear-gradient(135deg, #f0fdf4, #ecfdf5)',
          border: '1px solid #bbf7d0',
          marginBottom: '16px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12.5px', fontWeight: 700, color: '#065f46' }}>
          <Lock size={14} style={{ flexShrink: 0 }} />
          <span>Dados protegidos direto pelo Mercado Pago (PCI-DSS Nível 1)</span>
        </div>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 800, color: '#047857' }}>
          <ShieldCheck size={14} />
          Tokenização 256-bit
        </div>
      </div>

      {!ready && (
        <div
          style={{
            padding: '28px 20px',
            borderRadius: '14px',
            background: '#f8fafc',
            border: '1px dashed #cbd5e1',
            textAlign: 'center',
            marginBottom: '12px',
          }}
        >
          <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
            Preparando checkout seguro do cartão…
          </div>
          <div style={{ fontSize: '12px', color: '#64748b' }}>
            Carregando parcelas em até {maxInstallments}x e criptografia bancária.
          </div>
        </div>
      )}

      <div id={containerId} />
    </div>
  );
}
