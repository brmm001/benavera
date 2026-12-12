'use client';
// src/components/financiamentos/Stage2CreditForm.tsx
// Formulário da Etapa 2 (+ informações complementares: renda, profissão, vínculo, dados bancários e revisão da ficha)

import { useEffect, useState } from 'react';
import BorrowerFieldsSection from './BorrowerFieldsSection';
import Stage2DocumentsPanel from './Stage2DocumentsPanel';
import Stage2OfferBanner from './Stage2OfferBanner';
import type { Stage2DocumentDTO } from '@/lib/stage2-documents';
import type { Stage2CreditOffer } from '@/lib/stage2-offer';
import {
  VINCULO_OCUPACAO_OPTIONS,
  formatCep,
  formatCpfCnpj,
  formatPhoneBR,
  getCreditModalityInfo,
  normalizeDateInput,
  validateStage2ComplementaryPayload,
  validateStage2FinancingPayload,
  type FinancingReferenceItem,
  type Stage2FinancingData,
} from '@/lib/financing-fields';

interface Stage2CreditFormProps {
  applicationId: string;
  initialApp: Record<string, any>;
  initialDocuments?: Stage2DocumentDTO[];
  stage2Offer?: Stage2CreditOffer | null;
  stage2Note?: string | null;
  mode?: 'clinic' | 'admin';
  onSubmitted: () => void | Promise<void>;
  onDocumentsChange?: (docs: Stage2DocumentDTO[]) => void;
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
    profissao: String(s2.profissao || app?.patient_profissao || ''),
    vinculo: String(s2.vinculo || app?.patient_vinculo || ''),
    rendaMensal: s2.rendaMensal ?? (app?.patient_renda ? Number(app.patient_renda) : null),
    empresaNome: String(s2.empresaNome || ''),
    tempoAtividade: String(s2.tempoAtividade || ''),
    telefoneComercial: formatPhoneBR(String(s2.telefoneComercial || '')),
    bancoNome: String(s2.bancoNome || ''),
    bancoAgencia: String(s2.bancoAgencia || ''),
    bancoConta: String(s2.bancoConta || ''),
    chavePix: String(s2.chavePix || ''),
    observacoesComplementares: String(s2.observacoesComplementares || ''),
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

function formatCurrencyInput(num?: number | null): string {
  if (!num || !Number.isFinite(num)) return '';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num);
}

export default function Stage2CreditForm({
  applicationId,
  initialApp,
  initialDocuments = [],
  stage2Offer = null,
  stage2Note,
  mode = 'clinic',
  onSubmitted,
  onDocumentsChange,
  onCancel,
}: Stage2CreditFormProps) {
  const [form, setForm] = useState<Stage2FinancingData>(() => buildInitialForm(initialApp));
  const [docs, setDocs] = useState<Stage2DocumentDTO[]>(initialDocuments);
  const [selectedParcelas, setSelectedParcelas] = useState<number | null>(
    () => stage2Offer?.selectedParcelas ?? null
  );
  const [rendaStr, setRendaStr] = useState<string>(() => formatCurrencyInput(buildInitialForm(initialApp).rendaMensal));

  useEffect(() => {
    setDocs(initialDocuments);
  }, [initialDocuments]);
  useEffect(() => {
    if (stage2Offer?.selectedParcelas) {
      setSelectedParcelas(prev => prev ?? stage2Offer.selectedParcelas ?? null);
    }
  }, [stage2Offer?.selectedParcelas]);
  const stage1AlreadyComplete = validateStage2FinancingPayload(buildInitialForm(initialApp)).ok;
  const [showBorrowerReview, setShowBorrowerReview] = useState<boolean>(mode === 'admin' || !stage1AlreadyComplete);
  const modalityInfo = getCreditModalityInfo(initialApp?.credit_modality);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [clinicDataAuthConfirmed, setClinicDataAuthConfirmed] = useState(false);
  const [clinicContactAuthConfirmed, setClinicContactAuthConfirmed] = useState(false);

  function setField<K extends keyof Stage2FinancingData>(key: K, value: Stage2FinancingData[K]) {
    setForm(prev => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrors([]);
    setSuccessMsg(null);

    const payload = {
      ...form,
      rendaMensal: rendaStr,
    };

    const validation = validateStage2ComplementaryPayload(payload, {
      requireExtraInfo: mode === 'clinic',
    });
    const extraConsentErrors: string[] = [];
    if (mode === 'clinic') {
      if (!clinicDataAuthConfirmed) {
        extraConsentErrors.push('Confirme a autorização do paciente para consulta de dados cadastrais e de crédito (LGPD).');
      }
      if (!clinicContactAuthConfirmed) {
        extraConsentErrors.push('Confirme a autorização do paciente para a Benavera entrar em contato caso haja crédito disponível.');
      }
    }
    if (!validation.ok || extraConsentErrors.length > 0) {
      setErrors([...(validation.ok ? [] : validation.errors), ...extraConsentErrors]);
      if (!validateStage2FinancingPayload(payload).ok) {
        setShowBorrowerReview(true);
      }
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/applications/${applicationId}/stage2`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...validation.data,
          ...(selectedParcelas ? { selectedParcelas } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrors(Array.isArray(data.errors) && data.errors.length > 0 ? data.errors : [data.error || 'Erro ao enviar Etapa 2.']);
        return;
      }
      setSuccessMsg(
        mode === 'admin'
          ? 'Ficha cadastral e Etapa 2 salvas com sucesso!'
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
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
            <span
              style={{
                display: 'inline-block',
                padding: '4px 10px',
                borderRadius: '20px',
                fontSize: '11.5px',
                fontWeight: 800,
                background: '#eef2ff',
                color: '#4338ca',
              }}
            >
              ETAPA 2 DE 2 — FICHA COMPLETA + DOCUMENTOS
            </span>
            {modalityInfo && (
              <span
                style={{
                  display: 'inline-block',
                  padding: '4px 10px',
                  borderRadius: '20px',
                  fontSize: '11.5px',
                  fontWeight: 800,
                  background: modalityInfo.badgeBg,
                  color: modalityInfo.badgeColor,
                  border: `1px solid ${modalityInfo.badgeBorder}`,
                }}
              >
                {modalityInfo.icon} {modalityInfo.shortLabel}
              </span>
            )}
          </div>
          <h2 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#1c1d4c' }}>
            {mode === 'admin' ? 'Editar ficha completa, Etapa 2 e documentos' : 'Complete todos os dados e anexe os documentos'}
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
            {stage2Offer
              ? 'Confira o total liberado e as opções de parcelamento abaixo, preencha a ficha cadastral completa e anexe os documentos.'
              : 'Preencha a ficha cadastral completa (RG, endereço, referências), dados profissionais/renda, dados bancários e envie os documentos solicitados.'}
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

      {/* Oferta pré-aprovada da Etapa 2 (Total Liberado + Opções de Parcelamento) */}
      {stage2Offer && mode !== 'admin' && (
        <Stage2OfferBanner
          offer={stage2Offer}
          valorTratamento={Number(initialApp?.valor_tratamento || 0)}
          selectable={mode === 'clinic'}
          selectedParcelas={selectedParcelas}
          onSelectParcelas={setSelectedParcelas}
          roleView={mode}
        />
      )}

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

      {/* ── FICHA CADASTRAL COMPLETA (DADOS PESSOAIS, RG, BENEFÍCIO, ENDEREÇO E REFERÊNCIAS) ── */}
      <div style={{ marginBottom: '24px', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '16px', background: '#f8fafc' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div>
            <p style={{ margin: 0, fontSize: '13px', fontWeight: 800, color: '#1c1d4c' }}>
              1. Ficha Cadastral Completa (Dados Pessoais, RG, Benefício, Endereço e Referências)
            </p>
            <p style={{ margin: '2px 0 0', fontSize: '12px', color: stage1AlreadyComplete ? '#059669' : '#4338ca', fontWeight: 600 }}>
              {stage1AlreadyComplete
                ? '✓ Todos os campos cadastrais já estão preenchidos (clique se quiser revisar ou corrigir).'
                : 'Os dados básicos da Etapa 1 já foram pré-preenchidos — complete os demais campos abaixo.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowBorrowerReview(v => !v)}
            style={{
              padding: '7px 12px',
              background: '#fff',
              color: '#4338ca',
              border: '1px solid #c7d2fe',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: 700,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {showBorrowerReview ? 'Recolher ficha' : 'Expandir ficha'}
          </button>
        </div>

        {showBorrowerReview && (
          <div style={{ marginTop: '18px', background: '#fff', borderRadius: '10px', padding: '18px', border: '1px solid #e2e8f0' }}>
            <BorrowerFieldsSection form={form} onChange={setForm} />
          </div>
        )}
      </div>

      {/* ── DADOS PROFISSIONAIS E RENDA (+ INFOS ETAPA 2) ── */}
      <div style={{ marginBottom: '24px' }}>
        <h3 style={sectionTitleStyle}>Dados Profissionais e Renda</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '14px' }}>
          <div>
            <label style={labelStyle}>Profissão / Ocupação {mode === 'clinic' ? '*' : ''}</label>
            <input
              type="text"
              placeholder="Ex: Engenheiro, Comerciante, Aposentado…"
              value={form.profissao || ''}
              onChange={e => setField('profissao', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Vínculo Profissional {mode === 'clinic' ? '*' : ''}</label>
            <select
              value={form.vinculo || ''}
              onChange={e => setField('vinculo', e.target.value)}
              style={inputStyle}
            >
              <option value="">SELECIONE</option>
              {VINCULO_OCUPACAO_OPTIONS.map(opt => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </div>

          <div>
            <label style={labelStyle}>Renda Mensal (R$) {mode === 'clinic' ? '*' : ''}</label>
            <input
              type="text"
              placeholder="R$ 0,00"
              value={rendaStr}
              onChange={e => {
                const digits = e.target.value.replace(/\D/g, '');
                if (!digits) {
                  setRendaStr('');
                  setField('rendaMensal', null);
                  return;
                }
                const num = parseInt(digits, 10) / 100;
                setRendaStr(new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num));
                setField('rendaMensal', num);
              }}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Empresa / Fonte Pagadora</label>
            <input
              type="text"
              placeholder="Nome da empresa ou órgão pagador"
              value={form.empresaNome || ''}
              onChange={e => setField('empresaNome', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Tempo na Atividade / Admissão</label>
            <input
              type="text"
              placeholder="Ex: 3 anos ou 04/2022"
              value={form.tempoAtividade || ''}
              onChange={e => setField('tempoAtividade', e.target.value)}
              style={inputStyle}
            />
          </div>

          <div>
            <label style={labelStyle}>Telefone Comercial</label>
            <input
              type="tel"
              placeholder="(00) 0000-0000"
              value={form.telefoneComercial || ''}
              onChange={e => setField('telefoneComercial', formatPhoneBR(e.target.value))}
              style={inputStyle}
            />
          </div>
        </div>
      </div>

      {/* ── DADOS BANCÁRIOS E OBSERVAÇÕES COMPLEMENTARES ── */}
      <div style={{ marginBottom: '24px' }}>
        <h3 style={sectionTitleStyle}>Dados Bancários e Observações Complementares (opcional)</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px', marginBottom: '14px' }}>
          <div>
            <label style={labelStyle}>Banco</label>
            <input
              type="text"
              placeholder="Ex: Itaú, Bradesco, Nubank…"
              value={form.bancoNome || ''}
              onChange={e => setField('bancoNome', e.target.value)}
              style={inputStyle}
            />
          </div>
          <div>
            <label style={labelStyle}>Agência</label>
            <input
              type="text"
              placeholder="0001"
              value={form.bancoAgencia || ''}
              onChange={e => setField('bancoAgencia', e.target.value)}
              style={inputStyle}
            />
          </div>
          <div>
            <label style={labelStyle}>Conta</label>
            <input
              type="text"
              placeholder="00000-0"
              value={form.bancoConta || ''}
              onChange={e => setField('bancoConta', e.target.value)}
              style={inputStyle}
            />
          </div>
          <div>
            <label style={labelStyle}>Chave PIX</label>
            <input
              type="text"
              placeholder="CPF, celular, e-mail ou aleatória"
              value={form.chavePix || ''}
              onChange={e => setField('chavePix', e.target.value)}
              style={inputStyle}
            />
          </div>
        </div>

        <div>
          <label style={labelStyle}>Informações adicionais / resposta à Benavera</label>
          <textarea
            rows={3}
            placeholder="Descreva informações complementares solicitadas pela análise de crédito…"
            value={form.observacoesComplementares || ''}
            onChange={e => setField('observacoesComplementares', e.target.value)}
            style={{ ...inputStyle, resize: 'vertical' }}
          />
        </div>
      </div>

      {/* ── DOCUMENTOS COMPLEMENTARES DA ETAPA 2 ── */}
      <Stage2DocumentsPanel
        mode={mode}
        applicationId={applicationId}
        documents={docs}
        onChange={nextDocs => {
          setDocs(nextDocs);
          onDocumentsChange?.(nextDocs);
        }}
        canUpload
        canDeleteAll
        embedded
      />

      {/* Autorizações obrigatórias do paciente (modo clínica) */}
      {mode === 'clinic' && (
        <div
          style={{
            background: '#fffbeb',
            border: '1.5px solid #fde68a',
            borderRadius: '10px',
            padding: '14px 16px',
            marginBottom: '14px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <p style={{ margin: 0, fontSize: '12px', fontWeight: 800, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            🔒 Autorizações obrigatórias do paciente (LGPD)
          </p>
          <label style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={clinicDataAuthConfirmed}
              onChange={e => setClinicDataAuthConfirmed(e.target.checked)}
              style={{ width: 17, height: 17, marginTop: '2px', cursor: 'pointer', flexShrink: 0 }}
            />
            <span style={{ fontSize: '13px', color: '#78350f', lineHeight: 1.5 }}>
              <strong>Autorização para consulta de dados:</strong> confirmo que o paciente autorizou o envio e a{' '}
              <strong>consulta de seus dados cadastrais, financeiros e documentos</strong> pela <strong>Benavera</strong> e
              instituições financeiras parceiras, nos termos da LGPD.
            </span>
          </label>
          <label style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={clinicContactAuthConfirmed}
              onChange={e => setClinicContactAuthConfirmed(e.target.checked)}
              style={{ width: 17, height: 17, marginTop: '2px', cursor: 'pointer', flexShrink: 0 }}
            />
            <span style={{ fontSize: '13px', color: '#78350f', lineHeight: 1.5 }}>
              <strong>Autorização de contato se houver crédito:</strong> confirmo que o paciente{' '}
              <strong>autorizou a Benavera a entrar em contato</strong> (por WhatsApp, telefone, SMS ou e-mail){' '}
              <strong>caso possua crédito disponível ou pré-aprovado</strong>, para apresentar as condições e auxiliar na contratação.
            </span>
          </label>
        </div>
      )}

      {/* Aviso de SMS na última etapa */}
      <div
        style={{
          background: '#fffbeb',
          border: '1.5px solid #fcd34d',
          borderRadius: '10px',
          padding: '12px 14px',
          marginBottom: '18px',
          fontSize: '13px',
          color: '#92400e',
          lineHeight: 1.5,
        }}
      >
        <strong>📱 Atenção ao finalizar o cadastro:</strong> oriente o cliente a ficar atento ao{' '}
        <strong>recebimento de SMS</strong> no celular informado para confirmação e conclusão do financiamento.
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
              ? 'Salvar ficha completa'
              : 'Enviar Etapa 2 (+ infos) para análise da Benavera →'}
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
