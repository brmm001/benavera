'use client';
// src/app/cartao-link/page.tsx
// Emissão e gestão de links de pagamento parcelado no cartão (clínica recebe 100% líquido sem descontos)

import React, { useState, useEffect, useCallback } from 'react';
import { formatCpfCnpj, formatPhoneBR } from '@/lib/financing-fields';
import {
  calculateCardLinkPricing,
  normalizeCardLinkProvider,
} from '@/lib/card-links/pricing';
import { calculateSmartInstallmentPlan } from '@/lib/card-links/smart-installment-math';

function fmtBrl(v: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function fmtDateTime(d: string | null | undefined): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function parseMoney(str: string): number {
  return parseFloat(str.replace(/[R$\s.]/g, '').replace(',', '.')) || 0;
}

const STATUS_BADGE: Record<string, { label: string; color: string; bg: string; border: string }> = {
  PENDING: { label: 'Aguardando pagamento', color: '#b45309', bg: '#fffbeb', border: '#fcd34d' },
  ACTIVE_RECURRING: { label: '⚡ Parcela Inteligente ativa', color: '#4338ca', bg: '#eef2ff', border: '#c7d2fe' },
  OVERDUE_RECURRING: { label: '⚠️ Parcela Inteligente em atraso', color: '#b91c1c', bg: '#fef2f2', border: '#fca5a5' },
  PAID: { label: 'Pago integralmente', color: '#047857', bg: '#ecfdf5', border: '#a7f3d0' },
  CANCELLED: { label: 'Cancelado', color: '#64748b', bg: '#f1f5f9', border: '#cbd5e1' },
  EXPIRED: { label: 'Expirado', color: '#64748b', bg: '#f1f5f9', border: '#cbd5e1' },
  REFUNDED: { label: 'Estornado', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
  CHARGEBACK: { label: 'Contestação', color: '#dc2626', bg: '#fef2f2', border: '#fecaca' },
};

const CYCLE_STATUS_LABEL: Record<string, { label: string; color: string; bg: string }> = {
  SCHEDULED: { label: 'Agendada', color: '#475569', bg: '#f1f5f9' },
  CONFIRMED: { label: 'Confirmada', color: '#047857', bg: '#ecfdf5' },
  RECEIVED: { label: 'Liquidada', color: '#047857', bg: '#dcfce7' },
  OVERDUE: { label: 'Vencida / Falhou', color: '#b91c1c', bg: '#fef2f2' },
  DUNNING_REQUESTED: { label: 'Negativação Serasa', color: '#9a3412', bg: '#ffedd5' },
  DUNNING_RECEIVED: { label: 'Recuperada', color: '#047857', bg: '#dcfce7' },
  REFUNDED: { label: 'Estornada', color: '#dc2626', bg: '#fef2f2' },
  CHARGEBACK: { label: 'Chargeback', color: '#dc2626', bg: '#fef2f2' },
  CANCELLED: { label: 'Cancelada', color: '#64748b', bg: '#f1f5f9' },
};

export default function CartaoLinkClinicPage() {
  const [loading, setLoading] = useState(true);
  const [links, setLinks] = useState<any[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [pricingConfig, setPricingConfig] = useState<any>(null);
  const [smartConfig, setSmartConfig] = useState<any>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionFeedback, setActionFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [expandedSmartId, setExpandedSmartId] = useState<string | null>(null);

  // Formulário de criação
  const [patientNome, setPatientNome] = useState('');
  const [patientCpf, setPatientCpf] = useState('');
  const [patientCelular, setPatientCelular] = useState('');
  const [patientEmail, setPatientEmail] = useState('');
  const [descricao, setDescricao] = useState('');
  const [valorStr, setValorStr] = useState('');
  const [maxInstallments, setMaxInstallments] = useState(18);
  const [smartEnabled, setSmartEnabled] = useState(false);
  const [smartMaxCycles, setSmartMaxCycles] = useState(12);
  const smartInitRef = React.useRef(false);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    publicUrl: string;
    whatsappUrl: string;
    netAmount: number;
    maxInstallments: number;
    smartEnabled: boolean;
    smartMaxCycles: number | null;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch('/api/card-links', { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(d.error || 'Erro ao carregar links de cartão.');
      } else {
        setLinks(d.links || []);
        setStats(d.stats || null);
        setPricingConfig(d.pricingConfig || null);
        setSmartConfig(d.smartInstallmentConfig || null);
        if (d.smartInstallmentConfig && !smartInitRef.current) {
          smartInitRef.current = true;
          setSmartEnabled(
            Boolean(
              d.smartInstallmentConfig.available && d.smartInstallmentConfig.clinicDefaultEnabled
            )
          );
          setSmartMaxCycles(Number(d.smartInstallmentConfig.clinicDefaultMaxCycles || 12));
        }
        if (d.pricingConfig?.maxInstallments) {
          const allowed = Number(d.pricingConfig.maxInstallments);
          setMaxInstallments(prev => (prev > allowed ? allowed : allowed));
        }
      }
    } catch {
      setLoadError('Erro de conexão ao carregar dados.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const netAmountNum = parseMoney(valorStr);
  const preview = calculateCardLinkPricing({
    netAmount: netAmountNum,
    provider: normalizeCardLinkProvider(pricingConfig?.activeProvider),
    feePassThrough: pricingConfig?.feePassThrough ?? true,
    mdrPercent: Number(pricingConfig?.mdrPercent ?? 4.98),
    fixedFeeBrl: Number(pricingConfig?.fixedFeeBrl ?? 0),
    benaveraTakeRatePercent: Number(pricingConfig?.benaveraTakeRatePercent ?? 0),
    maxInstallments,
    monthlyInterestEstimatePercent: Number(pricingConfig?.monthlyInterestEstimatePercent ?? 2.49),
  });

  const smartPreview =
    smartEnabled && netAmountNum >= 50
      ? calculateSmartInstallmentPlan({
          netTotalAmount: netAmountNum,
          cycles: smartMaxCycles,
          feePassThrough: pricingConfig?.feePassThrough ?? true,
          gatewayMonthlyFeePercent: Number(smartConfig?.monthlyFeePercent ?? 2.99),
          gatewayFixedFeeBrl: 0.49,
          benaveraTakeRatePercent: Number(pricingConfig?.benaveraTakeRatePercent ?? 0),
        })
      : null;

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setCreatedResult(null);

    if (patientNome.trim().length < 3) {
      setFormError('Informe o nome completo do paciente.');
      return;
    }
    if (descricao.trim().length < 3) {
      setFormError('Informe o procedimento/tratamento.');
      return;
    }
    if (netAmountNum < 50) {
      setFormError('O valor líquido mínimo para cartão parcelado via link é R$ 50,00.');
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/card-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientNome: patientNome.trim(),
          patientCpf: patientCpf.trim() || undefined,
          patientCelular: patientCelular.trim() || undefined,
          patientEmail: patientEmail.trim() || undefined,
          descricao: descricao.trim(),
          netAmount: netAmountNum,
          maxInstallments,
          smartInstallmentEnabled: Boolean(smartConfig?.available && smartEnabled),
          smartInstallmentMaxCycles: smartEnabled ? smartMaxCycles : undefined,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        setFormError(d.error || 'Não foi possível gerar o link de cartão.');
        return;
      }

      setCreatedResult({
        publicUrl: d.publicUrl,
        whatsappUrl: d.whatsappUrl,
        netAmount: d.pricing?.netAmount ?? netAmountNum,
        maxInstallments: d.pricing?.maxInstallments ?? maxInstallments,
        smartEnabled: Boolean(d.link?.smart_installment_enabled),
        smartMaxCycles: d.link?.smart_installment_max_cycles ?? null,
      });
      setPatientNome('');
      setPatientCpf('');
      setPatientCelular('');
      setPatientEmail('');
      setDescricao('');
      setValorStr('');
      await loadData();
    } catch {
      setFormError('Erro de conexão ao gerar link.');
    } finally {
      setCreating(false);
    }
  }

  async function handleAction(
    id: string,
    action: 'sync' | 'cancel' | 'request_dunning',
    extra?: Record<string, unknown>
  ) {
    setBusyId(`${action}:${extra?.cycleId || id}`);
    setActionFeedback(null);
    try {
      const res = await fetch(`/api/card-links/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(extra || {}) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionFeedback({ kind: 'err', text: d.error || 'Erro ao executar ação.' });
      } else if (action === 'request_dunning') {
        setActionFeedback({
          kind: 'ok',
          text: `Negativação Serasa solicitada no Asaas (protocolo ${d.dunning?.id || 'registrado'}).`,
        });
      }
      await loadData();
    } finally {
      setBusyId(null);
    }
  }

  async function copyText(id: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '10px 12px',
    border: '1.5px solid #e2e8f0',
    borderRadius: '9px',
    fontSize: '14px',
    color: '#0f172a',
    background: '#fff',
    boxSizing: 'border-box',
    outline: 'none',
    fontFamily: 'inherit',
  };

  const labelStyle: React.CSSProperties = {
    display: 'block',
    fontSize: '12px',
    fontWeight: 700,
    color: '#334155',
    marginBottom: '5px',
  };

  const maxAllowed = Number(pricingConfig?.maxInstallments || 18);
  const installmentOptions = [1, 2, 3, 4, 6, 8, 10, 12, 15, 18, 21].filter(n => n <= maxAllowed);

  return (
    <div style={{ padding: '32px 36px', maxWidth: '1160px', margin: '0 auto', fontFamily: 'inherit' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px', flexWrap: 'wrap', marginBottom: '24px' }}>
        <div>
          <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 800, background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', marginBottom: '8px' }}>
            ✓ RECEBA 100% LÍQUIDO — SEM DESCONTOS
          </span>
          <h1 style={{ margin: '0 0 6px', fontSize: '26px', fontWeight: 800, color: '#1c1d4c' }}>
            💳 Cartão Parcelado via Link
          </h1>
          <p style={{ margin: 0, fontSize: '14px', color: '#64748b', maxWidth: '680px', lineHeight: 1.5 }}>
            Gere um link de pagamento parcelado no cartão de crédito e envie no WhatsApp do paciente. As taxas de parcelamento são repassadas ao pagador para você receber o valor total combinado sem descontos.
          </p>
        </div>
        {pricingConfig?.activeProviderLabel && (
          <div style={{ padding: '10px 14px', borderRadius: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '12px', color: '#475569' }}>
            <div><strong>Parcelamento:</strong> até {maxAllowed}x</div>
            <div><strong>Liquidação:</strong> {pricingConfig.settlementLabel}</div>
          </div>
        )}
      </div>

      {/* KPIs */}
      {stats && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px', marginBottom: '24px' }}>
          {[
            { label: 'Total vendido líquido', val: fmtBrl(stats.paidNetTotal), sub: `${stats.paidCount} pagamento(s) confirmado(s)`, color: '#059669' },
            { label: 'Já repassado (PIX pago)', val: fmtBrl(stats.paidOutNet || 0), sub: `${stats.paidOutCount || 0} repasse(s) liquidado(s)`, color: '#047857' },
            { label: 'Saldo a receber (PIX pendente)', val: fmtBrl(stats.pendingPayoutNet), sub: `${stats.pendingPayoutCount} aguardando repasse`, color: '#4f46e5' },
            { label: 'Links aguardando cliente', val: fmtBrl(stats.pendingNetTotal), sub: `${stats.pendingCount} link(s) em aberto`, color: '#d97706' },
          ].map(k => (
            <div key={k.label} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px 18px' }}>
              <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{k.label}</div>
              <div style={{ fontSize: '20px', fontWeight: 800, color: k.color, marginTop: '4px' }}>{k.val}</div>
              <div style={{ fontSize: '11.5px', color: '#94a3b8', marginTop: '2px' }}>{k.sub}</div>
            </div>
          ))}
        </div>
      )}

      {loadError && (
        <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '12px 16px', color: '#991b1b', fontSize: '13px', marginBottom: '18px' }}>
          {loadError}
        </div>
      )}

      {/* Formulário de criação */}
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(320px, 1.35fr) minmax(260px, 1fr)', gap: '20px', alignItems: 'start', marginBottom: '28px' }}>
        <form onSubmit={handleCreate} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', boxShadow: '0 2px 10px rgba(15,23,42,0.03)' }}>
          <h2 style={{ margin: '0 0 16px', fontSize: '16px', fontWeight: 800, color: '#1c1d4c' }}>
            Gerar novo link de cartão parcelado
          </h2>

          {formError && (
            <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '10px 14px', color: '#991b1b', fontSize: '13px', fontWeight: 600, marginBottom: '14px' }}>
              {formError}
            </div>
          )}

          {createdResult && (
            <div style={{ background: '#ecfdf5', border: '1.5px solid #10b981', borderRadius: '12px', padding: '16px', marginBottom: '18px' }}>
              <div style={{ fontSize: '14px', fontWeight: 800, color: '#065f46', marginBottom: '6px' }}>
                ✅ Link criado! Valor líquido garantido: {fmtBrl(createdResult.netAmount)} (até {createdResult.maxInstallments}x
                {createdResult.smartEnabled && createdResult.smartMaxCycles
                  ? ` · ⚡ Parcela Inteligente até ${createdResult.smartMaxCycles}x`
                  : ''}
                )
              </div>
              <div style={{ background: '#fff', border: '1px solid #a7f3d0', borderRadius: '8px', padding: '8px 10px', fontSize: '12px', fontFamily: 'monospace', color: '#047857', wordBreak: 'break-all', marginBottom: '10px' }}>
                {createdResult.publicUrl}
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={() => copyText('created', createdResult.publicUrl)}
                  style={{ padding: '8px 14px', background: copiedId === 'created' ? '#047857' : '#4f46e5', color: '#fff', border: 'none', borderRadius: '8px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  {copiedId === 'created' ? '✓ Link copiado!' : '📋 Copiar link'}
                </button>
                <a
                  href={createdResult.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ padding: '8px 14px', background: '#25D366', color: '#fff', borderRadius: '8px', fontSize: '12.5px', fontWeight: 700, textDecoration: 'none' }}
                >
                  📱 Enviar no WhatsApp
                </a>
                <a
                  href={createdResult.publicUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ padding: '8px 14px', background: '#fff', color: '#065f46', border: '1px solid #a7f3d0', borderRadius: '8px', fontSize: '12.5px', fontWeight: 700, textDecoration: 'none' }}
                >
                  Abrir página ↗
                </a>
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '16px' }}>
            <div>
              <label style={labelStyle}>Nome completo do paciente *</label>
              <input type="text" required value={patientNome} onChange={e => setPatientNome(e.target.value)} placeholder="Nome do paciente" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>WhatsApp / Celular</label>
              <input type="tel" value={patientCelular} onChange={e => setPatientCelular(formatPhoneBR(e.target.value))} placeholder="(00) 00000-0000" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>CPF do paciente (opcional)</label>
              <input type="text" value={patientCpf} onChange={e => setPatientCpf(formatCpfCnpj(e.target.value))} placeholder="000.000.000-00" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>E-mail do paciente (opcional)</label>
              <input type="email" value={patientEmail} onChange={e => setPatientEmail(e.target.value)} placeholder="paciente@email.com" style={inputStyle} />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Procedimento / Tratamento *</label>
              <input type="text" required value={descricao} onChange={e => setDescricao(e.target.value)} placeholder="Ex: Implante dentário, Harmonização, Cirurgia…" style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Valor líquido a receber (R$) *</label>
              <input
                type="text"
                required
                placeholder="R$ 0,00"
                value={valorStr}
                onChange={e => {
                  const digits = e.target.value.replace(/\D/g, '');
                  if (!digits) { setValorStr(''); return; }
                  setValorStr(fmtBrl(parseInt(digits, 10) / 100));
                }}
                style={{ ...inputStyle, fontWeight: 800, borderColor: '#10b981' }}
              />
            </div>
            <div>
              <label style={labelStyle}>Parcelar em até *</label>
              <select value={maxInstallments} onChange={e => setMaxInstallments(Number(e.target.value))} style={inputStyle}>
                {installmentOptions.map(n => (
                  <option key={n} value={n}>Até {n}x no cartão</option>
                ))}
              </select>
            </div>
          </div>

          {/* Toggle Opcional: Cartão em Parcela Inteligente (Asaas Recorrente sem ocupar limite total) */}
          <div
            style={{
              marginBottom: '16px',
              padding: '14px 16px',
              borderRadius: '12px',
              border: `1.5px solid ${smartEnabled ? '#6366f1' : '#e2e8f0'}`,
              background: smartEnabled ? '#eef2ff' : '#f8fafc',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', flexWrap: 'wrap' }}>
              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: smartConfig?.available ? 'pointer' : 'not-allowed', flex: 1 }}>
                <input
                  type="checkbox"
                  checked={smartEnabled}
                  disabled={!smartConfig?.available}
                  onChange={e => setSmartEnabled(e.target.checked)}
                  style={{ width: 18, height: 18, marginTop: '2px', accentColor: '#4f46e5' }}
                />
                <div>
                  <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#1e1b4b' }}>
                    ⚡ Habilitar Cartão em Parcela Inteligente neste link (opcional)
                  </div>
                  <div style={{ fontSize: '12px', color: '#475569', marginTop: '2px', lineHeight: 1.45 }}>
                    Cobrança recorrente mensal no cartão via <strong>Asaas</strong> sem ocupar o limite total do paciente, com <strong>Termo de Confissão de Dívida (CPF + IP + SHA-256)</strong> e negativação Serasa em atraso.
                  </div>
                </div>
              </label>
              {!smartConfig?.available && (
                <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '99px', background: '#fffbeb', color: '#b45309', border: '1px solid #fcd34d' }}>
                  {smartConfig?.globalEnabled === false ? 'Desativado no Admin' : 'Configurar ASAAS_API_KEY'}
                </span>
              )}
            </div>

            {smartEnabled && smartConfig?.available && (
              <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #c7d2fe', display: 'grid', gridTemplateColumns: 'minmax(180px, 220px) 1fr', gap: '12px', alignItems: 'center' }}>
                <div>
                  <label style={{ ...labelStyle, color: '#312e81' }}>Parcelas recorrentes (até)</label>
                  <select
                    value={smartMaxCycles}
                    onChange={e => setSmartMaxCycles(Number(e.target.value))}
                    style={{ ...inputStyle, borderColor: '#818cf8' }}
                  >
                    {[2, 3, 4, 6, 8, 10, 12, 15, 18, 24]
                      .filter(n => n <= Number(smartConfig?.maxCycles || 12))
                      .map(n => (
                        <option key={n} value={n}>Até {n}x mensais (sem limite total)</option>
                      ))}
                  </select>
                </div>
                <div style={{ fontSize: '11.5px', color: '#312e81', lineHeight: 1.45 }}>
                  <strong>Atenção ao fluxo de caixa:</strong> nesta modalidade o recebimento acontece <strong>mês a mês</strong> conforme cada parcela é cobrada no cartão (com opção de antecipar cada parcela capturada no Asaas). Você também pode definir seu padrão em <a href="/configuracoes" style={{ color: '#4338ca', fontWeight: 700 }}>Configurações</a>.
                </div>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={creating}
            style={{
              width: '100%',
              padding: '13px',
              background: creating ? '#94a3b8' : 'linear-gradient(135deg, #059669, #047857)',
              color: '#fff',
              border: 'none',
              borderRadius: '10px',
              fontSize: '15px',
              fontWeight: 800,
              cursor: creating ? 'not-allowed' : 'pointer',
              fontFamily: 'inherit',
              boxShadow: creating ? 'none' : '0 4px 16px rgba(5, 150, 105, 0.35)',
            }}
          >
            {creating ? 'Gerando link de pagamento…' : '💳 Gerar Link de Cartão Parcelado →'}
          </button>
        </form>

        {/* Preview em tempo real (Valor Líquido Garantido + Simulação de Parcelas) */}
        <div style={{ background: 'linear-gradient(135deg, #0f172a, #1e293b)', color: '#fff', borderRadius: '16px', padding: '22px' }}>
          <div style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', letterSpacing: '0.06em', color: '#6ee7b7', marginBottom: '6px' }}>
            Simulação em tempo real
          </div>
          <div style={{ fontSize: '13px', color: 'rgba(255,255,255,0.75)', marginBottom: '14px' }}>
            Você recebe 100% do valor líquido informado, sem descontos de maquininha ou parcelamento:
          </div>

          <div style={{ background: 'rgba(16, 185, 129, 0.16)', border: '1px solid rgba(110, 231, 183, 0.35)', borderRadius: '12px', padding: '14px 16px', marginBottom: '14px' }}>
            <div style={{ fontSize: '11px', color: '#a7f3d0', fontWeight: 700, textTransform: 'uppercase' }}>
              Valor líquido para a clínica
            </div>
            <div style={{ fontSize: '28px', fontWeight: 900, color: '#6ee7b7' }}>
              {fmtBrl(preview.netAmount)}
            </div>
            {preview.feePassThrough && (
              <div style={{ fontSize: '11.5px', color: 'rgba(255,255,255,0.78)', marginTop: '4px' }}>
                {preview.nativePassThrough
                  ? 'Repasse nativo ativo: o checkout soma as taxas automaticamente para o paciente.'
                  : `Base no checkout com repasse de taxa: ${fmtBrl(preview.grossAmount)} + juros da parcela escolhida.`}
              </div>
            )}
          </div>

          {preview.installmentPreview.length > 0 ? (
            <div>
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#cbd5e1', marginBottom: '8px' }}>
                Estimativa de parcelas para o paciente:
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {preview.installmentPreview.map(opt => (
                  <div key={opt.parcelas} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px', padding: '6px 10px', borderRadius: '8px', background: 'rgba(255,255,255,0.06)' }}>
                    <span style={{ fontWeight: 700, color: '#e2e8f0' }}>{opt.parcelas}x</span>
                    <span style={{ fontWeight: 800, color: '#6ee7b7' }}>{fmtBrl(opt.valorParcelaEstimado)}/mês</span>
                    <span style={{ fontSize: '11.5px', color: '#94a3b8' }}>Total {fmtBrl(opt.valorTotalEstimado)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p style={{ margin: 0, fontSize: '12.5px', color: '#94a3b8' }}>
              Digite o valor líquido ao lado para visualizar a simulação de parcelas.
            </p>
          )}
          {smartPreview && (
            <div style={{ marginTop: '14px', padding: '12px 14px', borderRadius: '12px', background: 'rgba(99, 102, 241, 0.22)', border: '1px solid rgba(165, 180, 252, 0.4)' }}>
              <div style={{ fontSize: '11px', fontWeight: 800, color: '#c7d2fe', textTransform: 'uppercase', marginBottom: '4px' }}>
                ⚡ Preview Parcela Inteligente ({smartPreview.cycles}x sem limite total)
              </div>
              <div style={{ fontSize: '18px', fontWeight: 900, color: '#fff' }}>
                {smartPreview.cycles}x de {fmtBrl(smartPreview.cycleGrossAmount)}/mês
              </div>
              <div style={{ fontSize: '11.5px', color: 'rgba(255,255,255,0.78)', marginTop: '3px' }}>
                Clínica recebe {fmtBrl(smartPreview.cycleNetClinicAmount)} líquidos por mês ({fmtBrl(smartPreview.netTotalAmount)} no total) · Termo de Confissão de Dívida obrigatório.
              </div>
            </div>
          )}
        </div>
      </div>

      {actionFeedback && (
        <div style={{ marginBottom: '16px', padding: '12px 16px', borderRadius: '10px', fontSize: '13px', fontWeight: 600, background: actionFeedback.kind === 'ok' ? '#ecfdf5' : '#fef2f2', color: actionFeedback.kind === 'ok' ? '#065f46' : '#991b1b', border: `1px solid ${actionFeedback.kind === 'ok' ? '#a7f3d0' : '#fecaca'}` }}>
          {actionFeedback.text}
        </div>
      )}

      {/* Lista de links gerados */}
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '22px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
          <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#1c1d4c' }}>
            Links emitidos ({links.length})
          </h2>
          <button
            type="button"
            onClick={loadData}
            style={{ padding: '7px 12px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '12px', fontWeight: 700, color: '#475569', cursor: 'pointer', fontFamily: 'inherit' }}
          >
            ↻ Atualizar lista
          </button>
        </div>

        {loading ? (
          <p style={{ color: '#94a3b8', fontSize: '14px' }}>Carregando cobranças…</p>
        ) : links.length === 0 ? (
          <p style={{ color: '#94a3b8', fontSize: '14px', margin: 0 }}>
            Nenhum link de cartão gerado ainda. Crie o primeiro acima para enviar ao paciente!
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {links.map(item => {
              const badge = STATUS_BADGE[item.status] || STATUS_BADGE.PENDING;
              return (
                <div key={item.id} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', background: '#fafbff' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', flexWrap: 'wrap', marginBottom: '10px' }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '15px', fontWeight: 800, color: '#1c1d4c' }}>{item.patient_nome}</span>
                        <span style={{ padding: '2px 9px', borderRadius: '16px', fontSize: '11px', fontWeight: 700, color: badge.color, background: badge.bg, border: `1px solid ${badge.border}` }}>
                          {badge.label}
                          {item.payment_mode === 'SMART_INSTALLMENT' && item.smart_cycles_total
                            ? ` (${item.smart_cycles_paid || 0}/${item.smart_cycles_total} pagas)`
                            : item.paid_installments
                              ? ` (${item.paid_installments}x)`
                              : ''}
                        </span>
                        {item.smart_installment_enabled && item.payment_mode !== 'SMART_INSTALLMENT' && (
                          <span style={{ padding: '2px 8px', borderRadius: '16px', fontSize: '10.5px', fontWeight: 700, color: '#4338ca', background: '#eef2ff', border: '1px solid #c7d2fe' }}>
                            ⚡ Parcela Inteligente habilitada (até {item.smart_installment_max_cycles}x)
                          </span>
                        )}
                        {item.status === 'PAID' && (
                          <span style={{ padding: '2px 9px', borderRadius: '16px', fontSize: '11px', fontWeight: 700, color: item.payout_status === 'PAID_OUT' ? '#047857' : '#4338ca', background: item.payout_status === 'PAID_OUT' ? '#dcfce7' : '#eef2ff' }}>
                            {item.payout_status === 'PAID_OUT' ? '✓ Repasse PIX pago' : '⏳ Repasse PIX agendado'}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '13px', color: '#475569', marginTop: '3px' }}>
                        {item.descricao} · Até {item.max_installments}x · Criado em {fmtDateTime(item.created_at)}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Valor líquido</div>
                      <div style={{ fontSize: '19px', fontWeight: 900, color: '#059669' }}>{fmtBrl(item.net_amount)}</div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                    {item.status === 'PENDING' && (
                      <>
                        <button
                          type="button"
                          onClick={() => copyText(item.id, item.public_url)}
                          style={{ padding: '7px 12px', background: copiedId === item.id ? '#047857' : '#4f46e5', color: '#fff', border: 'none', borderRadius: '7px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          {copiedId === item.id ? '✓ Copiado!' : '📋 Copiar link'}
                        </button>
                        <a
                          href={item.whatsapp_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ padding: '7px 12px', background: '#25D366', color: '#fff', borderRadius: '7px', fontSize: '12px', fontWeight: 700, textDecoration: 'none' }}
                        >
                          📱 WhatsApp
                        </a>
                        <button
                          type="button"
                          onClick={() => handleAction(item.id, 'sync')}
                          disabled={busyId === `sync:${item.id}`}
                          style={{ padding: '7px 12px', background: '#fff', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '7px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          {busyId === `sync:${item.id}` ? 'Verificando…' : '↻ Verificar pagamento'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAction(item.id, 'cancel')}
                          disabled={busyId === `cancel:${item.id}`}
                          style={{ padding: '7px 12px', background: '#fff', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '7px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          Cancelar
                        </button>
                      </>
                    )}
                    {item.payment_mode === 'SMART_INSTALLMENT' && (
                      <>
                        <button
                          type="button"
                          onClick={() => setExpandedSmartId(expandedSmartId === item.id ? null : item.id)}
                          style={{ padding: '7px 12px', background: '#eef2ff', color: '#3730a3', border: '1px solid #c7d2fe', borderRadius: '7px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          {expandedSmartId === item.id ? '▲ Ocultar parcelas' : `⚡ Ver ${item.smart_cycles?.length || item.smart_cycles_total || 0} parcelas & Termo`}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAction(item.id, 'sync')}
                          disabled={busyId === `sync:${item.id}`}
                          style={{ padding: '7px 12px', background: '#fff', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '7px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                        >
                          {busyId === `sync:${item.id}` ? 'Sincronizando…' : '↻ Sincronizar ciclos'}
                        </button>
                      </>
                    )}
                    {item.status === 'PAID' && item.paid_at && (
                      <span style={{ fontSize: '12px', color: '#065f46', fontWeight: 600 }}>
                        ✓ Pago em {fmtDateTime(item.paid_at)}
                        {item.card_brand ? ` · ${item.card_brand.toUpperCase()}` : ''}
                      </span>
                    )}
                  </div>

                  {item.payment_mode === 'SMART_INSTALLMENT' && expandedSmartId === item.id && (
                    <div style={{ marginTop: '14px', paddingTop: '12px', borderTop: '1px solid #e2e8f0' }}>
                      {item.smart_contract_hash && (
                        <div style={{ marginBottom: '10px', padding: '8px 12px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: '11.5px', color: '#334155' }}>
                          <strong>🛡 Termo de Confissão de Dívida assinado eletronicamente</strong> ({item.smart_contract_version || 'v1.0'}) · Aceite: {fmtDateTime(item.smart_contract_accepted_at)} · SHA-256: <code>{String(item.smart_contract_hash).slice(0, 20)}…</code>
                        </div>
                      )}
                      <div style={{ display: 'grid', gap: '6px' }}>
                        {(item.smart_cycles || []).map((cy: any) => {
                          const cb = CYCLE_STATUS_LABEL[cy.status] || CYCLE_STATUS_LABEL.SCHEDULED;
                          const isOverdue = cy.status === 'OVERDUE';
                          return (
                            <div key={cy.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', padding: '8px 12px', borderRadius: '8px', background: '#fff', border: '1px solid #e2e8f0', fontSize: '12px' }}>
                              <div>
                                <strong>Parcela {cy.cycle_number}/{cy.total_cycles}</strong> · Venc. {cy.due_date} ·{' '}
                                <span style={{ padding: '2px 7px', borderRadius: '99px', fontSize: '11px', fontWeight: 700, color: cb.color, background: cb.bg }}>
                                  {cb.label}
                                </span>
                                {cy.dunning_id && (
                                  <span style={{ marginLeft: '6px', fontSize: '11px', color: '#9a3412', fontWeight: 700 }}>
                                    · Serasa #{cy.dunning_id} ({cy.dunning_status})
                                  </span>
                                )}
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <span style={{ fontWeight: 800, color: '#047857' }}>Líq. {fmtBrl(cy.net_clinic_amount)}</span>
                                {isOverdue && !cy.dunning_id && smartConfig?.dunningEnabled && (
                                  <button
                                    type="button"
                                    disabled={busyId === `request_dunning:${cy.id}`}
                                    onClick={() => handleAction(item.id, 'request_dunning', { cycleId: cy.id, dunningType: 'CREDIT_BUREAU' })}
                                    style={{ padding: '5px 10px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '11px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                                  >
                                    {busyId === `request_dunning:${cy.id}` ? 'Enviando…' : '⚖ Negativar no Serasa'}
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
