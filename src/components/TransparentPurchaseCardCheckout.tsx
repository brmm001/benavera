'use client';
// src/components/TransparentPurchaseCardCheckout.tsx
// Checkout Transparente PCI-DSS SAQ-A para compras parceladas via Mercado Pago JS SDK v2 (CardPayment Brick).
// Aceita todos os cartões brasileiros (crédito, múltiplos e pré-pagos), protege contra double-mount do React
// e nunca desmonta o formulário em avisos não-críticos durante a digitação.

import { useEffect, useId, useRef, useState } from 'react';
import { Lock, AlertTriangle, ShieldCheck, RefreshCw, ExternalLink } from 'lucide-react';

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

interface MpBrickError {
  type?: 'critical' | 'non_critical' | string;
  cause?: string;
  message?: string;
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
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://sdk.mercadopago.com/js/v2"]'
    );
    if (existing) {
      if (window.MercadoPago) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          mpSdkPromise = null;
          reject(new Error('Falha ao carregar SDK do Mercado Pago.'));
        },
        { once: true }
      );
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
  fallbackCheckoutUrl?: string | null;
  onSwitchToPix?: () => void;
  onSubmitPayment: (payload: TransparentCardSubmitPayload) => Promise<void>;
}

export function TransparentPurchaseCardCheckout({
  publicKey,
  amount,
  maxInstallments,
  fallbackCheckoutUrl,
  onSwitchToPix,
  onSubmitPayment,
}: Props) {
  const reactId = useId().replace(/:/g, '');
  const containerId = `mp-purchase-brick-${reactId}`;
  const submitRef = useRef(onSubmitPayment);
  submitRef.current = onSubmitPayment;

  const [ready, setReady] = useState(false);
  const [criticalError, setCriticalError] = useState<string | null>(null);
  const [binWarning, setBinWarning] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const fixedAmount = Number(Number(amount || 0).toFixed(2));
  const safeMax = Math.max(1, Math.min(18, Math.round(Number(maxInstallments || 12))));

  useEffect(() => {
    let active = true;
    let mountedController: MpBrickController | null = null;

    setReady(false);
    setCriticalError(null);

    if (!publicKey) {
      setCriticalError('Chave pública do Mercado Pago não configurada.');
      return;
    }
    if (!Number.isFinite(fixedAmount) || fixedAmount <= 0) {
      setCriticalError('Valor inválido para inicialização do pagamento.');
      return;
    }

    (async () => {
      try {
        await loadMercadoPagoSdkV2();
        if (!active || !window.MercadoPago) return;

        const containerEl = document.getElementById(containerId);
        if (!containerEl) return;
        // Limpa qualquer resíduo antes de montar (evita colisão em StrictMode/remount)
        containerEl.innerHTML = '';

        const mp = new window.MercadoPago(publicKey, { locale: 'pt-BR' });
        const bricks = mp.bricks();

        const created = await bricks.create('cardPayment', containerId, {
          initialization: {
            amount: fixedAmount,
          },
          customization: {
            paymentMethods: {
              maxInstallments: safeMax,
            },
            visual: {
              hideFormTitle: true,
              style: {
                theme: 'default',
                customVariables: {
                  baseColor: '#4338ca',
                  borderRadiusMedium: '10px',
                },
              },
              texts: {
                formSubmit: 'Finalizar pagamento seguro',
              },
            },
          },
          callbacks: {
            onReady: () => {
              if (active) setReady(true);
            },
            onSubmit: async (formData: MpPurchaseCardFormData) => {
              setBinWarning(false);
              const token = String(formData?.token || '').trim();
              const paymentMethodId = String(formData?.payment_method_id || '').trim();
              if (!token || !paymentMethodId) {
                return;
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
              const mpErr = (err && typeof err === 'object' ? err : {}) as MpBrickError;
              const errText = `${mpErr.cause || ''} ${mpErr.message || ''}`.toLowerCase();
              if (errText.includes('no_payment_method_for_provided_bin')) {
                setBinWarning(true);
                return;
              }
              // Erros `non_critical` acontecem normalmente durante digitação/validação de campos — nunca desmontar o formulário!
              if (mpErr.type === 'non_critical' || !mpErr.type) {
                console.warn('[MP CardPayment Brick non_critical]', mpErr.cause || mpErr.message || err);
                return;
              }
              console.error('[MP CardPayment Brick critical]', mpErr);
              setCriticalError(
                'Não foi possível carregar o formulário de cartão do Mercado Pago neste navegador (verifique bloqueadores de anúncios ou tente recarregar).'
              );
            },
          },
        });

        // Se desmontou enquanto bricks.create ainda estava em voo, desmonta imediatamente!
        if (!active) {
          try {
            created?.unmount?.();
          } catch {
            // silencioso
          }
          return;
        }

        mountedController = created;
      } catch (err) {
        if (active) {
          console.error('[MP CardPayment Brick init exception]', err);
          setCriticalError(
            err instanceof Error
              ? err.message
              : 'Erro ao inicializar o formulário seguro do Mercado Pago.'
          );
        }
      }
    })();

    return () => {
      active = false;
      if (mountedController) {
        try {
          mountedController.unmount?.();
        } catch {
          // silencioso no unmount
        }
      }
    };
  }, [publicKey, fixedAmount, safeMax, containerId, reloadNonce]);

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

      {criticalError && (
        <div
          style={{
            marginBottom: '14px',
            padding: '14px 16px',
            borderRadius: '12px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            fontSize: '13px',
            lineHeight: 1.5,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', marginBottom: '10px' }}>
            <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>{criticalError}</span>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              style={{
                padding: '7px 12px',
                borderRadius: '8px',
                border: '1px solid #fca5a5',
                background: '#fff',
                color: '#991b1b',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
              }}
            >
              <RefreshCw size={13} />
              Recarregar formulário
            </button>
            {fallbackCheckoutUrl && (
              <a
                href={fallbackCheckoutUrl}
                style={{
                  padding: '7px 12px',
                  borderRadius: '8px',
                  background: '#4338ca',
                  color: '#fff',
                  fontSize: '12px',
                  fontWeight: 700,
                  textDecoration: 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                }}
              >
                Pagar direto no Mercado Pago
                <ExternalLink size={13} />
              </a>
            )}
          </div>
        </div>
      )}

      {!ready && !criticalError && (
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
            Carregando parcelas e criptografia bancária oficial do Mercado Pago.
          </div>
        </div>
      )}

      {/* Container permanece SEMPRE montado no DOM para evitar erros nos Secure Fields */}
      <div id={containerId} />

      {binWarning && (
        <div
          style={{
            marginTop: '14px',
            padding: '13px 15px',
            borderRadius: '12px',
            background: '#fffbeb',
            border: '1px solid #fcd34d',
            color: '#92400e',
            fontSize: '12.5px',
            lineHeight: 1.5,
          }}
        >
          <div style={{ fontWeight: 800, marginBottom: '4px' }}>
            Cartão não reconhecido para este formulário
          </div>
          <div style={{ marginBottom: '10px' }}>
            Confira os números digitados. Este checkout aceita cartões de crédito reais <strong>Visa, Mastercard, Elo e Amex</strong> (cartões fictícios de teste, Hipercard ou somente débito não são aceitos neste formulário).
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {onSwitchToPix && (
              <button
                type="button"
                onClick={onSwitchToPix}
                style={{
                  padding: '7px 12px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#059669',
                  color: '#fff',
                  fontSize: '12px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                ⚡ Pagar via PIX instantâneo
              </button>
            )}
            {fallbackCheckoutUrl && (
              <a
                href={fallbackCheckoutUrl}
                style={{
                  padding: '7px 12px',
                  borderRadius: '8px',
                  border: '1px solid #c7d2fe',
                  background: '#eef2ff',
                  color: '#4338ca',
                  fontSize: '12px',
                  fontWeight: 800,
                  textDecoration: 'none',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                }}
              >
                Usar checkout completo Mercado Pago
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>
      )}

      {fallbackCheckoutUrl && !binWarning && ready && (
        <div style={{ marginTop: '14px', textAlign: 'center', fontSize: '12px', color: '#64748b' }}>
          Prefere usar outro meio ou sua conta Mercado Pago?{' '}
          <a
            href={fallbackCheckoutUrl}
            style={{ color: '#4338ca', fontWeight: 700, textDecoration: 'underline' }}
          >
            Abrir checkout completo do Mercado Pago ↗
          </a>
        </div>
      )}
    </div>
  );
}
