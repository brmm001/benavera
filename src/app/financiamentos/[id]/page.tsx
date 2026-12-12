'use client';
// app/financiamentos/[id]/page.tsx — Detalhe da solicitação (clínica)

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Stage2CreditForm from '@/components/financiamentos/Stage2CreditForm';
import Stage2DocumentsPanel from '@/components/financiamentos/Stage2DocumentsPanel';
import Stage2SummaryCard from '@/components/financiamentos/Stage2SummaryCard';
import Stage2OfferBanner from '@/components/financiamentos/Stage2OfferBanner';
import { getCreditModalityInfo, getStageBadgeInfo } from '@/lib/financing-fields';
import type { Stage2DocumentDTO } from '@/lib/stage2-documents';
import type { Stage2CreditOffer } from '@/lib/stage2-offer';

const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string }> = {
  SUBMITTED: { label: 'Enviado', color: '#d97706', bg: '#fffbeb' },
  PRE_ANALYSIS: { label: 'Pré-análise', color: '#d97706', bg: '#fffbeb' },
  PRE_ANALYSIS_APPROVED: { label: 'Pré-aprovado', color: '#d97706', bg: '#fffbeb' },
  PRE_ANALYSIS_REVIEW: { label: 'Em revisão', color: '#d97706', bg: '#fffbeb' },
  INTERNAL_REVIEW: { label: 'Em análise', color: '#d97706', bg: '#fffbeb' },
  READY_FOR_LENDERS: { label: 'Encaminhando', color: '#d97706', bg: '#fffbeb' },
  SUBMITTED_TO_LENDER: { label: 'Em análise parceiro', color: '#d97706', bg: '#fffbeb' },
  LENDER_ANALYSIS: { label: 'Em análise parceiro', color: '#d97706', bg: '#fffbeb' },
  AWAITING_CLINIC: { label: 'Aguarda clínica', color: '#ea580c', bg: '#fff7ed' },
  AWAITING_DOCUMENTS: { label: 'Aguarda documentos', color: '#ea580c', bg: '#fff7ed' },
  PRE_APPROVED: { label: 'Pré-aprovado', color: '#0891b2', bg: '#ecfeff' },
  OFFERS_AVAILABLE: { label: 'Proposta disponível', color: '#0891b2', bg: '#ecfeff' },
  OFFER_SELECTED: { label: 'Opção escolhida', color: '#0891b2', bg: '#ecfeff' },
  CONTRACT_PENDING: { label: 'Contrato pendente', color: '#0891b2', bg: '#ecfeff' },
  CONTRACT_SENT: { label: 'Contrato enviado', color: '#0891b2', bg: '#ecfeff' },
  CONTRACT_SIGNED: { label: 'Contrato assinado', color: '#059669', bg: '#f0fdf4' },
  APPROVED: { label: 'Aprovado', color: '#059669', bg: '#f0fdf4' },
  PAYOUT_SCHEDULED: { label: 'Repasse programado', color: '#059669', bg: '#f0fdf4' },
  PAYOUT_COMPLETED: { label: 'Pago', color: '#059669', bg: '#f0fdf4' },
  TREATMENT_RELEASED: { label: 'Tratamento liberado', color: '#059669', bg: '#f0fdf4' },
  PRE_ANALYSIS_DECLINED: { label: 'Recusado', color: '#dc2626', bg: '#fef2f2' },
  DECLINED: { label: 'Recusado', color: '#dc2626', bg: '#fef2f2' },
  CANCELLED: { label: 'Cancelado', color: '#64748b', bg: '#f1f5f9' },
  EXPIRED: { label: 'Expirado', color: '#64748b', bg: '#f1f5f9' },
};

function formatCurrency(v: number) {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function formatDateTime(d: string) {
  return new Date(d).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function timeSince(d: string) {
  const diff = Date.now() - new Date(d).getTime();
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${mins % 60}min`;
  return `${mins}min`;
}

export default function FinanciamentoDetailPage() {
  const { id } = useParams();
  const router = useRouter();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [generatingLink, setGeneratingLink] = useState(false);
  const [proposalLink, setProposalLink] = useState('');
  const [copied, setCopied] = useState(false);
  const [stage2LinkLoading, setStage2LinkLoading] = useState(false);
  const [stage2ClientLink, setStage2ClientLink] = useState<{ url: string; whatsappUrl: string } | null>(null);
  const [stage2LinkCopied, setStage2LinkCopied] = useState(false);
  const [stage2LinkError, setStage2LinkError] = useState<string | null>(null);

  async function loadData() {
    setLoadError(null);
    try {
      const r = await fetch(`/api/applications/${id}`, { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setLoadError(d.error || (r.status === 404 ? 'Solicitação não encontrada.' : 'Erro ao carregar solicitação.'));
        setData(null);
      } else {
        setData(d);
      }
    } catch {
      setLoadError('Erro de conexão ao carregar solicitação.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [id]);

  async function ensureLink(): Promise<string> {
    if (proposalLink) return proposalLink;
    setGeneratingLink(true);
    const res = await fetch(`/api/applications/${id}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'generate_patient_link' }),
    });
    const d = await res.json();
    setGeneratingLink(false);
    if (d.url) {
      setProposalLink(d.url);
      return d.url;
    }
    return '';
  }

  async function handleCopyLink() {
    const url = await ensureLink();
    if (!url) return;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleGenerateStage2ClientLink() {
    setStage2LinkLoading(true);
    setStage2LinkError(null);
    try {
      const res = await fetch('/api/applications/client-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'STAGE2', applicationId: String(id) }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.url) {
        setStage2LinkError(d.error || 'Não foi possível gerar o link.');
      } else {
        setStage2ClientLink({ url: d.url, whatsappUrl: d.whatsappUrl });
      }
    } catch {
      setStage2LinkError('Erro de conexão ao gerar link.');
    } finally {
      setStage2LinkLoading(false);
    }
  }

  async function handleSendWhatsApp() {
    const url = await ensureLink();
    if (!url) return;
    const rawPhone = String(data?.application?.patient_celular || '').replace(/\D/g, '');
    const phone = rawPhone ? (rawPhone.startsWith('55') ? rawPhone : `55${rawPhone}`) : '';
    const msg = encodeURIComponent(
      `Olá, ${data?.application?.patient_nome || ''}! As opções de financiamento do seu tratamento na clínica ${data?.application?.clinic_nome || ''} já estão disponíveis. Confira e escolha a melhor opção para você: ${url}`
    );
    window.open(phone ? `https://wa.me/${phone}?text=${msg}` : `https://wa.me/?text=${msg}`, '_blank');
  }

  if (loading) return <div style={{ padding: '48px', color: '#94a3b8' }}>Carregando…</div>;
  if (!data?.application) {
    return (
      <div style={{ padding: '48px' }}>
        <p style={{ color: '#dc2626', fontWeight: 600, marginBottom: '12px' }}>
          {loadError || 'Solicitação não encontrada.'}
        </p>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            onClick={() => { setLoading(true); loadData(); }}
            style={{ padding: '8px 14px', background: '#6370f1', color: '#fff', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 600, fontFamily: 'inherit' }}
          >
            Tentar novamente
          </button>
          <button
            onClick={() => router.push('/financiamentos')}
            style={{ padding: '8px 14px', background: '#fff', color: '#475569', border: '1px solid #e2e8f0', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: 600, fontFamily: 'inherit' }}
          >
            ← Voltar
          </button>
        </div>
      </div>
    );
  }

  const app = data.application;
  const stage2Offer: Stage2CreditOffer | null = data.stage2Offer || null;
  const proposals = data.proposals || [];
  const events = data.events || [];
  const documents: Stage2DocumentDTO[] = Array.isArray(data.documents) ? data.documents : [];
  const st = STATUS_CONFIG[app.status] || { label: app.status, color: '#64748b', bg: '#f1f5f9' };
  const hasOffers = app.status === 'OFFERS_AVAILABLE' || proposals.length > 0;
  const elapsed = timeSince(app.created_at);
  const elapsedMins = Math.floor((Date.now() - new Date(app.created_at).getTime()) / 60000);
  const isOverSLA = elapsedMins > 15 && !['APPROVED', 'CONTRACT_SIGNED', 'PAYOUT_SCHEDULED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED', 'DECLINED', 'CANCELLED', 'EXPIRED'].includes(app.status);
  const stageBadge = getStageBadgeInfo(app.credit_stage, app.stage2_status);
  const modalityInfo = getCreditModalityInfo(app.credit_modality);
  const stage2Status = String(app.stage2_status || 'NOT_REQUESTED');
  const isClosed = ['DECLINED', 'CANCELLED', 'EXPIRED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(app.status);

  return (
    <div style={{ padding: '40px 48px', maxWidth: '1080px' }}>
      {/* Back */}
      <button onClick={() => router.push('/financiamentos')}
        style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b', fontSize: '14px', marginBottom: '24px', display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'inherit' }}>
        ← Voltar
      </button>

      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '24px' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px', flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0, fontSize: '24px', fontWeight: '800', color: '#1c1d4c', fontFamily: 'monospace' }}>
              {app.protocol}
            </h1>
            <span style={{ padding: '4px 12px', borderRadius: '20px', fontSize: '13px', fontWeight: '600', color: st.color, background: st.bg }}>
              {st.label}
            </span>
            <span style={{ padding: '4px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: '700', color: stageBadge.color, background: stageBadge.bg, border: `1px solid ${stageBadge.border}` }}>
              {stageBadge.label}
            </span>
            {modalityInfo && (
              <span style={{ padding: '4px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: '700', color: modalityInfo.badgeColor, background: modalityInfo.badgeBg, border: `1px solid ${modalityInfo.badgeBorder}` }}>
                {modalityInfo.icon} {modalityInfo.shortLabel}
              </span>
            )}
          </div>
          <p style={{ margin: 0, fontSize: '14px', color: isOverSLA ? '#dc2626' : '#94a3b8', fontWeight: isOverSLA ? '600' : '400' }}>
            {isOverSLA ? '⚠ ' : ''}
            {elapsed} desde a solicitação
          </p>
        </div>
      </div>

      {/* Stepper de 2 Etapas */}
      <div style={{
        display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '12px',
        background: '#fff', border: '1px solid #e2e8f0', borderRadius: '14px',
        padding: '16px 20px', marginBottom: '24px',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{ width: '28px', height: '28px', borderRadius: '50%', background: '#059669', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', fontWeight: 800, flexShrink: 0 }}>✓</div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a' }}>Etapa 1 — Cadastro inicial</div>
            <div style={{ fontSize: '11.5px', color: '#059669', fontWeight: 600 }}>Enviada</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{
            width: '28px', height: '28px', borderRadius: '50%', flexShrink: 0,
            background: stage2Status === 'SUBMITTED' || stage2Status === 'APPROVED' ? '#059669' : stage2Status === 'PENDING' ? '#6370f1' : '#e2e8f0',
            color: stage2Status === 'NOT_REQUESTED' ? '#64748b' : '#fff',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', fontWeight: 800,
          }}>
            {stage2Status === 'SUBMITTED' || stage2Status === 'APPROVED' ? '✓' : '2'}
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a' }}>Etapa 2 — Ficha completa + Docs</div>
            <div style={{ fontSize: '11.5px', fontWeight: 600, color: stage2Status === 'PENDING' ? '#4338ca' : stage2Status === 'SUBMITTED' || stage2Status === 'APPROVED' ? '#059669' : '#64748b' }}>
              {stage2Status === 'PENDING'
                ? 'Liberada — preencher abaixo'
                : stage2Status === 'SUBMITTED'
                  ? 'Enviada para análise'
                  : stage2Status === 'APPROVED'
                    ? 'Aprovada'
                    : 'Aguardando liberação Benavera'}
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <div style={{
            width: '28px', height: '28px', borderRadius: '50%', flexShrink: 0,
            background: ['APPROVED', 'OFFERS_AVAILABLE', 'OFFER_SELECTED', 'CONTRACT_SIGNED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(app.status) ? '#059669' : '#e2e8f0',
            color: ['APPROVED', 'OFFERS_AVAILABLE', 'OFFER_SELECTED', 'CONTRACT_SIGNED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(app.status) ? '#fff' : '#64748b',
            display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '13px', fontWeight: 800,
          }}>
            {['APPROVED', 'CONTRACT_SIGNED', 'PAYOUT_COMPLETED', 'TREATMENT_RELEASED'].includes(app.status) ? '✓' : '3'}
          </div>
          <div>
            <div style={{ fontSize: '12px', fontWeight: 800, color: '#0f172a' }}>Decisão e Proposta</div>
            <div style={{ fontSize: '11.5px', color: '#64748b', fontWeight: 600 }}>{st.label}</div>
          </div>
        </div>
      </div>

      {/* Formulário da Etapa 2 quando liberado pela Benavera */}
      {stage2Status === 'PENDING' && !isClosed && (
        <>
          <div style={{
            background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '14px',
            padding: '16px 20px', marginBottom: '16px',
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#065f46' }}>
                  🔗 Quer que o próprio cliente preencha a Etapa 2?
                </div>
                <div style={{ fontSize: '12.5px', color: '#047857', marginTop: '2px' }}>
                  Gere um link seguro e envie pelo WhatsApp para o cliente responder diretamente do celular.
                </div>
              </div>
              <button
                type="button"
                onClick={handleGenerateStage2ClientLink}
                disabled={stage2LinkLoading}
                style={{
                  padding: '9px 14px', background: '#059669', color: '#fff',
                  border: 'none', borderRadius: '8px', cursor: 'pointer',
                  fontSize: '13px', fontWeight: 700, fontFamily: 'inherit', whiteSpace: 'nowrap',
                }}
              >
                {stage2LinkLoading ? 'Gerando…' : '🔗 Gerar link da Etapa 2 p/ cliente'}
              </button>
            </div>
            {stage2LinkError && (
              <p style={{ margin: '8px 0 0', fontSize: '12.5px', color: '#dc2626', fontWeight: 600 }}>{stage2LinkError}</p>
            )}
            {stage2ClientLink && (
              <div style={{ marginTop: '12px', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  readOnly
                  value={stage2ClientLink.url}
                  style={{ flex: 1, minWidth: '220px', padding: '8px 10px', border: '1px solid #a7f3d0', borderRadius: '8px', fontSize: '12px', fontFamily: 'monospace', background: '#fff' }}
                />
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard.writeText(stage2ClientLink.url);
                    setStage2LinkCopied(true);
                    setTimeout(() => setStage2LinkCopied(false), 2000);
                  }}
                  style={{ padding: '8px 12px', background: stage2LinkCopied ? '#047857' : '#4f46e5', color: '#fff', border: 'none', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                >
                  {stage2LinkCopied ? '✓ Copiado!' : 'Copiar link'}
                </button>
                <a
                  href={stage2ClientLink.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ padding: '8px 12px', background: '#25D366', color: '#fff', borderRadius: '8px', fontSize: '12px', fontWeight: 700, textDecoration: 'none' }}
                >
                  📱 Enviar no WhatsApp
                </a>
              </div>
            )}
          </div>

          <Stage2CreditForm
            applicationId={String(id)}
            initialApp={app}
            initialDocuments={documents}
            stage2Offer={stage2Offer}
            stage2Note={app.stage2_note}
            mode="clinic"
            onDocumentsChange={nextDocs => setData((prev: any) => (prev ? { ...prev, documents: nextDocs } : prev))}
            onSubmitted={loadData}
          />
        </>
      )}

      {/* Oferta pré-aprovada da Etapa 2 visível após envio/aprovação da Etapa 2 */}
      {stage2Offer && (stage2Status !== 'PENDING' || isClosed) && (
        <Stage2OfferBanner
          offer={stage2Offer}
          valorTratamento={Number(app.valor_tratamento || 0)}
          roleView="clinic"
        />
      )}

      {/* Aviso quando ainda está na Etapa 1 aguardando liberação */}
      {stage2Status === 'NOT_REQUESTED' && !isClosed && (
        <div style={{
          background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '12px',
          padding: '14px 18px', marginBottom: '20px', fontSize: '13.5px', color: '#334155',
        }}>
          <strong>Etapa 1 em análise:</strong> assim que a Benavera liberar a Etapa 1, o <strong>total liberado</strong>, as{' '}
          <strong>opções de parcelamento</strong> e o formulário da <strong>Etapa 2 (ficha completa + documentos)</strong> aparecerão automaticamente aqui para preenchimento (ou envio por link ao cliente).
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 340px', gap: '24px' }}>
        {/* Main */}
        <div>
          {/* Resumo da Etapa 2 quando já enviada */}
          {stage2Status !== 'PENDING' && <Stage2SummaryCard app={app} />}

          {/* Documentos da Etapa 2 (visualização e anexos extras pela clínica) */}
          {(stage2Status !== 'PENDING' || isClosed) && (stage2Status !== 'NOT_REQUESTED' || documents.length > 0) && (
            <Stage2DocumentsPanel
              mode="clinic"
              applicationId={String(id)}
              documents={documents}
              onChange={nextDocs => setData((prev: any) => (prev ? { ...prev, documents: nextDocs } : prev))}
              canUpload={!isClosed}
              canDeleteAll={false}
            />
          )}

          {/* Dados */}
          <div style={{ background: 'white', borderRadius: '14px', padding: '24px', border: '1px solid #f1f5f9', marginBottom: '20px' }}>
            <h2 style={{ margin: '0 0 20px', fontSize: '15px', fontWeight: '700', color: '#1c1d4c' }}>Paciente</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              {[
                ['Nome', app.patient_nome],
                ['CPF/CNPJ', app.patient_cpf],
                ['Celular', app.patient_celular],
                ['E-mail', app.patient_email],
              ].map(([l, v]) => (
                <div key={l}>
                  <p style={{ margin: '0 0 2px', fontSize: '12px', color: '#94a3b8', fontWeight: '500' }}>{l}</p>
                  <p style={{ margin: 0, fontSize: '14px', color: '#334155', fontWeight: '500' }}>{v || '—'}</p>
                </div>
              ))}
            </div>

            <div style={{ height: '1px', background: '#f1f5f9', margin: '20px 0' }} />
            <h2 style={{ margin: '0 0 16px', fontSize: '15px', fontWeight: '700', color: '#1c1d4c' }}>Tratamento</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              {[
                ['Procedimento', app.procedimento],
                ['Categoria', app.categoria],
                ...(modalityInfo ? [['Modalidade', `${modalityInfo.icon} ${modalityInfo.label}`]] : []),
                ['Valor total', formatCurrency(app.valor_tratamento)],
                ['Entrada', formatCurrency(app.entrada)],
                ['A financiar', formatCurrency(app.valor_financiado)],
                ['Clínica', app.clinic_nome],
              ].map(([l, v]) => (
                <div key={l}>
                  <p style={{ margin: '0 0 2px', fontSize: '12px', color: '#94a3b8', fontWeight: '500' }}>{l}</p>
                  <p style={{ margin: 0, fontSize: '14px', color: '#334155', fontWeight: '500' }}>{v || '—'}</p>
                </div>
              ))}
            </div>
          </div>

          {/* Propostas disponíveis */}
          {hasOffers && proposals.length > 0 && (
            <div style={{ background: 'white', borderRadius: '14px', padding: '24px', border: '1px solid #f1f5f9', marginBottom: '20px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '20px' }}>
                <h2 style={{ margin: 0, fontSize: '15px', fontWeight: '700', color: '#1c1d4c' }}>
                  🎉 Propostas disponíveis
                </h2>
                <span style={{ fontSize: '13px', color: '#059669', fontWeight: '600' }}>
                  {proposals.length} opção{proposals.length > 1 ? 'ões' : ''}
                </span>
              </div>

              <p style={{ margin: '0 0 20px', fontSize: '14px', color: '#064e3b', background: '#ecfdf5', padding: '12px', borderRadius: '8px', border: '1px solid #a7f3d0' }}>
                Boas notícias. Encontramos opções para o paciente.
              </p>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {proposals.map((p: any, idx: number) => (
                  <div key={p.id} style={{
                    border: '1.5px solid #e0eaff', borderRadius: '12px', padding: '20px',
                    background: p.selecionada ? '#f0fdf4' : 'white',
                    borderColor: p.selecionada ? '#bbf7d0' : '#e0eaff',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
                      <p style={{ margin: 0, fontSize: '14px', fontWeight: '700', color: '#4040ca' }}>
                        {proposals.length > 1 ? `Opção ${idx + 1} · Benavera` : 'Financiamento Benavera'}
                      </p>
                      {p.selecionada && <span style={{ fontSize: '12px', fontWeight: '700', color: '#059669', background: '#dcfce7', padding: '2px 8px', borderRadius: '20px' }}>✓ Escolhida</span>}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                      {[
                        ['Financiado', formatCurrency(p.valor_financiado)],
                        ['Parcelas', `${p.parcelas}x`],
                        ['Parcela', formatCurrency(p.valor_parcela)],
                        ['Total', p.valor_total ? formatCurrency(p.valor_total) : '—'],
                      ].map(([l, v]) => (
                        <div key={l}>
                          <p style={{ margin: '0 0 2px', fontSize: '11px', color: '#94a3b8' }}>{l}</p>
                          <p style={{ margin: 0, fontSize: '14px', fontWeight: '700', color: '#1c1d4c' }}>{v}</p>
                        </div>
                      ))}
                    </div>
                    {(p.taxa_mensal || p.cet_anual) && (
                      <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#64748b' }}>
                        Taxa: {p.taxa_mensal ? `${(Number(p.taxa_mensal) * 100).toFixed(2)}% a.m.` : '—'}
                        {p.cet_anual ? ` · CET: ${(Number(p.cet_anual) * 100).toFixed(2)}% a.a.` : ''}
                      </p>
                    )}
                  </div>
                ))}
              </div>

              {/* Enviar para paciente */}
              <div style={{ marginTop: '20px', paddingTop: '20px', borderTop: '1px solid #f1f5f9' }}>
                <p style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: '600', color: '#334155' }}>
                  Enviar proposta ao paciente:
                </p>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    onClick={handleSendWhatsApp}
                    disabled={generatingLink}
                    style={{ padding: '10px 16px', background: '#25D366', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '600', fontFamily: 'inherit' }}
                  >
                    📱 Enviar no WhatsApp
                  </button>
                  <button
                    onClick={handleCopyLink}
                    disabled={generatingLink}
                    style={{ padding: '10px 16px', background: copied ? '#059669' : '#6370f1', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontSize: '13px', fontWeight: '600', fontFamily: 'inherit' }}
                  >
                    🔗 {generatingLink ? 'Gerando…' : copied ? '✓ Link copiado!' : 'Copiar link'}
                  </button>
                </div>
                {proposalLink && (
                  <div style={{ marginTop: '12px', background: '#f8fafc', borderRadius: '8px', padding: '10px 12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ flex: 1, fontSize: '13px', color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {proposalLink}
                    </span>
                    <button onClick={handleCopyLink}
                      style={{ padding: '6px 12px', background: copied ? '#059669' : '#6370f1', color: 'white', border: 'none', borderRadius: '6px', cursor: 'pointer', fontSize: '12px', fontWeight: '600', flexShrink: 0, fontFamily: 'inherit' }}>
                      {copied ? '✓ Copiado' : 'Copiar'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Timeline */}
          <div style={{ background: 'white', borderRadius: '14px', padding: '24px', border: '1px solid #f1f5f9' }}>
            <h2 style={{ margin: '0 0 20px', fontSize: '15px', fontWeight: '700', color: '#1c1d4c' }}>Timeline</h2>
            {events.length === 0 ? (
              <p style={{ color: '#94a3b8', fontSize: '14px' }}>Nenhum evento registrado.</p>
            ) : (
              <div>
                {events.map((evt: any, i: number) => (
                  <div key={evt.id} style={{ display: 'flex', gap: '12px', paddingBottom: i < events.length - 1 ? '16px' : 0, marginBottom: i < events.length - 1 ? '16px' : 0, borderBottom: i < events.length - 1 ? '1px solid #f8fafc' : 'none' }}>
                    <div style={{ width: '8px', height: '8px', borderRadius: '50%', background: '#6370f1', marginTop: '6px', flexShrink: 0 }} />
                    <div>
                      <p style={{ margin: '0 0 2px', fontSize: '13px', fontWeight: '600', color: '#334155' }}>
                        {evt.event.replace(/_/g, ' ')}
                      </p>
                      <p style={{ margin: 0, fontSize: '12px', color: '#94a3b8' }}>
                        {formatDateTime(evt.created_at)} · {evt.actor_name || evt.actor_type}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Sidebar */}
        <div>
          <div style={{ background: 'white', borderRadius: '14px', padding: '20px', border: '1px solid #f1f5f9', marginBottom: '16px' }}>
            <h3 style={{ margin: '0 0 16px', fontSize: '14px', fontWeight: '700', color: '#1c1d4c' }}>Informações</h3>
            {[
              ['Protocolo', app.protocol],
              ['Criado por', app.creator_name],
              ['Analista', app.analyst_name || 'A designar'],
              ['Criado em', formatDateTime(app.created_at)],
            ].map(([l, v]) => (
              <div key={l} style={{ marginBottom: '12px' }}>
                <p style={{ margin: '0 0 2px', fontSize: '12px', color: '#94a3b8' }}>{l}</p>
                <p style={{ margin: 0, fontSize: '13px', color: '#334155', fontWeight: '500' }}>{v}</p>
              </div>
            ))}
          </div>

          {app.status === 'INTERNAL_REVIEW' && (
            <div style={{ background: '#fffbeb', borderRadius: '14px', padding: '20px', border: '1px solid #fde68a' }}>
              <p style={{ margin: '0 0 8px', fontSize: '14px', fontWeight: '600', color: '#92400e' }}>🔍 Em análise</p>
              <p style={{ margin: 0, fontSize: '13px', color: '#78350f' }}>
                A equipe Benavera está analisando sua solicitação. Você receberá uma notificação assim que houver novidades.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
