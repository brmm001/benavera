'use client';
// src/app/preencher/[token]/page.tsx
// Página pública (sem login) para o próprio cliente preencher o financiamento (Etapa 1 completa ou Etapa 2 + infos)

import { useState, useEffect, useCallback } from 'react';
import { useParams } from 'next/navigation';
import BorrowerFieldsSection from '@/components/financiamentos/BorrowerFieldsSection';
import Stage2DocumentsPanel from '@/components/financiamentos/Stage2DocumentsPanel';
import Stage2OfferBanner from '@/components/financiamentos/Stage2OfferBanner';
import type { Stage2DocumentDTO } from '@/lib/stage2-documents';
import {
  CORREIOS_BUSCA_CEP_URL,
  CREDIT_MODALITY_OPTIONS,
  UF_OPTIONS,
  VINCULO_OCUPACAO_OPTIONS,
  createEmptyBorrowerForm,
  formatCep,
  formatCpfCnpj,
  formatPhoneBR,
  getCreditModalityInfo,
  onlyDigits,
  validateStage1BasicPayload,
  validateStage2ComplementaryPayload,
  type CreditModality,
  type Stage2FinancingData,
} from '@/lib/financing-fields';
import { validateStage2ExtraOnlyPayload } from '@/lib/client-financing-link';

const CATEGORIAS = [
  { value: 'odontologia', label: 'Odontologia' },
  { value: 'cirurgia_plastica', label: 'Cirurgia plástica' },
  { value: 'dermatologia', label: 'Dermatologia' },
  { value: 'estetica', label: 'Estética' },
  { value: 'oftalmologia', label: 'Oftalmologia' },
  { value: 'ortopedia', label: 'Ortopedia' },
  { value: 'fertilidade', label: 'Fertilidade' },
  { value: 'bariatrica', label: 'Bariátrica' },
  { value: 'transplante_capilar', label: 'Transplante capilar' },
  { value: 'outra', label: 'Outra' },
];

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '10px 12px',
  border: '1.5px solid #e2e8f0',
  borderRadius: '8px',
  fontSize: '14px',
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
  marginBottom: '6px',
};

function fmtBrl(v: number | string | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function parseCurrency(formatted: string): number {
  return parseFloat(formatted.replace(/[R$\s.]/g, '').replace(',', '.')) || 0;
}

export default function PreencherFinanciamentoPublicPage() {
  const params = useParams();
  const token = String(params?.token || '');

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [linkData, setLinkData] = useState<any>(null);

  // Etapa 1: modalidade + dados de contato + endereço residencial + tratamento (se não travado) + LGPD
  const [creditModality, setCreditModality] = useState<CreditModality | null>(null);
  const [stage1Cpf, setStage1Cpf] = useState('');
  const [stage1Nome, setStage1Nome] = useState('');
  const [stage1DataNasc, setStage1DataNasc] = useState('');
  const [stage1Celular, setStage1Celular] = useState('');
  const [stage1Email, setStage1Email] = useState('');
  const [stage1Cep, setStage1Cep] = useState('');
  const [stage1Logradouro, setStage1Logradouro] = useState('');
  const [stage1Numero, setStage1Numero] = useState('');
  const [stage1Bairro, setStage1Bairro] = useState('');
  const [stage1Complemento, setStage1Complemento] = useState('');
  const [stage1Cidade, setStage1Cidade] = useState('');
  const [stage1Estado, setStage1Estado] = useState('');
  const [stage1CepLoading, setStage1CepLoading] = useState(false);
  const [stage1CepFeedback, setStage1CepFeedback] = useState<string | null>(null);

  // Etapa 2: ficha completa (BorrowerFieldsSection) + infos complementares + documentos
  const [borrowerForm, setBorrowerForm] = useState<Stage2FinancingData>(() => createEmptyBorrowerForm());
  const [categoria, setCategoria] = useState('odontologia');
  const [procedimento, setProcedimento] = useState('');
  const [valorTratamentoStr, setValorTratamentoStr] = useState('');
  const [entradaStr, setEntradaStr] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [contactIfCreditAuthorized, setContactIfCreditAuthorized] = useState(false);
  const [stage2ConsentAccepted, setStage2ConsentAccepted] = useState(false);
  const [stage2ContactAuthorized, setStage2ContactAuthorized] = useState(false);

  // Etapa 2: + infos complementares
  const [profissao, setProfissao] = useState('');
  const [vinculo, setVinculo] = useState('');
  const [rendaStr, setRendaStr] = useState('');
  const [empresaNome, setEmpresaNome] = useState('');
  const [tempoAtividade, setTempoAtividade] = useState('');
  const [telefoneComercial, setTelefoneComercial] = useState('');
  const [bancoNome, setBancoNome] = useState('');
  const [bancoAgencia, setBancoAgencia] = useState('');
  const [bancoConta, setBancoConta] = useState('');
  const [chavePix, setChavePix] = useState('');
  const [observacoesComplementares, setObservacoesComplementares] = useState('');
  const [stage2Docs, setStage2Docs] = useState<Stage2DocumentDTO[]>([]);
  const [stage2SelectedParcelas, setStage2SelectedParcelas] = useState<number | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [submittedResult, setSubmittedResult] = useState<{ stage: string; protocol: string } | null>(null);

  const loadLink = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/preencher/${encodeURIComponent(token)}`, { cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setLoadError(d.error || 'Este link não está mais disponível.');
        setLinkData(null);
        return;
      }
      setLinkData(d);
      if (d.activeStage === 'STAGE2') {
        if (Array.isArray(d.existingDocuments)) {
          setStage2Docs(d.existingDocuments);
        }
        if (d.stage2Offer?.selectedParcelas) {
          setStage2SelectedParcelas(Number(d.stage2Offer.selectedParcelas));
        }
        if (d.borrowerPrefill && typeof d.borrowerPrefill === 'object') {
          setBorrowerForm(prev => ({
            ...prev,
            ...d.borrowerPrefill,
            referencias:
              Array.isArray(d.borrowerPrefill.referencias) && d.borrowerPrefill.referencias.length > 0
                ? d.borrowerPrefill.referencias
                : prev.referencias,
          }));
        }
      }
      if (d.activeStage === 'STAGE1') {
        if (d.creditModality) {
          setCreditModality(d.creditModality as CreditModality);
        }
        setCategoria(d.categoria || 'odontologia');
        setProcedimento(d.procedimento || '');
        if (d.valorTratamento) {
          setValorTratamentoStr(fmtBrl(d.valorTratamento));
        }
        if (d.entrada) {
          setEntradaStr(fmtBrl(d.entrada));
        }
        setStage1Nome(prev => prev || d.clientHintName || '');
        setStage1Celular(prev => prev || (d.clientHintPhone ? formatPhoneBR(d.clientHintPhone) : ''));
      }
    } catch {
      setLoadError('Erro de conexão ao carregar o formulário. Tente recarregar a página.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    loadLink();
  }, [loadLink]);

  async function lookupStage1Cep(cepValue: string) {
    const digits = onlyDigits(cepValue);
    if (digits.length !== 8) return;
    setStage1CepLoading(true);
    setStage1CepFeedback(null);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const data = await res.json();
      if (data?.erro) {
        setStage1CepFeedback('CEP não encontrado. Preencha o endereço manualmente.');
      } else {
        if (data.logradouro) setStage1Logradouro(data.logradouro);
        if (data.bairro) setStage1Bairro(data.bairro);
        if (data.localidade) setStage1Cidade(data.localidade);
        if (data.uf) setStage1Estado(data.uf);
        setStage1CepFeedback('Endereço preenchido automaticamente pelo CEP.');
      }
    } catch {
      setStage1CepFeedback('Não foi possível consultar o CEP automaticamente. Preencha manualmente.');
    } finally {
      setStage1CepLoading(false);
    }
  }

  async function handleSubmitStage1(e: React.FormEvent) {
    e.preventDefault();
    setErrors([]);

    const validation = validateStage1BasicPayload({
      creditModality,
      cpfCnpj: stage1Cpf,
      nome: stage1Nome,
      dataNascimento: stage1DataNasc,
      celular: stage1Celular,
      email: stage1Email,
      cep: stage1Cep,
      logradouro: stage1Logradouro,
      numero: stage1Numero,
      bairro: stage1Bairro,
      complemento: stage1Complemento,
      cidade: stage1Cidade,
      estado: stage1Estado,
    });
    const allErrors: string[] = validation.ok ? [] : [...validation.errors];

    const valorTratamentoNum = linkData?.treatmentLocked
      ? Number(linkData.valorTratamento || 0)
      : parseCurrency(valorTratamentoStr);
    const entradaNum = linkData?.treatmentLocked
      ? Number(linkData.entrada || 0)
      : parseCurrency(entradaStr);
    const valorFinanciado = Math.max(0, valorTratamentoNum - entradaNum);

    if (!linkData?.treatmentLocked) {
      if (!procedimento.trim()) {
        allErrors.push('Informe o procedimento / tratamento.');
      }
      if (valorTratamentoNum <= 0 || valorFinanciado <= 0) {
        allErrors.push('Informe um valor válido para o tratamento.');
      }
    }
    if (!consentAccepted) {
      allErrors.push('Aceite a autorização para consulta dos seus dados cadastrais e de crédito (LGPD).');
    }
    if (!contactIfCreditAuthorized) {
      allErrors.push('Aceite a autorização para a Benavera entrar em contato caso você tenha crédito disponível.');
    }

    if (allErrors.length > 0 || !validation.ok) {
      setErrors(allErrors);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/preencher/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          creditModality: validation.data.creditModality,
          borrower: validation.data,
          categoria,
          procedimento: linkData?.procedimento || procedimento.trim(),
          valorTratamento: valorTratamentoNum,
          entrada: entradaNum,
          consentAccepted: true,
          contactIfCreditAuthorized: true,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        setErrors(Array.isArray(d.errors) && d.errors.length > 0 ? d.errors : [d.error || 'Erro ao enviar ficha.']);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setSubmittedResult({ stage: 'STAGE1', protocol: String(d.protocol || '') });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setErrors(['Erro de conexão ao enviar os dados. Tente novamente.']);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmitStage2(e: React.FormEvent) {
    e.preventDefault();
    setErrors([]);

    const extrasPayload = {
      profissao,
      vinculo,
      rendaMensal: rendaStr,
      empresaNome,
      tempoAtividade,
      telefoneComercial,
      bancoNome,
      bancoAgencia,
      bancoConta,
      chavePix,
      observacoesComplementares,
    };

    const stage2Errors: string[] = [];
    if (linkData?.needsBorrowerFicha) {
      const fullCheck = validateStage2ComplementaryPayload(
        { ...borrowerForm, ...extrasPayload },
        { requireExtraInfo: true }
      );
      if (!fullCheck.ok) {
        stage2Errors.push(...fullCheck.errors);
      }
    } else {
      const extraCheck = validateStage2ExtraOnlyPayload(extrasPayload);
      if (!extraCheck.ok) {
        stage2Errors.push(...extraCheck.errors);
      }
    }
    if (!stage2ConsentAccepted) {
      stage2Errors.push('Aceite a autorização para consulta dos seus dados cadastrais e de crédito (LGPD).');
    }
    if (!stage2ContactAuthorized) {
      stage2Errors.push('Aceite a autorização para a Benavera entrar em contato caso você tenha crédito disponível.');
    }
    if (stage2Errors.length > 0) {
      setErrors(stage2Errors);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/preencher/${encodeURIComponent(token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          extras: extrasPayload,
          ...(linkData?.needsBorrowerFicha ? { borrower: borrowerForm } : {}),
          ...(stage2SelectedParcelas ? { selectedParcelas: stage2SelectedParcelas } : {}),
          consentAccepted: true,
          contactIfCreditAuthorized: true,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        setErrors(Array.isArray(d.errors) && d.errors.length > 0 ? d.errors : [d.error || 'Erro ao enviar Etapa 2.']);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      setSubmittedResult({ stage: 'STAGE2', protocol: String(d.protocol || linkData?.protocol || '') });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch {
      setErrors(['Erro de conexão ao enviar as informações. Tente novamente.']);
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ width: 44, height: 44, border: '4px solid #e2e8f0', borderTopColor: '#4f46e5', borderRadius: '50%', animation: 'spin 0.9s linear infinite', margin: '0 auto 14px' }} />
          <p style={{ color: '#64748b', fontSize: '14px' }}>Carregando formulário seguro…</p>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      </div>
    );
  }

  if (loadError || !linkData) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f8fafc', padding: '20px', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
        <div style={{ maxWidth: '480px', width: '100%', background: '#fff', borderRadius: '18px', padding: '32px', boxShadow: '0 6px 24px rgba(15,23,42,0.06)', textAlign: 'center', border: '1px solid #e2e8f0' }}>
          <div style={{ fontSize: '40px', marginBottom: '12px' }}>⚠️</div>
          <h1 style={{ margin: '0 0 8px', fontSize: '20px', fontWeight: 800, color: '#1c1d4c' }}>Link indisponível</h1>
          <p style={{ margin: '0 0 20px', fontSize: '14px', color: '#64748b', lineHeight: 1.55 }}>
            {loadError || 'Este link expirou ou não é mais válido. Peça um novo link diretamente para a clínica.'}
          </p>
          <div style={{ padding: '12px', borderRadius: '10px', background: '#f8fafc', fontSize: '12.5px', color: '#475569' }}>
            Benavera · Ambiente seguro de financiamento em saúde
          </div>
        </div>
      </div>
    );
  }

  const showCompleted = Boolean(submittedResult) || linkData.activeStage === 'COMPLETED';
  const completedProtocol = submittedResult?.protocol || linkData.protocol || '';
  const completedStage = submittedResult?.stage || (linkData.stage2Status === 'SUBMITTED' || linkData.stage2Status === 'APPROVED' ? 'STAGE2' : 'STAGE1');

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc', fontFamily: 'system-ui, -apple-system, sans-serif', color: '#0f172a' }}>
      {/* Header */}
      <header style={{ background: '#fff', borderBottom: '1px solid #e2e8f0', padding: '14px 20px', position: 'sticky', top: 0, zIndex: 20 }}>
        <div style={{ maxWidth: '920px', margin: '0 auto', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div style={{ width: 34, height: 34, borderRadius: '9px', background: 'linear-gradient(135deg, #6370f1, #4040ca)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 900, fontSize: '17px' }}>
              B
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: '15px', color: '#1c1d4c', lineHeight: 1.1 }}>Benavera</div>
              <div style={{ fontSize: '11.5px', color: '#64748b' }}>Formulário seguro de financiamento</div>
            </div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '11px', color: '#64748b' }}>Clínica credenciada</div>
            <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#1c1d4c' }}>{linkData.clinicNome}</div>
          </div>
        </div>
      </header>

      <main style={{ maxWidth: '920px', margin: '0 auto', padding: '28px 16px 72px' }}>
        {/* ── TELA DE CONFIRMAÇÃO / JÁ ENVIADO ── */}
        {showCompleted && (
          <div style={{ background: '#fff', borderRadius: '18px', border: '1px solid #e2e8f0', padding: '40px 28px', textAlign: 'center', maxWidth: '580px', margin: '24px auto', boxShadow: '0 8px 28px rgba(15,23,42,0.05)' }}>
            <div style={{ width: 68, height: 68, borderRadius: '18px', background: 'linear-gradient(135deg, #059669, #047857)', color: '#fff', fontSize: '32px', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
              ✓
            </div>
            <h1 style={{ margin: '0 0 8px', fontSize: '23px', fontWeight: 800, color: '#1c1d4c' }}>
              {completedStage === 'STAGE2' ? 'Etapa 2 enviada com sucesso!' : 'Ficha enviada com sucesso!'}
            </h1>
            <p style={{ margin: '0 0 20px', fontSize: '14.5px', color: '#475569', lineHeight: 1.55 }}>
              Seus dados foram enviados com segurança para <strong>{linkData.clinicNome}</strong> e para a análise de crédito da <strong>Benavera</strong>.
            </p>
            {completedProtocol && (
              <div style={{ display: 'inline-block', background: '#eef2ff', border: '1px solid #c7d2fe', borderRadius: '10px', padding: '10px 20px', marginBottom: '20px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#6370f1', textTransform: 'uppercase' }}>Protocolo</div>
                <div style={{ fontSize: '18px', fontWeight: 800, color: '#1c1d4c', fontFamily: 'monospace' }}>{completedProtocol}</div>
              </div>
            )}

            <div
              style={{
                background: '#fffbeb',
                border: '1.5px solid #fcd34d',
                borderRadius: '12px',
                padding: '16px 18px',
                marginBottom: '20px',
                textAlign: 'left',
              }}
            >
              <div style={{ fontSize: '14px', fontWeight: 800, color: '#92400e', marginBottom: '6px' }}>
                📱 Fique atento ao recebimento de SMS!
              </div>
              <p style={{ margin: 0, fontSize: '13.5px', color: '#78350f', lineHeight: 1.55 }}>
                Com o cadastro finalizado, acompanhe atentamente o <strong>SMS no celular informado</strong> — você poderá receber um código ou link por SMS para confirmar e concluir a liberação do seu financiamento.
              </p>
            </div>

            <p style={{ margin: 0, fontSize: '13px', color: '#64748b', lineHeight: 1.55 }}>
              {completedStage === 'STAGE2'
                ? 'A equipe já recebeu suas informações complementares e entrará em contato assim que a análise for concluída.'
                : 'Acompanhe o retorno diretamente com a clínica. Se a equipe solicitar informações complementares (Etapa 2), você poderá preencher usando o link enviado.'}
            </p>
          </div>
        )}

        {/* ── FORMULÁRIO ETAPA 1 (FICHA COMPLETA) ── */}
        {!showCompleted && linkData.activeStage === 'STAGE1' && (
          <form onSubmit={handleSubmitStage1}>
            {/* Resumo do convite / tratamento */}
            <div style={{ background: 'linear-gradient(135deg, #1c1d4c, #312e81)', color: '#fff', borderRadius: '16px', padding: '24px', marginBottom: '22px' }}>
              <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 800, background: 'rgba(255,255,255,0.16)', color: '#e0e7ff', marginBottom: '10px' }}>
                ETAPA 1 DE 2 — FICHA DE FINANCIAMENTO
              </span>
              <h1 style={{ margin: '0 0 6px', fontSize: '22px', fontWeight: 800 }}>
                Preencha sua ficha de financiamento
              </h1>
              <p style={{ margin: 0, fontSize: '14px', color: 'rgba(255,255,255,0.82)', lineHeight: 1.5 }}>
                Enviado por <strong>{linkData.clinicNome}</strong>. Preencha os campos abaixo com atenção; seus dados são criptografados e protegidos pela LGPD.
              </p>

              {linkData.treatmentLocked && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '12px', marginTop: '18px', paddingTop: '16px', borderTop: '1px solid rgba(255,255,255,0.15)' }}>
                  <div>
                    <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.65)' }}>Procedimento</div>
                    <div style={{ fontSize: '14px', fontWeight: 700 }}>{linkData.procedimento || 'Tratamento clínico'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.65)' }}>Valor total</div>
                    <div style={{ fontSize: '16px', fontWeight: 800 }}>{fmtBrl(linkData.valorTratamento)}</div>
                  </div>
                  {Number(linkData.entrada || 0) > 0 && (
                    <div>
                      <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.65)' }}>Entrada</div>
                      <div style={{ fontSize: '16px', fontWeight: 800 }}>{fmtBrl(linkData.entrada)}</div>
                    </div>
                  )}
                  <div>
                    <div style={{ fontSize: '11px', color: '#6ee7b7' }}>Valor a financiar</div>
                    <div style={{ fontSize: '18px', fontWeight: 900, color: '#6ee7b7' }}>{fmtBrl(linkData.valorFinanciado)}</div>
                  </div>
                </div>
              )}
            </div>

            {linkData.note && (
              <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '12px', padding: '12px 16px', marginBottom: '20px', fontSize: '13.5px', color: '#92400e' }}>
                <strong>Recado da clínica:</strong> {linkData.note}
              </div>
            )}

            {errors.length > 0 && (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px', padding: '14px 18px', marginBottom: '20px', color: '#991b1b', fontSize: '13px' }}>
                <p style={{ margin: '0 0 6px', fontWeight: 700 }}>Verifique os campos obrigatórios abaixo:</p>
                <ul style={{ margin: 0, paddingLeft: '18px' }}>
                  {errors.map((err, idx) => (
                    <li key={idx} style={{ marginBottom: '2px' }}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Dados do tratamento caso o link tenha sido gerado sem valor fixo */}
            {!linkData.treatmentLocked && (
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', marginBottom: '20px' }}>
                <h2 style={{ margin: '0 0 14px', fontSize: '13px', fontWeight: 800, color: '#1c1d4c', textTransform: 'uppercase', letterSpacing: '0.06em', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
                  Dados do Tratamento
                </h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '14px' }}>
                  <div>
                    <label style={labelStyle}>Categoria *</label>
                    <select value={categoria} onChange={e => setCategoria(e.target.value)} style={inputStyle}>
                      {CATEGORIAS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label style={labelStyle}>Procedimento *</label>
                    <input
                      type="text"
                      placeholder="Ex: Implante dentário, Estética…"
                      value={procedimento}
                      onChange={e => setProcedimento(e.target.value)}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Valor do tratamento *</label>
                    <input
                      type="text"
                      placeholder="R$ 0,00"
                      value={valorTratamentoStr}
                      onChange={e => {
                        const digits = e.target.value.replace(/\D/g, '');
                        if (!digits) { setValorTratamentoStr(''); return; }
                        setValorTratamentoStr(fmtBrl(parseInt(digits, 10) / 100));
                      }}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Entrada (opcional)</label>
                    <input
                      type="text"
                      placeholder="R$ 0,00"
                      value={entradaStr}
                      onChange={e => {
                        const digits = e.target.value.replace(/\D/g, '');
                        if (!digits) { setEntradaStr(''); return; }
                        setEntradaStr(fmtBrl(parseInt(digits, 10) / 100));
                      }}
                      style={inputStyle}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Passo 1: Modalidade de crédito */}
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', marginBottom: '20px', boxShadow: '0 2px 10px rgba(15,23,42,0.03)' }}>
              <h2 style={{ margin: '0 0 6px', fontSize: '13px', fontWeight: 800, color: '#1c1d4c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                1. Escolha a modalidade de crédito *
              </h2>
              <p style={{ margin: '0 0 14px', fontSize: '13px', color: '#64748b' }}>
                Selecione qual opção de financiamento melhor se encaixa no seu perfil:
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '12px' }}>
                {CREDIT_MODALITY_OPTIONS.map(opt => {
                  const selected = creditModality === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setCreditModality(opt.value)}
                      style={{
                        textAlign: 'left',
                        padding: '16px',
                        borderRadius: '12px',
                        border: `2px solid ${selected ? opt.badgeColor : '#e2e8f0'}`,
                        background: selected ? opt.badgeBg : '#fff',
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      <div style={{ fontSize: '24px', marginBottom: '6px' }}>{opt.icon}</div>
                      <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#1c1d4c', marginBottom: '4px' }}>
                        {opt.label}
                      </div>
                      <div style={{ fontSize: '12.5px', color: '#475569', lineHeight: 1.45 }}>
                        {opt.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Passo 2: 5 campos essenciais de contato (Etapa 1) */}
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', marginBottom: '20px', boxShadow: '0 2px 10px rgba(15,23,42,0.03)' }}>
              <h2 style={{ margin: '0 0 14px', fontSize: '13px', fontWeight: 800, color: '#1c1d4c', textTransform: 'uppercase', letterSpacing: '0.06em', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
                2. Seus dados para contato
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
                <div>
                  <label style={labelStyle}>CPF *</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    placeholder="000.000.000-00"
                    value={stage1Cpf}
                    onChange={e => setStage1Cpf(formatCpfCnpj(e.target.value))}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Nome completo *</label>
                  <input
                    type="text"
                    required
                    placeholder="Seu nome completo"
                    value={stage1Nome}
                    onChange={e => setStage1Nome(e.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Data de aniversário *</label>
                  <input
                    type="date"
                    required
                    value={stage1DataNasc}
                    onChange={e => setStage1DataNasc(e.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Telefone / WhatsApp para contato *</label>
                  <input
                    type="tel"
                    inputMode="tel"
                    required
                    placeholder="(00) 00000-0000"
                    value={stage1Celular}
                    onChange={e => setStage1Celular(formatPhoneBR(e.target.value))}
                    style={inputStyle}
                  />
                </div>
                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>E-mail para contato *</label>
                  <input
                    type="email"
                    required
                    placeholder="seuemail@exemplo.com"
                    value={stage1Email}
                    onChange={e => setStage1Email(e.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>
            </div>

            {/* Passo 3: Endereço residencial (Etapa 1) */}
            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', marginBottom: '20px', boxShadow: '0 2px 10px rgba(15,23,42,0.03)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px', marginBottom: '14px' }}>
                <h2 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#1c1d4c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  3. Endereço residencial
                </h2>
                <a
                  href={CORREIOS_BUSCA_CEP_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ fontSize: '12px', color: '#4338ca', fontWeight: 700, textDecoration: 'underline' }}
                >
                  Não sabe o CEP? Consultar nos Correios
                </a>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
                <div>
                  <label style={labelStyle}>CEP *</label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      placeholder="00000-000"
                      value={stage1Cep}
                      onChange={e => {
                        const formatted = formatCep(e.target.value);
                        setStage1Cep(formatted);
                        if (onlyDigits(formatted).length === 8) {
                          lookupStage1Cep(formatted);
                        }
                      }}
                      style={{ ...inputStyle, flex: 1 }}
                    />
                    <button
                      type="button"
                      onClick={() => lookupStage1Cep(stage1Cep)}
                      disabled={stage1CepLoading || onlyDigits(stage1Cep).length !== 8}
                      style={{
                        padding: '0 12px',
                        background: '#eef2ff',
                        color: '#4338ca',
                        border: '1px solid #c7d2fe',
                        borderRadius: '8px',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: stage1CepLoading || onlyDigits(stage1Cep).length !== 8 ? 'not-allowed' : 'pointer',
                        fontFamily: 'inherit',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {stage1CepLoading ? '…' : 'Buscar'}
                    </button>
                  </div>
                  {stage1CepFeedback && (
                    <p style={{ margin: '4px 0 0', fontSize: '11.5px', color: '#64748b' }}>{stage1CepFeedback}</p>
                  )}
                </div>

                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>Logradouro (Rua / Avenida) *</label>
                  <input
                    type="text"
                    required
                    placeholder="Rua, Avenida, Travessa…"
                    value={stage1Logradouro}
                    onChange={e => setStage1Logradouro(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Número *</label>
                  <input
                    type="text"
                    required
                    placeholder="Nº ou S/N"
                    value={stage1Numero}
                    onChange={e => setStage1Numero(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Bairro *</label>
                  <input
                    type="text"
                    required
                    placeholder="Bairro"
                    value={stage1Bairro}
                    onChange={e => setStage1Bairro(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Complemento</label>
                  <input
                    type="text"
                    placeholder="Apto, Bloco, Casa (opcional)"
                    value={stage1Complemento}
                    onChange={e => setStage1Complemento(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Cidade *</label>
                  <input
                    type="text"
                    required
                    placeholder="Cidade"
                    value={stage1Cidade}
                    onChange={e => setStage1Cidade(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Estado (UF) *</label>
                  <select
                    required
                    value={stage1Estado}
                    onChange={e => setStage1Estado(e.target.value)}
                    style={inputStyle}
                  >
                    <option value="">SELECIONE</option>
                    {UF_OPTIONS.map(uf => (
                      <option key={uf} value={uf}>{uf}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* Autorizações obrigatórias (consulta de dados + contato Benavera se crédito) */}
            <div
              style={{
                background: '#fffbeb',
                border: '1.5px solid #fde68a',
                borderRadius: '12px',
                padding: '16px 18px',
                marginBottom: '22px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <p style={{ margin: 0, fontSize: '12px', fontWeight: 800, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                🔒 Autorizações obrigatórias (LGPD)
              </p>

              <label htmlFor="client-lgpd-consent" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  id="client-lgpd-consent"
                  checked={consentAccepted}
                  onChange={e => setConsentAccepted(e.target.checked)}
                  style={{ width: 18, height: 18, marginTop: '2px', cursor: 'pointer', flexShrink: 0 }}
                />
                <span style={{ fontSize: '13px', color: '#78350f', lineHeight: 1.5 }}>
                  <strong>Autorização para consulta dos meus dados:</strong> confirmo que os dados informados são verdadeiros e{' '}
                  <strong>autorizo a consulta dos meus dados cadastrais e de crédito</strong> pela{' '}
                  <strong>{linkData.clinicNome}</strong>, pela <strong>Benavera</strong> e pelas instituições financeiras
                  parceiras para análise de financiamento, nos termos da LGPD.
                </span>
              </label>

              <label htmlFor="client-contact-credit-consent" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  id="client-contact-credit-consent"
                  checked={contactIfCreditAuthorized}
                  onChange={e => setContactIfCreditAuthorized(e.target.checked)}
                  style={{ width: 18, height: 18, marginTop: '2px', cursor: 'pointer', flexShrink: 0 }}
                />
                <span style={{ fontSize: '13px', color: '#78350f', lineHeight: 1.5 }}>
                  <strong>Autorização de contato se houver crédito:</strong>{' '}
                  <strong>autorizo a Benavera a entrar em contato comigo</strong> (por WhatsApp, telefone, SMS ou e-mail){' '}
                  <strong>caso eu possua crédito disponível ou pré-aprovado</strong>, para apresentar as condições e auxiliar na conclusão do financiamento.
                </span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              style={{
                width: '100%',
                padding: '15px 24px',
                background: submitting ? '#94a3b8' : 'linear-gradient(135deg, #6370f1, #4040ca)',
                color: '#fff',
                border: 'none',
                borderRadius: '12px',
                fontSize: '15.5px',
                fontWeight: 800,
                cursor: submitting ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
                boxShadow: submitting ? 'none' : '0 6px 20px rgba(99,112,241,0.35)',
              }}
            >
              {submitting ? 'Enviando sua ficha com segurança…' : 'Enviar ficha para análise →'}
            </button>
          </form>
        )}

        {/* ── FORMULÁRIO ETAPA 2 (+ INFOS COMPLEMENTARES) ── */}
        {!showCompleted && linkData.activeStage === 'STAGE2' && (
          <form onSubmit={handleSubmitStage2}>
            <div style={{ background: 'linear-gradient(135deg, #1c1d4c, #312e81)', color: '#fff', borderRadius: '16px', padding: '24px', marginBottom: '22px' }}>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
                <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 800, background: 'rgba(110,231,183,0.2)', color: '#6ee7b7' }}>
                  {linkData.stage2Offer
                    ? 'ETAPA 2 DE 2 — CRÉDITO LIBERADO + PARCELAMENTO + FICHA E DOCS'
                    : 'ETAPA 2 DE 2 — FICHA COMPLETA + DOCUMENTOS'}
                </span>
                {getCreditModalityInfo(linkData.creditModality) && (
                  <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 800, background: 'rgba(255,255,255,0.16)', color: '#e0e7ff' }}>
                    {getCreditModalityInfo(linkData.creditModality)?.icon}{' '}
                    {getCreditModalityInfo(linkData.creditModality)?.shortLabel}
                  </span>
                )}
              </div>
              <h1 style={{ margin: '0 0 6px', fontSize: '22px', fontWeight: 800 }}>
                {linkData.clientFirstName ? `Olá, ${linkData.clientFirstName}! ` : ''}
                {linkData.stage2Offer
                  ? 'Confira seu crédito liberado, escolha o parcelamento e finalize sua ficha'
                  : 'Complete sua ficha e envie seus documentos'}
              </h1>
              <p style={{ margin: 0, fontSize: '14px', color: 'rgba(255,255,255,0.82)', lineHeight: 1.5 }}>
                Protocolo <strong style={{ fontFamily: 'monospace' }}>{linkData.protocol}</strong> · {linkData.clinicNome}
                {linkData.valorFinanciado ? ` · A financiar: ${fmtBrl(linkData.valorFinanciado)}` : ''}
              </p>
            </div>

            {linkData.stage2Offer && (
              <Stage2OfferBanner
                offer={linkData.stage2Offer}
                valorTratamento={linkData.valorTratamento}
                selectable
                selectedParcelas={stage2SelectedParcelas}
                onSelectParcelas={setStage2SelectedParcelas}
                roleView="client"
              />
            )}

            {linkData.stage2Note && (
              <div style={{ background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: '12px', padding: '14px 16px', marginBottom: '20px', fontSize: '13.5px', color: '#92400e' }}>
                <strong>Solicitação da análise:</strong> {linkData.stage2Note}
              </div>
            )}

            {errors.length > 0 && (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '12px', padding: '14px 18px', marginBottom: '20px', color: '#991b1b', fontSize: '13px' }}>
                <p style={{ margin: '0 0 6px', fontWeight: 700 }}>Corrija os campos obrigatórios abaixo:</p>
                <ul style={{ margin: 0, paddingLeft: '18px' }}>
                  {errors.map((err, idx) => (
                    <li key={idx} style={{ marginBottom: '2px' }}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {linkData.needsBorrowerFicha && (
              <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '26px', marginBottom: '20px' }}>
                <BorrowerFieldsSection form={borrowerForm} onChange={setBorrowerForm} />
              </div>
            )}

            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '26px', marginBottom: '22px' }}>
              <h2 style={{ margin: '0 0 14px', fontSize: '13px', fontWeight: 800, color: '#1c1d4c', textTransform: 'uppercase', letterSpacing: '0.06em', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
                Dados Profissionais e Renda
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px', marginBottom: '24px' }}>
                <div>
                  <label style={labelStyle}>Profissão / Ocupação *</label>
                  <input type="text" required placeholder="Ex: Engenheiro, Autônomo…" value={profissao} onChange={e => setProfissao(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Vínculo Profissional *</label>
                  <select required value={vinculo} onChange={e => setVinculo(e.target.value)} style={inputStyle}>
                    <option value="">SELECIONE</option>
                    {VINCULO_OCUPACAO_OPTIONS.map(opt => <option key={opt} value={opt}>{opt}</option>)}
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>Renda Mensal (R$) *</label>
                  <input
                    type="text"
                    required
                    placeholder="R$ 0,00"
                    value={rendaStr}
                    onChange={e => {
                      const digits = e.target.value.replace(/\D/g, '');
                      if (!digits) { setRendaStr(''); return; }
                      setRendaStr(fmtBrl(parseInt(digits, 10) / 100));
                    }}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Empresa / Fonte Pagadora</label>
                  <input type="text" placeholder="Nome da empresa ou órgão" value={empresaNome} onChange={e => setEmpresaNome(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Tempo na Atividade / Admissão</label>
                  <input type="text" placeholder="Ex: 2 anos ou 05/2023" value={tempoAtividade} onChange={e => setTempoAtividade(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Telefone Comercial</label>
                  <input type="tel" placeholder="(00) 0000-0000" value={telefoneComercial} onChange={e => setTelefoneComercial(formatPhoneBR(e.target.value))} style={inputStyle} />
                </div>
              </div>

              <h2 style={{ margin: '0 0 14px', fontSize: '13px', fontWeight: 800, color: '#1c1d4c', textTransform: 'uppercase', letterSpacing: '0.06em', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
                Dados Bancários e Observações (opcional)
              </h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px', marginBottom: '14px' }}>
                <div>
                  <label style={labelStyle}>Banco</label>
                  <input type="text" placeholder="Ex: Itaú, Nubank, Caixa…" value={bancoNome} onChange={e => setBancoNome(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Agência</label>
                  <input type="text" placeholder="0001" value={bancoAgencia} onChange={e => setBancoAgencia(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Conta</label>
                  <input type="text" placeholder="00000-0" value={bancoConta} onChange={e => setBancoConta(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label style={labelStyle}>Chave PIX</label>
                  <input type="text" placeholder="CPF, celular, e-mail ou aleatória" value={chavePix} onChange={e => setChavePix(e.target.value)} style={inputStyle} />
                </div>
              </div>
              <div>
                <label style={labelStyle}>Informações adicionais / observações</label>
                <textarea
                  rows={3}
                  placeholder="Adicione informações extras solicitadas pela clínica ou pela Benavera…"
                  value={observacoesComplementares}
                  onChange={e => setObservacoesComplementares(e.target.value)}
                  style={{ ...inputStyle, resize: 'vertical' }}
                />
              </div>
            </div>

            {/* Documentos da Etapa 2 (envio pelo cliente) */}
            <Stage2DocumentsPanel
              mode="client"
              publicToken={token}
              documents={stage2Docs}
              onChange={setStage2Docs}
              canUpload
              embedded
            />

            {/* Autorizações obrigatórias da Etapa 2 (consulta de dados + contato Benavera se crédito) */}
            <div
              style={{
                background: '#fffbeb',
                border: '1.5px solid #fde68a',
                borderRadius: '12px',
                padding: '16px 18px',
                marginBottom: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px',
              }}
            >
              <p style={{ margin: 0, fontSize: '12px', fontWeight: 800, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                🔒 Autorizações obrigatórias (LGPD)
              </p>

              <label htmlFor="client-stage2-data-consent" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  id="client-stage2-data-consent"
                  checked={stage2ConsentAccepted}
                  onChange={e => setStage2ConsentAccepted(e.target.checked)}
                  style={{ width: 18, height: 18, marginTop: '2px', cursor: 'pointer', flexShrink: 0 }}
                />
                <span style={{ fontSize: '13px', color: '#78350f', lineHeight: 1.5 }}>
                  <strong>Autorização para consulta dos meus dados:</strong> confirmo que os dados e documentos enviados são verdadeiros e{' '}
                  <strong>autorizo a consulta dos meus dados cadastrais e de crédito</strong> pela{' '}
                  <strong>{linkData.clinicNome}</strong>, pela <strong>Benavera</strong> e pelas instituições financeiras parceiras, nos termos da LGPD.
                </span>
              </label>

              <label htmlFor="client-stage2-contact-consent" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  id="client-stage2-contact-consent"
                  checked={stage2ContactAuthorized}
                  onChange={e => setStage2ContactAuthorized(e.target.checked)}
                  style={{ width: 18, height: 18, marginTop: '2px', cursor: 'pointer', flexShrink: 0 }}
                />
                <span style={{ fontSize: '13px', color: '#78350f', lineHeight: 1.5 }}>
                  <strong>Autorização de contato se houver crédito:</strong>{' '}
                  <strong>autorizo a Benavera a entrar em contato comigo</strong> (por WhatsApp, telefone, SMS ou e-mail){' '}
                  <strong>caso eu possua crédito disponível ou pré-aprovado</strong>, para apresentar as condições e auxiliar na contratação do financiamento.
                </span>
              </label>
            </div>

            <div
              style={{
                background: '#fffbeb',
                border: '1.5px solid #fcd34d',
                borderRadius: '12px',
                padding: '14px 16px',
                marginBottom: '18px',
                fontSize: '13.5px',
                color: '#92400e',
                lineHeight: 1.5,
              }}
            >
              <strong>📱 Atenção ao finalizar o cadastro:</strong> fique atento ao <strong>recebimento de SMS</strong> no celular cadastrado para confirmação e conclusão do financiamento.
            </div>

            <button
              type="submit"
              disabled={submitting}
              style={{
                width: '100%',
                padding: '15px 24px',
                background: submitting ? '#94a3b8' : 'linear-gradient(135deg, #6370f1, #4040ca)',
                color: '#fff',
                border: 'none',
                borderRadius: '12px',
                fontSize: '15.5px',
                fontWeight: 800,
                cursor: submitting ? 'not-allowed' : 'pointer',
                fontFamily: 'inherit',
                boxShadow: submitting ? 'none' : '0 6px 20px rgba(99,112,241,0.35)',
              }}
            >
              {submitting ? 'Enviando informações da Etapa 2…' : 'Enviar informações da Etapa 2 →'}
            </button>
          </form>
        )}

        {/* Selo de segurança */}
        <div style={{ marginTop: '28px', padding: '16px 20px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', fontSize: '12.5px', color: '#64748b' }}>
          <span>🔒 Ambiente seguro com criptografia e conformidade LGPD</span>
          <span>Benavera Soluções Financeiras</span>
        </div>
      </main>
    </div>
  );
}
