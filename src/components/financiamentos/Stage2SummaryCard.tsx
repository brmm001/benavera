'use client';
// src/components/financiamentos/Stage2SummaryCard.tsx
// Exibição estruturada da ficha completa de crédito (Etapa 1 + informações complementares da Etapa 2)

import { getCreditModalityInfo, type FinancingReferenceItem } from '@/lib/financing-fields';

function fmtDate(val: unknown): string {
  if (!val) return '—';
  const s = String(val);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [y, m, d] = s.split('-');
    return `${d}/${m}/${y}`;
  }
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) return s;
  return dt.toLocaleDateString('pt-BR', { timeZone: 'UTC' });
}

function fmtDateTime(val: unknown): string {
  if (!val) return '—';
  const dt = new Date(String(val));
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function fmtMoney(val: unknown): string {
  const n = Number(val);
  if (!Number.isFinite(n) || n <= 0) return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n);
}

function FieldItem({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <p style={{ margin: '0 0 2px', fontSize: '11px', color: '#94a3b8', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
        {label}
      </p>
      <p style={{ margin: 0, fontSize: '13.5px', color: '#1e293b', fontWeight: 600, wordBreak: 'break-word' }}>
        {value && String(value).trim() ? String(value) : '—'}
      </p>
    </div>
  );
}

export default function Stage2SummaryCard({
  app,
  onEdit,
}: {
  app: Record<string, any>;
  onEdit?: () => void;
}) {
  const s2 = (app?.stage2_data && typeof app.stage2_data === 'object' ? app.stage2_data : {}) as Record<string, any>;
  const modalityInfo = getCreditModalityInfo(app?.credit_modality);
  const hasAnyData = Boolean(
    app?.stage2_submitted_at ||
      s2.rgNumero ||
      app?.patient_rg_numero ||
      s2.beneficioMatricula ||
      app?.patient_beneficio_matricula ||
      s2.nomeMae ||
      app?.patient_nome_mae ||
      app?.patient_sexo
  );

  if (!hasAnyData) return null;

  const referencias: FinancingReferenceItem[] = Array.isArray(s2.referencias)
    ? s2.referencias
    : Array.isArray(app?.patient_referencias)
      ? app.patient_referencias
      : [];

  const hasExtraStage2 = Boolean(
    app?.stage2_submitted_at ||
      s2.profissao ||
      app?.patient_profissao ||
      s2.vinculo ||
      app?.patient_vinculo ||
      s2.rendaMensal ||
      app?.patient_renda ||
      s2.empresaNome ||
      s2.bancoNome ||
      s2.chavePix ||
      s2.observacoesComplementares
  );

  return (
    <div style={{ background: '#fff', borderRadius: '14px', padding: '24px', border: '1px solid #e0e7ff', marginBottom: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '18px', gap: '12px', flexWrap: 'wrap' }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '6px' }}>
            <span
              style={{
                display: 'inline-block',
                padding: '3px 10px',
                borderRadius: '20px',
                fontSize: '11px',
                fontWeight: 800,
                background: '#eef2ff',
                color: '#4338ca',
              }}
            >
              FICHA COMPLETA DE CRÉDITO
            </span>
            {modalityInfo && (
              <span
                style={{
                  display: 'inline-block',
                  padding: '3px 10px',
                  borderRadius: '20px',
                  fontSize: '11px',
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
          <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#1c1d4c' }}>
            Dados completos do titular {app?.stage2_submitted_at ? '+ Etapa 2' : '(Etapa 1)'}
          </h2>
          {app?.stage2_submitted_at && (
            <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#059669', fontWeight: 600 }}>
              ✓ Etapa 2 (+ infos) enviada em {fmtDateTime(app.stage2_submitted_at)}
            </p>
          )}
        </div>
        {onEdit && (
          <button
            type="button"
            onClick={onEdit}
            style={{
              padding: '7px 12px',
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              fontSize: '12.5px',
              fontWeight: 700,
              color: '#334155',
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            ✎ Editar ficha
          </button>
        )}
      </div>

      {/* Informações Complementares — Etapa 2 (+ infos) */}
      {hasExtraStage2 && (
        <div style={{ background: '#f5f3ff', border: '1px solid #ddd6fe', borderRadius: '12px', padding: '16px', marginBottom: '20px' }}>
          <h3 style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: 800, color: '#4c1d95', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            Etapa 2 — Informações Complementares (+ infos)
          </h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '12px' }}>
            <FieldItem label="Profissão / Ocupação" value={s2.profissao || app?.patient_profissao} />
            <FieldItem label="Vínculo" value={s2.vinculo || app?.patient_vinculo} />
            <FieldItem label="Renda Mensal" value={fmtMoney(s2.rendaMensal ?? app?.patient_renda)} />
            <FieldItem label="Empresa / Fonte Pagadora" value={s2.empresaNome} />
            <FieldItem label="Tempo na Atividade" value={s2.tempoAtividade} />
            <FieldItem label="Telefone Comercial" value={s2.telefoneComercial} />
            <FieldItem label="Banco" value={s2.bancoNome} />
            <FieldItem label="Agência / Conta" value={[s2.bancoAgencia, s2.bancoConta].filter(Boolean).join(' / ') || '—'} />
            <FieldItem label="Chave PIX" value={s2.chavePix} />
          </div>
          {s2.observacoesComplementares && (
            <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: '1px solid #e9d5ff' }}>
              <FieldItem label="Observações Complementares" value={s2.observacoesComplementares} />
            </div>
          )}
        </div>
      )}

      {/* Dados Pessoais */}
      <h3 style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Dados Pessoais
      </h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '18px' }}>
        <FieldItem label="CPF / CNPJ" value={s2.cpfCnpj || app?.patient_cpf} />
        <FieldItem label="Nome" value={s2.nome || app?.patient_nome} />
        <FieldItem label="Data de Nascimento" value={fmtDate(s2.dataNascimento || app?.patient_nasc)} />
        <FieldItem label="Sexo" value={s2.sexo || app?.patient_sexo} />
        <FieldItem label="Estado Civil" value={s2.estadoCivil || app?.patient_estado_civil} />
        <FieldItem label="Nacionalidade" value={s2.nacionalidade || app?.patient_nacionalidade} />
        <FieldItem label="Naturalidade" value={s2.naturalidade || app?.patient_naturalidade} />
        <FieldItem label="Alfabetizado" value={s2.alfabetizado || app?.patient_alfabetizado} />
        <FieldItem label="Telefone" value={s2.telefone || app?.patient_telefone} />
        <FieldItem label="Celular" value={s2.celular || app?.patient_celular} />
        <FieldItem label="E-mail" value={s2.email || app?.patient_email} />
        <FieldItem label="Nome da Mãe" value={s2.nomeMae || app?.patient_nome_mae} />
        <FieldItem label="Nome do Pai" value={s2.nomePai || app?.patient_nome_pai} />
      </div>

      <div style={{ height: '1px', background: '#f1f5f9', margin: '16px 0' }} />

      {/* Documento de Identificação (RG) + Benefício */}
      <h3 style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Documento de Identificação (RG) e Benefício
      </h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '18px' }}>
        <FieldItem label="Nº do RG" value={s2.rgNumero || app?.patient_rg_numero} />
        <FieldItem label="Órgão Emissor" value={s2.rgOrgaoEmissor || app?.patient_rg_orgao_emissor} />
        <FieldItem label="Data de Emissão" value={fmtDate(s2.rgDataEmissao || app?.patient_rg_data_emissao)} />
        <FieldItem label="UF Emissão (RG)" value={s2.rgEstado || app?.patient_rg_estado} />
        <FieldItem label="Nº da Matrícula (Benefício)" value={s2.beneficioMatricula || app?.patient_beneficio_matricula} />
      </div>

      <div style={{ height: '1px', background: '#f1f5f9', margin: '16px 0' }} />

      {/* Endereço Residencial */}
      <h3 style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Endereço Residencial
      </h3>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '18px' }}>
        <FieldItem label="CEP" value={s2.cep || app?.patient_cep} />
        <FieldItem label="Logradouro" value={s2.logradouro || app?.patient_logradouro} />
        <FieldItem label="Número" value={s2.numero || app?.patient_numero} />
        <FieldItem label="Bairro" value={s2.bairro || app?.patient_bairro} />
        <FieldItem label="Complemento" value={s2.complemento || app?.patient_complemento} />
        <FieldItem label="Cidade" value={s2.cidade || app?.patient_cidade} />
        <FieldItem label="Estado" value={s2.estado || app?.patient_estado} />
      </div>

      <div style={{ height: '1px', background: '#f1f5f9', margin: '16px 0' }} />

      {/* Referências */}
      <h3 style={{ margin: '0 0 12px', fontSize: '12px', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        Referências ({referencias.length})
      </h3>
      {referencias.length === 0 ? (
        <p style={{ margin: 0, fontSize: '13px', color: '#94a3b8' }}>Nenhuma referência informada.</p>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
          {referencias.map((r, i) => (
            <div key={i} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                <span style={{ fontSize: '13.5px', fontWeight: 700, color: '#0f172a' }}>{r.nome || '—'}</span>
                <span style={{ fontSize: '11px', fontWeight: 700, padding: '2px 8px', borderRadius: '12px', background: '#eef2ff', color: '#4338ca' }}>
                  {r.tipo || '—'}
                </span>
              </div>
              <div style={{ fontSize: '12.5px', color: '#475569' }}>{r.telefone || '—'}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
