'use client';
// src/app/admin/pix-parcelado/page.tsx
// Backoffice Benavera: controle interno da API Direta Pagaleve (padrão) ou WooCommerce auxiliar, liberação por clínica e Split

import React, { useCallback, useEffect, useState } from 'react';
import {
  PIX_PARCELADO_STATUS_META,
  type PixParceladoOrderDTO,
  type PixParceladoSettingsDTO,
  type WooHealthStatusDTO,
} from '@/lib/pix-parcelado/types';

function fmtBrl(v: number | null | undefined): string {
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(
    Number(v || 0)
  );
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function AdminPixParceladoPage() {
  const [tab, setTab] = useState<'infra' | 'orders' | 'clinics'>('infra');
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<PixParceladoSettingsDTO | null>(null);
  const [envStatus, setEnvStatus] = useState<any>(null);
  const [splitReadiness, setSplitReadiness] = useState<any>(null);
  const [clinics, setClinics] = useState<any[]>([]);
  const [orders, setOrders] = useState<PixParceladoOrderDTO[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [directHealth, setDirectHealth] = useState<any>(null);
  const [wooHealth, setWooHealth] = useState<WooHealthStatusDTO | null>(null);
  const [testingDirect, setTestingDirect] = useState(false);
  const [testingWoo, setTestingWoo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [settingsRes, ordersRes] = await Promise.all([
        fetch('/api/admin/pix-parcelado/settings', { cache: 'no-store' }),
        fetch('/api/pix-parcelado', { cache: 'no-store' }),
      ]);
      const sd = await settingsRes.json().catch(() => ({}));
      const od = await ordersRes.json().catch(() => ({}));
      if (settingsRes.ok) {
        setSettings(sd.settings || null);
        setEnvStatus(sd.envStatus || null);
        setSplitReadiness(sd.splitReadiness || null);
        setClinics(sd.clinics || []);
      }
      if (ordersRes.ok) {
        setOrders(od.orders || []);
        setStats(od.stats || null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  async function handleTestDirectApi() {
    setTestingDirect(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/pix-parcelado/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test_direct_api',
          environment: settings?.environment || 'sandbox',
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.directHealth) {
        setDirectHealth(d.directHealth);
      } else {
        setFeedback({ kind: 'err', text: d.error || 'Falha ao testar autenticação da API.' });
      }
    } finally {
      setTestingDirect(false);
    }
  }

  async function handleTestWooConnection() {
    setTestingWoo(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/pix-parcelado/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'test_connection',
          woo_base_url: settings?.woo_base_url,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d.health) {
        setWooHealth(d.health);
      } else {
        setFeedback({ kind: 'err', text: d.error || 'Falha ao testar conexão WooCommerce.' });
      }
    } finally {
      setTestingWoo(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/pix-parcelado/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_settings', ...settings }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Erro ao salvar configurações.' });
      } else {
        setSettings(d.settings);
        setSplitReadiness(d.splitReadiness || null);
        setFeedback({ kind: 'ok', text: 'Configurações de Pix Parcelado atualizadas!' });
      }
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleClinic(clinicId: string, nextEnabled: boolean) {
    setBusyId(clinicId);
    setFeedback(null);
    try {
      const res = await fetch('/api/admin/pix-parcelado/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'toggle_clinic',
          clinicId,
          enabled: nextEnabled,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Erro ao atualizar clínica.' });
      } else {
        setFeedback({
          kind: 'ok',
          text: nextEnabled
            ? 'Clínica habilitada para Pix Parcelado (white-label).'
            : 'Clínica desabilitada para Pix Parcelado.',
        });
        await loadAll();
      }
    } finally {
      setBusyId(null);
    }
  }

  async function handleOrderAction(orderId: string, action: 'sync' | 'refund') {
    if (action === 'refund' && !window.confirm('Confirma estorno total desta operação via API?')) {
      return;
    }
    setBusyId(orderId);
    setFeedback(null);
    try {
      const res = await fetch(`/api/pix-parcelado/${encodeURIComponent(orderId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFeedback({ kind: 'err', text: d.error || 'Erro ao processar ação.' });
      } else {
        setFeedback({
          kind: 'ok',
          text:
            action === 'refund'
              ? 'Estorno processado com sucesso na API.'
              : `Pedido sincronizado no servidor (${d.order?.status}).`,
        });
        await loadAll();
      }
    } finally {
      setBusyId(null);
    }
  }

  const isDirectMode = (settings?.integration_mode || 'direct_api') === 'direct_api';

  return (
    <div style={{ padding: '28px 32px 60px', maxWidth: '1220px', margin: '0 auto' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 800, color: '#0f172a' }}>
            Pix Parcelado — Gestão Interna (API Direta Pagaleve)
          </h1>
          <p style={{ margin: '4px 0 0', fontSize: '13.5px', color: '#64748b' }}>
            Para clínicas e pacientes a modalidade aparece sempre como <strong>Pix Parcelado</strong> (100% white-label, sem citar provedor).
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            type="button"
            disabled={testingDirect}
            onClick={handleTestDirectApi}
            style={{
              padding: '9px 14px',
              borderRadius: '10px',
              border: 'none',
              background: '#059669',
              color: '#fff',
              fontSize: '12.5px',
              fontWeight: 700,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {testingDirect ? 'Autenticando…' : 'Testar autenticação API Direta'}
          </button>
          {!isDirectMode && (
            <button
              type="button"
              disabled={testingWoo}
              onClick={handleTestWooConnection}
              style={{
                padding: '9px 14px',
                borderRadius: '10px',
                border: '1px solid #cbd5e1',
                background: '#fff',
                color: '#0f172a',
                fontSize: '12.5px',
                fontWeight: 700,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {testingWoo ? 'Testando…' : 'Testar WooCommerce Auxiliar'}
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          style={{
            marginBottom: '16px',
            padding: '12px 16px',
            borderRadius: '10px',
            background: feedback.kind === 'ok' ? '#ecfdf5' : '#fef2f2',
            border: `1px solid ${feedback.kind === 'ok' ? '#a7f3d0' : '#fecaca'}`,
            color: feedback.kind === 'ok' ? '#065f46' : '#991b1b',
            fontSize: '13px',
            fontWeight: 700,
          }}
        >
          {feedback.text}
        </div>
      )}

      {/* Diagnóstico API Direta */}
      {directHealth && (
        <div
          style={{
            marginBottom: '20px',
            padding: '16px 18px',
            borderRadius: '14px',
            background: directHealth.ok ? '#ecfdf5' : '#fffbeb',
            border: `1px solid ${directHealth.ok ? '#86efac' : '#fcd34d'}`,
            fontSize: '13px',
          }}
        >
          <div style={{ fontWeight: 800, color: '#0f172a', marginBottom: '8px' }}>
            Diagnóstico API Direta ({fmtDateTime(directHealth.checkedAt)})
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' }}>
            <div>Autenticação JWT: <strong>{directHealth.authenticated ? '✓ Sucesso' : 'Falhou'}</strong></div>
            <div>Ambiente: <strong>{directHealth.environment}</strong></div>
            <div>Endpoint: <code>{directHealth.baseUrl}</code></div>
            <div>Validade token: <strong>{directHealth.tokenExpiresIn ? `${directHealth.tokenExpiresIn}s` : '—'}</strong></div>
          </div>
          {directHealth.error && (
            <div style={{ marginTop: '8px', color: '#991b1b', fontWeight: 600 }}>Detalhe: {directHealth.error}</div>
          )}
        </div>
      )}

      {/* Diagnóstico WooCommerce opcional */}
      {wooHealth && (
        <div
          style={{
            marginBottom: '20px',
            padding: '16px 18px',
            borderRadius: '14px',
            background: wooHealth.apiAuthenticated ? '#ecfdf5' : '#fffbeb',
            border: `1px solid ${wooHealth.apiAuthenticated ? '#86efac' : '#fcd34d'}`,
            fontSize: '13px',
          }}
        >
          <div style={{ fontWeight: 800, color: '#0f172a', marginBottom: '6px' }}>
            Diagnóstico WooCommerce ({fmtDateTime(wooHealth.checkedAt)})
          </div>
          <div>
            Alcançável: <strong>{wooHealth.reachable ? 'Sim' : 'Não'}</strong> · REST API:{' '}
            <strong>{wooHealth.apiAuthenticated ? 'OK' : 'Pendente'}</strong> · Plugin:{' '}
            <strong>{wooHealth.pagalevePluginActive ? 'Ativo' : 'Inativo'}</strong>
          </div>
          {wooHealth.error && <div style={{ marginTop: '6px', color: '#991b1b' }}>{wooHealth.error}</div>}
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '20px', borderBottom: '1px solid #e2e8f0', paddingBottom: '10px' }}>
        {[
          { id: 'infra', label: 'Configuração & API' },
          { id: 'clinics', label: `Clínicas & Split (${clinics.length})` },
          { id: 'orders', label: `Operações (${orders.length})` },
        ].map(t => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as any)}
            style={{
              padding: '8px 14px',
              borderRadius: '9px',
              border: 'none',
              background: tab === t.id ? '#1c1d4c' : '#e2e8f0',
              color: tab === t.id ? '#fff' : '#334155',
              fontSize: '13px',
              fontWeight: 700,
              cursor: 'pointer',
              fontFamily: 'inherit',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading || !settings ? (
        <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>Carregando…</div>
      ) : tab === 'infra' ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '20px' }}>
          <form
            onSubmit={handleSaveSettings}
            style={{ background: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0', padding: '22px', display: 'grid', gap: '14px' }}
          >
            <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#0f172a' }}>
              Controle Global & Travas de Segurança
            </h2>

            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13.5px', fontWeight: 700 }}>
              <input
                type="checkbox"
                checked={settings.enabled_global}
                onChange={e => setSettings({ ...settings, enabled_global: e.target.checked })}
              />
              Habilitar Pix Parcelado (clínicas autorizadas + checkout unificado /pagar)
            </label>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                Modo de integração
              </label>
              <select
                value={settings.integration_mode}
                onChange={e =>
                  setSettings({
                    ...settings,
                    integration_mode: e.target.value === 'woocommerce' ? 'woocommerce' : 'direct_api',
                  })
                }
                style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '13.5px', fontFamily: 'inherit' }}
              >
                <option value="direct_api">API REST Direta Pagaleve (Recomendado — sem WordPress)</option>
                <option value="woocommerce">WooCommerce Auxiliar (Legado / Opcional)</option>
              </select>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                Ambiente
              </label>
              <select
                value={settings.environment}
                onChange={e =>
                  setSettings({
                    ...settings,
                    environment: e.target.value === 'production' ? 'production' : 'sandbox',
                  })
                }
                style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '13.5px', fontFamily: 'inherit' }}
              >
                <option value="sandbox">Sandbox (Testes — sandbox-api.pagaleve.io)</option>
                <option value="production" disabled={!envStatus?.productionEnvUnlocked}>
                  Produção {!envStatus?.productionEnvUnlocked ? '(Bloqueado por trava de env)' : ''}
                </option>
              </select>
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', fontWeight: 700, color: envStatus?.productionEnvUnlocked ? '#0f172a' : '#94a3b8' }}>
              <input
                type="checkbox"
                disabled={!envStatus?.productionEnvUnlocked}
                checked={settings.allow_real_transactions}
                onChange={e =>
                  setSettings({ ...settings, allow_real_transactions: e.target.checked })
                }
              />
              Autorizar transações reais (exige PIX_PARCELADO_ALLOW_PRODUCTION=true)
            </label>

            {!isDirectMode && (
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                  URL base do WooCommerce auxiliar
                </label>
                <input
                  type="url"
                  value={settings.woo_base_url}
                  onChange={e => setSettings({ ...settings, woo_base_url: e.target.value })}
                  style={{ width: '100%', padding: '9px 12px', borderRadius: '9px', border: '1px solid #cbd5e1', fontSize: '13.5px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                />
              </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                  Mínimo (R$)
                </label>
                <input
                  type="number"
                  min={10}
                  step="0.01"
                  value={settings.min_amount}
                  onChange={e => setSettings({ ...settings, min_amount: Number(e.target.value) })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                  Máximo (R$)
                </label>
                <input
                  type="number"
                  min={50}
                  step="0.01"
                  value={settings.max_amount}
                  onChange={e => setSettings({ ...settings, max_amount: Number(e.target.value) })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 700, color: '#475569', marginBottom: '4px' }}>
                  Parcelas Pix
                </label>
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={settings.max_installments}
                  onChange={e => setSettings({ ...settings, max_installments: Number(e.target.value) })}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #cbd5e1', boxSizing: 'border-box' }}
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={saving}
              style={{
                padding: '11px 16px',
                borderRadius: '10px',
                border: 'none',
                background: '#1c1d4c',
                color: '#fff',
                fontSize: '13.5px',
                fontWeight: 800,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              {saving ? 'Salvando…' : 'Salvar configurações'}
            </button>
          </form>

          {/* Status de Variáveis + Arquitetura de Split */}
          <div style={{ display: 'grid', gap: '16px', alignContent: 'start' }}>
            <div style={{ background: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0', padding: '20px' }}>
              <h3 style={{ margin: '0 0 10px', fontSize: '15px', fontWeight: 800, color: '#0f172a' }}>
                Credenciais da API Direta (Variáveis de Ambiente)
              </h3>
              <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '13px', color: '#334155', lineHeight: 1.8 }}>
                <li>
                  Endpoint ativo: <code>{envStatus?.directApiBaseUrl || 'https://sandbox-api.pagaleve.io'}</code>
                </li>
                <li>
                  <code>PAGALEVE_API_USERNAME</code> / <code>PAGALEVE_API_PASSWORD</code>:{' '}
                  <strong style={{ color: envStatus?.directApiCredentialsConfigured ? '#047857' : '#b45309' }}>
                    {envStatus?.directApiCredentialsConfigured ? 'Configuradas' : 'Pendente'}
                  </strong>
                </li>
                <li>
                  <code>PAGALEVE_WEBHOOK_SECRET</code>:{' '}
                  <strong style={{ color: envStatus?.directApiWebhookSecretConfigured ? '#047857' : '#b45309' }}>
                    {envStatus?.directApiWebhookSecretConfigured ? 'Configurado' : 'Recomendado (opcional)'}
                  </strong>
                </li>
                <li>
                  Webhook automático: <code>/api/webhooks/pagaleve/[token]</code>
                </li>
                <li>
                  Trava de produção (<code>PIX_PARCELADO_ALLOW_PRODUCTION</code>):{' '}
                  <strong>{envStatus?.productionEnvUnlocked ? 'Destravada' : 'Bloqueada (Seguro)'}</strong>
                </li>
              </ul>
            </div>

            <div style={{ background: '#fffbeb', borderRadius: '14px', border: '1px solid #fde68a', padding: '20px' }}>
              <h3 style={{ margin: '0 0 6px', fontSize: '15px', fontWeight: 800, color: '#92400e' }}>
                Split Oficial Pagaleve (Marketplace — Preparação)
              </h3>
              <p style={{ margin: '0 0 10px', fontSize: '12.5px', color: '#78350f', lineHeight: 1.55 }}>
                O cliente REST já aceita o array oficial <code>recipients[]</code> em <code>POST /v1/payments</code>,
                mas <strong>não executa nem simula split</strong> até aprovação formal da conta Marketplace.
              </p>
              <div style={{ fontSize: '12.5px', fontWeight: 700, color: '#92400e', marginBottom: '6px' }}>
                Status atual: {splitReadiness?.authorizationStatus || 'PENDING_PAGALEVE_APPROVAL'}
              </div>
              {Array.isArray(splitReadiness?.blockingReasons) && splitReadiness.blockingReasons.length > 0 && (
                <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12px', color: '#78350f', lineHeight: 1.6 }}>
                  {splitReadiness.blockingReasons.map((r: string, i: number) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : tab === 'clinics' ? (
        <div style={{ background: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid #f1f5f9', fontSize: '13px', color: '#475569' }}>
            Controle quais clínicas podem ofertar <strong>Pix Parcelado</strong> (no painel `/pix-parcelado` e no checkout `/pagar/[code]`).
          </div>
          <div style={{ display: 'grid' }}>
            {clinics.map(c => (
              <div
                key={c.id}
                style={{
                  padding: '13px 18px',
                  borderBottom: '1px solid #f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '12px',
                  flexWrap: 'wrap',
                }}
              >
                <div>
                  <div style={{ fontWeight: 700, fontSize: '14px', color: '#0f172a' }}>{c.nome_fantasia}</div>
                  <div style={{ fontSize: '12px', color: '#64748b' }}>
                    {c.cidade || '—'}{c.estado ? `/${c.estado}` : ''} · Seller ID: {c.pagaleve_seller_provider_id || 'Não vinculado'} ({c.pagaleve_seller_status})
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyId === c.id}
                  onClick={() => handleToggleClinic(c.id, !c.pix_parcelado_enabled)}
                  style={{
                    padding: '7px 13px',
                    borderRadius: '8px',
                    border: c.pix_parcelado_enabled ? '1px solid #a7f3d0' : '1px solid #cbd5e1',
                    background: c.pix_parcelado_enabled ? '#ecfdf5' : '#f8fafc',
                    color: c.pix_parcelado_enabled ? '#047857' : '#475569',
                    fontSize: '12px',
                    fontWeight: 800,
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  {busyId === c.id
                    ? 'Salvando…'
                    : c.pix_parcelado_enabled
                      ? '✓ Habilitada (clique para desativar)'
                      : 'Desabilitada (clique para habilitar)'}
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div style={{ background: '#fff', borderRadius: '14px', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
          <div style={{ padding: '14px 18px', borderBottom: '1px solid #f1f5f9', display: 'flex', gap: '16px', flexWrap: 'wrap', fontSize: '13px' }}>
            <span>Total: <strong>{stats?.total || 0}</strong></span>
            <span>Confirmado: <strong style={{ color: '#047857' }}>{fmtBrl(stats?.volumePaid || 0)}</strong></span>
            <span>Pendente: <strong style={{ color: '#b45309' }}>{fmtBrl(stats?.volumePending || 0)}</strong></span>
          </div>
          {orders.length === 0 ? (
            <div style={{ padding: '32px', textAlign: 'center', color: '#64748b', fontSize: '13px' }}>
              Nenhuma cobrança Pix Parcelado registrada ainda.
            </div>
          ) : (
            orders.map(o => {
              const m = PIX_PARCELADO_STATUS_META[o.status] || PIX_PARCELADO_STATUS_META.PENDING;
              return (
                <div
                  key={o.id}
                  style={{
                    padding: '13px 18px',
                    borderBottom: '1px solid #f1f5f9',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <strong>{o.clinic_nome || 'Clínica'}</strong>
                      <span style={{ color: '#64748b' }}>· {o.patient_name}</span>
                      <code style={{ fontSize: '11.5px', background: '#f1f5f9', padding: '1px 6px', borderRadius: '5px' }}>{o.operation_code}</code>
                      <span style={{ fontSize: '11px', fontWeight: 800, color: m.color, background: m.bg, border: `1px solid ${m.border}`, padding: '2px 8px', borderRadius: '99px' }}>
                        {m.label}
                      </span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#64748b', marginTop: '3px' }}>
                      {fmtDateTime(o.created_at)} · Modo: {o.integration_mode} · Checkout: {o.pagaleve_checkout_id || '—'} · Payment: {o.pagaleve_payment_id || '—'}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <strong>{fmtBrl(o.amount)}</strong>
                    <button
                      type="button"
                      disabled={busyId === o.id}
                      onClick={() => handleOrderAction(o.id, 'sync')}
                      style={{
                        padding: '6px 11px',
                        borderRadius: '8px',
                        border: '1px solid #c7d2fe',
                        background: '#eef2ff',
                        color: '#3730a3',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      {busyId === o.id ? '…' : '↻ Sincronizar'}
                    </button>
                    {o.status === 'PAID' && o.integration_mode === 'direct_api' && (
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => handleOrderAction(o.id, 'refund')}
                        style={{
                          padding: '6px 10px',
                          borderRadius: '8px',
                          border: '1px solid #fdba74',
                          background: '#fff7ed',
                          color: '#9a3412',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer',
                          fontFamily: 'inherit',
                        }}
                      >
                        Estornar
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
