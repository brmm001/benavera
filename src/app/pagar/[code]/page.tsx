'use client';
// src/app/pagar/[code]/page.tsx
// Página pública segura para o paciente conferir o procedimento, ver parcelas e pagar no cartão

import React, { useState, useEffect, useCallback, Suspense } from 'react';
import { useParams, useSearchParams } from 'next/navigation';

function fmtBrl(v: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function PagarCartaoContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const code = String(params?.code || '');
  const returnedStatus = searchParams.get('status');

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (forceSync = false) => {
    if (!code) return;
    setError(null);
    try {
      const url = `/api/pagar/${encodeURIComponent(code)}${forceSync ? '?sync=1' : ''}`;
      const res = await fetch(url, { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(d.error || 'Link de pagamento não encontrado.');
        setData(null);
      } else {
        setData(d);
      }
    } catch {
      setError('Erro de conexão. Tente recarregar a página.');
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    load(returnedStatus === 'approved' || returnedStatus === 'pending');
  }, [load, returnedStatus]);

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', fontFamily: 'system-ui, -apple-system, sans-serif', color: '#64748b' }}>
        Carregando link de pagamento seguro…
      </div>
    );
  }

  if (error || !data) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', padding: '20px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
        <div style={{ maxWidth: '460px', width: '100%', background: '#fff', borderRadius: '18px', padding: '32px', textAlign: 'center', border: '1px solid #e2e8f0', boxShadow: '0 6px 24px rgba(15,23,42,0.06)' }}>
          <div style={{ fontSize: '40px', marginBottom: '10px' }}>⚠️</div>
          <h1 style={{ margin: '0 0 8px', fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>Link indisponível</h1>
          <p style={{ margin: 0, fontSize: '14px', color: '#64748b', lineHeight: 1.6 }}>
            {error || 'Solicite um novo link à clínica.'}
          </p>
        </div>
      </div>
    );
  }

  const isPaid = data.status === 'PAID';
  const isClosed = ['CANCELLED', 'EXPIRED', 'REFUNDED', 'CHARGEBACK'].includes(data.status);

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', padding: '28px 16px 56px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      <div style={{ maxWidth: '580px', margin: '0 auto' }}>
        {/* Topo Benavera */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{ width: 32, height: 32, borderRadius: '9px', background: 'linear-gradient(135deg, #6370f1, #4040ca)', color: '#fff', fontWeight: 900, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              B
            </div>
            <span style={{ fontWeight: 800, fontSize: '18px', color: '#1c1d4c' }}>Benavera</span>
          </div>
          <span style={{ fontSize: '12px', color: '#047857', fontWeight: 700, background: '#ecfdf5', padding: '4px 10px', borderRadius: '20px', border: '1px solid #a7f3d0' }}>
            🔒 Pagamento Seguro
          </span>
        </div>

        {/* Card Principal */}
        <div style={{ background: '#fff', borderRadius: '20px', border: '1px solid #e2e8f0', overflow: 'hidden', boxShadow: '0 10px 32px rgba(15,23,42,0.06)' }}>
          <div style={{ background: isPaid ? 'linear-gradient(135deg, #065f46, #059669)' : 'linear-gradient(135deg, #1c1d4c, #312e81)', color: '#fff', padding: '26px 24px' }}>
            <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 800, background: 'rgba(255,255,255,0.18)', marginBottom: '10px' }}>
              {isPaid ? '✓ PAGAMENTO CONFIRMADO' : `💳 CARTÃO DE CRÉDITO EM ATÉ ${data.maxInstallments}X`}
            </span>
            <h1 style={{ margin: '0 0 6px', fontSize: '22px', fontWeight: 800 }}>
              {isPaid
                ? 'Pagamento aprovado com sucesso!'
                : `${data.patientFirstName ? `Olá, ${data.patientFirstName}! ` : ''}Finalize seu pagamento`}
            </h1>
            <p style={{ margin: 0, fontSize: '14px', color: 'rgba(255,255,255,0.85)' }}>
              {data.clinicNome}
              {data.clinicCidade ? ` · ${data.clinicCidade}/${data.clinicEstado || ''}` : ''}
            </p>
          </div>

          <div style={{ padding: '24px' }}>
            {/* Resumo do tratamento */}
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px 18px', marginBottom: '20px' }}>
              <div style={{ fontSize: '11.5px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', marginBottom: '4px' }}>
                Procedimento / Serviço
              </div>
              <div style={{ fontSize: '16px', fontWeight: 800, color: '#0f172a', marginBottom: '12px' }}>
                {data.descricao}
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', borderTop: '1px solid #e2e8f0', paddingTop: '12px' }}>
                <span style={{ fontSize: '13px', color: '#475569', fontWeight: 600 }}>Valor do procedimento</span>
                <span style={{ fontSize: '22px', fontWeight: 900, color: '#1c1d4c' }}>{fmtBrl(data.netAmount)}</span>
              </div>
              {data.feePassThrough && !isPaid && (
                <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#64748b', lineHeight: 1.45 }}>
                  Os encargos e juros do parcelamento no cartão de crédito são exibidos de forma transparente na etapa seguinte, conforme a quantidade de parcelas escolhida.
                </p>
              )}
            </div>

            {isPaid ? (
              <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '12px', padding: '18px', color: '#065f46', fontSize: '14px', lineHeight: 1.6 }}>
                <strong>Comprovante registrado!</strong>
                <br />
                A clínica <strong>{data.clinicNome}</strong> já foi notificada da aprovação.
                {data.paidInstallments ? (
                  <>
                    <br />
                    Parcelamento: <strong>{data.paidInstallments}x</strong>
                    {data.paidAmount ? ` (${fmtBrl(data.paidAmount)})` : ''}
                  </>
                ) : null}
              </div>
            ) : isClosed ? (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px', padding: '16px', color: '#991b1b', fontSize: '14px' }}>
                Este link não está mais ativo ({data.status}). Solicite um novo link à clínica <strong>{data.clinicNome}</strong>.
              </div>
            ) : (
              <>
                {Array.isArray(data.installmentPreview) && data.installmentPreview.length > 0 && (
                  <div style={{ marginBottom: '22px' }}>
                    <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '10px' }}>
                      Simulação estimada de parcelas no cartão
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
                      {data.installmentPreview.map((opt: any) => (
                        <div key={opt.parcelas} style={{ padding: '10px 12px', borderRadius: '10px', border: '1px solid #e2e8f0', background: '#fff' }}>
                          <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#4338ca' }}>{opt.parcelas}x no cartão</div>
                          <div style={{ fontSize: '16px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>
                            {fmtBrl(opt.valorParcelaEstimado)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {returnedStatus === 'pending' && (
                  <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '10px', padding: '12px 14px', color: '#92400e', fontSize: '13px', marginBottom: '16px' }}>
                    Pagamento em processamento. Clique em <strong>Verificar confirmação</strong> abaixo em alguns segundos.
                  </div>
                )}

                {data.checkoutUrl && (
                  <a
                    href={data.checkoutUrl}
                    style={{
                      display: 'block',
                      textAlign: 'center',
                      padding: '15px 22px',
                      background: 'linear-gradient(135deg, #059669, #047857)',
                      color: '#fff',
                      borderRadius: '12px',
                      fontSize: '16px',
                      fontWeight: 800,
                      textDecoration: 'none',
                      boxShadow: '0 6px 20px rgba(5, 150, 105, 0.35)',
                      marginBottom: '12px',
                    }}
                  >
                    💳 Pagar com Cartão em até {data.maxInstallments}x →
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => load(true)}
                  style={{
                    width: '100%',
                    padding: '10px',
                    background: '#fff',
                    color: '#475569',
                    border: '1px solid #cbd5e1',
                    borderRadius: '10px',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  ↻ Já paguei — verificar confirmação
                </button>
              </>
            )}
          </div>
        </div>

        <p style={{ textAlign: 'center', fontSize: '12px', color: '#94a3b8', marginTop: '18px' }}>
          Ambiente seguro PCI-DSS via {data.providerLabel} · Benavera Soluções Financeiras
        </p>
      </div>
    </div>
  );
}

export default function PagarCartaoPublicPage() {
  return (
    <Suspense fallback={<div style={{ minHeight: '100vh', background: '#f8fafc' }} />}>
      <PagarCartaoContent />
    </Suspense>
  );
}
