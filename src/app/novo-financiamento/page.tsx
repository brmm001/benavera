'use client';
// app/novo-financiamento/page.tsx
// Fluxo de novo financiamento — Etapa 1 com ficha completa (Dados Pessoais, RG, Benefício, Endereço e Referências)

import { useState, useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import BorrowerFieldsSection from '@/components/financiamentos/BorrowerFieldsSection';
import ClientFillLinkModal from '@/components/financiamentos/ClientFillLinkModal';
import {
  createEmptyBorrowerForm,
  formatCep,
  formatCpfCnpj,
  formatPhoneBR,
  normalizeDateInput,
  validateStage2FinancingPayload,
  type Stage2FinancingData,
} from '@/lib/financing-fields';

type Step = 'patient' | 'treatment' | 'processing' | 'result';

interface PatientRow {
  id: string;
  nome: string;
  cpf: string;
  cpf_masked?: string;
  data_nascimento?: string | null;
  sexo?: string | null;
  estado_civil?: string | null;
  nacionalidade?: string | null;
  naturalidade?: string | null;
  alfabetizado?: string | null;
  telefone?: string | null;
  celular?: string | null;
  email?: string | null;
  nome_mae?: string | null;
  nome_pai?: string | null;
  rg_numero?: string | null;
  rg_orgao_emissor?: string | null;
  rg_data_emissao?: string | null;
  rg_estado?: string | null;
  beneficio_matricula?: string | null;
  cep?: string | null;
  logradouro?: string | null;
  numero?: string | null;
  bairro?: string | null;
  complemento?: string | null;
  cidade?: string | null;
  estado?: string | null;
  referencias?: Array<{ nome: string; telefone: string; tipo: string }> | null;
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
  { label: 'Validando ficha cadastral', delay: 400 },
  { label: 'Registrando paciente e referências', delay: 1100 },
  { label: 'Criando solicitação da Etapa 1', delay: 1900 },
  { label: 'Encaminhando para análise Benavera', delay: 2700 },
];

function parseCurrency(formatted: string): number {
  return parseFloat(formatted.replace(/[R$\s.]/g, '').replace(',', '.')) || 0;
}

function hydrateFormFromPatient(p: PatientRow): Stage2FinancingData {
  const refs = Array.isArray(p.referencias) && p.referencias.length > 0
    ? p.referencias.map(r => ({
        nome: String(r?.nome || ''),
        telefone: formatPhoneBR(String(r?.telefone || '')),
        tipo: String(r?.tipo || ''),
      }))
    : [{ nome: '', telefone: '', tipo: '' }];

  return {
    cpfCnpj: formatCpfCnpj(p.cpf || ''),
    nome: p.nome || '',
    dataNascimento: normalizeDateInput(p.data_nascimento),
    sexo: p.sexo || '',
    estadoCivil: p.estado_civil || '',
    nacionalidade: p.nacionalidade || '',
    naturalidade: p.naturalidade || '',
    alfabetizado: p.alfabetizado || '',
    telefone: formatPhoneBR(p.telefone || ''),
    celular: formatPhoneBR(p.celular || ''),
    email: p.email || '',
    nomeMae: p.nome_mae || '',
    nomePai: p.nome_pai || '',
    rgNumero: p.rg_numero || '',
    rgOrgaoEmissor: p.rg_orgao_emissor || '',
    rgDataEmissao: normalizeDateInput(p.rg_data_emissao),
    rgEstado: p.rg_estado || '',
    beneficioMatricula: p.beneficio_matricula || '',
    cep: formatCep(p.cep || ''),
    logradouro: p.logradouro || '',
    numero: p.numero || '',
    bairro: p.bairro || '',
    complemento: p.complemento || '',
    cidade: p.cidade || '',
    estado: p.estado || '',
    referencias: refs,
  };
}

export default function NovoFinanciamentoPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>('patient');
  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PatientRow[]>([]);
  const [showDropdown, setShowDropdown] = useState(false);
  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Formulário completo do titular (Etapa 1)
  const [borrowerForm, setBorrowerForm] = useState<Stage2FinancingData>(() => createEmptyBorrowerForm());
  const [formErrors, setFormErrors] = useState<string[]>([]);

  // Form tratamento
  const [categoria, setCategoria] = useState('odontologia');
  const [procedimento, setProcedimento] = useState('');
  const [valorTratamento, setValorTratamento] = useState('');
  const [entrada, setEntrada] = useState('');
  const [consentAccepted, setConsentAccepted] = useState(false);

  // Processamento
  const [processingSteps, setProcessingSteps] = useState<boolean[]>([false, false, false, false]);
  const [processingError, setProcessingError] = useState('');
  const [resultApplicationId, setResultApplicationId] = useState('');
  const [resultProtocol, setResultProtocol] = useState('');
  const [showClientLinkModal, setShowClientLinkModal] = useState(false);

  const valorTratamentoNum = parseCurrency(valorTratamento);
  const entradaNum = parseCurrency(entrada);
  const valorFinanciado = Math.max(0, valorTratamentoNum - entradaNum);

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
            setSearchQuery(p.nome);
            setBorrowerForm(hydrateFormFromPatient(p));
          }
        })
        .catch(() => {});
    }
  }, []);

  // Busca de pacientes cadastrados para pré-preenchimento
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

  function handleContinueToTreatment() {
    setFormErrors([]);
    const validation = validateStage2FinancingPayload(borrowerForm);
    if (!validation.ok) {
      setFormErrors(validation.errors);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setBorrowerForm(validation.data);
    setStep('treatment');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function handleSavePatient(validated: Stage2FinancingData): Promise<string> {
    const res = await fetch('/api/patients', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patientId: selectedPatientId || undefined,
        fullValidation: true,
        ...validated,
        cpf: validated.cpfCnpj,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.id) {
      throw new Error(data.error || 'Erro ao salvar cadastro do paciente.');
    }
    return String(data.id);
  }

  async function handleSubmit() {
    if (!consentAccepted) return;
    const validation = validateStage2FinancingPayload(borrowerForm);
    if (!validation.ok) {
      setFormErrors(validation.errors);
      setStep('patient');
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
      const patientId = await handleSavePatient(validation.data);

      const res = await fetch('/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientId,
          categoria,
          procedimento,
          valorTratamento: valorTratamentoNum,
          entrada: entradaNum,
          consentAccepted: true,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Erro ao criar solicitação.');

      setResultApplicationId(data.id);
      setResultProtocol(data.protocol);

      setTimeout(() => setStep('result'), 3300);
    } catch (err) {
      setProcessingError(err instanceof Error ? err.message : 'Erro inesperado.');
      setStep('result');
    }
  }

  const canSubmit = valorTratamentoNum > 0 && valorFinanciado > 0 && consentAccepted;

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
            { label: '1. Etapa 1 (Ficha completa)', active: step === 'patient' || step === 'treatment' },
            { label: '2. Etapa 2 (+ Informações)', active: false },
            { label: '3. Proposta', active: false },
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
              {i < 2 && <span style={{ color: '#e2e8f0' }}>→</span>}
            </div>
          ))}
        </div>
      </div>

      {/* Content */}
      <div style={{ maxWidth: step === 'patient' ? '920px' : '680px', margin: '0 auto', padding: '36px 24px 64px' }}>
        {/* ── STEP: PATIENT (FICHA COMPLETA ETAPA 1) ──────────────────── */}
        {step === 'patient' && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '16px', flexWrap: 'wrap', marginBottom: '18px' }}>
              <div>
                <h2 style={{ margin: '0 0 8px', fontSize: '26px', fontWeight: '800', color: '#1c1d4c' }}>
                  Etapa 1 — Ficha do Financiamento
                </h2>
                <p style={{ margin: 0, color: '#64748b', fontSize: '14px' }}>
                  Preencha os dados cadastrais do titular ou envie o link para o próprio cliente preencher. Campos com <strong style={{ color: '#dc2626' }}>*</strong> são obrigatórios.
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

            <div
              style={{
                background: '#eef2ff',
                border: '1px solid #c7d2fe',
                borderRadius: '12px',
                padding: '12px 16px',
                marginBottom: '22px',
                fontSize: '13px',
                color: '#3730a3',
                lineHeight: 1.5,
              }}
            >
              <strong>Financiamento em 2 etapas:</strong> após o envio desta Etapa 1, a equipe Benavera analisa a ficha e pode aprovar ou liberar a{' '}
              <strong>Etapa 2</strong> solicitando informações complementares (renda, profissão, dados bancários e observações).
            </div>

            {/* Busca rápida de paciente já cadastrado (pré-preenchimento opcional) */}
            <div
              style={{
                background: '#fff',
                border: '1px solid #e2e8f0',
                borderRadius: '14px',
                padding: '16px 20px',
                marginBottom: '22px',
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
                      setBorrowerForm(createEmptyBorrowerForm());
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
                  placeholder="Digite nome, CPF/CNPJ ou celular para buscar…"
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  onFocus={() => searchResults.length > 0 && setShowDropdown(true)}
                  onBlur={() => setTimeout(() => setShowDropdown(false), 200)}
                  style={{
                    width: '100%',
                    padding: '10px 14px',
                    border: '1.5px solid #e2e8f0',
                    borderRadius: '8px',
                    fontSize: '14px',
                    outline: 'none',
                    boxSizing: 'border-box',
                    fontFamily: 'inherit',
                  }}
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
                          setBorrowerForm(hydrateFormFromPatient(p));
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
              {selectedPatientId && (
                <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#059669', fontWeight: 600 }}>
                  ✓ Dados carregados do cadastro existente. Revise e complete os campos obrigatórios abaixo.
                </p>
              )}
            </div>

            {/* Erros de validação */}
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
                <p style={{ margin: '0 0 6px', fontWeight: 700 }}>Preencha os campos obrigatórios abaixo antes de continuar:</p>
                <ul style={{ margin: 0, paddingLeft: '18px' }}>
                  {formErrors.map((err, i) => (
                    <li key={i} style={{ marginBottom: '2px' }}>{err}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Formulário completo (Dados Pessoais, RG, Benefício, Endereço Residencial, Referências) */}
            <div
              style={{
                background: '#fff',
                border: '1px solid #e2e8f0',
                borderRadius: '16px',
                padding: '28px',
                boxShadow: '0 2px 10px rgba(15,23,42,0.03)',
                marginBottom: '24px',
              }}
            >
              <BorrowerFieldsSection form={borrowerForm} onChange={setBorrowerForm} />
            </div>

            <button
              type="button"
              onClick={handleContinueToTreatment}
              style={{
                width: '100%',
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
        )}

        {/* ── STEP: TREATMENT ───────────────────────────── */}
        {step === 'treatment' && (
          <div>
            <h2 style={{ margin: '0 0 8px', fontSize: '26px', fontWeight: '800', color: '#1c1d4c' }}>
              Detalhes do tratamento
            </h2>
            <p style={{ margin: '0 0 28px', color: '#64748b' }}>
              Titular: <strong>{borrowerForm.nome}</strong> · {borrowerForm.cpfCnpj}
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

              {/* Consentimento */}
              <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '16px', display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                <input
                  type="checkbox"
                  id="consent"
                  checked={consentAccepted}
                  onChange={e => setConsentAccepted(e.target.checked)}
                  style={{ marginTop: '2px', cursor: 'pointer', width: '16px', height: '16px', flexShrink: 0 }}
                />
                <label htmlFor="consent" style={{ fontSize: '13px', color: '#78350f', cursor: 'pointer', lineHeight: '1.5' }}>
                  Confirmo que o paciente autorizou o envio de seus dados para análise das opções de financiamento
                  e teve acesso às informações de privacidade.
                  <br />
                  <em style={{ color: '#94a3b8', fontSize: '12px' }}>
                    Análise sujeita às políticas de crédito da instituição financeira.
                  </em>
                </label>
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

        {/* ── STEP: PROCESSING ──────────────────────────── */}
        {step === 'processing' && (
          <div style={{ textAlign: 'center', padding: '40px 0' }}>
            <div style={{ width: '64px', height: '64px', margin: '0 auto 24px', background: 'linear-gradient(135deg, #6370f1, #4040ca)', borderRadius: '16px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <span style={{ fontSize: '28px', color: 'white' }}>◎</span>
            </div>
            <h2 style={{ margin: '0 0 8px', fontSize: '22px', fontWeight: '800', color: '#1c1d4c' }}>
              Enviando ficha da Etapa 1…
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

        {/* ── STEP: RESULT ──────────────────────────────── */}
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
                  Ficha cadastral completa registrada para análise da Benavera.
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
                  Assim que a equipe Benavera liberar a <strong>Etapa 1</strong>, se forem necessárias informações adicionais, a{' '}
                  <strong>Etapa 2 (+ infos)</strong> ficará disponível diretamente na tela desta solicitação.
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
                      setStep('patient');
                      setSelectedPatientId(null);
                      setSearchQuery('');
                      setBorrowerForm(createEmptyBorrowerForm());
                      setFormErrors([]);
                      setCategoria('odontologia');
                      setProcedimento('');
                      setValorTratamento('');
                      setEntrada('');
                      setConsentAccepted(false);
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
        defaultCategoria={categoria}
        defaultProcedimento={procedimento}
        defaultValor={valorTratamento}
        defaultEntrada={entrada}
        defaultClientName={borrowerForm.nome}
        defaultClientPhone={borrowerForm.celular}
      />
    </div>
  );
}
