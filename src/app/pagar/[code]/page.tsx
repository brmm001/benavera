'use client';
// src/app/pagar/[code]/page.tsx
// Checkout Transparente Premium Benavera + Mercado Pago (Cartão Parcelado 1x–12x + PIX Instantâneo)

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import {
  CheckCircle2,
  CreditCard,
  QrCode,
  Copy,
  Check,
  RefreshCw,
  AlertTriangle,
  Clock,
  Printer,
  ArrowRight,
  Layers,
} from 'lucide-react';
import {
  TransparentPurchaseCardCheckout,
  type TransparentCardSubmitPayload,
} from '@/components/TransparentPurchaseCardCheckout';
import {
  computeSplitAmounts,
  MIN_SPLIT_CARD_AMOUNT,
  type SplitPaymentState,
} from '@/lib/card-links/split';

function fmtBrl(v: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function fmtDateTimeBr(iso: string | null | undefined): string {
  if (!iso) return 'Agora';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Agora';
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getInitials(name: string): string {
  const parts = String(name || 'B').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatBrandLabel(brand: string | null | undefined): string {
  const b = String(brand || '').trim().toLowerCase();
  const map: Record<string, string> = {
    visa: 'Visa',
    master: 'Mastercard',
    elo: 'Elo',
    amex: 'American Express',
    hipercard: 'Hipercard',
    pix: 'PIX Instantâneo',
  };
  return map[b] || (b ? b.toUpperCase() : 'Cartão de Crédito');
}

interface ActivePixState {
  qrCode: string | null;
  qrCodeBase64: string | null;
  expiresAt: string | null;
  amount: number;
}

function PagarCheckoutContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const code = String(params?.code || '');
  const returnedStatus = searchParams.get('status');

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const [payTab, setPayTab] = useState<'CARD' | 'TWO_CARDS' | 'PIX'>('CARD');
  const [cardError, setCardError] = useState<string | null>(null);
  const [pendingNotice, setPendingNotice] = useState<string | null>(null);
  const [splitCard1Input, setSplitCard1Input] = useState<string>('');
  const [lockedCard1Amount, setLockedCard1Amount] = useState<number>(0);
  const [splitValidationError, setSplitValidationError] = useState<string | null>(null);
  const [splitSuccessBanner, setSplitSuccessBanner] = useState<string | null>(null);
  const [pixState, setPixState] = useState<ActivePixState | null>(null);
  const [pixLoading, setPixLoading] = useState(false);
  const [pixError, setPixError] = useState<string | null>(null);
  const [pixCopied, setPixCopied] = useState(false);
  const [pixCountdown, setPixCountdown] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const pixLoadedRef = React.useRef(false);

  const load = useCallback(
    async (forceSync = false, silent = false) => {
      if (!code) return;
      if (!silent) setError(null);
      if (forceSync) setSyncing(true);
      try {
        const url = `/api/pagar/${encodeURIComponent(code)}${forceSync ? '?sync=1' : ''}`;
        const res = await fetch(url, { cache: 'no-store' });
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!silent) {
            setError(d.error || 'Link de pagamento não encontrado.');
            setData(null);
          }
        } else {
          setData(d);
          if (d.activePix && !pixLoadedRef.current) {
            pixLoadedRef.current = true;
            setPixState(d.activePix);
          }
          const sp = d.splitPayment as SplitPaymentState | null | undefined;
          const totalGross = Number(d.grossAmount || d.netAmount || 0);
          if (sp && (sp.card1.status === 'PAID' || sp.card1.status === 'PENDING')) {
            setPayTab('TWO_CARDS');
            setLockedCard1Amount(sp.card1.amount);
            setSplitCard1Input(sp.card1.amount.toFixed(2).replace('.', ','));
          } else if (totalGross >= 20) {
            setLockedCard1Amount(prev => {
              if (prev > 0) return prev;
              const def = computeSplitAmounts(totalGross);
              if (def.ok) {
                setSplitCard1Input(def.card1Amount.toFixed(2).replace('.', ','));
                return def.card1Amount;
              }
              return prev;
            });
          }
        }
      } catch {
        if (!silent) setError('Erro de conexão. Tente recarregar a página.');
      } finally {
        setLoading(false);
        setSyncing(false);
      }
    },
    [code]
  );

  useEffect(() => {
    load(returnedStatus === 'approved' || returnedStatus === 'pending');
  }, [load, returnedStatus]);

  // Polling automático a cada 4 segundos enquanto aguarda confirmação de PIX ou cartão em análise
  useEffect(() => {
    if (!data || data.status !== 'PENDING') return;
    const sp = data.splitPayment as SplitPaymentState | null | undefined;
    const hasPendingSplit = Boolean(
      sp && (sp.card1.status === 'PENDING' || sp.card2.status === 'PENDING')
    );
    if (!pixState && !pendingNotice && !hasPendingSplit) return;
    const timer = setInterval(() => {
      load(true, true);
    }, 4000);
    return () => clearInterval(timer);
  }, [data, pixState, pendingNotice, load]);

  // Contador regressivo do QR Code PIX
  useEffect(() => {
    if (!pixState?.expiresAt) {
      setPixCountdown(null);
      return;
    }
    const update = () => {
      const diffMs = Date.parse(pixState.expiresAt!) - Date.now();
      if (!Number.isFinite(diffMs) || diffMs <= 0) {
        setPixCountdown('Expirado');
        return;
      }
      const mins = Math.floor(diffMs / 60000);
      const secs = Math.floor((diffMs % 60000) / 1000);
      setPixCountdown(`${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`);
    };
    update();
    const t = setInterval(update, 1000);
    return () => clearInterval(t);
  }, [pixState?.expiresAt]);

  async function handleCardTransparentSubmit(payload: TransparentCardSubmitPayload) {
    setCardError(null);
    setPendingNotice(null);

    const res = await fetch(`/api/pagar/${encodeURIComponent(code)}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'CARD',
        ...payload,
      }),
    });

    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) {
      const msg = d.error || 'Não foi possível aprovar o pagamento com este cartão. Revise os dados ou tente outro cartão.';
      setCardError(msg);
      // Resolve sem re-throw para o Brick encerrar o loading limpo e manter nosso alerta amigável visível
      return;
    }

    if (d.status === 'PAID') {
      await load(false, true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (d.status === 'PENDING') {
      setPendingNotice(
        d.message ||
          'Seu pagamento está em análise de segurança pelo emissor. Esta página será atualizada automaticamente assim que aprovar.'
      );
      await load(false, true);
    }
  }

  function applySplitPreset(ratio: number) {
    const totalGross = Number(data?.grossAmount || data?.netAmount || 0);
    const desired = Math.round(totalGross * ratio * 100) / 100;
    const calc = computeSplitAmounts(totalGross, desired);
    if (!calc.ok) {
      setSplitValidationError(calc.error);
      return;
    }
    setSplitValidationError(null);
    setLockedCard1Amount(calc.card1Amount);
    setSplitCard1Input(calc.card1Amount.toFixed(2).replace('.', ','));
  }

  function applyCustomSplitInput() {
    const totalGross = Number(data?.grossAmount || data?.netAmount || 0);
    const cleaned = splitCard1Input.replace(/[R$\s.]/g, '').replace(',', '.');
    const parsed = Number(cleaned);
    const calc = computeSplitAmounts(totalGross, parsed);
    if (!calc.ok) {
      setSplitValidationError(calc.error);
      return;
    }
    setSplitValidationError(null);
    setLockedCard1Amount(calc.card1Amount);
    setSplitCard1Input(calc.card1Amount.toFixed(2).replace('.', ','));
  }

  async function handleSplitCardSubmit(splitPart: 1 | 2, payload: TransparentCardSubmitPayload) {
    setCardError(null);
    setPendingNotice(null);
    setSplitSuccessBanner(null);

    const res = await fetch(`/api/pagar/${encodeURIComponent(code)}/pay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        method: 'CARD_SPLIT',
        splitPart,
        ...(splitPart === 1 ? { card1Amount: lockedCard1Amount } : {}),
        ...payload,
      }),
    });

    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) {
      const msg =
        d.error ||
        `Não foi possível aprovar o ${splitPart}º cartão. Revise os dados ou tente outro cartão.`;
      setCardError(msg);
      return;
    }

    if (d.status === 'PAID') {
      await load(false, true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (d.status === 'PARTIAL_PAID') {
      setSplitSuccessBanner(
        d.message || '1º cartão aprovado! Agora informe o 2º cartão para concluir sua compra.'
      );
      await load(false, true);
      return;
    }

    if (d.status === 'PENDING') {
      setPendingNotice(
        d.message ||
          `O ${splitPart}º cartão está em análise de segurança pelo emissor. Esta página será atualizada automaticamente.`
      );
      await load(false, true);
    }
  }

  async function handleGeneratePix() {
    setPixError(null);
    setPixLoading(true);
    try {
      const res = await fetch(`/api/pagar/${encodeURIComponent(code)}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ method: 'PIX' }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        setPixError(d.error || 'Não foi possível gerar o QR Code PIX agora. Tente novamente.');
        return;
      }
      if (d.status === 'PAID') {
        await load(false, true);
        return;
      }
      if (d.pix) {
        setPixState({
          qrCode: d.pix.qrCode || null,
          qrCodeBase64: d.pix.qrCodeBase64 || null,
          expiresAt: d.pix.expiresAt || null,
          amount: Number(d.pix.amount || data?.pixAmount || data?.netAmount || 0),
        });
      }
    } catch {
      setPixError('Erro de conexão ao gerar PIX. Tente novamente.');
    } finally {
      setPixLoading(false);
    }
  }

  function handleSelectPixTab() {
    setPayTab('PIX');
    setCardError(null);
    if (!pixState && !pixLoading && data?.transparentPixEnabled) {
      handleGeneratePix();
    }
  }

  function copyPixCode() {
    if (!pixState?.qrCode) return;
    navigator.clipboard?.writeText(pixState.qrCode).catch(() => {});
    setPixCopied(true);
    setTimeout(() => setPixCopied(false), 2600);
  }

  // ── Loading State ──────────────────────────────────────────────────────────
  if (loading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '14px',
          background: 'linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)',
          fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        }}
      >
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: '14px',
            background: 'linear-gradient(135deg, #6370f1, #4338ca)',
            color: '#fff',
            fontWeight: 900,
            fontSize: '22px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            boxShadow: '0 10px 25px rgba(67,56,202,0.3)',
          }}
        >
          B
        </div>
        <div style={{ fontSize: '14px', fontWeight: 600, color: '#475569' }}>
          Carregando checkout seguro Benavera…
        </div>
      </div>
    );
  }

  // ── Error State ────────────────────────────────────────────────────────────
  if (error || !data) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)',
          padding: '20px',
          fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        }}
      >
        <div
          style={{
            maxWidth: '460px',
            width: '100%',
            background: '#fff',
            borderRadius: '22px',
            padding: '36px 28px',
            textAlign: 'center',
            border: '1px solid #e2e8f0',
            boxShadow: '0 16px 40px rgba(15,23,42,0.08)',
          }}
        >
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: '16px',
              background: '#fef2f2',
              color: '#dc2626',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 14px',
            }}
          >
            <AlertTriangle size={28} />
          </div>
          <h1 style={{ margin: '0 0 8px', fontSize: '21px', fontWeight: 800, color: '#0f172a' }}>
            Link indisponível
          </h1>
          <p style={{ margin: 0, fontSize: '14px', color: '#64748b', lineHeight: 1.6 }}>
            {error || 'Este link de pagamento não existe ou já foi encerrado. Solicite um novo link à clínica.'}
          </p>
        </div>
      </div>
    );
  }

  const isPaid = data.status === 'PAID';
  const isClosed = ['CANCELLED', 'EXPIRED', 'REFUNDED', 'CHARGEBACK'].includes(data.status);
  const netAmountNum = Number(data.netAmount || 0);
  const grossAmountNum = Number(data.grossAmount || netAmountNum);
  const pixAmountNum = Number(data.pixAmount || netAmountNum);
  const pixSavings = Math.max(0, Number((grossAmountNum - pixAmountNum).toFixed(2)));
  const splitState = (data.splitPayment || null) as SplitPaymentState | null;
  const isCard1Locked = Boolean(
    splitState && (splitState.card1.status === 'PAID' || splitState.card1.status === 'PENDING')
  );
  const activeCard1Amount = isCard1Locked && splitState
    ? splitState.card1.amount
    : lockedCard1Amount > 0
      ? lockedCard1Amount
      : Math.floor(Math.round(grossAmountNum * 100) / 2) / 100;
  const activeCard2Amount = isCard1Locked && splitState
    ? splitState.card2.amount
    : Math.max(0, Math.round((grossAmountNum - activeCard1Amount) * 100) / 100);

  // Prioriza tabela REAL do Mercado Pago (valores idênticos ao seletor do cartão à esquerda)
  const realInstList: Array<{ parcelas: number; valorParcela: number; valorTotal: number }> =
    Array.isArray(data.realInstallments) && data.realInstallments.length > 0
      ? data.realInstallments
      : Array.isArray(data.installmentPreview)
        ? data.installmentPreview.map((x: any) => ({
            parcelas: Number(x.parcelas),
            valorParcela: Number(x.valorParcelaEstimado),
            valorTotal: Number(x.valorTotalEstimado),
          }))
        : [];
  const isExactMpTable = Array.isArray(data.realInstallments) && data.realInstallments.length > 0;
  const maxInstOption = realInstList.length > 0 ? realInstList[realInstList.length - 1] : null;
  const quickInstOptions = realInstList.filter((o) =>
    [3, 6, 12, maxInstOption?.parcelas].includes(o.parcelas)
  );
  const activeStep = isPaid ? 3 : 2;

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'radial-gradient(circle at top right, #eef2ff 0%, #f8fafc 45%, #f1f5f9 100%)',
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        color: '#0f172a',
        paddingBottom: '64px',
      }}
    >
      <style>{`
        .bv-checkout-grid {
          display: grid;
          grid-template-columns: minmax(0, 1.38fr) minmax(300px, 0.92fr);
          gap: 24px;
          align-items: start;
        }
        .bv-checkout-sticky {
          position: sticky;
          top: 24px;
        }
        .bv-method-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
          gap: 10px;
        }
        @media (max-width: 880px) {
          .bv-checkout-grid {
            grid-template-columns: 1fr;
          }
          .bv-checkout-sticky {
            position: static;
            order: -1;
          }
        }
        @media (max-width: 520px) {
          .bv-method-grid {
            grid-template-columns: 1fr;
          }
        }
        @keyframes bvPulseDot {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.45; transform: scale(0.85); }
        }
        @keyframes bvPopIn {
          from { opacity: 0; transform: translateY(10px) scale(0.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @media print {
          .no-print { display: none !important; }
        }
      `}</style>

      {/* ── Barra Superior Segura ───────────────────────────────────────────── */}
      <header
        className="no-print"
        style={{
          background: 'rgba(255,255,255,0.88)',
          backdropFilter: 'blur(12px)',
          borderBottom: '1px solid rgba(226,232,240,0.9)',
          position: 'sticky',
          top: 0,
          zIndex: 30,
        }}
      >
        <div
          style={{
            maxWidth: '1080px',
            margin: '0 auto',
            padding: '14px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '14px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #6370f1, #4338ca)',
                color: '#fff',
                fontWeight: 900,
                fontSize: '17px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 4px 12px rgba(67,56,202,0.28)',
              }}
            >
              B
            </div>
            <div>
              <div style={{ fontWeight: 900, fontSize: '17px', color: '#1c1d4c', lineHeight: 1.05, letterSpacing: '-0.02em' }}>
                Benavera
              </div>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Checkout Seguro</div>
            </div>
          </div>

          {/* Stepper visual */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 700 }}>
            {[
              { n: 1, label: 'Resumo' },
              { n: 2, label: 'Pagamento' },
              { n: 3, label: 'Confirmação' },
            ].map((s, idx) => {
              const done = activeStep > s.n;
              const current = activeStep === s.n;
              return (
                <React.Fragment key={s.n}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span
                      style={{
                        width: 22,
                        height: 22,
                        borderRadius: '99px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '11px',
                        fontWeight: 800,
                        background: done ? '#059669' : current ? '#4338ca' : '#e2e8f0',
                        color: done || current ? '#fff' : '#64748b',
                      }}
                    >
                      {done ? '✓' : s.n}
                    </span>
                    <span style={{ color: done ? '#047857' : current ? '#1e1b4b' : '#94a3b8' }}>
                      {s.label}
                    </span>
                  </div>
                  {idx < 2 && <span style={{ color: '#cbd5e1' }}>›</span>}
                </React.Fragment>
              );
            })}
          </div>
        </div>
      </header>

      <main style={{ maxWidth: '1080px', margin: '0 auto', padding: '28px 20px 0' }}>
        {/* ── TELA DE SUCESSO / COMPROVANTE DIGITAL ────────────────────────── */}
        {isPaid ? (
          <div
            style={{
              maxWidth: '640px',
              margin: '12px auto 0',
              background: '#fff',
              borderRadius: '24px',
              border: '1px solid #d1fae5',
              overflow: 'hidden',
              boxShadow: '0 20px 50px rgba(5,150,105,0.12)',
              animation: 'bvPopIn 0.35s ease',
            }}
          >
            <div
              style={{
                background: 'linear-gradient(135deg, #065f46 0%, #059669 60%, #10b981 100%)',
                color: '#fff',
                padding: '36px 28px',
                textAlign: 'center',
              }}
            >
              <div
                style={{
                  width: 68,
                  height: 68,
                  borderRadius: '99px',
                  background: 'rgba(255,255,255,0.2)',
                  border: '2px solid rgba(255,255,255,0.5)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 16px',
                }}
              >
                <CheckCircle2 size={38} />
              </div>
              <div
                style={{
                  display: 'inline-block',
                  padding: '4px 12px',
                  borderRadius: '99px',
                  background: 'rgba(255,255,255,0.18)',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  letterSpacing: '0.04em',
                  marginBottom: '10px',
                }}
              >
                PAGAMENTO APROVADO E CONFIRMADO
              </div>
              <h1 style={{ margin: '0 0 8px', fontSize: '26px', fontWeight: 900 }}>
                Obrigado{data.patientFirstName ? `, ${data.patientFirstName}` : ''}!
              </h1>
              <p style={{ margin: 0, fontSize: '14.5px', color: 'rgba(255,255,255,0.9)' }}>
                A clínica <strong>{data.clinicNome}</strong> já foi notificada da confirmação do seu pagamento.
              </p>
            </div>

            <div style={{ padding: '28px' }}>
              <div
                style={{
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: '16px',
                  padding: '18px 20px',
                  display: 'grid',
                  gap: '12px',
                  fontSize: '14px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Código do pedido</span>
                  <strong style={{ fontFamily: 'monospace', color: '#0f172a' }}>{String(data.code).toUpperCase()}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Clínica</span>
                  <strong>{data.clinicNome}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Procedimento / Compra</span>
                  <strong style={{ textAlign: 'right' }}>{data.descricao}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Forma de pagamento</span>
                  <strong style={{ textAlign: 'right' }}>
                    {splitState?.enabled
                      ? '2 Cartões de Crédito'
                      : `${formatBrandLabel(data.cardBrand)}${data.paidInstallments ? ` · ${data.paidInstallments}x` : ''}`}
                  </strong>
                </div>
                {splitState?.enabled && (
                  <div
                    style={{
                      display: 'grid',
                      gap: '6px',
                      padding: '10px 12px',
                      borderRadius: '10px',
                      background: '#fff',
                      border: '1px solid #e2e8f0',
                      fontSize: '12.5px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                      <span style={{ color: '#475569' }}>
                        Cartão 1 ({formatBrandLabel(splitState.card1.brand)}
                        {splitState.card1.lastFour ? ` •••• ${splitState.card1.lastFour}` : ''}
                        {splitState.card1.installments ? ` · ${splitState.card1.installments}x` : ''})
                      </span>
                      <strong style={{ color: '#0f172a' }}>{fmtBrl(splitState.card1.amount)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px' }}>
                      <span style={{ color: '#475569' }}>
                        Cartão 2 ({formatBrandLabel(splitState.card2.brand)}
                        {splitState.card2.lastFour ? ` •••• ${splitState.card2.lastFour}` : ''}
                        {splitState.card2.installments ? ` · ${splitState.card2.installments}x` : ''})
                      </span>
                      <strong style={{ color: '#0f172a' }}>{fmtBrl(splitState.card2.amount)}</strong>
                    </div>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Confirmado em</span>
                  <strong>{fmtDateTimeBr(data.paidAt)}</strong>
                </div>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'baseline',
                    paddingTop: '12px',
                    borderTop: '1px dashed #cbd5e1',
                  }}
                >
                  <span style={{ fontWeight: 700, color: '#065f46' }}>Valor confirmado</span>
                  <span style={{ fontSize: '22px', fontWeight: 900, color: '#047857' }}>
                    {fmtBrl(data.paidAmount || data.netAmount)}
                  </span>
                </div>
              </div>

              <button
                type="button"
                className="no-print"
                onClick={() => window.print()}
                style={{
                  marginTop: '18px',
                  width: '100%',
                  padding: '13px 18px',
                  borderRadius: '12px',
                  border: '1.5px solid #cbd5e1',
                  background: '#fff',
                  color: '#1e293b',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                }}
              >
                <Printer size={16} />
                Imprimir ou salvar comprovante em PDF
              </button>
            </div>
          </div>
        ) : (
          /* ── CHECKOUT PRINCIPAL EM 2 COLUNAS ──────────────────────────────── */
          <div className="bv-checkout-grid">
            {/* COLUNA ESQUERDA: PAGAMENTO INTERATIVO */}
            <section
              style={{
                background: '#fff',
                borderRadius: '22px',
                border: '1px solid #e2e8f0',
                padding: '28px',
                boxShadow: '0 14px 36px rgba(15,23,42,0.06)',
              }}
            >
              {isClosed ? (
                <div
                  style={{
                    padding: '24px',
                    borderRadius: '16px',
                    background: '#fef2f2',
                    border: '1px solid #fecaca',
                    color: '#991b1b',
                    textAlign: 'center',
                  }}
                >
                  <AlertTriangle size={28} style={{ marginBottom: '8px' }} />
                  <h2 style={{ margin: '0 0 6px', fontSize: '18px', fontWeight: 800 }}>
                    Link encerrado ({data.status})
                  </h2>
                  <p style={{ margin: 0, fontSize: '14px', lineHeight: 1.5 }}>
                    Este link não está mais ativo para pagamento. Solicite um novo link atualizado para{' '}
                    <strong>{data.clinicNome}</strong>.
                  </p>
                </div>
              ) : (
                <>
                  <div style={{ marginBottom: '20px' }}>
                    <h1 style={{ margin: '0 0 4px', fontSize: '23px', fontWeight: 900, color: '#0f172a', letterSpacing: '-0.02em' }}>
                      {data.patientFirstName
                        ? `Olá, ${data.patientFirstName}! Finalize seu pagamento`
                        : 'Finalize seu pagamento'}
                    </h1>
                    <p style={{ margin: 0, fontSize: '13.5px', color: '#64748b' }}>
                      Escolha a forma de pagamento de sua preferência.
                    </p>
                  </div>

                  {/* Seletor visual: 1 Cartão · 2 Cartões · PIX */}
                  {(data.transparentPixEnabled || data.splitPaymentEnabled) && !isCard1Locked && (
                    <div className="bv-method-grid" style={{ marginBottom: '22px' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setPayTab('CARD');
                          setPixError(null);
                          setCardError(null);
                        }}
                        style={{
                          textAlign: 'left',
                          padding: '14px 14px',
                          borderRadius: '14px',
                          border: payTab === 'CARD' ? '2px solid #4338ca' : '1.5px solid #e2e8f0',
                          background:
                            payTab === 'CARD'
                              ? 'linear-gradient(135deg, #eef2ff 0%, #f5f3ff 100%)'
                              : '#fff',
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                          boxShadow:
                            payTab === 'CARD' ? '0 8px 20px rgba(67,56,202,0.12)' : 'none',
                          transition: 'all 0.16s ease',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                          <span
                            style={{
                              width: 32,
                              height: 32,
                              borderRadius: '10px',
                              background: payTab === 'CARD' ? '#4338ca' : '#f1f5f9',
                              color: payTab === 'CARD' ? '#fff' : '#475569',
                              display: 'inline-flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                            }}
                          >
                            <CreditCard size={17} />
                          </span>
                          <span
                            style={{
                              fontSize: '10.5px',
                              fontWeight: 800,
                              color: '#4338ca',
                              background: '#fff',
                              border: '1px solid #c7d2fe',
                              padding: '2px 7px',
                              borderRadius: '99px',
                            }}
                          >
                            Até {data.maxInstallments}x
                          </span>
                        </div>
                        <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a' }}>
                          1 Cartão
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                          Valor total em um cartão
                        </div>
                      </button>

                      {data.splitPaymentEnabled && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayTab('TWO_CARDS');
                            setPixError(null);
                            setCardError(null);
                          }}
                          style={{
                            textAlign: 'left',
                            padding: '14px 14px',
                            borderRadius: '14px',
                            border: payTab === 'TWO_CARDS' ? '2px solid #7c3aed' : '1.5px solid #e2e8f0',
                            background:
                              payTab === 'TWO_CARDS'
                                ? 'linear-gradient(135deg, #f5f3ff 0%, #faf5ff 100%)'
                                : '#fff',
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                            boxShadow:
                              payTab === 'TWO_CARDS' ? '0 8px 20px rgba(124,58,237,0.13)' : 'none',
                            transition: 'all 0.16s ease',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                            <span
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: '10px',
                                background: payTab === 'TWO_CARDS' ? '#7c3aed' : '#f1f5f9',
                                color: payTab === 'TWO_CARDS' ? '#fff' : '#475569',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <Layers size={17} />
                            </span>
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 800,
                                color: '#6d28d9',
                                background: '#ede9fe',
                                padding: '2px 7px',
                                borderRadius: '99px',
                              }}
                            >
                              2 cartões
                            </span>
                          </div>
                          <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a' }}>
                            2 Cartões
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                            Divida o valor e parcele cada um
                          </div>
                        </button>
                      )}

                      {data.transparentPixEnabled && (
                        <button
                          type="button"
                          onClick={handleSelectPixTab}
                          style={{
                            textAlign: 'left',
                            padding: '14px 14px',
                            borderRadius: '14px',
                            border: payTab === 'PIX' ? '2px solid #059669' : '1.5px solid #e2e8f0',
                            background:
                              payTab === 'PIX'
                                ? 'linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 100%)'
                                : '#fff',
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                            boxShadow:
                              payTab === 'PIX' ? '0 8px 20px rgba(5,150,105,0.12)' : 'none',
                            transition: 'all 0.16s ease',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                            <span
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: '10px',
                                background: payTab === 'PIX' ? '#059669' : '#f1f5f9',
                                color: payTab === 'PIX' ? '#fff' : '#475569',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
                            >
                              <QrCode size={17} />
                            </span>
                            <span
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 800,
                                color: '#047857',
                                background: '#d1fae5',
                                padding: '2px 7px',
                                borderRadius: '99px',
                              }}
                            >
                              {pixSavings >= 1 ? `-${fmtBrl(pixSavings)}` : 'Na hora'}
                            </span>
                          </div>
                          <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a' }}>
                            PIX à Vista
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                            {fmtBrl(data.pixAmount)} · Instantâneo
                          </div>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Banner de análise pendente */}
                  {(pendingNotice || returnedStatus === 'pending') && (
                    <div
                      style={{
                        marginBottom: '18px',
                        padding: '14px 16px',
                        borderRadius: '12px',
                        background: '#fffbeb',
                        border: '1px solid #fcd34d',
                        color: '#92400e',
                        fontSize: '13.5px',
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '10px',
                        lineHeight: 1.5,
                      }}
                    >
                      <Clock size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                      <div>
                        <strong>Pagamento em processamento</strong>
                        <div style={{ marginTop: '2px' }}>
                          {pendingNotice ||
                            'Aguardando confirmação do banco emissor. Atualizaremos automaticamente assim que aprovar.'}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* ── CONTEÚDO ABA CARTÃO DE CRÉDITO ────────────────────── */}
                  {payTab === 'CARD' && (
                    <div>
                      {/* Bandeiras aceitas */}
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          flexWrap: 'wrap',
                          gap: '8px',
                          marginBottom: '14px',
                        }}
                      >
                        <span style={{ fontSize: '12px', fontWeight: 700, color: '#475569' }}>
                          Bandeiras aceitas:
                        </span>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {['VISA', 'Mastercard', 'Elo', 'Amex'].map(brand => (
                            <span
                              key={brand}
                              style={{
                                fontSize: '10.5px',
                                fontWeight: 800,
                                color: '#334155',
                                background: '#f8fafc',
                                border: '1px solid #e2e8f0',
                                padding: '3px 8px',
                                borderRadius: '6px',
                                letterSpacing: '0.02em',
                              }}
                            >
                              {brand}
                            </span>
                          ))}
                        </div>
                      </div>

                      {cardError && (
                        <div
                          style={{
                            marginBottom: '16px',
                            padding: '14px 16px',
                            borderRadius: '12px',
                            background: '#fef2f2',
                            border: '1px solid #fecaca',
                            color: '#991b1b',
                            fontSize: '13.5px',
                            lineHeight: 1.5,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                            <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
                            <div>
                              <strong>Pagamento não aprovado:</strong> {cardError}
                            </div>
                          </div>
                          {data.transparentPixEnabled && (
                            <button
                              type="button"
                              onClick={handleSelectPixTab}
                              style={{
                                marginTop: '10px',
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
                              ⚡ Finalizar agora com PIX ({fmtBrl(data.pixAmount)}) →
                            </button>
                          )}
                        </div>
                      )}

                      {data.transparentCardEnabled && data.mpPublicKey ? (
                        <TransparentPurchaseCardCheckout
                          publicKey={data.mpPublicKey}
                          amount={Number(data.grossAmount || data.netAmount || 0)}
                          maxInstallments={Number(data.maxInstallments || 18)}
                          fallbackCheckoutUrl={data.checkoutUrl}
                          onSwitchToPix={data.transparentPixEnabled ? handleSelectPixTab : undefined}
                          onSubmitPayment={handleCardTransparentSubmit}
                        />
                      ) : (
                        /* Fallback elegante para InfinitePay / Asaas ou quando Public Key ainda não foi inserida */
                        <div>
                          {Array.isArray(data.installmentPreview) && data.installmentPreview.length > 0 && (
                            <div style={{ marginBottom: '20px' }}>
                              <div
                                style={{
                                  fontSize: '12px',
                                  fontWeight: 800,
                                  color: '#475569',
                                  textTransform: 'uppercase',
                                  letterSpacing: '0.04em',
                                  marginBottom: '10px',
                                }}
                              >
                                Opções estimadas de parcelamento
                              </div>
                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                                  gap: '8px',
                                }}
                              >
                                {data.installmentPreview.map((opt: any) => (
                                  <div
                                    key={opt.parcelas}
                                    style={{
                                      padding: '11px 12px',
                                      borderRadius: '12px',
                                      border: '1px solid #e2e8f0',
                                      background: '#f8fafc',
                                    }}
                                  >
                                    <div style={{ fontSize: '11px', fontWeight: 800, color: '#4338ca' }}>
                                      {opt.parcelas}x no cartão
                                    </div>
                                    <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>
                                      {fmtBrl(opt.valorParcelaEstimado)}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}

                          {data.checkoutUrl && (
                            <a
                              href={data.checkoutUrl}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '8px',
                                padding: '16px 24px',
                                background: 'linear-gradient(135deg, #4338ca, #312e81)',
                                color: '#fff',
                                borderRadius: '14px',
                                fontSize: '15.5px',
                                fontWeight: 800,
                                textDecoration: 'none',
                                boxShadow: '0 10px 24px rgba(67,56,202,0.3)',
                                marginBottom: '12px',
                              }}
                            >
                              <CreditCard size={18} />
                              Pagar com Cartão em até {data.maxInstallments}x
                              <ArrowRight size={17} />
                            </a>
                          )}

                          <button
                            type="button"
                            disabled={syncing}
                            onClick={() => load(true)}
                            style={{
                              width: '100%',
                              padding: '11px',
                              background: '#fff',
                              color: '#475569',
                              border: '1px solid #cbd5e1',
                              borderRadius: '10px',
                              fontSize: '13px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              fontFamily: 'inherit',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '6px',
                            }}
                          >
                            <RefreshCw size={14} />
                            {syncing ? 'Verificando…' : 'Já paguei — verificar confirmação'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* ── CONTEÚDO ABA 2 CARTÕES NA MESMA COMPRA ──────────────── */}
                  {payTab === 'TWO_CARDS' && data.transparentCardEnabled && data.mpPublicKey && (
                    <div>
                      {/* Indicador de etapas: 1º Cartão -> 2º Cartão */}
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: '10px',
                          marginBottom: '16px',
                        }}
                      >
                        <div
                          style={{
                            padding: '12px 14px',
                            borderRadius: '12px',
                            border:
                              splitState?.card1.status === 'PAID'
                                ? '1.5px solid #86efac'
                                : !isCard1Locked
                                  ? '2px solid #7c3aed'
                                  : '1.5px solid #fcd34d',
                            background:
                              splitState?.card1.status === 'PAID'
                                ? '#ecfdf5'
                                : !isCard1Locked
                                  ? '#f5f3ff'
                                  : '#fffbeb',
                          }}
                        >
                          <div style={{ fontSize: '11px', fontWeight: 800, color: splitState?.card1.status === 'PAID' ? '#047857' : '#6d28d9' }}>
                            {splitState?.card1.status === 'PAID'
                              ? '✓ 1º CARTÃO APROVADO'
                              : splitState?.card1.status === 'PENDING'
                                ? '⏳ 1º CARTÃO EM ANÁLISE'
                                : 'ETAPA 1 · 1º CARTÃO'}
                          </div>
                          <div style={{ fontSize: '17px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>
                            {fmtBrl(activeCard1Amount)}
                          </div>
                          {splitState?.card1.brand && (
                            <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>
                              {formatBrandLabel(splitState.card1.brand)}
                              {splitState.card1.lastFour ? ` •••• ${splitState.card1.lastFour}` : ''}
                              {splitState.card1.installments ? ` · ${splitState.card1.installments}x` : ''}
                            </div>
                          )}
                        </div>

                        <div
                          style={{
                            padding: '12px 14px',
                            borderRadius: '12px',
                            border: isCard1Locked ? '2px solid #7c3aed' : '1.5px solid #e2e8f0',
                            background: isCard1Locked ? '#f5f3ff' : '#f8fafc',
                          }}
                        >
                          <div style={{ fontSize: '11px', fontWeight: 800, color: isCard1Locked ? '#6d28d9' : '#64748b' }}>
                            {isCard1Locked ? 'ETAPA 2 · 2º CARTÃO (AGORA)' : 'ETAPA 2 · 2º CARTÃO'}
                          </div>
                          <div style={{ fontSize: '17px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>
                            {fmtBrl(activeCard2Amount)}
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                            {isCard1Locked ? 'Saldo restante para concluir' : 'Preenchido após o 1º cartão'}
                          </div>
                        </div>
                      </div>

                      {splitSuccessBanner && (
                        <div
                          style={{
                            marginBottom: '14px',
                            padding: '12px 14px',
                            borderRadius: '12px',
                            background: '#ecfdf5',
                            border: '1px solid #86efac',
                            color: '#065f46',
                            fontSize: '13px',
                            fontWeight: 700,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px',
                          }}
                        >
                          <CheckCircle2 size={17} style={{ flexShrink: 0 }} />
                          <span>{splitSuccessBanner}</span>
                        </div>
                      )}

                      {cardError && (
                        <div
                          style={{
                            marginBottom: '14px',
                            padding: '12px 14px',
                            borderRadius: '12px',
                            background: '#fef2f2',
                            border: '1px solid #fecaca',
                            color: '#991b1b',
                            fontSize: '13px',
                            lineHeight: 1.5,
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: '8px',
                          }}
                        >
                          <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
                          <div>
                            <strong>Pagamento não aprovado:</strong> {cardError}
                          </div>
                        </div>
                      )}

                      {/* Escolha da divisão (apenas antes do 1º cartão ser aprovado) */}
                      {!isCard1Locked && (
                        <div
                          style={{
                            padding: '14px 16px',
                            borderRadius: '14px',
                            background: '#f8fafc',
                            border: '1px solid #e2e8f0',
                            marginBottom: '18px',
                          }}
                        >
                          <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#1e293b', marginBottom: '10px' }}>
                            Como deseja dividir os {fmtBrl(grossAmountNum)}?
                          </div>
                          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                            {[
                              { label: '50% / 50%', ratio: 0.5 },
                              { label: '60% / 40%', ratio: 0.6 },
                              { label: '70% / 30%', ratio: 0.7 },
                            ].map(preset => {
                              const expected = Math.round(grossAmountNum * preset.ratio * 100) / 100;
                              const isSelected = Math.abs(activeCard1Amount - expected) <= 0.02;
                              return (
                                <button
                                  key={preset.label}
                                  type="button"
                                  onClick={() => applySplitPreset(preset.ratio)}
                                  style={{
                                    padding: '6px 12px',
                                    borderRadius: '8px',
                                    border: isSelected ? '1.5px solid #7c3aed' : '1px solid #cbd5e1',
                                    background: isSelected ? '#ede9fe' : '#fff',
                                    color: isSelected ? '#5b21b6' : '#334155',
                                    fontSize: '12px',
                                    fontWeight: 700,
                                    cursor: 'pointer',
                                    fontFamily: 'inherit',
                                  }}
                                >
                                  {preset.label}
                                </button>
                              );
                            })}
                          </div>

                          <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                            <div style={{ flex: '1 1 160px' }}>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Valor no 1º cartão (R$)
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={splitCard1Input}
                                onChange={e => setSplitCard1Input(e.target.value)}
                                onKeyDown={e => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    applyCustomSplitInput();
                                  }
                                }}
                                placeholder={`Mín. ${fmtBrl(MIN_SPLIT_CARD_AMOUNT)}`}
                                style={{
                                  width: '100%',
                                  padding: '9px 12px',
                                  borderRadius: '8px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '14px',
                                  fontWeight: 700,
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                            <button
                              type="button"
                              onClick={applyCustomSplitInput}
                              style={{
                                padding: '10px 14px',
                                borderRadius: '8px',
                                border: 'none',
                                background: '#7c3aed',
                                color: '#fff',
                                fontSize: '12.5px',
                                fontWeight: 700,
                                cursor: 'pointer',
                                fontFamily: 'inherit',
                              }}
                            >
                              Aplicar valor
                            </button>
                          </div>

                          {splitValidationError && (
                            <div style={{ marginTop: '8px', fontSize: '12px', color: '#b91c1c', fontWeight: 600 }}>
                              {splitValidationError}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Formulário do Cartão Ativo (Cartão 1 ou Cartão 2) */}
                      {!isCard1Locked ? (
                        <TransparentPurchaseCardCheckout
                          key={`split-1-${activeCard1Amount.toFixed(2)}`}
                          publicKey={data.mpPublicKey}
                          amount={activeCard1Amount}
                          maxInstallments={Number(data.maxInstallments || 18)}
                          submitLabel={`Pagar 1º cartão (${fmtBrl(activeCard1Amount)})`}
                          fallbackCheckoutUrl={data.checkoutUrl}
                          onSwitchToPix={data.transparentPixEnabled ? handleSelectPixTab : undefined}
                          onSubmitPayment={(p) => handleSplitCardSubmit(1, p)}
                        />
                      ) : (
                        <TransparentPurchaseCardCheckout
                          key={`split-2-${activeCard2Amount.toFixed(2)}`}
                          publicKey={data.mpPublicKey}
                          amount={activeCard2Amount}
                          maxInstallments={Number(data.maxInstallments || 18)}
                          submitLabel={`Pagar 2º cartão (${fmtBrl(activeCard2Amount)})`}
                          onSubmitPayment={(p) => handleSplitCardSubmit(2, p)}
                        />
                      )}
                    </div>
                  )}

                  {/* ── CONTEÚDO ABA PIX INSTANTÂNEO TRANSPARENTE ──────────── */}
                  {payTab === 'PIX' && (
                    <div>
                      {pixError && (
                        <div
                          style={{
                            marginBottom: '14px',
                            padding: '12px 14px',
                            borderRadius: '10px',
                            background: '#fef2f2',
                            border: '1px solid #fecaca',
                            color: '#991b1b',
                            fontSize: '13px',
                            fontWeight: 600,
                          }}
                        >
                          {pixError}
                        </div>
                      )}

                      {pixLoading ? (
                        <div
                          style={{
                            padding: '44px 20px',
                            textAlign: 'center',
                            background: '#f8fafc',
                            borderRadius: '16px',
                            border: '1px dashed #cbd5e1',
                          }}
                        >
                          <div style={{ fontSize: '14.5px', fontWeight: 700, color: '#0f172a', marginBottom: '4px' }}>
                            Gerando seu QR Code PIX…
                          </div>
                          <div style={{ fontSize: '12.5px', color: '#64748b' }}>
                            Conectando com o Banco Central via Mercado Pago.
                          </div>
                        </div>
                      ) : pixState?.qrCode ? (
                        <div
                          style={{
                            background: 'linear-gradient(180deg, #f0fdf4 0%, #ffffff 100%)',
                            border: '1.5px solid #bbf7d0',
                            borderRadius: '18px',
                            padding: '22px',
                            textAlign: 'center',
                          }}
                        >
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '5px 12px', borderRadius: '99px', background: '#ecfdf5', border: '1px solid #86efac', color: '#065f46', fontSize: '12px', fontWeight: 800, marginBottom: '14px' }}>
                            <span
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: '99px',
                                background: '#10b981',
                                animation: 'bvPulseDot 1.4s infinite',
                              }}
                            />
                            Aguardando pagamento PIX · Confirmação automática
                          </div>

                          <div style={{ fontSize: '26px', fontWeight: 900, color: '#047857', marginBottom: '4px' }}>
                            {fmtBrl(pixState.amount)}
                          </div>
                          {pixCountdown && (
                            <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '16px' }}>
                              Expira em <strong>{pixCountdown}</strong>
                            </div>
                          )}

                          {pixState.qrCodeBase64 && (
                            <div
                              style={{
                                display: 'inline-block',
                                padding: '14px',
                                background: '#fff',
                                borderRadius: '16px',
                                border: '1px solid #e2e8f0',
                                boxShadow: '0 8px 24px rgba(15,23,42,0.06)',
                                marginBottom: '16px',
                              }}
                            >
                              <img
                                src={`data:image/png;base64,${pixState.qrCodeBase64}`}
                                alt="QR Code PIX"
                                style={{ width: 204, height: 204, display: 'block' }}
                              />
                            </div>
                          )}

                          <div
                            style={{
                              background: '#f8fafc',
                              border: '1px solid #e2e8f0',
                              borderRadius: '10px',
                              padding: '10px 12px',
                              fontSize: '11.5px',
                              fontFamily: 'monospace',
                              color: '#334155',
                              wordBreak: 'break-all',
                              maxHeight: '66px',
                              overflow: 'hidden',
                              marginBottom: '12px',
                              textAlign: 'left',
                            }}
                          >
                            {pixState.qrCode}
                          </div>

                          <button
                            type="button"
                            onClick={copyPixCode}
                            style={{
                              width: '100%',
                              padding: '14px 18px',
                              borderRadius: '12px',
                              border: 'none',
                              background: pixCopied
                                ? '#047857'
                                : 'linear-gradient(135deg, #059669, #047857)',
                              color: '#fff',
                              fontSize: '15px',
                              fontWeight: 800,
                              cursor: 'pointer',
                              fontFamily: 'inherit',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '8px',
                              boxShadow: '0 8px 20px rgba(5,150,105,0.28)',
                              marginBottom: '10px',
                            }}
                          >
                            {pixCopied ? <Check size={18} /> : <Copy size={18} />}
                            {pixCopied ? 'Código PIX copiado! Cole no app do seu banco' : 'Copiar código PIX Copia e Cola'}
                          </button>

                          <button
                            type="button"
                            disabled={syncing}
                            onClick={() => load(true)}
                            style={{
                              width: '100%',
                              padding: '10px',
                              borderRadius: '10px',
                              border: '1px solid #cbd5e1',
                              background: '#fff',
                              color: '#475569',
                              fontSize: '12.5px',
                              fontWeight: 700,
                              cursor: 'pointer',
                              fontFamily: 'inherit',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              gap: '6px',
                            }}
                          >
                            <RefreshCw size={13} />
                            {syncing ? 'Verificando…' : 'Já paguei o PIX — verificar agora'}
                          </button>
                        </div>
                      ) : (
                        <div style={{ textAlign: 'center', padding: '24px 12px' }}>
                          <button
                            type="button"
                            onClick={handleGeneratePix}
                            style={{
                              padding: '14px 24px',
                              borderRadius: '12px',
                              border: 'none',
                              background: 'linear-gradient(135deg, #059669, #047857)',
                              color: '#fff',
                              fontSize: '15px',
                              fontWeight: 800,
                              cursor: 'pointer',
                              fontFamily: 'inherit',
                            }}
                          >
                            ⚡ Gerar QR Code PIX ({fmtBrl(data.pixAmount)})
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>

            {/* COLUNA DIREITA: RESUMO PREMIUM DO PEDIDO (STICKY) */}
            <aside className="bv-checkout-sticky">
              <div
                style={{
                  background: '#fff',
                  borderRadius: '22px',
                  border: '1px solid #e2e8f0',
                  overflow: 'hidden',
                  boxShadow: '0 14px 36px rgba(15,23,42,0.07)',
                }}
              >
                {/* Topo Luxo da Clínica */}
                <div
                  style={{
                    background: 'linear-gradient(135deg, #0f172a 0%, #1e1b4b 55%, #3730a3 100%)',
                    color: '#fff',
                    padding: '22px 22px 20px',
                    position: 'relative',
                    overflow: 'hidden',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px', position: 'relative' }}>
                    <div
                      style={{
                        width: 46,
                        height: 46,
                        borderRadius: '14px',
                        background: 'rgba(255,255,255,0.14)',
                        border: '1px solid rgba(255,255,255,0.25)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontWeight: 900,
                        fontSize: '16px',
                        flexShrink: 0,
                      }}
                    >
                      {getInitials(data.clinicNome)}
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: '17px', fontWeight: 800, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {data.clinicNome}
                      </div>
                      {data.clinicCidade && (
                        <div style={{ fontSize: '12.5px', color: 'rgba(255,255,255,0.78)', marginTop: '2px' }}>
                          {data.clinicCidade}
                          {data.clinicEstado ? ` / ${data.clinicEstado}` : ''}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Corpo do Resumo */}
                <div style={{ padding: '20px 22px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>
                    Resumo da compra
                  </div>
                  <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', lineHeight: 1.35, marginBottom: '16px' }}>
                    {data.descricao}
                  </div>

                  <div style={{ display: 'grid', gap: '10px', paddingTop: '14px', borderTop: '1px solid #f1f5f9', fontSize: '13.5px' }}>
                    {payTab === 'TWO_CARDS' && data.splitPaymentEnabled ? (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                          <span style={{ color: '#475569', fontWeight: 600 }}>
                            1º cartão {splitState?.card1.status === 'PAID' ? '✓' : ''}
                          </span>
                          <strong style={{ color: splitState?.card1.status === 'PAID' ? '#047857' : '#0f172a', fontSize: '15px' }}>
                            {fmtBrl(activeCard1Amount)}
                          </strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                          <span style={{ color: '#475569', fontWeight: 600 }}>2º cartão</span>
                          <strong style={{ color: '#0f172a', fontSize: '15px' }}>
                            {fmtBrl(activeCard2Amount)}
                          </strong>
                        </div>
                        <div
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'baseline',
                            paddingTop: '10px',
                            borderTop: '1px dashed #e2e8f0',
                          }}
                        >
                          <span style={{ fontWeight: 700, color: '#475569' }}>Total da compra</span>
                          <span style={{ fontSize: '23px', fontWeight: 900, color: '#1c1d4c' }}>
                            {fmtBrl(grossAmountNum)}
                          </span>
                        </div>
                      </>
                    ) : payTab === 'PIX' && data.transparentPixEnabled ? (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                          <span style={{ fontWeight: 700, color: '#475569' }}>Total no PIX</span>
                          <span style={{ fontSize: '25px', fontWeight: 900, color: '#047857' }}>
                            {fmtBrl(pixAmountNum)}
                          </span>
                        </div>
                        {pixSavings >= 1 && (
                          <div style={{ textAlign: 'right', fontSize: '12px', color: '#047857', fontWeight: 700, marginTop: '-4px' }}>
                            Desconto à vista no PIX
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                          <span style={{ fontWeight: 700, color: '#475569' }}>Total (1x no cartão)</span>
                          <span style={{ fontSize: '24px', fontWeight: 900, color: '#1c1d4c' }}>
                            {fmtBrl(grossAmountNum)}
                          </span>
                        </div>
                        {maxInstOption && (
                          <div
                            style={{
                              marginTop: '4px',
                              padding: '12px 14px',
                              borderRadius: '12px',
                              background: '#eef2ff',
                              border: '1px solid #c7d2fe',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '8px' }}>
                              <span style={{ fontSize: '12.5px', fontWeight: 700, color: '#3730a3' }}>
                                ou em até {maxInstOption.parcelas}x
                              </span>
                              <span style={{ fontSize: '16px', fontWeight: 900, color: '#312e81' }}>
                                {isExactMpTable ? '' : '~'}
                                {fmtBrl(maxInstOption.valorParcela)}/mês
                              </span>
                            </div>
                            {quickInstOptions.length > 1 && (
                              <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '10px', paddingTop: '8px', borderTop: '1px dashed #c7d2fe' }}>
                                {quickInstOptions.map((o) => (
                                  <span
                                    key={o.parcelas}
                                    style={{
                                      fontSize: '11px',
                                      fontWeight: 700,
                                      color: '#3730a3',
                                      background: '#fff',
                                      border: '1px solid #c7d2fe',
                                      padding: '3px 8px',
                                      borderRadius: '6px',
                                    }}
                                  >
                                    {o.parcelas}x {fmtBrl(o.valorParcela)}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            </aside>
          </div>
        )}

        <footer
          className="no-print"
          style={{
            textAlign: 'center',
            marginTop: '30px',
            fontSize: '12px',
            color: '#94a3b8',
          }}
        >
          Benavera
        </footer>
      </main>
    </div>
  );
}

export default function PagarCartaoPublicPage() {
  return (
    <Suspense
      fallback={
        <div
          style={{
            minHeight: '100vh',
            background: '#f8fafc',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: '#64748b',
            fontFamily: 'Inter, system-ui, sans-serif',
          }}
        >
          Carregando checkout…
        </div>
      }
    >
      <PagarCheckoutContent />
    </Suspense>
  );
}
