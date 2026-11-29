// tests/benavera-search-seo.test.ts
// Testes do Benavera Search (Parser robots.txt + Auditor Técnico SEO Proprietário 20+ checks)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { auditHtmlDocument, isUrlAllowedByRobots, parseRobotsTxt } from '../src/lib/search/auditor';

describe('Benavera Search — Parser de robots.txt e Auditoria Técnica SEO', () => {
  it('respeita regras Disallow de robots.txt e extrai Sitemaps', () => {
    const robots = parseRobotsTxt(`
      User-agent: *
      Disallow: /admin/
      Disallow: /privado
      Sitemap: https://clinicamodelo.com.br/sitemap.xml
    `);
    assert.equal(isUrlAllowedByRobots('/implantes-dentarios', robots), true);
    assert.equal(isUrlAllowedByRobots('/admin/usuarios', robots), false);
    assert.equal(isUrlAllowedByRobots('/privado/relatorio', robots), false);
    assert.deepEqual(robots.sitemaps, ['https://clinicamodelo.com.br/sitemap.xml']);
  });

  it('detecta falhas técnicas críticas e gera evidências + correções objetivas', () => {
    const badHtml = `
      <html><head></head><body>
        <img src="/foto.jpg" />
        <a href="/sobre">Sobre</a>
        <a href="https://externo.org/ref">Ref</a>
        <p>Texto curto.</p>
      </body></html>
    `;
    const audit = auditHtmlDocument({
      url: 'http://clinica-exemplo.com.br/',
      html: badHtml,
      httpStatus: 200,
      responseTimeMs: 2200,
    });

    const codes = new Set(audit.issues.map((i) => i.code));
    assert.ok(codes.has('NO_HTTPS'));
    assert.ok(codes.has('MISSING_TITLE'));
    assert.ok(codes.has('MISSING_H1'));
    assert.ok(codes.has('MISSING_META_DESCRIPTION'));
    assert.ok(codes.has('MISSING_CANONICAL'));
    assert.ok(codes.has('IMAGES_MISSING_ALT'));
    assert.ok(codes.has('SLOW_TTFB'));
    assert.ok(codes.has('THIN_CONTENT'));
    assert.ok(audit.score < 40);
    assert.equal(audit.internalLinks.length, 1);
    assert.equal(audit.externalLinks.length, 1);
  });

  it('pontua alto (≥ 95) página bem otimizada com HTTPS, canonical, H1 único, ALT e JSON-LD', () => {
    const longBody = 'Tratamento odontológico especializado com acompanhamento clínico completo e opções transparentes. '.repeat(30);
    const goodHtml = `
      <!doctype html>
      <html lang="pt-BR">
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>Implante Dentário em Curitiba — Clínica Modelo Saúde</title>
          <meta name="description" content="Conheça como funciona o tratamento de implante dentário na Clínica Modelo com avaliação completa, planejamento digital e atendimento humanizado." />
          <link rel="canonical" href="https://clinicamodelo.com.br/implante" />
          <script type="application/ld+json">{"@context":"https://schema.org","@type":"MedicalClinic","name":"Clínica Modelo"}</script>
        </head>
        <body>
          <h1>Implante Dentário em Curitiba</h1>
          <img src="/clinica.webp" alt="Consultório odontológico moderno" />
          <p>${longBody}</p>
        </body>
      </html>
    `;
    const audit = auditHtmlDocument({
      url: 'https://clinicamodelo.com.br/implante',
      html: goodHtml,
      httpStatus: 200,
      responseTimeMs: 180,
    });

    assert.equal(audit.issues.length, 0, `Issues inesperadas: ${JSON.stringify(audit.issues)}`);
    assert.equal(audit.score, 100);
    assert.equal(audit.hasJsonLd, true);
    assert.equal(audit.isIndexable, true);
  });
});
