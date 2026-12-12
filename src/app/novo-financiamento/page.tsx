'use client';
// app/novo-financiamento/page.tsx
// Fluxo de novo financiamento:
//   Etapa 1: escolha da modalidade (CLT/Consignado/FGTS/INSS ou Crédito Pessoal na Conta de Luz)
//            + 5 dados básicos (CPF, nome, data de aniversário, telefone e e-mail) + tratamento/valores
//   Etapa 2 (liberada pela Benavera): ficha cadastral completa + dados profissionais/bancários + documentos

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import ClientFillLinkModal from '@/components/financiamentos/ClientFillLinkModal';
import {
  CORREIOS_BUSCA_CEP_URL,
  CREDIT_MODALITY_OPTIONS,
  UF_OPTIONS,
  formatCep,
  formatCpfCnpj,
  formatPhoneBR,
  getCreditModalityInfo,
  normalizeDateInput,
  onlyDigits,
  validateStage1BasicPayload,
  type CreditModality,
} from '@/lib/financing-fields';

type Step = 'modality' | 'patient' | 'treatment' | 'processing' | 'result';

interface PatientRow {
  id: string;
  nome: string;
  cpf: string;
  cpf_masked?: string;
  data_nascimento?: string | null;
  celular?: string | null;
  email?: string | null;
  cep?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  bairro?: string | null;
  complemento?: string | null;
  cidade?: string | null;
  estado?: string | null;
}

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

const PROCESSING_STEPS = [
  { label: 'Validando modalidade e dados iniciais', delay: 350 },
  { label: 'Registrando paciente para contato', delay: 1000 },
  { label: 'Criando solicitação da Etapa 1', delay: 1750 },
  { label: 'Encaminhando para análise Benavera', delay: 2450 },
];

function parseCurrency(formatted: string): number {
  return parseFloat(formatted.replace(/[R$\s.]/g, '').replace(',', '.')) || 0;
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '12px 14px',
  border: '1.5px solid #e2e8f0',
  borderRadius: '10px',
  fontSize: '14.5px',
  color: '#0f172a',
  background: '#fff',
  outline: 'none',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '12.5px',
  fontWeight: 700,
  color: '#334155',
  marginBottom: '6px',
};

export default function NovoFinanciamentoPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('modality');
  const [creditModality, setCreditModality] = useState<CreditModality | null>(null);

  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PatientRow[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Etapa 1: dados iniciais de contato + endereço residencial
  const [cpfCnpj, setCpfCnpj] = useState('');
  const [nome, setNome] = useState('');
  const [dataNascimento, setDataNascimento] = useState('');
  const [celular, setCelular] = useState('');
  const [email, setEmail] = useState('');
  const [cep, setCep] = useState('');
  const [logradouro, setLogradouro] = useState('');
  const [numero, setNumero] = useState('');
  const [bairro, setBairro] = useState('');
  const [complemento, setComplemento] = useState('');
  const [cidade, setCidade] = useState('');
  const [estado, setEstado] = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  const [cepFeedback, setCepFeedback] = useState<string | null>(null);
  const [formErrors, setFormErrors] = useState<string[]>([]);

  // Tratamento e valores
  const [categoria, setCategoria] = useState('odontologia');
  const [procedimento, setProcedimento] = useState('');
  const [valorTratamento, setValorTratamento] = useState('');
  const [entrada, setEntrada] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);
  const [contactIfCreditAuthorized, setContactIfCreditAuthorized] = useState(false);

  // Processamento e resultado
  const [processingSteps, setProcessingSteps] = useState<boolean[]>([false, false, false, false]);
  const [processingError, setProcessingError] = useState('');
  const [resultApplicationId, setResultApplicationId] = useState('');
  const [resultProtocol, setResultProtocol] = useState('');
  const [showClientLinkModal, setShowClientLinkModal] = useState(false);

  const valorTratamentoNum = parseCurrency(valorTratamento);
  const entradaNum = parseCurrency(entrada);
  const valorFinanciado = Math.max(0, valorTratamentoNum - entradaNum);
  const modalityInfo = getCreditModalityInfo(creditModality);

  // Pré-carregar paciente se vier via ?patientId=...
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const pid = params.get('patientId');
    if (pid) {
      fetch(`/api/patients?id=${encodeURIComponent(pid)}`, { cache: 'no-store' })
        .then(r => r.json())
        .then(d => {
          if (d.patients && d.patients[0]) {
            const p = d.patients[0] as PatientRow;
            setSelectedPatientId(p.id);
            setSearchQuery(p.nome || '');
            setCpfCnpj(formatCpfCnpj(p.cpf || ''));
            setNome(p.nome || '');
            setDataNascimento(normalizeDateInput(p.data_nascimento));
            setCelular(formatPhoneBR(p.celular || ''));
            setEmail(p.email || '');
            setCep(formatCep(p.cep || ''));
            setLogradouro(p.logradouro || '');
            setNumero(p.numero || '');
            setBairro(p.bairro || '');
            setComplemento(p.complemento || '');
            setCidade(p.cidade || '');
            setEstado(p.estado || '');
          }
        })
        .catch(() => {});
    }
  }, []);

  // Busca rápida de pacientes cadastrados
  useEffect(() => {
    if (searchQuery.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/patients?search=${encodeURIComponent(searchQuery.trim())}`, { cache: 'no-store' });
        const data = await res.json();
        setSearchResults(data.patients || []);
        setShowDropdown(true);
      } catch {
        setSearchResults([]);
      }
    }, 300);
    return () => {
      if (searchTimeout.current) clearTimeout(searchTimeout.current);
    };
  }, [searchQuery]);

  async function lookupCep(cepValue: string) {
    const digits = onlyDigits(cepValue);
    if (digits.length !== 8) return;
    setCepLoading(true);
    setCepFeedback(null);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${digits}/json/`);
      const data = await res.json();
      if (data?.erro) {
        setCepFeedback('CEP não encontrado. Preencha o endereço manualmente.');
      } else {
        if (data.logradouro) setLogradouro(data.logradouro);
        if (data.bairro) setBairro(data.bairro);
        if (data.localidade) setCidade(data.localidade);
        if (data.uf) setEstado(data.uf);
        setCepFeedback('Endereço preenchido automaticamente pelo CEP.');
      }
    } catch {
      setCepFeedback('Não foi possível consultar o CEP automaticamente. Preencha manualmente.');
    } finally {
      setCepLoading(false);
    }
  }

  function handleSelectModality(mod: CreditModality) {
    setCreditModality(mod);
    setFormErrors([]);
    setStep('patient');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleContinueToTreatment() {
    setFormErrors([]);
    const validation = validateStage1BasicPayload({
      creditModality,
      cpfCnpj,
      nome,
      dataNascimento,
      celular,
      email,
      cep,
      logradouro,
      numero,
      bairro,
      complemento,
      cidade,
      estado,
    });
    if (!validation.ok) {
      setFormErrors(validation.errors);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setCpfCnpj(validation.data.cpfCnpj);
    setNome(validation.data.nome);
    setDataNascimento(validation.data.dataNascimento);
    setCelular(validation.data.celular);
    setEmail(validation.data.email);
    setCep(validation.data.cep);
    setLogradouro(validation.data.logradouro);
    setNumero(validation.data.numero);
    setBairro(validation.data.bairro);
    setComplemento(validation.data.complemento);
    setCidade(validation.data.cidade);
    setEstado(validation.data.estado);
    setStep('treatment');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSubmit() {
    if (!consentAccepted || !contactIfCreditAuthorized) return;
    const validation = validateStage1BasicPayload({
      creditModality,
      cpfCnpj,
      nome,
      dataNascimento,
      celular,
      email,
      cep,
      logradouro,
      numero,
      bairro,
      complemento,
      cidade,
      estado,
    });
    if (!validation.ok) {
      setFormErrors(validation.errors);
      setStep(creditModality ? 'patient' : 'modality');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setProcessingError('');
    setProcessingSteps([false, false, false, false]);
    setStep('processing');

    for (let i = 0; i < PROCESSING_STEPS.length; i++) {
      setTimeout(() => {
        setProcessingSteps(prev => {
          const next = [...prev];
          next[i] = true;
          return next;
        });
      }, PROCESSING_STEPS[i].delay);
    }

    try {
      const patientRes = await fetch('/api/patients', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientId: selectedPatientId || undefined,
          stage1Basic: true,
          ...validation.data,
          cpf: validation.data.cpfCnpj,
        }),
      });
      const patientData = await patientRes.json().catch(() => ({}));
      if (!patientRes.ok || !patientData.id) {
        throw new Error(patientData.error || 'Erro ao salvar cadastro inicial do paciente.');
      }

      const appRes = await fetch('/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientId: String(patientData.id),
          creditModality: validation.data.creditModality,
          categoria,
          procedimento,
          valorTratamento: valorTratamentoNum,
          entrada: entradaNum,
          consentAccepted: true,
          contactIfCreditAuthorized: true,
        }),
      });

      const appData = await appRes.json().catch(() => ({}));
      if (!appRes.ok) throw new Error(appData.error || 'Erro ao criar solicitação.');

      setResultApplicationId(appData.id);
      setResultProtocol(appData.protocol);

      setTimeout(() => setStep('result'), 3000);
    } catch (err) {
      setProcessingError(err instanceof Error ? err.message : 'Erro inesperado.');
      setStep('result');
    }
  }

  const canSubmit = valorTratamentoNum > 0 && valorFinanciado > 0 && consentAccepted && contactIfCreditAuthorized;

  return (
    <div style={{ minHeight: '100vh', background: '#f8fafc' }}>
      {/* Top bar */}
      <div
        style={{
          background: 'white',
          borderBottom: '1px solid #e2e8f0',
          padding: '16px 32px',
          display: 'flex',
          alignItems: 'center',
          gap: '16px',
          flexWrap: 'wrap',
        }}
      >
        <button
          onClick={() => router.push('/dashboard')}
          style={{
            background: 'none',
            border: 'none',
            cursor: 'pointer',
            color: '#64748b',
            fontSize: '14px',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontFamily: 'inherit',
            padding: '0',
          }}
        >
          ← Voltar
        </button>
        <div style={{ flex: 1 }}>
          <h1 style={{ margin: 0, fontSize: '16px', fontWeight: '700', color: '#1c1d4c' }}>
            Novo financiamento
          </h1>
        </div>

        {/* Progress indicator */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { label: '1. Modalidade', active: step === 'modality' },
            { label: '2. Dados iniciais', active: step === 'patient' },
            { label: '3. Tratamento', active: step === 'treatment' },
            { label: '4. Etapa 2 (Ficha + Docs)', active: false },
          ].map((s, i) => (
            <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span
                style={{
                  fontSize: '13px',
                  fontWeight: '600',
                  color: s.active ? '#6370f1' : '#94a3b8',
                }}
              >
                {s.label}
              </span>
              {i < 3 && <span style={{ color: '#e2e8f0' }}>→</span>}
            </div>
          ))}
        </div>
      </div>

      {/* Content */}
      <div style={{ maxWidth: '760px', margin: '0 auto', padding: '36px 24px 64px' }}>
        {/* ── STEP 1: MODALIDADE DE CRÉDITO ───────────────────────────── */}
        {step === 'modality' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px', flexWrap: 'wrap', marginBottom: '22px' }}>
              <div>
                <span
                  style={{
                    display: 'inline-block',
                    padding: '4px 10px',
                    borderRadius: '20px',
                    fontSize: '11px',
                    fontWeight: 800,
                    background: '#eef2ff',
                    color: '#4338ca',
                    marginBottom: '8px',
                  }}
                >
                  ETAPA 1 — TIPO DE CRÉDITO
                </span>
                <h2 style={{ margin: '0 0 8px', fontSize: '26px', fontWeight: '800', color: '#1c1d4c' }}>
                  Qual modalidade de financiamento deseja solicitar?
                </h2>
                <p style={{ margin: 0, color: '#64748b', fontSize: '14.5px', lineHeight: 1.5 }}>
                  Escolha uma das opções abaixo para iniciar o cadastro rápido da Etapa 1, ou envie o link para o próprio cliente preencher.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowClientLinkModal(true)}
                style={{
                  padding: '11px 18px',
                  background: '#059669',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '10px',
                  fontSize: '13.5px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  boxShadow: '0 4px 12px rgba(5, 150, 105, 0.28)',
                  whiteSpace: 'nowrap',
                }}
              >
                🔗 Enviar link para o cliente preencher
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '18px', marginBottom: '24px' }}>
              {CREDIT_MODALITY_OPTIONS.map(opt => {
                const selected = creditModality === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handleSelectModality(opt.value)}
                    style={{
                      textAlign: 'left',
                      background: selected ? opt.badgeBg : '#fff',
                      border: `2px solid ${selected ? opt.badgeColor : '#e2e8f0'}`,
                      borderRadius: '16px',
                      padding: '24px',
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                      boxShadow: selected
                        ? '0 10px 28px rgba(79, 70, 229, 0.14)'
                        : '0 2px 10px rgba(15, 23, 42, 0.04)',
                      transition: 'all 0.18s ease',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: '14px',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '32px', marginBottom: '12px' }}>{opt.icon}</div>
                      <div style={{ fontSize: '18px', fontWeight: 800, color: '#1c1d4c', marginBottom: '8px', lineHeight: 1.3 }}>
                        {opt.label}
                      </div>
                      <p style={{ margin: 0, fontSize: '13.5px', color: '#475569', lineHeight: 1.55 }}>
                        {opt.description}
                      </p>
                    </div>
                    <div
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        fontSize: '13.5px',
                        fontWeight: 800,
                        color: opt.badgeColor,
                      }}
                    >
                      Selecionar esta modalidade →
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Opções de parcelamento imediato (sem análise bancária) */}
            <div style={{ marginBottom: '24px' }}>
              <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '10px' }}>
                Outras opções de parcelamento imediato (sem análise bancária)
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '16px' }}>
                <button
                  type="button"
                  onClick={() => router.push('/boleto-parcelado')}
                  style={{
                    textAlign: 'left',
                    background: '#fff',
                    border: '2px solid #a7f3d0',
                    borderRadius: '16px',
                    padding: '22px',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    boxShadow: '0 2px 10px rgba(5, 150, 105, 0.06)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                      <span style={{ fontSize: '30px' }}>🧾</span>
                      <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#065f46', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '3px 8px', borderRadius: '99px' }}>
                        ⚡ Pode vender p/ receber adiantado
                      </span>
                    </div>
                    <div style={{ fontSize: '17px', fontWeight: 800, color: '#1c1d4c', marginBottom: '6px' }}>
                      Boleto Parcelado sem Garantia
                    </div>
                    <p style={{ margin: 0, fontSize: '13px', color: '#475569', lineHeight: 1.55 }}>
                      Emita o carnê de boletos parcelados em até 24x direto para o paciente, sem garantia bancária — e venda os boletos em aberto para receber adiantado via PIX quando quiser.
                    </p>
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#047857' }}>
                    Emitir boleto parcelado →
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => router.push('/cartao-link')}
                  style={{
                    textAlign: 'left',
                    background: '#fff',
                    border: '2px solid #c7d2fe',
                    borderRadius: '16px',
                    padding: '22px',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                    boxShadow: '0 2px 10px rgba(64, 64, 202, 0.06)',
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: '12px',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
                      <span style={{ fontSize: '30px' }}>💳</span>
                      <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#4338ca', background: '#eef2ff', border: '1px solid #c7d2fe', padding: '3px 8px', borderRadius: '99px' }}>
                        100% líquido sem descontos
                      </span>
                    </div>
                    <div style={{ fontSize: '17px', fontWeight: 800, color: '#1c1d4c', marginBottom: '6px' }}>
                      Cartão Parcelado via Link
                    </div>
                    <p style={{ margin: 0, fontSize: '13px', color: '#475569', lineHeight: 1.55 }}>
                      Envie um link seguro para o paciente parcelar no cartão de crédito com repasse das taxas ao pagador e valor integral para a clínica.
                    </p>
                  </div>
                  <div style={{ fontSize: '13.5px', fontWeight: 800, color: '#4338ca' }}>
                    Gerar link de cartão →
                  </div>
                </button>
              </div>
            </div>

            <div
              style={{
                background: '#eef2ff',
                border: '1px solid #c7d2fe',
                borderRadius: '12px',
                padding: '14px 16px',
                fontSize: '13px',
                color: '#3730a3',
                lineHeight: 1.55,
              }}
            >
              <strong>Como funciona agora (2 etapas rápidas):</strong> na <strong>Etapa 1</strong> você informa a modalidade,
              CPF, nome, data de aniversário, telefone, e-mail e endereço do paciente + valor do tratamento. Quando a análise liberar a{' '}
              <strong>Etapa 2</strong>, já exibimos o <strong>total liberado e as opções de parcelamento</strong> junto com a ficha completa (RG, referências, renda e dados bancários) e o envio de documentos.
            </div>
          </div>
        )}

        {/* ── STEP 2: DADOS DE CONTATO E ENDEREÇO DO PACIENTE ─────────── */}
        {step === 'patient' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '14px', flexWrap: 'wrap', marginBottom: '18px' }}>
              <div>
                <h2 style={{ margin: '0 0 8px', fontSize: '26px', fontWeight: '800', color: '#1c1d4c' }}>
                  Etapa 1 — Dados para contato e endereço
                </h2>
                <p style={{ margin: 0, color: '#64748b', fontSize: '14px' }}>
                  Informe os dados de contato e o endereço residencial do cliente para iniciar a análise.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowClientLinkModal(true)}
                style={{
                  padding: '10px 16px',
                  background: '#059669',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '10px',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  whiteSpace: 'nowrap',
                }}
              >
                🔗 Enviar link p/ cliente
              </button>
            </div>

            {/* Modalidade selecionada */}
            {modalityInfo && (
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '12px',
                  flexWrap: 'wrap',
                  background: modalityInfo.badgeBg,
                  border: `1.5px solid ${modalityInfo.badgeBorder}`,
                  borderRadius: '12px',
                  padding: '12px 16px',
                  marginBottom: '20px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '22px' }}>{modalityInfo.icon}</span>
                  <div>
                    <div style={{ fontSize: '11px', fontWeight: 800, color: modalityInfo.badgeColor, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Modalidade selecionada
                    </div>
                    <div style={{ fontSize: '14.5px', fontWeight: 800, color: '#1c1d4c' }}>
                      {modalityInfo.label}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setStep('modality')}
                  style={{
                    padding: '6px 12px',
                    background: '#fff',
                    border: `1px solid ${modalityInfo.badgeBorder}`,
                    borderRadius: '8px',
                    fontSize: '12px',
                    fontWeight: 700,
                    color: modalityInfo.badgeColor,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  Alterar modalidade
                </button>
              </div>
            )}

            {/* Busca rápida de paciente já cadastrado (opcional) */}
            <div
              style={{
                background: '#fff',
                border: '1px solid #e2e8f0',
                borderRadius: '14px',
                padding: '16px 20px',
                marginBottom: '20px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px', flexWrap: 'wrap' }}>
                <label style={{ fontSize: '12px', fontWeight: 800, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  🔍 Pré-preencher com paciente já cadastrado (opcional)
                </label>
                {selectedPatientId && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPatientId(null);
                      setSearchQuery('');
                      setCpfCnpj('');
                      setNome('');
                      setDataNascimento('');
                      setCelular('');
                      setEmail('');
                      setCep('');
                      setLogradouro('');
                      setNumero('');
                      setBairro('');
                      setComplemento('');
                      setCidade('');
                      setEstado('');
                      setCepFeedback(null);
                    }}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#6370f1',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                    }}
                  >
                    Limpar e cadastrar novo
                  </button>
                )}
              </div>
              <div style={{ position: 'relative' }}>
                <input
                  type="text"
                  placeholder="Digite nome, CPF ou celular para buscar…"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  onFocus={() => searchResults.length > 0 && setShowDropdown(true)}
                  onBlur={() => setTimeout(() => setShowDropdown(false), 200)}
                  style={inputStyle}
                />
                {showDropdown && searchResults.length > 0 && (
                  <div
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      right: 0,
                      zIndex: 50,
                      background: 'white',
                      border: '1px solid #e2e8f0',
                      borderRadius: '10px',
                      boxShadow: '0 8px 24px rgba(0,0,0,0.1)',
                      marginTop: '4px',
                      overflow: 'hidden',
                    }}
                  >
                    {searchResults.map(p => (
                      <button
                        type="button"
                        key={p.id}
                        onClick={() => {
                          setSelectedPatientId(p.id);
                          setSearchQuery(p.nome);
                          setCpfCnpj(formatCpfCnpj(p.cpf || ''));
                          setNome(p.nome || '');
                          setDataNascimento(normalizeDateInput(p.data_nascimento));
                          setCelular(formatPhoneBR(p.celular || ''));
                          setEmail(p.email || '');
                          setCep(formatCep(p.cep || ''));
                          setLogradouro(p.logradouro || '');
                          setNumero(p.numero || '');
                          setBairro(p.bairro || '');
                          setComplemento(p.complemento || '');
                          setCidade(p.cidade || '');
                          setEstado(p.estado || '');
                          setCepFeedback(null);
                          setShowDropdown(false);
                          setFormErrors([]);
                        }}
                        style={{
                          width: '100%',
                          padding: '11px 14px',
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          textAlign: 'left',
                          borderBottom: '1px solid #f8fafc',
                          fontFamily: 'inherit',
                        }}
                      >
                        <p style={{ margin: 0, fontSize: '14px', fontWeight: 600, color: '#1c1d4c' }}>{p.nome}</p>
                        <p style={{ margin: 0, fontSize: '12px', color: '#94a3b8' }}>{p.cpf_masked || p.cpf}</p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {formErrors.length > 0 && (
              <div
                style={{
                  background: '#fef2f2',
                  border: '1px solid #fecaca',
                  borderRadius: '12px',
                  padding: '14px 18px',
                  marginBottom: '20px',
                  color: '#991b1b',
                  fontSize: '13px',
                }}
              >
                <p style={{ margin: '0 0 6px', fontWeight: 700 }}>Preencha os campos obrigatórios abaixo:</p>
                <ul style={{ margin: 0, paddingLeft: '18px' }}>
                  {formErrors.map((err, i) => (
                    <li key={i} style={{ marginBottom: '2px' }}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Formulário enxuto da Etapa 1 (5 campos) */}
            <div
              style={{
                background: '#fff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '26px',
                boxShadow: '0 2px 10px rgba(15,23,42,0.03)',
                marginBottom: '22px',
              }}
            >
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '16px' }}>
                <div>
                  <label style={labelStyle}>CPF <span style={{ color: '#dc2626' }}>*</span></label>
                  <input
                    type="text"
                    inputMode="numeric"
                    placeholder="000.000.000-00"
                    value={cpfCnpj}
                    onChange={e => setCpfCnpj(formatCpfCnpj(e.target.value))}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Nome completo <span style={{ color: '#dc2626' }}>*</span></label>
                  <input
                    type="text"
                    placeholder="Nome completo do paciente"
                    value={nome}
                    onChange={e => setNome(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Data de aniversário <span style={{ color: '#dc2626' }}>*</span></label>
                  <input
                    type="date"
                    value={dataNascimento}
                    onChange={e => setDataNascimento(e.target.value)}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label style={labelStyle}>Telefone / WhatsApp para contato <span style={{ color: '#dc2626' }}>*</span></label>
                  <input
                    type="tel"
                    inputMode="tel"
                    placeholder="(00) 00000-0000"
                    value={celular}
                    onChange={e => setCelular(formatPhoneBR(e.target.value))}
                    style={inputStyle}
                  />
                </div>

                <div style={{ gridColumn: '1 / -1' }}>
                  <label style={labelStyle}>E-mail para contato <span style={{ color: '#dc2626' }}>*</span></label>
                  <input
                    type="email"
                    placeholder="cliente@email.com"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>

              {/* Endereço Residencial na Etapa 1 */}
              <div style={{ marginTop: '24px', paddingTop: '20px', borderTop: '1px solid #e2e8f0' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
                  <h3 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#1c1d4c', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    📍 Endereço residencial
                  </h3>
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
                    <label style={labelStyle}>CEP <span style={{ color: '#dc2626' }}>*</span></label>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="00000-000"
                        value={cep}
                        onChange={e => {
                          const formatted = formatCep(e.target.value);
                          setCep(formatted);
                          if (onlyDigits(formatted).length === 8) {
                            lookupCep(formatted);
                          }
                        }}
                        style={{ ...inputStyle, flex: 1 }}
                      />
                      <button
                        type="button"
                        onClick={() => lookupCep(cep)}
                        disabled={cepLoading || onlyDigits(cep).length !== 8}
                        style={{
                          padding: '0 12px',
                          background: '#eef2ff',
                          color: '#4338ca',
                          border: '1px solid #c7d2fe',
                          borderRadius: '10px',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: cepLoading || onlyDigits(cep).length !== 8 ? 'not-allowed' : 'pointer',
                          fontFamily: 'inherit',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {cepLoading ? '…' : 'Buscar'}
                      </button>
                    </div>
                    {cepFeedback && (
                      <p style={{ margin: '4px 0 0', fontSize: '11.5px', color: '#64748b' }}>{cepFeedback}</p>
                    )}
                  </div>

                  <div style={{ gridColumn: '1 / -1' }}>
                    <label style={labelStyle}>Logradouro (Rua / Avenida) <span style={{ color: '#dc2626' }}>*</span></label>
                    <input
                      type="text"
                      placeholder="Rua, Avenida, Travessa…"
                      value={logradouro}
                      onChange={e => setLogradouro(e.target.value)}
                      style={inputStyle}
                    />
                  </div>

                  <div>
                    <label style={labelStyle}>Número <span style={{ color: '#dc2626' }}>*</span></label>
                    <input
                      type="text"
                      placeholder="Nº ou S/N"
                      value={numero}
                      onChange={e => setNumero(e.target.value)}
                      style={inputStyle}
                    />
                  </div>

                  <div>
                    <label style={labelStyle}>Bairro <span style={{ color: '#dc2626' }}>*</span></label>
                    <input
                      type="text"
                      placeholder="Bairro"
                      value={bairro}
                      onChange={e => setBairro(e.target.value)}
                      style={inputStyle}
                    />
                  </div>

                  <div>
                    <label style={labelStyle}>Complemento</label>
                    <input
                      type="text"
                      placeholder="Apto, Bloco, Casa (opcional)"
                      value={complemento}
                      onChange={e => setComplemento(e.target.value)}
                      style={inputStyle}
                    />
                  </div>

                  <div>
                    <label style={labelStyle}>Cidade <span style={{ color: '#dc2626' }}>*</span></label>
                    <input
                      type="text"
                      placeholder="Cidade"
                      value={cidade}
                      onChange={e => setCidade(e.target.value)}
                      style={inputStyle}
                    />
                  </div>

                  <div>
                    <label style={labelStyle}>Estado (UF) <span style={{ color: '#dc2626' }}>*</span></label>
                    <select
                      value={estado}
                      onChange={e => setEstado(e.target.value)}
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
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                type="button"
                onClick={() => setStep('modality')}
                style={{
                  padding: '14px 20px',
                  background: '#fff',
                  border: '1.5px solid #e2e8f0',
                  borderRadius: '10px',
                  fontSize: '14.5px',
                  fontWeight: 600,
                  color: '#64748b',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                ← Modalidade
              </button>
              <button
                type="button"
                onClick={handleContinueToTreatment}
                style={{
                  flex: 1,
                  padding: '15px',
                  background: 'linear-gradient(135deg, #6370f1, #4040ca)',
                  color: 'white',
                  border: 'none',
                  borderRadius: '10px',
                  fontSize: '15px',
                  fontWeight: '700',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                  boxShadow: '0 4px 16px rgba(99,112,241,0.35)',
                }}
              >
                Continuar para Tratamento e Valores →
              </button>
            </div>
          </div>
        )}

        {/* ── STEP 3: TRATAMENTO E VALORES ────────────────────────────── */}
        {step === 'treatment' && (
          <div>
            <h2 style={{ margin: '0 0 8px', fontSize: '26px', fontWeight: '800', color: '#1c1d4c' }}>
              Detalhes do tratamento
            </h2>
            <p style={{ margin: '0 0 22px', color: '#64748b', fontSize: '14px' }}>
              Titular: <strong>{nome}</strong> · {cpfCnpj}
              {modalityInfo ? ` · ${modalityInfo.icon} ${modalityInfo.shortLabel}` : ''}
            </p>

            <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>Categoria</label>
                <select
                  value={categoria}
                  onChange={e => setCategoria(e.target.value)}
                  style={{ width: '100%', padding: '12px 16px', border: '1.5px solid #e2e8f0', borderRadius: '10px', fontSize: '15px', outline: 'none', background: 'white', fontFamily: 'inherit' }}
                >
                  {CATEGORIAS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>Procedimento</label>
                <input
                  type="text"
                  placeholder="Ex: Implante dentário, Rinoplastia…"
                  value={procedimento}
                  onChange={e => setProcedimento(e.target.value)}
                  style={{ width: '100%', padding: '12px 16px', border: '1.5px solid #e2e8f0', borderRadius: '10px', fontSize: '15px', outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' }}
                />
              </div>

              <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: '200px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>Valor do tratamento *</label>
                  <input
                    type="text"
                    placeholder="R$ 0,00"
                    value={valorTratamento}
                    onChange={e => {
                      const digits = e.target.value.replace(/\D/g, '');
                      if (!digits) { setValorTratamento(''); return; }
                      const num = parseInt(digits, 10) / 100;
                      setValorTratamento(new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num));
                    }}
                    style={{ width: '100%', padding: '12px 16px', border: '1.5px solid #e2e8f0', borderRadius: '10px', fontSize: '15px', outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' }}
                  />
                </div>
                <div style={{ flex: 1, minWidth: '200px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#334155', marginBottom: '8px' }}>Entrada</label>
                  <input
                    type="text"
                    placeholder="R$ 0,00"
                    value={entrada}
                    onChange={e => {
                      const digits = e.target.value.replace(/\D/g, '');
                      if (!digits) { setEntrada(''); return; }
                      const num = parseInt(digits, 10) / 100;
                      setEntrada(new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num));
                    }}
                    style={{ width: '100%', padding: '12px 16px', border: '1.5px solid #e2e8f0', borderRadius: '10px', fontSize: '15px', outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' }}
                  />
                </div>
              </div>

              {valorTratamentoNum > 0 && (
                <div style={{ background: '#f8fafc', borderRadius: '12px', padding: '20px', border: '1px solid #e2e8f0' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span style={{ fontSize: '14px', color: '#64748b' }}>Tratamento:</span>
                    <span style={{ fontSize: '14px', color: '#334155', fontWeight: '500' }}>
                      {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valorTratamentoNum)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '12px' }}>
                    <span style={{ fontSize: '14px', color: '#64748b' }}>Entrada:</span>
                    <span style={{ fontSize: '14px', color: '#334155', fontWeight: '500' }}>
                      {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(entradaNum)}
                    </span>
                  </div>
                  <div style={{ height: '1px', background: '#e2e8f0', marginBottom: '12px' }} />
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '15px', color: '#1c1d4c', fontWeight: '700' }}>A financiar:</span>
                    <span style={{ fontSize: '18px', color: '#4040ca', fontWeight: '800' }}>
                      {new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(valorFinanciado)}
                    </span>
                  </div>
                </div>
              )}

              {/* Autorizações do paciente (LGPD + contato Benavera se houver crédito) */}
              <div
                style={{
                  background: '#fffbeb',
                  border: '1.5px solid #fde68a',
                  borderRadius: '12px',
                  padding: '16px 18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                }}
              >
                <p style={{ margin: 0, fontSize: '12.5px', fontWeight: 800, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                  🔒 Autorizações obrigatórias do paciente (LGPD)
                </p>

                <label htmlFor="consent-data-query" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    id="consent-data-query"
                    checked={consentAccepted}
                    onChange={e => setConsentAccepted(e.target.checked)}
                    style={{ marginTop: '2px', cursor: 'pointer', width: '17px', height: '17px', flexShrink: 0 }}
                  />
                  <span style={{ fontSize: '13px', color: '#78350f', lineHeight: '1.5' }}>
                    <strong>Autorização para consulta de dados:</strong> confirmo que o paciente autorizou o envio e a{' '}
                    <strong>consulta de seus dados cadastrais e de crédito</strong> pela <strong>Benavera</strong> e
                    instituições financeiras parceiras para análise das opções de financiamento, conforme a Política de Privacidade (LGPD).
                  </span>
                </label>

                <label htmlFor="consent-contact-credit" style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    id="consent-contact-credit"
                    checked={contactIfCreditAuthorized}
                    onChange={e => setContactIfCreditAuthorized(e.target.checked)}
                    style={{ marginTop: '2px', cursor: 'pointer', width: '17px', height: '17px', flexShrink: 0 }}
                  />
                  <span style={{ fontSize: '13px', color: '#78350f', lineHeight: '1.5' }}>
                    <strong>Autorização de contato se houver crédito:</strong> confirmo que o paciente{' '}
                    <strong>autorizou a Benavera a entrar em contato</strong> (por WhatsApp, telefone, SMS ou e-mail){' '}
                    <strong>caso possua crédito disponível ou pré-aprovado</strong>, para apresentar as condições e auxiliar na contratação.
                  </span>
                </label>

                <em style={{ color: '#94a3b8', fontSize: '12px' }}>
                  Análise sujeita às políticas de crédito da instituição financeira.
                </em>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '12px', marginTop: '24px' }}>
              <button
                type="button"
                onClick={() => setStep('patient')}
                style={{
                  padding: '14px 24px',
                  background: 'white',
                  border: '1.5px solid #e2e8f0',
                  borderRadius: '10px',
                  fontSize: '15px',
                  fontWeight: '600',
                  cursor: 'pointer',
                  color: '#64748b',
                  fontFamily: 'inherit',
                }}
              >
                ← Voltar aos dados
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!canSubmit}
                style={{
                  flex: 1,
                  padding: '14px',
                  background: canSubmit ? 'linear-gradient(135deg, #6370f1, #4040ca)' : '#e2e8f0',
                  color: canSubmit ? 'white' : '#94a3b8',
                  border: 'none',
                  borderRadius: '10px',
                  fontSize: '15px',
                  fontWeight: '700',
                  cursor: canSubmit ? 'pointer' : 'not-allowed',
                  fontFamily: 'inherit',
                  boxShadow: canSubmit ? '0 4px 16px rgba(99,112,241,0.4)' : 'none',
                }}
              >
                Enviar Etapa 1 para análise →
              </button>
            </div>
          </div>
        )}

        {/* ── STEP 4: PROCESSING ──────────────────────────────────────── */}
        {step === 'processing' && (
          <div style={{ textAlign: 'center', padding: '40px 0' }}>
            <div style={{ width: '64px', height: '64px', margin: '0 auto 24px', background: 'linear-gradient(135deg, #6370f1, #4040ca)', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <span style={{ fontSize: '28px', color: 'white' }}>◎</span>
            </div>
            <h2 style={{ margin: '0 0 8px', fontSize: '22px', fontWeight: '800', color: '#1c1d4c' }}>
              Enviando Etapa 1…
            </h2>
            <p style={{ margin: '0 0 40px', color: '#64748b' }}>Isso leva apenas alguns instantes.</p>

            <div style={{ textAlign: 'left', maxWidth: '340px', margin: '0 auto' }}>
              {PROCESSING_STEPS.map((s, i) => (
                <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px 0', opacity: processingSteps[i] ? 1 : 0.3, transition: 'opacity 0.5s ease' }}>
                  <div style={{ width: '22px', height: '22px', borderRadius: '50%', background: processingSteps[i] ? '#059669' : '#e2e8f0', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 0.4s', flexShrink: 0 }}>
                    {processingSteps[i] && <span style={{ color: 'white', fontSize: '12px' }}>✓</span>}
                  </div>
                  <span style={{ fontSize: '14px', fontWeight: '500', color: processingSteps[i] ? '#1c1d4c' : '#94a3b8' }}>
                    {s.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ── STEP 5: RESULT ──────────────────────────────────────────── */}
        {step === 'result' && (
          <div style={{ textAlign: 'center' }}>
            {processingError ? (
              <>
                <div style={{ fontSize: '48px', marginBottom: '16px' }}>⚠️</div>
                <h2 style={{ margin: '0 0 8px', fontSize: '22px', fontWeight: '800', color: '#dc2626' }}>
                  Não conseguimos concluir esta solicitação agora.
                </h2>
                <p style={{ color: '#64748b', marginBottom: '32px' }}>
                  {processingError}
                </p>
                <button
                  onClick={() => { setProcessingError(''); setStep('treatment'); }}
                  style={{ padding: '12px 24px', background: '#6370f1', color: 'white', border: 'none', borderRadius: '10px', cursor: 'pointer', fontFamily: 'inherit', fontSize: '14px', fontWeight: '600' }}
                >
                  Tentar novamente
                </button>
              </>
            ) : (
              <>
                <div style={{ width: '72px', height: '72px', margin: '0 auto 24px', background: 'linear-gradient(135deg, #059669, #047857)', borderRadius: '20px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <span style={{ fontSize: '32px', color: 'white' }}>✓</span>
                </div>
                <h2 style={{ margin: '0 0 8px', fontSize: '22px', fontWeight: '800', color: '#1c1d4c' }}>
                  Etapa 1 enviada com sucesso!
                </h2>
                <p style={{ color: '#64748b', marginBottom: '8px' }}>
                  Solicitação registrada{modalityInfo ? ` (${modalityInfo.shortLabel})` : ''} para pré-análise da Benavera.
                </p>
                <div style={{ display: 'inline-block', background: '#f0f4ff', borderRadius: '8px', padding: '8px 16px', marginBottom: '20px' }}>
                  <span style={{ fontSize: '16px', fontWeight: '700', color: '#4040ca', fontFamily: 'monospace' }}>
                    {resultProtocol}
                  </span>
                </div>
                <div style={{
                  maxWidth: '480px', margin: '0 auto 20px', background: '#fffbeb',
                  border: '1.5px solid #fcd34d', borderRadius: '12px', padding: '14px 16px',
                  fontSize: '13px', color: '#92400e', lineHeight: 1.5, textAlign: 'left',
                }}>
                  <strong>📱 Avise o cliente sobre o SMS:</strong> oriente o paciente a ficar atento ao{' '}
                  <strong>recebimento de SMS</strong> no celular cadastrado ao finalizar o processo para confirmação e assinatura.
                </div>
                <p style={{ color: '#64748b', fontSize: '13.5px', maxWidth: '480px', margin: '0 auto 32px', lineHeight: 1.55 }}>
                  Assim que a equipe Benavera liberar a <strong>Etapa 1</strong>, a{' '}
                  <strong>Etapa 2 (ficha completa + documentos)</strong> ficará disponível diretamente na tela desta solicitação (ou via link para o cliente preencher).
                </p>
                <div style={{ display: 'flex', gap: '12px', justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button
                    onClick={() => router.push(`/financiamentos/${resultApplicationId}`)}
                    style={{
                      padding: '12px 24px',
                      background: 'linear-gradient(135deg, #6370f1, #4040ca)',
                      color: 'white',
                      border: 'none',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                      fontSize: '14px',
                      fontWeight: '700',
                      boxShadow: '0 4px 16px rgba(99,112,241,0.4)',
                    }}
                  >
                    Acompanhar solicitação →
                  </button>
                  <button
                    onClick={() => {
                      setStep('modality');
                      setCreditModality(null);
                      setSelectedPatientId(null);
                      setSearchQuery('');
                      setCpfCnpj('');
                      setNome('');
                      setDataNascimento('');
                      setCelular('');
                      setEmail('');
                      setCep('');
                      setLogradouro('');
                      setNumero('');
                      setBairro('');
                      setComplemento('');
                      setCidade('');
                      setEstado('');
                      setCepFeedback(null);
                      setFormErrors([]);
                      setCategoria('odontologia');
                      setProcedimento('');
                      setValorTratamento('');
                      setEntrada('');
                      setConsentAccepted(false);
                      setContactIfCreditAuthorized(false);
                      setProcessingSteps([false, false, false, false]);
                      setResultApplicationId('');
                      setResultProtocol('');
                    }}
                    style={{
                      padding: '12px 24px',
                      background: 'white',
                      border: '1.5px solid #e2e8f0',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                      fontSize: '14px',
                      fontWeight: '600',
                      color: '#64748b',
                    }}
                  >
                    Novo financiamento
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <ClientFillLinkModal
        open={showClientLinkModal}
        onClose={() => setShowClientLinkModal(false)}
        defaultCreditModality={creditModality || ''}
        defaultCategoria={categoria}
        defaultProcedimento={procedimento}
        defaultValor={valorTratamento}
        defaultEntrada={entrada}
        defaultClientName={nome}
        defaultClientPhone={celular}
      />
    </div>
  );
}
