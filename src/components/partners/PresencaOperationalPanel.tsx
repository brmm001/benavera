'use client';

import React, { useState } from 'react';
import { getPresencaStatusMeta } from '@/lib/partners/presenca-catalogs';

interface PresencaTableItem {
  id: number;
  nome: string;
  prazo: number;
  taxaJuros: number;
  valorLiberado: number;
  valorParcela: number;
  type?: string;
}

interface PresencaFgtsSimItem {
  id: number;
  tabelaNome?: string;
  valorLiquido: number;
  saldoTotal: number;
  prazo: number;
  taxaJuros?: number;
}

interface PresencaOperationalPanelProps {
  applicationId: string;
  patientName?: string | null;
  patientPhone?: string | null;
  patientCpf?: string | null;
  envConfigured: boolean;
  attempt?: {
    external_id?: string | null;
    external_transaction_id?: string | null;
    external_status?: string | null;
    external_step?: string | null;
    motivo?: string | null;
    resposta?: Record<string, unknown> | null;
  } | null;
  signingUrl?: string | null;
  onUpdated: () => Promise<void>;
}

function formatBRL(v: number | null | undefined): string {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function PresencaOperationalPanel({
  applicationId,
  patientName,
  patientPhone,
  patientCpf,
  envConfigured,
  attempt,
  signingUrl,
  onUpdated,
}: PresencaOperationalPanelProps) {
  const [busy, setBusy] = useState<'term' | 'clt' | 'fgts' | 'create' | 'sync' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<'term' | 'sign' | null>(null);
  const [chavePix, setChavePix] = useState('');
  const [selectedTableId, setSelectedTableId] = useState<number | null>(null);

  const resposta = (attempt?.resposta && typeof attempt.resposta === 'object' ? attempt.resposta : {}) as Record<
    string,
    any
  >;

  const termoObj = resposta.termo && typeof resposta.termo === 'object' ? resposta.termo : null;
  const termoShortUrl: string | null =
    typeof termoObj?.shortUrl === 'string' && termoObj.shortUrl.startsWith('https://')
      ? termoObj.shortUrl
      : null;

  const margem = resposta.margem && typeof resposta.margem === 'object' ? resposta.margem : null;
  const tables: PresencaTableItem[] = Array.isArray(resposta.tables) ? resposta.tables : [];
  const fgtsSims: PresencaFgtsSimItem[] = Array.isArray(resposta.fgts?.simulacoes)
    ? resposta.fgts.simulacoes
    : [];

  const operacaoId = attempt?.external_transaction_id ? String(attempt.external_transaction_id) : null;
  const externalStatus = attempt?.external_status || null;
  const externalStep = attempt?.external_step || null;
  const meta = getPresencaStatusMeta(null, externalStatus);

  const operacaoLink =
    typeof resposta.operacao?.formalizationLink === 'string'
      ? resposta.operacao.formalizationLink
      : null;
  const rawSigningUrl = signingUrl || operacaoLink || null;
  const safeSigningUrl = rawSigningUrl && rawSigningUrl.startsWith('https://') ? rawSigningUrl : null;

  const badgeColors =
    meta.tone === 'success'
      ? { bg: '#dcfce7', color: '#047857' }
      : meta.tone === 'danger'
        ? { bg: '#fee2e2', color: '#b91c1c' }
        : meta.tone === 'warning'
          ? { bg: '#fef3c7', color: '#92400e' }
          : { bg: '#e0e7ff', color: '#3730a3' };

  async function callAction(actionName: string, payload: Record<string, unknown> = {}) {
    const res = await fetch(`/api/applications/${applicationId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: actionName, ...payload }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.success === false) {
      throw new Error(json.error || 'Erro ao executar operação no Presença Bank.');
    }
    return json;
  }

  async function handleGenerateTerm() {
    setBusy('term');
    setFeedback(null);
    try {
      const res = await callAction('presenca_generate_term');
      setFeedback({ type: 'ok', text: res.message || 'Termo Dataprev gerado!' });
      await onUpdated();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao gerar termo.' });
    } finally {
      setBusy(null);
    }
  }

  async function handleSimulateClt() {
    setBusy('clt');
    setFeedback(null);
    try {
      const res = await callAction('presenca_simulate_clt');
      setFeedback({ type: 'ok', text: res.message || 'Tabelas CLT consultadas!' });
      await onUpdated();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao consultar CLT.' });
    } finally {
      setBusy(null);
    }
  }

  async function handleSimulateFgts() {
    setBusy('fgts');
    setFeedback(null);
    try {
      const res = await callAction('presenca_simulate_fgts');
      setFeedback({ type: 'ok', text: res.message || 'Simulação FGTS concluída!' });
      await onUpdated();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao consultar FGTS.' });
    } finally {
      setBusy(null);
    }
  }

  async function handleCreateOperation(table: PresencaTableItem) {
    setBusy('create');
    setFeedback(null);
    try {
      const res = await callAction('presenca_create_operation', {
        tabelaId: table.id,
        prazo: table.prazo,
        valorParcela: table.valorParcela,
        type: table.type || 'credito-privado-v2',
        formaCredito: '3',
        chavePix: chavePix.trim() || undefined,
      });
      setFeedback({ type: 'ok', text: res.message || 'Operação criada no Presença Bank!' });
      await onUpdated();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao criar operação.' });
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncStatus() {
    setBusy('sync');
    setFeedback(null);
    try {
      const res = await callAction('presenca_sync_status');
      setFeedback({
        type: 'ok',
        text: res.signingUrl
          ? `Status: ${res.externalStatus || 'Atualizado'} · Link de formalização disponível!`
          : `Status atualizado: ${res.externalStatus || 'Sincronizado'}.`,
      });
      await onUpdated();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erro ao sincronizar.' });
    } finally {
      setBusy(null);
    }
  }

  async function copyText(text: string, key: 'term' | 'sign') {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  const phoneDigits = String(patientPhone || '').replace(/\D/g, '');
  const whatsPhone = phoneDigits.length >= 10 ? (phoneDigits.startsWith('55') ? phoneDigits : `55${phoneDigits}`) : '';
  const termWhatsappUrl = termoShortUrl
    ? `https://wa.me/${whatsPhone}?text=${encodeURIComponent(
        `Olá ${patientName || ''}! Para consultar sua margem CLT e liberar sua proposta de crédito, por favor autorize a consulta clicando no link oficial abaixo:\n\n${termoShortUrl}`
      )}`
    : null;

  const chosenTable = tables.find(t => t.id === selectedTableId) || tables[0] || null;

  return (
    <div
      style={{
        background: '#ffffff',
        borderRadius: '14px',
        padding: '18px',
        border: '1.5px solid #c7d2fe',
        marginBottom: '16px',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '8px',
          gap: '8px',
        }}
      >
        <span style={{ fontSize: '13px', fontWeight: '800', color: '#312e81' }}>
          🏦 Presença Bank (API CLT / FGTS)
        </span>
        {operacaoId ? (
          <span
            style={{
              fontSize: '11px',
              fontWeight: '700',
              padding: '3px 8px',
              borderRadius: '999px',
              background: badgeColors.bg,
              color: badgeColors.color,
            }}
          >
            {meta.nome}
          </span>
        ) : (
          <span
            style={{
              fontSize: '11px',
              fontWeight: '700',
              padding: '3px 8px',
              borderRadius: '999px',
              background: envConfigured ? '#ecfdf5' : '#fef3c7',
              color: envConfigured ? '#047857' : '#92400e',
            }}
          >
            {envConfigured ? 'API pronta' : 'Chave pendente'}
          </span>
        )}
      </div>

      {!envConfigured && (
        <div
          style={{
            padding: '10px',
            borderRadius: '8px',
            background: '#fffbeb',
            border: '1px solid #fde68a',
            fontSize: '11.5px',
            color: '#92400e',
            lineHeight: 1.45,
            marginBottom: '10px',
          }}
        >
          Integração pronta no código! Configure <code>PRESENCA_API_KEY</code> na Vercel e ative em{' '}
          <strong>Admin → Parceiros</strong> para executar consultas ao vivo.
        </div>
      )}

      {operacaoId && (
        <>
          <p style={{ margin: '0 0 6px', fontSize: '12px', color: '#475569', lineHeight: 1.4 }}>
            {meta.description}
          </p>
          <div
            style={{
              fontSize: '11px',
              color: '#64748b',
              fontFamily: 'monospace',
              marginBottom: '10px',
              wordBreak: 'break-all',
            }}
          >
            Operação #{operacaoId}
            {externalStep ? ` · ${externalStep}` : ''}
          </div>
        </>
      )}

      {feedback && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: '8px',
            fontSize: '12px',
            fontWeight: '600',
            marginBottom: '10px',
            background: feedback.type === 'ok' ? '#ecfdf5' : '#fef2f2',
            color: feedback.type === 'ok' ? '#065f46' : '#991b1b',
            border: `1px solid ${feedback.type === 'ok' ? '#a7f3d0' : '#fecaca'}`,
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* Passo 1: Link do Termo Dataprev */}
      {termoShortUrl && !operacaoId && (
        <div
          style={{
            padding: '10px',
            background: '#eef2ff',
            border: '1px solid #c7d2fe',
            borderRadius: '8px',
            marginBottom: '10px',
          }}
        >
          <div style={{ fontSize: '11px', fontWeight: '700', color: '#3730a3', marginBottom: '4px' }}>
            1. Termo Dataprev (enviar ao cliente)
          </div>
          <div
            style={{
              fontSize: '11px',
              fontFamily: 'monospace',
              color: '#4338ca',
              wordBreak: 'break-all',
              marginBottom: '6px',
            }}
          >
            {termoShortUrl}
          </div>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              onClick={() => copyText(termoShortUrl, 'term')}
              style={{
                flex: 1,
                padding: '6px 8px',
                background: '#4338ca',
                color: '#fff',
                border: 'none',
                borderRadius: '6px',
                fontSize: '11px',
                fontWeight: '700',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {copiedKey === 'term' ? '✓ Copiado' : 'Copiar link'}
            </button>
            {termWhatsappUrl && (
              <a
                href={termWhatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  flex: 1,
                  padding: '6px 8px',
                  background: '#25D366',
                  color: '#fff',
                  borderRadius: '6px',
                  fontSize: '11px',
                  fontWeight: '700',
                  textDecoration: 'none',
                  textAlign: 'center',
                }}
              >
                WhatsApp
              </a>
            )}
          </div>
        </div>
      )}

      {/* Resumo de Margem CLT encontrada */}
      {margem && (
        <div
          style={{
            padding: '10px',
            background: '#f8fafc',
            border: '1px solid #e2e8f0',
            borderRadius: '8px',
            marginBottom: '10px',
            fontSize: '11.5px',
          }}
        >
          <div style={{ fontWeight: '700', color: '#0f172a', marginBottom: '4px' }}>
            Margem CLT consultada
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', color: '#475569' }}>
            <div>
              Disponível:{' '}
              <strong style={{ color: '#059669' }}>{formatBRL(margem.valorMargemDisponivel)}</strong>
            </div>
            <div>
              Base: <strong>{formatBRL(margem.valorMargemBase)}</strong>
            </div>
            <div>
              Matrícula: <strong style={{ fontFamily: 'monospace' }}>{margem.registroEmpregaticio || '—'}</strong>
            </div>
            <div>
              Empregador: <strong style={{ fontFamily: 'monospace' }}>{margem.cnpjEmpregador || '—'}</strong>
            </div>
          </div>
        </div>
      )}

      {/* Botões de ação */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {operacaoId ? (
          <button
            type="button"
            onClick={handleSyncStatus}
            disabled={busy !== null || !envConfigured}
            style={{
              width: '100%',
              padding: '9px 12px',
              background: '#4338ca',
              color: 'white',
              border: 'none',
              borderRadius: '8px',
              cursor: busy || !envConfigured ? 'not-allowed' : 'pointer',
              fontSize: '12px',
              fontWeight: '700',
              fontFamily: 'inherit',
              opacity: busy === 'sync' || !envConfigured ? 0.65 : 1,
            }}
          >
            {busy === 'sync' ? 'Sincronizando…' : '🔄 Sincronizar status e formalização'}
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={handleGenerateTerm}
              disabled={busy !== null || !envConfigured}
              style={{
                width: '100%',
                padding: '9px 12px',
                background: '#eef2ff',
                color: '#3730a3',
                border: '1px solid #c7d2fe',
                borderRadius: '8px',
                cursor: busy || !envConfigured ? 'not-allowed' : 'pointer',
                fontSize: '12px',
                fontWeight: '700',
                fontFamily: 'inherit',
                opacity: !envConfigured ? 0.6 : 1,
              }}
            >
              {busy === 'term' ? 'Gerando termo…' : '1. Gerar Termo Dataprev (CLT)'}
            </button>

            <button
              type="button"
              onClick={handleSimulateClt}
              disabled={busy !== null || !envConfigured}
              style={{
                width: '100%',
                padding: '9px 12px',
                background: '#4338ca',
                color: 'white',
                border: 'none',
                borderRadius: '8px',
                cursor: busy || !envConfigured ? 'not-allowed' : 'pointer',
                fontSize: '12px',
                fontWeight: '700',
                fontFamily: 'inherit',
                opacity: !envConfigured ? 0.6 : 1,
              }}
            >
              {busy === 'clt' ? 'Consultando margem e tabelas…' : '2. Consultar Margem e Tabelas CLT (v6)'}
            </button>

            <button
              type="button"
              onClick={handleSimulateFgts}
              disabled={busy !== null || !envConfigured}
              style={{
                width: '100%',
                padding: '8px 12px',
                background: '#f8fafc',
                color: '#334155',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                cursor: busy || !envConfigured ? 'not-allowed' : 'pointer',
                fontSize: '12px',
                fontWeight: '700',
                fontFamily: 'inherit',
                opacity: !envConfigured ? 0.6 : 1,
              }}
            >
              {busy === 'fgts' ? 'Consultando FGTS…' : 'Consultar Tabelas FGTS'}
            </button>
          </>
        )}

        {/* Tabelas CLT retornadas + Efetivação (Passo 6) */}
        {tables.length > 0 && !operacaoId && (
          <div
            style={{
              marginTop: '4px',
              padding: '10px',
              background: '#f8fafc',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: '700', color: '#0f172a', marginBottom: '6px' }}>
              3. Selecionar Tabela CLT ({tables.length}) e Criar Operação
            </div>
            <select
              value={chosenTable?.id || ''}
              onChange={e => setSelectedTableId(Number(e.target.value))}
              style={{
                width: '100%',
                padding: '7px 8px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                fontSize: '11.5px',
                marginBottom: '6px',
                background: '#fff',
                fontFamily: 'inherit',
              }}
            >
              {tables.map(t => (
                <option key={`${t.id}-${t.prazo}`} value={t.id}>
                  {t.prazo}x de {formatBRL(t.valorParcela)} → Libera {formatBRL(t.valorLiberado)} ({t.taxaJuros}% a.m.)
                </option>
              ))}
            </select>

            <input
              type="text"
              value={chavePix}
              onChange={e => setChavePix(e.target.value)}
              placeholder={`Chave PIX (padrão: CPF ${patientCpf || ''})`}
              style={{
                width: '100%',
                padding: '7px 8px',
                borderRadius: '6px',
                border: '1px solid #cbd5e1',
                fontSize: '11.5px',
                marginBottom: '6px',
                boxSizing: 'border-box',
                fontFamily: 'inherit',
              }}
            />

            {chosenTable && (
              <button
                type="button"
                onClick={() => handleCreateOperation(chosenTable)}
                disabled={busy !== null || !envConfigured}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  background: '#059669',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '6px',
                  fontSize: '12px',
                  fontWeight: '700',
                  cursor: busy ? 'not-allowed' : 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {busy === 'create'
                  ? 'Enviando operação…'
                  : `✓ Criar Operação (${chosenTable.prazo}x ${formatBRL(chosenTable.valorParcela)})`}
              </button>
            )}
          </div>
        )}

        {/* Resultados FGTS */}
        {fgtsSims.length > 0 && !operacaoId && (
          <div
            style={{
              padding: '10px',
              background: '#f0fdf4',
              border: '1px solid #bbf7d0',
              borderRadius: '8px',
              fontSize: '11.5px',
            }}
          >
            <div style={{ fontWeight: '700', color: '#166534', marginBottom: '4px' }}>
              FGTS disponível ({fgtsSims.length} tabela{fgtsSims.length > 1 ? 's' : ''})
            </div>
            {fgtsSims.slice(0, 3).map((s, idx) => (
              <div key={`${s.id}-${idx}`} style={{ color: '#15803d', marginTop: '2px' }}>
                • {s.tabelaNome || `Tabela #${s.id}`}: <strong>{formatBRL(s.valorLiquido)}</strong> líquido ({s.prazo} repasses)
              </div>
            ))}
          </div>
        )}

        {/* Link de formalização (CCB) */}
        {safeSigningUrl && (
          <div
            style={{
              padding: '10px',
              background: '#ecfdf5',
              border: '1px solid #a7f3d0',
              borderRadius: '8px',
            }}
          >
            <div style={{ fontSize: '11px', fontWeight: '700', color: '#065f46', marginBottom: '6px' }}>
              Link de Formalização (Presença Bank)
            </div>
            <div style={{ display: 'flex', gap: '6px' }}>
              <a
                href={safeSigningUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  flex: 1,
                  textAlign: 'center',
                  padding: '6px 8px',
                  background: '#059669',
                  color: 'white',
                  borderRadius: '6px',
                  fontSize: '11px',
                  fontWeight: '700',
                  textDecoration: 'none',
                }}
              >
                Abrir link ↗
              </a>
              <button
                type="button"
                onClick={() => copyText(safeSigningUrl, 'sign')}
                style={{
                  padding: '6px 10px',
                  background: 'white',
                  color: '#065f46',
                  border: '1px solid #a7f3d0',
                  borderRadius: '6px',
                  fontSize: '11px',
                  fontWeight: '700',
                  cursor: 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                {copiedKey === 'sign' ? '✓ Copiado' : 'Copiar'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
