-- ============================================================================
-- BENAVERA ONE — Migração Incremental Lote 4: Benavera Search (SEO Técnico)
-- Escopo: APENAS tabelas do crawler/auditor SEO (search_*) + registro do módulo na clínica
-- Data: 2026-11-28
-- ============================================================================

CREATE TABLE IF NOT EXISTS search_projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  domain VARCHAR(255) NOT NULL,
  start_url TEXT NOT NULL,
  name VARCHAR(160) NOT NULL,
  segment VARCHAR(80) NOT NULL DEFAULT 'saude',
  city VARCHAR(100),
  state VARCHAR(4),
  max_pages INT NOT NULL DEFAULT 25,
  respect_robots BOOLEAN NOT NULL DEFAULT TRUE,
  last_crawl_at TIMESTAMPTZ,
  last_score INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (clinic_id, domain)
);

CREATE TABLE IF NOT EXISTS search_crawl_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES search_projects(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  status VARCHAR(24) NOT NULL DEFAULT 'COMPLETED' CHECK (status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'FAILED')),
  pages_crawled INT NOT NULL DEFAULT 0,
  issues_critical INT NOT NULL DEFAULT 0,
  issues_warning INT NOT NULL DEFAULT 0,
  issues_info INT NOT NULL DEFAULT 0,
  overall_score INT NOT NULL DEFAULT 0,
  robots_found BOOLEAN NOT NULL DEFAULT FALSE,
  sitemap_found BOOLEAN NOT NULL DEFAULT FALSE,
  duration_ms INT NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_search_runs_project ON search_crawl_runs(project_id, started_at DESC);

CREATE TABLE IF NOT EXISTS search_pages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  crawl_run_id UUID NOT NULL REFERENCES search_crawl_runs(id) ON DELETE CASCADE,
  project_id UUID NOT NULL REFERENCES search_projects(id) ON DELETE CASCADE,
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  http_status INT NOT NULL,
  response_time_ms INT NOT NULL DEFAULT 0,
  title TEXT,
  meta_description TEXT,
  canonical_url TEXT,
  h1_text TEXT,
  h1_count INT NOT NULL DEFAULT 0,
  word_count INT NOT NULL DEFAULT 0,
  images_total INT NOT NULL DEFAULT 0,
  images_missing_alt INT NOT NULL DEFAULT 0,
  internal_links_count INT NOT NULL DEFAULT 0,
  external_links_count INT NOT NULL DEFAULT 0,
  has_json_ld BOOLEAN NOT NULL DEFAULT FALSE,
  is_indexable BOOLEAN NOT NULL DEFAULT TRUE,
  content_hash VARCHAR(64),
  score INT NOT NULL DEFAULT 0,
  issues JSONB NOT NULL DEFAULT '[]'::jsonb,
  crawled_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_search_pages_run ON search_pages(crawl_run_id);

-- Registra Benavera Search e disponibiliza nos planos ativos (100% controlável no Admin sem deploy)
INSERT INTO platform_modules (id, name, description, icon, category, href, is_core, is_active_global, default_available, sort_order, allowed_roles)
VALUES (
  'benavera_search',
  'Benavera Search (SEO)',
  'Crawler proprietário, auditoria técnica de SEO, grafo de links e diagnóstico com evidências.',
  'Globe',
  'ferramentas_comerciais',
  '/painel/search',
  false,
  true,
  true,
  22,
  ARRAY['CLINIC_ADMIN', 'CLINIC_ATTENDANT']
)
ON CONFLICT (id) DO UPDATE SET
  default_available = TRUE,
  is_active_global = TRUE;

UPDATE saas_plans
SET module_ids = array_append(module_ids, 'benavera_search'),
    updated_at = NOW()
WHERE archived = false
  AND NOT ('benavera_search' = ANY(module_ids));
