import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildPresencaDadosBancarios,
  buildPresencaEndereco,
  consultPresencaCltMargin,
  consultPresencaCltVinculos,
  createPresencaOperation,
  detectPresencaKeyEnvironment,
  encodePresencaOptionId,
  generatePresencaCltTerm,
  getPresencaEnvStatus,
  getPresencaFormalizationLink,
  mapCltTablesToHubOffers,
  normalizePresencaCpf,
  parsePresencaOptionId,
  presencaAdapter,
  resolvePresencaPixKey,
  simulatePresencaCltTables,
  simulatePresencaFgtsAllTables,
  splitBrazilianPhone,
  testPresencaConnection,
} from '../src/lib/partners/presenca';
import {
  classifyPresencaError,
  getPresencaStatusMeta,
  normalizePresencaStatus,
  PRESENCA_OPERATION_STATUSES,
  PRESENCA_PRODUCTS,
} from '../src/lib/partners/presenca-catalogs';
import {
  isValidPresencaWebhookToken,
  parsePresencaWebhookPayload,
} from '../src/lib/partners/presenca-webhook';
import { getAdapter, listRegisteredSlugs } from '../src/lib/partners/registry';
import type { HubApplicant } from '../src/lib/partners/types';

const PRESENCA_ENV_KEYS = [
  'PRESENCA_API_KEY',
  'PRESENCA_BASE_URL',
  'PRESENCA_WEBHOOK_TOKEN',
  'PRESENCA_TIMEOUT_MS',
  'PRESENCA_TENANT_ID',
  'PRESENCA_ANALYTICS_URL',
] as const;

function withEnv(
  overrides: Partial<Record<(typeof PRESENCA_ENV_KEYS)[number], string | undefined>>,
  fn: () => Promise<void> | void
) {
  const backup: Record<string, string | undefined> = {};
  for (const key of PRESENCA_ENV_KEYS) {
    backup[key] = process.env[key];
    if (key in overrides) {
      const val = overrides[key];
      if (val === undefined) delete process.env[key];
      else process.env[key] = val;
    }
  }

  const restore = () => {
    for (const key of PRESENCA_ENV_KEYS) {
      if (backup[key] === undefined) delete process.env[key];
      else process.env[key] = backup[key];
    }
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
  applicationId: '11111111-1111-4111-8111-111111111111',
  protocol: 'BV-2026-99001',
  categoria: 'Odontologia',
  procedimento: 'Implante Dentário',
  creditModality: 'CLT_CONSIGNADO_FGTS_INSS',
  valorTratamento: 5000,
  entrada: 0,
  valorFinanciado: 5000,
  patient: {
    nome: 'João da Silva',
    cpf: '012.345.678-90',
    email: 'joao@example.com',
    celular: '(11) 98888-7777',
    cep: '01001-000',
    logradouro: 'Praça da Sé',
    numero: '100',
    complemento: 'Apto 2',
    bairro: 'Sé',
    cidade: 'São Paulo',
    estado: 'sp',
    dataNascimento: '1990-05-15',
    nomeMae: 'Maria da Silva',
    sexo: 'MASCULINO',
  },
};

test('registry registers presenca alongside parcelex and konsiga', () => {
  const slugs = listRegisteredSlugs();
  assert.ok(slugs.includes('presenca'));
  assert.ok(slugs.includes('parcelex'));
  assert.ok(slugs.includes('konsiga'));
  assert.equal(getAdapter('presenca'), presencaAdapter);
});

test('isConfigured and env status validate HTTPS URL and detect live/hml key environment', () => {
  withEnv({ PRESENCA_API_KEY: undefined, PRESENCA_BASE_URL: undefined, PRESENCA_WEBHOOK_TOKEN: undefined }, () => {
    assert.equal(presencaAdapter.isConfigured(), false);
    const st = getPresencaEnvStatus();
    assert.equal(st.configured, false);
    assert.equal(st.environment, 'unconfigured');
    assert.equal(st.webhookConfigured, false);
  });

  withEnv(
    {
      PRESENCA_API_KEY: 'pbk_live_abc123_secret999',
      PRESENCA_BASE_URL: undefined,
      PRESENCA_WEBHOOK_TOKEN: 'a'.repeat(40),
    },
    () => {
      assert.equal(presencaAdapter.isConfigured(), true);
      assert.equal(detectPresencaKeyEnvironment('pbk_live_abc123_secret999'), 'live');
      assert.equal(detectPresencaKeyEnvironment('pbk_hml_abc123_secret999'), 'hml');
      const st = getPresencaEnvStatus();
      assert.equal(st.configured, true);
      assert.equal(st.environment, 'live');
      assert.equal(st.webhookConfigured, true);
    }
  );

  withEnv(
    {
      PRESENCA_API_KEY: 'pbk_hml_abc_def',
      PRESENCA_BASE_URL: 'http://insecure.presenca.local',
    },
    () => {
      assert.equal(presencaAdapter.isConfigured(), false);
    }
  );
});

test('CPF, phone, address, PIX key, and optionId helpers respect official Presença rules', () => {
  // Leading zero preserved on CPF
  assert.equal(normalizePresencaCpf('1234567890'), '01234567890');
  assert.equal(normalizePresencaCpf('012.345.678-90'), '01234567890');

  // Phone splits cleanly including +55 prefix
  assert.deepEqual(splitBrazilianPhone('+55 (11) 98888-7777'), {
    ddd: '11',
    numero: '988887777',
    fullDigits: '11988887777',
  });

  // Address subfields are NEVER null
  const addr = buildPresencaEndereco({ cep: null, logradouro: null, numero: null, estado: 'sp' });
  assert.deepEqual(addr, {
    cep: '',
    rua: '',
    numero: '',
    complemento: '',
    cidade: '',
    estado: 'SP',
    bairro: '',
  });

  // PIX key classification follows official rules (1=CPF, 3=Email, 4=Formatted Phone, 5=Random UUID)
  assert.deepEqual(resolvePresencaPixKey('012.345.678-90'), { chavePix: '01234567890', tipoChavePixId: 1 });
  assert.deepEqual(resolvePresencaPixKey('Cliente@Teste.com'), { chavePix: 'cliente@teste.com', tipoChavePixId: 3 });
  assert.deepEqual(resolvePresencaPixKey('(11) 98888-7777'), {
    chavePix: '+55 (11) 98888-7777',
    tipoChavePixId: 4,
  });
  assert.deepEqual(resolvePresencaPixKey('7e8caced-8495-4410-6266-8817d741d38b'), {
    chavePix: '7e8caced-8495-4410-6266-8817d741d38b',
    tipoChavePixId: 5,
  });

  // PIX bank details nullify codigoBanco/agencia/conta/digitoConta
  const pixBank = buildPresencaDadosBancarios({
    formaCredito: '3',
    chavePix: '01234567890',
  });
  assert.deepEqual(pixBank, {
    codigoBanco: null,
    agencia: null,
    conta: null,
    digitoConta: null,
    formaCredito: '3',
    chavePix: '01234567890',
    tipoChavePixId: 1,
  });

  // Option ID roundtrip
  const optId = encodePresencaOptionId({
    product: 'clt',
    tabelaId: 9942,
    prazo: 18,
    valorParcela: 462.59,
    type: 'credito-privado-v2',
  });
  assert.deepEqual(parsePresencaOptionId(optId), {
    product: 'clt',
    tabelaId: 9942,
    prazo: 18,
    valorParcela: 462.59,
    type: 'credito-privado-v2',
  });
});

test('all 50 official Presença operation statuses and error codes map accurately', () => {
  assert.equal(Object.keys(PRESENCA_OPERATION_STATUSES).length, 50);
  assert.equal(normalizePresencaStatus(8, 'Paga'), 'APPROVED');
  assert.equal(getPresencaStatusMeta(8, 'Paga').isDisbursed, true);
  assert.equal(normalizePresencaStatus(25, 'Liquidada'), 'APPROVED');
  assert.equal(normalizePresencaStatus(6, 'Aguardando Desembolso'), 'APPROVED');
  assert.equal(normalizePresencaStatus(7, 'Cancelada'), 'CANCELLED');
  assert.equal(normalizePresencaStatus(48, 'Falha na elegibilidade'), 'DENIED');
  assert.equal(normalizePresencaStatus(23, 'Falha ao realizar averbação'), 'DENIED');
  assert.equal(normalizePresencaStatus(3, 'Aguardando assinaturas'), 'IN_PROGRESS');
  assert.equal(getPresencaStatusMeta(3, 'Aguardando assinaturas').needsFormalizationLink, true);
  assert.equal(normalizePresencaStatus(15, 'Falha no Desembolso - Ajustar dados bancarios'), 'IN_PROGRESS');

  assert.equal(classifyPresencaError('TERMO_INVALIDO_OU_AUSENTE'), 'TERM_REQUIRED');
  assert.equal(classifyPresencaError('CONSULTA_EM_PROCESSAMENTO'), 'TRANSIENT');
  assert.equal(classifyPresencaError('VINCULO_NAO_ENCONTRADO'), 'REJECTED');
  assert.equal(classifyPresencaError('REPROVADO_POLITICA_CREDITO'), 'REJECTED');
});

test('webhook token verification and dual-format payload parser work accurately', () => {
  const secret = 'presenca_webhook_secret_token_with_32_plus_chars_2026';
  assert.equal(isValidPresencaWebhookToken(secret, secret), true);
  assert.equal(isValidPresencaWebhookToken('wrong_token_with_32_plus_chars_0000000', secret), false);
  assert.equal(isValidPresencaWebhookToken('too_short', 'too_short'), false);

  // Format 1: Operation status webhook
  const statusEvt = parsePresencaWebhookPayload(
    JSON.stringify({
      operacaoId: 123456,
      status: { id: 8, nome: 'Paga' },
      dataStatus: '2026-11-05T03:58:01Z',
      observacao: null,
      linkFormalizacao: 'https://formalizacao.presencabank.com.br/pb/abc-123',
    })
  );
  assert.equal(statusEvt.kind, 'operation_status');
  if (statusEvt.kind === 'operation_status') {
    assert.equal(statusEvt.operacaoId, '123456');
    assert.equal(statusEvt.statusId, 8);
    assert.equal(statusEvt.statusNome, 'Paga');
    assert.equal(statusEvt.linkFormalizacao, 'https://formalizacao.presencabank.com.br/pb/abc-123');
  }

  // Format 2: Async CLT consultation webhook
  const asyncEvt = parsePresencaWebhookPayload(
    JSON.stringify({
      status: 'CONCLUIDO',
      cpf: '01234567890',
      termo: { autorizacaoId: 'auth-1', link: 'https://sign.presen.ca/xyz' },
      vinculos: [
        {
          matricula: '431',
          cnpjEmpregador: '12345678',
          elegivel: true,
          margem: { valorMargemDisponivel: 578.24, valorMargemBase: 1924.42 },
        },
      ],
      requestKey: 'req-guid-999',
    })
  );
  assert.equal(asyncEvt.kind, 'clt_async_consultation');
  if (asyncEvt.kind === 'clt_async_consultation') {
    assert.equal(asyncEvt.requestKey, 'req-guid-999');
    assert.equal(asyncEvt.vinculos.length, 1);
    assert.equal(asyncEvt.vinculos[0].margem?.valorMargemDisponivel, 578.24);
  }

  assert.equal(parsePresencaWebhookPayload('not json').kind, 'invalid');
});

test('CLT v6 happy path: quote runs vinculos -> margem -> v6 simulation with X-Bank-API header', async () => {
  const seenCalls: Array<{ url: string; apiKey: string | null; body?: unknown }> = [];

  await withEnv({ PRESENCA_API_KEY: 'pbk_live_test_secret' }, async () => {
    await mockFetch(
      (url, init) => {
        const headers = new Headers(init?.headers);
        const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
        seenCalls.push({ url, apiKey: headers.get('X-Bank-API'), body });

        if (url.endsWith('/v3/operacoes/consignado-privado/consultar-vinculos')) {
          return new Response(
            JSON.stringify({
              id: [
                {
                  matricula: '431',
                  numeroInscricaoEmpregador: '12345678',
                  elegivel: true,
                  cpf: '01234567890',
                },
              ],
            }),
            { status: 200 }
          );
        }

        if (url.endsWith('/v3/operacoes/consignado-privado/consultar-margem')) {
          return new Response(
            JSON.stringify({
              valorMargemDisponivel: 578.24,
              valorMargemBase: 1924.42,
              valorTotalDevido: 0,
              registroEmpregaticio: '431',
              cnpjEmpregador: '12345678',
              dataNascimento: '1990-05-15',
              nomeMae: 'MARIA DA SILVA',
              sexo: 'M',
            }),
            { status: 200 }
          );
        }

        if (url.endsWith('/v6/operacoes/simulacao/disponiveis')) {
          return new Response(
            JSON.stringify([
              {
                id: 9942,
                nome: 'Privado CLT - 18x',
                prazo: 18,
                taxaJuros: 4.52,
                valorLiberado: 4906.06,
                tipoCredito: { name: 'Novo', id: 1 },
                type: 'credito-privado-v2',
                valorParcela: 462.59,
                teste: false,
              },
              {
                id: 9999,
                nome: 'Tabela de Teste',
                prazo: 12,
                taxaJuros: 3.9,
                valorLiberado: 3000,
                type: 'credito-privado-v2',
                valorParcela: 350,
                teste: true,
              },
            ]),
            { status: 200 }
          );
        }

        return new Response('Not found', { status: 404 });
      },
      async () => {
        const res = await presencaAdapter.quote(SAMPLE_APPLICANT, new AbortController().signal);
        assert.equal(res.status, 'OFFERS');
        // Tabela `teste: true` é filtrada automaticamente quando a chave é `pbk_live_`!
        assert.equal(res.offers.length, 1);
        assert.equal(res.offers[0].parcelas, 18);
        assert.equal(res.offers[0].valorParcela, 462.59);
        assert.equal(res.offers[0].valorFinanciado, 4906.06);
        assert.equal(res.offers[0].taxaMensal, 4.52);
        assert.ok(res.offers[0].externalOptionId.startsWith('presenca:clt:9942:18:462.59:credito-privado-v2'));
      }
    );
  });

  assert.equal(seenCalls.length, 3);
  assert.ok(seenCalls.every(c => c.apiKey === 'pbk_live_test_secret'));
  assert.ok(seenCalls[2].url.endsWith('/v6/operacoes/simulacao/disponiveis'));
  const simBody = seenCalls[2].body as any;
  assert.equal(simBody.proposta.produtoId, PRESENCA_PRODUCTS.CLT.id);
  assert.equal(simBody.proposta.valorSolicitado, 0);
  assert.equal(simBody.proposta.quantidadeParcelas, 0);
  assert.equal(simBody.proposta.valorParcela, 578.24);
  assert.equal(simBody.tomador.cpf, '01234567890');
  assert.equal(simBody.tomador.endereco.estado, 'SP');
});

test('CLT quote auto-generates Dataprev term link when TERMO_INVALIDO_OU_AUSENTE is returned', async () => {
  await withEnv({ PRESENCA_API_KEY: 'pbk_hml_test_secret' }, async () => {
    await mockFetch(
      url => {
        if (url.endsWith('/v3/operacoes/consignado-privado/consultar-vinculos')) {
          return new Response(
            JSON.stringify({
              message: 'Termo de autorização não assinado.',
              code: 'TERMO_INVALIDO_OU_AUSENTE',
              emProcessamento: false,
            }),
            { status: 400 }
          );
        }
        if (url.endsWith('/consultas/termo-inss')) {
          return new Response(
            JSON.stringify({
              autorizacaoId: '7e8caced-8495-4410-6266-8817d741d38b',
              shortUrl: 'https://sign.presen.ca/QeAJFT',
            }),
            { status: 200 }
          );
        }
        return new Response('Unexpected', { status: 500 });
      },
      async () => {
        const res = await presencaAdapter.quote(SAMPLE_APPLICANT, new AbortController().signal);
        assert.equal(res.status, 'ERROR');
        assert.equal(res.externalId, '7e8caced-8495-4410-6266-8817d741d38b');
        assert.equal((res.raw.termo as any)?.shortUrl, 'https://sign.presen.ca/QeAJFT');
      }
    );
  });
});

test('formalization link plain-text endpoint, operation detail status, FGTS all-tables, and testConnection work', async () => {
  await withEnv({ PRESENCA_API_KEY: 'pbk_live_test_secret' }, async () => {
    await mockFetch(
      (url, init) => {
        if (url.endsWith('/operacoes/123456/link-formalizacao')) {
          return new Response('https://formalizacao.presencabank.com.br/pb/0000-1111', {
            status: 200,
            headers: { 'Content-Type': 'text/plain' },
          });
        }
        if (url.endsWith('/operacoes/123456/detalhe')) {
          return new Response(
            JSON.stringify({
              id: 123456,
              status: { id: 8, name: 'Paga' },
              valorLiberado: 4906.06,
              valorParcela: 462.59,
              quantidadeParcelas: 18,
              formalizacao: {
                link: 'https://formalizacao.presencabank.com.br/pb/0000-1111',
              },
            }),
            { status: 200 }
          );
        }
        if (url.endsWith('/v3/operacoes/fgts/simulacao/agrupamento')) {
          return new Response(
            JSON.stringify([
              { id: 9939, nome: 'FGTS Faixa 1', taxaJuros: 1.79 },
              { id: 9940, nome: 'FGTS Faixa 2', taxaJuros: 1.79 },
            ]),
            { status: 200 }
          );
        }
        if (url.endsWith('/v3/operacoes/fgts/simulacao')) {
          const parsed = JSON.parse(String(init?.body || '{}'));
          const valor = parsed.tabelaId === 9940 ? 1850.5 : 752.83;
          return new Response(
            JSON.stringify([{ id: parsed.tabelaId, valorLiquido: valor, saldoTotal: valor * 1.4, prazo: 4 }]),
            { status: 200 }
          );
        }
        if (url.endsWith('/operacoes/status-operacao')) {
          return new Response(JSON.stringify([{ id: 1, nome: 'Criada' }, { id: 8, nome: 'Paga' }]), {
            status: 200,
          });
        }
        if (url.endsWith('/roteiros/publico/28')) {
          return new Response(JSON.stringify({ produto: 'Consignado CLT', regras: [{ parametro: 'Idade' }] }), {
            status: 200,
          });
        }
        if (url.endsWith('/v3/operacoes')) {
          return new Response(JSON.stringify({ id: 777888 }), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      },
      async () => {
        const link = await getPresencaFormalizationLink('123456');
        assert.equal(link, 'https://formalizacao.presencabank.com.br/pb/0000-1111');

        const status = await presencaAdapter.getStatus('123456');
        assert.equal(status.normalized, 'APPROVED');
        assert.equal(status.externalStatus, 'Paga');
        assert.equal(status.raw.isDisbursed, true);
        assert.equal(status.raw.linkFormalizacao, 'https://formalizacao.presencabank.com.br/pb/0000-1111');

        const fgts = await simulatePresencaFgtsAllTables('01234567890', false);
        assert.equal(fgts.agrupamentos.length, 2);
        assert.equal(fgts.simulacoes.length, 2);
        assert.equal(fgts.simulacoes[0].valorLiquido, 1850.5); // ordenado do maior líquido pro menor

        const created = await createPresencaOperation({ type: 'credito-privado-v2' });
        assert.equal(created.id, 777888);

        const conn = await testPresencaConnection();
        assert.equal(conn.ok, true);
        assert.equal(conn.environment, 'live');
        assert.equal(conn.statusCatalogCount, 2);
        assert.equal(conn.roteiroCltRulesCount, 1);

        // Sanity checks on exported functions
        assert.equal(typeof generatePresencaCltTerm, 'function');
        assert.equal(typeof consultPresencaCltVinculos, 'function');
        assert.equal(typeof consultPresencaCltMargin, 'function');
        assert.equal(typeof simulatePresencaCltTables, 'function');
        assert.equal(mapCltTablesToHubOffers([]).length, 0);
      }
    );
  });
});
