'use client';

import React, { useState, useEffect } from 'react';

interface Payout {
  id: string;
  origem?: 'FINANCIAMENTO' | 'CARTAO_LINK' | 'ANTECIPACAO_BOLETO';
  protocol: string;
  patient_nome: string;
  descricao?: string | null;
  partner_nome?: string | null;
  valor_bruto: number;
  valor_financiado?: number;
  taxa_benavera: number;
  valor_liquido: number;
  valor_liquido_clinica?: number;
  status: string;
  data_prevista: string | null;
  data_pagamento: string | null;
  data_paga?: string | null;
  comprovante_url?: string | null;
  created_at: string;
}

interface ClinicBalance {
  totalLiquidado: number;
  totalAReceber: number;
  totalOperacoes: number;
  porOrigem: {
    financiamento: { liquidado: number; aReceber: number; operacoes: number };
    cartaoLink: { liquidado: number; aReceber: number; operacoes: number };
    boletoAntecipado: { liquidado: number; aReceber: number; operacoes: number };
  };
}

interface LastBackupInfo {
  snapshotKey: string;
  targetHost: string | null;
  sha256: string | null;
  createdAt: string;
}

const STATUS_MAP: Record<string, { label: string; bg: string; color: string }> = {
  PAID: { label: '✓ PAGO', bg: '#ecfdf5', color: '#059669' },
  PAGO: { label: '✓ PAGO', bg: '#ecfdf5', color: '#059669' },
  SCHEDULED: { label: 'A receber (PIX)', bg: '#eff6ff', color: '#2563eb' },
  PROCESSING: { label: 'Em processamento', bg: '#eff6ff', color: '#2563eb' },
  PROCESSANDO: { label: 'Em processamento', bg: '#eff6ff', color: '#2563eb' },
  SOLICITADO: { label: 'Solicitado', bg: '#eff6ff', color: '#2563eb' },
  AWAITING_DISBURSEMENT: { label: 'Aguardando liquidação', bg: '#fffbeb', color: '#d97706' },
  AWAITING_CONTRACT: { label: 'Aguardando contrato', bg: '#f1f5f9', color: '#64748b' },
  DIVERGENCE: { label: 'Divergência', bg: '#fef2f2', color: '#dc2626' },
  CANCELLED: { label: 'Cancelado', bg: '#f1f5f9', color: '#64748b' },
};

const ORIGEM_BADGE: Record<string, { label: string; bg: string; color: string }> = {
  FINANCIAMENTO: { label: 'Financiamento', bg: '#eef2ff', color: '#4338ca' },
  CARTAO_LINK: { label: '💳 Cartão via Link', bg: '#ecfdf5', color: '#047857' },
  ANTECIPACAO_BOLETO: { label: '🧾 Venda Boleto', bg: '#f5f3ff', color: '#6d28d9' },
};

export default function RepassesPage() {
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [balance, setBalance] = useState<ClinicBalance | null>(null);
  const [lastBackup, setLastBackup] = useState<LastBackupInfo | null>(null);
  const [origemFilter, setOrigemFilter] = useState<string>('ALL');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchPayouts();
  }, []);

  const fetchPayouts = async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/payouts', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setPayouts(data.payouts || []);
        setBalance(data.clinicBalance || null);
        setLastBackup(data.lastBackup || null);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const formatCurrency = (val?: number | null) => {
    if (val === undefined || val === null) return 'R$ 0,00';
    return Number(val).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  };

  const isPaidStatus = (s: string) => s === 'PAID' || s === 'PAGO';
  const isPendingStatus = (s: string) =>
    ['SCHEDULED', 'PROCESSING', 'PROCESSANDO', 'SOLICITADO', 'AWAITING_DISBURSEMENT', 'AWAITING_CONTRACT'].includes(s);

  const totalPago =
    balance?.totalLiquidado ??
    payouts
      .filter((p) => isPaidStatus(p.status))
      .reduce((acc, p) => acc + Number(p.valor_liquido ?? p.valor_liquido_clinica ?? 0), 0);

  const totalPrevisto =
    balance?.totalAReceber ??
    payouts
      .filter((p) => isPendingStatus(p.status))
      .reduce((acc, p) => acc + Number(p.valor_liquido ?? p.valor_liquido_clinica ?? 0), 0);

  const filteredPayouts =
    origemFilter === 'ALL'
      ? payouts
      : payouts.filter((p) => (p.origem || 'FINANCIAMENTO') === origemFilter);

  return (
    <div style={{ padding: '32px 40px', maxWidth: '1220px', margin: '0 auto', fontFamily: 'inherit' }}>
      {/* Top Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '12px', marginBottom: '26px' }}>
        <div>
          <h1 style={{ fontSize: '24px', fontWeight: '800', color: '#0f172a', margin: '0 0 6px' }}>
            Repasses Financeiros
          </h1>
          <p style={{ fontSize: '14px', color: '#64748b', margin: 0 }}>
            Consolidado exato da sua clínica: Financiamentos, Cartão Parcelado via Link (100% líquido) e Antecipação de Boletos.
          </p>
        </div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            padding: '7px 12px',
            borderRadius: '99px',
            background: '#ecfdf5',
            border: '1px solid #a7f3d0',
            color: '#065f46',
            fontSize: '12px',
            fontWeight: 700,
          }}
        >
          🛡 Backup financeiro em banco separado (1h)
          {lastBackup?.createdAt
            ? ` · Último: ${new Date(lastBackup.createdAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
            : ''}
        </div>
      </div>

      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '16px', marginBottom: '20px' }}>
        <div style={{ backgroundColor: '#fff', padding: '20px', borderRadius: '14px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.02)' }}>
          <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>
            Total Liquidado (Pago)
          </span>
          <div style={{ fontSize: '25px', fontWeight: '900', color: '#059669', marginTop: '6px' }}>
            {formatCurrency(totalPago)}
          </div>
          <span style={{ fontSize: '12px', color: '#10b981', marginTop: '4px', display: 'block' }}>
            Recebido via PIX na conta da clínica
          </span>
        </div>

        <div style={{ backgroundColor: '#fff', padding: '20px', borderRadius: '14px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.02)' }}>
          <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>
            Saldo a Receber (PIX Pendente)
          </span>
          <div style={{ fontSize: '25px', fontWeight: '900', color: '#4338ca', marginTop: '6px' }}>
            {formatCurrency(totalPrevisto)}
          </div>
          <span style={{ fontSize: '12px', color: '#64748b', marginTop: '4px', display: 'block' }}>
            Confirmado — aguardando repasse PIX
          </span>
        </div>

        <div style={{ backgroundColor: '#fff', padding: '20px', borderRadius: '14px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.02)' }}>
          <span style={{ fontSize: '11.5px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>
            Operações Confirmadas
          </span>
          <div style={{ fontSize: '25px', fontWeight: '900', color: '#0f172a', marginTop: '6px' }}>
            {balance?.totalOperacoes ?? payouts.length}
          </div>
          <span style={{ fontSize: '12px', color: '#64748b', marginTop: '4px', display: 'block' }}>
            Somando todos os canais da clínica
          </span>
        </div>
      </div>

      {/* Breakdown por Canal */}
      {balance && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', marginBottom: '24px' }}>
          {[
            {
              title: '📄 Financiamentos',
              liq: balance.porOrigem.financiamento.liquidado,
              pend: balance.porOrigem.financiamento.aReceber,
              ops: balance.porOrigem.financiamento.operacoes,
            },
            {
              title: '💳 Cartão Parcelado via Link',
              liq: balance.porOrigem.cartaoLink.liquidado,
              pend: balance.porOrigem.cartaoLink.aReceber,
              ops: balance.porOrigem.cartaoLink.operacoes,
            },
            {
              title: '🧾 Antecipação de Boletos',
              liq: balance.porOrigem.boletoAntecipado.liquidado,
              pend: balance.porOrigem.boletoAntecipado.aReceber,
              ops: balance.porOrigem.boletoAntecipado.operacoes,
            },
          ].map((c) => (
            <div key={c.title} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#1e293b', marginBottom: '6px' }}>
                {c.title} ({c.ops})
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', color: '#047857' }}>
                <span>Pago:</span>
                <strong>{formatCurrency(c.liq)}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px', color: '#4338ca', marginTop: '2px' }}>
                <span>A receber:</span>
                <strong>{formatCurrency(c.pend)}</strong>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Payouts Table */}
      <div style={{ backgroundColor: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <h2 style={{ fontSize: '16px', fontWeight: '700', color: '#0f172a', margin: 0 }}>Histórico de Repasses</h2>
          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
            {[
              { id: 'ALL', label: 'Todos' },
              { id: 'FINANCIAMENTO', label: 'Financiamentos' },
              { id: 'CARTAO_LINK', label: '💳 Cartão via Link' },
              { id: 'ANTECIPACAO_BOLETO', label: '🧾 Venda Boleto' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setOrigemFilter(t.id)}
                style={{
                  padding: '6px 11px',
                  borderRadius: '8px',
                  border: 'none',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  background: origemFilter === t.id ? '#4040ca' : '#f1f5f9',
                  color: origemFilter === t.id ? '#fff' : '#475569',
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>Carregando repasses...</div>
        ) : filteredPayouts.length === 0 ? (
          <div style={{ padding: '48px 24px', textAlign: 'center' }}>
            <div style={{ fontSize: '32px', marginBottom: '12px' }}>💰</div>
            <h3 style={{ fontSize: '16px', fontWeight: '700', color: '#1e293b', margin: '0 0 6px' }}>
              Nenhum repasse registrado neste filtro
            </h3>
            <p style={{ fontSize: '14px', color: '#64748b', margin: 0 }}>
              Quando um financiamento for contratado, um link de cartão for pago ou um boleto for vendido, o valor líquido aparecerá automaticamente aqui.
            </p>
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '13.5px' }}>
              <thead>
                <tr style={{ backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0', color: '#64748b', fontWeight: '600', fontSize: '11.5px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  <th style={{ padding: '13px 16px' }}>Origem</th>
                  <th style={{ padding: '13px 16px' }}>Protocolo</th>
                  <th style={{ padding: '13px 16px' }}>Paciente</th>
                  <th style={{ padding: '13px 16px' }}>Valor Bruto</th>
                  <th style={{ padding: '13px 16px' }}>Taxa / Deságio</th>
                  <th style={{ padding: '13px 16px' }}>Valor Líquido</th>
                  <th style={{ padding: '13px 16px' }}>Status</th>
                  <th style={{ padding: '13px 16px' }}>Data</th>
                </tr>
              </thead>
              <tbody>
                {filteredPayouts.map((p) => {
                  const st = STATUS_MAP[p.status] || { label: p.status, bg: '#eff6ff', color: '#2563eb' };
                  const orig = ORIGEM_BADGE[p.origem || 'FINANCIAMENTO'] || ORIGEM_BADGE.FINANCIAMENTO;
                  const paidAt = p.data_pagamento || p.data_paga;
                  return (
                    <tr key={p.id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '14px 16px' }}>
                        <span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: '99px', fontSize: '11px', fontWeight: 800, background: orig.bg, color: orig.color }}>
                          {orig.label}
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px', fontWeight: '700', fontFamily: 'monospace', color: '#4040ca' }}>
                        {p.protocol || '—'}
                      </td>
                      <td style={{ padding: '14px 16px', fontWeight: '600', color: '#0f172a' }}>
                        <div>{p.patient_nome || '—'}</div>
                        {p.partner_nome && p.origem === 'CARTAO_LINK' && (
                          <div style={{ fontSize: '11px', color: '#64748b' }}>{p.partner_nome}</div>
                        )}
                      </td>
                      <td style={{ padding: '14px 16px', color: '#64748b' }}>
                        {formatCurrency(p.valor_bruto ?? p.valor_financiado)}
                      </td>
                      <td style={{ padding: '14px 16px', color: Number(p.taxa_benavera || 0) > 0 ? '#dc2626' : '#047857' }}>
                        {Number(p.taxa_benavera || 0) > 0 ? `-${formatCurrency(p.taxa_benavera)}` : 'R$ 0,00'}
                      </td>
                      <td style={{ padding: '14px 16px', fontWeight: '800', color: '#059669' }}>
                        {formatCurrency(p.valor_liquido ?? p.valor_liquido_clinica)}
                      </td>
                      <td style={{ padding: '14px 16px' }}>
                        <span
                          style={{
                            display: 'inline-block',
                            padding: '4px 10px',
                            borderRadius: '20px',
                            fontSize: '11.5px',
                            fontWeight: '700',
                            backgroundColor: st.bg,
                            color: st.color,
                          }}
                        >
                          {st.label}
                        </span>
                      </td>
                      <td style={{ padding: '14px 16px', color: '#64748b', fontSize: '12.5px' }}>
                        {paidAt
                          ? new Date(paidAt).toLocaleDateString('pt-BR')
                          : p.data_prevista
                            ? `Prev: ${new Date(p.data_prevista).toLocaleDateString('pt-BR')}`
                            : new Date(p.created_at).toLocaleDateString('pt-BR')}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
