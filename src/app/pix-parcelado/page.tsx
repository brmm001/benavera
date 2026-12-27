'use client';
// src/app/pix-parcelado/page.tsx
// Painel das clínicas — Modalidade Pix Parcelado (100% white-label Benavera, sem citar provedor externo)

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Lock,
  MessageCircle,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { formatCpfCnpj, formatPhoneBR } from '@/lib/financing-fields';
import {
  PIX_PARCELADO_STATUS_META,
  calculateBiweeklyInstallmentsPreview,
  type PixParceladoOrderDTO,
  type PixParceladoStatus,
} from '@/lib/pix-parcelado/types';

function fmtBrl(v: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    Number(v || 0)
  );
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parseMoney(str: string): number {
  return parseFloat(str.replace(/[R$\s.]/g, '').replace(',', '.')) || 0;
}

function newClientIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `bv_pixpg_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `bv_pixpg_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
}

export default function PixParceladoClinicPage() {
  const [loading, setLoading] = useState(true);
  const [orders, setOrders] = useState<PixParceladoOrderDTO[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [config, setConfig] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  // Formulário de geração de cobrança
  const [amountStr, setAmountStr] = useState('');
  const [patientName, setPatientName] = useState('');
  const [patientPhone, setPatientPhone] = useState('');
  const [patientEmail, setPatientEmail] = useState('');
  const [patientCpf, setPatientCpf] = useState('');
  const [patientCep, setPatientCep] = useState('');
  const [patientStreet, setPatientStreet] = useState('');
  const [patientNumber, setPatientNumber] = useState('');
  const [patientNeighborhood, setPatientNeighborhood] = useState('');
  const [patientCity, setPatientCity] = useState('');
  const [patientState, setPatientState] = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  const [internalReference, setInternalReference] = useState('');
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<PixParceladoOrderDTO | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const idempotencyKeyRef = useRef<string>(newClientIdempotencyKey());

  const loadData = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/pix-parcelado', { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(d.error || 'Erro ao carregar operações de Pix Parcelado.');
      } else {
        setOrders(d.orders || []);
        setStats(d.stats || null);
        setConfig(d.config || null);
      }
    } catch {
      setLoadError('Erro de conexão ao carregar Pix Parcelado.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Reinicia chave de idempotência quando o usuário altera o valor ou paciente
  useEffect(() => {
    idempotencyKeyRef.current = newClientIdempotencyKey();
  }, [amountStr, patientName, patientCpf, patientCep, internalReference]);

  async function handleCepChange(raw: string) {
    const digits = raw.replace(/\D/g, '').slice(0, 8);
    const formatted = digits.length > 5 ? `${digits.slice(0, 5)}-${digits.slice(5)}` : digits;
    setPatientCep(formatted);
    if (digits.length === 8) {
      setCepLoading(true);
      try {
        const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
        const addr = await res.json().catch(() => null);
        if (addr && !addr.erro) {
          if (addr.logradouro) setPatientStreet(String(addr.logradouro));
          if (addr.bairro) setPatientNeighborhood(String(addr.bairro));
          if (addr.localidade) setPatientCity(String(addr.localidade));
          if (addr.uf) setPatientState(String(addr.uf));
        }
      } catch {
        // Permite preenchimento manual se ViaCEP oscilar
      } finally {
        setCepLoading(false);
      }
    }
  }

  const amountNum = parseMoney(amountStr);
  const installmentsSchedule = useMemo(
    () => calculateBiweeklyInstallmentsPreview(amountNum, Number(config?.maxInstallments || 4)),
    [amountNum, config?.maxInstallments]
  );

  const isEnabledForClinic = Boolean(config?.available);
  const isSandbox = config?.environment !== 'production';

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setCreatedOrder(null);

    if (!isEnabledForClinic) {
      setFormError(config?.reason || 'Modalidade Pix Parcelado ainda não liberada para emissão.');
      return;
    }
    if (patientName.trim().length < 3) {
      setFormError('Informe o nome completo do paciente.');
      return;
    }
    if (patientCpf.replace(/\D/g, '').length !== 11) {
      setFormError('Informe o CPF completo do paciente (11 dígitos) para análise de aprovação.');
      return;
    }
    if (patientPhone.replace(/\D/g, '').length < 10) {
      setFormError('Informe o WhatsApp/celular do paciente com DDD.');
      return;
    }
    if (!patientEmail.includes('@')) {
      setFormError('Informe o e-mail real do paciente.');
      return;
    }
    if (patientCep.replace(/\D/g, '').length !== 8) {
      setFormError('Informe o CEP completo do paciente (8 dígitos) para validação cadastral.');
      return;
    }
    const minVal = Number(config?.minAmount ?? 50);
    const maxVal = Number(config?.maxAmount ?? 15000);
    if (amountNum < minVal || amountNum > maxVal) {
      setFormError(`Informe um valor entre ${fmtBrl(minVal)} e ${fmtBrl(maxVal)}.`);
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/pix-parcelado', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKeyRef.current,
        },
        body: JSON.stringify({
          amount: amountNum,
          patientName: patientName.trim(),
          patientPhone: patientPhone.trim(),
          patientEmail: patientEmail.trim(),
          patientCpf: patientCpf.trim(),
          billingAddress: {
            zipCode: patientCep.replace(/\D/g, ''),
            street: patientStreet.trim() || undefined,
            number: patientNumber.trim() || 'S/N',
            neighborhood: patientNeighborhood.trim() || undefined,
            city: patientCity.trim() || undefined,
            state: patientState.trim() || undefined,
          },
          internalReference: internalReference.trim() || undefined,
          installmentsPlan: Number(config?.maxInstallments || 4),
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(d.error || 'Não foi possível gerar a cobrança de Pix Parcelado.');
      } else {
        setCreatedOrder(d.order || null);
        setAmountStr('');
        setPatientName('');
        setPatientPhone('');
        setPatientEmail('');
        setPatientCpf('');
        setPatientCep('');
        setPatientStreet('');
        setPatientNumber('');
        setPatientNeighborhood('');
        setPatientCity('');
        setPatientState('');
        setInternalReference('');
        idempotencyKeyRef.current = newClientIdempotencyKey();
        await loadData();
      }
    } catch {
      setFormError('Erro de conexão ao comunicar com o servidor.');
    } finally {
      setCreating(false);
    }
  }

  async function handleOrderAction(orderId: string, action: 'sync' | 'cancel' | 'refund') {
    if (action === 'refund') {
      const ok = window.confirm(
        'Confirma o estorno total deste Pix Parcelado? Esta ação será processada imediatamente na API.'
      );
      if (!ok) return;
    }
    setBusyId(orderId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/pix-parcelado/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Falha ao atualizar operação.' });
      } else {
        setFeedback({
          kind: 'ok',
          text:
            action === 'sync'
              ? `Status verificado no servidor: ${PIX_PARCELADO_STATUS_META[(d.order?.status || 'PENDING') as PixParceladoStatus]?.label || d.order?.status}`
              : action === 'refund'
                ? 'Estorno processado com sucesso.'
                : 'Cobrança cancelada com sucesso.',
        });
        await loadData();
      }
    } finally {
      setBusyId(null);
    }
  }

  function handleCopy(id: string, url: string) {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2200);
  }

  const filteredOrders = useMemo(() => {
    if (statusFilter === 'ALL') return orders;
    if (statusFilter === 'PENDING') {
      return orders.filter(o => o.status === 'PENDING' || o.status === 'AUTHORIZED');
    }
    if (statusFilter === 'CANCELLED') {
      return orders.filter(
        o => o.status === 'CANCELLED' || o.status === 'DECLINED' || o.status === 'EXPIRED'
      );
    }
    return orders.filter(o => o.status === statusFilter);
  }, [orders, statusFilter]);

  return (
    <div style={{ padding: '28px 28px 60px', maxWidth: '1160px', margin: '0 auto' }}>
      {/* Cabeçalho */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          justifyContent: 'space-between',
          gap: '16px',
          flexWrap: 'wrap',
          marginBottom: '22px',
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <div
              style={{
                width: 38,
                height: 38,
                borderRadius: '11px',
                background: 'linear-gradient(135deg, #059669 0%, #4040ca 100%)',
                color: '#fff',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <QrCode size={20} />
            </div>
            <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: '#1c1d4c', letterSpacing: '-0.02em' }}>
              Pix Parcelado
            </h1>
            {!loading && (
              <span
                style={{
                  fontSize: '11.5px',
                  fontWeight: 800,
                  padding: '4px 10px',
                  borderRadius: '99px',
                  background: !isEnabledForClinic
                    ? '#f1f5f9'
                    : isSandbox
                      ? '#eef2ff'
                      : '#ecfdf5',
                  color: !isEnabledForClinic
                    ? '#475569'
                    : isSandbox
                      ? '#4338ca'
                      : '#047857',
                  border: `1px solid ${
                    !isEnabledForClinic ? '#cbd5e1' : isSandbox ? '#c7d2fe' : '#a7f3d0'
                  }`,
                }}
              >
                {!isEnabledForClinic
                  ? '🔒 Aguardando liberação'
                  : isSandbox
                    ? '🧪 Ambiente de Testes'
                    : '✓ Ativo'}
              </span>
            )}
          </div>
          <p style={{ margin: '6px 0 0', fontSize: '13.5px', color: '#64748b' }}>
            Ofereça parcelamento via Pix em até {config?.maxInstallments || 4}x quinzenais sem precisar
            de cartão de crédito — rápido, digital e sem burocracia para o paciente.
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          style={{
            padding: '9px 14px',
            borderRadius: '10px',
            border: '1px solid #cbd5e1',
            background: '#fff',
            color: '#334155',
            fontSize: '13px',
            fontWeight: 700,
            cursor: 'pointer',
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            fontFamily: 'inherit',
          }}
        >
          <RefreshCw size={14} /> Atualizar
        </button>
      </div>

      {/* Banner de bloqueio inicial */}
      {!loading && !isEnabledForClinic && (
        <div
          style={{
            marginBottom: '22px',
            padding: '18px 20px',
            borderRadius: '14px',
            background: 'linear-gradient(135deg, #f8fafc 0%, #eef2ff 100%)',
            border: '1.5px solid #c7d2fe',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '14px',
          }}
        >
          <div
            style={{
              width: 38,
              height: 38,
              borderRadius: '10px',
              background: '#e0e7ff',
              color: '#3730a3',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <Lock size={19} />
          </div>
          <div>
            <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#1c1d4c', marginBottom: '4px' }}>
              Modalidade Pix Parcelado aguardando liberação para sua clínica
            </div>
            <div style={{ fontSize: '13px', color: '#475569', lineHeight: 1.55 }}>
              {config?.reason ||
                'Esta modalidade está em ativação controlada. Solicite a liberação ao suporte Benavera para começar a emitir links.'}
            </div>
          </div>
        </div>
      )}

      {loadError && (
        <div
          style={{
            marginBottom: '18px',
            padding: '12px 16px',
            borderRadius: '10px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            fontSize: '13px',
            fontWeight: 600,
          }}
        >
          {loadError}
        </div>
      )}

      {feedback && (
        <div
          style={{
            marginBottom: '18px',
            padding: '12px 16px',
            borderRadius: '10px',
            background: feedback.kind === 'ok' ? '#ecfdf5' : '#fef2f2',
            border: `1px solid ${feedback.kind === 'ok' ? '#a7f3d0' : '#fecaca'}`,
            color: feedback.kind === 'ok' ? '#065f46' : '#991b1b',
            fontSize: '13px',
            fontWeight: 700,
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* KPIs */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
          gap: '14px',
          marginBottom: '24px',
        }}
      >
        {[
          {
            label: 'Confirmado / Pago',
            value: fmtBrl(stats?.volumePaid || 0),
            sub: `${stats?.paid || 0} cobrança(s) confirmada(s)`,
            accent: '#047857',
          },
          {
            label: 'Aguardando Pagamento',
            value: fmtBrl(stats?.volumePending || 0),
            sub: `${stats?.pending || 0} link(s) em aberto`,
            accent: '#b45309',
          },
          {
            label: 'Total de Cobranças',
            value: String(stats?.total || 0),
            sub: `${stats?.refunded || 0} reembolsada(s) · ${stats?.cancelledOrDeclined || 0} cancelada(s)`,
            accent: '#1c1d4c',
          },
        ].map(card => (
          <div
            key={card.label}
            style={{
              background: '#fff',
              borderRadius: '14px',
              border: '1px solid #e2e8f0',
              padding: '16px 18px',
            }}
          >
            <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
              {card.label}
            </div>
            <div style={{ fontSize: '23px', fontWeight: 900, color: card.accent, marginTop: '4px' }}>
              {card.value}
            </div>
            <div style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>{card.sub}</div>
          </div>
        ))}
      </div>

      {/* Formulário + Prévia */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '20px',
          marginBottom: '26px',
          alignItems: 'start',
        }}
      >
        <form
          onSubmit={handleCreate}
          style={{
            background: '#fff',
            borderRadius: '16px',
            border: '1px solid #e2e8f0',
            padding: '22px',
            opacity: isEnabledForClinic ? 1 : 0.72,
          }}
        >
          <h2 style={{ margin: '0 0 4px', fontSize: '16.5px', fontWeight: 800, color: '#1c1d4c' }}>
            Gerar cobrança Pix Parcelado
          </h2>
          <p style={{ margin: '0 0 16px', fontSize: '12.5px', color: '#64748b' }}>
            Informe o valor do tratamento para gerar um link exclusivo de pagamento via Pix Parcelado.
          </p>

          {formError && (
            <div
              style={{
                marginBottom: '14px',
                padding: '10px 12px',
                borderRadius: '10px',
                background: '#fef2f2',
                border: '1px solid #fecaca',
                color: '#991b1b',
                fontSize: '12.5px',
                fontWeight: 600,
              }}
            >
              {formError}
            </div>
          )}

          <div style={{ display: 'grid', gap: '12px' }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Valor do tratamento (R$) *
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  disabled={!isEnabledForClinic || creating}
                  value={amountStr}
                  onChange={e => setAmountStr(e.target.value)}
                  placeholder="Ex.: 1.200,00"
                  required
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    border: '1px solid #cbd5e1',
                    fontSize: '14.5px',
                    fontWeight: 800,
                    boxSizing: 'border-box',
                    fontFamily: 'inherit',
                  }}
                />
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Nome completo do paciente *
                </label>
                <input
                  type="text"
                  disabled={!isEnabledForClinic || creating}
                  value={patientName}
                  onChange={e => setPatientName(e.target.value)}
                  placeholder="Nome do paciente"
                  required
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

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  WhatsApp do paciente *
                </label>
                <input
                  type="tel"
                  required
                  disabled={!isEnabledForClinic || creating}
                  value={patientPhone}
                  onChange={e => setPatientPhone(formatPhoneBR(e.target.value))}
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
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  E-mail real do paciente *
                </label>
                <input
                  type="email"
                  required
                  disabled={!isEnabledForClinic || creating}
                  value={patientEmail}
                  onChange={e => setPatientEmail(e.target.value)}
                  placeholder="paciente@email.com"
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

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  CPF do paciente *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  disabled={!isEnabledForClinic || creating}
                  value={patientCpf}
                  onChange={e => setPatientCpf(formatCpfCnpj(e.target.value))}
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

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  CEP do paciente * {cepLoading && <span style={{ color: '#4040ca' }}>…</span>}
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  disabled={!isEnabledForClinic || creating}
                  value={patientCep}
                  onChange={e => handleCepChange(e.target.value)}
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
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1.4fr 0.6fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Endereço (preenchido pelo CEP)
                </label>
                <input
                  type="text"
                  disabled={!isEnabledForClinic || creating}
                  value={patientStreet}
                  onChange={e => setPatientStreet(e.target.value)}
                  placeholder="Rua / Av."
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
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Número
                </label>
                <input
                  type="text"
                  disabled={!isEnabledForClinic || creating}
                  value={patientNumber}
                  onChange={e => setPatientNumber(e.target.value)}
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
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                  Referência interna (opcional)
                </label>
                <input
                  type="text"
                  disabled={!isEnabledForClinic || creating}
                  value={internalReference}
                  onChange={e => setInternalReference(e.target.value)}
                  placeholder="Ex.: Orçamento #1042"
                  maxLength={120}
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

            <div
              style={{
                padding: '10px 12px',
                borderRadius: '10px',
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                fontSize: '11.5px',
                color: '#475569',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
              }}
            >
              <ShieldCheck size={15} color="#4040ca" style={{ flexShrink: 0 }} />
              <span>
                <strong>LGPD:</strong> nenhum dado clínico ou prontuário é transmitido no link de pagamento.
              </span>
            </div>

            <button
              type="submit"
              disabled={!isEnabledForClinic || creating}
              style={{
                padding: '13px 18px',
                borderRadius: '12px',
                border: 'none',
                background:
                  !isEnabledForClinic || creating
                    ? '#94a3b8'
                    : 'linear-gradient(135deg, #059669 0%, #4040ca 100%)',
                color: '#fff',
                fontSize: '14.5px',
                fontWeight: 800,
                cursor: !isEnabledForClinic || creating ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {creating
                ? 'Gerando link seguro…'
                : !isEnabledForClinic
                  ? 'Aguardando liberação administrativa'
                  : isSandbox
                    ? 'Gerar link Pix Parcelado (Testes)'
                    : 'Gerar link Pix Parcelado'}
            </button>
          </div>
        </form>

        {/* Prévia das parcelas quinzenais + Resultado recém-criado */}
        <div style={{ display: 'grid', gap: '16px' }}>
          <div
            style={{
              background: '#fff',
              borderRadius: '16px',
              border: '1px solid #e2e8f0',
              padding: '20px',
            }}
          >
            <div style={{ fontSize: '12px', fontWeight: 800, color: '#4040ca', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '8px' }}>
              Prévia do Pix Parcelado
            </div>
            {installmentsSchedule.length > 0 ? (
              <div style={{ display: 'grid', gap: '8px' }}>
                <div style={{ fontSize: '20px', fontWeight: 900, color: '#1c1d4c', marginBottom: '4px' }}>
                  {installmentsSchedule.length}x de {fmtBrl(installmentsSchedule[0].valor)}{' '}
                  <span style={{ fontSize: '13px', fontWeight: 600, color: '#64748b' }}>quinzenais via Pix</span>
                </div>
                {installmentsSchedule.map(item => (
                  <div
                    key={item.numero}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '8px 12px',
                      borderRadius: '10px',
                      background: item.numero === 1 ? '#ecfdf5' : '#f8fafc',
                      border: `1px solid ${item.numero === 1 ? '#a7f3d0' : '#e2e8f0'}`,
                      fontSize: '13px',
                    }}
                  >
                    <span style={{ color: '#334155', fontWeight: 600 }}>
                      {item.numero}ª parcela · {item.rotulo}
                    </span>
                    <strong style={{ color: item.numero === 1 ? '#047857' : '#0f172a' }}>
                      {fmtBrl(item.valor)}
                    </strong>
                  </div>
                ))}
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: '13px', color: '#64748b', lineHeight: 1.55 }}>
                Informe o valor do tratamento ao lado para visualizar o cronograma quinzenal de pagamento via Pix (1ª parcela no ato + 15, 30 e 45 dias).
              </p>
            )}
          </div>

          {createdOrder && createdOrder.public_url && (
            <div
              style={{
                background: '#ecfdf5',
                borderRadius: '16px',
                border: '1.5px solid #86efac',
                padding: '18px 20px',
              }}
            >
              <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#065f46', marginBottom: '6px' }}>
                ✓ Link de Pix Parcelado gerado ({createdOrder.operation_code})
              </div>
              <div
                style={{
                  background: '#fff',
                  border: '1px solid #bbf7d0',
                  borderRadius: '10px',
                  padding: '9px 11px',
                  fontSize: '12px',
                  fontFamily: 'monospace',
                  color: '#0f172a',
                  wordBreak: 'break-all',
                  marginBottom: '12px',
                }}
              >
                {createdOrder.public_url}
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => handleCopy('created', createdOrder.public_url)}
                  style={{
                    padding: '9px 14px',
                    borderRadius: '10px',
                    border: 'none',
                    background: '#1c1d4c',
                    color: '#fff',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontFamily: 'inherit',
                  }}
                >
                  {copiedId === 'created' ? <Check size={14} /> : <Copy size={14} />}
                  {copiedId === 'created' ? 'Link copiado!' : 'Copiar link'}
                </button>
                {createdOrder.whatsapp_url && (
                  <a
                    href={createdOrder.whatsapp_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{
                      padding: '9px 14px',
                      borderRadius: '10px',
                      background: '#059669',
                      color: '#fff',
                      fontSize: '12.5px',
                      fontWeight: 700,
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <MessageCircle size={14} /> Enviar no WhatsApp
                  </a>
                )}
                <a
                  href={createdOrder.public_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    padding: '9px 14px',
                    borderRadius: '10px',
                    border: '1px solid #059669',
                    background: '#fff',
                    color: '#047857',
                    fontSize: '12.5px',
                    fontWeight: 700,
                    textDecoration: 'none',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <ExternalLink size={14} /> Abrir página
                </a>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Lista de operações */}
      <div
        style={{
          background: '#fff',
          borderRadius: '16px',
          border: '1px solid #e2e8f0',
          overflow: 'hidden',
        }}
      >
        <div
          style={{
            padding: '16px 20px',
            borderBottom: '1px solid #f1f5f9',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#1c1d4c' }}>
            Histórico de operações ({filteredOrders.length})
          </h2>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {[
              { id: 'ALL', label: 'Todas' },
              { id: 'PENDING', label: 'Aguardando' },
              { id: 'PAID', label: 'Confirmadas' },
              { id: 'CANCELLED', label: 'Canceladas / Recusadas' },
              { id: 'REFUNDED', label: 'Reembolsadas' },
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                style={{
                  padding: '6px 11px',
                  borderRadius: '8px',
                  border: statusFilter === tab.id ? '1.5px solid #4040ca' : '1px solid #e2e8f0',
                  background: statusFilter === tab.id ? '#eef2ff' : '#fff',
                  color: statusFilter === tab.id ? '#3730a3' : '#475569',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '32px', textAlign: 'center', color: '#64748b', fontSize: '13.5px' }}>
            Carregando operações…
          </div>
        ) : filteredOrders.length === 0 ? (
          <div style={{ padding: '36px 20px', textAlign: 'center', color: '#64748b', fontSize: '13.5px' }}>
            Nenhuma cobrança Pix Parcelado encontrada neste filtro.
          </div>
        ) : (
          <div style={{ display: 'grid' }}>
            {filteredOrders.map(order => {
              const meta = PIX_PARCELADO_STATUS_META[order.status] || PIX_PARCELADO_STATUS_META.PENDING;
              const shareUrl = order.public_url || order.payment_url;
              return (
                <div
                  key={order.id}
                  style={{
                    padding: '16px 20px',
                    borderBottom: '1px solid #f1f5f9',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '16px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: '240px', flex: '1 1 300px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                      <strong style={{ fontSize: '14.5px', color: '#0f172a' }}>
                        {order.patient_name}
                      </strong>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          fontFamily: 'monospace',
                          color: '#334155',
                          background: '#f1f5f9',
                          padding: '2px 7px',
                          borderRadius: '6px',
                        }}
                      >
                        {order.operation_code}
                      </span>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          color: meta.color,
                          background: meta.bg,
                          border: `1px solid ${meta.border}`,
                          padding: '2px 9px',
                          borderRadius: '99px',
                        }}
                      >
                        {meta.label}
                      </span>
                      {order.environment !== 'production' && (
                        <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#4338ca', background: '#eef2ff', padding: '2px 7px', borderRadius: '99px' }}>
                          TESTES
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748b', display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                      <span>Criado: {fmtDateTime(order.created_at)}</span>
                      {order.internal_reference && <span>Ref.: {order.internal_reference}</span>}
                      {order.verified_on_server && (
                        <span style={{ color: '#047857', fontWeight: 700 }}>✓ Confirmado no servidor</span>
                      )}
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <div style={{ textAlign: 'right', marginRight: '6px' }}>
                      <div style={{ fontSize: '16px', fontWeight: 900, color: '#1c1d4c' }}>
                        {fmtBrl(order.amount)}
                      </div>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>
                        Até {order.installments_plan}x quinzenais
                      </div>
                    </div>

                    {shareUrl && order.status === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleCopy(order.id, shareUrl)}
                          style={{
                            padding: '7px 11px',
                            borderRadius: '8px',
                            border: '1px solid #cbd5e1',
                            background: '#fff',
                            color: '#1e293b',
                            fontSize: '12px',
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            fontFamily: 'inherit',
                          }}
                        >
                          {copiedId === order.id ? <Check size={13} /> : <Copy size={13} />}
                          {copiedId === order.id ? 'Copiado' : 'Copiar link'}
                        </button>
                        {order.whatsapp_url && (
                          <a
                            href={order.whatsapp_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              padding: '7px 11px',
                              borderRadius: '8px',
                              background: '#059669',
                              color: '#fff',
                              fontSize: '12px',
                              fontWeight: 700,
                              textDecoration: 'none',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                            }}
                          >
                            <MessageCircle size={13} /> WhatsApp
                          </a>
                        )}
                      </>
                    )}

                    <button
                      type="button"
                      disabled={busyId === order.id}
                      onClick={() => handleOrderAction(order.id, 'sync')}
                      style={{
                        padding: '7px 11px',
                        borderRadius: '8px',
                        border: '1px solid #c7d2fe',
                        background: '#eef2ff',
                        color: '#3730a3',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        fontFamily: 'inherit',
                      }}
                    >
                      <RefreshCw size={13} /> {busyId === order.id ? 'Verificando…' : 'Sincronizar'}
                    </button>

                    {order.status === 'PAID' && order.integration_mode === 'direct_api' && (
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => handleOrderAction(order.id, 'refund')}
                        style={{
                          padding: '7px 10px',
                          borderRadius: '8px',
                          border: '1px solid #fdba74',
                          background: '#fff7ed',
                          color: '#9a3412',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontFamily: 'inherit',
                        }}
                      >
                        <RotateCcw size={13} /> Estornar
                      </button>
                    )}

                    {order.status === 'PENDING' && (
                      <button
                        type="button"
                        disabled={busyId === order.id}
                        onClick={() => handleOrderAction(order.id, 'cancel')}
                        style={{
                          padding: '7px 10px',
                          borderRadius: '8px',
                          border: '1px solid #fecaca',
                          background: '#fef2f2',
                          color: '#b91c1c',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontFamily: 'inherit',
                        }}
                      >
                        <XCircle size={13} /> Cancelar
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
