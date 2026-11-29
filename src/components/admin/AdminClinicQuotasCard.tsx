'use client';
// src/components/admin/AdminClinicQuotasCard.tsx
// Central Administrativa Benavera One: Quotas de Consumo, Custos & Governança IA por Clínica

import { useEffect, useState } from 'react';
import type { ClinicQuotaSummary } from '@/lib/core/quotas';

interface AutopilotRow {
  module_id: string;
  autonomy_level: number;
  max_allowed_level: number;
  kill_switch_active: boolean;
  monthly_token_budget: number;
}

export function AdminClinicQuotasCard({ clinicId }: { clinicId: string }) {
  const [period, setPeriod] = useState('');
  const [items, setItems] = useState<ClinicQuotaSummary[]>([]);
  const [totalCost, setTotalCost] = useState(0);
  const [autopilotCap, setAutopilotCap] = useState(3);
  const [killSwitch, setKillSwitch] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  async function load() {
    try {
      const res = await fetch(`/api/admin/clinicas/${clinicId}/quotas`, { cache: 'no-store' });
      if (!res.ok) {
        setUnavailable(true);
        return;
      }
      const d = await res.json();
      setUnavailable(false);
      setPeriod(d.periodMonth || '');
      setItems(d.items || []);
      setTotalCost(Number(d.totalEstimatedCostBrl || 0));
      const globalAp = ((d.autopilot || []) as AutopilotRow[]).find((a) => a.module_id === 'global');
      if (globalAp) {
        setAutopilotCap(Number(globalAp.max_allowed_level ?? 3));
        setKillSwitch(Boolean(globalAp.kill_switch_active));
      }
    } catch {
      setUnavailable(true);
    }
  }

  useEffect(() => { load(); }, [clinicId]);

  async function saveQuota(q: ClinicQuotaSummary) {
    setSaving(q.metricKey);
    setNotice('');
    try {
      const res = await fetch(`/api/admin/clinicas/${clinicId}/quotas`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'quota',
          metric_key: q.metricKey,
          monthly_limit: q.monthlyLimit,
          hard_stop: q.hardStop,
          alert_threshold_pct: q.alertThresholdPct,
          unit_cost_brl: q.unitCostBrl,
        }),
      });
      if (res.ok) {
        setNotice(`Quota "${q.label}" atualizada sem necessidade de deploy.`);
        load();
      }
    } finally {
      setSaving(null);
    }
  }

  async function saveAutopilotGov(nextCap: number, nextKill: boolean) {
    setSaving('autopilot');
    setNotice('');
    try {
      const res = await fetch(`/api/admin/clinicas/${clinicId}/quotas`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'autopilot',
          module_id: 'global',
          max_allowed_level: nextCap,
          kill_switch_active: nextKill,
        }),
      });
      if (res.ok) {
        setNotice(nextKill ? 'Kill Switch administrativo ativado para esta clínica.' : `Teto de autonomia IA ajustado para Nível ${nextCap}.`);
        load();
      }
    } finally {
      setSaving(null);
    }
  }

  if (unavailable) {
    return (
      <div className="bv-card" style={{ marginBottom: '20px', background: '#f8fafc' }}>
        <h3 style={{ margin: '0 0 6px', fontSize: '15px', fontWeight: 800 }}>Benavera One — Quotas, Custos & Governança IA</h3>
        <p style={{ margin: 0, fontSize: '12.5px', color: '#64748b' }}>
          Aguardando aplicação da migração aditiva <code>2026-11-28-benavera-one-core.sql</code> neste banco.
        </p>
      </div>
    );
  }

  return (
    <div className="bv-card" style={{ marginBottom: '20px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', marginBottom: '12px' }}>
        <div>
          <h3 style={{ margin: '0 0 4px', fontSize: '15px', fontWeight: 800 }}>Benavera One — Limites de Consumo, Custos & Governança IA</h3>
          <p style={{ margin: 0, fontSize: '12px', color: '#64748b' }}>
            Período {period} · Custo variável estimado no mês:{' '}
            <strong>{new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(totalCost)}</strong>
          </p>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ fontSize: '12px', fontWeight: 700, color: '#334155' }}>Teto IA:</label>
          <select
            className="bv-select"
            style={{ width: '165px', padding: '6px 8px' }}
            value={autopilotCap}
            onChange={(e) => {
              const v = Number(e.target.value);
              setAutopilotCap(v);
              saveAutopilotGov(v, killSwitch);
            }}
          >
            <option value={0}>Nível 0 (Desativado)</option>
            <option value={1}>Nível 1 (Monitoramento)</option>
            <option value={2}>Nível 2 (Recomendações)</option>
            <option value={3}>Nível 3 (Com aprovação)</option>
            <option value={4}>Nível 4 (Auto baixo risco)</option>
          </select>
          <button
            type="button"
            className={killSwitch ? 'bv-btn sm' : 'bv-btn danger sm'}
            disabled={saving === 'autopilot'}
            onClick={() => saveAutopilotGov(autopilotCap, !killSwitch)}
          >
            {killSwitch ? 'Reativar IA' : 'Kill Switch IA'}
          </button>
        </div>
      </div>

      {notice && (
        <div style={{ marginBottom: '10px', padding: '8px 12px', borderRadius: '8px', background: '#ecfdf5', color: '#065f46', fontSize: '12.5px', fontWeight: 600 }}>
          {notice}
        </div>
      )}

      <div className="bv-table-wrap">
        <table className="bv-table">
          <thead>
            <tr>
              <th>Recurso</th>
              <th>Consumo Mês</th>
              <th>Limite Mensal</th>
              <th>Corte 100%</th>
              <th>Ação</th>
            </tr>
          </thead>
          <tbody>
            {items.map((q, idx) => (
              <tr key={q.metricKey}>
                <td>
                  <strong>{q.label}</strong>
                  <div style={{ fontSize: '11px', color: '#64748b' }}>
                    {q.usagePct}% utilizado · Custo est.: R$ {q.estimatedCostBrl.toFixed(4)}
                  </div>
                </td>
                <td style={{ fontWeight: 700 }}>{q.used.toLocaleString('pt-BR')}</td>
                <td>
                  <input
                    className="bv-input"
                    type="number"
                    min={0}
                    style={{ width: '120px', padding: '5px 8px' }}
                    value={q.monthlyLimit}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = { ...q, monthlyLimit: Number(e.target.value) };
                      setItems(next);
                    }}
                  />
                </td>
                <td>
                  <input
                    type="checkbox"
                    checked={q.hardStop}
                    onChange={(e) => {
                      const next = [...items];
                      next[idx] = { ...q, hardStop: e.target.checked };
                      setItems(next);
                    }}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="bv-btn soft sm"
                    disabled={saving === q.metricKey}
                    onClick={() => saveQuota(items[idx])}
                  >
                    {saving === q.metricKey ? 'Salvando…' : 'Salvar'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
