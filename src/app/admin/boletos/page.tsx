'use client';
// src/app/admin/boletos/page.tsx
// Backoffice Benavera: gestão de Venda/Antecipação de Boletos (PIX adiantado), Carnês Sem Garantia e Taxas/Provedor

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  BOLETO_PROVIDERS,
  addDaysIso,
  calculateAnticipationQuote,
  generateInstallmentSchedule,
  getRecourseModeLabel,
  todayIsoDateOnly,
  type BoletoProvider,
  type BoletoSettingsDTO,
  type RecourseMode,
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
  return dt.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const ANT_BADGE: Record<string, { label: string; color: string; bg: string; border: string }> = {
  REQUESTED: { label: 'Aguardando análise', color: '#b45309', bg: '#fffbeb', border: '#fcd34d' },
  COUNTER_OFFER: { label: 'Contraproposta enviada', color: '#4338ca', bg: '#eef2ff', border: '#c7d2fe' },
  APPROVED: { label: 'Aprovada (pendente PIX)', color: '#0369a1', bg: '#f0f9ff', border: '#bae6fd' },
  PAID_OUT: { label: 'PIX Adiantado Pago', color: '#047857', bg: '#ecfdf5', border: '#a7f3d0' },
  REJECTED: { label: 'Recusada', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  CANCELLED: { label: 'Cancelada', color: '#64748b', bg: '#f1f5f9', border: '#cbd5e1' },
};

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '9px 12px',
  border: '1.5px solid #cbd5e1',
  borderRadius: '8px',
  fontSize: '13.5px',
  color: '#0f172a',
  background: '#fff',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
};

export default function AdminBoletosPage() {
  const [tab, setTab] = useState<'anticipations' | 'plans' | 'settings'>('anticipations');
  const [loading, setLoading] = useState(true);
  const [anticipations, setAnticipations] = useState<any[]>([]);
  const [antStats, setAntStats] = useState<any>(null);
  const [plans, setPlans] = useState<any[]>([]);
  const [planStats, setPlanStats] = useState<any>(null);
  const [settings, setSettings] = useState<BoletoSettingsDTO | null>(null);
  const [availability, setAvailability] = useState<Array<{ id: BoletoProvider; configured: boolean; reason: string }>>([]);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  // Modal de ação rápida do Admin (Contraproposta / Liquidar PIX / Recusar)
  const [actionModal, setActionModal] = useState<{
    ant: any;
    mode: 'counter_offer' | 'mark_paid_out' | 'reject';
    rateStr: string;
    recourseMode: RecourseMode;
    notes: string;
    settlementRef: string;
    rejectionReason: string;
  } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [antRes, plansRes, settingsRes] = await Promise.all([
        fetch('/api/boletos/anticipations', { cache: 'no-store' }),
        fetch('/api/boletos', { cache: 'no-store' }),
        fetch('/api/admin/boletos/settings', { cache: 'no-store' }),
      ]);
      const antData = await antRes.json().catch(() => ({}));
      const plansData = await plansRes.json().catch(() => ({}));
      const settingsData = await settingsRes.json().catch(() => ({}));
      if (antRes.ok) {
        setAnticipations(antData.anticipations || []);
        setAntStats(antData.stats || null);
      }
      if (plansRes.ok) {
        setPlans(plansData.plans || []);
        setPlanStats(plansData.stats || null);
      }
      if (settingsRes.ok) {
        setSettings(settingsData.settings || null);
        setAvailability(settingsData.availability || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function runAnticipationAction(
    id: string,
    payload: Record<string, unknown>,
    successMsg: string
  ) {
    setBusyKey(`${payload.action}:${id}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/boletos/anticipations/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Erro ao executar ação.' });
      } else {
        setActionModal(null);
        setFeedback({ kind: 'ok', text: successMsg });
        await loadAll();
      }
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/boletos/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Erro ao salvar configurações.' });
      } else {
        setSettings(d.settings);
        setAvailability(d.availability || []);
        setFeedback({ kind: 'ok', text: 'Configurações de Boleto Parcelado & Antecipação salvas!' });
      }
    } finally {
      setSavingSettings(false);
    }
  }

  // Simulação exemplo para a aba Configurações (carnê de R$ 6.000 em 10x)
  const simExample = useMemo(() => {
    if (!settings) return null;
    const sched = generateInstallmentSchedule({
      valorTratamento: 6000,
      valorEntrada: 0,
      installmentsCount: 10,
      monthlyInterestPercent: 0,
      firstDueDate: addDaysIso(todayIsoDateOnly(), 30),
    });
    return calculateAnticipationQuote({
      installments: sched.installments.map(i => ({
        id: String(i.installmentNumber),
        installmentNumber: i.installmentNumber,
        dueDate: i.dueDate,
        amount: i.amount,
        status: 'PENDING',
        anticipationStatus: 'NONE',
      })),
      settings,
    });
  }, [settings]);

  return (
    <div style={{ padding: '32px 38px', maxWidth: '1320px', margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '22px' }}>
        <div>
          <h1 style={{ margin: '0 0 6px', fontSize: '24px', fontWeight: 800, color: '#0f172a' }}>
            🧾 Boleto Parcelado sem Garantia &amp; Venda de Recebíveis
          </h1>
          <p style={{ margin: 0, fontSize: '14px', color: '#64748b' }}>
            Aprove compras/antecipações de boletos das clínicas, registre pagamentos PIX adiantados e configure taxas de deságio e provedor bancário.
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            onClick={() => setTab('anticipations')}
            style={{ padding: '9px 15px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit', background: tab === 'anticipations' ? '#059669' : '#f1f5f9', color: tab === 'anticipations' ? '#fff' : '#475569' }}
          >
            💰 Vendas / Antecipações ({anticipations.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('plans')}
            style={{ padding: '9px 15px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit', background: tab === 'plans' ? '#4040ca' : '#f1f5f9', color: tab === 'plans' ? '#fff' : '#475569' }}
          >
            🧾 Carnês Emitidos ({plans.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            style={{ padding: '9px 15px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit', background: tab === 'settings' ? '#4040ca' : '#f1f5f9', color: tab === 'settings' ? '#fff' : '#475569' }}
          >
            ⚙ Configurações &amp; Taxas
          </button>
        </div>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '22px' }}>
        <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '12px', padding: '14px 16px' }}>
          <div style={{ fontSize: '11px', fontWeight: 800, color: '#92400e', textTransform: 'uppercase' }}>Vendas Pendentes</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#78350f', marginTop: '4px' }}>
            {antStats?.pendingCount || 0} <span style={{ fontSize: '13px', fontWeight: 600 }}>({fmtBrl(antStats?.totalPendingNet)})</span>
          </div>
        </div>
        <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '12px', padding: '14px 16px' }}>
          <div style={{ fontSize: '11px', fontWeight: 800, color: '#065f46', textTransform: 'uppercase' }}>Total Adiantado (PIX)</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#047857', marginTop: '4px' }}>
            {fmtBrl(antStats?.totalPaidOutNet)}
          </div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px' }}>
          <div style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>Volume em Carnês</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#0f172a', marginTop: '4px' }}>
            {fmtBrl(planStats?.totalFaceIssued)}
          </div>
        </div>
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px' }}>
          <div style={{ fontSize: '11px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase' }}>Boletos Compensados</div>
          <div style={{ fontSize: '22px', fontWeight: 800, color: '#1d4ed8', marginTop: '4px' }}>
            {fmtBrl(planStats?.totalPaid)}
          </div>
        </div>
      </div>

      {feedback && (
        <div style={{ marginBottom: '18px', padding: '12px 16px', borderRadius: '10px', fontSize: '13.5px', fontWeight: 600, background: feedback.kind === 'ok' ? '#ecfdf5' : '#fef2f2', color: feedback.kind === 'ok' ? '#065f46' : '#991b1b', border: `1px solid ${feedback.kind === 'ok' ? '#a7f3d0' : '#fecaca'}` }}>
          {feedback.text}
        </div>
      )}

      {loading ? (
        <div style={{ background: '#fff', borderRadius: '14px', padding: '44px', textAlign: 'center', color: '#64748b', border: '1px solid #e2e8f0' }}>
          Carregando dados…
        </div>
      ) : (
        <>
          {/* ── ABA 1: VENDAS & ANTECIPAÇÕES ───────────────────────────────── */}
          {tab === 'anticipations' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {anticipations.length === 0 ? (
                <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '40px', textAlign: 'center', color: '#64748b' }}>
                  Nenhuma solicitação de venda/antecipação de boletos recebida ainda.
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
                        gap: '16px',
                      }}
                    >
                      <div style={{ flex: '1 1 420px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '5px' }}>
                          <strong style={{ fontSize: '15.5px', color: '#0f172a' }}>{ant.code}</strong>
                          <span style={{ fontSize: '13px', fontWeight: 700, color: '#4338ca' }}>{ant.clinic_nome}</span>
                          <span style={{ fontSize: '12px', color: '#64748b' }}>
                            Carnê {ant.plan_protocol} · Paciente: {ant.patient_nome}
                          </span>
                          <span style={{ fontSize: '11px', fontWeight: 800, color: badge.color, background: badge.bg, border: `1px solid ${badge.border}`, padding: '2px 9px', borderRadius: '99px' }}>
                            {badge.label}
                          </span>
                        </div>
                        <div style={{ fontSize: '13px', color: '#334155' }}>
                          <strong>{ant.installments_count} parcela(s)</strong> (prazo médio ~{ant.average_days_to_due}d) · Face:{' '}
                          <strong>{fmtBrl(ant.face_value)}</strong> · Deságio ({Number(ant.monthly_rate_percent).toFixed(2)}% a.m.):{' '}
                          <strong style={{ color: '#b45309' }}>- {fmtBrl(ant.discount_amount + ant.fixed_fee_amount)}</strong>
                        </div>
                        <div style={{ fontSize: '12.5px', color: '#475569', marginTop: '4px' }}>
                          PIX Clínica: <strong style={{ color: '#0f172a' }}>{ant.pix_key}</strong> ({ant.pix_key_type || 'PIX'}) ·{' '}
                          {getRecourseModeLabel(ant.recourse_mode)}
                        </div>
                        {ant.clinic_notes && (
                          <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px' }}>
                            Nota clínica: <em>{ant.clinic_notes}</em>
                          </div>
                        )}
                        {ant.settlement_reference && (
                          <div style={{ fontSize: '12px', color: '#047857', marginTop: '4px', fontWeight: 700 }}>
                            Liquidado em {fmtDateBr(ant.settled_at)} · Ref.: {ant.settlement_reference}
                          </div>
                        )}
                      </div>

                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                          Líquido a Adiantar (PIX)
                        </div>
                        <div style={{ fontSize: '23px', fontWeight: 900, color: '#047857', marginBottom: '8px' }}>
                          {fmtBrl(ant.net_advance_amount)}
                        </div>
                        {ant.status !== 'PAID_OUT' && ant.status !== 'REJECTED' && ant.status !== 'CANCELLED' && (
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                            {(ant.status === 'REQUESTED' || ant.status === 'COUNTER_OFFER') && (
                              <button
                                type="button"
                                disabled={busyKey === `approve:${ant.id}`}
                                onClick={() =>
                                  runAnticipationAction(
                                    ant.id,
                                    { action: 'approve' },
                                    `Venda ${ant.code} aprovada! Pronta para envio do PIX.`
                                  )
                                }
                                style={{ padding: '7px 11px', borderRadius: '8px', border: 'none', background: '#0369a1', color: '#fff', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                              >
                                ✓ Aprovar
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setActionModal({
                                  ant,
                                  mode: 'counter_offer',
                                  rateStr: String(ant.monthly_rate_percent || 3.49),
                                  recourseMode: ant.recourse_mode || 'WITH_RECOURSE',
                                  notes: ant.admin_notes || '',
                                  settlementRef: '',
                                  rejectionReason: '',
                                })
                              }
                              style={{ padding: '7px 11px', borderRadius: '8px', border: '1px solid #c7d2fe', background: '#eef2ff', color: '#4338ca', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              ✎ Contraproposta
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setActionModal({
                                  ant,
                                  mode: 'mark_paid_out',
                                  rateStr: String(ant.monthly_rate_percent || 3.49),
                                  recourseMode: ant.recourse_mode || 'WITH_RECOURSE',
                                  notes: ant.admin_notes || '',
                                  settlementRef: `PIX-${ant.code}`,
                                  rejectionReason: '',
                                })
                              }
                              style={{ padding: '7px 11px', borderRadius: '8px', border: 'none', background: '#059669', color: '#fff', fontSize: '12px', fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              💸 Marcar PIX Pago
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setActionModal({
                                  ant,
                                  mode: 'reject',
                                  rateStr: String(ant.monthly_rate_percent || 3.49),
                                  recourseMode: ant.recourse_mode || 'WITH_RECOURSE',
                                  notes: '',
                                  settlementRef: '',
                                  rejectionReason: '',
                                })
                              }
                              style={{ padding: '7px 11px', borderRadius: '8px', border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              Recusar
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* ── ABA 2: TODOS OS CARNÊS ─────────────────────────────────────── */}
          {tab === 'plans' && (
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', overflow: 'hidden' }}>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                  <thead>
                    <tr style={{ background: '#f8fafc', textAlign: 'left', color: '#475569' }}>
                      <th style={{ padding: '12px 14px' }}>Protocolo</th>
                      <th style={{ padding: '12px 14px' }}>Clínica</th>
                      <th style={{ padding: '12px 14px' }}>Paciente</th>
                      <th style={{ padding: '12px 14px' }}>Parcelas</th>
                      <th style={{ padding: '12px 14px' }}>Total</th>
                      <th style={{ padding: '12px 14px' }}>Pagas / Vendidas</th>
                      <th style={{ padding: '12px 14px' }}>Status</th>
                      <th style={{ padding: '12px 14px', textAlign: 'right' }}>Link</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plans.length === 0 ? (
                      <tr>
                        <td colSpan={8} style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>
                          Nenhum carnê emitido ainda.
                        </td>
                      </tr>
                    ) : (
                      plans.map(p => (
                        <tr key={p.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                          <td style={{ padding: '11px 14px', fontWeight: 700 }}>{p.protocol}</td>
                          <td style={{ padding: '11px 14px' }}>{p.clinic_nome}</td>
                          <td style={{ padding: '11px 14px' }}>{p.patient_nome}</td>
                          <td style={{ padding: '11px 14px' }}>{p.installments_count}x</td>
                          <td style={{ padding: '11px 14px', fontWeight: 700 }}>{fmtBrl(p.valor_total_parcelas)}</td>
                          <td style={{ padding: '11px 14px' }}>
                            <span style={{ color: '#047857', fontWeight: 700 }}>{p.summary?.paidCount || 0} pagas</span>
                            {' · '}
                            <span style={{ color: '#6d28d9', fontWeight: 700 }}>{p.summary?.anticipatedCount || 0} vendidas</span>
                          </td>
                          <td style={{ padding: '11px 14px', fontWeight: 700 }}>{p.status}</td>
                          <td style={{ padding: '11px 14px', textAlign: 'right' }}>
                            <a href={p.publicUrl} target="_blank" rel="noopener noreferrer" style={{ color: '#4338ca', fontWeight: 700, textDecoration: 'none' }}>
                              Abrir carnê ↗
                            </a>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ── ABA 3: CONFIGURAÇÕES & TAXAS ───────────────────────────────── */}
          {tab === 'settings' && settings && (
            <form
              onSubmit={handleSaveSettings}
              style={{ display: 'grid', gridTemplateColumns: '1fr minmax(280px, 360px)', gap: '20px', alignItems: 'start' }}
            >
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '22px', display: 'grid', gap: '16px' }}>
                <div>
                  <h2 style={{ margin: '0 0 10px', fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>
                    1. Provedor de Emissão de Boletos Bancários
                  </h2>
                  <div style={{ display: 'grid', gap: '10px' }}>
                    {BOLETO_PROVIDERS.map(prov => {
                      const avail = availability.find(a => a.id === prov.id);
                      const selected = settings.active_provider === prov.id;
                      return (
                        <label
                          key={prov.id}
                          style={{
                            display: 'block',
                            padding: '13px 14px',
                            borderRadius: '10px',
                            border: `2px solid ${selected ? '#4040ca' : '#e2e8f0'}`,
                            background: selected ? '#eef2ff' : '#fff',
                            cursor: 'pointer',
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <input
                                type="radio"
                                name="active_provider"
                                checked={selected}
                                onChange={() => setSettings({ ...settings, active_provider: prov.id })}
                              />
                              <strong style={{ color: '#1c1d4c', fontSize: '14px' }}>{prov.label}</strong>
                            </div>
                            <span style={{ fontSize: '11px', fontWeight: 700, color: avail?.configured ? '#047857' : '#b45309' }}>
                              {avail?.configured ? '● Conectado' : '○ Não configurado'}
                            </span>
                          </div>
                          <p style={{ margin: '5px 0 2px 22px', fontSize: '12.5px', color: '#475569' }}>{prov.description}</p>
                          <div style={{ marginLeft: '22px', fontSize: '11.5px', color: '#64748b' }}>{avail?.reason || prov.envHint}</div>
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                  <h2 style={{ margin: '0 0 10px', fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>
                    2. Regras de Venda / Antecipação de Boletos
                  </h2>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px', fontWeight: 700, color: '#0f172a', marginBottom: '12px', cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={settings.anticipation_enabled}
                      onChange={e => setSettings({ ...settings, anticipation_enabled: e.target.checked })}
                    />
                    Habilitar botão &ldquo;Vender boletos para receber adiantado&rdquo; nas clínicas
                  </label>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '12px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Taxa de deságio (% a.m.)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={settings.anticipation_monthly_rate_percent}
                        onChange={e => setSettings({ ...settings, anticipation_monthly_rate_percent: Number(e.target.value) })}
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Deságio mínimo (%)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={settings.anticipation_min_discount_percent}
                        onChange={e => setSettings({ ...settings, anticipation_min_discount_percent: Number(e.target.value) })}
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Taxa fixa por operação (R$)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        value={settings.anticipation_fixed_fee_brl}
                        onChange={e => setSettings({ ...settings, anticipation_fixed_fee_brl: Number(e.target.value) })}
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Máximo de parcelas
                      </label>
                      <input
                        type="number"
                        min={2}
                        max={24}
                        value={settings.max_installments}
                        onChange={e => setSettings({ ...settings, max_installments: Number(e.target.value) })}
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Dias mínimos p/ vencer
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={60}
                        value={settings.anticipation_min_days_to_due}
                        onChange={e => setSettings({ ...settings, anticipation_min_days_to_due: Number(e.target.value) })}
                        style={inputStyle}
                      />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                        Modalidade da cessão
                      </label>
                      <select
                        value={settings.anticipation_recourse_mode}
                        onChange={e => setSettings({ ...settings, anticipation_recourse_mode: e.target.value as RecourseMode })}
                        style={inputStyle}
                      >
                        <option value="WITH_RECOURSE">Com coobrigação da clínica</option>
                        <option value="WITHOUT_RECOURSE">Sem coobrigação (definitiva)</option>
                      </select>
                    </div>
                  </div>

                  <div style={{ marginTop: '12px' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                      Prazo exibido à clínica (SLA do PIX adiantado)
                    </label>
                    <input
                      value={settings.anticipation_sla_label}
                      onChange={e => setSettings({ ...settings, anticipation_sla_label: e.target.value })}
                      style={inputStyle}
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingSettings}
                  style={{ padding: '11px 18px', borderRadius: '10px', border: 'none', background: '#4040ca', color: '#fff', fontWeight: 800, fontSize: '14px', cursor: 'pointer', fontFamily: 'inherit', justifySelf: 'start' }}
                >
                  {savingSettings ? 'Salvando…' : '💾 Salvar configurações'}
                </button>
              </div>

              {/* Simulador ao vivo das taxas */}
              {simExample && (
                <div style={{ background: '#f8fafc', border: '1.5px solid #cbd5e1', borderRadius: '14px', padding: '18px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 800, color: '#4338ca', textTransform: 'uppercase', marginBottom: '6px' }}>
                    Simulação (Carnê de R$ 6.000 em 10x)
                  </div>
                  <div style={{ fontSize: '13px', color: '#334155', display: 'grid', gap: '6px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Face dos 10 boletos</span>
                      <strong>{fmtBrl(simExample.faceValue)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span>Prazo médio</span>
                      <strong>~{simExample.averageDaysToDue} dias</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#b45309' }}>
                      <span>Deságio ({simExample.effectiveDiscountPercent.toFixed(2)}%)</span>
                      <strong>- {fmtBrl(simExample.discountAmount + simExample.fixedFeeAmount)}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: '8px', borderTop: '1px dashed #cbd5e1', color: '#047857', fontSize: '15px' }}>
                      <strong>PIX Adiantado p/ Clínica</strong>
                      <strong>{fmtBrl(simExample.netAdvanceAmount)}</strong>
                    </div>
                  </div>
                </div>
              )}
            </form>
          )}
        </>
      )}

      {/* Modal de Ação Admin */}
      {actionModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 70, padding: '16px' }}>
          <div style={{ background: '#fff', borderRadius: '16px', maxWidth: '480px', width: '100%', padding: '22px' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '18px', fontWeight: 800, color: '#0f172a' }}>
              {actionModal.mode === 'counter_offer'
                ? `Contraproposta — ${actionModal.ant.code}`
                : actionModal.mode === 'mark_paid_out'
                  ? `Confirmar PIX Adiantado — ${actionModal.ant.code}`
                  : `Recusar venda — ${actionModal.ant.code}`}
            </h3>

            {actionModal.mode === 'counter_offer' && (
              <div style={{ display: 'grid', gap: '10px', marginBottom: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>Nova taxa de deságio (% a.m.)</label>
                  <input
                    type="number"
                    step="0.01"
                    value={actionModal.rateStr}
                    onChange={e => setActionModal({ ...actionModal, rateStr: e.target.value })}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>Modalidade da cessão</label>
                  <select
                    value={actionModal.recourseMode}
                    onChange={e => setActionModal({ ...actionModal, recourseMode: e.target.value as RecourseMode })}
                    style={inputStyle}
                  >
                    <option value="WITH_RECOURSE">Com coobrigação</option>
                    <option value="WITHOUT_RECOURSE">Sem coobrigação (definitiva)</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>Mensagem para a clínica</label>
                  <input
                    value={actionModal.notes}
                    onChange={e => setActionModal({ ...actionModal, notes: e.target.value })}
                    placeholder="Ex: Condição ajustada conforme prazo médio"
                    style={inputStyle}
                  />
                </div>
              </div>
            )}

            {actionModal.mode === 'mark_paid_out' && (
              <div style={{ display: 'grid', gap: '10px', marginBottom: '14px' }}>
                <div style={{ padding: '10px 12px', borderRadius: '8px', background: '#ecfdf5', color: '#065f46', fontSize: '13px' }}>
                  Confirmando pagamento PIX de <strong>{fmtBrl(actionModal.ant.net_advance_amount)}</strong> para chave <strong>{actionModal.ant.pix_key}</strong> ({actionModal.ant.clinic_nome}).
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>Referência / ID do comprovante PIX</label>
                  <input
                    value={actionModal.settlementRef}
                    onChange={e => setActionModal({ ...actionModal, settlementRef: e.target.value })}
                    style={inputStyle}
                  />
                </div>
              </div>
            )}

            {actionModal.mode === 'reject' && (
              <div style={{ marginBottom: '14px' }}>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }}>Motivo da recusa</label>
                <input
                  value={actionModal.rejectionReason}
                  onChange={e => setActionModal({ ...actionModal, rejectionReason: e.target.value })}
                  placeholder="Ex: Restrição cadastral / prazo fora da política"
                  style={inputStyle}
                />
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setActionModal(null)}
                style={{ padding: '9px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#475569', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  if (actionModal.mode === 'counter_offer') {
                    runAnticipationAction(
                      actionModal.ant.id,
                      {
                        action: 'counter_offer',
                        overrideMonthlyRatePercent: Number(actionModal.rateStr),
                        overrideRecourseMode: actionModal.recourseMode,
                        adminNotes: actionModal.notes,
                      },
                      'Contraproposta enviada para a clínica!'
                    );
                  } else if (actionModal.mode === 'mark_paid_out') {
                    runAnticipationAction(
                      actionModal.ant.id,
                      {
                        action: 'mark_paid_out',
                        settlementReference: actionModal.settlementRef,
                        adminNotes: actionModal.notes,
                      },
                      'PIX adiantado confirmado e parcelas marcadas como vendidas!'
                    );
                  } else {
                    runAnticipationAction(
                      actionModal.ant.id,
                      {
                        action: 'reject',
                        rejectionReason: actionModal.rejectionReason,
                      },
                      'Solicitação recusada e boletos liberados novamente para a clínica.'
                    );
                  }
                }}
                style={{ padding: '9px 16px', borderRadius: '8px', border: 'none', background: actionModal.mode === 'reject' ? '#dc2626' : '#059669', color: '#fff', fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
