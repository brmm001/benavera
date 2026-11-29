'use client';
// src/components/painel/SearchSeoClient.tsx — Crawler Proprietário & Auditoria Técnica SEO Real
import { useEffect, useState } from 'react';
import { Globe, Play, Plus, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { SeoIssue } from '@/lib/search/auditor';

interface SearchProject {
  id: string;
  domain: string;
  start_url: string;
  name: string;
  max_pages: number;
  last_crawl_at: string | null;
  last_score: number | null;
}

interface CrawlRun {
  id: string;
  pages_crawled: number;
  issues_critical: number;
  issues_warning: number;
  issues_info: number;
  overall_score: number;
  robots_found: boolean;
  sitemap_found: boolean;
  duration_ms: number;
  started_at: string;
}

interface CrawledPage {
  id: string;
  url: string;
  http_status: number;
  response_time_ms: number;
  title: string | null;
  word_count: number;
  images_missing_alt: number;
  internal_links_count: number;
  has_json_ld: boolean;
  score: number;
  issues: SeoIssue[];
}

export function SearchSeoClient() {
  const [projects, setProjects] = useState<SearchProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState('');
  const [runs, setRuns] = useState<CrawlRun[]>([]);
  const [pages, setPages] = useState<CrawledPage[]>([]);
  const [startUrl, setStartUrl] = useState('');
  const [maxPages, setMaxPages] = useState(10);
  const [crawling, setCrawling] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function load(pid?: string) {
    const target = pid ?? activeProjectId;
    const url = target ? `/api/painel/search?projectId=${target}` : '/api/painel/search';
    const res = await fetch(url, { cache: 'no-store' });
    const d = await res.json();
    if (res.ok) {
      setProjects(d.projects || []);
      setRuns(d.runs || []);
      setPages(d.pages || []);
      if (d.activeProjectId && !target) setActiveProjectId(d.activeProjectId);
    }
  }

  useEffect(() => { load(activeProjectId); }, [activeProjectId]);

  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    const res = await fetch('/api/painel/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'create_project', start_url: startUrl, max_pages: maxPages }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Erro ao adicionar domínio.');
    else {
      setStartUrl('');
      setActiveProjectId(d.project.id);
      setMsg(`Projeto "${d.project.domain}" cadastrado. Clique em "Executar auditoria" para rastrear.`);
      load(d.project.id);
    }
  }

  async function runCrawl(projectId: string) {
    setCrawling(true);
    setErr('');
    setMsg('');
    try {
      const res = await fetch('/api/painel/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'crawl', project_id: projectId }),
      });
      const d = await res.json();
      if (!res.ok) setErr(d.error || 'Falha ao rastrear domínio.');
      else {
        setMsg(`Crawl concluído: ${d.run.pages_crawled} página(s) auditadas, pontuação técnica ${d.run.overall_score}/100.`);
        load(projectId);
      }
    } finally {
      setCrawling(false);
    }
  }

  const latestRun = runs[0];

  return (
    <div className="bv-page">
      <div className="bv-header">
        <div>
          <h1 className="bv-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Globe size={22} color="#4040ca" /> Benavera Search (SEO Técnico Proprietário)
          </h1>
          <p className="bv-subtitle">
            Crawler próprio com respeito a robots.txt, proteção SSRF e auditoria técnica real com evidências e instruções de correção.
          </p>
        </div>
      </div>

      {msg && <div className="bv-card" style={{ marginBottom: '12px', background: '#ecfdf5', borderColor: '#a7f3d0', color: '#065f46', fontSize: '13px', fontWeight: 600 }}>{msg}</div>}
      {err && <div className="bv-card" style={{ marginBottom: '12px', background: '#fef2f2', borderColor: '#fecaca', color: '#991b1b', fontSize: '13px', fontWeight: 600 }}>{err}</div>}

      <form onSubmit={createProject} className="bv-card" style={{ marginBottom: '20px' }}>
        <h3 style={{ margin: '0 0 10px', fontSize: '15px', fontWeight: 800 }}>Auditar site da clínica ou concorrente público</h3>
        <div className="bv-grid bv-cols-3" style={{ alignItems: 'end' }}>
          <div>
            <label className="bv-label">URL inicial (HTTPS) *</label>
            <input className="bv-input" required type="url" placeholder="https://suaclinica.com.br" value={startUrl} onChange={(e) => setStartUrl(e.target.value)} />
          </div>
          <div>
            <label className="bv-label">Máx. páginas por execução (1–25)</label>
            <input className="bv-input" type="number" min={1} max={25} value={maxPages} onChange={(e) => setMaxPages(Number(e.target.value))} />
          </div>
          <button type="submit" className="bv-btn"><Plus size={14} /> Cadastrar domínio</button>
        </div>
      </form>

      {projects.length > 0 && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px', alignItems: 'center' }}>
          {projects.map((p) => (
            <button key={p.id} type="button" className={activeProjectId === p.id ? 'bv-btn sm' : 'bv-btn ghost sm'} onClick={() => setActiveProjectId(p.id)}>
              {p.domain} {p.last_score !== null ? `(${p.last_score}/100)` : ''}
            </button>
          ))}
          {activeProjectId && (
            <button type="button" className="bv-btn soft sm" disabled={crawling} onClick={() => runCrawl(activeProjectId)}>
              <Play size={13} /> {crawling ? 'Rastreando site…' : 'Executar auditoria agora'}
            </button>
          )}
        </div>
      )}

      {latestRun && (
        <div className="bv-grid bv-cols-4" style={{ marginBottom: '20px' }}>
          <div className="bv-card"><div className="bv-label">Score Técnico Real</div><div style={{ fontSize: '26px', fontWeight: 800, color: latestRun.overall_score >= 80 ? '#059669' : '#d97706' }}>{latestRun.overall_score}/100</div></div>
          <div className="bv-card"><div className="bv-label">Páginas Rastreadas</div><div style={{ fontSize: '26px', fontWeight: 800, color: '#1c1d4c' }}>{latestRun.pages_crawled}</div><div style={{ fontSize: '11.5px', color: '#64748b' }}>robots.txt: {latestRun.robots_found ? 'OK' : 'Ausente'} · sitemap: {latestRun.sitemap_found ? 'OK' : 'Ausente'}</div></div>
          <div className="bv-card"><div className="bv-label">Erros Críticos</div><div style={{ fontSize: '26px', fontWeight: 800, color: '#dc2626' }}>{latestRun.issues_critical}</div></div>
          <div className="bv-card"><div className="bv-label">Alertas / Melhorias</div><div style={{ fontSize: '26px', fontWeight: 800, color: '#b45309' }}>{latestRun.issues_warning} / {latestRun.issues_info}</div></div>
        </div>
      )}

      {pages.length > 0 && (
        <div className="bv-card">
          <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 800 }}>Páginas auditadas e problemas com evidências</h3>
          <div style={{ display: 'grid', gap: '12px' }}>
            {pages.map((p) => (
              <div key={p.id} style={{ border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '6px' }}>
                  <a href={p.url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, color: '#4040ca', fontSize: '13.5px', wordBreak: 'break-all' }}>{p.url}</a>
                  <span className="bv-badge" style={{ background: p.score >= 80 ? '#d1fae5' : '#fef3c7', color: p.score >= 80 ? '#047857' : '#92400e' }}>
                    HTTP {p.http_status} · {p.response_time_ms}ms · Score {p.score}/100
                  </span>
                </div>
                <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '8px' }}>
                  Title: <strong>{p.title || '—'}</strong> · {p.word_count} palavras · {p.internal_links_count} links internos · JSON-LD: {p.has_json_ld ? 'Sim' : 'Não'}
                </div>
                {Array.isArray(p.issues) && p.issues.length > 0 ? (
                  <div style={{ display: 'grid', gap: '6px' }}>
                    {p.issues.map((iss, idx) => (
                      <div key={idx} style={{ background: '#f8fafc', padding: '8px 10px', borderRadius: '8px', fontSize: '12px', borderLeft: `3px solid ${iss.severity === 'critical' ? '#dc2626' : iss.severity === 'warning' ? '#d97706' : '#6370f1'}` }}>
                        <div style={{ fontWeight: 700, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '5px' }}>
                          <AlertTriangle size={12} /> [{iss.severity.toUpperCase()}] {iss.title}
                        </div>
                        <div style={{ color: '#475569' }}>Evidência: {iss.evidence}</div>
                        <div style={{ color: '#047857', marginTop: '2px' }}>Correção: {iss.howToFix}</div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div style={{ fontSize: '12px', color: '#059669', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <CheckCircle2 size={14} /> Nenhum problema técnico detectado nesta página.
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
