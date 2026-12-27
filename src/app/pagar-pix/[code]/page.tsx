'use client';
// src/app/pagar-pix/[code]/page.tsx
// Página pública white-label do paciente para iniciar ou acompanhar pagamento em Pix Parcelado (Benavera)

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Printer,
  QrCode,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';

function fmtBrl(v: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    Number(v || 0)
  );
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

function PagarPixContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const code = String(params?.code || '');
  const outcome = searchParams.get('outcome');

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (forceSync = false, silent = false) => {
      if (!code) return;
      if (!silent) setError(null);
      if (forceSync) setSyncing(true);
      try {
        const res = await fetch(
          `/api/pix-parcelado/public/${encodeURIComponent(code)}${forceSync ? '?sync=1' : ''}`,
          { cache: 'no-store' }
        );
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!silent) {
            setError(d.error || 'Link de pagamento não encontrado.');
            setData(null);
          }
        } else {
          setData(d);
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

  // Ao retornar do checkout (?outcome=approved|cancelled), valida imediatamente no servidor
  useEffect(() => {
    load(outcome === 'approved' || outcome === 'cancelled');
  }, [load, outcome]);

  // Polling curto enquanto aguarda finalização de captura após retorno aprovado
  useEffect(() => {
    if (!data) return;
    const shouldPoll =
      data.status === 'AUTHORIZED' || (outcome === 'approved' && data.status === 'PENDING');
    if (!shouldPoll) return;
    const t = setInterval(() => load(true, true), 4000);
    return () => clearInterval(t);
  }, [data, outcome, load]);

  if (loading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '12px',
          background: 'linear-gradient(180deg, #f8fafc 0%, #eef2ff 100%)',
          fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        }}
      >
        <div
          style={{
            width: 46,
            height: 46,
            borderRadius: '14px',
            background: 'linear-gradient(135deg, #059669, #4040ca)',
            color: '#fff',
            fontWeight: 900,
            fontSize: '20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          B
        </div>
        <div style={{ fontSize: '14px', fontWeight: 600, color: '#475569' }}>
          Carregando seu Pix Parcelado Benavera…
        </div>
      </div>
    );
  }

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
            padding: '34px 26px',
            textAlign: 'center',
            border: '1px solid #e2e8f0',
            boxShadow: '0 14px 36px rgba(15,23,42,0.07)',
          }}
        >
          <AlertTriangle size={34} color="#dc2626" style={{ marginBottom: '10px' }} />
          <h1 style={{ margin: '0 0 8px', fontSize: '20px', fontWeight: 800, color: '#0f172a' }}>
            Link indisponível
          </h1>
          <p style={{ margin: 0, fontSize: '14px', color: '#64748b', lineHeight: 1.55 }}>
            {error || 'Este link de Pix Parcelado não foi encontrado. Solicite um novo link à clínica.'}
          </p>
        </div>
      </div>
    );
  }

  const isPaid = data.status === 'PAID';
  const isClosed = ['CANCELLED', 'EXPIRED', 'DECLINED', 'REFUNDED'].includes(data.status);
  const schedule = Array.isArray(data.schedule) ? data.schedule : [];

  return (
    <div
      style={{
        minHeight: '100vh',
        background: 'radial-gradient(circle at top right, #eef2ff 0%, #f8fafc 50%, #f1f5f9 100%)',
        fontFamily: 'Inter, system-ui, -apple-system, sans-serif',
        color: '#0f172a',
        paddingBottom: '56px',
      }}
    >
      <style>{`@media print { .no-print { display: none !important; } }`}</style>

      {/* Header Benavera */}
      <header
        className="no-print"
        style={{
          background: 'rgba(255,255,255,0.9)',
          backdropFilter: 'blur(10px)',
          borderBottom: '1px solid #e2e8f0',
        }}
      >
        <div
          style={{
            maxWidth: '680px',
            margin: '0 auto',
            padding: '14px 20px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: 34,
                height: 34,
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #059669, #4040ca)',
                color: '#fff',
                fontWeight: 900,
                fontSize: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              B
            </div>
            <div>
              <div style={{ fontWeight: 900, fontSize: '16px', color: '#1c1d4c', lineHeight: 1.1 }}>
                Benavera
              </div>
              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>
                Pix Parcelado Seguro
              </div>
            </div>
          </div>

          <span
            style={{
              fontSize: '11px',
              fontWeight: 800,
              color: data.environment === 'production' ? '#047857' : '#4338ca',
              background: data.environment === 'production' ? '#ecfdf5' : '#eef2ff',
              border: `1px solid ${data.environment === 'production' ? '#a7f3d0' : '#c7d2fe'}`,
              padding: '4px 10px',
              borderRadius: '99px',
            }}
          >
            {data.environment === 'production' ? 'Ambiente Seguro' : 'Ambiente de Testes'}
          </span>
        </div>
      </header>

      <main style={{ maxWidth: '680px', margin: '28px auto 0', padding: '0 20px' }}>
        <div
          style={{
            background: '#fff',
            borderRadius: '24px',
            border: isPaid ? '1px solid #a7f3d0' : '1px solid #e2e8f0',
            overflow: 'hidden',
            boxShadow: '0 18px 46px rgba(15,23,42,0.08)',
          }}
        >
          {/* Topo */}
          <div
            style={{
              background: isPaid
                ? 'linear-gradient(135deg, #065f46 0%, #059669 65%, #10b981 100%)'
                : isClosed
                  ? 'linear-gradient(135deg, #334155 0%, #475569 100%)'
                  : 'linear-gradient(135deg, #1c1d4c 0%, #4040ca 60%, #059669 100%)',
              color: '#fff',
              padding: '30px 26px',
              textAlign: 'center',
            }}
          >
            <div
              style={{
                width: 58,
                height: 58,
                borderRadius: '18px',
                background: 'rgba(255,255,255,0.18)',
                border: '1.5px solid rgba(255,255,255,0.4)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 14px',
              }}
            >
              {isPaid ? (
                <CheckCircle2 size={32} />
              ) : isClosed ? (
                <AlertTriangle size={30} />
              ) : (
                <QrCode size={30} />
              )}
            </div>

            <div
              style={{
                display: 'inline-block',
                padding: '4px 12px',
                borderRadius: '99px',
                background: 'rgba(255,255,255,0.18)',
                fontSize: '11px',
                fontWeight: 800,
                letterSpacing: '0.04em',
                marginBottom: '8px',
              }}
            >
              {isPaid
                ? 'PIX PARCELADO CONFIRMADO'
                : data.status === 'AUTHORIZED'
                  ? 'CONFIRMANDO PAGAMENTO'
                  : isClosed
                    ? `COBRANÇA ${data.status === 'REFUNDED' ? 'REEMBOLSADA' : data.status === 'EXPIRED' ? 'EXPIRADA' : 'ENCERRADA'}`
                    : `PIX PARCELADO EM ATÉ ${data.installmentsPlan}X QUINZENAIS`}
            </div>

            <h1 style={{ margin: '0 0 6px', fontSize: '25px', fontWeight: 900 }}>
              {isPaid
                ? `Obrigado${data.patientFirstName ? `, ${data.patientFirstName}` : ''}!`
                : data.patientFirstName
                  ? `Olá, ${data.patientFirstName}`
                  : data.clinicNome}
            </h1>
            <p style={{ margin: 0, fontSize: '14px', color: 'rgba(255,255,255,0.9)' }}>
              {isPaid
                ? `Seu Pix Parcelado para ${data.clinicNome} foi confirmado.`
                : isClosed
                  ? `Esta cobrança não está mais ativa. Caso precise, solicite um novo link para ${data.clinicNome}.`
                  : `${data.clinicNome}${data.clinicCidade ? ` · ${data.clinicCidade}${data.clinicEstado ? `/${data.clinicEstado}` : ''}` : ''}`}
            </p>
          </div>

          {/* Corpo */}
          <div style={{ padding: '26px', display: 'grid', gap: '18px' }}>
            {/* Resumo */}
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
                <strong style={{ fontFamily: 'monospace' }}>{data.operationCode}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                <span style={{ color: '#64748b' }}>Clínica</span>
                <strong>{data.clinicNome}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                <span style={{ color: '#64748b' }}>Modalidade</span>
                <strong>Pix Parcelado ({data.installmentsPlan}x quinzenais)</strong>
              </div>
              {isPaid && (
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px' }}>
                  <span style={{ color: '#64748b' }}>Confirmado em</span>
                  <strong>{fmtDateTimeBr(data.paidAt)}</strong>
                </div>
              )}
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  paddingTop: '10px',
                  borderTop: '1px dashed #cbd5e1',
                }}
              >
                <span style={{ fontWeight: 700, color: '#334155' }}>Valor total</span>
                <span style={{ fontSize: '24px', fontWeight: 900, color: isPaid ? '#047857' : '#1c1d4c' }}>
                  {fmtBrl(data.amount)}
                </span>
              </div>
            </div>

            {/* Banner quando retornou aprovado mas ainda validando */}
            {(data.status === 'AUTHORIZED' || (outcome === 'approved' && data.status === 'PENDING')) && (
              <div
                style={{
                  padding: '13px 15px',
                  borderRadius: '12px',
                  background: '#fffbeb',
                  border: '1px solid #fcd34d',
                  color: '#92400e',
                  fontSize: '13px',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '10px',
                }}
              >
                <Clock size={18} style={{ flexShrink: 0, marginTop: '2px' }} />
                <div>
                  <strong>Validando confirmação do Pix…</strong>
                  <div style={{ marginTop: '2px' }}>
                    Assim que a 1ª parcela for confirmada no servidor, esta tela será atualizada automaticamente.
                  </div>
                </div>
              </div>
            )}

            {/* Cronograma quinzenal */}
            {schedule.length > 0 && !isClosed && (
              <div>
                <div
                  style={{
                    fontSize: '12px',
                    fontWeight: 800,
                    color: '#475569',
                    textTransform: 'uppercase',
                    letterSpacing: '0.04em',
                    marginBottom: '8px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                  }}
                >
                  <Calendar size={14} /> Como funcionam as {schedule.length} parcelas via Pix
                </div>
                <div style={{ display: 'grid', gap: '7px' }}>
                  {schedule.map((s: any) => (
                    <div
                      key={s.numero}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '10px 14px',
                        borderRadius: '11px',
                        background: s.numero === 1 ? '#ecfdf5' : '#f8fafc',
                        border: `1px solid ${s.numero === 1 ? '#a7f3d0' : '#e2e8f0'}`,
                        fontSize: '13.5px',
                      }}
                    >
                      <span style={{ fontWeight: 600, color: '#334155' }}>
                        {s.numero}ª parcela · {s.rotulo}
                      </span>
                      <strong style={{ color: s.numero === 1 ? '#047857' : '#0f172a' }}>
                        {fmtBrl(s.valor)}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* CTAs */}
            {isPaid ? (
              <button
                type="button"
                className="no-print"
                onClick={() => window.print()}
                style={{
                  width: '100%',
                  padding: '14px 18px',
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
                <Printer size={16} /> Imprimir ou salvar comprovante em PDF
              </button>
            ) : !isClosed ? (
              <div className="no-print" style={{ display: 'grid', gap: '10px' }}>
                {data.checkoutUrl && (
                  <a
                    href={data.checkoutUrl}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      padding: '16px 22px',
                      borderRadius: '14px',
                      background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
                      color: '#fff',
                      fontSize: '15.5px',
                      fontWeight: 800,
                      textDecoration: 'none',
                      boxShadow: '0 10px 24px rgba(5,150,105,0.28)',
                    }}
                  >
                    <QrCode size={18} />
                    Pagar com Pix Parcelado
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
                    borderRadius: '11px',
                    border: '1px solid #cbd5e1',
                    background: '#fff',
                    color: '#475569',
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
                  {syncing ? 'Verificando confirmação…' : 'Já concluiu o Pix? Verificar confirmação'}
                </button>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '6px',
                    fontSize: '12px',
                    color: '#64748b',
                    marginTop: '4px',
                  }}
                >
                  <ShieldCheck size={14} color="#059669" />
                  Sem cartão de crédito · 1ª parcela via Pix hoje e aprovação instantânea
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </main>
    </div>
  );
}

export default function PagarPixPublicPage() {
  return (
    <Suspense
      fallback={
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#f8fafc',
            color: '#64748b',
            fontFamily: 'Inter, system-ui, sans-serif',
          }}
        >
          Carregando…
        </div>
      }
    >
      <PagarPixContent />
    </Suspense>
  );
}
