import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import {
  buildSomaContaBancaria,
  clearSomaTokenCache,
  detectSomaEnvironment,
  encodeSomaOptionId,
  formatSomaDateBR,
  getSomaEnvStatus,
  normalizeSomaCpf,
  normalizeSomaPhone,
  parseSomaOptionId,
  resolveSomaPix,
  sanitizeSomaPersonName,
  somaAdapter,
  testSomaConnection,
} from '../src/lib/partners/soma';
import {
  getSomaJornadaStatusMeta,
  getSomaPropostaStatusMeta,
  IBGE_UF_CODES,
  normalizeSomaEstadoCivil,
  resolveIbgeUfCode,
  SOMA_CONSULTA_STATUSES,
  SOMA_JORNADA_STATUSES,
} from '../src/lib/partners/soma-catalogs';
import {
  parseSomaWebhookPayload,
  verifySomaWebhookAuthToken,
  verifySomaWebhookSignature,
} from '../src/lib/partners/soma-webhook';
import { getAdapter, listRegisteredSlugs } from '../src/lib/partners/registry';
import type { HubApplicant } from '../src/lib/partners/types';

const SOMA_ENV_KEYS = [
  'SOMA_CLIENT_ID',
  'SOMA_CLIENT_SECRET',
  'SOMA_BASE_URL',
  'SOMA_WEBHOOK_SECRET',
  'SOMA_WEBHOOK_TOKEN',
  'SOMA_TIMEOUT_MS',
] as const;

function withEnv(
  overrides: Partial<Record<(typeof SOMA_ENV_KEYS)[number], string | undefined>>,
  fn: () => Promise<void> | void
) {
  const backup: Record<string, string | undefined> = {};
  for (const key of SOMA_ENV_KEYS) {
    backup[key] = process.env[key];
    if (key in overrides) {
      const val = overrides[key];
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }
  clearSomaTokenCache();

  const restore = () => {
    for (const key of SOMA_ENV_KEYS) {
      if (backup[key] === undefined) delete process.env[key];
      else process.env[key] = backup[key];
    }
    clearSomaTokenCache();
  };

  try {
    const res = fn();
    if (res && typeof (res as Promise<void>).then === 'function') {
      return (res as Promise<void>).finally(restore);
    }
    restore();
    return;
  } catch (err) {
    restore();
    throw err;
  }
}

function mockFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
  fn: () => Promise<void>
): Promise<void> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init);
  }) as typeof fetch;

  return fn().finally(() => {
    globalThis.fetch = originalFetch;
  });
}

const SAMPLE_APPLICANT: HubApplicant = {
  applicationId: '22222222-2222-4222-8222-222222222222',
  protocol: 'BV-2026-88001',
  categoria: 'Odontologia',
  procedimento: 'Prótese Protocolo',
  creditModality: 'CLT_CONSIGNADO_FGTS_INSS',
  valorTratamento: 10000,
  entrada: 0,
  valorFinanciado: 10000,
  patient: {
    nome: "Maria D'Ávila da Silva",
    cpf: '012.345.678-90',
    email: 'maria@example.com',
    celular: '+55 (11) 98765-4321',
    cep: '01310-100',
    logradouro: 'Avenida Paulista',
    numero: '1000',
    complemento: 'Apto 52',
    bairro: 'Bela Vista',
    cidade: 'São Paulo',
    estado: 'SP',
    dataNascimento: '1990-03-15',
    nomeMae: 'Ana da Silva',
    sexo: 'FEMININO',
  },
};

test('registry registers soma alongside parcelex, konsiga, and presenca', () => {
  const slugs = listRegisteredSlugs();
  assert.ok(slugs.includes('soma'));
  assert.ok(slugs.includes('presenca'));
  assert.ok(slugs.includes('konsiga'));
  assert.ok(slugs.includes('parcelex'));
  assert.equal(getAdapter('soma'), somaAdapter);
});

test('isConfigured and env status validate credentials, HTTPS URL, and live/hml detection', () => {
  withEnv({ SOMA_CLIENT_ID: undefined, SOMA_CLIENT_SECRET: undefined, SOMA_WEBHOOK_SECRET: undefined }, () => {
    assert.equal(somaAdapter.isConfigured(), false);
    const st = getSomaEnvStatus();
    assert.equal(st.configured, false);
    assert.equal(st.webhookConfigured, false);
    assert.equal(st.webhookPath, '/api/webhooks/soma');
  });

  withEnv(
    {
      SOMA_CLIENT_ID: 'soma_live_3f9c2a71b8',
      SOMA_CLIENT_SECRET: 'soma_sk_8d41e0c2f7a94b6e1c3a',
      SOMA_WEBHOOK_SECRET: 'whsec_soma_secret_123',
      SOMA_BASE_URL: undefined,
    },
    () => {
      assert.equal(somaAdapter.isConfigured(), true);
      assert.equal(detectSomaEnvironment('soma_live_3f9c2a71b8'), 'live');
      assert.equal(detectSomaEnvironment('soma_hml_3f9c2a71b8'), 'hml');
      const st = getSomaEnvStatus();
      assert.equal(st.configured, true);
      assert.equal(st.environment, 'live');
      assert.equal(st.webhookConfigured, true);
    }
  );

  withEnv(
    {
      SOMA_CLIENT_ID: 'soma_live_abc',
      SOMA_CLIENT_SECRET: 'soma_sk_xyz',
      SOMA_BASE_URL: 'http://insecure.somabp2.local',
    },
    () => {
      assert.equal(somaAdapter.isConfigured(), false);
    }
  );
});

test('formatters, IBGE UF map, bank account rules (321BANK vs UY3/CELCOIN/J17), and optionId roundtrip', () => {
  assert.equal(normalizeSomaCpf('1234567890'), '01234567890');
  assert.equal(normalizeSomaPhone('+55 (11) 98765-4321'), '11987654321');
  assert.equal(sanitizeSomaPersonName("Maria D'Ávila 123!"), "Maria D'Ávila");
  assert.equal(formatSomaDateBR('1990-03-15'), '15/03/1990');
  assert.equal(normalizeSomaEstadoCivil('CASADO(A)'), 'CASADO');
  assert.equal(normalizeSomaEstadoCivil('UNIÃO ESTÁVEL'), 'UNIAO_ESTAVEL');
  assert.equal(normalizeSomaEstadoCivil('SEPARADO JUDICIALMENTE'), 'SEPARADO');

  // All 27 Brazilian states mapped to IBGE codes
  assert.equal(Object.keys(IBGE_UF_CODES).length, 27);
  assert.equal(resolveIbgeUfCode('sp'), 35);
  assert.equal(resolveIbgeUfCode('DF'), 53);

  // PIX classification
  assert.deepEqual(resolveSomaPix('012.345.678-90'), { conTipoPix: 'CPF', conChavePix: '01234567890' });
  assert.deepEqual(resolveSomaPix('maria@email.com'), { conTipoPix: 'EMAIL', conChavePix: 'maria@email.com' });
  assert.deepEqual(resolveSomaPix('(11) 98765-4321'), { conTipoPix: 'TELEFONE', conChavePix: '11987654321' });

  // 321BANK enforces AGENCIA_CONTA instead of PIX key
  const bank321 = buildSomaContaBancaria({
    bancarizadora: '321BANK',
    chavePix: '01234567890',
    codigoBanco: '341',
    agencia: '0001',
    conta: '12345-6',
  });
  assert.equal(bank321.conTipoPix, 'AGENCIA_CONTA');
  assert.equal(bank321.conChavePix, null);
  assert.equal(bank321.conBancoId, 341);
  assert.equal(bank321.conConta, '12345');
  assert.equal(bank321.conDigitoConta, '6');

  // UY3 / CELCOIN / J17 allow PIX key
  const bankUy3 = buildSomaContaBancaria({
    bancarizadora: 'UY3',
    chavePix: '012.345.678-90',
  });
  assert.equal(bankUy3.conTipoPix, 'CPF');
  assert.equal(bankUy3.conChavePix, '01234567890');

  const optId = encodeSomaOptionId({
    mode: 'jornada',
    parentId: '9a8b7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d',
    simId: '4e7a9b21-6c3d-4f8e-a1b2-9d8c7e6f5a40',
    bancarizadora: 'UY3',
  });
  assert.deepEqual(parseSomaOptionId(optId), {
    mode: 'jornada',
    parentId: '9a8b7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d',
    simId: '4e7a9b21-6c3d-4f8e-a1b2-9d8c7e6f5a40',
    bancarizadora: 'UY3',
  });
});

test('Soma BP2 jornada, consulta, and proposta statuses map cleanly', () => {
  assert.equal(Object.keys(SOMA_JORNADA_STATUSES).length, 9);
  assert.equal(Object.keys(SOMA_CONSULTA_STATUSES).length, 8);
  assert.equal(getSomaJornadaStatusMeta(7).step, 'AGUARDANDO_ACEITE');
  assert.equal(getSomaJornadaStatusMeta(2).step, 'MARGEM_ELEGIVEL');
  assert.equal(getSomaJornadaStatusMeta(4).normalized, 'APPROVED');
  assert.equal(getSomaJornadaStatusMeta(5).normalized, 'DENIED');
  assert.equal(getSomaJornadaStatusMeta(8).normalized, 'ABANDONED');
  assert.equal(getSomaJornadaStatusMeta(9).normalized, 'CANCELLED');

  assert.equal(getSomaPropostaStatusMeta('Paga').normalized, 'APPROVED');
  assert.equal(getSomaPropostaStatusMeta('Paga').isDisbursed, true);
  assert.equal(
    getSomaPropostaStatusMeta('Em andamento', { proIntegradaEm: '2026-12-10T10:00:00Z' }).normalized,
    'APPROVED'
  );
  assert.equal(
    getSomaPropostaStatusMeta('Cancelada', { proCanceladaEm: '2026-12-10T10:00:00Z' }).normalized,
    'CANCELLED'
  );
  assert.equal(getSomaPropostaStatusMeta('Aguardando Assinatura').step, 'AGUARDANDO_ASSINATURA');
});

test('HMAC-SHA256 webhook verification (official Soma spec) and 4-event parser work accurately', () => {
  const secret = 'soma_wh_secret_abcdef123456';
  const nowSec = 1797200000;
  const rawBody = JSON.stringify({
    id: 'evt_3c9e1f7a-2b4d-4e8a-9f61-7d2c5b8a0e14',
    tipo: 'PROPOSTA_STATUS_ALTERADO',
    criadoEm: '2026-12-13T18:00:00.000Z',
    dados: {
      proId: 'pro-uuid-123',
      proCpf: '01234567890',
      proStatusId: 10,
      proStatusNome: 'Paga',
      proLinkAssinatura: 'https://assinar.somabp2.com.br/abc',
      proMotivoCancelamento: null,
      proCanceladaEm: null,
      proIntegradaEm: '2026-12-13T18:00:00.000Z',
    },
  });

  const validSig = createHmac('sha256', secret).update(`${nowSec}.${rawBody}`).digest('hex');

  assert.equal(
    verifySomaWebhookSignature(rawBody, { timestamp: String(nowSec), signature: validSig }, secret, nowSec + 10),
    true
  );
  // Reject replay older than 5 minutes (>300s)
  assert.equal(
    verifySomaWebhookSignature(rawBody, { timestamp: String(nowSec), signature: validSig }, secret, nowSec + 305),
    false
  );
  // Reject tampered payload
  assert.equal(
    verifySomaWebhookSignature(rawBody + ' ', { timestamp: String(nowSec), signature: validSig }, secret, nowSec),
    false
  );

  // Optional auth token check
  assert.equal(verifySomaWebhookAuthToken({ authorization: 'Bearer tok123' }, 'tok123'), true);
  assert.equal(verifySomaWebhookAuthToken({ apiKey: 'tok123' }, 'tok123'), true);
  assert.equal(verifySomaWebhookAuthToken({ authorization: 'Bearer wrong' }, 'tok123'), false);

  // Parse PROPOSTA_STATUS_ALTERADO
  const evtProp = parseSomaWebhookPayload(rawBody);
  assert.equal(evtProp.kind, 'PROPOSTA_STATUS_ALTERADO');
  if (evtProp.kind === 'PROPOSTA_STATUS_ALTERADO') {
    assert.equal(evtProp.eventId, 'evt_3c9e1f7a-2b4d-4e8a-9f61-7d2c5b8a0e14');
    assert.equal(evtProp.proId, 'pro-uuid-123');
    assert.equal(evtProp.proLinkAssinatura, 'https://assinar.somabp2.com.br/abc');
  }

  // Parse JORNADA_STATUS_ALTERADO
  const evtJornada = parseSomaWebhookPayload(
    JSON.stringify({
      id: 'evt_jornada_1',
      tipo: 'JORNADA_STATUS_ALTERADO',
      criadoEm: '2026-12-13T18:01:00.000Z',
      dados: {
        jornadaId: 'jor-123',
        statusId: 2,
        statusNome: 'Elegível',
        cpf: '01234567890',
        nome: 'Maria',
        linkAceite: null,
        assinadoEm: '2026-12-13T18:00:30.000Z',
        bancaElegivel: 'CELCOIN',
        margemDisponivel: 420.5,
        acoes: ['SIMULAR', 'EXPLORAR_PROXIMA_BANCA'],
        etapas: [],
        simulacoes: [],
      },
    })
  );
  assert.equal(evtJornada.kind, 'JORNADA_STATUS_ALTERADO');
  if (evtJornada.kind === 'JORNADA_STATUS_ALTERADO') {
    assert.equal(evtJornada.bancaElegivel, 'CELCOIN');
    assert.equal(evtJornada.margemDisponivel, 420.5);
  }
});

test('OAuth2 token is cached across calls, refreshed once on 401, and quote/getStatus/cancel/testConnection work', async () => {
  let tokenRequests = 0;
  let forceFirstProposal401 = true;

  await withEnv(
    {
      SOMA_CLIENT_ID: 'soma_live_3f9c2a71b8',
      SOMA_CLIENT_SECRET: 'soma_sk_8d41e0c2f7a94b6e1c3a',
    },
    async () => {
      await mockFetch(
        (url, init) => {
          const headers = new Headers(init?.headers);
          if (url.endsWith('/auth/oauth/token')) {
            tokenRequests++;
            const body = JSON.parse(String(init?.body || '{}'));
            assert.equal(body.grantType, 'client_credentials');
            assert.equal(body.clientId, 'soma_live_3f9c2a71b8');
            return new Response(
              JSON.stringify({
                accessToken: `jwt-token-${tokenRequests}`,
                tokenType: 'Bearer',
                accessExpiraEm: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
              }),
              { status: 200 }
            );
          }

          if (url.endsWith('/v2/privado/externo/consultas-unificadas')) {
            assert.equal(headers.get('Authorization'), 'Bearer jwt-token-1');
            return new Response(
              JSON.stringify({
                jornadaId: '9a8b7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d',
                statusId: 2,
                statusNome: 'Elegível',
                cpf: '01234567890',
                nome: "Maria D'Ávila da Silva",
                celular: '11987654321',
                linkAceite: null,
                assinadoEm: '2026-12-13T12:00:00.000Z',
                reaproveitada: true,
                acoes: ['SIMULAR'],
                criadoEm: '2026-12-13T11:55:00.000Z',
              }),
              { status: 200 }
            );
          }

          if (url.endsWith('/v2/privado/externo/consultas-unificadas/9a8b7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d')) {
            return new Response(
              JSON.stringify({
                jornadaId: '9a8b7c6d-5e4f-4a3b-2c1d-0e9f8a7b6c5d',
                statusId: 2,
                statusNome: 'Elegível',
                cpf: '01234567890',
                nome: "Maria D'Ávila da Silva",
                celular: '11987654321',
                linkAceite: null,
                assinadoEm: '2026-12-13T12:00:00.000Z',
                finalizadoEm: null,
                bancaElegivel: 'UY3',
                margemDisponivel: 450,
                margemValidaAte: '2026-12-14T00:00:00.000Z',
                proximaBanca: 'CELCOIN',
                acoes: ['SIMULAR'],
                etapas: [],
                simulacoes: [],
                criadoEm: '2026-12-13T11:55:00.000Z',
              }),
              { status: 200 }
            );
          }

          if (url.endsWith('/v2/privado/externo/consultas-unificadas/simulacoes')) {
            return new Response(
              JSON.stringify({
                simId: '4e7a9b21-6c3d-4f8e-a1b2-9d8c7e6f5a40',
                simConsultaId: 'con-1',
                simBancarizadora: 'UY3',
                simValorDivida: 16200,
                simValorLiquido: 9874.12,
                simValorSolicitado: 450,
                simTaxaMensal: 3.49,
                simCetMensal: 3.71,
                simValorParcela: 450,
                simPrazo: 36,
              }),
              { status: 200 }
            );
          }

          if (url.endsWith('/v2/privado/externo/propostas/pro-uuid-1')) {
            if (forceFirstProposal401) {
              forceFirstProposal401 = false;
              return new Response(JSON.stringify({ message: 'Token expirado' }), { status: 401 });
            }
            assert.equal(headers.get('Authorization'), 'Bearer jwt-token-2');
            return new Response(
              JSON.stringify({
                proId: 'pro-uuid-1',
                proBancarizadora: 'UY3',
                proNumBancarizadora: '991122',
                proStatusId: 10,
                proStatusNome: 'Paga',
                proValorLiquido: 9874.12,
                proValorTotal: 16200,
                proPeriodo: 36,
                proLinkAssinatura: 'https://assinar.somabp2.com.br/pro-uuid-1',
                proMotivoCancelamento: null,
                proCanceladaEm: null,
                proIntegradaEm: '2026-12-13T18:00:00.000Z',
              }),
              { status: 200 }
            );
          }

          if (url.endsWith('/v2/privado/externo/propostas/cancelar')) {
            return new Response(JSON.stringify({ sucesso: true }), { status: 200 });
          }

          if (url.endsWith('/integracao/externo/webhook')) {
            return new Response(
              JSON.stringify({
                url: 'https://www.benavera.com.br/api/webhooks/soma',
                secret: 'whsec_123',
                authTipo: 'none',
                authTokenDefinido: false,
                authHeader: null,
                eventos: ['PROPOSTA_STATUS_ALTERADO', 'JORNADA_STATUS_ALTERADO'],
                ativo: true,
              }),
              { status: 200 }
            );
          }

          return new Response('Not found', { status: 404 });
        },
        async () => {
          // 1) Quote reuses cached token across 3 API calls (init -> get -> simulate)
          const q = await somaAdapter.quote(SAMPLE_APPLICANT, new AbortController().signal);
          assert.equal(q.status, 'OFFERS');
          assert.equal(q.offers.length, 1);
          assert.equal(q.offers[0].parcelas, 36);
          assert.equal(q.offers[0].valorParcela, 450);
          assert.equal(q.offers[0].valorFinanciado, 9874.12);
          assert.equal(tokenRequests, 1);

          // 2) getStatus hits 401 once, refreshes token automatically, and returns APPROVED
          const st = await somaAdapter.getStatus('pro-uuid-1');
          assert.equal(tokenRequests, 2);
          assert.equal(st.normalized, 'APPROVED');
          assert.equal(st.raw.isDisbursed, true);
          assert.equal(st.raw.proLinkAssinatura, 'https://assinar.somabp2.com.br/pro-uuid-1');

          // 3) cancel calls official endpoint
          await somaAdapter.cancel('pro-uuid-1');

          // 4) testSomaConnection reuses refreshed token #2
          const conn = await testSomaConnection();
          assert.equal(conn.ok, true);
          assert.equal(conn.environment, 'live');
          assert.equal(conn.webhookActive, true);
          assert.equal(tokenRequests, 2);
        }
      );
    }
  );
});
