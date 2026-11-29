// src/lib/search/auditor.ts
// BENAVERA SEARCH — Crawler Proprietário SSRF-Safe + Auditoria Técnica SEO Real (Seção 6)
// - 100% independente de Semrush / Ahrefs / Similarweb
// - Respeita robots.txt (Disallow) e nunca contorna CAPTCHA/autenticação
// - 20+ verificações técnicas reais com evidência, gravidade e instrução de correção

import { createHash } from 'crypto';
import { assertSafeExternalUrl } from '../core/security';

export interface SeoIssue {
  code: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  description: string;
  evidence: string;
  howToFix: string;
}

export interface AuditedPageResult {
  url: string;
  httpStatus: number;
  responseTimeMs: number;
  title: string | null;
  metaDescription: string | null;
  canonicalUrl: string | null;
  h1Text: string | null;
  h1Count: number;
  wordCount: number;
  imagesTotal: number;
  imagesMissingAlt: number;
  internalLinks: string[];
  externalLinks: string[];
  hasJsonLd: boolean;
  hasViewport: boolean;
  hasOpenGraph: boolean;
  hasHreflang: boolean;
  isIndexable: boolean;
  contentHash: string;
  score: number;
  issues: SeoIssue[];
}

export interface RobotsRules {
  disallow: string[];
  sitemaps: string[];
}

/** Parser RFC-like de robots.txt para User-Agent * e BenaveraSearchBot. */
export function parseRobotsTxt(content: string): RobotsRules {
  const disallow: string[] = [];
  const sitemaps: string[] = [];
  let inApplicableBlock = false;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const directive = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (directive === 'user-agent') {
      const ua = value.toLowerCase();
      inApplicableBlock = ua === '*' || ua.includes('benavera');
    } else if (directive === 'disallow' && inApplicableBlock && value) {
      disallow.push(value);
    } else if (directive === 'sitemap' && value) {
      sitemaps.push(value);
    }
  }

  return { disallow, sitemaps };
}

export function isUrlAllowedByRobots(pathname: string, rules: RobotsRules): boolean {
  for (const rule of rules.disallow) {
    if (rule === '/') return false;
    if (pathname.startsWith(rule)) return false;
  }
  return true;
}

function stripTags(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractAttr(tag: string, attr: string): string | null {
  const re = new RegExp(`${attr}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = tag.match(re);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

/**
 * Executa auditoria técnica completa em um documento HTML real (função pura e testável).
 */
export function auditHtmlDocument(params: {
  url: string;
  html: string;
  httpStatus: number;
  responseTimeMs: number;
}): AuditedPageResult {
  const { url, html, httpStatus, responseTimeMs } = params;
  const issues: SeoIssue[] = [];
  const parsedUrl = new URL(url);

  // 1. HTTPS & HTTP status
  if (parsedUrl.protocol !== 'https:') {
    issues.push({
      code: 'NO_HTTPS',
      severity: 'critical',
      title: 'Página servida sem HTTPS',
      description: 'URL acessível por HTTP inseguro prejudica confiança e ranqueamento.',
      evidence: url,
      howToFix: 'Ative certificado SSL/TLS e redirecione HTTP → HTTPS com status 301.',
    });
  }

  if (httpStatus >= 400) {
    issues.push({
      code: 'HTTP_ERROR',
      severity: 'critical',
      title: `Erro HTTP ${httpStatus}`,
      description: 'A página retornou erro de cliente ou servidor.',
      evidence: `Status HTTP observado: ${httpStatus}`,
      howToFix: 'Corrija a rota ou aplique redirecionamento 301 para a URL canônica válida.',
    });
  }

  // 2. Title
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : null;
  if (!title) {
    issues.push({
      code: 'MISSING_TITLE',
      severity: 'critical',
      title: 'Tag <title> ausente',
      description: 'Sem título, buscadores não compreendem o tema principal da página.',
      evidence: 'Tag <title> não encontrada no HTML.',
      howToFix: 'Adicione uma tag <title> única entre 30 e 60 caracteres com a palavra-chave principal.',
    });
  } else if (title.length < 25 || title.length > 65) {
    issues.push({
      code: 'TITLE_LENGTH',
      severity: 'warning',
      title: title.length < 25 ? 'Meta title muito curto' : 'Meta title muito longo',
      description: 'Títulos fora da faixa ideal (30–60 chars) sofrem truncamento ou perdem contexto.',
      evidence: `"${title}" (${title.length} caracteres)`,
      howToFix: 'Ajuste o <title> para entre 30 e 60 caracteres claros e persuasivos.',
    });
  }

  // 3. Meta description & robots & viewport & OpenGraph
  const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
  let metaDescription: string | null = null;
  let metaRobots = '';
  let hasViewport = false;
  let hasOpenGraph = false;

  for (const tag of metaTags) {
    const name = (extractAttr(tag, 'name') || '').toLowerCase();
    const prop = (extractAttr(tag, 'property') || '').toLowerCase();
    const content = extractAttr(tag, 'content') || '';
    if (name === 'description' && content) metaDescription = content;
    if (name === 'robots') metaRobots += ` ${content.toLowerCase()}`;
    if (name === 'viewport' && content) hasViewport = true;
    if (prop.startsWith('og:') && content) hasOpenGraph = true;
  }

  const isIndexable = httpStatus < 400 && !metaRobots.includes('noindex');
  if (!isIndexable && httpStatus < 400) {
    issues.push({
      code: 'NOINDEX_DIRECTIVE',
      severity: 'info',
      title: 'Página marcada com noindex',
      description: 'Meta robots contém diretiva noindex impedindo indexação orgânica.',
      evidence: `meta robots="${metaRobots.trim()}"`,
      howToFix: 'Remova "noindex" caso esta página deva ranquear em mecanismos de busca.',
    });
  }

  if (!metaDescription) {
    issues.push({
      code: 'MISSING_META_DESCRIPTION',
      severity: 'warning',
      title: 'Meta description ausente',
      description: 'Ausência de meta description reduz controle sobre o snippet na SERP.',
      evidence: 'Nenhuma <meta name="description"> encontrada.',
      howToFix: 'Crie uma meta description única de 120 a 160 caracteres orientada à intenção de busca.',
    });
  } else if (metaDescription.length < 70 || metaDescription.length > 165) {
    issues.push({
      code: 'META_DESCRIPTION_LENGTH',
      severity: 'info',
      title: 'Meta description fora do comprimento ideal',
      description: 'Comprimento ideal entre 120 e 160 caracteres.',
      evidence: `${metaDescription.length} caracteres`,
      howToFix: 'Otimize o resumo entre 120 e 160 caracteres.',
    });
  }

  if (!hasViewport) {
    issues.push({
      code: 'MISSING_VIEWPORT',
      severity: 'warning',
      title: 'Meta viewport mobile ausente',
      description: 'Falta de viewport prejudica compatibilidade mobile e Core Web Vitals.',
      evidence: 'Nenhuma <meta name="viewport"> detectada.',
      howToFix: 'Inclua <meta name="viewport" content="width=device-width, initial-scale=1">.',
    });
  }

  // 4. Canonical & Hreflang
  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  let canonicalUrl: string | null = null;
  let hasHreflang = false;
  for (const tag of linkTags) {
    const rel = (extractAttr(tag, 'rel') || '').toLowerCase();
    if (rel === 'canonical') canonicalUrl = extractAttr(tag, 'href');
    if (rel === 'alternate' && extractAttr(tag, 'hreflang')) hasHreflang = true;
  }

  if (!canonicalUrl) {
    issues.push({
      code: 'MISSING_CANONICAL',
      severity: 'warning',
      title: 'Link canonical ausente',
      description: 'Sem canonical explícita, variações com parâmetros podem gerar duplicidade.',
      evidence: 'Nenhuma <link rel="canonical"> encontrada.',
      howToFix: `Adicione <link rel="canonical" href="${parsedUrl.origin}${parsedUrl.pathname}" />.`,
    });
  }

  // 5. Headings H1
  const h1Matches = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
  const h1Count = h1Matches.length;
  const h1Text = h1Matches[0] ? stripTags(h1Matches[0][1]) : null;
  if (h1Count === 0) {
    issues.push({
      code: 'MISSING_H1',
      severity: 'critical',
      title: 'Heading H1 ausente',
      description: 'Toda página indexável deve possuir um H1 descritivo único.',
      evidence: '0 ocorrências de <h1>.',
      howToFix: 'Insira um título principal <h1> alinhado à intenção da página.',
    });
  } else if (h1Count > 1) {
    issues.push({
      code: 'MULTIPLE_H1',
      severity: 'warning',
      title: `Múltiplos H1 encontrados (${h1Count})`,
      description: 'Múltiplos H1 diluem a hierarquia semântica principal.',
      evidence: `${h1Count} tags <h1> na mesma página.`,
      howToFix: 'Mantenha apenas um <h1> principal e utilize <h2>/<h3> para subseções.',
    });
  }

  // 6. Imagens e ALT
  const imgTags = html.match(/<img\b[^>]*>/gi) || [];
  let imagesMissingAlt = 0;
  for (const img of imgTags) {
    const alt = extractAttr(img, 'alt');
    if (alt === null || alt.trim() === '') imagesMissingAlt++;
  }
  if (imagesMissingAlt > 0) {
    issues.push({
      code: 'IMAGES_MISSING_ALT',
      severity: 'warning',
      title: `${imagesMissingAlt} imagem(ns) sem atributo ALT`,
      description: 'Prejudica acessibilidade e indexação em busca por imagens.',
      evidence: `${imagesMissingAlt} de ${imgTags.length} imagens sem alt descritivo.`,
      howToFix: 'Preencha atributos alt descritivos nas imagens informativas.',
    });
  }

  // 7. Dados estruturados JSON-LD
  const hasJsonLd = /<script[^>]+type=["']application\/ld\+json["'][^>]*>/i.test(html);
  if (!hasJsonLd) {
    issues.push({
      code: 'MISSING_JSON_LD',
      severity: 'info',
      title: 'Sem dados estruturados (Schema.org JSON-LD)',
      description: 'Schema.org ajuda buscadores e IAs (GEO) a identificar clínica, procedimentos e FAQs.',
      evidence: 'Nenhum bloco application/ld+json detectado.',
      howToFix: 'Adicione JSON-LD (LocalBusiness / MedicalClinic / FAQPage) com dados reais da empresa.',
    });
  }

  // 8. Conteúdo e Thin Content
  const plainText = stripTags(html);
  const wordCount = plainText ? plainText.split(/\s+/).filter(Boolean).length : 0;
  const contentHash = createHash('sha256').update(plainText.toLowerCase()).digest('hex');
  if (wordCount < 250 && httpStatus < 400) {
    issues.push({
      code: 'THIN_CONTENT',
      severity: 'warning',
      title: `Conteúdo raso (${wordCount} palavras)`,
      description: 'Páginas com poucas palavras tendem a ter baixa relevância orgânica.',
      evidence: `${wordCount} palavras detectadas no corpo visível.`,
      howToFix: 'Amplie a página com respostas úteis, diferenciais, perguntas frequentes e provas reais.',
    });
  }

  // 9. Tempo de resposta
  if (responseTimeMs > 1500) {
    issues.push({
      code: 'SLOW_TTFB',
      severity: 'warning',
      title: `Resposta lenta do servidor (${responseTimeMs}ms)`,
      description: 'TTFB acima de 1500ms impacta negativamente a experiência e o orçamento de rastreamento.',
      evidence: `Tempo medido: ${responseTimeMs}ms`,
      howToFix: 'Ative cache HTTP/CDN, otimize consultas ao banco e reduza bloqueios no SSR.',
    });
  }

  // 10. Extração de links internos e externos
  const anchorTags = html.match(/<a\b[^>]*href\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)[^>]*>/gi) || [];
  const internalSet = new Set<string>();
  const externalSet = new Set<string>();
  for (const a of anchorTags) {
    const href = extractAttr(a, 'href');
    if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
      continue;
    }
    try {
      const resolved = new URL(href, parsedUrl.toString());
      if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
      resolved.hash = '';
      if (resolved.hostname === parsedUrl.hostname) {
        internalSet.add(resolved.toString());
      } else {
        externalSet.add(resolved.toString());
      }
    } catch {
      // ignora href malformado
    }
  }

  // Pontuação objetiva 0–100 baseada nas evidências reais
  let penalty = 0;
  for (const iss of issues) {
    if (iss.severity === 'critical') penalty += 22;
    else if (iss.severity === 'warning') penalty += 9;
    else penalty += 3;
  }
  const score = Math.max(0, Math.min(100, 100 - penalty));

  return {
    url,
    httpStatus,
    responseTimeMs,
    title,
    metaDescription,
    canonicalUrl,
    h1Text,
    h1Count,
    wordCount,
    imagesTotal: imgTags.length,
    imagesMissingAlt,
    internalLinks: [...internalSet].slice(0, 100),
    externalLinks: [...externalSet].slice(0, 100),
    hasJsonLd,
    hasViewport,
    hasOpenGraph,
    hasHreflang,
    isIndexable,
    contentHash,
    score,
    issues,
  };
}

export interface SiteCrawlReport {
  domain: string;
  robotsFound: boolean;
  sitemapFound: boolean;
  pages: AuditedPageResult[];
  overallScore: number;
  issuesCritical: number;
  issuesWarning: number;
  issuesInfo: number;
  durationMs: number;
}

async function safeFetchText(url: string, timeoutMs = 8000): Promise<{ status: number; text: string; ms: number } | null> {
  const check = await assertSafeExternalUrl(url);
  if (!check.safe || !check.normalizedUrl) return null;

  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(check.normalizedUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'BenaveraSearchBot/1.0 (+https://www.benavera.com.br)',
        Accept: 'text/html,application/xhtml+xml,text/plain,application/xml;q=0.9',
      },
    });
    // Validar URL final pós-redirect contra SSRF
    if (res.url && res.url !== check.normalizedUrl) {
      const postRedirectCheck = await assertSafeExternalUrl(res.url);
      if (!postRedirectCheck.safe) return null;
    }
    const text = (await res.text()).slice(0, 500_000);
    return { status: res.status, text, ms: Date.now() - started };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executa um crawl proprietário controlado (até 25 páginas por execução síncrona)
 * respeitando robots.txt, SSRF guard e limites de tempo.
 */
export async function crawlSiteProprietary(params: {
  startUrl: string;
  maxPages?: number;
  respectRobots?: boolean;
}): Promise<SiteCrawlReport> {
  const started = Date.now();
  const check = await assertSafeExternalUrl(params.startUrl);
  if (!check.safe || !check.normalizedUrl || !check.hostname) {
    throw new Error(check.error || 'URL inicial inválida ou bloqueada.');
  }

  const originUrl = new URL(check.normalizedUrl);
  const maxPages = Math.min(25, Math.max(1, params.maxPages ?? 10));
  const respectRobots = params.respectRobots !== false;

  // 1. Ler robots.txt
  let robotsRules: RobotsRules = { disallow: [], sitemaps: [] };
  let robotsFound = false;
  const robotsRes = await safeFetchText(`${originUrl.origin}/robots.txt`, 5000);
  if (robotsRes && robotsRes.status === 200) {
    robotsFound = true;
    robotsRules = parseRobotsTxt(robotsRes.text);
  }

  // 2. Descobrir sitemap.xml (sem erro fatal se ausente)
  let sitemapFound = false;
  const sitemapCandidates = robotsRules.sitemaps.length > 0 ? robotsRules.sitemaps.slice(0, 1) : [`${originUrl.origin}/sitemap.xml`];
  const queue: string[] = [check.normalizedUrl];
  const queuedSet = new Set<string>([check.normalizedUrl]);

  for (const smUrl of sitemapCandidates) {
    const smRes = await safeFetchText(smUrl, 5000);
    if (smRes && smRes.status === 200 && smRes.text.includes('<loc>')) {
      sitemapFound = true;
      const locs = [...smRes.text.matchAll(/<loc>([\s\S]*?)<\/loc>/gi)].map((m) => m[1].trim());
      for (const loc of locs.slice(0, maxPages * 2)) {
        try {
          const u = new URL(loc);
          if (u.hostname === originUrl.hostname && !queuedSet.has(u.toString())) {
            queuedSet.add(u.toString());
            queue.push(u.toString());
          }
        } catch {
          // ignora loc malformado
        }
      }
    }
  }

  const visited = new Set<string>();
  const pages: AuditedPageResult[] = [];
  const seenHashes = new Map<string, string>();

  while (queue.length > 0 && pages.length < maxPages) {
    const nextUrl = queue.shift()!;
    if (visited.has(nextUrl)) continue;
    visited.add(nextUrl);

    const parsedNext = new URL(nextUrl);
    if (respectRobots && !isUrlAllowedByRobots(parsedNext.pathname, robotsRules)) {
      continue;
    }

    const res = await safeFetchText(nextUrl, 8000);
    if (!res) continue;

    const audited = auditHtmlDocument({
      url: nextUrl,
      html: res.text,
      httpStatus: res.status,
      responseTimeMs: res.ms,
    });

    // Deduplicação de conteúdo entre páginas do mesmo domínio
    const prevSameHash = seenHashes.get(audited.contentHash);
    if (prevSameHash && audited.wordCount >= 50) {
      audited.issues.push({
        code: 'DUPLICATE_CONTENT',
        severity: 'warning',
        title: 'Conteúdo duplicado detectado',
        description: 'O conteúdo textual é idêntico ao de outra URL já rastreada.',
        evidence: `Idêntico a ${prevSameHash}`,
        howToFix: 'Diferencie o conteúdo ou aponte a tag canonical para a página principal.',
      });
      audited.score = Math.max(0, audited.score - 9);
    } else {
      seenHashes.set(audited.contentHash, nextUrl);
    }

    pages.push(audited);

    for (const internalLink of audited.internalLinks) {
      if (queuedSet.size >= maxPages * 3) break;
      if (!queuedSet.has(internalLink) && !/\.(pdf|jpg|jpeg|png|gif|svg|webp|zip|css|js)$/i.test(internalLink)) {
        queuedSet.add(internalLink);
        queue.push(internalLink);
      }
    }
  }

  let issuesCritical = 0;
  let issuesWarning = 0;
  let issuesInfo = 0;
  let totalScore = 0;

  for (const p of pages) {
    totalScore += p.score;
    for (const iss of p.issues) {
      if (iss.severity === 'critical') issuesCritical++;
      else if (iss.severity === 'warning') issuesWarning++;
      else issuesInfo++;
    }
  }

  return {
    domain: originUrl.hostname,
    robotsFound,
    sitemapFound,
    pages,
    overallScore: pages.length > 0 ? Math.round(totalScore / pages.length) : 0,
    issuesCritical,
    issuesWarning,
    issuesInfo,
    durationMs: Date.now() - started,
  };
}
