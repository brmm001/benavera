'use client';
// src/components/financiamentos/Stage2OfferBanner.tsx
// Exibe o Total Liberado + Opções de Parcelamento já na Etapa 2 (Clínica, Cliente e Admin)

import React from 'react';
import type { Stage2CreditOffer } from '@/lib/stage2-offer';

interface Stage2OfferBannerProps {
  offer: Stage2CreditOffer;
  valorTratamento?: number | null;
  selectable?: boolean;
  selectedParcelas?: number | null;
  onSelectParcelas?: (parcelas: number) => void;
  roleView?: 'clinic' | 'client' | 'admin';
  onEditOffer?: () => void;
}

function fmtBrl(value: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(Number(value || 0));
}

export default function Stage2OfferBanner({
  offer,
  valorTratamento,
  selectable = false,
  selectedParcelas,
  onSelectParcelas,
  roleView = 'client',
  onEditOffer,
}: Stage2OfferBannerProps) {
  const activeSelected =
    selectedParcelas !== undefined ? selectedParcelas : offer.selectedParcelas ?? null;

  const diferencaTratamento =
    valorTratamento && valorTratamento > offer.totalLiberado
      ? Math.max(0, valorTratamento - offer.totalLiberado)
      : 0;

  return (
    <div
      style={{
        background: '#fff',
        borderRadius: '16px',
        border: '2px solid #10b981',
        boxShadow: '0 8px 28px rgba(16, 185, 129, 0.12)',
        overflow: 'hidden',
        marginBottom: '22px',
      }}
    >
      {/* Topo em destaque com o Total Liberado */}
      <div
        style={{
          background: 'linear-gradient(135deg, #065f46 0%, #047857 50%, #059669 100%)',
          color: '#fff',
          padding: '22px 24px',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-start',
            gap: '16px',
            flexWrap: 'wrap',
          }}
        >
          <div>
            <span
              style={{
                display: 'inline-block',
                padding: '3px 10px',
                borderRadius: '20px',
                fontSize: '11px',
                fontWeight: 800,
                background: 'rgba(255,255,255,0.18)',
                color: '#d1fae5',
                letterSpacing: '0.05em',
                marginBottom: '8px',
              }}
            >
              ✓ CRÉDITO PRÉ-APROVADO — ETAPA 2
            </span>
            <h2 style={{ margin: '0 0 4px', fontSize: '18px', fontWeight: 800 }}>
              {roleView === 'client'
                ? 'Crédito liberado para o seu tratamento!'
                : roleView === 'admin'
                  ? 'Oferta liberada para a Etapa 2'
                  : 'Crédito liberado para o paciente!'}
            </h2>
            <p style={{ margin: 0, fontSize: '13px', color: 'rgba(255,255,255,0.85)', lineHeight: 1.5 }}>
              {selectable
                ? 'Confira o valor total liberado e escolha abaixo a opção de parcelamento desejada antes de enviar a Etapa 2.'
                : 'Confira abaixo o valor total liberado e as opções de parcelamento disponibilizadas na Etapa 2.'}
            </p>
          </div>

          <div
            style={{
              background: 'rgba(255,255,255,0.14)',
              border: '1px solid rgba(255,255,255,0.28)',
              borderRadius: '14px',
              padding: '14px 20px',
              minWidth: '200px',
              textAlign: 'right',
            }}
          >
            <div
              style={{
                fontSize: '11px',
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.06em',
                color: '#a7f3d0',
              }}
            >
              Total liberado
            </div>
            <div style={{ fontSize: '28px', fontWeight: 900, letterSpacing: '-0.5px', lineHeight: 1.15, marginTop: '2px' }}>
              {fmtBrl(offer.totalLiberado)}
            </div>
            {offer.entradaSugerida && offer.entradaSugerida > 0 ? (
              <div style={{ fontSize: '11.5px', color: '#d1fae5', marginTop: '4px' }}>
                Entrada informada: {fmtBrl(offer.entradaSugerida)}
              </div>
            ) : diferencaTratamento > 0 ? (
              <div style={{ fontSize: '11.5px', color: '#fef3c7', marginTop: '4px' }}>
                Diferença p/ tratamento: {fmtBrl(diferencaTratamento)}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Opções de parcelamento */}
      <div style={{ padding: '20px 24px' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '10px',
            flexWrap: 'wrap',
            marginBottom: '14px',
          }}
        >
          <div>
            <h3
              style={{
                margin: 0,
                fontSize: '13.5px',
                fontWeight: 800,
                color: '#0f172a',
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
              }}
            >
              💳 Opções de parcelamento ({offer.opcoesParcelamento.length})
            </h3>
            {selectable && (
              <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#64748b' }}>
                Clique na opção preferida para indicar o parcelamento desejado:
              </p>
            )}
          </div>

          {onEditOffer && roleView === 'admin' && (
            <button
              type="button"
              onClick={onEditOffer}
              style={{
                padding: '6px 12px',
                background: '#eef2ff',
                color: '#4338ca',
                border: '1px solid #c7d2fe',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              ✎ Editar oferta
            </button>
          )}
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))',
            gap: '12px',
          }}
        >
          {offer.opcoesParcelamento.map(opt => {
            const isSelected = activeSelected === opt.parcelas;
            const CardTag = selectable ? 'button' : 'div';
            return (
              <CardTag
                key={opt.parcelas}
                {...(selectable
                  ? {
                      type: 'button' as const,
                      onClick: () => onSelectParcelas?.(opt.parcelas),
                    }
                  : {})}
                style={{
                  textAlign: 'left',
                  padding: '15px 16px',
                  borderRadius: '12px',
                  border: `2px solid ${isSelected ? '#059669' : '#e2e8f0'}`,
                  background: isSelected ? '#ecfdf5' : '#f8fafc',
                  cursor: selectable ? 'pointer' : 'default',
                  fontFamily: 'inherit',
                  transition: 'all 0.15s ease',
                  boxShadow: isSelected ? '0 4px 14px rgba(5, 150, 105, 0.18)' : 'none',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 800,
                      color: isSelected ? '#047857' : '#4338ca',
                      textTransform: 'uppercase',
                    }}
                  >
                    {opt.parcelas}x parcelas
                  </span>
                  {isSelected ? (
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 800,
                        color: '#fff',
                        background: '#059669',
                        padding: '2px 7px',
                        borderRadius: '12px',
                      }}
                    >
                      ✓ Selecionada
                    </span>
                  ) : opt.destaque ? (
                    <span
                      style={{
                        fontSize: '10.5px',
                        fontWeight: 700,
                        color: '#4338ca',
                        background: '#e0e7ff',
                        padding: '2px 7px',
                        borderRadius: '12px',
                      }}
                    >
                      {opt.destaque}
                    </span>
                  ) : null}
                </div>

                <div style={{ fontSize: '20px', fontWeight: 900, color: '#0f172a', marginTop: '2px' }}>
                  {fmtBrl(opt.valorParcela)}
                  <span style={{ fontSize: '12px', fontWeight: 600, color: '#64748b' }}>/mês</span>
                </div>

                <div style={{ fontSize: '12px', color: '#475569' }}>
                  Total: <strong>{fmtBrl(opt.valorTotal)}</strong>
                </div>

                {opt.taxaMensal && opt.taxaMensal > 0 ? (
                  <div style={{ fontSize: '11.5px', color: '#64748b' }}>
                    Taxa: {(opt.taxaMensal * 100).toFixed(2).replace('.', ',')}% a.m.
                  </div>
                ) : null}
              </CardTag>
            );
          })}
        </div>

        {offer.observacao && (
          <div
            style={{
              marginTop: '14px',
              padding: '10px 14px',
              borderRadius: '10px',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              fontSize: '12.5px',
              color: '#334155',
              lineHeight: 1.5,
            }}
          >
            <strong>Condições da oferta:</strong> {offer.observacao}
          </div>
        )}

        <p style={{ margin: '12px 0 0', fontSize: '11.5px', color: '#64748b', lineHeight: 1.45 }}>
          Valores sujeitos à conferência final dos dados cadastrais e documentos enviados na Etapa 2.
        </p>
      </div>
    </div>
  );
}
