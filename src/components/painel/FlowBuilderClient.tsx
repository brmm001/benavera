'use client';
// src/components/painel/FlowBuilderClient.tsx — Construtor Visual + Compilador NL-to-Flow + Simulador Dry-Run
import { useEffect, useState } from 'react';
import { Workflow, Sparkles, Play, Plus, Trash2, CheckCircle2, PauseCircle } from 'lucide-react';
import type { FlowEdge, FlowGraph, FlowNode, FlowStepResult } from '@/lib/flow/engine';

interface FlowRecord {
  id: string;
  name: string;
  description: string | null;
  trigger_type: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  version: number;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED';
  updated_at: string;
}

interface FlowRunRecord {
  id: string;
  flow_name: string;
  mode: 'DRY_RUN' | 'LIVE';
  status: string;
  steps_log: FlowStepResult[];
  started_at: string;
}

const NODE_COLORS: Record<string, { bg: string; color: string; tag: string }> = {
  trigger: { bg: '#eef2ff', color: '#4040ca', tag: 'GATILHO' },
  wait: { bg: '#fef3c7', color: '#92400e', tag: 'ESPERA' },
  condition: { bg: '#f3e8ff', color: '#6b21a8', tag: 'CONDIÇÃO' },
  send_message: { bg: '#dcfce7', color: '#047857', tag: 'MENSAGEM' },
  offer_financing: { bg: '#ccfbf1', color: '#0f766e', tag: 'FINANCIAMENTO' },
  create_task: { bg: '#e0f2fe', color: '#0369a1', tag: 'TAREFA' },
  human_approval: { bg: '#fee2e2', color: '#b91c1c', tag: 'APROVAÇÃO' },
  http_request: { bg: '#f1f5f9', color: '#334155', tag: 'HTTP' },
};

export function FlowBuilderClient() {
  const [flows, setFlows] = useState<FlowRecord[]>([]);
  const [runs, setRuns] = useState<FlowRunRecord[]>([]);
  const [templates, setTemplates] = useState<FlowGraph[]>([]);
  const [nlPrompt, setNlPrompt] = useState(
    'Quando um paciente receber um orçamento e não responder em 48 horas, envie uma mensagem personalizada. Caso o motivo seja financeiro, apresente as opções de financiamento autorizadas. Se não responder em cinco dias, crie uma tarefa para a recepcionista.'
  );
  const [draft, setDraft] = useState<FlowGraph | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [simResult, setSimResult] = useState<FlowStepResult[] | null>(null);

  async function load() {
    const res = await fetch('/api/painel/flow', { cache: 'no-store' });
    const d = await res.json();
    if (res.ok) {
      setFlows(d.flows || []);
      setRuns(d.runs || []);
      setTemplates(d.templates || []);
    }
  }
  useEffect(() => { load(); }, []);

  async function compileFromPrompt() {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/painel/flow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'compile_nl', prompt: nlPrompt }),
      });
      const d = await res.json();
      if (!res.ok) setFeedback({ kind: 'err', text: d.error || 'Erro ao gerar fluxo.' });
      else {
        setDraft(d.graph);
        setFeedback({ kind: 'ok', text: `Fluxo compilado com ${d.graph.nodes.length} blocos validados. Revise e salve abaixo.` });
      }
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    if (!draft) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/painel/flow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create',
          name: draft.name,
          description: draft.description,
          trigger_type: draft.triggerType,
          nodes: draft.nodes,
          edges: draft.edges,
          status: 'DRAFT',
        }),
      });
      const d = await res.json();
      if (!res.ok) setFeedback({ kind: 'err', text: d.error || 'Erro ao salvar fluxo.' });
      else {
        setDraft(null);
        setFeedback({ kind: 'ok', text: `Fluxo "${d.flow.name}" salvo (v1).` });
        load();
      }
    } finally {
      setBusy(false);
    }
  }

  async function runFlow(flowId: string, mode: 'DRY_RUN' | 'LIVE') {
    setBusy(true);
    setFeedback(null);
    setSimResult(null);
    try {
      const res = await fetch('/api/painel/flow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'run',
          flow_id: flowId,
          mode,
          payload: {
            patient: { name: 'Paciente Exemplo', phone: '11999990000' },
            deal: { procedimento: 'Implante Dentário', valor: 6500, objection: 'financeiro' },
          },
        }),
      });
      const d = await res.json();
      if (!res.ok) setFeedback({ kind: 'err', text: d.error || 'Falha ao executar fluxo.' });
      else {
        setSimResult(d.report?.steps || []);
        setFeedback({
          kind: 'ok',
          text: mode === 'DRY_RUN'
            ? `Simulação concluída (${d.report?.status}) com ${d.report?.steps?.length || 0} passos auditados.`
            : `Execução LIVE registrada (${d.report?.status}).`,
        });
        load();
      }
    } finally {
      setBusy(false);
    }
  }

  async function toggleStatus(f: FlowRecord) {
    const next = f.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    const res = await fetch('/api/painel/flow', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: f.id, status: next }),
    });
    if (res.ok) load();
  }

  async function moveFlowToTrash(id: string) {
    if (!confirm('Mover este fluxo para a lixeira recuperável (90 dias)?')) return;
    const res = await fetch(`/api/painel/flow?id=${id}`, { method: 'DELETE' });
    if (res.ok) {
      setFeedback({ kind: 'ok', text: 'Fluxo movido para a lixeira com segurança.' });
      load();
    }
  }

  return (
    <div className="bv-page">
      <div className="bv-header">
        <div>
          <h1 className="bv-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Workflow size={22} color="#4040ca" /> Benavera Flow
          </h1>
          <p className="bv-subtitle">
            Motor proprietário de automações visuais, simulação segura (Dry-Run), versionamento e geração por linguagem natural.
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className="bv-card"
          style={{
            marginBottom: '16px',
            background: feedback.kind === 'ok' ? '#ecfdf5' : '#fef2f2',
            borderColor: feedback.kind === 'ok' ? '#a7f3d0' : '#fecaca',
            color: feedback.kind === 'ok' ? '#065f46' : '#991b1b',
            fontSize: '13px',
            fontWeight: 600,
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* Gerador por Linguagem Natural */}
      <div className="bv-card" style={{ marginBottom: '20px' }}>
        <h3 style={{ margin: '0 0 8px', fontSize: '15px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Sparkles size={16} color="#4040ca" /> Criar automação por linguagem natural
        </h3>
        <textarea
          className="bv-input"
          rows={3}
          value={nlPrompt}
          onChange={(e) => setNlPrompt(e.target.value)}
          placeholder="Descreva o gatilho, esperas, condições e ações desejadas…"
          style={{ width: '100%', marginBottom: '10px', fontFamily: 'inherit' }}
        />
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button type="button" className="bv-btn" disabled={busy} onClick={compileFromPrompt}>
            <Sparkles size={14} /> {busy ? 'Compilando…' : 'Gerar fluxo visual'}
          </button>
          {templates.map((tpl, idx) => (
            <button key={idx} type="button" className="bv-btn ghost sm" onClick={() => setDraft(tpl)}>
              <Plus size={13} /> Template: {tpl.name.slice(0, 34)}
            </button>
          ))}
        </div>

        {draft && (
          <div style={{ marginTop: '16px', padding: '16px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' }}>
              <input
                className="bv-input"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                style={{ flex: 1, minWidth: '240px', fontWeight: 700 }}
              />
              <div style={{ display: 'flex', gap: '8px' }}>
                <button type="button" className="bv-btn" disabled={busy} onClick={saveDraft}>Salvar fluxo</button>
                <button type="button" className="bv-btn ghost sm" onClick={() => setDraft(null)}>Descartar</button>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {draft.nodes.map((node, idx) => {
                const style = NODE_COLORS[node.type] || { bg: '#f1f5f9', color: '#334155', tag: node.type.toUpperCase() };
                return (
                  <div key={node.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', background: '#fff', padding: '10px 14px', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                    <span style={{ fontSize: '11px', fontWeight: 800, padding: '3px 8px', borderRadius: '99px', background: style.bg, color: style.color }}>
                      {idx + 1}. {style.tag}
                    </span>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '13.5px', fontWeight: 700, color: '#1c1d4c' }}>{node.label}</div>
                      <div style={{ fontSize: '11.5px', color: '#64748b' }}>{JSON.stringify(node.config)}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Resultado da última simulação */}
      {simResult && (
        <div className="bv-card" style={{ marginBottom: '20px', borderColor: '#c7d2fe' }}>
          <h3 style={{ margin: '0 0 10px', fontSize: '14px', fontWeight: 800, color: '#1c1d4c' }}>
            Passo a passo da execução / simulação
          </h3>
          <div style={{ display: 'grid', gap: '6px' }}>
            {simResult.map((s) => (
              <div key={s.stepNumber} style={{ fontSize: '12.5px', background: '#f8fafc', padding: '8px 12px', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                <div>
                  <strong>#{s.stepNumber} {s.label}</strong>{' '}
                  <span style={{ color: '#64748b' }}>({s.nodeType}{s.branchTaken && s.branchTaken !== 'default' ? ` → ${s.branchTaken}` : ''})</span>
                  <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '2px' }}>{JSON.stringify(s.output)}</div>
                </div>
                <span className="bv-badge" style={{ background: '#eef2ff', color: '#4040ca', alignSelf: 'center' }}>{s.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Fluxos Salvos */}
      <div className="bv-card" style={{ marginBottom: '20px' }}>
        <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 800 }}>Automações da clínica ({flows.length})</h3>
        {flows.length === 0 ? (
          <div className="bv-empty">Nenhuma automação criada ainda. Use o gerador acima ou um template para começar.</div>
        ) : (
          <div style={{ display: 'grid', gap: '10px' }}>
            {flows.map((f) => (
              <div key={f.id} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <strong style={{ color: '#1c1d4c', fontSize: '14px' }}>{f.name}</strong>
                    <span className="bv-badge" style={f.status === 'ACTIVE' ? { background: '#d1fae5', color: '#047857' } : { background: '#f1f5f9', color: '#475569' }}>
                      {f.status} · v{f.version}
                    </span>
                  </div>
                  <div style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                    {(f.nodes || []).length} blocos · Gatilho: {f.trigger_type}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  <button type="button" className="bv-btn soft sm" disabled={busy} onClick={() => runFlow(f.id, 'DRY_RUN')}>
                    <Play size={13} /> Simular (Dry-Run)
                  </button>
                  <button type="button" className="bv-btn sm" disabled={busy} onClick={() => runFlow(f.id, 'LIVE')}>
                    Executar Agora
                  </button>
                  <button type="button" className="bv-btn ghost sm" onClick={() => toggleStatus(f)}>
                    {f.status === 'ACTIVE' ? <><PauseCircle size={13} /> Pausar</> : <><CheckCircle2 size={13} /> Ativar</>}
                  </button>
                  <button type="button" className="bv-btn danger sm" onClick={() => moveFlowToTrash(f.id)}>
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Histórico de Execuções */}
      {runs.length > 0 && (
        <div className="bv-card">
          <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 800 }}>Histórico recente de execuções</h3>
          <div className="bv-table-wrap">
            <table className="bv-table">
              <thead><tr><th>Fluxo</th><th>Modo</th><th>Status</th><th>Passos</th><th>Data</th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}>{r.flow_name}</td>
                    <td>{r.mode}</td>
                    <td><span className="bv-badge" style={{ background: '#eef2ff', color: '#4040ca' }}>{r.status}</span></td>
                    <td>{Array.isArray(r.steps_log) ? r.steps_log.length : 0}</td>
                    <td>{new Date(r.started_at).toLocaleString('pt-BR')}</td>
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
