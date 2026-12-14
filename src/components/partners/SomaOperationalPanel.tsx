'use client';

import React, { useState } from 'react';
import { getSomaJornadaStatusMeta, getSomaPropostaStatusMeta } from '@/lib/partners/soma-catalogs';

interface SomaSimItem {
  simId: string;
  simBancarizadora: string;
  simValorLiquido: number;
  simValorParcela: number;
  simPrazo: number;
  simTaxaMensal?: number;
}

interface SomaEtapaItem {
  ordem: number;
  banca: string;
  status: string;
  margem: number | null;
  mensagem: string | null;
}

interface SomaOperationalPanelProps {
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
    resposta?: Record<string, unknown> | null;
  } | null;
  signingUrl?: string | null;
  onUpdated: () => Promise<void>;
}

function formatBRL(v: number | null | undefined): string {
  return Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export default function SomaOperationalPanel({
  applicationId,
  patientName,
  patientPhone,
  patientCpf,
  envConfigured,
  attempt,
  signingUrl,
  onUpdated,
}: SomaOperationalPanelProps) {
  const [busy, setBusy] = useState<'start' | 'refresh' | 'sim' | 'next' | 'propose' | 'sync' | 'cancel' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<'aceite' | 'sign' | null>(null);
  const [chavePix, setChavePix] = useState('');
  const [selectedSimId, setSelectedSimId] = useState<string>('');
  const [parcelasInput, setParcelasInput] = useState<string>('');

  const resposta = (attempt?.resposta && typeof attempt.resposta === 'object' ? attempt.resposta : {}) as Record<
    string,
    any
  >;

  const jornada = resposta.jornada && typeof resposta.jornada === 'object' ? resposta.jornada : null;
  const jornadaId: string | null =
    (typeof resposta.jornadaId === 'string' && resposta.jornadaId) ||
    (attempt?.external_id ? String(attempt.external_id) : null);

  const linkAceite: string | null =
    typeof jornada?.linkAceite === 'string' && jornada.linkAceite.startsWith('https://')
      ? jornada.linkAceite
      : null;

  const etapas: SomaEtapaItem[] = Array.isArray(jornada?.etapas) ? jornada.etapas : [];
  const simulacoes: SomaSimItem[] = Array.isArray(jornada?.simulacoes) ? jornada.simulacoes : [];
  const acoes: string[] = Array.isArray(jornada?.acoes) ? jornada.acoes : [];

  const proId = attempt?.external_transaction_id ? String(attempt.external_transaction_id) : null;
  const propostaObj = resposta.proposta && typeof resposta.proposta === 'object' ? resposta.proposta : null;

  const rawSigningUrl =
    signingUrl ||
    (typeof propostaObj?.proLinkAssinatura === 'string' ? propostaObj.proLinkAssinatura : null) ||
    null;
  const safeSigningUrl = rawSigningUrl && rawSigningUrl.startsWith('https://') ? rawSigningUrl : null;

  const statusMeta = proId
    ? getSomaPropostaStatusMeta(attempt?.external_status || propostaObj?.proStatusNome, {
        proIntegradaEm: propostaObj?.proIntegradaEm,
        proCanceladaEm: propostaObj?.proCanceladaEm,
      })
    : jornada
      ? getSomaJornadaStatusMeta(Number(jornada.statusId || 0), jornada.statusNome)
      : null;

  const badgeColors =
    statusMeta?.tone === 'success'
      ? { bg: '#dcfce7', color: '#047857' }
      : statusMeta?.tone === 'danger'
        ? { bg: '#fee2e2', color: '#b91c1c' }
        : statusMeta?.tone === 'warning'
          ? { bg: '#fef3c7', color: '#92400e' }
          : { bg: '#e0f2fe', color: '#0369a1' };

  async function callAction(actionName: string, payload: Record<string, unknown> = {}) {
    const res = await fetch(`/api/applications/${applicationId}/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: actionName, ...payload }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.success === false) {
      throw new Error(json.error || 'Erro ao executar operação na Soma BP2.');
    }
    return json;
  }

  async function runOp(
    kind: NonNullable<typeof busy>,
    actionName: string,
    payload: Record<string, unknown> = {}
  ) {
    setBusy(kind);
    setFeedback(null);
    try {
      const res = await callAction(actionName, payload);
      setFeedback({ type: 'ok', text: res.message || 'Operação concluída na Soma BP2.' });
      await onUpdated();
    } catch (err: unknown) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Erro na Soma BP2.' });
    } finally {
      setBusy(null);
    }
  }

  async function copyText(text: string, key: 'aceite' | 'sign') {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  }

  const phoneDigits = String(patientPhone || '').replace(/\D/g, '');
  const whatsPhone =
    phoneDigits.length >= 10 ? (phoneDigits.startsWith('55') ? phoneDigits : `55${phoneDigits}`) : '';
  const aceiteWhatsappUrl = linkAceite
    ? `https://wa.me/${whatsPhone}?text=${encodeURIComponent(
        `Olá ${patientName || ''}! Para consultar sua margem CLT e liberar sua proposta de crédito, por favor autorize a consulta clicando no link abaixo:\n\n${linkAceite}`
      )}`
    : null;

  const chosenSim = simulacoes.find(s => s.simId === selectedSimId) || simulacoes[0] || null;
  const canSimulate = Boolean(jornada?.bancaElegivel) && (acoes.length === 0 || acoes.includes('SIMULAR'));
  const canExploreNext = acoes.includes('EXPLORAR_PROXIMA_BANCA');

  return (
    <div
      style={{
        background: '#ffffff',
        borderRadius: '14px',
        padding: '18px',
        border: '1.5px solid #bae6fd',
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
        <span style={{ fontSize: '13px', fontWeight: '800', color: '#0c4a6e' }}>
          🔷 Soma BP2 (Multi-Banca CLT)
        </span>
        {statusMeta ? (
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
            {statusMeta.label}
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
            {envConfigured ? 'API pronta' : 'Chaves pendentes'}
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
          Integração pronta no código! Configure <code>SOMA_CLIENT_ID</code> e{' '}
          <code>SOMA_CLIENT_SECRET</code> na Vercel e ative em <strong>Admin → Parceiros</strong>.
        </div>
      )}

      {statusMeta && (
        <p style={{ margin: '0 0 8px', fontSize: '12px', color: '#475569', lineHeight: 1.4 }}>
          {statusMeta.description}
        </p>
      )}

      {(jornadaId || proId) && (
        <div
          style={{
            fontSize: '11px',
            color: '#64748b',
            fontFamily: 'monospace',
            marginBottom: '10px',
            wordBreak: 'break-all',
          }}
        >
          {proId ? `Proposta: ${proId.slice(0, 18)}…` : `Jornada: ${jornadaId?.slice(0, 18)}…`}
          {jornada?.bancaElegivel ? ` · Banca: ${jornada.bancaElegivel}` : ''}
        </div>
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

      {/* Link de aceite da Consulta Unificada */}
      {linkAceite && !proId && (
        <div
          style={{
            padding: '10px',
            background: '#f0f9ff',
            border: '1px solid #bae6fd',
            borderRadius: '8px',
            marginBottom: '10px',
          }}
        >
          <div style={{ fontSize: '11px', fontWeight: '700', color: '#0369a1', marginBottom: '4px' }}>
            Link de Aceite (expira em 24h)
          </div>
          <div
            style={{
              fontSize: '11px',
              fontFamily: 'monospace',
              color: '#0284c7',
              wordBreak: 'break-all',
              marginBottom: '6px',
            }}
          >
            {linkAceite}
          </div>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              type="button"
              onClick={() => copyText(linkAceite, 'aceite')}
              style={{
                flex: 1,
                padding: '6px 8px',
                background: '#0284c7',
                color: '#fff',
                border: 'none',
                borderRadius: '6px',
                fontSize: '11px',
                fontWeight: '700',
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {copiedKey === 'aceite' ? '✓ Copiado' : 'Copiar link'}
            </button>
            {aceiteWhatsappUrl && (
              <a
                href={aceiteWhatsappUrl}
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

      {/* Cascata de Bancarizadoras & Margem */}
      {(jornada?.margemDisponivel || etapas.length > 0) && (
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
          {jornada?.margemDisponivel != null && (
            <div style={{ marginBottom: etapas.length > 0 ? '6px' : 0, color: '#0f172a' }}>
              Margem aprovada ({jornada.bancaElegivel || 'Banca'}):{' '}
              <strong style={{ color: '#059669' }}>{formatBRL(jornada.margemDisponivel)}</strong>
            </div>
          )}
          {etapas.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
              {etapas.map((et, idx) => (
                <span
                  key={`${et.banca}-${idx}`}
                  title={et.mensagem || et.status}
                  style={{
                    fontSize: '10.5px',
                    fontWeight: '700',
                    padding: '2px 6px',
                    borderRadius: '5px',
                    background:
                      et.status === 'ELEGIVEL' || et.status === 'PROPOSTA_PAGA'
                        ? '#dcfce7'
                        : et.status === 'NAO_ELEGIVEL' || et.status === 'ERRO'
                          ? '#fee2e2'
                          : '#e2e8f0',
                    color:
                      et.status === 'ELEGIVEL' || et.status === 'PROPOSTA_PAGA'
                        ? '#047857'
                        : et.status === 'NAO_ELEGIVEL' || et.status === 'ERRO'
                          ? '#b91c1c'
                          : '#475569',
                  }}
                >
                  {et.banca}: {et.status}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Ações principais */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {proId ? (
          <>
            <button
              type="button"
              onClick={() => runOp('sync', 'soma_sync_status')}
              disabled={busy !== null || !envConfigured}
              style={{
                width: '100%',
                padding: '9px 12px',
                background: '#0284c7',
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
              {busy === 'sync' ? 'Sincronizando…' : '🔄 Sincronizar proposta Soma'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm('Cancelar esta proposta na Soma BP2?')) {
                  runOp('cancel', 'soma_cancel_proposal');
                }
              }}
              disabled={busy !== null || !envConfigured}
              style={{
                width: '100%',
                padding: '7px 10px',
                background: '#fef2f2',
                color: '#b91c1c',
                border: '1px solid #fecaca',
                borderRadius: '8px',
                cursor: busy || !envConfigured ? 'not-allowed' : 'pointer',
                fontSize: '11.5px',
                fontWeight: '700',
                fontFamily: 'inherit',
              }}
            >
              {busy === 'cancel' ? 'Cancelando…' : 'Cancelar proposta na Soma'}
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => runOp('start', 'soma_start_journey')}
              disabled={busy !== null || !envConfigured}
              style={{
                width: '100%',
                padding: '9px 12px',
                background: '#0284c7',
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
              {busy === 'start'
                ? 'Iniciando Consulta Unificada…'
                : jornadaId
                  ? '↺ Reconsultar / Reabrir Jornada Soma'
                  : '1. Iniciar Consulta Unificada (4 bancas)'}
            </button>

            {jornadaId && (
              <button
                type="button"
                onClick={() => runOp('refresh', 'soma_refresh_journey')}
                disabled={busy !== null || !envConfigured}
                style={{
                  width: '100%',
                  padding: '8px 12px',
                  background: '#f0f9ff',
                  color: '#0369a1',
                  border: '1px solid #bae6fd',
                  borderRadius: '8px',
                  cursor: busy || !envConfigured ? 'not-allowed' : 'pointer',
                  fontSize: '12px',
                  fontWeight: '700',
                  fontFamily: 'inherit',
                }}
              >
                {busy === 'refresh' ? 'Consultando jornada…' : '🔄 Atualizar retorno da jornada'}
              </button>
            )}

            {canSimulate && (
              <div style={{ display: 'flex', gap: '6px' }}>
                <input
                  type="number"
                  min={1}
                  max={84}
                  value={parcelasInput}
                  onChange={e => setParcelasInput(e.target.value)}
                  placeholder="Prazo (auto)"
                  style={{
                    width: '92px',
                    padding: '8px',
                    borderRadius: '8px',
                    border: '1px solid #cbd5e1',
                    fontSize: '12px',
                    boxSizing: 'border-box',
                    fontFamily: 'inherit',
                  }}
                />
                <button
                  type="button"
                  onClick={() =>
                    runOp('sim', 'soma_simulate', {
                      bancarizadora: jornada?.bancaElegivel,
                      tipoCalculo: 'VALOR_PARCELA',
                      parcelas: parcelasInput ? Number(parcelasInput) : undefined,
                    })
                  }
                  disabled={busy !== null || !envConfigured}
                  style={{
                    flex: 1,
                    padding: '8px 10px',
                    background: '#0f172a',
                    color: 'white',
                    border: 'none',
                    borderRadius: '8px',
                    cursor: busy || !envConfigured ? 'not-allowed' : 'pointer',
                    fontSize: '12px',
                    fontWeight: '700',
                    fontFamily: 'inherit',
                  }}
                >
                  {busy === 'sim' ? 'Simulando…' : `2. Simular (${jornada?.bancaElegivel})`}
                </button>
              </div>
            )}

            {canExploreNext && (
              <button
                type="button"
                onClick={() => runOp('next', 'soma_next_bank')}
                disabled={busy !== null || !envConfigured}
                style={{
                  width: '100%',
                  padding: '8px 10px',
                  background: '#f8fafc',
                  color: '#334155',
                  border: '1px solid #cbd5e1',
                  borderRadius: '8px',
                  cursor: busy || !envConfigured ? 'not-allowed' : 'pointer',
                  fontSize: '11.5px',
                  fontWeight: '700',
                  fontFamily: 'inherit',
                }}
              >
                {busy === 'next' ? 'Consultando próxima banca…' : '→ Explorar próxima bancarizadora'}
              </button>
            )}
          </>
        )}

        {/* Simulações disponíveis + Efetivar Proposta */}
        {simulacoes.length > 0 && !proId && (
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
              3. Selecionar Simulação ({simulacoes.length}) e Gerar Proposta
            </div>
            <select
              value={chosenSim?.simId || ''}
              onChange={e => setSelectedSimId(e.target.value)}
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
              {simulacoes.map(s => (
                <option key={s.simId} value={s.simId}>
                  [{s.simBancarizadora}] {s.simPrazo}x de {formatBRL(s.simValorParcela)} → Libera{' '}
                  {formatBRL(s.simValorLiquido)}
                  {s.simTaxaMensal ? ` (${s.simTaxaMensal}% a.m.)` : ''}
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

            {chosenSim && (
              <button
                type="button"
                onClick={() =>
                  runOp('propose', 'soma_create_proposal', {
                    simulacaoId: chosenSim.simId,
                    bancarizadora: chosenSim.simBancarizadora,
                    chavePix: chavePix.trim() || undefined,
                  })
                }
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
                {busy === 'propose'
                  ? 'Cadastrando proposta…'
                  : `✓ Gerar Proposta (${chosenSim.simBancarizadora})`}
              </button>
            )}
          </div>
        )}

        {/* Link de assinatura da proposta */}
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
              Link de Assinatura (Soma BP2)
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
