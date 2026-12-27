'use client';
// src/app/admin/cartao-links/page.tsx
// Backoffice Benavera: gestão global de Cartão Parcelado via Link, Repasses PIX e configuração da intermediadora

import React, { useState, useEffect, useCallback } from 'react';
import {
  CARD_LINK_PROVIDERS,
  calculateCardLinkPricing,
  type CardLinkProvider,
  type CardLinkSettingsDTO,
} from '@/lib/card-links/pricing';

function fmtBrl(v: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function fmtDateTime(d: string | null | undefined): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function AdminCartaoLinksPage() {
  const [tab, setTab] = useState<'links' | 'settings' | 'backup'>('links');
  const [loading, setLoading] = useState(true);
  const [links, setLinks] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [settings, setSettings] = useState<CardLinkSettingsDTO | null>(null);
  const [availability, setAvailability] = useState<Array<{ id: CardLinkProvider; configured: boolean; reason: string }>>([]);
  const [transparentReady, setTransparentReady] = useState(false);
  const [backupOverview, setBackupOverview] = useState<any>(null);
  const [runningBackup, setRunningBackup] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expandedAdminSmartId, setExpandedAdminSmartId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [linksRes, settingsRes, backupRes] = await Promise.all([
        fetch('/api/card-links', { cache: 'no-store' }),
        fetch('/api/admin/card-links/settings', { cache: 'no-store' }),
        fetch('/api/admin/financial-backup', { cache: 'no-store' }),
      ]);
      const linksData = await linksRes.json().catch(() => ({}));
      const settingsData = await settingsRes.json().catch(() => ({}));
      const backupData = await backupRes.json().catch(() => ({}));
      if (linksRes.ok) {
        setLinks(linksData.links || []);
        setStats(linksData.stats || null);
      }
      if (settingsRes.ok) {
        setSettings(settingsData.settings || null);
        setAvailability(settingsData.availability || []);
        setTransparentReady(Boolean(settingsData.transparentCheckoutReady));
      }
      if (backupRes.ok) {
        setBackupOverview(backupData);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  async function handleRunManualBackup() {
    setRunningBackup(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/financial-backup', { method: 'POST' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Erro ao executar backup no banco separado.' });
      } else {
        setBackupOverview(d);
        setFeedback({
          kind: 'ok',
          text: `Backup salvo no banco separado (${d.backup?.targetHost}) — ${d.backup?.clinicsCount} clínica(s), ${d.backup?.recordsCount} registro(s), SHA-256 ${String(d.backup?.payloadSha256 || '').slice(0, 12)}…`,
        });
      }
    } finally {
      setRunningBackup(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSavingSettings(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/card-links/settings', {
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
        setTransparentReady(Boolean(d.transparentCheckoutReady));
        setFeedback({ kind: 'ok', text: 'Configurações de Cartão Parcelado via Link salvas com sucesso!' });
      }
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleLinkAction(
    id: string,
    action:
      | 'sync'
      | 'mark_payout_paid'
      | 'cancel'
      | 'request_dunning'
      | 'request_cycle_anticipation'
      | 'mark_cycle_payout_paid',
    extra?: Record<string, unknown>
  ) {
    setBusyId(`${action}:${extra?.cycleId || id}`);
    setFeedback(null);
    try {
      const res = await fetch(`/api/card-links/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(extra || {}) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Erro ao executar ação.' });
      } else {
        const msgMap: Record<string, string> = {
          mark_payout_paid: 'Repasse PIX para a clínica marcado como pago!',
          sync: 'Status sincronizado com a intermediadora.',
          cancel: 'Link cancelado.',
          request_dunning: `Negativação Serasa solicitada no Asaas (${d.dunning?.id || 'enviada'}).`,
          request_cycle_anticipation: `Antecipação da parcela solicitada no Asaas (${d.anticipation?.id || 'enviada'}).`,
          mark_cycle_payout_paid: 'Repasse PIX da parcela marcado como concluído!',
        };
        setFeedback({ kind: 'ok', text: msgMap[action] || 'Ação concluída.' });
        await loadAll();
      }
    } finally {
      setBusyId(null);
    }
  }

  const simExample = settings
    ? calculateCardLinkPricing({
        netAmount: 5000,
        provider: settings.active_provider,
        feePassThrough: settings.fee_pass_through,
        mdrPercent: settings.mdr_percent,
        fixedFeeBrl: settings.fixed_fee_brl,
        benaveraTakeRatePercent: settings.benavera_take_rate_percent,
        maxInstallments: settings.default_max_installments,
        monthlyInterestEstimatePercent: settings.monthly_interest_estimate_percent,
      })
    : null;

  return (
    <div style={{ padding: '32px 38px', maxWidth: '1320px', margin: '0 auto', fontFamily: 'inherit' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '22px' }}>
        <div>
          <h1 style={{ margin: '0 0 6px', fontSize: '24px', fontWeight: 800, color: '#0f172a' }}>
            💳 Cartão Parcelado via Link
          </h1>
          <p style={{ margin: 0, fontSize: '14px', color: '#64748b' }}>
            Controle global de cobranças no cartão com repasse de taxas (100% líquido), escolha da intermediadora (InfinitePay, Mercado Pago ou Asaas) e repasses PIX às clínicas.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={() => setTab('links')}
            style={{ padding: '9px 16px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit', background: tab === 'links' ? '#4040ca' : '#f1f5f9', color: tab === 'links' ? '#fff' : '#475569' }}
          >
            Cobranças &amp; Repasses ({links.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            style={{ padding: '9px 16px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit', background: tab === 'settings' ? '#4040ca' : '#f1f5f9', color: tab === 'settings' ? '#fff' : '#475569' }}
          >
            ⚙ Intermediadora &amp; Taxas
          </button>
          <button
            type="button"
            onClick={() => setTab('backup')}
            style={{ padding: '9px 16px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '13px', cursor: 'pointer', fontFamily: 'inherit', background: tab === 'backup' ? '#059669' : '#f1f5f9', color: tab === 'backup' ? '#fff' : '#475569' }}
          >
            🛡 Backup Horário (1h)
          </button>
        </div>
      </div>

      {feedback && (
        <div style={{ marginBottom: '18px', padding: '12px 16px', borderRadius: '10px', fontSize: '13px', fontWeight: 600, background: feedback.kind === 'ok' ? '#ecfdf5' : '#fef2f2', color: feedback.kind === 'ok' ? '#065f46' : '#991b1b', border: `1px solid ${feedback.kind === 'ok' ? '#a7f3d0' : '#fecaca'}` }}>
          {feedback.text}
        </div>
      )}

      {stats && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px', marginBottom: '22px' }}>
          {[
            { label: 'Volume líquido pago', val: fmtBrl(stats.paidNetTotal), color: '#059669' },
            { label: 'Volume bruto cartão', val: fmtBrl(stats.paidGrossTotal), color: '#1c1d4c' },
            { label: 'Repasses PIX pendentes', val: `${stats.pendingPayoutCount} (${fmtBrl(stats.pendingPayoutNet)})`, color: '#d97706' },
            { label: 'Links pendentes', val: `${stats.pendingCount} (${fmtBrl(stats.pendingNetTotal)})`, color: '#4f46e5' },
          ].map(k => (
            <div key={k.label} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px 18px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{k.label}</div>
              <div style={{ fontSize: '20px', fontWeight: 800, color: k.color, marginTop: '4px' }}>{k.val}</div>
            </div>
          ))}
        </div>
      )}

      {tab === 'links' && (
        <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '22px' }}>
          {loading ? (
            <p style={{ color: '#94a3b8' }}>Carregando…</p>
          ) : links.length === 0 ? (
            <p style={{ color: '#94a3b8', margin: 0 }}>Nenhum link de cartão gerado ainda pelas clínicas.</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {links.map(item => (
                <div key={item.id} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', background: '#fafbff' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
                    <div>
                      <div style={{ fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                        {item.patient_nome}{' '}
                        <span style={{ fontSize: '12px', fontWeight: 600, color: '#64748b' }}>· {item.clinic_nome}</span>
                      </div>
                      <div style={{ fontSize: '13px', color: '#475569', marginTop: '2px' }}>
                        {item.descricao} · Gateway: <strong>{item.provider}</strong> · Até {item.max_installments}x · {fmtDateTime(item.created_at)}
                      </div>
                      {item.clinic_chave_pix && (
                        <div style={{ fontSize: '12px', color: '#4338ca', marginTop: '3px' }}>
                          Chave PIX da clínica: <strong>{item.clinic_chave_pix}</strong>
                          {item.clinic_banco ? ` (${item.clinic_banco})` : ''}
                        </div>
                      )}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>Líquido clínica / Bruto gateway</div>
                      <div style={{ fontSize: '17px', fontWeight: 900, color: '#059669' }}>
                        {fmtBrl(item.net_amount)}{' '}
                        <span style={{ fontSize: '12px', color: '#64748b', fontWeight: 600 }}>/ {fmtBrl(item.gross_amount)}</span>
                      </div>
                      <div style={{ fontSize: '11.5px', fontWeight: 700, color: item.status === 'PAID' ? '#047857' : '#b45309', marginTop: '2px' }}>
                        {item.status}{item.paid_installments ? ` (${item.paid_installments}x)` : ''} · Repasse: {item.payout_status}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => handleLinkAction(item.id, 'sync')}
                      disabled={busyId === `sync:${item.id}`}
                      style={{ padding: '6px 12px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '7px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                    >
                      ↻ Sincronizar
                    </button>
                    {item.status === 'PAID' && item.payout_status !== 'PAID_OUT' && (
                      <button
                        type="button"
                        onClick={() => handleLinkAction(item.id, 'mark_payout_paid')}
                        disabled={busyId === `mark_payout_paid:${item.id}`}
                        style={{ padding: '6px 12px', background: '#059669', color: '#fff', border: 'none', borderRadius: '7px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                      >
                        ✓ Marcar repasse PIX concluído
                      </button>
                    )}
                    <a
                      href={item.public_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ padding: '6px 12px', background: '#eef2ff', color: '#4338ca', borderRadius: '7px', fontSize: '12px', fontWeight: 700, textDecoration: 'none' }}
                    >
                      Abrir link ↗
                    </a>
                    {item.payment_mode === 'SMART_INSTALLMENT' && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedAdminSmartId(expandedAdminSmartId === item.id ? null : item.id)
                        }
                        style={{ padding: '6px 12px', background: '#ede9fe', color: '#5b21b6', border: '1px solid #c4b5fd', borderRadius: '7px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                      >
                        ⚡ Ciclos ({item.smart_cycles_paid || 0}/{item.smart_cycles_total || item.smart_cycles?.length || 0})
                      </button>
                    )}
                  </div>

                  {item.payment_mode === 'SMART_INSTALLMENT' && expandedAdminSmartId === item.id && (
                    <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #e2e8f0', display: 'grid', gap: '6px' }}>
                      {item.smart_contract_hash && (
                        <div style={{ fontSize: '11.5px', color: '#475569', marginBottom: '4px' }}>
                          <strong>Termo Confissão de Dívida:</strong> {item.smart_contract_version} · IP {item.smart_contract_ip || '—'} · SHA-256 <code>{String(item.smart_contract_hash).slice(0, 24)}…</code>
                        </div>
                      )}
                      {(item.smart_cycles || []).map((cy: any) => {
                        const isPaidCycle = ['CONFIRMED', 'RECEIVED', 'DUNNING_RECEIVED'].includes(cy.status);
                        const isOverdueCycle = cy.status === 'OVERDUE';
                        return (
                          <div key={cy.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', padding: '8px 10px', borderRadius: '8px', background: '#fff', border: '1px solid #e2e8f0', fontSize: '12px' }}>
                            <div>
                              <strong>{cy.cycle_number}/{cy.total_cycles}</strong> · Venc. {cy.due_date} · <strong>{cy.status}</strong> · Bruto {fmtBrl(cy.amount)} · Líq. clínica {fmtBrl(cy.net_clinic_amount)}
                              {cy.anticipation_id && <span style={{ marginLeft: '6px', color: '#4338ca' }}>· Antecip. {cy.anticipation_status}</span>}
                              {cy.dunning_id && <span style={{ marginLeft: '6px', color: '#b91c1c' }}>· Serasa {cy.dunning_status}</span>}
                            </div>
                            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                              {isPaidCycle && cy.asaas_payment_id && !cy.anticipation_id && (
                                <button
                                  type="button"
                                  disabled={busyId === `request_cycle_anticipation:${cy.id}`}
                                  onClick={() => handleLinkAction(item.id, 'request_cycle_anticipation', { cycleId: cy.id })}
                                  style={{ padding: '4px 9px', background: '#4338ca', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                >
                                  Antecipar ciclo (Asaas)
                                </button>
                              )}
                              {isPaidCycle && cy.payout_status !== 'PAID_OUT' && (
                                <button
                                  type="button"
                                  disabled={busyId === `mark_cycle_payout_paid:${cy.id}`}
                                  onClick={() => handleLinkAction(item.id, 'mark_cycle_payout_paid', { cycleId: cy.id })}
                                  style={{ padding: '4px 9px', background: '#059669', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                >
                                  ✓ Repasse PIX pago
                                </button>
                              )}
                              {isOverdueCycle && !cy.dunning_id && (
                                <button
                                  type="button"
                                  disabled={busyId === `request_dunning:${cy.id}`}
                                  onClick={() => handleLinkAction(item.id, 'request_dunning', { cycleId: cy.id, dunningType: 'CREDIT_BUREAU' })}
                                  style={{ padding: '4px 9px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                >
                                  ⚖ Negativar Serasa
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'settings' && settings && (
        <form onSubmit={handleSaveSettings} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '24px' }}>
          <h2 style={{ margin: '0 0 14px', fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>
            1. Escolha a Intermediadora Ativa
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px', marginBottom: '22px' }}>
            {CARD_LINK_PROVIDERS.map(p => {
              const av = availability.find(a => a.id === p.id);
              const selected = settings.active_provider === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() =>
                    setSettings(prev =>
                      prev
                        ? {
                            ...prev,
                            active_provider: p.id,
                            mdr_percent: p.defaultMdrPercent,
                            fixed_fee_brl: p.defaultFixedFeeBrl,
                            default_max_installments: Math.min(prev.default_max_installments, p.maxInstallments),
                          }
                        : prev
                    )
                  }
                  style={{
                    textAlign: 'left',
                    padding: '16px',
                    borderRadius: '12px',
                    border: `2px solid ${selected ? '#4040ca' : '#e2e8f0'}`,
                    background: selected ? '#f0f4ff' : '#fff',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', marginBottom: '6px' }}>
                    <span style={{ fontSize: '14px', fontWeight: 800, color: '#0f172a' }}>{p.shortLabel}</span>
                    <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '14px', background: av?.configured ? '#ecfdf5' : '#fffbeb', color: av?.configured ? '#047857' : '#b45309' }}>
                      {av?.configured ? '✓ Conectado' : '⚠ Configurar'}
                    </span>
                  </div>
                  <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#475569', lineHeight: 1.45 }}>{p.description}</p>
                  <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                    <strong>Até {p.maxInstallments}x</strong> · {p.settlementLabel}
                  </div>
                  <div style={{ fontSize: '11px', color: av?.configured ? '#047857' : '#92400e', marginTop: '4px' }}>
                    {av?.reason || p.envHint}
                  </div>
                </button>
              );
            })}
          </div>

          <h2 style={{ margin: '0 0 14px', fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>
            2. Checkout Transparente (Mercado Pago), Credencial InfinitePay &amp; Taxas
          </h2>

          <div
            style={{
              marginBottom: '16px',
              padding: '14px 16px',
              borderRadius: '12px',
              background: transparentReady ? '#ecfdf5' : '#fffbeb',
              border: `1px solid ${transparentReady ? '#a7f3d0' : '#fcd34d'}`,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
              <label style={{ fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>
                Public Key do Mercado Pago (para Checkout Transparente em /pagar/[code])
              </label>
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: 800,
                  padding: '3px 9px',
                  borderRadius: '99px',
                  background: transparentReady ? '#d1fae5' : '#fef3c7',
                  color: transparentReady ? '#065f46' : '#92400e',
                }}
              >
                {transparentReady ? '● Checkout Transparente Ativo' : '⚠ Cole sua Public Key para ativar o Brick Transparente'}
              </span>
            </div>
            <input
              type="text"
              value={settings.mercadopago_public_key || ''}
              onChange={e => setSettings({ ...settings, mercadopago_public_key: e.target.value })}
              placeholder="APP_USR-xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx (opcional se já estiver na Vercel)"
              style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13.5px', boxSizing: 'border-box', background: '#fff' }}
            />
            <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '6px' }}>
              Quando configurada (aqui ou via <code>NEXT_PUBLIC_MERCADOPAGO_PUBLIC_KEY</code> na Vercel), o paciente digita o cartão e escolhe as parcelas diretamente dentro do checkout Benavera, sem redirecionamento, além de poder pagar por PIX instantâneo.
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '18px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                InfiniteTag (handle InfinitePay)
              </label>
              <input
                type="text"
                value={settings.infinitepay_handle || ''}
                onChange={e => setSettings({ ...settings, infinitepay_handle: e.target.value })}
                placeholder="ex: benavera (sem @)"
                style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13.5px', boxSizing: 'border-box' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                Máximo de parcelas padrão
              </label>
              <input
                type="number"
                min={1}
                max={21}
                value={settings.default_max_installments}
                onChange={e => setSettings({ ...settings, default_max_installments: Number(e.target.value) })}
                style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13.5px', boxSizing: 'border-box' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                Taxa base MDR do gateway (%)
              </label>
              <input
                type="number"
                step="0.01"
                value={settings.mdr_percent}
                onChange={e => setSettings({ ...settings, mdr_percent: Number(e.target.value) })}
                style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13.5px', boxSizing: 'border-box' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                Taxa fixa por transação (R$)
              </label>
              <input
                type="number"
                step="0.01"
                value={settings.fixed_fee_brl}
                onChange={e => setSettings({ ...settings, fixed_fee_brl: Number(e.target.value) })}
                style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13.5px', boxSizing: 'border-box' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                Take Rate Benavera (% extra)
              </label>
              <input
                type="number"
                step="0.1"
                value={settings.benavera_take_rate_percent}
                onChange={e => setSettings({ ...settings, benavera_take_rate_percent: Number(e.target.value) })}
                style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13.5px', boxSizing: 'border-box' }}
              />
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#334155', marginBottom: '5px' }}>
                Juros médio estimado (simulação % a.m.)
              </label>
              <input
                type="number"
                step="0.01"
                value={settings.monthly_interest_estimate_percent}
                onChange={e => setSettings({ ...settings, monthly_interest_estimate_percent: Number(e.target.value) })}
                style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '13.5px', boxSizing: 'border-box' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', marginBottom: '22px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px', fontWeight: 600, color: '#0f172a', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={settings.fee_pass_through}
                onChange={e => setSettings({ ...settings, fee_pass_through: e.target.checked })}
                style={{ width: 17, height: 17 }}
              />
              Repassar 100% das taxas ao pagador (clínica recebe valor total líquido sem descontos)
            </label>
          </div>

          {/* 3. Controle Global: Cartão em Parcela Inteligente (Asaas Recorrente sem limite total) */}
          <div style={{ marginBottom: '20px', padding: '18px', borderRadius: '12px', background: '#f5f3ff', border: '1.5px solid #c4b5fd' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
              <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#3b0764' }}>
                3. Cartão em Parcela Inteligente (Asaas Recorrente sem ocupar limite total)
              </h2>
              <span style={{
                fontSize: '11px',
                fontWeight: 800,
                padding: '3px 10px',
                borderRadius: '99px',
                background: availability.find(a => a.id === 'asaas')?.configured ? '#ecfdf5' : '#fffbeb',
                color: availability.find(a => a.id === 'asaas')?.configured ? '#047857' : '#b45309',
              }}>
                {availability.find(a => a.id === 'asaas')?.configured ? '● Asaas Conectado' : '⚠ Defina ASAAS_API_KEY na Vercel'}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '14px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13.5px', fontWeight: 700, color: '#1e1b4b', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.smart_installment_enabled ?? true)}
                  onChange={e => setSettings({ ...settings, smart_installment_enabled: e.target.checked })}
                  style={{ width: 17, height: 17 }}
                />
                Permitir que clínicas habilitem Cartão em Parcela Inteligente (opcional por clínica e por link)
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.smart_installment_dunning_enabled ?? true)}
                  onChange={e => setSettings({ ...settings, smart_installment_dunning_enabled: e.target.checked })}
                  style={{ width: 16, height: 16 }}
                />
                Habilitar Negativação Serasa / Cobrança Extrajudicial via Asaas Dunning em parcelas vencidas
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={Boolean(settings.smart_installment_auto_anticipate_cycle ?? false)}
                  onChange={e => setSettings({ ...settings, smart_installment_auto_anticipate_cycle: e.target.checked })}
                  style={{ width: 16, height: 16 }}
                />
                Solicitar antecipação automática no Asaas a cada parcela mensal capturada (D+2 por ciclo)
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#3b0764', marginBottom: '4px' }}>
                  Máximo de parcelas recorrentes
                </label>
                <input
                  type="number"
                  min={2}
                  max={24}
                  value={settings.smart_installment_max_cycles ?? 12}
                  onChange={e => setSettings({ ...settings, smart_installment_max_cycles: Number(e.target.value) })}
                  style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #c4b5fd', background: '#fff', fontSize: '13.5px', boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#3b0764', marginBottom: '4px' }}>
                  Taxa base Asaas Recorrente (%)
                </label>
                <input
                  type="number"
                  step="0.01"
                  value={settings.smart_installment_monthly_fee_percent ?? 2.99}
                  onChange={e => setSettings({ ...settings, smart_installment_monthly_fee_percent: Number(e.target.value) })}
                  style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #c4b5fd', background: '#fff', fontSize: '13.5px', boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#3b0764', marginBottom: '4px' }}>
                  Multa moratória atraso (%, máx. 2%)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={2}
                  value={settings.smart_installment_fine_percent ?? 2.0}
                  onChange={e => setSettings({ ...settings, smart_installment_fine_percent: Number(e.target.value) })}
                  style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #c4b5fd', background: '#fff', fontSize: '13.5px', boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#3b0764', marginBottom: '4px' }}>
                  Juros de mora (% a.m.)
                </label>
                <input
                  type="number"
                  step="0.1"
                  min={0}
                  max={2}
                  value={settings.smart_installment_interest_monthly_percent ?? 1.0}
                  onChange={e => setSettings({ ...settings, smart_installment_interest_monthly_percent: Number(e.target.value) })}
                  style={{ width: '100%', padding: '9px 11px', borderRadius: '8px', border: '1px solid #c4b5fd', background: '#fff', fontSize: '13.5px', boxSizing: 'border-box' }}
                />
              </div>
            </div>
          </div>

          {simExample && (
            <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '10px', padding: '14px 16px', marginBottom: '18px', fontSize: '13px', color: '#065f46', lineHeight: 1.55 }}>
              <strong>Exemplo prático (Procedimento de R$ 5.000,00 líquidos):</strong>
              <br />
              • Clínica recebe exatamente: <strong>{fmtBrl(simExample.netAmount)}</strong> (zero descontos)
              <br />
              • Valor base enviado à intermediadora ({settings.active_provider}): <strong>{fmtBrl(simExample.grossAmount)}</strong>
              {simExample.benaveraFeeAmount > 0 ? ` · Receita Benavera: ${fmtBrl(simExample.benaveraFeeAmount)}` : ''}
            </div>
          )}

          <button
            type="submit"
            disabled={savingSettings}
            style={{
              padding: '12px 24px',
              background: '#4040ca',
              color: '#fff',
              border: 'none',
              borderRadius: '9px',
              fontSize: '14px',
              fontWeight: 700,
              cursor: savingSettings ? 'not-allowed' : 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {savingSettings ? 'Salvando…' : 'Salvar configurações de Cartão via Link'}
          </button>
        </form>
      )}

      {tab === 'backup' && (
        <div style={{ display: 'grid', gap: '18px' }}>
          <div
            style={{
              background: '#fff',
              border: '1px solid #e2e8f0',
              borderRadius: '14px',
              padding: '22px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '14px',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
                <h2 style={{ margin: 0, fontSize: '17px', fontWeight: 800, color: '#0f172a' }}>
                  🛡 Backup Financeiro Automático em Banco Separado (a cada 1 hora)
                </h2>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 800,
                    padding: '3px 9px',
                    borderRadius: '99px',
                    background: backupOverview?.configured ? '#ecfdf5' : '#fffbeb',
                    color: backupOverview?.configured ? '#047857' : '#b45309',
                  }}
                >
                  {backupOverview?.configured ? '● Banco Separado Conectado' : '⚠ Configurar FINANCIAL_BACKUP_DATABASE_URL'}
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '13px', color: '#475569', lineHeight: 1.5 }}>
                Replica a cada 1 hora (<code>0 * * * *</code>) os saldos exatos de cada clínica (Cartão via Link, Financiamentos e Boletos) + registros individuais com checksum SHA-256 em um banco PostgreSQL separado.
              </p>
              {backupOverview?.targetHost && (
                <div style={{ marginTop: '6px', fontSize: '12px', color: '#047857', fontFamily: 'monospace' }}>
                  Destino isolado: {backupOverview.targetHost}
                </div>
              )}
              {backupOverview?.configReason && (
                <div style={{ marginTop: '6px', fontSize: '12px', color: '#b45309', fontWeight: 600 }}>
                  {backupOverview.configReason}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={runningBackup || !backupOverview?.configured}
              onClick={handleRunManualBackup}
              style={{
                padding: '11px 18px',
                borderRadius: '10px',
                border: 'none',
                background: runningBackup || !backupOverview?.configured ? '#94a3b8' : '#059669',
                color: '#fff',
                fontWeight: 800,
                fontSize: '13.5px',
                cursor: runningBackup || !backupOverview?.configured ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {runningBackup ? 'Replicando dados…' : '⚡ Executar backup agora'}
            </button>
          </div>

          <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px', overflow: 'hidden' }}>
            <div style={{ padding: '14px 18px', borderBottom: '1px solid #e2e8f0', fontWeight: 800, fontSize: '14px', color: '#0f172a' }}>
              Snapshots verificados no banco separado ({backupOverview?.remoteSnapshots?.length || 0})
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', textAlign: 'left', color: '#475569' }}>
                    <th style={{ padding: '10px 14px' }}>Data / Hora</th>
                    <th style={{ padding: '10px 14px' }}>Chave</th>
                    <th style={{ padding: '10px 14px' }}>Clínicas</th>
                    <th style={{ padding: '10px 14px' }}>Registros</th>
                    <th style={{ padding: '10px 14px' }}>Cartão Líquido</th>
                    <th style={{ padding: '10px 14px' }}>Total Consolidado Clínicas</th>
                    <th style={{ padding: '10px 14px' }}>Integridade SHA-256</th>
                  </tr>
                </thead>
                <tbody>
                  {!backupOverview?.remoteSnapshots?.length ? (
                    <tr>
                      <td colSpan={7} style={{ padding: '28px', textAlign: 'center', color: '#64748b' }}>
                        {backupOverview?.remoteError || 'Nenhum snapshot registrado ainda no banco separado.'}
                      </td>
                    </tr>
                  ) : (
                    backupOverview.remoteSnapshots.map((s: any) => (
                      <tr key={s.id} style={{ borderTop: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '10px 14px', fontWeight: 600 }}>{fmtDateTime(s.created_at)}</td>
                        <td style={{ padding: '10px 14px', fontFamily: 'monospace' }}>{s.snapshot_key}</td>
                        <td style={{ padding: '10px 14px' }}>{s.clinics_count}</td>
                        <td style={{ padding: '10px 14px' }}>{s.records_count}</td>
                        <td style={{ padding: '10px 14px', fontWeight: 700, color: '#047857' }}>{fmtBrl(s.total_card_paid_net)}</td>
                        <td style={{ padding: '10px 14px', fontWeight: 800, color: '#1c1d4c' }}>{fmtBrl(s.grand_total_clinic_net)}</td>
                        <td style={{ padding: '10px 14px', fontFamily: 'monospace', fontSize: '11px', color: '#475569' }}>
                          {String(s.payload_sha256 || '').slice(0, 16)}…
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
