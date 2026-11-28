// tests/benavera-core-security.test.ts
// Testes de Regressão, Isolamento Multi-Tenant, ABAC, LGPD, Quotas e Proteção Anti-SSRF (Seções 21 & 23)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateAccessPolicy,
  isPrivateOrReservedIp,
  isValidUuid,
  redactSensitiveFields,
  validateExternalUrlSyntax,
} from '../src/lib/core/security';
import { evaluateQuotaLimit } from '../src/lib/core/quotas';

describe('Benavera Core — Isolamento Multi-Tenant, RBAC/ABAC e LGPD', () => {
  const clinicA = '11111111-1111-4111-a111-111111111111';
  const clinicB = '22222222-2222-4222-a222-222222222222';

  it('bloqueia estritamente tentativa de acesso cross-tenant entre clínicas distintas', () => {
    const res = evaluateAccessPolicy({
      actorRole: 'CLINIC_ADMIN',
      actorClinicId: clinicA,
      targetClinicId: clinicB,
      resource: 'clinic_crm_deals',
      action: 'read',
    });
    assert.equal(res.allowed, false);
    assert.match(res.reason, /multi-tenant/i);
  });

  it('garante que política ABAC DENY prevalece sobre ALLOW', () => {
    const res = evaluateAccessPolicy(
      {
        actorRole: 'CLINIC_ADMIN',
        actorClinicId: clinicA,
        targetClinicId: clinicA,
        resource: 'studio_records',
        action: 'export',
      },
      [
        { clinicId: clinicA, role: 'CLINIC_ADMIN', resource: '*', action: '*', effect: 'ALLOW' },
        { clinicId: clinicA, role: 'CLINIC_ADMIN', resource: 'studio_records', action: 'export', effect: 'DENY' },
      ]
    );
    assert.equal(res.allowed, false);
    assert.match(res.reason, /ABAC/i);
  });

  it('separa dados clínicos (LGPD Art. 11) e financeiros por papel autorizado', () => {
    const attendantClinical = evaluateAccessPolicy({
      actorRole: 'CLINIC_ATTENDANT',
      actorClinicId: clinicA,
      targetClinicId: clinicA,
      resource: 'studio_records',
      action: 'read',
      dataClassification: 'CLINICAL',
    });
    assert.equal(attendantClinical.allowed, false);

    // Até mesmo BENAVERA_ADMIN não tem acesso irrestrito a registros classificados como CLINICAL
    const adminClinical = evaluateAccessPolicy({
      actorRole: 'BENAVERA_ADMIN',
      actorClinicId: null,
      targetClinicId: clinicA,
      resource: 'studio_records',
      action: 'read',
      dataClassification: 'CLINICAL',
    });
    assert.equal(adminClinical.allowed, false);

    const clinicAdminClinical = evaluateAccessPolicy({
      actorRole: 'CLINIC_ADMIN',
      actorClinicId: clinicA,
      targetClinicId: clinicA,
      resource: 'studio_records',
      action: 'read',
      dataClassification: 'CLINICAL',
    });
    assert.equal(clinicAdminClinical.allowed, true);

    const redacted = redactSensitiveFields(
      { nome: 'Ana', diagnostico: 'Prótese total', margem_liquida: 4200 },
      'CLINIC_ATTENDANT',
      { nome: 'COMMERCIAL', diagnostico: 'CLINICAL', margem_liquida: 'FINANCIAL' }
    );
    assert.equal(redacted.nome, 'Ana');
    assert.equal(redacted.diagnostico, '[RESTRITO_CLINICO]');
    assert.equal(redacted.margem_liquida, '[RESTRITO_FINANCEIRO]');
  });

  it('valida UUID estritamente para evitar erros 500 de cast SQL', () => {
    assert.equal(isValidUuid(clinicA), true);
    assert.equal(isValidUuid('BEN-2026-308307'), false);
    assert.equal(isValidUuid("'; DROP TABLE users; --"), false);
    assert.equal(isValidUuid(''), false);
  });
});

describe('Benavera Core — Proteção Anti-SSRF (Search Crawler & Flow HTTP)', () => {
  const maliciousUrls = [
    'http://127.0.0.1/admin',
    'http://localhost:3000/api/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/internal',
    'http://172.16.0.5/metrics',
    'http://192.168.1.1/router',
    'http://[::1]/secret',
    'http://metadata.google.internal/computeMetadata/v1/',
    'http://db.service.local/dump',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://user:pass@clinicapublica.com.br/',
  ];

  it('bloqueia todos os vetores SSRF internos, loopback, cloud metadata e protocolos inválidos', () => {
    for (const url of maliciousUrls) {
      const check = validateExternalUrlSyntax(url);
      assert.equal(check.safe, false, `URL maliciosa deveria ter sido bloqueada: ${url}`);
    }
  });

  it('permite URLs públicas HTTP/HTTPS legítimas e detecta IPs privados corretamente', () => {
    assert.equal(validateExternalUrlSyntax('https://www.benavera.com.br/clinicas').safe, true);
    assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  });
});

describe('Benavera Core — Controle de Consumo e Quotas (Seção 26)', () => {
  it('dispara alerta em >= 80% e aplica corte automático (hardStop) acima de 100%', () => {
    const warn = evaluateQuotaLimit({ used: 80, requested: 5, monthlyLimit: 100, hardStop: true, alertThresholdPct: 80 });
    assert.equal(warn.allowed, true);
    assert.equal(warn.alertTriggered, true);
    assert.equal(warn.usagePct, 85);

    const blocked = evaluateQuotaLimit({ used: 95, requested: 10, monthlyLimit: 100, hardStop: true, alertThresholdPct: 80 });
    assert.equal(blocked.allowed, false);

    const softOver = evaluateQuotaLimit({ used: 95, requested: 10, monthlyLimit: 100, hardStop: false, alertThresholdPct: 80 });
    assert.equal(softOver.allowed, true);
    assert.equal(softOver.alertTriggered, true);
  });
});
