'use client';
// src/components/painel/AutopilotClient.tsx — Benavera AI, Autopilot (0-4), Kill Switch, Sales Intelligence & Q&A Auditável
import { useEffect, useState } from 'react';
import { Bot, ShieldAlert, Send, Sparkles, Check, X } from 'lucide-react';
import type { DealIntelligence } from '@/lib/sales/intelligence';

interface AutopilotData {
  provider: { provider: string; model: string };
  autonomyLabels: Record<string, { title: string; description: string }>;
  globalSetting: { autonomy_level: number; max_allowed_level: number; kill_switch_active: boolean };
  scoredDeals: DealIntelligence[];
  diagnostics: {
    totalApplications: number;
    totalFinanced: number;
    approvedCount: number;
    approvedVolume: number;
    openRecoveryCount: number;
    openRecoveryValue: number;
    openDealsCount: number;
  };
  logs: Array<{ id: string; agent_key: string; provider: string; model: string; status: string; input_summary: string; output_summary: string; created_at: string }>;
}

const brl = (v: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(Number(v || 0));

export function AutopilotClient() {
  const [data, setData] = useState<AutopilotData | null>(null);
  const [question, setQuestion] = useState('Qual tratamento teve maior volume nos últimos 90 dias?');
  const [qaResult, setQaResult] = useState<{ answer: string; sources: string[]; formula: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function load() {
    const res = await fetch('/api/painel/autopilot', { cache: 'no-store' });
    const d = await res.json();
    if (res.ok) setData(d);
  }
  useEffect(() => { load(); }, []);

  async function updateAutonomy(level: number, killSwitch?: boolean) {
    setErr('');
    const res = await fetch('/api/painel/autopilot', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        module_id: 'global',
        autonomy_level: level,
        ...(killSwitch !== undefined ? { kill_switch_active: killSwitch } : {}),
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Erro ao atualizar governança.');
    else load();
  }

  async function askData(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const res = await fetch('/api/painel/autopilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ask', question }),
      });
      const d = await res.json();
      if (!res.ok) setErr(d.error || 'Erro na consulta.');
      else {
        setQaResult({ answer: d.answer, sources: d.sources || [], formula: d.formula || '' });
        load();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleApproval(logId: string, approve: boolean) {
    await fetch('/api/painel/autopilot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: approve ? 'approve_log' : 'reject_log', log_id: logId }),
    });
    load();
  }

  if (!data) return <div className="bv-page"><div className="bv-card">Carregando Benavera AI & Autopilot…</div></div>;

  const { globalSetting, diagnostics } = data;

  return (
    <div className="bv-page">
      <div className="bv-header">
        <div>
          <h1 className="bv-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Bot size={22} color="#4040ca" /> Benavera AI & Autopilot
          </h1>
          <p className="bv-subtitle">
            Motor agnóstico ({data.provider.provider} / {data.provider.model}) · Governança por níveis 0–4, aprovação humana obrigatória para ações sensíveis e consultas auditáveis.
          </p>
        </div>
        <button
          type="button"
          className={globalSetting.kill_switch_active ? 'bv-btn' : 'bv-btn danger'}
          onClick={() => updateAutonomy(globalSetting.autonomy_level, !globalSetting.kill_switch_active)}
        >
          <ShieldAlert size={15} /> {globalSetting.kill_switch_active ? 'Reativar Agentes' : 'Kill Switch (Parar IA)'}
        </button>
      </div>

      {err && <div className="bv-card" style={{ marginBottom: '14px', background: '#fef2f2', borderColor: '#fecaca', color: '#991b1b', fontSize: '13px', fontWeight: 600 }}>{err}</div>}

      {/* Diagnóstico Real */}
      <div className="bv-grid bv-cols-4" style={{ marginBottom: '20px' }}>
        <div className="bv-card"><div className="bv-label">Volume Financiamento</div><div style={{ fontSize: '20px', fontWeight: 800, color: '#1c1d4c' }}>{brl(diagnostics.totalFinanced)}</div><div style={{ fontSize: '11.5px', color: '#64748b' }}>{diagnostics.totalApplications} solicitações</div></div>
        <div className="bv-card"><div className="bv-label">Aprovado / Contratado</div><div style={{ fontSize: '20px', fontWeight: 800, color: '#059669' }}>{brl(diagnostics.approvedVolume)}</div><div style={{ fontSize: '11.5px', color: '#64748b' }}>{diagnostics.approvedCount} contratos</div></div>
        <div className="bv-card"><div className="bv-label">Orçamentos a Recuperar</div><div style={{ fontSize: '20px', fontWeight: 800, color: '#b45309' }}>{brl(diagnostics.openRecoveryValue)}</div><div style={{ fontSize: '11.5px', color: '#64748b' }}>{diagnostics.openRecoveryCount} pendentes</div></div>
        <div className="bv-card"><div className="bv-label">Autonomia Atual</div><div style={{ fontSize: '20px', fontWeight: 800, color: globalSetting.kill_switch_active ? '#dc2626' : '#4040ca' }}>{globalSetting.kill_switch_active ? 'PARADA' : `Nível ${globalSetting.autonomy_level}`}</div><div style={{ fontSize: '11.5px', color: '#64748b' }}>Teto Admin: Nível {globalSetting.max_allowed_level}</div></div>
      </div>

      {/* Controle de Autonomia 0-4 */}
      <div className="bv-card" style={{ marginBottom: '20px' }}>
        <h3 style={{ margin: '0 0 10px', fontSize: '15px', fontWeight: 800 }}>Nível de Autonomia do Autopilot (0 a 4)</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: '8px' }}>
          {[0, 1, 2, 3, 4].map((lvl) => {
            const meta = data.autonomyLabels[String(lvl)];
            const disabled = lvl > globalSetting.max_allowed_level;
            const active = globalSetting.autonomy_level === lvl && !globalSetting.kill_switch_active;
            return (
              <button
                key={lvl}
                type="button"
                disabled={disabled}
                onClick={() => updateAutonomy(lvl, false)}
                style={{
                  textAlign: 'left',
                  padding: '12px',
                  borderRadius: '10px',
                  border: active ? '2px solid #4040ca' : '1px solid #e2e8f0',
                  background: active ? '#eef2ff' : disabled ? '#f8fafc' : '#fff',
                  opacity: disabled ? 0.55 : 1,
                  cursor: disabled ? 'not-allowed' : 'pointer',
                  fontFamily: 'inherit',
                }}
              >
                <div style={{ fontSize: '12.5px', fontWeight: 800, color: '#1c1d4c' }}>{meta?.title}</div>
                <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '4px' }}>{meta?.description}</div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Consultas Analíticas em Linguagem Natural (Benavera Data) */}
      <div className="bv-card" style={{ marginBottom: '20px' }}>
        <h3 style={{ margin: '0 0 8px', fontSize: '15px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Sparkles size={15} color="#4040ca" /> Pergunte aos seus dados reais (Benavera Data Q&A)
        </h3>
        <form onSubmit={askData} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '10px' }}>
          <input className="bv-input" style={{ flex: 1, minWidth: '260px' }} value={question} onChange={(e) => setQuestion(e.target.value)} />
          <button type="submit" className="bv-btn" disabled={busy}><Send size={14} /> {busy ? 'Consultando…' : 'Consultar'}</button>
        </form>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '12px' }}>
          {[
            'Qual tratamento teve maior volume nos últimos 90 dias?',
            'Qual responsável possui maior taxa de conversão no CRM?',
            'Quanto dinheiro perdi em orçamentos não recuperados?',
          ].map((q) => (
            <button key={q} type="button" className="bv-btn ghost sm" onClick={() => setQuestion(q)}>{q}</button>
          ))}
        </div>
        {qaResult && (
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
            <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '13.5px', color: '#0f172a', lineHeight: 1.6 }}>
              {qaResult.answer}
            </pre>
            <div style={{ marginTop: '10px', paddingTop: '8px', borderTop: '1px solid #e2e8f0', fontSize: '11.5px', color: '#64748b' }}>
              <strong>Fonte autorizada:</strong> {qaResult.sources.join(', ')} · <strong>Cálculo:</strong> {qaResult.formula}
            </div>
          </div>
        )}
      </div>

      {/* Sales Intelligence — Lead Scoring Explicável */}
      <div className="bv-card" style={{ marginBottom: '20px' }}>
        <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 800 }}>Benavera Sales Intelligence — Oportunidades Prioritárias</h3>
        {data.scoredDeals.length === 0 ? (
          <div className="bv-empty">Nenhuma oportunidade no CRM para pontuar ainda.</div>
        ) : (
          <div className="bv-table-wrap">
            <table className="bv-table">
              <thead><tr><th>Paciente</th><th>Score</th><th>Prob. Fechamento</th><th>Confiança</th><th>Próxima Ação Recomendada</th></tr></thead>
              <tbody>
                {data.scoredDeals.map((d) => (
                  <tr key={d.dealId}>
                    <td style={{ fontWeight: 700 }}>{d.patientName}</td>
                    <td><span className="bv-badge" style={{ background: d.leadScore >= 70 ? '#d1fae5' : '#fef3c7', color: d.leadScore >= 70 ? '#047857' : '#92400e' }}>{d.leadScore}/100</span></td>
                    <td style={{ fontWeight: 700 }}>{d.winProbabilityPct}%</td>
                    <td>{d.confidenceLevel}</td>
                    <td style={{ fontSize: '12.5px', color: '#334155' }}>
                      <div>{d.nextBestAction}</div>
                      <div style={{ fontSize: '11px', color: '#64748b' }}>{d.factors.join(' · ')}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Trilha de Auditoria de Execuções de IA */}
      {data.logs.length > 0 && (
        <div className="bv-card">
          <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 800 }}>Trilha de Auditoria de IA</h3>
          <div className="bv-table-wrap">
            <table className="bv-table">
              <thead><tr><th>Data</th><th>Agente / Modelo</th><th>Entrada</th><th>Status</th><th>Ação</th></tr></thead>
              <tbody>
                {data.logs.map((l) => (
                  <tr key={l.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{new Date(l.created_at).toLocaleString('pt-BR')}</td>
                    <td>{l.agent_key} · {l.model}</td>
                    <td style={{ maxWidth: '280px' }}>{l.input_summary}</td>
                    <td><span className="bv-badge" style={{ background: l.status === 'BLOCKED' ? '#fee2e2' : '#eef2ff', color: l.status === 'BLOCKED' ? '#991b1b' : '#4040ca' }}>{l.status}</span></td>
                    <td>
                      {l.status === 'AWAITING_APPROVAL' ? (
                        <div style={{ display: 'flex', gap: '4px' }}>
                          <button type="button" className="bv-btn sm" onClick={() => handleApproval(l.id, true)}><Check size={12} /></button>
                          <button type="button" className="bv-btn danger sm" onClick={() => handleApproval(l.id, false)}><X size={12} /></button>
                        </div>
                      ) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
