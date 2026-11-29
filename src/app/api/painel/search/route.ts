// src/app/api/painel/search/route.ts
// API: Benavera Search — Crawler Proprietário SSRF-Safe e Auditoria Técnica SEO Real
import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/benavera-db';
import { requireClinicModule } from '@/lib/clinic-modules';
import { assertSafeExternalUrl, isValidUuid } from '@/lib/core/security';
import { checkAndConsumeQuota } from '@/lib/core/quotas';
import { recordCoreAudit } from '@/lib/core/events';
import { crawlSiteProprietary } from '@/lib/search/auditor';

export async function GET(request: NextRequest) {
  const g = await requireClinicModule('benavera_search');
  if (!g.ok) return g.response;

  const projectId = request.nextUrl.searchParams.get('projectId');

  const projects = await sql`
    SELECT * FROM search_projects
    WHERE clinic_id = ${g.ctx.clinicId}::uuid
    ORDER BY updated_at DESC
    LIMIT 30
  `;

  let runs: Record<string, unknown>[] = [];
  let pages: Record<string, unknown>[] = [];
  const activeProjectId = projectId && isValidUuid(projectId) ? projectId : projects[0]?.id ? String(projects[0].id) : null;

  if (activeProjectId) {
    runs = await sql`
      SELECT * FROM search_crawl_runs
      WHERE project_id = ${activeProjectId}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid
      ORDER BY started_at DESC
      LIMIT 15
    `;
    if (runs[0]?.id) {
      pages = await sql`
        SELECT * FROM search_pages
        WHERE crawl_run_id = ${String(runs[0].id)}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid
        ORDER BY score ASC, url ASC
        LIMIT 50
      `;
    }
  }

  return NextResponse.json(
    { success: true, projects, activeProjectId, runs, pages },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: NextRequest) {
  const g = await requireClinicModule('benavera_search');
  if (!g.ok) return g.response;

  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || 'create_project');

    if (action === 'create_project') {
      const rawUrl = String(body.start_url || '').trim();
      const check = await assertSafeExternalUrl(rawUrl);
      if (!check.safe || !check.normalizedUrl || !check.hostname) {
        return NextResponse.json({ error: check.error || 'URL inválida.' }, { status: 400 });
      }
      const maxPages = Math.min(25, Math.max(1, Number(body.max_pages) || 10));
      const rows = await sql`
        INSERT INTO search_projects (clinic_id, domain, start_url, name, segment, city, state, max_pages, respect_robots)
        VALUES (
          ${g.ctx.clinicId}::uuid,
          ${check.hostname},
          ${check.normalizedUrl},
          ${String(body.name || check.hostname).slice(0, 160)},
          ${String(body.segment || 'saude').slice(0, 80)},
          ${body.city ? String(body.city).slice(0, 100) : null},
          ${body.state ? String(body.state).slice(0, 4).toUpperCase() : null},
          ${maxPages},
          ${body.respect_robots !== false}
        )
        ON CONFLICT (clinic_id, domain) DO UPDATE SET
          start_url = EXCLUDED.start_url,
          max_pages = EXCLUDED.max_pages,
          updated_at = NOW()
        RETURNING *
      `;
      return NextResponse.json({ success: true, project: rows[0] }, { status: 201 });
    }

    if (action === 'crawl') {
      const projectId = String(body.project_id || '');
      if (!isValidUuid(projectId)) return NextResponse.json({ error: 'Projeto inválido.' }, { status: 400 });

      const projRows = await sql`
        SELECT * FROM search_projects WHERE id = ${projectId}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid LIMIT 1
      `;
      const project = projRows[0];
      if (!project) return NextResponse.json({ error: 'Projeto não encontrado.' }, { status: 404 });

      const maxPages = Math.min(25, Math.max(1, Number(project.max_pages) || 10));
      const quota = await checkAndConsumeQuota({
        clinicId: g.ctx.clinicId,
        moduleId: 'benavera_search',
        metricKey: 'seo_crawls',
        quantity: maxPages,
        actorId: g.ctx.session.userId,
        metadata: { projectId, domain: project.domain },
      });
      if (!quota.allowed) return NextResponse.json({ error: quota.reason, quota }, { status: 429 });

      const report = await crawlSiteProprietary({
        startUrl: String(project.start_url),
        maxPages,
        respectRobots: Boolean(project.respect_robots),
      });

      const runRows = await sql`
        INSERT INTO search_crawl_runs (
          project_id, clinic_id, status, pages_crawled, issues_critical, issues_warning, issues_info,
          overall_score, robots_found, sitemap_found, duration_ms, finished_at
        ) VALUES (
          ${projectId}::uuid, ${g.ctx.clinicId}::uuid, 'COMPLETED',
          ${report.pages.length}, ${report.issuesCritical}, ${report.issuesWarning}, ${report.issuesInfo},
          ${report.overallScore}, ${report.robotsFound}, ${report.sitemapFound}, ${report.durationMs}, NOW()
        )
        RETURNING *
      `;
      const run = runRows[0];

      for (const p of report.pages) {
        await sql`
          INSERT INTO search_pages (
            crawl_run_id, project_id, clinic_id, url, http_status, response_time_ms, title, meta_description,
            canonical_url, h1_text, h1_count, word_count, images_total, images_missing_alt,
            internal_links_count, external_links_count, has_json_ld, is_indexable, content_hash, score, issues
          ) VALUES (
            ${String(run.id)}::uuid, ${projectId}::uuid, ${g.ctx.clinicId}::uuid,
            ${p.url}, ${p.httpStatus}, ${p.responseTimeMs}, ${p.title}, ${p.metaDescription},
            ${p.canonicalUrl}, ${p.h1Text}, ${p.h1Count}, ${p.wordCount}, ${p.imagesTotal}, ${p.imagesMissingAlt},
            ${p.internalLinks.length}, ${p.externalLinks.length}, ${p.hasJsonLd}, ${p.isIndexable},
            ${p.contentHash}, ${p.score}, ${JSON.stringify(p.issues)}::jsonb
          )
        `;
      }

      await sql`
        UPDATE search_projects SET last_crawl_at = NOW(), last_score = ${report.overallScore}, updated_at = NOW()
        WHERE id = ${projectId}::uuid
      `;

      await recordCoreAudit({
        clinicId: g.ctx.clinicId,
        actorId: g.ctx.session.userId,
        actorName: g.ctx.session.name,
        actorRole: g.ctx.session.role,
        moduleId: 'benavera_search',
        action: 'RUN_CRAWL',
        entityType: 'search_projects',
        entityId: projectId,
        afterState: { pagesCrawled: report.pages.length, overallScore: report.overallScore },
      });

      return NextResponse.json({ success: true, run, report });
    }

    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
  } catch (err) {
    console.error('[API Painel Search POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Erro ao executar Benavera Search.' },
      { status: 400 }
    );
  }
}
