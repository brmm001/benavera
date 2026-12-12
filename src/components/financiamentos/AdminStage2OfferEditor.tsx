'use client';
// src/components/financiamentos/AdminStage2OfferEditor.tsx
// Editor no backoffice para definir Total Liberado + Opções de Parcelamento da Etapa 2

import React, { useState } from 'react';
import {
  generateDefaultInstallmentOptions,
  normalizeStage2Offer,
  parseMoneyInput,
  roundMoney,
  type Stage2CreditOffer,
} from '@/lib/stage2-offer';

interface OfferRowDraft {
  id: string;
  parcelas: string;
  valorParcela: string;
  taxaMensalPct: string;
  destaque: string;
}

interface AdminStage2OfferEditorProps {
  initialOffer?: Stage2CreditOffer | null;
  defaultTotalLiberado: number;
  defaultEntrada?: number;
  stage2Status: string;
  stage2Instruction: string;
  onStage2InstructionChange: (val: string) => void;
  busy?: boolean;
  onReleaseStage2: (offer: Stage2CreditOffer, instruction: string) => Promise<void> | void;
  onUpdateOfferOnly: (offer: Stage2CreditOffer) => Promise<void> | void;
}

function fmtBrl(value: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(value || 0));
}

function formatMoneyForInput(v: number | null | undefined): string {
  if (!v || !Number.isFinite(v) || v <= 0) return '';
  return v.toFixed(2).replace('.', ',');
}

function makeInitialRows(offer: Stage2CreditOffer | null | undefined, totalLiberado: number): OfferRowDraft[] {
  if (offer && offer.opcoesParcelamento.length > 0) {
    return offer.opcoesParcelamento.map((o, idx) => ({
      id: `opt-${idx}-${o.parcelas}`,
      parcelas: String(o.parcelas),
      valorParcela: formatMoneyForInput(o.valorParcela),
      taxaMensalPct: o.taxaMensal ? (o.taxaMensal * 100).toFixed(2).replace('.', ',') : '',
      destaque: o.destaque || '',
    }));
  }
  const generated = generateDefaultInstallmentOptions(totalLiberado > 0 ? totalLiberado : 5000, 2.49, [6, 12, 18, 24]);
  return generated.map((o, idx) => ({
    id: `gen-${idx}-${o.parcelas}`,
    parcelas: String(o.parcelas),
    valorParcela: formatMoneyForInput(o.valorParcela),
    taxaMensalPct: o.taxaMensal ? (o.taxaMensal * 100).toFixed(2).replace('.', ',') : '2,49',
    destaque: o.destaque || '',
  }));
}

export default function AdminStage2OfferEditor({
  initialOffer,
  defaultTotalLiberado,
  defaultEntrada = 0,
  stage2Status,
  stage2Instruction,
  onStage2InstructionChange,
  busy = false,
  onReleaseStage2,
  onUpdateOfferOnly,
}: AdminStage2OfferEditorProps) {
  const initialTotal = initialOffer?.totalLiberado || defaultTotalLiberado || 0;
  const [totalStr, setTotalStr] = useState<string>(() => formatMoneyForInput(initialTotal));
  const [entradaStr, setEntradaStr] = useState<string>(() =>
    formatMoneyForInput(initialOffer?.entradaSugerida ?? (defaultEntrada > 0 ? defaultEntrada : null))
  );
  const [calcRatePct, setCalcRatePct] = useState<string>('2,49');
  const [rows, setRows] = useState<OfferRowDraft[]>(() => makeInitialRows(initialOffer, initialTotal));
  const [observacao, setObservacao] = useState<string>(initialOffer?.observacao || '');
  const [localError, setLocalError] = useState<string | null>(null);

  function handleAutoCalculate() {
    setLocalError(null);
    const total = parseMoneyInput(totalStr);
    if (total <= 0) {
      setLocalError('Informe o Total Liberado (R$) antes de calcular as parcelas.');
      return;
    }
    const rate = Number(calcRatePct.replace(',', '.'));
    const safeRate = Number.isFinite(rate) && rate >= 0 ? rate : 2.49;
    const generated = generateDefaultInstallmentOptions(total, safeRate, [6, 12, 18, 24, 36]);
    setRows(
      generated.map((o, idx) => ({
        id: `calc-${Date.now()}-${idx}`,
        parcelas: String(o.parcelas),
        valorParcela: formatMoneyForInput(o.valorParcela),
        taxaMensalPct: safeRate > 0 ? safeRate.toFixed(2).replace('.', ',') : '',
        destaque: o.destaque || '',
      }))
    );
  }

  function addRow() {
    const lastParcelas = rows.length > 0 ? Number(rows[rows.length - 1].parcelas) || 12 : 6;
    setRows(prev => [
      ...prev,
      {
        id: `row-${Date.now()}-${Math.random()}`,
        parcelas: String(Math.min(120, lastParcelas + 6)),
        valorParcela: '',
        taxaMensalPct: calcRatePct,
        destaque: '',
      },
    ]);
  }

  function updateRow(id: string, patch: Partial<OfferRowDraft>) {
    setRows(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
  }

  function removeRow(id: string) {
    setRows(prev => (prev.length <= 1 ? prev : prev.filter(r => r.id !== id)));
  }

  function buildValidatedOffer(): Stage2CreditOffer | null {
    setLocalError(null);
    const result = normalizeStage2Offer({
      totalLiberado: totalStr,
      entradaSugerida: entradaStr.trim() ? entradaStr : null,
      observacao,
      selectedParcelas: initialOffer?.selectedParcelas ?? null,
      selectedAt: initialOffer?.selectedAt ?? null,
      opcoesParcelamento: rows.map(r => ({
        parcelas: Number(r.parcelas),
        valorParcela: r.valorParcela,
        taxaMensal: r.taxaMensalPct.trim() ? r.taxaMensalPct : null,
        destaque: r.destaque,
      })),
    });
    if (!result.ok) {
      setLocalError(result.error);
      return null;
    }
    return result.data;
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '7px 9px',
    border: '1px solid #cbd5e1',
    borderRadius: '7px',
    fontSize: '12.5px',
    color: '#0f172a',
    background: '#fff',
    boxSizing: 'border-box',
    fontFamily: 'inherit',
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {localError && (
        <div
          style={{
            padding: '8px 10px',
            borderRadius: '8px',
            background: '#fef2f2',
            border: '1px solid #fecaca',
            color: '#991b1b',
            fontSize: '12px',
            fontWeight: 600,
          }}
        >
          {localError}
        </div>
      )}

      {/* Total Liberado + Entrada opcional */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
        <div>
          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#1e1b4b', marginBottom: '4px' }}>
            Total liberado (R$) *
          </label>
          <input
            type="text"
            value={totalStr}
            onChange={e => setTotalStr(e.target.value)}
            placeholder="Ex: 8500,00"
            style={{ ...inputStyle, fontWeight: 700, borderColor: '#818cf8' }}
          />
        </div>
        <div>
          <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
            Entrada (R$ opc.)
          </label>
          <input
            type="text"
            value={entradaStr}
            onChange={e => setEntradaStr(e.target.value)}
            placeholder="0,00"
            style={inputStyle}
          />
        </div>
      </div>

      {/* Calculadora rápida */}
      <div
        style={{
          display: 'flex',
          gap: '6px',
          alignItems: 'flex-end',
          background: '#fff',
          padding: '8px 10px',
          borderRadius: '8px',
          border: '1px solid #c7d2fe',
        }}
      >
        <div style={{ width: '92px' }}>
          <label style={{ display: 'block', fontSize: '10.5px', fontWeight: 700, color: '#4338ca', marginBottom: '3px' }}>
            Taxa % a.m.
          </label>
          <input
            type="text"
            value={calcRatePct}
            onChange={e => setCalcRatePct(e.target.value)}
            placeholder="2,49"
            style={{ ...inputStyle, padding: '6px 8px', fontSize: '12px' }}
          />
        </div>
        <button
          type="button"
          onClick={handleAutoCalculate}
          style={{
            flex: 1,
            padding: '7px 10px',
            background: '#eef2ff',
            color: '#3730a3',
            border: '1px solid #a5b4fc',
            borderRadius: '7px',
            fontSize: '11.5px',
            fontWeight: 700,
            cursor: 'pointer',
            fontFamily: 'inherit',
          }}
        >
          ⚡ Gerar parcelas (6x–36x)
        </button>
      </div>

      {/* Tabela editável de opções de parcelamento */}
      <div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
          <span style={{ fontSize: '11px', fontWeight: 800, color: '#1e1b4b', textTransform: 'uppercase' }}>
            Opções de parcelamento ({rows.length})
          </span>
          <button
            type="button"
            onClick={addRow}
            style={{
              padding: '3px 8px',
              background: '#fff',
              color: '#4338ca',
              border: '1px solid #a5b4fc',
              borderRadius: '6px',
              fontSize: '11px',
              fontWeight: 700,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            + Opção
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          {rows.map(r => {
            const n = Math.round(Number(r.parcelas) || 0);
            const vp = parseMoneyInput(r.valorParcela);
            const totalRow = n > 0 && vp > 0 ? roundMoney(n * vp) : 0;
            return (
              <div
                key={r.id}
                style={{
                  background: '#fff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  padding: '7px',
                }}
              >
                <div style={{ display: 'grid', gridTemplateColumns: '62px 1fr 28px', gap: '6px', alignItems: 'center' }}>
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={r.parcelas}
                    onChange={e => updateRow(r.id, { parcelas: e.target.value })}
                    placeholder="12"
                    title="Número de parcelas"
                    style={{ ...inputStyle, padding: '6px 6px', textAlign: 'center', fontWeight: 700 }}
                  />
                  <input
                    type="text"
                    value={r.valorParcela}
                    onChange={e => updateRow(r.id, { valorParcela: e.target.value })}
                    placeholder="Valor parcela (R$)"
                    title="Valor da parcela (R$)"
                    style={{ ...inputStyle, padding: '6px 8px' }}
                  />
                  <button
                    type="button"
                    onClick={() => removeRow(r.id)}
                    disabled={rows.length <= 1}
                    title="Remover opção"
                    style={{
                      width: '26px',
                      height: '28px',
                      background: rows.length <= 1 ? '#f1f5f9' : '#fef2f2',
                      color: rows.length <= 1 ? '#94a3b8' : '#dc2626',
                      border: '1px solid #fecaca',
                      borderRadius: '6px',
                      cursor: rows.length <= 1 ? 'not-allowed' : 'pointer',
                      fontSize: '12px',
                      fontWeight: 700,
                      padding: 0,
                    }}
                  >
                    ✕
                  </button>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px', fontSize: '10.5px', color: '#64748b' }}>
                  <span>{n > 0 ? `${n}x` : '—'} · Total: <strong>{totalRow > 0 ? fmtBrl(totalRow) : '—'}</strong></span>
                  <input
                    type="text"
                    value={r.taxaMensalPct}
                    onChange={e => updateRow(r.id, { taxaMensalPct: e.target.value })}
                    placeholder="Taxa % opc."
                    style={{
                      width: '74px',
                      padding: '2px 5px',
                      border: '1px solid #e2e8f0',
                      borderRadius: '4px',
                      fontSize: '10.5px',
                      textAlign: 'right',
                      fontFamily: 'inherit',
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Observação da oferta + instrução Etapa 2 */}
      <div>
        <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
          Condições / observação da oferta (opcional)
        </label>
        <input
          type="text"
          value={observacao}
          onChange={e => setObservacao(e.target.value)}
          placeholder="Ex: 1ª parcela para 30 dias · Sujeito à validação dos docs"
          style={inputStyle}
        />
      </div>

      <div>
        <label style={{ display: 'block', fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
          Instrução para clínica/cliente na Etapa 2 (opcional)
        </label>
        <input
          type="text"
          value={stage2Instruction}
          onChange={e => onStage2InstructionChange(e.target.value)}
          placeholder="Ex: Envie RG/CNH e comprovante de residência…"
          style={inputStyle}
        />
      </div>

      {/* Botões de ação */}
      {stage2Status === 'NOT_REQUESTED' ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            const offer = buildValidatedOffer();
            if (!offer) return;
            onReleaseStage2(offer, stage2Instruction);
          }}
          style={{
            width: '100%',
            padding: '10px 12px',
            background: '#059669',
            color: '#fff',
            border: 'none',
            borderRadius: '8px',
            cursor: busy ? 'not-allowed' : 'pointer',
            fontSize: '12.5px',
            fontWeight: 800,
            fontFamily: 'inherit',
            boxShadow: '0 4px 12px rgba(5, 150, 105, 0.28)',
          }}
        >
          ✓ Liberar Etapa 2 com Total Liberado + Parcelas
        </button>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const offer = buildValidatedOffer();
              if (!offer) return;
              onUpdateOfferOnly(offer);
            }}
            style={{
              width: '100%',
              padding: '9px 10px',
              background: '#059669',
              color: '#fff',
              border: 'none',
              borderRadius: '8px',
              cursor: busy ? 'not-allowed' : 'pointer',
              fontSize: '12px',
              fontWeight: 800,
              fontFamily: 'inherit',
            }}
          >
            💾 Salvar oferta (Total Liberado + Parcelas)
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              const offer = buildValidatedOffer();
              if (!offer) return;
              onReleaseStage2(offer, stage2Instruction);
            }}
            style={{
              width: '100%',
              padding: '8px 10px',
              background: '#fff',
              color: '#4338ca',
              border: '1px solid #a5b4fc',
              borderRadius: '8px',
              cursor: busy ? 'not-allowed' : 'pointer',
              fontSize: '11.5px',
              fontWeight: 700,
              fontFamily: 'inherit',
            }}
          >
            {stage2Status === 'PENDING'
              ? '↻ Atualizar oferta e reenviar aviso da Etapa 2'
              : '↺ Atualizar oferta e reabrir Etapa 2 p/ clínica'}
          </button>
        </div>
      )}
    </div>
  );
}
