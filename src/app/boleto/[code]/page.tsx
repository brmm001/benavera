'use client';
// src/app/boleto/[code]/page.tsx
// Página pública zero-PII do carnê de Boleto Parcelado para o paciente consultar parcelas, copiar código de barras e abrir PDF

import React, { useEffect, useState, useCallback } from 'react';
import { useParams } from 'next/navigation';

function fmtBrl(v: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function fmtDateBr(iso: string | null | undefined): string {
  if (!iso) return '—';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return String(iso);
}

export default function PublicBoletoCarnePage() {
  const params = useParams();
  const code = String(params?.code || '');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<any>(null);
  const [installments, setInstallments] = useState<any[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [issuingId, setIssuingId] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!code) return;
    try {
      const res = await fetch(`/api/boleto/${encodeURIComponent(code)}`, { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || 'Carnê de boleto não encontrado.');
      } else {
        setPlan(d.plan);
        setInstallments(d.installments || []);
      }
    } catch {
      setError('Erro ao carregar seu carnê de boletos.');
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleIssueSlip(installmentId: string) {
    setIssuingId(installmentId);
    setActionMsg(null);
    try {
      const res = await fetch(`/api/boleto/${encodeURIComponent(code)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ installmentId }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setActionMsg(d.error || 'Não foi possível gerar o boleto desta parcela agora. Entre em contato com a clínica.');
      } else {
        setActionMsg('Boleto gerado com sucesso! Você já pode copiar o código de barras ou abrir o PDF.');
        await load();
      }
    } finally {
      setIssuingId(null);
    }
  }

  function copyLine(line: string, id: string) {
    navigator.clipboard?.writeText(line).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(prev => (prev === id ? null : prev)), 2500);
  }

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', padding: '32px 16px 64px', fontFamily: 'Inter, system-ui, sans-serif' }}>
      <div style={{ maxWidth: '680px', margin: '0 auto' }}>
        {/* Header Benavera */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: 'linear-gradient(135deg, #6370f1, #4040ca)', color: '#fff', fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '18px' }}>
              B
            </div>
            <div>
              <div style={{ fontWeight: 800, color: '#1c1d4c', fontSize: '16px', lineHeight: 1.1 }}>Benavera</div>
              <div style={{ fontSize: '11.5px', color: '#64748b' }}>Carnê de Boleto Parcelado</div>
            </div>
          </div>
          {plan?.protocol && (
            <span style={{ fontSize: '12px', fontWeight: 700, color: '#475569', background: '#e2e8f0', padding: '4px 10px', borderRadius: '8px' }}>
              {plan.protocol}
            </span>
          )}
        </div>

        {loading ? (
          <div style={{ background: '#fff', borderRadius: '16px', padding: '48px', textAlign: 'center', color: '#64748b', border: '1px solid #e2e8f0' }}>
            Carregando seu carnê…
          </div>
        ) : error ? (
          <div style={{ background: '#fff', borderRadius: '16px', padding: '36px', textAlign: 'center', border: '1px solid #fecaca', color: '#991b1b' }}>
            <strong>{error}</strong>
          </div>
        ) : (
          <>
            <div style={{ background: '#fff', borderRadius: '16px', padding: '22px', border: '1px solid #e2e8f0', marginBottom: '16px' }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#4338ca', marginBottom: '4px' }}>
                {plan.clinicName}
              </div>
              <h1 style={{ margin: '0 0 6px', fontSize: '21px', fontWeight: 800, color: '#1c1d4c' }}>
                {plan.descricao}
              </h1>
              <div style={{ fontSize: '13.5px', color: '#475569' }}>
                Titular: <strong>{plan.patientDisplayName}</strong> ·{' '}
                <strong>{plan.installmentsCount} parcela(s)</strong> (Total: {fmtBrl(plan.valorTotalParcelas)})
              </div>
            </div>

            {actionMsg && (
              <div style={{ marginBottom: '14px', padding: '12px 14px', borderRadius: '10px', background: '#eef2ff', border: '1px solid #c7d2fe', color: '#3730a3', fontSize: '13px', fontWeight: 600 }}>
                {actionMsg}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {installments.map(inst => {
                const isPaid = inst.status === 'PAID';
                const isCancelled = inst.status === 'CANCELLED';
                return (
                  <div
                    key={inst.id}
                    style={{
                      background: '#fff',
                      border: `1.5px solid ${isPaid ? '#a7f3d0' : '#e2e8f0'}`,
                      borderRadius: '14px',
                      padding: '16px 18px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#1c1d4c' }}>
                          Parcela {inst.installmentNumber}/{plan.installmentsCount} — {fmtBrl(inst.amount)}
                        </div>
                        <div style={{ fontSize: '12.5px', color: '#64748b', marginTop: '2px' }}>
                          Vencimento: <strong>{fmtDateBr(inst.dueDate)}</strong>
                        </div>
                      </div>
                      <div>
                        {isPaid ? (
                          <span style={{ padding: '4px 10px', borderRadius: '99px', background: '#ecfdf5', color: '#047857', fontWeight: 800, fontSize: '12px' }}>
                            ✓ Pago
                          </span>
                        ) : isCancelled ? (
                          <span style={{ padding: '4px 10px', borderRadius: '99px', background: '#f1f5f9', color: '#64748b', fontWeight: 700, fontSize: '12px' }}>
                            Cancelado
                          </span>
                        ) : (
                          <span style={{ padding: '4px 10px', borderRadius: '99px', background: '#fffbeb', color: '#b45309', fontWeight: 800, fontSize: '12px' }}>
                            Em aberto
                          </span>
                        )}
                      </div>
                    </div>

                    {!isPaid && !isCancelled && (
                      <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #f1f5f9' }}>
                        {inst.digitableLine && (
                          <div style={{ marginBottom: '10px', padding: '8px 10px', borderRadius: '8px', background: '#f8fafc', border: '1px solid #e2e8f0', fontFamily: 'monospace', fontSize: '12px', wordBreak: 'break-all', color: '#0f172a' }}>
                            {inst.digitableLine}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                          {inst.digitableLine && (
                            <button
                              type="button"
                              onClick={() => copyLine(inst.digitableLine, inst.id)}
                              style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', background: '#4040ca', color: '#fff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              {copiedId === inst.id ? '✓ Linha digitável copiada!' : '📋 Copiar código de barras'}
                            </button>
                          )}
                          {inst.pdfUrl && (
                            <a
                              href={inst.pdfUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              style={{ padding: '8px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', background: '#fff', color: '#1c1d4c', fontSize: '12.5px', fontWeight: 700, textDecoration: 'none' }}
                            >
                              📄 Abrir PDF do boleto
                            </a>
                          )}
                          {!inst.digitableLine && !inst.pdfUrl && (
                            <button
                              type="button"
                              disabled={issuingId === inst.id}
                              onClick={() => handleIssueSlip(inst.id)}
                              style={{ padding: '8px 14px', borderRadius: '8px', border: 'none', background: '#4040ca', color: '#fff', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                            >
                              {issuingId === inst.id ? 'Gerando boleto…' : '🧾 Gerar boleto desta parcela'}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
