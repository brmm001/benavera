'use client';
// src/components/financiamentos/ClientFillLinkModal.tsx
// Modal para gerar, copiar e enviar por WhatsApp o link para o cliente preencher o financiamento sozinho

import { useState, useEffect, useCallback } from 'react';
import { CREDIT_MODALITY_OPTIONS, formatPhoneBR } from '@/lib/financing-fields';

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

interface GeneratedLink {
  id: string;
  token: string;
  url: string;
  whatsappUrl: string;
  expiresAt: string;
  mode: 'STAGE1' | 'STAGE2';
}

interface LinkListItem {
  id: string;
  token: string;
  url: string;
  whatsappUrl: string;
  mode: string;
  status: string;
  client_hint_name?: string | null;
  procedimento?: string | null;
  valor_tratamento?: number | null;
  opens_count?: number;
  protocol?: string | null;
  application_id?: string | null;
  expires_at: string;
  created_at: string;
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '9px 12px',
  border: '1.5px solid #e2e8f0',
  borderRadius: '8px',
  fontSize: '13.5px',
  color: '#0f172a',
  background: '#fff',
  outline: 'none',
  boxSizing: 'border-box',
  fontFamily: 'inherit',
};

const labelStyle: React.CSSProperties = {
  display: 'block',
  fontSize: '11.5px',
  fontWeight: 700,
  color: '#334155',
  marginBottom: '5px',
};

function fmtBrl(v: number | string | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));
}

function parseCurrency(formatted: string): number {
  return parseFloat(formatted.replace(/[R$\s.]/g, '').replace(',', '.')) || 0;
}

export default function ClientFillLinkModal({
  open,
  onClose,
  defaultCreditModality = '',
  defaultCategoria = 'odontologia',
  defaultProcedimento = '',
  defaultValor = '',
  defaultEntrada = '',
  defaultClientName = '',
  defaultClientPhone = '',
}: {
  open: boolean;
  onClose: () => void;
  defaultCreditModality?: string;
  defaultCategoria?: string;
  defaultProcedimento?: string;
  defaultValor?: string;
  defaultEntrada?: string;
  defaultClientName?: string;
  defaultClientPhone?: string;
}) {
  const [creditModality, setCreditModality] = useState(defaultCreditModality);
  const [clientName, setClientName] = useState(defaultClientName);
  const [clientPhone, setClientPhone] = useState(defaultClientPhone);
  const [categoria, setCategoria] = useState(defaultCategoria);
  const [procedimento, setProcedimento] = useState(defaultProcedimento);
  const [valorStr, setValorStr] = useState(defaultValor);
  const [entradaStr, setEntradaStr] = useState(defaultEntrada);
  const [note, setNote] = useState('');
  const [expiresInDays, setExpiresInDays] = useState('7');

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<GeneratedLink | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [recentLinks, setRecentLinks] = useState<LinkListItem[]>([]);

  const loadRecent = useCallback(async () => {
    try {
      const res = await fetch('/api/applications/client-link', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setRecentLinks(data.links || []);
    } catch {
      // silencioso
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setCreditModality(defaultCreditModality || '');
    setClientName(defaultClientName);
    setClientPhone(defaultClientPhone);
    setCategoria(defaultCategoria || 'odontologia');
    setProcedimento(defaultProcedimento);
    setValorStr(defaultValor);
    setEntradaStr(defaultEntrada);
    setError(null);
    loadRecent();
  }, [open, defaultCreditModality, defaultCategoria, defaultProcedimento, defaultValor, defaultEntrada, defaultClientName, defaultClientPhone, loadRecent]);

  if (!open) return null;

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    try {
      const res = await fetch('/api/applications/client-link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'STAGE1',
          creditModality: creditModality || undefined,
          clientName: clientName.trim() || undefined,
          clientPhone: clientPhone.trim() || undefined,
          categoria,
          procedimento: procedimento.trim() || undefined,
          valorTratamento: parseCurrency(valorStr) || undefined,
          entrada: parseCurrency(entradaStr) || 0,
          note: note.trim() || undefined,
          expiresInDays: Number(expiresInDays) || 7,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setError(data.error || 'Erro ao gerar link.');
        return;
      }
      setGenerated(data);
      await loadRecent();
    } catch {
      setError('Erro de conexão ao gerar o link.');
    } finally {
      setGenerating(false);
    }
  }

  async function handleCopy(url: string, key: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(key);
      setTimeout(() => setCopiedId(null), 2200);
    } catch {
      // fallback ignorado
    }
  }

  async function handleRevoke(id: string) {
    await fetch('/api/applications/client-link', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    await loadRecent();
  }

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        background: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        zIndex: 100,
      }}
      onClick={onClose}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: '#fff',
          borderRadius: '18px',
          maxWidth: '680px',
          width: '100%',
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: '28px',
          boxShadow: '0 24px 64px rgba(15,23,42,0.22)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px', marginBottom: '18px' }}>
          <div>
            <span style={{ display: 'inline-block', padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 800, background: '#eef2ff', color: '#4338ca', marginBottom: '6px' }}>
              AUTOPREENCHIMENTO DO CLIENTE
            </span>
            <h2 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#1c1d4c' }}>
              Enviar link para o cliente preencher o financiamento
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#64748b' }}>
              O cliente abre o link no celular (sem precisar de login), preenche toda a ficha e o pedido cai direto no seu painel.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{ background: '#f1f5f9', border: 'none', borderRadius: '8px', width: 32, height: 32, cursor: 'pointer', fontSize: '18px', color: '#475569' }}
          >
            ×
          </button>
        </div>

        {error && (
          <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '10px 14px', color: '#991b1b', fontSize: '13px', marginBottom: '16px', fontWeight: 600 }}>
            {error}
          </div>
        )}

        {/* Link gerado com sucesso */}
        {generated && (
          <div style={{ background: '#ecfdf5', border: '1.5px solid #a7f3d0', borderRadius: '12px', padding: '16px', marginBottom: '20px' }}>
            <p style={{ margin: '0 0 8px', fontSize: '13.5px', fontWeight: 800, color: '#065f46' }}>
              ✓ Link seguro gerado com sucesso!
            </p>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '12px' }}>
              <input
                type="text"
                readOnly
                value={generated.url}
                style={{ ...inputStyle, flex: 1, fontSize: '12.5px', fontFamily: 'monospace', background: '#fff' }}
              />
              <button
                type="button"
                onClick={() => handleCopy(generated.url, 'main')}
                style={{ padding: '9px 14px', background: copiedId === 'main' ? '#059669' : '#4f46e5', color: '#fff', border: 'none', borderRadius: '8px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', fontFamily: 'inherit' }}
              >
                {copiedId === 'main' ? '✓ Copiado!' : '📋 Copiar link'}
              </button>
            </div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              <a
                href={generated.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{ padding: '9px 14px', background: '#25D366', color: '#fff', borderRadius: '8px', fontSize: '12.5px', fontWeight: 700, textDecoration: 'none' }}
              >
                📱 Enviar no WhatsApp
              </a>
              <a
                href={generated.url}
                target="_blank"
                rel="noopener noreferrer"
                style={{ padding: '9px 14px', background: '#fff', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '12.5px', fontWeight: 700, textDecoration: 'none' }}
              >
                ↗ Abrir formulário
              </a>
            </div>
          </div>
        )}

        {/* Formulário para gerar link */}
        <form onSubmit={handleGenerate} style={{ marginBottom: '22px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px', marginBottom: '12px' }}>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={labelStyle}>Modalidade de crédito (opcional)</label>
              <select value={creditModality} onChange={e => setCreditModality(e.target.value)} style={inputStyle}>
                <option value="">Deixar o cliente escolher ao abrir o link</option>
                {CREDIT_MODALITY_OPTIONS.map(m => (
                  <option key={m.value} value={m.value}>
                    {m.icon} {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Nome do cliente (opcional)</label>
              <input type="text" placeholder="Ex: Maria Silva" value={clientName} onChange={e => setClientName(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>WhatsApp do cliente (opcional)</label>
              <input type="tel" placeholder="(00) 00000-0000" value={clientPhone} onChange={e => setClientPhone(formatPhoneBR(e.target.value))} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Categoria</label>
              <select value={categoria} onChange={e => setCategoria(e.target.value)} style={inputStyle}>
                {CATEGORIAS.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle}>Procedimento (opcional)</label>
              <input type="text" placeholder="Ex: Implante dentário" value={procedimento} onChange={e => setProcedimento(e.target.value)} style={inputStyle} />
            </div>
            <div>
              <label style={labelStyle}>Valor do tratamento (opcional)</label>
              <input
                type="text"
                placeholder="Deixe vazio p/ cliente informar"
                value={valorStr}
                onChange={e => {
                  const digits = e.target.value.replace(/\D/g, '');
                  if (!digits) { setValorStr(''); return; }
                  setValorStr(fmtBrl(parseInt(digits, 10) / 100));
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
            <div>
              <label style={labelStyle}>Validade do link</label>
              <select value={expiresInDays} onChange={e => setExpiresInDays(e.target.value)} style={inputStyle}>
                <option value="3">3 dias</option>
                <option value="7">7 dias (recomendado)</option>
                <option value="15">15 dias</option>
                <option value="30">30 dias</option>
              </select>
            </div>
            <div>
              <label style={labelStyle}>Recado para o cliente (opcional)</label>
              <input type="text" placeholder="Ex: Preencha com calma e nos avise" value={note} onChange={e => setNote(e.target.value)} style={inputStyle} />
            </div>
          </div>

          <button
            type="submit"
            disabled={generating}
            style={{
              width: '100%',
              padding: '12px',
              background: generating ? '#94a3b8' : 'linear-gradient(135deg, #6370f1, #4040ca)',
              color: '#fff',
              border: 'none',
              borderRadius: '10px',
              fontSize: '14px',
              fontWeight: 700,
              cursor: generating ? 'not-allowed' : 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {generating ? 'Gerando link…' : '🔗 Gerar link para o cliente preencher'}
          </button>
        </form>

        {/* Histórico recente de links */}
        {recentLinks.length > 0 && (
          <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
            <h3 style={{ margin: '0 0 10px', fontSize: '12.5px', fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Links recentes ({recentLinks.length})
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {recentLinks.slice(0, 8).map(item => {
                const isOpen = item.status === 'OPEN';
                return (
                  <div key={item.id} style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px 12px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <div style={{ minWidth: '180px', flex: 1 }}>
                      <div style={{ fontSize: '13px', fontWeight: 700, color: '#1c1d4c' }}>
                        {item.client_hint_name || item.procedimento || 'Link de financiamento'}
                        <span style={{ marginLeft: '6px', fontSize: '11px', fontWeight: 700, padding: '2px 7px', borderRadius: '12px', background: item.status === 'SUBMITTED' ? '#ecfdf5' : isOpen ? '#eef2ff' : '#f1f5f9', color: item.status === 'SUBMITTED' ? '#047857' : isOpen ? '#4338ca' : '#64748b' }}>
                          {item.status === 'SUBMITTED' ? '✓ Preenchido' : isOpen ? 'Aberto' : item.status === 'REVOKED' ? 'Cancelado' : 'Expirado'}
                        </span>
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                        {item.mode === 'STAGE2' ? 'Etapa 2' : 'Etapa 1'}
                        {item.valor_tratamento ? ` · ${fmtBrl(item.valor_tratamento)}` : ''}
                        {item.protocol ? ` · ${item.protocol}` : ''}
                        {` · ${item.opens_count || 0} abertura(s)`}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      {isOpen && (
                        <>
                          <button
                            type="button"
                            onClick={() => handleCopy(item.url, item.id)}
                            style={{ padding: '5px 10px', background: copiedId === item.id ? '#059669' : '#fff', color: copiedId === item.id ? '#fff' : '#4338ca', border: '1px solid #c7d2fe', borderRadius: '6px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
                          >
                            {copiedId === item.id ? '✓ Copiado' : 'Copiar'}
                          </button>
                          <a
                            href={item.whatsappUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ padding: '5px 10px', background: '#25D366', color: '#fff', borderRadius: '6px', fontSize: '11.5px', fontWeight: 700, textDecoration: 'none' }}
                          >
                            WhatsApp
                          </a>
                          <button
                            type="button"
                            onClick={() => handleRevoke(item.id)}
                            style={{ padding: '5px 8px', background: 'none', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '6px', fontSize: '11.5px', fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}
                          >
                            Revogar
                          </button>
                        </>
                      )}
                      {item.application_id && (
                        <a
                          href={`/financiamentos/${item.application_id}`}
                          style={{ padding: '5px 10px', background: '#eef2ff', color: '#4338ca', borderRadius: '6px', fontSize: '11.5px', fontWeight: 700, textDecoration: 'none' }}
                        >
                          Ver pedido →
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
