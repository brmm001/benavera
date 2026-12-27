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
  Zap,
  ShieldCheck,
  FileText,
  Calendar,
  Lock,
  ExternalLink,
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
import {
  buildDebtConfessionContractText,
  formatIsoDateUtc,
  isValidCpfDigits,
  onlyDigits,
  type SmartInstallmentOptionSummary,
} from '@/lib/card-links/smart-installment-math';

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

function fmtDateBr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(iso);
}

function fmtCpfInput(val: string): string {
  const d = onlyDigits(val).slice(0, 11);
  if (d.length <= 3) return d;
  if (d.length <= 6) return `${d.slice(0, 3)}.${d.slice(3)}`;
  if (d.length <= 9) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`;
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

function fmtPhoneInput(val: string): string {
  const d = onlyDigits(val).slice(0, 11);
  if (d.length <= 2) return d;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

function fmtCepInput(val: string): string {
  const d = onlyDigits(val).slice(0, 8);
  if (d.length <= 5) return d;
  return `${d.slice(0, 5)}-${d.slice(5)}`;
}

function fmtCardNumberInput(val: string): string {
  const d = onlyDigits(val).slice(0, 19);
  return d.replace(/(\d{4})(?=\d)/g, '$1 ');
}

const SMART_CYCLE_BADGE: Record<string, { label: string; color: string; bg: string; border: string }> = {
  SCHEDULED: { label: 'Agendada', color: '#475569', bg: '#f8fafc', border: '#e2e8f0' },
  CONFIRMED: { label: 'Paga', color: '#047857', bg: '#ecfdf5', border: '#a7f3d0' },
  RECEIVED: { label: 'Liquidada', color: '#047857', bg: '#dcfce7', border: '#86efac' },
  OVERDUE: { label: 'Em atraso', color: '#b91c1c', bg: '#fef2f2', border: '#fecaca' },
  DUNNING_REQUESTED: { label: 'Negativação Serasa', color: '#9a3412', bg: '#ffedd5', border: '#fdba74' },
  DUNNING_RECEIVED: { label: 'Regularizada', color: '#047857', bg: '#dcfce7', border: '#86efac' },
  REFUNDED: { label: 'Estornada', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  CHARGEBACK: { label: 'Contestação', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  CANCELLED: { label: 'Cancelada', color: '#64748b', bg: '#f1f5f9', border: '#cbd5e1' },
};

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

  const [payTab, setPayTab] = useState<
    'CARD' | 'TWO_CARDS' | 'SMART_INSTALLMENT' | 'PIX_PARCELADO' | 'PIX'
  >('CARD');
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

  // Estado do formulário de Parcela Inteligente (Asaas Recorrente sem limite total)
  const [smartCycles, setSmartCycles] = useState<number>(0);
  const [smartHolderName, setSmartHolderName] = useState('');
  const [smartHolderCpf, setSmartHolderCpf] = useState('');
  const [smartHolderEmail, setSmartHolderEmail] = useState('');
  const [smartHolderPhone, setSmartHolderPhone] = useState('');
  const [smartPostalCode, setSmartPostalCode] = useState('');
  const [smartAddress, setSmartAddress] = useState('');
  const [smartAddressNumber, setSmartAddressNumber] = useState('');
  const [smartProvince, setSmartProvince] = useState('');
  const [smartCepLoading, setSmartCepLoading] = useState(false);
  const [smartCardNumber, setSmartCardNumber] = useState('');
  const [smartExpiryMonth, setSmartExpiryMonth] = useState('');
  const [smartExpiryYear, setSmartExpiryYear] = useState('');
  const [smartCcv, setSmartCcv] = useState('');
  const [smartContractExpanded, setSmartContractExpanded] = useState(false);
  const [smartContractAccepted, setSmartContractAccepted] = useState(false);
  const [smartSubmitting, setSmartSubmitting] = useState(false);
  const [smartError, setSmartError] = useState<string | null>(null);

  // Estado do formulário de Pix Parcelado (4x quinzenais — 100% white-label)
  const [pixParcName, setPixParcName] = useState('');
  const [pixParcCpf, setPixParcCpf] = useState('');
  const [pixParcEmail, setPixParcEmail] = useState('');
  const [pixParcPhone, setPixParcPhone] = useState('');
  const [pixParcCep, setPixParcCep] = useState('');
  const [pixParcStreet, setPixParcStreet] = useState('');
  const [pixParcNumber, setPixParcNumber] = useState('');
  const [pixParcNeighborhood, setPixParcNeighborhood] = useState('');
  const [pixParcCity, setPixParcCity] = useState('');
  const [pixParcState, setPixParcState] = useState('');
  const [pixParcCepLoading, setPixParcCepLoading] = useState(false);
  const [pixParcSubmitting, setPixParcSubmitting] = useState(false);
  const [pixParcError, setPixParcError] = useState<string | null>(null);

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
          if (
            d.smartInstallmentEnabled &&
            Array.isArray(d.smartInstallmentOptions) &&
            d.smartInstallmentOptions.length > 0
          ) {
            const opts = d.smartInstallmentOptions as SmartInstallmentOptionSummary[];
            setSmartCycles(prev =>
              prev > 0 && opts.some(o => o.cycles === prev)
                ? prev
                : opts[opts.length - 1].cycles
            );
            if (!d.transparentCardEnabled && !d.checkoutUrl) {
              setPayTab('SMART_INSTALLMENT');
            }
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

  async function handleSmartCepChange(raw: string) {
    const formatted = fmtCepInput(raw);
    setSmartPostalCode(formatted);
    const digits = onlyDigits(formatted);
    if (digits.length === 8) {
      setSmartCepLoading(true);
      try {
        const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
        const addr = await res.json().catch(() => null);
        if (addr && !addr.erro) {
          if (addr.logradouro) setSmartAddress(String(addr.logradouro));
          if (addr.bairro) setSmartProvince(String(addr.bairro));
        }
      } catch {
        // Preenchimento manual continua disponível
      } finally {
        setSmartCepLoading(false);
      }
    }
  }

  async function handleSmartInstallmentSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSmartError(null);

    if (!smartContractAccepted) {
      setSmartError('É obrigatório ler e aceitar o Termo Eletrônico de Confissão de Dívida para prosseguir.');
      return;
    }
    if (smartHolderName.trim().length < 3) {
      setSmartError('Informe o nome completo do titular exatamente como consta no cartão.');
      return;
    }
    if (!isValidCpfDigits(smartHolderCpf)) {
      setSmartError('CPF inválido. Informe os 11 dígitos do CPF do titular.');
      return;
    }
    if (!smartHolderEmail.includes('@')) {
      setSmartError('Informe um e-mail válido para receber o contrato e os comprovantes mensais.');
      return;
    }
    if (onlyDigits(smartHolderPhone).length < 10) {
      setSmartError('Informe um celular/WhatsApp com DDD.');
      return;
    }
    if (onlyDigits(smartPostalCode).length !== 8) {
      setSmartError('Informe um CEP válido (8 dígitos).');
      return;
    }
    if (!smartAddressNumber.trim()) {
      setSmartError('Informe o número do endereço.');
      return;
    }
    const cardDigits = onlyDigits(smartCardNumber);
    if (cardDigits.length < 13 || cardDigits.length > 19) {
      setSmartError('Número do cartão inválido.');
      return;
    }
    const expM = Number(onlyDigits(smartExpiryMonth));
    const expY = onlyDigits(smartExpiryYear);
    if (expM < 1 || expM > 12 || expY.length < 2) {
      setSmartError('Validade do cartão inválida (ex.: mês 08, ano 2029).');
      return;
    }
    if (onlyDigits(smartCcv).length < 3 || onlyDigits(smartCcv).length > 4) {
      setSmartError('Código de segurança (CVV) inválido.');
      return;
    }

    setSmartSubmitting(true);
    try {
      const res = await fetch(`/api/pagar/${encodeURIComponent(code)}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'SMART_INSTALLMENT',
          cycles: smartCycles,
          contractAccepted: true,
          holderName: smartHolderName.trim(),
          holderCpf: onlyDigits(smartHolderCpf),
          holderEmail: smartHolderEmail.trim().toLowerCase(),
          holderPhone: onlyDigits(smartHolderPhone),
          postalCode: onlyDigits(smartPostalCode),
          address: smartAddress.trim(),
          addressNumber: smartAddressNumber.trim(),
          province: smartProvince.trim(),
          cardNumber: cardDigits,
          expiryMonth: String(expM).padStart(2, '0'),
          expiryYear: expY.length === 2 ? `20${expY}` : expY,
          ccv: onlyDigits(smartCcv),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        setSmartError(
          d.error ||
            'Não foi possível autorizar a 1ª parcela neste cartão. Revise os dados ou tente outro cartão.'
        );
        return;
      }
      // Limpa dados sensíveis do estado em memória imediatamente após o envio
      setSmartCardNumber('');
      setSmartCcv('');
      await load(false, true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setSmartError('Erro de conexão ao processar a Parcela Inteligente. Tente novamente.');
    } finally {
      setSmartSubmitting(false);
    }
  }

  async function handlePixParcCepChange(raw: string) {
    const formatted = fmtCepInput(raw);
    setPixParcCep(formatted);
    const digits = onlyDigits(formatted);
    if (digits.length === 8) {
      setPixParcCepLoading(true);
      try {
        const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
        const addr = await res.json().catch(() => null);
        if (addr && !addr.erro) {
          if (addr.logradouro) setPixParcStreet(String(addr.logradouro));
          if (addr.bairro) setPixParcNeighborhood(String(addr.bairro));
          if (addr.localidade) setPixParcCity(String(addr.localidade));
          if (addr.uf) setPixParcState(String(addr.uf));
        }
      } catch {
        // Permite preenchimento manual
      } finally {
        setPixParcCepLoading(false);
      }
    }
  }

  async function handlePixParceladoSubmit(e: React.FormEvent) {
    e.preventDefault();
    setPixParcError(null);

    if (pixParcName.trim().length < 3) {
      setPixParcError('Informe seu nome completo para continuar no Pix Parcelado.');
      return;
    }
    const cpfDigits = onlyDigits(pixParcCpf);
    if (!isValidCpfDigits(cpfDigits)) {
      setPixParcError('Informe um CPF válido (11 dígitos) para análise do Pix Parcelado.');
      return;
    }
    if (!pixParcEmail.includes('@')) {
      setPixParcError('Informe um e-mail válido.');
      return;
    }
    if (onlyDigits(pixParcPhone).length < 10) {
      setPixParcError('Informe seu celular/WhatsApp com DDD.');
      return;
    }
    const zipDigits = onlyDigits(pixParcCep);
    if (zipDigits.length !== 8) {
      setPixParcError('Informe seu CEP completo (8 dígitos).');
      return;
    }

    setPixParcSubmitting(true);
    try {
      const res = await fetch(`/api/pagar/${encodeURIComponent(code)}/pay`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          method: 'PIX_PARCELADO',
          payerName: pixParcName.trim(),
          payerCpf: cpfDigits,
          payerEmail: pixParcEmail.trim().toLowerCase(),
          payerPhone: onlyDigits(pixParcPhone),
          billingAddress: {
            zipCode: zipDigits,
            street: pixParcStreet.trim() || undefined,
            number: pixParcNumber.trim() || 'S/N',
            neighborhood: pixParcNeighborhood.trim() || undefined,
            city: pixParcCity.trim() || undefined,
            state: pixParcState.trim() || undefined,
          },
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success || !d.checkoutUrl) {
        setPixParcError(
          d.error || 'Não foi possível iniciar o Pix Parcelado agora. Tente novamente.'
        );
        return;
      }
      window.location.href = String(d.checkoutUrl);
    } catch {
      setPixParcError('Erro de conexão ao iniciar o Pix Parcelado. Tente novamente.');
    } finally {
      setPixParcSubmitting(false);
    }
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

  const isSmartRecurringView = Boolean(
    data.paymentMode === 'SMART_INSTALLMENT' &&
      data.smartRecurringState &&
      ['ACTIVE_RECURRING', 'OVERDUE_RECURRING', 'PAID'].includes(data.status)
  );
  const isPaid = data.status === 'PAID' && !isSmartRecurringView;
  const isClosed = ['CANCELLED', 'EXPIRED', 'REFUNDED', 'CHARGEBACK'].includes(data.status);
  const smartOptionsList: SmartInstallmentOptionSummary[] = Array.isArray(
    data.smartInstallmentOptions
  )
    ? data.smartInstallmentOptions
    : [];
  const selectedSmartOpt: SmartInstallmentOptionSummary | null =
    smartOptionsList.find(o => o.cycles === smartCycles) ||
    smartOptionsList[smartOptionsList.length - 1] ||
    null;
  const smartContractPreviewText = selectedSmartOpt
    ? buildDebtConfessionContractText({
        clinicName: String(data.clinicNome || 'Clínica Parceira'),
        clinicCnpj: data.smartInstallmentTerms?.clinicCnpj || null,
        patientName: smartHolderName.trim() || data.patientFirstName || '[Titular do Cartão]',
        patientCpf: smartHolderCpf || '___.___.___-__',
        descricao: String(data.descricao || 'Tratamento Clínico'),
        cycles: selectedSmartOpt.cycles,
        cycleAmount: selectedSmartOpt.cycleGrossAmount,
        totalAmount: selectedSmartOpt.grossTotalAmount,
        finePercent: Number(data.smartInstallmentTerms?.finePercent ?? 2),
        interestMonthlyPercent: Number(data.smartInstallmentTerms?.interestMonthlyPercent ?? 1),
        firstDueDate: formatIsoDateUtc(new Date()),
      })
    : '';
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
  const activeStep = isPaid || isSmartRecurringView ? 3 : 2;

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
        {/* ── TELA DE COMPROVANTE / CRONOGRAMA DA PARCELA INTELIGENTE ──────── */}
        {isSmartRecurringView ? (
          <div
            style={{
              maxWidth: '720px',
              margin: '12px auto 0',
              background: '#fff',
              borderRadius: '24px',
              border:
                data.status === 'OVERDUE_RECURRING'
                  ? '1px solid #fecaca'
                  : data.status === 'PAID'
                    ? '1px solid #a7f3d0'
                    : '1px solid #c7d2fe',
              overflow: 'hidden',
              boxShadow: '0 20px 50px rgba(30,27,75,0.12)',
              animation: 'bvPopIn 0.35s ease',
            }}
          >
            <div
              style={{
                background:
                  data.status === 'OVERDUE_RECURRING'
                    ? 'linear-gradient(135deg, #991b1b 0%, #dc2626 100%)'
                    : data.status === 'PAID'
                      ? 'linear-gradient(135deg, #065f46 0%, #059669 60%, #10b981 100%)'
                      : 'linear-gradient(135deg, #1e1b4b 0%, #4338ca 60%, #6366f1 100%)',
                color: '#fff',
                padding: '32px 28px',
                textAlign: 'center',
              }}
            >
              <div
                style={{
                  width: 64,
                  height: 64,
                  borderRadius: '99px',
                  background: 'rgba(255,255,255,0.18)',
                  border: '2px solid rgba(255,255,255,0.45)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 14px',
                }}
              >
                {data.status === 'OVERDUE_RECURRING' ? (
                  <AlertTriangle size={34} />
                ) : data.status === 'PAID' ? (
                  <CheckCircle2 size={36} />
                ) : (
                  <Zap size={34} />
                )}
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
                  marginBottom: '8px',
                }}
              >
                {data.status === 'OVERDUE_RECURRING'
                  ? 'PARCELA EM ATRASO — REGULARIZAÇÃO NECESSÁRIA'
                  : data.status === 'PAID'
                    ? 'PARCELA INTELIGENTE QUITADA'
                    : 'PARCELA INTELIGENTE ATIVA — COBRANÇA PROGRAMADA'}
              </div>
              <h1 style={{ margin: '0 0 8px', fontSize: '24px', fontWeight: 900 }}>
                {data.smartRecurringState.cyclesPaid} de {data.smartRecurringState.cyclesTotal} parcelas pagas
              </h1>
              <p style={{ margin: 0, fontSize: '14px', color: 'rgba(255,255,255,0.9)' }}>
                {data.status === 'OVERDUE_RECURRING'
                  ? 'Identificamos uma falha na cobrança mensal do seu cartão. Regularize abaixo para evitar encargos e negativação.'
                  : data.status === 'PAID'
                    ? `Todas as parcelas do seu tratamento na clínica ${data.clinicNome} foram liquidadas com sucesso.`
                    : `Sua cobrança recorrente de ${fmtBrl(data.smartRecurringState.cycleAmount)}/mês sem travar o limite total está ativa em ${data.clinicNome}.`}
              </p>
            </div>

            <div style={{ padding: '26px 28px', display: 'grid', gap: '18px' }}>
              {/* Resumo do Contrato */}
              <div
                style={{
                  background: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: '16px',
                  padding: '16px 18px',
                  display: 'grid',
                  gap: '10px',
                  fontSize: '13.5px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Protocolo</span>
                  <strong style={{ fontFamily: 'monospace' }}>{String(data.code).toUpperCase()}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Clínica</span>
                  <strong>{data.clinicNome}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Procedimento</span>
                  <strong style={{ textAlign: 'right' }}>{data.descricao}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Valor da parcela mensal</span>
                  <strong style={{ color: '#3730a3' }}>
                    {fmtBrl(data.smartRecurringState.cycleAmount)} / mês
                  </strong>
                </div>
                {data.smartRecurringState.nextDueDate && data.status !== 'PAID' && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                    <span style={{ color: '#64748b' }}>Próximo vencimento</span>
                    <strong>{fmtDateBr(data.smartRecurringState.nextDueDate)}</strong>
                  </div>
                )}
                {data.smartRecurringState.contractHash && (
                  <div
                    style={{
                      marginTop: '4px',
                      paddingTop: '10px',
                      borderTop: '1px dashed #cbd5e1',
                      fontSize: '11.5px',
                      color: '#475569',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 700, color: '#1e293b', marginBottom: '3px' }}>
                      <ShieldCheck size={14} color="#4338ca" />
                      Termo Eletrônico de Confissão de Dívida assinado ({data.smartRecurringState.contractVersion || 'v1.0'})
                    </div>
                    <div>Aceito em: {fmtDateTimeBr(data.smartRecurringState.contractAcceptedAt)}</div>
                    <div style={{ fontFamily: 'monospace', wordBreak: 'break-all', marginTop: '2px', color: '#64748b' }}>
                      SHA-256: {data.smartRecurringState.contractHash}
                    </div>
                  </div>
                )}
              </div>

              {/* Cronograma de Ciclos */}
              <div>
                <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Calendar size={14} />
                  Cronograma de parcelas ({data.smartRecurringState.cyclesTotal} ciclos)
                </div>
                <div style={{ display: 'grid', gap: '8px' }}>
                  {(data.smartRecurringState.cycles || []).map((c: any) => {
                    const badge = SMART_CYCLE_BADGE[c.status] || SMART_CYCLE_BADGE.SCHEDULED;
                    return (
                      <div
                        key={c.cycleNumber}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '10px',
                          flexWrap: 'wrap',
                          padding: '10px 14px',
                          borderRadius: '12px',
                          border: `1px solid ${badge.border}`,
                          background: badge.bg,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                          <span style={{ fontWeight: 800, fontSize: '13px', color: '#0f172a' }}>
                            Parcela {c.cycleNumber}/{c.totalCycles}
                          </span>
                          <span style={{ fontSize: '12.5px', color: '#475569' }}>
                            Venc. {fmtDateBr(c.dueDate)}
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                          <strong style={{ fontSize: '13.5px', color: '#0f172a' }}>{fmtBrl(c.amount)}</strong>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: 800,
                              color: badge.color,
                              background: '#fff',
                              border: `1px solid ${badge.border}`,
                              padding: '2px 8px',
                              borderRadius: '99px',
                            }}
                          >
                            {badge.label}
                          </span>
                          {c.invoiceUrl && (
                            <a
                              href={c.invoiceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                padding: '5px 10px',
                                borderRadius: '8px',
                                background: '#dc2626',
                                color: '#fff',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                textDecoration: 'none',
                              }}
                            >
                              Regularizar <ExternalLink size={12} />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="no-print" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => load(true)}
                  style={{
                    flex: '1 1 200px',
                    padding: '12px 16px',
                    borderRadius: '12px',
                    border: '1.5px solid #c7d2fe',
                    background: '#eef2ff',
                    color: '#3730a3',
                    fontSize: '13.5px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px',
                  }}
                >
                  <RefreshCw size={15} />
                  {syncing ? 'Atualizando parcelas…' : 'Atualizar status das parcelas'}
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  style={{
                    flex: '1 1 200px',
                    padding: '12px 16px',
                    borderRadius: '12px',
                    border: '1.5px solid #cbd5e1',
                    background: '#fff',
                    color: '#1e293b',
                    fontSize: '13.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px',
                  }}
                >
                  <Printer size={15} />
                  Imprimir / salvar PDF
                </button>
              </div>
            </div>
          </div>
        ) : isPaid ? (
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

                  {/* Seletor visual: 1 Cartão · 2 Cartões · Parcela Inteligente · Pix Parcelado · PIX */}
                  {(data.transparentPixEnabled ||
                    data.splitPaymentEnabled ||
                    data.smartInstallmentEnabled ||
                    data.pixParceladoEnabled) &&
                    !isCard1Locked && (
                    <div className="bv-method-grid" style={{ marginBottom: '22px' }}>
                      <button
                        type="button"
                        onClick={() => {
                          setPayTab('CARD');
                          setPixError(null);
                          setCardError(null);
                          setSmartError(null);
                          setPixParcError(null);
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

                      {data.smartInstallmentEnabled && selectedSmartOpt && (
                        <button
                          type="button"
                          onClick={() => {
                            setPayTab('SMART_INSTALLMENT');
                            setPixError(null);
                            setCardError(null);
                            setSmartError(null);
                          }}
                          style={{
                            textAlign: 'left',
                            padding: '14px 14px',
                            borderRadius: '14px',
                            border:
                              payTab === 'SMART_INSTALLMENT'
                                ? '2px solid #0284c7'
                                : '1.5px solid #bae6fd',
                            background:
                              payTab === 'SMART_INSTALLMENT'
                                ? 'linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%)'
                                : '#f8fafc',
                            cursor: 'pointer',
                            fontFamily: 'inherit',
                            boxShadow:
                              payTab === 'SMART_INSTALLMENT'
                                ? '0 8px 20px rgba(2,132,199,0.16)'
                                : 'none',
                            transition: 'all 0.16s ease',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', gap: '4px' }}>
                            <span
                              style={{
                                width: 32,
                                height: 32,
                                borderRadius: '10px',
                                background: payTab === 'SMART_INSTALLMENT' ? '#0284c7' : '#e0f2fe',
                                color: payTab === 'SMART_INSTALLMENT' ? '#fff' : '#0369a1',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                              }}
                            >
                              <Zap size={17} />
                            </span>
                            <span
                              style={{
                                fontSize: '10px',
                                fontWeight: 800,
                                color: '#0369a1',
                                background: '#e0f2fe',
                                padding: '2px 7px',
                                borderRadius: '99px',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              Sem travar limite
                            </span>
                          </div>
                          <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a' }}>
                            Parcela Inteligente
                          </div>
                          <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>
                            Até {smartOptionsList[smartOptionsList.length - 1]?.cycles}x de{' '}
                            {fmtBrl(smartOptionsList[smartOptionsList.length - 1]?.cycleGrossAmount)}/mês
                          </div>
                        </button>
                      )}

                      {data.pixParceladoEnabled &&
                        Array.isArray(data.pixParceladoSchedule) &&
                        data.pixParceladoSchedule.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayTab('PIX_PARCELADO');
                              setPixError(null);
                              setCardError(null);
                              setSmartError(null);
                              setPixParcError(null);
                            }}
                            style={{
                              textAlign: 'left',
                              padding: '14px 14px',
                              borderRadius: '14px',
                              border:
                                payTab === 'PIX_PARCELADO'
                                  ? '2px solid #059669'
                                  : '1.5px solid #a7f3d0',
                              background:
                                payTab === 'PIX_PARCELADO'
                                  ? 'linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 100%)'
                                  : '#fff',
                              cursor: 'pointer',
                              fontFamily: 'inherit',
                              boxShadow:
                                payTab === 'PIX_PARCELADO'
                                  ? '0 8px 20px rgba(5,150,105,0.14)'
                                  : 'none',
                              transition: 'all 0.16s ease',
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px', gap: '4px' }}>
                              <span
                                style={{
                                  width: 32,
                                  height: 32,
                                  borderRadius: '10px',
                                  background: payTab === 'PIX_PARCELADO' ? '#059669' : '#ecfdf5',
                                  color: payTab === 'PIX_PARCELADO' ? '#fff' : '#047857',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  flexShrink: 0,
                                }}
                              >
                                <QrCode size={17} />
                              </span>
                              <span
                                style={{
                                  fontSize: '10px',
                                  fontWeight: 800,
                                  color: '#047857',
                                  background: '#d1fae5',
                                  padding: '2px 7px',
                                  borderRadius: '99px',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                Sem cartão · {data.pixParceladoInstallments || 4}x
                              </span>
                            </div>
                            <div style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a' }}>
                              Pix Parcelado
                            </div>
                            <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>
                              {data.pixParceladoSchedule.length}x de{' '}
                              {fmtBrl(data.pixParceladoSchedule[0]?.valor)} quinzenais
                            </div>
                          </button>
                        )}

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

                  {/* ── CONTEÚDO ABA PARCELA INTELIGENTE (SEM OCUPAR LIMITE TOTAL) ── */}
                  {payTab === 'SMART_INSTALLMENT' &&
                    data.smartInstallmentEnabled &&
                    selectedSmartOpt && (
                      <form onSubmit={handleSmartInstallmentSubmit} style={{ display: 'grid', gap: '18px' }}>
                        {/* Explicação transparente */}
                        <div
                          style={{
                            padding: '14px 16px',
                            borderRadius: '14px',
                            background: 'linear-gradient(135deg, #f0f9ff 0%, #eef2ff 100%)',
                            border: '1px solid #bae6fd',
                            color: '#0c4a6e',
                            fontSize: '13px',
                            lineHeight: 1.55,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontWeight: 800, marginBottom: '4px', fontSize: '13.5px' }}>
                            <Zap size={16} color="#0284c7" />
                            Como funciona a Parcela Inteligente
                          </div>
                          <div>
                            Você só precisa ter <strong>{fmtBrl(selectedSmartOpt.cycleGrossAmount)}</strong> de
                            limite livre hoje — o valor total (<strong>{fmtBrl(selectedSmartOpt.grossTotalAmount)}</strong>)
                            não é bloqueado no seu cartão. A cobrança ocorre automaticamente todo mês durante{' '}
                            <strong>{selectedSmartOpt.cycles} meses</strong> e encerra sozinha na última parcela.
                          </div>
                        </div>

                        {smartError && (
                          <div
                            style={{
                              padding: '13px 15px',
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
                              <strong>Não foi possível concluir:</strong> {smartError}
                            </div>
                          </div>
                        )}

                        {/* 1. Escolha das parcelas mensais */}
                        <div>
                          <label
                            htmlFor="smart-cycles-select"
                            style={{ display: 'block', fontSize: '12.5px', fontWeight: 800, color: '#1e293b', marginBottom: '6px' }}
                          >
                            1. Escolha a quantidade de parcelas mensais
                          </label>
                          <select
                            id="smart-cycles-select"
                            value={selectedSmartOpt.cycles}
                            onChange={e => setSmartCycles(Number(e.target.value))}
                            style={{
                              width: '100%',
                              padding: '12px 14px',
                              borderRadius: '11px',
                              border: '1.5px solid #0284c7',
                              background: '#fff',
                              fontSize: '14.5px',
                              fontWeight: 800,
                              color: '#0f172a',
                              fontFamily: 'inherit',
                            }}
                          >
                            {smartOptionsList.map(opt => (
                              <option key={opt.cycles} value={opt.cycles}>
                                {opt.cycles}x mensais de {fmtBrl(opt.cycleGrossAmount)} (Total: {fmtBrl(opt.grossTotalAmount)})
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* 2. Dados do Titular e Endereço */}
                        <div style={{ display: 'grid', gap: '11px' }}>
                          <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#1e293b' }}>
                            2. Dados do titular do cartão e contrato
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Nome completo (como no cartão) *
                              </label>
                              <input
                                type="text"
                                required
                                value={smartHolderName}
                                onChange={e => setSmartHolderName(e.target.value)}
                                placeholder="Ex.: Maria Aparecida Silva"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '13.5px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                CPF do titular *{' '}
                                {onlyDigits(smartHolderCpf).length === 11 && (
                                  <span style={{ color: isValidCpfDigits(smartHolderCpf) ? '#047857' : '#dc2626', fontWeight: 800 }}>
                                    {isValidCpfDigits(smartHolderCpf) ? '✓ válido' : '✗ inválido'}
                                  </span>
                                )}
                              </label>
                              <input
                                type="text"
                                inputMode="numeric"
                                required
                                value={smartHolderCpf}
                                onChange={e => setSmartHolderCpf(fmtCpfInput(e.target.value))}
                                placeholder="000.000.000-00"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '13.5px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                E-mail para comprovantes *
                              </label>
                              <input
                                type="email"
                                required
                                value={smartHolderEmail}
                                onChange={e => setSmartHolderEmail(e.target.value)}
                                placeholder="voce@email.com"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '13.5px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                WhatsApp / Celular *
                              </label>
                              <input
                                type="tel"
                                inputMode="tel"
                                required
                                value={smartHolderPhone}
                                onChange={e => setSmartHolderPhone(fmtPhoneInput(e.target.value))}
                                placeholder="(11) 99999-9999"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '13.5px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: '135px 1fr 95px', gap: '10px' }}>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                CEP * {smartCepLoading && <span style={{ color: '#0284c7' }}>…</span>}
                              </label>
                              <input
                                type="text"
                                inputMode="numeric"
                                required
                                value={smartPostalCode}
                                onChange={e => handleSmartCepChange(e.target.value)}
                                placeholder="00000-000"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '13.5px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Endereço (rua/av.)
                              </label>
                              <input
                                type="text"
                                value={smartAddress}
                                onChange={e => setSmartAddress(e.target.value)}
                                placeholder="Rua das Flores"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '13.5px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Nº *
                              </label>
                              <input
                                type="text"
                                required
                                value={smartAddressNumber}
                                onChange={e => setSmartAddressNumber(e.target.value)}
                                placeholder="123"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  fontSize: '13.5px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                          </div>

                          <div>
                            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                              Bairro
                            </label>
                            <input
                              type="text"
                              value={smartProvince}
                              onChange={e => setSmartProvince(e.target.value)}
                              placeholder="Centro"
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                borderRadius: '10px',
                                border: '1px solid #cbd5e1',
                                fontSize: '13.5px',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                          </div>
                        </div>

                        {/* 3. Dados do Cartão */}
                        <div
                          style={{
                            padding: '15px 16px',
                            borderRadius: '14px',
                            background: '#f8fafc',
                            border: '1px solid #e2e8f0',
                            display: 'grid',
                            gap: '10px',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                            <span style={{ fontSize: '12.5px', fontWeight: 800, color: '#1e293b' }}>
                              3. Dados do cartão de crédito
                            </span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: 700, color: '#047857' }}>
                              <Lock size={12} /> Criptografado · Nunca armazenamos número ou CVV
                            </span>
                          </div>

                          <div>
                            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                              Número do cartão *
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              autoComplete="cc-number"
                              required
                              value={smartCardNumber}
                              onChange={e => setSmartCardNumber(fmtCardNumberInput(e.target.value))}
                              placeholder="0000 0000 0000 0000"
                              style={{
                                width: '100%',
                                padding: '11px 12px',
                                borderRadius: '10px',
                                border: '1px solid #cbd5e1',
                                background: '#fff',
                                fontSize: '15px',
                                fontWeight: 700,
                                letterSpacing: '0.04em',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                          </div>

                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Mês (MM) *
                              </label>
                              <input
                                type="text"
                                inputMode="numeric"
                                autoComplete="cc-exp-month"
                                required
                                maxLength={2}
                                value={smartExpiryMonth}
                                onChange={e => setSmartExpiryMonth(onlyDigits(e.target.value).slice(0, 2))}
                                placeholder="08"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  background: '#fff',
                                  fontSize: '14px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                Ano (AAAA) *
                              </label>
                              <input
                                type="text"
                                inputMode="numeric"
                                autoComplete="cc-exp-year"
                                required
                                maxLength={4}
                                value={smartExpiryYear}
                                onChange={e => setSmartExpiryYear(onlyDigits(e.target.value).slice(0, 4))}
                                placeholder="2029"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  background: '#fff',
                                  fontSize: '14px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                            <div>
                              <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                                CVV *
                              </label>
                              <input
                                type="password"
                                inputMode="numeric"
                                autoComplete="cc-csc"
                                required
                                maxLength={4}
                                value={smartCcv}
                                onChange={e => setSmartCcv(onlyDigits(e.target.value).slice(0, 4))}
                                placeholder="123"
                                style={{
                                  width: '100%',
                                  padding: '10px 12px',
                                  borderRadius: '10px',
                                  border: '1px solid #cbd5e1',
                                  background: '#fff',
                                  fontSize: '14px',
                                  boxSizing: 'border-box',
                                  fontFamily: 'inherit',
                                }}
                              />
                            </div>
                          </div>
                        </div>

                        {/* 4. Termo Eletrônico de Confissão de Dívida */}
                        <div
                          style={{
                            padding: '15px 16px',
                            borderRadius: '14px',
                            background: '#fffbeb',
                            border: '1px solid #fde68a',
                            display: 'grid',
                            gap: '10px',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontSize: '12.5px', fontWeight: 800, color: '#92400e' }}>
                              <FileText size={15} />
                              4. Termo Eletrônico de Confissão de Dívida ({data.smartInstallmentTerms?.version || 'v1.0'})
                            </div>
                            <button
                              type="button"
                              onClick={() => setSmartContractExpanded(v => !v)}
                              style={{
                                border: '1px solid #f59e0b',
                                background: '#fff',
                                color: '#92400e',
                                borderRadius: '8px',
                                padding: '4px 10px',
                                fontSize: '11.5px',
                                fontWeight: 800,
                                cursor: 'pointer',
                                fontFamily: 'inherit',
                              }}
                            >
                              {smartContractExpanded ? 'Ocultar texto integral' : 'Ler contrato completo'}
                            </button>
                          </div>

                          <div style={{ fontSize: '12px', color: '#78350f', lineHeight: 1.55 }}>
                            • Confissão de dívida no total de <strong>{fmtBrl(selectedSmartOpt.grossTotalAmount)}</strong> em{' '}
                            <strong>{selectedSmartOpt.cycles}x mensais de {fmtBrl(selectedSmartOpt.cycleGrossAmount)}</strong>.<br />
                            • O bloqueio ou cancelamento do cartão junto ao banco emissor <strong>não extingue</strong> o saldo devedor.<br />
                            • Atraso sujeito a multa de{' '}
                            <strong>{Number(data.smartInstallmentTerms?.finePercent ?? 2).toFixed(2).replace('.', ',')}%</strong> + juros de{' '}
                            <strong>{Number(data.smartInstallmentTerms?.interestMonthlyPercent ?? 1).toFixed(2).replace('.', ',')}% a.m.</strong>
                            {data.smartInstallmentTerms?.dunningEnabled !== false &&
                              ', cobrança substitutiva por PIX/Boleto e negativação no Serasa/SPC após notificação prévia.'}
                          </div>

                          {smartContractExpanded && (
                            <pre
                              style={{
                                margin: 0,
                                padding: '12px',
                                borderRadius: '10px',
                                background: '#fff',
                                border: '1px solid #fde68a',
                                fontSize: '11.5px',
                                lineHeight: 1.55,
                                color: '#1e293b',
                                whiteSpace: 'pre-wrap',
                                fontFamily: 'Inter, system-ui, sans-serif',
                                maxHeight: '240px',
                                overflowY: 'auto',
                              }}
                            >
                              {smartContractPreviewText}
                            </pre>
                          )}

                          <label
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: '10px',
                              cursor: 'pointer',
                              fontSize: '12.5px',
                              fontWeight: 700,
                              color: '#1e293b',
                              lineHeight: 1.45,
                              background: '#fff',
                              padding: '10px 12px',
                              borderRadius: '10px',
                              border: smartContractAccepted ? '1.5px solid #059669' : '1px solid #fcd34d',
                            }}
                          >
                            <input
                              type="checkbox"
                              checked={smartContractAccepted}
                              onChange={e => setSmartContractAccepted(e.target.checked)}
                              style={{ width: 18, height: 18, marginTop: '2px', flexShrink: 0, accentColor: '#0284c7' }}
                            />
                            <span>
                              Li e aceito eletronicamente o Termo de Confissão de Dívida (com registro de CPF, IP,
                              data/hora e hash SHA-256) e autorizo a cobrança mensal recorrente de{' '}
                              <strong>
                                {selectedSmartOpt.cycles}x de {fmtBrl(selectedSmartOpt.cycleGrossAmount)}
                              </strong>
                              .
                            </span>
                          </label>
                        </div>

                        <button
                          type="submit"
                          disabled={smartSubmitting || !smartContractAccepted}
                          style={{
                            width: '100%',
                            padding: '16px 20px',
                            borderRadius: '14px',
                            border: 'none',
                            background:
                              smartSubmitting || !smartContractAccepted
                                ? '#94a3b8'
                                : 'linear-gradient(135deg, #0284c7 0%, #1d4ed8 100%)',
                            color: '#fff',
                            fontSize: '15.5px',
                            fontWeight: 900,
                            cursor: smartSubmitting || !smartContractAccepted ? 'not-allowed' : 'pointer',
                            fontFamily: 'inherit',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            boxShadow:
                              smartSubmitting || !smartContractAccepted
                                ? 'none'
                                : '0 10px 26px rgba(2,132,199,0.32)',
                          }}
                        >
                          <Zap size={18} />
                          {smartSubmitting
                            ? 'Processando 1ª parcela e registrando contrato…'
                            : `Autorizar Parcela Inteligente · 1ª de ${fmtBrl(selectedSmartOpt.cycleGrossAmount)}`}
                        </button>
                      </form>
                    )}

                  {/* ── CONTEÚDO ABA PIX PARCELADO (4x QUINZENAIS — WHITE-LABEL) ── */}
                  {payTab === 'PIX_PARCELADO' &&
                    data.pixParceladoEnabled &&
                    Array.isArray(data.pixParceladoSchedule) &&
                    data.pixParceladoSchedule.length > 0 && (
                      <form onSubmit={handlePixParceladoSubmit} style={{ display: 'grid', gap: '16px' }}>
                        <div
                          style={{
                            padding: '14px 16px',
                            borderRadius: '14px',
                            background: 'linear-gradient(135deg, #ecfdf5 0%, #f0fdf4 100%)',
                            border: '1px solid #a7f3d0',
                            color: '#065f46',
                            fontSize: '13px',
                            lineHeight: 1.55,
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontWeight: 800, marginBottom: '4px', fontSize: '13.5px' }}>
                            <QrCode size={16} color="#059669" />
                            Pix Parcelado em {data.pixParceladoSchedule.length}x quinzenais sem cartão
                          </div>
                          <div>
                            Você paga apenas a 1ª parcela de{' '}
                            <strong>{fmtBrl(data.pixParceladoSchedule[0]?.valor)}</strong> hoje via Pix e as
                            demais parcelas a cada 15 dias — sem comprometer limite de cartão de crédito.
                          </div>
                        </div>

                        {pixParcError && (
                          <div
                            style={{
                              padding: '12px 14px',
                              borderRadius: '12px',
                              background: '#fef2f2',
                              border: '1px solid #fecaca',
                              color: '#991b1b',
                              fontSize: '13px',
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: '8px',
                            }}
                          >
                            <AlertTriangle size={17} style={{ flexShrink: 0, marginTop: '2px' }} />
                            <div>{pixParcError}</div>
                          </div>
                        )}

                        <div style={{ display: 'grid', gap: '7px' }}>
                          {data.pixParceladoSchedule.map((item: any) => (
                            <div
                              key={item.numero}
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                padding: '9px 13px',
                                borderRadius: '10px',
                                background: item.numero === 1 ? '#ecfdf5' : '#f8fafc',
                                border: `1px solid ${item.numero === 1 ? '#a7f3d0' : '#e2e8f0'}`,
                                fontSize: '13px',
                              }}
                            >
                              <span style={{ fontWeight: 600, color: '#334155' }}>
                                {item.numero}ª parcela · {item.rotulo}
                              </span>
                              <strong style={{ color: item.numero === 1 ? '#047857' : '#0f172a' }}>
                                {fmtBrl(item.valor)}
                              </strong>
                            </div>
                          ))}
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                          <div>
                            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                              Nome completo *
                            </label>
                            <input
                              type="text"
                              required
                              value={pixParcName}
                              onChange={e => setPixParcName(e.target.value)}
                              placeholder="Seu nome completo"
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                borderRadius: '10px',
                                border: '1px solid #cbd5e1',
                                fontSize: '13.5px',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                          </div>
                          <div>
                            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                              CPF *
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              required
                              value={pixParcCpf}
                              onChange={e => setPixParcCpf(fmtCpfInput(e.target.value))}
                              placeholder="000.000.000-00"
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                borderRadius: '10px',
                                border: '1px solid #cbd5e1',
                                fontSize: '13.5px',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                          </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                          <div>
                            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                              Celular / WhatsApp *
                            </label>
                            <input
                              type="tel"
                              required
                              value={pixParcPhone}
                              onChange={e => setPixParcPhone(fmtPhoneInput(e.target.value))}
                              placeholder="(11) 99999-9999"
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                borderRadius: '10px',
                                border: '1px solid #cbd5e1',
                                fontSize: '13.5px',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                          </div>
                          <div>
                            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                              E-mail *
                            </label>
                            <input
                              type="email"
                              required
                              value={pixParcEmail}
                              onChange={e => setPixParcEmail(e.target.value)}
                              placeholder="voce@email.com"
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                borderRadius: '10px',
                                border: '1px solid #cbd5e1',
                                fontSize: '13.5px',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                          </div>
                        </div>

                        <div style={{ display: 'grid', gridTemplateColumns: '135px 1fr 90px', gap: '10px' }}>
                          <div>
                            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                              CEP * {pixParcCepLoading && <span style={{ color: '#059669' }}>…</span>}
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              required
                              value={pixParcCep}
                              onChange={e => handlePixParcCepChange(e.target.value)}
                              placeholder="00000-000"
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                borderRadius: '10px',
                                border: '1px solid #cbd5e1',
                                fontSize: '13.5px',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                          </div>
                          <div>
                            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                              Endereço
                            </label>
                            <input
                              type="text"
                              value={pixParcStreet}
                              onChange={e => setPixParcStreet(e.target.value)}
                              placeholder="Rua / Avenida"
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                borderRadius: '10px',
                                border: '1px solid #cbd5e1',
                                fontSize: '13.5px',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                          </div>
                          <div>
                            <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                              Nº
                            </label>
                            <input
                              type="text"
                              value={pixParcNumber}
                              onChange={e => setPixParcNumber(e.target.value)}
                              placeholder="123"
                              style={{
                                width: '100%',
                                padding: '10px 12px',
                                borderRadius: '10px',
                                border: '1px solid #cbd5e1',
                                fontSize: '13.5px',
                                boxSizing: 'border-box',
                                fontFamily: 'inherit',
                              }}
                            />
                          </div>
                        </div>

                        <button
                          type="submit"
                          disabled={pixParcSubmitting}
                          style={{
                            width: '100%',
                            padding: '16px 20px',
                            borderRadius: '14px',
                            border: 'none',
                            background: pixParcSubmitting
                              ? '#94a3b8'
                              : 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                            color: '#fff',
                            fontSize: '15.5px',
                            fontWeight: 900,
                            cursor: pixParcSubmitting ? 'not-allowed' : 'pointer',
                            fontFamily: 'inherit',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            boxShadow: pixParcSubmitting ? 'none' : '0 10px 24px rgba(5,150,105,0.28)',
                          }}
                        >
                          <QrCode size={18} />
                          {pixParcSubmitting
                            ? 'Preparando seu Pix Parcelado…'
                            : `Continuar com Pix Parcelado · 1ª de ${fmtBrl(data.pixParceladoSchedule[0]?.valor)}`}
                          {!pixParcSubmitting && <ArrowRight size={17} />}
                        </button>
                      </form>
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
                    {payTab === 'PIX_PARCELADO' &&
                    data.pixParceladoEnabled &&
                    Array.isArray(data.pixParceladoSchedule) &&
                    data.pixParceladoSchedule.length > 0 ? (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                          <span style={{ color: '#047857', fontWeight: 700 }}>Entrada hoje (via Pix)</span>
                          <span style={{ fontSize: '25px', fontWeight: 900, color: '#047857' }}>
                            {fmtBrl(data.pixParceladoSchedule[0]?.valor)}
                          </span>
                        </div>
                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: '10px',
                            background: '#ecfdf5',
                            border: '1px solid #a7f3d0',
                            fontSize: '12px',
                            color: '#065f46',
                            lineHeight: 1.45,
                          }}
                        >
                          <strong>Pix Parcelado:</strong> {data.pixParceladoSchedule.length}x quinzenais sem precisar de cartão de crédito.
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
                          <span style={{ fontWeight: 700, color: '#475569' }}>Total no Pix Parcelado</span>
                          <strong style={{ fontSize: '18px', fontWeight: 900, color: '#1c1d4c' }}>
                            {fmtBrl(data.pixParceladoAmount || netAmountNum)}
                          </strong>
                        </div>
                      </>
                    ) : payTab === 'SMART_INSTALLMENT' && data.smartInstallmentEnabled && selectedSmartOpt ? (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                          <span style={{ color: '#0369a1', fontWeight: 700 }}>Parcela mensal (hoje)</span>
                          <span style={{ fontSize: '25px', fontWeight: 900, color: '#0284c7' }}>
                            {fmtBrl(selectedSmartOpt.cycleGrossAmount)}
                          </span>
                        </div>
                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: '10px',
                            background: '#f0f9ff',
                            border: '1px solid #bae6fd',
                            fontSize: '12px',
                            color: '#0c4a6e',
                            lineHeight: 1.45,
                          }}
                        >
                          <strong>Limite ocupado no cartão:</strong> apenas{' '}
                          <strong>{fmtBrl(selectedSmartOpt.cycleGrossAmount)}/mês</strong> (não ocupa os{' '}
                          {fmtBrl(selectedSmartOpt.grossTotalAmount)} totais).
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', fontSize: '13px' }}>
                          <span style={{ color: '#64748b' }}>Plano selecionado</span>
                          <strong>{selectedSmartOpt.cycles}x mensais automáticas</strong>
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
                          <span style={{ fontWeight: 700, color: '#475569' }}>Total do contrato</span>
                          <strong style={{ fontSize: '18px', fontWeight: 900, color: '#1c1d4c' }}>
                            {fmtBrl(selectedSmartOpt.grossTotalAmount)}
                          </strong>
                        </div>
                      </>
                    ) : payTab === 'TWO_CARDS' && data.splitPaymentEnabled ? (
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
