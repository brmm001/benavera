'use client';
// src/components/financiamentos/Stage2CreditForm.tsx
// Formulário completo da Etapa 2 do financiamento (Dados Pessoais, RG, Benefício, Endereço e Referências)

import { useState, useMemo } from 'react';
import {
  ALFABETIZADO_OPTIONS,
  CORREIOS_BUSCA_CEP_URL,
  ESTADO_CIVIL_OPTIONS,
  NACIONALIDADE_OPTIONS,
  ORGAO_EMISSOR_OPTIONS,
  SEXO_OPTIONS,
  TIPO_REFERENCIA_OPTIONS,
  UF_OPTIONS,
  formatCep,
  formatCpfCnpj,
  formatPhoneBR,
  normalizeDateInput,
  onlyDigits,
  validateStage2FinancingPayload,
  type FinancingReferenceItem,
  type Stage2FinancingData,
} from '@/lib/financing-fields';

interface Stage2CreditFormProps {
  applicationId: string;
  initialApp: Record<string, any>;
  stage2Note?: string | null;
  mode?: 'clinic' | 'admin';
  onSubmitted: () => void | Promise<void>;
  onCancel?: () => void;
}

function buildInitialForm(app: Record<string, any>): Stage2FinancingData {
  const s2 = (app?.stage2_data && typeof app.stage2_data === 'object' ? app.stage2_data : {}) as Record<string, any>;
  const rawRefs = Array.isArray(s2.referencias)
    ? s2.referencias
    : Array.isArray(app?.patient_referencias)
      ? app.patient_referencias
      : [];

  const referencias: FinancingReferenceItem[] =
    rawRefs.length > 0
      ? rawRefs.map((r: any) => ({
          nome: String(r?.nome || ''),
          telefone: formatPhoneBR(String(r?.telefone || '')),
          tipo: String(r?.tipo || ''),
        }))
      : [{ nome: '', telefone: '', tipo: '' }];

  const rawDoc = String(s2.cpfCnpj || app?.patient_cpf_editable || app?.patient_cpf || '');
  const cleanDoc = rawDoc.includes('*') ? '' : formatCpfCnpj(rawDoc);

  return {
    cpfCnpj: cleanDoc,
    nome: String(s2.nome || app?.patient_nome || ''),
    dataNascimento: normalizeDateInput(s2.dataNascimento || app?.patient_nasc),
    sexo: String(s2.sexo || app?.patient_sexo || ''),
    estadoCivil: String(s2.estadoCivil || app?.patient_estado_civil || ''),
    nacionalidade: String(s2.nacionalidade || app?.patient_nacionalidade || ''),
    naturalidade: String(s2.naturalidade || app?.patient_naturalidade || ''),
    alfabetizado: String(s2.alfabetizado || app?.patient_alfabetizado || ''),
    telefone: formatPhoneBR(String(s2.telefone || app?.patient_telefone || '')),
    celular: formatPhoneBR(String(s2.celular || app?.patient_celular || '')),
    email: String(s2.email || app?.patient_email || ''),
    nomeMae: String(s2.nomeMae || app?.patient_nome_mae || ''),
    nomePai: String(s2.nomePai || app?.patient_nome_pai || ''),
    rgNumero: String(s2.rgNumero || app?.patient_rg_numero || ''),
    rgOrgaoEmissor: String(s2.rgOrgaoEmissor || app?.patient_rg_orgao_emissor || ''),
    rgDataEmissao: normalizeDateInput(s2.rgDataEmissao || app?.patient_rg_data_emissao),
    rgEstado: String(s2.rgEstado || app?.patient_rg_estado || ''),
    beneficioMatricula: String(s2.beneficioMatricula || app?.patient_beneficio_matricula || ''),
    cep: formatCep(String(s2.cep || app?.patient_cep || '')),
    logradouro: String(s2.logradouro || app?.patient_logradouro || ''),
    numero: String(s2.numero || app?.patient_numero || ''),
    bairro: String(s2.bairro || app?.patient_bairro || ''),
    complemento: String(s2.complemento || app?.patient_complemento || ''),
    cidade: String(s2.cidade || app?.patient_cidade || ''),
    estado: String(s2.estado || app?.patient_estado || ''),
    referencias,
  };
}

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

const sectionTitleStyle: React.CSSProperties = {
  margin: '0 0 14px',
  paddingBottom: '8px',
  borderBottom: '1px solid #e2e8f0',
  fontSize: '13px',
  fontWeight: 800,
  color: '#1c1d4c',
  textTransform: 'uppercase',
  letterSpacing: '0.06em',
};

export default function Stage2CreditForm({
  applicationId,
  initialApp,
  stage2Note,
  mode = 'clinic',
  onSubmitted,
  onCancel,
}: Stage2CreditFormProps) {
  const [form, setForm] = useState<Stage2FinancingData>(() => buildInitialForm(initialApp));
  const [orgaoSearch, setOrgaoSearch] = useState('');
  const [cepLoading, setCepLoading] = useState(false);
  const [cepFeedback, setCepFeedback] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const filteredOrgaos = useMemo(() => {
    const q = orgaoSearch.trim().toUpperCase();
    if (!q) return ORGAO_EMISSOR_OPTIONS;
    const matches = ORGAO_EMISSOR_OPTIONS.filter(o => o.toUpperCase().includes(q));
    if (form.rgOrgaoEmissor && !matches.includes(form.rgOrgaoEmissor as (typeof ORGAO_EMISSOR_OPTIONS)[number])) {
      return [form.rgOrgaoEmissor, ...matches];
    }
    return matches;
  }, [orgaoSearch, form.rgOrgaoEmissor]);

  function setField<K extends keyof Stage2FinancingData>(key: K, value: Stage2FinancingData[K]) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  function updateReference(index: number, field: keyof FinancingReferenceItem, value: string) {
    setForm(prev => {
      const next = [...prev.referencias];
      next[index] = {
        ...next[index],
        [field]: field === 'telefone' ? formatPhoneBR(value) : value,
      };
      return { ...prev, referencias: next };
    });
  }

  function addReference() {
    setForm(prev => ({
      ...prev,
      referencias: [...prev.referencias, { nome: '', telefone: '', tipo: '' }],
    }));
  }

  function removeReference(index: number) {
    setForm(prev => {
      if (prev.referencias.length <= 1) return prev;
      return {
        ...prev,
        referencias: prev.referencias.filter((_, idx) => idx !== index),
      };
    });
  }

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
        setForm(prev => ({
          ...prev,
          logradouro: data.logradouro || prev.logradouro,
          bairro: data.bairro || prev.bairro,
          cidade: data.localidade || prev.cidade,
          estado: data.uf || prev.estado,
        }));
        setCepFeedback('Endereço preenchido automaticamente pelo CEP.');
      }
    } catch {
      setCepFeedback('Não foi possível consultar o CEP automaticamente. Preencha manualmente.');
    } finally {
      setCepLoading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrors([]);
    setSuccessMsg(null);

    const validation = validateStage2FinancingPayload(form);
    if (!validation.ok) {
      setErrors(validation.errors);
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/applications/${applicationId}/stage2`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validation.data),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrors(Array.isArray(data.errors) && data.errors.length > 0 ? data.errors : [data.error || 'Erro ao enviar Etapa 2.']);
        return;
      }
      setSuccessMsg(
        mode === 'admin'
          ? 'Ficha da Etapa 2 salva com sucesso!'
          : 'Etapa 2 enviada com sucesso! A solicitação retornou para análise da Benavera.'
      );
      await onSubmitted();
    } catch {
      setErrors(['Erro de conexão ao enviar os dados da Etapa 2. Tente novamente.']);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        background: '#fff',
        borderRadius: '16px',
        padding: '28px',
        border: '2px solid #6370f1',
        boxShadow: '0 8px 28px rgba(99, 112, 241, 0.12)',
        marginBottom: '24px',
      }}
    >
      {/* Cabeçalho Etapa 2 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '18px', flexWrap: 'wrap' }}>
        <div>
          <span
            style={{
              display: 'inline-block',
              padding: '4px 10px',
              borderRadius: '20px',
              fontSize: '11.5px',
              fontWeight: 800,
              background: '#eef2ff',
              color: '#4338ca',
              marginBottom: '8px',
            }}
          >
            ETAPA 2 DE 2 — FICHA COMPLETA DE CRÉDITO
          </span>
          <h2 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#1c1d4c' }}>
            {mode === 'admin' ? 'Editar / Preencher ficha completa da Etapa 2' : 'Preencha as informações complementares'}
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
            Campos marcados com <strong style={{ color: '#dc2626' }}>*</strong> são obrigatórios para avançar com a análise de crédito.
          </p>
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            style={{
              padding: '8px 14px',
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '13px',
              fontWeight: 600,
              color: '#475569',
              fontFamily: 'inherit',
            }}
          >
            Fechar editor
          </button>
        )}
      </div>

      {/* Instrução da Benavera */}
      {stage2Note && (
        <div
          style={{
            background: '#fffbeb',
            border: '1px solid #fcd34d',
            borderRadius: '10px',
            padding: '12px 14px',
            marginBottom: '20px',
            fontSize: '13px',
            color: '#92400e',
          }}
        >
          <strong>Mensagem da Benavera:</strong> {stage2Note}
        </div>
      )}

      {/* Erros de validação */}
      {errors.length > 0 && (
        <div
          style={{
            background: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: '10px',
            padding: '14px 16px',
            marginBottom: '20px',
            color: '#991b1b',
            fontSize: '13px',
          }}
        >
          <p style={{ margin: '0 0 6px', fontWeight: 700 }}>Corrija os campos obrigatórios abaixo:</p>
          <ul style={{ margin: 0, paddingLeft: '18px' }}>
            {errors.map((err, i) => (
              <li key={i} style={{ marginBottom: '2px' }}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      {successMsg && (
        <div
          style={{
            background: '#ecfdf5',
            border: '1px solid #a7f3d0',
            borderRadius: '10px',
            padding: '12px 16px',
            marginBottom: '20px',
            color: '#065f46',
            fontSize: '13.5px',
            fontWeight: 600,
          }}
        >
          ✓ {successMsg}
        </div>
      )}

      {/* ── SEÇÃO 1: DADOS PESSOAIS ── */}
      <div style={{ marginBottom: '26px' }}>
        <h3 style={sectionTitleStyle}>Dados Pessoais</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
          <div>
            <label style={labelStyle}>CPF/CNPJ *</label>
            <input
              type="text"
              required
              placeholder="000.000.000-00 ou 00.000.000/0000-00"
              value={form.cpfCnpj}
              onChange={e => setField('cpfCnpj', formatCpfCnpj(e.target.value))}
              style={inputStyle}
            />
          </div>

          <div style={{ gridColumn: 'span 2' }}>
            <label style={labelStyle}>Nome *</label>
            <input
              type="text"
              required
              placeholder="Nome completo do titular"
              value={form.nome}
              onChange={e => setField('nome', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Data de Nascimento *</label>
            <input
              type="date"
              required
              value={form.dataNascimento}
              onChange={e => setField('dataNascimento', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Sexo *</label>
            <select
              required
              value={form.sexo}
              onChange={e => setField('sexo', e.target.value)}
              style={inputStyle}
            >
              <option value="">SELECIONE</option>
              {SEXO_OPTIONS.map(opt => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>

          <div>
            <label style={labelStyle}>Estado Civil</label>
            <select
              value={form.estadoCivil}
              onChange={e => setField('estadoCivil', e.target.value)}
              style={inputStyle}
            >
              <option value="">SELECIONE</option>
              {ESTADO_CIVIL_OPTIONS.map(opt => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>

          <div>
            <label style={labelStyle}>Nacionalidade *</label>
            <select
              required
              value={form.nacionalidade}
              onChange={e => setField('nacionalidade', e.target.value)}
              style={inputStyle}
            >
              <option value="">SELECIONE</option>
              {NACIONALIDADE_OPTIONS.map(opt => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>

          <div>
            <label style={labelStyle}>Naturalidade *</label>
            <input
              type="text"
              required
              placeholder="Cidade / Estado de nascimento"
              value={form.naturalidade}
              onChange={e => setField('naturalidade', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Alfabetizado *</label>
            <select
              required
              value={form.alfabetizado}
              onChange={e => setField('alfabetizado', e.target.value)}
              style={inputStyle}
            >
              <option value="">SELECIONE</option>
              {ALFABETIZADO_OPTIONS.map(opt => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>

          <div>
            <label style={labelStyle}>Telefone</label>
            <input
              type="tel"
              placeholder="(00) 0000-0000"
              value={form.telefone}
              onChange={e => setField('telefone', formatPhoneBR(e.target.value))}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Celular *</label>
            <input
              type="tel"
              required
              placeholder="(00) 00000-0000"
              value={form.celular}
              onChange={e => setField('celular', formatPhoneBR(e.target.value))}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>E-mail *</label>
            <input
              type="email"
              required
              placeholder="email@exemplo.com"
              value={form.email}
              onChange={e => setField('email', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Nome Mãe *</label>
            <input
              type="text"
              required
              placeholder="Nome completo da mãe"
              value={form.nomeMae}
              onChange={e => setField('nomeMae', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Nome Pai</label>
            <input
              type="text"
              placeholder="Nome completo do pai (opcional)"
              value={form.nomePai}
              onChange={e => setField('nomePai', e.target.value)}
              style={inputStyle}
            />
          </div>
        </div>
      </div>

      {/* ── SEÇÃO 2: DOCUMENTO DE IDENTIFICAÇÃO (RG) ── */}
      <div style={{ marginBottom: '26px' }}>
        <h3 style={sectionTitleStyle}>Documento de Identificação (RG)</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
          <div>
            <label style={labelStyle}>Nº do RG *</label>
            <input
              type="text"
              required
              placeholder="Número do RG"
              value={form.rgNumero}
              onChange={e => setField('rgNumero', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div style={{ gridColumn: 'span 2' }}>
            <label style={labelStyle}>Órgão Emissor *</label>
            <input
              type="text"
              placeholder="Filtrar órgão (ex: SSP, DETRAN, PC, OAB…)"
              value={orgaoSearch}
              onChange={e => setOrgaoSearch(e.target.value)}
              style={{ ...inputStyle, marginBottom: '6px', padding: '7px 10px', fontSize: '12.5px', background: '#f8fafc' }}
            />
            <select
              required
              value={form.rgOrgaoEmissor}
              onChange={e => setField('rgOrgaoEmissor', e.target.value)}
              style={inputStyle}
            >
              <option value="">SELECIONE</option>
              {filteredOrgaos.map(opt => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>

          <div>
            <label style={labelStyle}>Data de Emissão *</label>
            <input
              type="date"
              required
              value={form.rgDataEmissao}
              onChange={e => setField('rgDataEmissao', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Estado *</label>
            <select
              required
              value={form.rgEstado}
              onChange={e => setField('rgEstado', e.target.value)}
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

      {/* ── SEÇÃO 3: BENEFÍCIO ── */}
      <div style={{ marginBottom: '26px' }}>
        <h3 style={sectionTitleStyle}>Benefício</h3>
        <div style={{ maxWidth: '340px' }}>
          <label style={labelStyle}>Nº da Matrícula *</label>
          <input
            type="text"
            required
            placeholder="Número da matrícula / benefício"
            value={form.beneficioMatricula}
            onChange={e => setField('beneficioMatricula', e.target.value)}
            style={inputStyle}
          />
        </div>
      </div>

      {/* ── SEÇÃO 4: ENDEREÇO RESIDENCIAL ── */}
      <div style={{ marginBottom: '26px' }}>
        <h3 style={sectionTitleStyle}>Endereço Residencial</h3>
        <p style={{ margin: '0 0 14px', fontSize: '12.5px', color: '#475569', background: '#f8fafc', padding: '10px 12px', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
          Caso não saiba o CEP, acesse o site dos correios clicando{' '}
          <a
            href={CORREIOS_BUSCA_CEP_URL}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: '#4338ca', fontWeight: 700, textDecoration: 'underline' }}
          >
            aqui
          </a>{' '}
          e consulte pelo logradouro.
        </p>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
          <div>
            <label style={labelStyle}>CEP *</label>
            <div style={{ display: 'flex', gap: '6px' }}>
              <input
                type="text"
                required
                placeholder="00000-000"
                value={form.cep}
                onChange={e => {
                  const formatted = formatCep(e.target.value);
                  setField('cep', formatted);
                  if (onlyDigits(formatted).length === 8) {
                    lookupCep(formatted);
                  }
                }}
                style={{ ...inputStyle, flex: 1 }}
              />
              <button
                type="button"
                onClick={() => lookupCep(form.cep)}
                disabled={cepLoading || onlyDigits(form.cep).length !== 8}
                style={{
                  padding: '0 12px',
                  background: '#eef2ff',
                  color: '#4338ca',
                  border: '1px solid #c7d2fe',
                  borderRadius: '8px',
                  fontSize: '12px',
                  fontWeight: 700,
                  cursor: 'pointer',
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

          <div style={{ gridColumn: 'span 2' }}>
            <label style={labelStyle}>Logradouro *</label>
            <input
              type="text"
              required
              placeholder="Rua, Avenida, Travessa…"
              value={form.logradouro}
              onChange={e => setField('logradouro', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Número *</label>
            <input
              type="text"
              required
              placeholder="Nº ou S/N"
              value={form.numero}
              onChange={e => setField('numero', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Bairro *</label>
            <input
              type="text"
              required
              placeholder="Bairro"
              value={form.bairro}
              onChange={e => setField('bairro', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Complemento</label>
            <input
              type="text"
              placeholder="Apto, Bloco, Casa (opcional)"
              value={form.complemento}
              onChange={e => setField('complemento', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Cidade *</label>
            <input
              type="text"
              required
              placeholder="Cidade"
              value={form.cidade}
              onChange={e => setField('cidade', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Estado *</label>
            <select
              required
              value={form.estado}
              onChange={e => setField('estado', e.target.value)}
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

      {/* ── SEÇÃO 5: REFERÊNCIAS ── */}
      <div style={{ marginBottom: '26px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>
          <h3 style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#1c1d4c', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Referências ({form.referencias.length})
          </h3>
          <button
            type="button"
            onClick={addReference}
            style={{
              padding: '7px 12px',
              background: '#eef2ff',
              color: '#4338ca',
              border: '1px solid #c7d2fe',
              borderRadius: '8px',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            + Adicionar Mais Referências
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {form.referencias.map((refItem, idx) => (
            <div
              key={idx}
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                padding: '14px',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#475569' }}>
                  Referência #{idx + 1}
                </span>
                {form.referencias.length > 1 && (
                  <button
                    type="button"
                    onClick={() => removeReference(idx)}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: '#dc2626',
                      fontSize: '12px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      fontFamily: 'inherit',
                    }}
                  >
                    Remover
                  </button>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={labelStyle}>Nome *</label>
                  <input
                    type="text"
                    required
                    placeholder="Nome da referência"
                    value={refItem.nome}
                    onChange={e => updateReference(idx, 'nome', e.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Telefone *</label>
                  <input
                    type="tel"
                    required
                    placeholder="(00) 00000-0000"
                    value={refItem.telefone}
                    onChange={e => updateReference(idx, 'telefone', e.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Tipo de Referência *</label>
                  <select
                    required
                    value={refItem.tipo}
                    onChange={e => updateReference(idx, 'tipo', e.target.value)}
                    style={inputStyle}
                  >
                    <option value="">SELECIONE</option>
                    {TIPO_REFERENCIA_OPTIONS.map(t => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Botão de envio */}
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
        <button
          type="submit"
          disabled={submitting}
          style={{
            padding: '13px 24px',
            background: submitting ? '#94a3b8' : 'linear-gradient(135deg, #6370f1, #4040ca)',
            color: '#fff',
            border: 'none',
            borderRadius: '10px',
            fontSize: '14.5px',
            fontWeight: 700,
            cursor: submitting ? 'not-allowed' : 'pointer',
            fontFamily: 'inherit',
            boxShadow: submitting ? 'none' : '0 4px 16px rgba(99,112,241,0.35)',
          }}
        >
          {submitting
            ? 'Salvando e enviando…'
            : mode === 'admin'
              ? 'Salvar ficha da Etapa 2'
              : 'Enviar Etapa 2 para análise da Benavera →'}
        </button>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            style={{
              padding: '13px 18px',
              background: '#fff',
              color: '#64748b',
              border: '1px solid #cbd5e1',
              borderRadius: '10px',
              fontSize: '14px',
              fontWeight: 600,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            Cancelar
          </button>
        )}
      </div>
    </form>
  );
}
