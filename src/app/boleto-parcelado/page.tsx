'use client';
// src/app/boleto-parcelado/page.tsx
// Módulo da clínica: Emissão de Boleto Parcelado sem Garantia + Venda/Antecipação de Boletos para Receber Adiantado

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  UF_OPTIONS,
  formatCep,
  formatCpfCnpj,
  formatPhoneBR,
  onlyDigits,
} from '@/lib/financing-fields';
import {
  addDaysIso,
  calculateAnticipationQuote,
  generateInstallmentSchedule,
  getRecourseModeLabel,
  todayIsoDateOnly,
  type BoletoSettingsDTO,
} from '@/lib/boletos/pricing';

function fmtBrl(v: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function fmtDateBr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleDateString('pt-BR');
}

function parseMoney(str: string): number {
  return parseFloat(str.replace(/[R$\s.]/g, '').replace(',', '.')) || 0;
}

const PLAN_BADGE: Record<string, { label: string; color: string; bg: string; border: string }> = {
  ACTIVE: { label: 'Ativo (Sem garantia)', color: '#1d4ed8', bg: '#eff6ff', border: '#bfdbfe' },
  PAID_OFF: { label: 'Quitado', color: '#047857', bg: '#ecfdf5', border: '#a7f3d0' },
  ANTICIPATED: { label: 'Boletos vendidos (Adiantado)', color: '#6d28d9', bg: '#f5f3ff', border: '#ddd6fe' },
  CANCELLED: { label: 'Cancelado', color: '#64748b', bg: '#f1f5f9', border: '#cbd5e1' },
};

const ANT_BADGE: Record<string, { label: string; color: string; bg: string; border: string }> = {
  REQUESTED: { label: 'Em análise', color: '#b45309', bg: '#fffbeb', border: '#fcd34d' },
  COUNTER_OFFER: { label: 'Contraproposta recebida', color: '#4338ca', bg: '#eef2ff', border: '#c7d2fe' },
  APPROVED: { label: 'Aprovada — PIX agendado', color: '#0369a1', bg: '#f0f9ff', border: '#bae6fd' },
  PAID_OUT: { label: 'PIX Adiantado na Conta', color: '#047857', bg: '#ecfdf5', border: '#a7f3d0' },
  REJECTED: { label: 'Recusada', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  CANCELLED: { label: 'Cancelada', color: '#64748b', bg: '#f1f5f9', border: '#cbd5e1' },
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  border: '1.5px solid #e2e8f0',
  borderRadius: '9px',
  fontSize: '13.5px',
  color: '#0f172a',
  background: '#fff',
  outline: 'none',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '12px',
  fontWeight: 700,
  color: '#334155',
  marginBottom: '5px',
};

export default function BoletoParceladoClinicPage() {
  const [tab, setTab] = useState<'plans' | 'anticipations'>('plans');
  const [loading, setLoading] = useState(true);
  const [plans, setPlans] = useState<any[]>([]);
  const [anticipations, setAnticipations] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [antStats, setAntStats] = useState<any>(null);
  const [settings, setSettings] = useState<BoletoSettingsDTO | null>(null);
  const [clinicDefaults, setClinicDefaults] = useState<{ pixKeyType: string; pixKey: string } | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [expandedPlanId, setExpandedPlanId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Formulário de criação de Boleto Parcelado sem Garantia
  const [patientNome, setPatientNome] = useState('');
  const [patientCpf, setPatientCpf] = useState('');
  const [patientCelular, setPatientCelular] = useState('');
  const [patientEmail, setPatientEmail] = useState('');
  const [patientCep, setPatientCep] = useState('');
  const [patientLogradouro, setPatientLogradouro] = useState('');
  const [patientNumero, setPatientNumero] = useState('');
  const [patientBairro, setPatientBairro] = useState('');
  const [patientCidade, setPatientCidade] = useState('');
  const [patientEstado, setPatientEstado] = useState('');
  const [cepLoading, setCepLoading] = useState(false);

  const [descricao, setDescricao] = useState('');
  const [valorTratamentoStr, setValorTratamentoStr] = useState('');
  const [valorEntradaStr, setValorEntradaStr] = useState('');
  const [installmentsCount, setInstallmentsCount] = useState(6);
  const [monthlyInterestStr, setMonthlyInterestStr] = useState('0');
  const [firstDueDate, setFirstDueDate] = useState(() => addDaysIso(todayIsoDateOnly(), 30));
  const [unsecuredRiskAccepted, setUnsecuredRiskAccepted] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createdBanner, setCreatedBanner] = useState<{
    protocol: string;
    publicUrl: string;
    whatsappUrl: string;
    slipWarning?: string | null;
  } | null>(null);

  // Modal de Venda / Antecipação de Boletos
  const [sellPlan, setSellPlan] = useState<any | null>(null);
  const [selectedInstIds, setSelectedInstIds] = useState<string[]>([]);
  const [sellPixType, setSellPixType] = useState('CNPJ');
  const [sellPixKey, setSellPixKey] = useState('');
  const [sellNotes, setSellNotes] = useState('');
  const [sellTermsAccepted, setSellTermsAccepted] = useState(false);
  const [submittingSell, setSubmittingSell] = useState(false);
  const [sellError, setSellError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [plansRes, antRes] = await Promise.all([
        fetch('/api/boletos', { cache: 'no-store' }),
        fetch('/api/boletos/anticipations', { cache: 'no-store' }),
      ]);
      const plansData = await plansRes.json().catch(() => ({}));
      const antData = await antRes.json().catch(() => ({}));
      if (plansRes.ok) {
        setPlans(plansData.plans || []);
        setStats(plansData.stats || null);
        setSettings(plansData.settings || null);
        if (plansData.clinicDefaults) {
          setClinicDefaults(plansData.clinicDefaults);
        }
      }
      if (antRes.ok) {
        setAnticipations(antData.anticipations || []);
        setAntStats(antData.stats || null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleLookupCep(rawCep: string) {
    const digits = onlyDigits(rawCep);
    if (digits.length !== 8) return;
    setCepLoading(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const d = await res.json();
      if (!d?.erro) {
        if (d.logradouro) setPatientLogradouro(d.logradouro);
        if (d.bairro) setPatientBairro(d.bairro);
        if (d.localidade) setPatientCidade(d.localidade);
        if (d.uf) setPatientEstado(d.uf);
      }
    } catch {
      // ignora
    } finally {
      setCepLoading(false);
    }
  }

  const valorTratamentoNum = parseMoney(valorTratamentoStr);
  const valorEntradaNum = parseMoney(valorEntradaStr);
  const monthlyInterestNum = parseFloat(monthlyInterestStr.replace(',', '.')) || 0;
  const maxInst = settings?.max_installments || 24;

  const schedulePreview = useMemo(
    () =>
      generateInstallmentSchedule({
        valorTratamento: valorTratamentoNum,
        valorEntrada: valorEntradaNum,
        installmentsCount,
        monthlyInterestPercent: monthlyInterestNum,
        firstDueDate,
      }),
    [valorTratamentoNum, valorEntradaNum, installmentsCount, monthlyInterestNum, firstDueDate]
  );

  // Simulação instantânea de quanto a clínica receberia se vendesse esse carnê hoje
  const instantSellPreview = useMemo(() => {
    if (!settings || schedulePreview.installments.length === 0) return null;
    return calculateAnticipationQuote({
      installments: schedulePreview.installments.map(i => ({
        id: `sim_${i.installmentNumber}`,
        installmentNumber: i.installmentNumber,
        dueDate: i.dueDate,
        amount: i.amount,
        status: 'PENDING',
        anticipationStatus: 'NONE',
      })),
      settings,
    });
  }, [schedulePreview, settings]);

  // Cotação ao vivo dentro do Modal de Venda de Boletos
  const modalSellQuote = useMemo(() => {
    if (!sellPlan || !settings) return null;
    const chosen = (sellPlan.installments || []).filter((i: any) =>
      selectedInstIds.includes(String(i.id))
    );
    return calculateAnticipationQuote({
      installments: chosen.map((i: any) => ({
        id: String(i.id),
        installmentNumber: Number(i.installment_number),
        dueDate: String(i.due_date),
        amount: Number(i.amount),
        status: String(i.status),
        anticipationStatus: String(i.anticipation_status || 'NONE'),
      })),
      settings,
    });
  }, [sellPlan, selectedInstIds, settings]);

  function openSellModal(plan: any) {
    const eligibleIds: string[] = plan.summary?.anticipationQuote?.eligibleIds || [];
    setSellPlan(plan);
    setSelectedInstIds(eligibleIds);
    setSellPixType(clinicDefaults?.pixKeyType || 'CNPJ');
    setSellPixKey(clinicDefaults?.pixKey || '');
    setSellNotes('');
    setSellTermsAccepted(false);
    setSellError(null);
  }

  async function handleCreatePlan(e: React.FormEvent) {
    e.preventDefault();
    setFeedback(null);
    setCreatedBanner(null);

    if (!unsecuredRiskAccepted) {
      setFeedback({
        kind: 'err',
        text: 'Confirme a ciência de que o Boleto Parcelado é emitido sem garantia bancária.',
      });
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/boletos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientNome: patientNome.trim(),
          patientCpf,
          patientCelular,
          patientEmail: patientEmail.trim() || undefined,
          patientCep,
          patientLogradouro,
          patientNumero,
          patientBairro,
          patientCidade,
          patientEstado,
          descricao: descricao.trim(),
          valorTratamento: valorTratamentoNum,
          valorEntrada: valorEntradaNum,
          installmentsCount,
          monthlyInterestPercent: monthlyInterestNum,
          firstDueDate,
          unsecuredRiskAccepted,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        setFeedback({ kind: 'err', text: d.error || 'Não foi possível criar o carnê de boletos.' });
        return;
      }

      setCreatedBanner({
        protocol: d.plan?.protocol || '',
        publicUrl: d.publicUrl || '',
        whatsappUrl: d.whatsappUrl || '',
        slipWarning: d.slipWarning || null,
      });
      setFeedback({
        kind: 'ok',
        text: `Carnê ${d.plan?.protocol} criado com ${d.schedule?.installmentsCount} boleto(s)! Você já pode enviar ao paciente ou vender os boletos para receber adiantado.`,
      });
      setPatientNome('');
      setPatientCpf('');
      setPatientCelular('');
      setPatientEmail('');
      setPatientCep('');
      setPatientLogradouro('');
      setPatientNumero('');
      setPatientBairro('');
      setPatientCidade('');
      setPatientEstado('');
      setDescricao('');
      setValorTratamentoStr('');
      setValorEntradaStr('');
      setUnsecuredRiskAccepted(false);
      await loadAll();
      if (d.plan?.id) setExpandedPlanId(String(d.plan.id));
    } catch {
      setFeedback({ kind: 'err', text: 'Erro de conexão ao emitir carnê.' });
    } finally {
      setCreating(false);
    }
  }

  async function handlePlanAction(
    planId: string,
    action: 'issue_slip' | 'mark_paid' | 'sync' | 'cancel',
    installmentId?: string
  ) {
    const key = `${action}:${installmentId || planId}`;
    setBusyKey(key);
    setFeedback(null);
    try {
      const res = await fetch(`/api/boletos/${planId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, installmentId }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Erro ao executar ação.' });
      } else {
        setFeedback({
          kind: 'ok',
          text:
            action === 'issue_slip'
              ? 'Boleto bancário emitido com sucesso! Linha digitável e PDF disponíveis.'
              : action === 'mark_paid'
                ? 'Baixa registrada com sucesso!'
                : action === 'sync'
                  ? `Sincronização concluída (${d.paidUpdates || 0} parcela(s) confirmada(s)).`
                  : 'Carnê cancelado com sucesso.',
        });
        await loadAll();
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSubmitSell(e: React.FormEvent) {
    e.preventDefault();
    if (!sellPlan) return;
    setSellError(null);

    if (selectedInstIds.length === 0) {
      setSellError('Selecione ao menos 1 boleto elegível para vender.');
      return;
    }
    if (sellPixKey.trim().length < 4) {
      setSellError('Informe a chave PIX da clínica para recebimento adiantado.');
      return;
    }
    if (!sellTermsAccepted) {
      setSellError('Aceite o Termo de Cessão de Crédito para prosseguir.');
      return;
    }

    setSubmittingSell(true);
    try {
      const res = await fetch('/api/boletos/anticipations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planId: sellPlan.id,
          installmentIds: selectedInstIds,
          pixKeyType: sellPixType,
          pixKey: sellPixKey.trim(),
          clinicNotes: sellNotes.trim() || undefined,
          termsAccepted: true,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        setSellError(d.error || 'Não foi possível enviar a solicitação de venda.');
        return;
      }
      setSellPlan(null);
      setFeedback({
        kind: 'ok',
        text: `Solicitação de venda de boletos (${d.anticipation?.code}) enviada! Valor líquido previsto via PIX: ${fmtBrl(d.quote?.netAdvanceAmount)}. Acompanhe na aba "Minhas Vendas / Antecipações".`,
      });
      setTab('anticipations');
      await loadAll();
    } catch {
      setSellError('Erro de conexão ao solicitar antecipação.');
    } finally {
      setSubmittingSell(false);
    }
  }

  async function handleAnticipationAction(id: string, action: 'accept_counter_offer' | 'cancel') {
    setBusyKey(`ant:${action}:${id}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/boletos/anticipations/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Erro ao atualizar solicitação.' });
      } else {
        setFeedback({
          kind: 'ok',
          text:
            action === 'accept_counter_offer'
              ? 'Contraproposta aceita! A equipe Benavera fará o PIX adiantado na sua conta.'
              : 'Solicitação de venda cancelada e parcelas liberadas novamente.',
        });
        await loadAll();
      }
    } finally {
      setBusyKey(null);
    }
  }

  function copyText(text: string, key: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(prev => (prev === key ? null : prev)), 2000);
  }

  return (
    <div style={{ padding: '32px 36px', maxWidth: '1280px', margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '14px', marginBottom: '24px' }}>
        <div>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '4px 10px', borderRadius: '99px', background: '#fffbeb', border: '1px solid #fcd34d', color: '#92400e', fontSize: '11px', fontWeight: 800, marginBottom: '8px' }}>
            🧾 BOLETO PARCELADO SEM GARANTIA + VENDA DE RECEBÍVEIS
          </div>
          <h1 style={{ margin: '0 0 6px', fontSize: '26px', fontWeight: 800, color: '#1c1d4c' }}>
            Boleto Parcelado &amp; Antecipação
          </h1>
          <p style={{ margin: 0, color: '#64748b', fontSize: '14px', maxWidth: '720px' }}>
            Parcele tratamentos diretamente no boleto bancário sem análise de crédito bancária — e, quando quiser capital de giro,{' '}
            <strong style={{ color: '#4338ca' }}>venda seus boletos em aberto para receber o valor adiantado via PIX</strong>.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setTab('plans')}
            style={{
              padding: '10px 16px',
              borderRadius: '10px',
              border: 'none',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
              fontFamily: 'inherit',
              background: tab === 'plans' ? '#4040ca' : '#f1f5f9',
              color: tab === 'plans' ? '#fff' : '#475569',
            }}
          >
            🧾 Emitir &amp; Carnês ({plans.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('anticipations')}
            style={{
              padding: '10px 16px',
              borderRadius: '10px',
              border: 'none',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
              fontFamily: 'inherit',
              background: tab === 'anticipations' ? '#059669' : '#f1f5f9',
              color: tab === 'anticipations' ? '#fff' : '#475569',
            }}
          >
            ⚡ Minhas Vendas / Antecipações ({anticipations.length})
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '24px' }}>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Volume em Boletos</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#1c1d4c', marginTop: '4px' }}>
            {fmtBrl(stats?.totalFaceIssued)}
          </div>
          <div style={{ fontSize: '11.5px', color: '#94a3b8', marginTop: '2px' }}>{stats?.totalPlans || 0} carnê(s) emitido(s)</div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>Boletos Recebidos</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#047857', marginTop: '4px' }}>
            {fmtBrl(stats?.totalPaid)}
          </div>
          <div style={{ fontSize: '11.5px', color: '#94a3b8', marginTop: '2px' }}>Pagamentos compensados</div>
        </div>
        <div style={{ background: 'linear-gradient(135deg, #eef2ff, #f5f3ff)', border: '1px solid #c7d2fe', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#4338ca', textTransform: 'uppercase' }}>⚡ Disponível p/ Vender Hoje</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#312e81', marginTop: '4px' }}>
            {fmtBrl(stats?.totalEligibleNet)}
          </div>
          <div style={{ fontSize: '11.5px', color: '#4f46e5', marginTop: '2px' }}>
            Líquido estimado sobre {fmtBrl(stats?.totalEligibleFace)} em aberto
          </div>
        </div>
        <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '14px', padding: '16px 18px' }}>
          <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#065f46', textTransform: 'uppercase' }}>💰 Total já Adiantado (PIX)</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#047857', marginTop: '4px' }}>
            {fmtBrl(antStats?.totalPaidOutNet)}
          </div>
          <div style={{ fontSize: '11.5px', color: '#059669', marginTop: '2px' }}>
            {antStats?.pendingCount ? `${antStats.pendingCount} operação(ões) em análise` : 'Recebimento via cessão de boletos'}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          style={{
            marginBottom: '18px',
            padding: '12px 16px',
            borderRadius: '10px',
            fontSize: '13.5px',
            fontWeight: 600,
            background: feedback.kind === 'ok' ? '#ecfdf5' : '#fef2f2',
            color: feedback.kind === 'ok' ? '#065f46' : '#991b1b',
            border: `1px solid ${feedback.kind === 'ok' ? '#a7f3d0' : '#fecaca'}`,
          }}
        >
          {feedback.text}
        </div>
      )}

      {createdBanner && (
        <div style={{ marginBottom: '20px', padding: '18px 20px', borderRadius: '14px', background: '#f0fdf4', border: '1.5px solid #86efac' }}>
          <div style={{ fontWeight: 800, color: '#14532d', fontSize: '15px', marginBottom: '6px' }}>
            ✅ Carnê {createdBanner.protocol} pronto para enviar ao paciente!
          </div>
          {createdBanner.slipWarning && (
            <div style={{ marginBottom: '10px', padding: '8px 12px', borderRadius: '8px', background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e', fontSize: '12.5px' }}>
              ⚠ {createdBanner.slipWarning}
            </div>
          )}
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => copyText(createdBanner.publicUrl, 'created')}
              style={{ padding: '9px 14px', borderRadius: '8px', border: '1px solid #16a34a', background: '#fff', color: '#15803d', fontWeight: 700, fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit' }}
            >
              {copiedKey === 'created' ? '✓ Link copiado!' : '📋 Copiar link do carnê'}
            </button>
            <a
              href={createdBanner.whatsappUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ padding: '9px 14px', borderRadius: '8px', background: '#16a34a', color: '#fff', fontWeight: 700, fontSize: '13px', textDecoration: 'none' }}
            >
              💬 Enviar carnê no WhatsApp
            </a>
            <a
              href={createdBanner.publicUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{ padding: '9px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontWeight: 700, fontSize: '13px', textDecoration: 'none' }}
            >
              👁 Abrir visão do paciente
            </a>
          </div>
        </div>
      )}

      {/* ── ABA 1: EMISSÃO + LISTA DE CARNÊS ───────────────────────────────── */}
      {tab === 'plans' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(340px, 460px) 1fr', gap: '22px', alignItems: 'start' }}>
          {/* Formulário Novo Boleto Parcelado sem Garantia */}
          <form
            onSubmit={handleCreatePlan}
            style={{
              background: '#fff',
              border: '1px solid #e2e8f0',
              borderRadius: '16px',
              padding: '22px',
              boxShadow: '0 2px 10px rgba(15,23,42,0.03)',
            }}
          >
            <h2 style={{ margin: '0 0 4px', fontSize: '17px', fontWeight: 800, color: '#1c1d4c' }}>
              Novo Boleto Parcelado sem Garantia
            </h2>
            <p style={{ margin: '0 0 16px', fontSize: '12.5px', color: '#64748b' }}>
              Emissão imediata sem burocracia bancária. Depois, venda as parcelas em aberto quando quiser adiantar o caixa.
            </p>

            <div style={{ display: 'grid', gap: '11px' }}>
              <div>
                <label style={labelStyle}>Nome completo do paciente *</label>
                <input
                  value={patientNome}
                  onChange={e => setPatientNome(e.target.value)}
                  placeholder="Ex: Maria da Silva"
                  required
                  style={inputStyle}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={labelStyle}>CPF / CNPJ *</label>
                  <input
                    value={patientCpf}
                    onChange={e => setPatientCpf(formatCpfCnpj(e.target.value))}
                    placeholder="000.000.000-00"
                    required
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>WhatsApp / Celular</label>
                  <input
                    value={patientCelular}
                    onChange={e => setPatientCelular(formatPhoneBR(e.target.value))}
                    placeholder="(11) 99999-9999"
                    style={inputStyle}
                  />
                </div>
              </div>

              <div>
                <label style={labelStyle}>E-mail do paciente</label>
                <input
                  type="email"
                  value={patientEmail}
                  onChange={e => setPatientEmail(e.target.value)}
                  placeholder="paciente@email.com"
                  style={inputStyle}
                />
              </div>

              {/* Endereço para registro bancário do boleto */}
              <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#475569', marginBottom: '8px' }}>
                  Endereço do pagador (necessário para registro bancário do boleto)
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: '8px', marginBottom: '8px' }}>
                  <div>
                    <label style={{ ...labelStyle, fontSize: '11px' }}>CEP {cepLoading ? '(buscando…)' : ''}</label>
                    <input
                      value={patientCep}
                      onChange={e => {
                        const fmt = formatCep(e.target.value);
                        setPatientCep(fmt);
                        if (onlyDigits(fmt).length === 8) handleLookupCep(fmt);
                      }}
                      placeholder="00000-000"
                      style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px' }}
                    />
                  </div>
                  <div>
                    <label style={{ ...labelStyle, fontSize: '11px' }}>Rua / Logradouro</label>
                    <input
                      value={patientLogradouro}
                      onChange={e => setPatientLogradouro(e.target.value)}
                      placeholder="Av. Paulista"
                      style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px' }}
                    />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '80px 1fr', gap: '8px', marginBottom: '8px' }}>
                  <div>
                    <label style={{ ...labelStyle, fontSize: '11px' }}>Número</label>
                    <input
                      value={patientNumero}
                      onChange={e => setPatientNumero(e.target.value)}
                      placeholder="100"
                      style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px' }}
                    />
                  </div>
                  <div>
                    <label style={{ ...labelStyle, fontSize: '11px' }}>Bairro</label>
                    <input
                      value={patientBairro}
                      onChange={e => setPatientBairro(e.target.value)}
                      placeholder="Centro"
                      style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px' }}
                    />
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: '8px' }}>
                  <div>
                    <label style={{ ...labelStyle, fontSize: '11px' }}>Cidade</label>
                    <input
                      value={patientCidade}
                      onChange={e => setPatientCidade(e.target.value)}
                      placeholder="São Paulo"
                      style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px' }}
                    />
                  </div>
                  <div>
                    <label style={{ ...labelStyle, fontSize: '11px' }}>UF</label>
                    <select
                      value={patientEstado}
                      onChange={e => setPatientEstado(e.target.value)}
                      style={{ ...inputStyle, padding: '8px 8px', fontSize: '13px' }}
                    >
                      <option value="">UF</option>
                      {UF_OPTIONS.map(uf => (
                        <option key={uf} value={uf}>{uf}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>

              <div>
                <label style={labelStyle}>Tratamento / Descrição *</label>
                <input
                  value={descricao}
                  onChange={e => setDescricao(e.target.value)}
                  placeholder="Ex: Implante dentário + prótese"
                  required
                  style={inputStyle}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={labelStyle}>Valor total (R$) *</label>
                  <input
                    value={valorTratamentoStr}
                    onChange={e => setValorTratamentoStr(e.target.value)}
                    placeholder="3.600,00"
                    required
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Entrada (opcional)</label>
                  <input
                    value={valorEntradaStr}
                    onChange={e => setValorEntradaStr(e.target.value)}
                    placeholder="0,00"
                    style={inputStyle}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                <div>
                  <label style={labelStyle}>Parcelas *</label>
                  <select
                    value={installmentsCount}
                    onChange={e => setInstallmentsCount(Number(e.target.value))}
                    style={inputStyle}
                  >
                    {Array.from({ length: Math.max(1, maxInst - 1) }, (_, idx) => idx + 2).map(n => (
                      <option key={n} value={n}>{n}x no boleto</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>Juros (% a.m.)</label>
                  <input
                    value={monthlyInterestStr}
                    onChange={e => setMonthlyInterestStr(e.target.value)}
                    placeholder="0"
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>1º Vencimento</label>
                  <input
                    type="date"
                    value={firstDueDate}
                    onChange={e => setFirstDueDate(e.target.value)}
                    style={{ ...inputStyle, padding: '9px 8px', fontSize: '12.5px' }}
                  />
                </div>
              </div>

              {/* Preview do Carnê + Prévia da Opção de Venda Adiantada */}
              {schedulePreview.valorFinanciado > 0 && (
                <div style={{ background: '#f8fafc', border: '1.5px solid #cbd5e1', borderRadius: '12px', padding: '13px 14px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', color: '#475569', marginBottom: '4px' }}>
                    <span>Parcelamento ao paciente</span>
                    <strong style={{ color: '#1c1d4c' }}>
                      {schedulePreview.installmentsCount}x de {fmtBrl(schedulePreview.installmentAmount)}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>
                    <span>Total dos boletos</span>
                    <span>{fmtBrl(schedulePreview.valorTotalParcelas)}</span>
                  </div>
                  {instantSellPreview && instantSellPreview.eligible && (
                    <div style={{ paddingTop: '8px', borderTop: '1px dashed #cbd5e1', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px' }}>
                      <span style={{ color: '#4338ca', fontWeight: 700 }}>⚡ Se vender para receber adiantado:</span>
                      <strong style={{ color: '#047857', fontSize: '14px' }}>
                        ~{fmtBrl(instantSellPreview.netAdvanceAmount)}
                      </strong>
                    </div>
                  )}
                </div>
              )}

              {/* Ciência obrigatória — Boleto Parcelado sem Garantia */}
              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  padding: '11px 12px',
                  borderRadius: '10px',
                  background: '#fffbeb',
                  border: '1px solid #fcd34d',
                  cursor: 'pointer',
                  fontSize: '12px',
                  color: '#78350f',
                  lineHeight: 1.45,
                }}
              >
                <input
                  type="checkbox"
                  checked={unsecuredRiskAccepted}
                  onChange={e => setUnsecuredRiskAccepted(e.target.checked)}
                  style={{ marginTop: '2px', accentColor: '#b45309' }}
                />
                <span>
                  <strong>Ciente da modalidade Sem Garantia:</strong> este boleto parcelado não possui garantia bancária — o risco de pagamento é do carnê da clínica, podendo solicitar a <strong>venda/antecipação dos boletos</strong> para receber adiantado mediante análise.
                </span>
              </label>

              <button
                type="submit"
                disabled={creating}
                style={{
                  width: '100%',
                  padding: '12px 16px',
                  borderRadius: '10px',
                  border: 'none',
                  background: creating ? '#94a3b8' : 'linear-gradient(135deg, #6370f1, #4040ca)',
                  color: '#fff',
                  fontSize: '14px',
                  fontWeight: 800,
                  cursor: creating ? 'wait' : 'pointer',
                  fontFamily: 'inherit',
                  boxShadow: '0 4px 14px rgba(64,64,202,0.28)',
                }}
              >
                {creating ? 'Gerando carnê de boletos…' : '🧾 Emitir Boleto Parcelado sem Garantia'}
              </button>
            </div>
          </form>

          {/* Lista de Carnês Emitidos */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            {loading ? (
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '40px', textAlign: 'center', color: '#64748b' }}>
                Carregando carnês…
              </div>
            ) : plans.length === 0 ? (
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '44px 28px', textAlign: 'center' }}>
                <div style={{ fontSize: '36px', marginBottom: '8px' }}>🧾</div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: '#1c1d4c', marginBottom: '6px' }}>
                  Nenhum carnê de boleto parcelado ainda
                </div>
                <p style={{ margin: 0, fontSize: '13.5px', color: '#64748b' }}>
                  Preencha o formulário ao lado para gerar seu primeiro boleto parcelado sem garantia — e teste a simulação de venda antecipada.
                </p>
              </div>
            ) : (
              plans.map(plan => {
                const badge = PLAN_BADGE[plan.status] || PLAN_BADGE.ACTIVE;
                const isExpanded = expandedPlanId === plan.id;
                const quote = plan.summary?.anticipationQuote;
                const canSell = Boolean(settings?.anticipation_enabled && quote?.eligible && quote.eligibleIds.length > 0);

                return (
                  <div
                    key={plan.id}
                    style={{
                      background: '#fff',
                      border: '1px solid #e2e8f0',
                      borderRadius: '14px',
                      overflow: 'hidden',
                    }}
                  >
                    <div style={{ padding: '18px 20px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                            <span style={{ fontWeight: 800, fontSize: '15.5px', color: '#1c1d4c' }}>
                              {plan.patient_nome}
                            </span>
                            <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748b', background: '#f1f5f9', padding: '2px 8px', borderRadius: '6px' }}>
                              {plan.protocol}
                            </span>
                            <span
                              style={{
                                fontSize: '11px',
                                fontWeight: 800,
                                color: badge.color,
                                background: badge.bg,
                                border: `1px solid ${badge.border}`,
                                padding: '2px 8px',
                                borderRadius: '99px',
                              }}
                            >
                              {badge.label}
                            </span>
                          </div>
                          <div style={{ fontSize: '13px', color: '#475569' }}>
                            {plan.descricao} · <strong>{plan.installments_count}x</strong> ({fmtBrl(plan.valor_total_parcelas)})
                            {plan.valor_entrada > 0 ? ` · Entrada ${fmtBrl(plan.valor_entrada)}` : ''}
                          </div>
                          <div style={{ fontSize: '12px', color: '#94a3b8', marginTop: '3px' }}>
                            Pagas: <strong style={{ color: '#047857' }}>{plan.summary?.paidCount || 0}/{plan.installments_count}</strong>
                            {' · '}Vendidas/Adiantadas: <strong style={{ color: '#6d28d9' }}>{plan.summary?.anticipatedCount || 0}</strong>
                            {plan.summary?.requestedCount > 0 ? ` · Em análise de venda: ${plan.summary.requestedCount}` : ''}
                          </div>
                        </div>

                        {/* CTA de Venda de Boletos */}
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '6px' }}>
                          {canSell && (
                            <button
                              type="button"
                              onClick={() => openSellModal(plan)}
                              style={{
                                padding: '9px 14px',
                                borderRadius: '10px',
                                border: 'none',
                                background: 'linear-gradient(135deg, #059669, #047857)',
                                color: '#fff',
                                fontSize: '12.5px',
                                fontWeight: 800,
                                cursor: 'pointer',
                                fontFamily: 'inherit',
                                boxShadow: '0 4px 12px rgba(5,150,105,0.28)',
                              }}
                            >
                              ⚡ Vender boletos e receber {fmtBrl(quote.netAdvanceAmount)}
                            </button>
                          )}
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            <button
                              type="button"
                              onClick={() => copyText(plan.publicUrl, `url:${plan.id}`)}
                              style={{ padding: '6px 10px', borderRadius: '7px', border: '1px solid #e2e8f0', background: '#fff', color: '#334155', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              {copiedKey === `url:${plan.id}` ? '✓ Copiado' : '🔗 Link'}
                            </button>
                            <a
                              href={plan.whatsappUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ padding: '6px 10px', borderRadius: '7px', border: '1px solid #bbf7d0', background: '#f0fdf4', color: '#15803d', fontSize: '12px', fontWeight: 700, textDecoration: 'none' }}
                            >
                              💬 WhatsApp
                            </a>
                            <button
                              type="button"
                              onClick={() => setExpandedPlanId(isExpanded ? null : plan.id)}
                              style={{ padding: '6px 10px', borderRadius: '7px', border: '1px solid #c7d2fe', background: '#eef2ff', color: '#4338ca', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              {isExpanded ? '▲ Ocultar parcelas' : `▼ Ver ${plan.installments_count} parcelas`}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Tabela expansível das parcelas */}
                    {isExpanded && (
                      <div style={{ borderTop: '1px solid #e2e8f0', background: '#f8fafc', padding: '14px 18px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                          <span style={{ fontSize: '12px', fontWeight: 800, color: '#475569' }}>
                            Parcelas do carnê {plan.protocol}
                          </span>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <button
                              type="button"
                              disabled={busyKey === `sync:${plan.id}`}
                              onClick={() => handlePlanAction(plan.id, 'sync')}
                              style={{ padding: '5px 10px', borderRadius: '7px', border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              {busyKey === `sync:${plan.id}` ? 'Sincronizando…' : '↻ Sincronizar pagamentos'}
                            </button>
                            {plan.status === 'ACTIVE' && (plan.summary?.paidCount || 0) === 0 && (plan.summary?.anticipatedCount || 0) === 0 && (plan.summary?.requestedCount || 0) === 0 && (
                              <button
                                type="button"
                                disabled={busyKey === `cancel:${plan.id}`}
                                onClick={() => {
                                  if (window.confirm('Cancelar este carnê de boleto parcelado?')) {
                                    handlePlanAction(plan.id, 'cancel');
                                  }
                                }}
                                style={{ padding: '5px 10px', borderRadius: '7px', border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                              >
                                Cancelar carnê
                              </button>
                            )}
                          </div>
                        </div>

                        <div style={{ overflowX: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px', background: '#fff', borderRadius: '10px', overflow: 'hidden' }}>
                            <thead>
                              <tr style={{ background: '#f1f5f9', textAlign: 'left', color: '#475569' }}>
                                <th style={{ padding: '8px 10px' }}>Parcela</th>
                                <th style={{ padding: '8px 10px' }}>Vencimento</th>
                                <th style={{ padding: '8px 10px' }}>Valor</th>
                                <th style={{ padding: '8px 10px' }}>Status</th>
                                <th style={{ padding: '8px 10px' }}>Antecipação</th>
                                <th style={{ padding: '8px 10px', textAlign: 'right' }}>Boleto / Ações</th>
                              </tr>
                            </thead>
                            <tbody>
                              {(plan.installments || []).map((inst: any) => (
                                <tr key={inst.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                                  <td style={{ padding: '8px 10px', fontWeight: 700, color: '#1c1d4c' }}>
                                    {inst.installment_number}/{plan.installments_count}
                                  </td>
                                  <td style={{ padding: '8px 10px', color: '#334155' }}>{fmtDateBr(inst.due_date)}</td>
                                  <td style={{ padding: '8px 10px', fontWeight: 700 }}>{fmtBrl(inst.amount)}</td>
                                  <td style={{ padding: '8px 10px' }}>
                                    {inst.status === 'PAID' ? (
                                      <span style={{ color: '#047857', fontWeight: 700 }}>✓ Pago</span>
                                    ) : inst.status === 'CANCELLED' ? (
                                      <span style={{ color: '#94a3b8' }}>Cancelado</span>
                                    ) : (
                                      <span style={{ color: '#b45309', fontWeight: 600 }}>Em aberto</span>
                                    )}
                                  </td>
                                  <td style={{ padding: '8px 10px' }}>
                                    {inst.anticipation_status === 'ANTICIPATED' ? (
                                      <span style={{ color: '#6d28d9', fontWeight: 700 }}>⚡ Vendido (PIX pago)</span>
                                    ) : inst.anticipation_status === 'APPROVED' ? (
                                      <span style={{ color: '#0369a1', fontWeight: 700 }}>Aprovado p/ PIX</span>
                                    ) : inst.anticipation_status === 'REQUESTED' ? (
                                      <span style={{ color: '#b45309', fontWeight: 600 }}>Em análise de venda</span>
                                    ) : (
                                      <span style={{ color: '#94a3b8' }}>—</span>
                                    )}
                                  </td>
                                  <td style={{ padding: '8px 10px', textAlign: 'right' }}>
                                    <div style={{ display: 'inline-flex', gap: '5px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                                      {inst.digitable_line && (
                                        <button
                                          type="button"
                                          onClick={() => copyText(inst.digitable_line, `dig:${inst.id}`)}
                                          style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #cbd5e1', background: '#fff', color: '#334155', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                        >
                                          {copiedKey === `dig:${inst.id}` ? '✓ Linha copiada' : 'Copiar código'}
                                        </button>
                                      )}
                                      {inst.pdf_url && (
                                        <a
                                          href={inst.pdf_url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #bfdbfe', background: '#eff6ff', color: '#1d4ed8', fontSize: '11px', fontWeight: 700, textDecoration: 'none' }}
                                        >
                                          PDF
                                        </a>
                                      )}
                                      {inst.status !== 'PAID' && inst.status !== 'CANCELLED' && !inst.pdf_url && (
                                        <button
                                          type="button"
                                          disabled={busyKey === `issue_slip:${inst.id}`}
                                          onClick={() => handlePlanAction(plan.id, 'issue_slip', inst.id)}
                                          style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #c7d2fe', background: '#eef2ff', color: '#4338ca', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                        >
                                          {busyKey === `issue_slip:${inst.id}` ? 'Emitindo…' : 'Emitir boleto'}
                                        </button>
                                      )}
                                      {inst.status !== 'PAID' && inst.status !== 'CANCELLED' && (
                                        <button
                                          type="button"
                                          disabled={busyKey === `mark_paid:${inst.id}`}
                                          onClick={() => handlePlanAction(plan.id, 'mark_paid', inst.id)}
                                          style={{ padding: '4px 8px', borderRadius: '6px', border: '1px solid #a7f3d0', background: '#ecfdf5', color: '#047857', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                        >
                                          {busyKey === `mark_paid:${inst.id}` ? '…' : 'Baixar pago'}
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ── ABA 2: MINHAS VENDAS / ANTECIPAÇÕES DE BOLETOS ────────────────── */}
      {tab === 'anticipations' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          {anticipations.length === 0 ? (
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '44px 28px', textAlign: 'center' }}>
              <div style={{ fontSize: '36px', marginBottom: '8px' }}>⚡</div>
              <div style={{ fontSize: '16px', fontWeight: 800, color: '#1c1d4c', marginBottom: '6px' }}>
                Nenhuma venda de boletos solicitada ainda
              </div>
              <p style={{ margin: '0 0 16px', fontSize: '13.5px', color: '#64748b' }}>
                Na aba <strong>Emitir &amp; Carnês</strong>, clique em <strong>&ldquo;⚡ Vender boletos&rdquo;</strong> em qualquer carnê ativo para simular e pedir o adiantamento via PIX.
              </p>
              <button
                type="button"
                onClick={() => setTab('plans')}
                style={{ padding: '10px 18px', borderRadius: '10px', border: 'none', background: '#4040ca', color: '#fff', fontWeight: 700, fontSize: '13.5px', cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Ir para meus carnês
              </button>
            </div>
          ) : (
            anticipations.map(ant => {
              const badge = ANT_BADGE[ant.status] || ANT_BADGE.REQUESTED;
              return (
                <div
                  key={ant.id}
                  style={{
                    background: '#fff',
                    border: '1px solid #e2e8f0',
                    borderRadius: '14px',
                    padding: '18px 20px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: '14px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '4px' }}>
                      <strong style={{ fontSize: '15px', color: '#1c1d4c' }}>{ant.code}</strong>
                      <span style={{ fontSize: '12px', color: '#64748b' }}>
                        Carnê {ant.plan_protocol} · {ant.patient_nome}
                      </span>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          color: badge.color,
                          background: badge.bg,
                          border: `1px solid ${badge.border}`,
                          padding: '2px 9px',
                          borderRadius: '99px',
                        }}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <div style={{ fontSize: '13px', color: '#475569' }}>
                      <strong>{ant.installments_count} parcela(s)</strong> · Face: <strong>{fmtBrl(ant.face_value)}</strong> · Deságio ({Number(ant.monthly_rate_percent).toFixed(2)}% a.m.):{' '}
                      <span style={{ color: '#b45309', fontWeight: 700 }}>- {fmtBrl(ant.discount_amount + ant.fixed_fee_amount)}</span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                      Chave PIX: <strong>{ant.pix_key}</strong> ({ant.pix_key_type || 'PIX'}) · {getRecourseModeLabel(ant.recourse_mode)}
                      {ant.settlement_reference ? ` · Ref. PIX: ${ant.settlement_reference}` : ''}
                    </div>
                    {ant.admin_notes && (
                      <div style={{ marginTop: '6px', fontSize: '12px', color: '#3730a3', background: '#eef2ff', padding: '6px 10px', borderRadius: '8px' }}>
                        <strong>Observação Benavera:</strong> {ant.admin_notes}
                      </div>
                    )}
                    {ant.rejection_reason && (
                      <div style={{ marginTop: '6px', fontSize: '12px', color: '#991b1b', background: '#fef2f2', padding: '6px 10px', borderRadius: '8px' }}>
                        <strong>Motivo da recusa:</strong> {ant.rejection_reason}
                      </div>
                    )}
                  </div>

                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                      Valor Líquido Adiantado
                    </div>
                    <div style={{ fontSize: '22px', fontWeight: 800, color: '#047857' }}>
                      {fmtBrl(ant.net_advance_amount)}
                    </div>
                    <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end', marginTop: '8px' }}>
                      {ant.status === 'COUNTER_OFFER' && (
                        <button
                          type="button"
                          disabled={busyKey === `ant:accept_counter_offer:${ant.id}`}
                          onClick={() => handleAnticipationAction(ant.id, 'accept_counter_offer')}
                          style={{ padding: '7px 12px', borderRadius: '8px', border: 'none', background: '#059669', color: '#fff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          ✓ Aceitar contraproposta
                        </button>
                      )}
                      {(ant.status === 'REQUESTED' || ant.status === 'COUNTER_OFFER') && (
                        <button
                          type="button"
                          disabled={busyKey === `ant:cancel:${ant.id}`}
                          onClick={() => handleAnticipationAction(ant.id, 'cancel')}
                          style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          Cancelar pedido
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ── MODAL: VENDER BOLETOS PARA RECEBER ADIANTADO ──────────────────── */}
      {sellPlan && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15,23,42,0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 60,
            padding: '16px',
          }}
        >
          <div
            style={{
              background: '#fff',
              borderRadius: '18px',
              width: '100%',
              maxWidth: '640px',
              maxHeight: '92vh',
              overflowY: 'auto',
              padding: '24px',
              boxShadow: '0 24px 60px rgba(15,23,42,0.35)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '14px' }}>
              <div>
                <div style={{ fontSize: '11px', fontWeight: 800, color: '#047857', textTransform: 'uppercase' }}>
                  ⚡ Venda de Recebíveis — Receba Adiantado via PIX
                </div>
                <h3 style={{ margin: '4px 0 2px', fontSize: '20px', fontWeight: 800, color: '#1c1d4c' }}>
                  Vender boletos do carnê {sellPlan.protocol}
                </h3>
                <div style={{ fontSize: '13px', color: '#64748b' }}>
                  Paciente: <strong>{sellPlan.patient_nome}</strong> · {sellPlan.descricao}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSellPlan(null)}
                style={{ background: '#f1f5f9', border: 'none', borderRadius: '8px', width: '32px', height: '32px', cursor: 'pointer', fontWeight: 800, color: '#475569' }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmitSell}>
              <div style={{ marginBottom: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <label style={{ ...labelStyle, marginBottom: 0 }}>Escolha os boletos que deseja vender:</label>
                  <button
                    type="button"
                    onClick={() => {
                      const allEligible: string[] = sellPlan.summary?.anticipationQuote?.eligibleIds || [];
                      setSelectedInstIds(selectedInstIds.length === allEligible.length ? [] : allEligible);
                    }}
                    style={{ background: 'none', border: 'none', color: '#4338ca', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                  >
                    Marcar / Desmarcar todos elegíveis
                  </button>
                </div>

                <div style={{ maxHeight: '190px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
                  {(sellPlan.installments || []).map((inst: any) => {
                    const eligibleSet = new Set<string>(sellPlan.summary?.anticipationQuote?.eligibleIds || []);
                    const isEligible = eligibleSet.has(String(inst.id));
                    const checked = selectedInstIds.includes(String(inst.id));
                    return (
                      <label
                        key={inst.id}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: '9px 12px',
                          borderBottom: '1px solid #f1f5f9',
                          background: checked ? '#ecfdf5' : isEligible ? '#fff' : '#f8fafc',
                          opacity: isEligible ? 1 : 0.55,
                          cursor: isEligible ? 'pointer' : 'not-allowed',
                          fontSize: '13px',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <input
                            type="checkbox"
                            disabled={!isEligible}
                            checked={checked}
                            onChange={() => {
                              setSelectedInstIds(prev =>
                                prev.includes(String(inst.id))
                                  ? prev.filter(x => x !== String(inst.id))
                                  : [...prev, String(inst.id)]
                              );
                            }}
                            style={{ accentColor: '#059669' }}
                          />
                          <strong>Parcela {inst.installment_number}/{sellPlan.installments_count}</strong>
                          <span style={{ color: '#64748b' }}>Venc. {fmtDateBr(inst.due_date)}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          {!isEligible && (
                            <span style={{ fontSize: '11px', color: '#94a3b8' }}>
                              {inst.status === 'PAID'
                                ? 'Já paga'
                                : inst.anticipation_status !== 'NONE'
                                  ? 'Já cedida/em análise'
                                  : 'Fora do prazo mínimo'}
                            </span>
                          )}
                          <strong>{fmtBrl(inst.amount)}</strong>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Resumo Financeiro da Venda */}
              <div style={{ background: 'linear-gradient(135deg, #ecfdf5, #f0fdf4)', border: '1.5px solid #86efac', borderRadius: '12px', padding: '14px 16px', marginBottom: '14px' }}>
                {modalSellQuote && modalSellQuote.eligible ? (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#334155', marginBottom: '4px' }}>
                      <span>Valor de face ({modalSellQuote.installmentsCount} boleto(s) · prazo médio ~{modalSellQuote.averageDaysToDue}d)</span>
                      <strong>{fmtBrl(modalSellQuote.faceValue)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#b45309', marginBottom: '6px' }}>
                      <span>Deságio de antecipação ({modalSellQuote.monthlyRatePercent.toFixed(2)}% a.m. · efetivo {modalSellQuote.effectiveDiscountPercent.toFixed(2)}%)</span>
                      <strong>- {fmtBrl(modalSellQuote.discountAmount + modalSellQuote.fixedFeeAmount)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '8px', borderTop: '1px dashed #86efac' }}>
                      <span style={{ fontSize: '14px', fontWeight: 800, color: '#065f46' }}>💰 Valor líquido a receber adiantado (PIX)</span>
                      <span style={{ fontSize: '22px', fontWeight: 900, color: '#047857' }}>
                        {fmtBrl(modalSellQuote.netAdvanceAmount)}
                      </span>
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#047857', marginTop: '6px' }}>
                      {settings?.anticipation_sla_label} · {getRecourseModeLabel(modalSellQuote.recourseMode)}
                    </div>
                  </>
                ) : (
                  <div style={{ fontSize: '13px', color: '#991b1b', fontWeight: 600 }}>
                    {modalSellQuote?.reason || 'Selecione ao menos 1 boleto elegível para ver a cotação.'}
                  </div>
                )}
              </div>

              {/* Chave PIX */}
              <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '10px', marginBottom: '12px' }}>
                <div>
                  <label style={labelStyle}>Tipo de PIX *</label>
                  <select value={sellPixType} onChange={e => setSellPixType(e.target.value)} style={inputStyle}>
                    <option value="CNPJ">CNPJ</option>
                    <option value="CPF">CPF</option>
                    <option value="EMAIL">E-mail</option>
                    <option value="TELEFONE">Telefone</option>
                    <option value="ALEATORIA">Chave aleatória</option>
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>Chave PIX da clínica *</label>
                  <input
                    value={sellPixKey}
                    onChange={e => setSellPixKey(e.target.value)}
                    placeholder="Informe a chave PIX para receber adiantado"
                    required
                    style={inputStyle}
                  />
                </div>
              </div>

              <div style={{ marginBottom: '12px' }}>
                <label style={labelStyle}>Observações (opcional)</label>
                <input
                  value={sellNotes}
                  onChange={e => setSellNotes(e.target.value)}
                  placeholder="Ex: Tratamento já iniciado / paciente recorrente"
                  style={inputStyle}
                />
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  background: '#f8fafc',
                  border: '1px solid #cbd5e1',
                  fontSize: '12px',
                  color: '#334155',
                  marginBottom: '14px',
                  cursor: 'pointer',
                  lineHeight: 1.45,
                }}
              >
                <input
                  type="checkbox"
                  checked={sellTermsAccepted}
                  onChange={e => setSellTermsAccepted(e.target.checked)}
                  style={{ marginTop: '2px', accentColor: '#059669' }}
                />
                <span>
                  Declaro que os serviços/tratamentos correspondentes aos boletos selecionados são legítimos e concordo em{' '}
                  <strong>ceder/vender os recebíveis selecionados à Benavera / parceiro comprador</strong> na modalidade{' '}
                  <strong>{getRecourseModeLabel(modalSellQuote?.recourseMode || 'WITH_RECOURSE')}</strong> para recebimento antecipado via PIX.
                </span>
              </label>

              {sellError && (
                <div style={{ marginBottom: '12px', padding: '10px 12px', borderRadius: '8px', background: '#fef2f2', color: '#991b1b', fontSize: '12.5px', fontWeight: 600 }}>
                  {sellError}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setSellPlan(null)}
                  style={{ padding: '10px 16px', borderRadius: '10px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 700, fontSize: '13.5px', cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submittingSell || !modalSellQuote?.eligible}
                  style={{
                    padding: '10px 20px',
                    borderRadius: '10px',
                    border: 'none',
                    background: submittingSell || !modalSellQuote?.eligible ? '#94a3b8' : 'linear-gradient(135deg, #059669, #047857)',
                    color: '#fff',
                    fontWeight: 800,
                    fontSize: '13.5px',
                    cursor: submittingSell || !modalSellQuote?.eligible ? 'not-allowed' : 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  {submittingSell
                    ? 'Enviando solicitação…'
                    : `⚡ Solicitar venda (${fmtBrl(modalSellQuote?.netAdvanceAmount)})`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
