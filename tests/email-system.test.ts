// tests/email-system.test.ts
// Testes unitários do motor de e-mails Resend: Svix HMAC-SHA256, janelas de relatórios e segurança XSS dos templates.

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  DEFAULT_FROM_EMAIL,
  deliverWithResilience,
  getFromEmail,
  GUARANTEED_NEW_FINANCING_ALERT_EMAIL,
  isDomainNotVerifiedError,
  isRetryableEmailError,
  verifyResendSvixSignature,
} from '../src/lib/email-engine';
import { buildNewFinancingDedupeKey, getPeriodWindow } from '../src/lib/email-reports';
import {
  buildAdminDailyExecutiveEmail,
  buildAtendentePeriodicReportEmail,
  buildClinicBillingReminderEmail,
  buildClinicPayoutEmail,
  buildClinicPeriodicReportEmail,
  buildNewFinancingAdminAlertEmail,
  buildPatientFinancingEmail,
  buildRepresentantePeriodicReportEmail,
} from '../src/lib/email';

function makeSvixHeader(secret: string, id: string, ts: number, rawBody: string): string {
  const keyBytes = secret.startsWith('whsec_')
    ? Buffer.from(secret.slice(6), 'base64')
    : Buffer.from(secret, 'utf8');
  const sig = createHmac('sha256', keyBytes).update(`${id}.${ts}.${rawBody}`, 'utf8').digest('base64');
  return `v1,${sig}`;
}

describe('Sistema de E-mails Resend — Svix Webhook, Períodos e Templates', () => {
  it('verifyResendSvixSignature aceita assinatura Svix válida (incluindo múltiplas chaves) e rejeita adulteração/replay', () => {
    const rawKey = Buffer.from('super-secret-resend-webhook-key-32bytes!').toString('base64');
    const secret = `whsec_${rawKey}`;
    const nowMs = 1_780_000_000_000;
    const tsSec = Math.floor(nowMs / 1000);
    const id = 'msg_2abc123';
    const rawBody = JSON.stringify({ type: 'email.delivered', data: { email_id: 're_12345' } });
    const goodSig = makeSvixHeader(secret, id, tsSec, rawBody);

    assert.equal(
      verifyResendSvixSignature({ svixId: id, svixTimestamp: String(tsSec), svixSignature: goodSig, rawBody, secret, nowMs }).valid,
      true
    );

    // Múltiplas assinaturas (rotação de chave)
    assert.equal(
      verifyResendSvixSignature({
        svixId: id,
        svixTimestamp: String(tsSec),
        svixSignature: `v1,aW52YWxpZA== ${goodSig}`,
        rawBody,
        secret,
        nowMs,
      }).valid,
      true
    );

    // Corpo adulterado
    const tampered = verifyResendSvixSignature({
      svixId: id,
      svixTimestamp: String(tsSec),
      svixSignature: goodSig,
      rawBody: rawBody + ' ',
      secret,
      nowMs,
    });
    assert.equal(tampered.valid, false);
    assert.equal(tampered.reason, 'signature_mismatch');

    // Replay > 5 minutos
    const oldTs = tsSec - 600;
    const oldSig = makeSvixHeader(secret, id, oldTs, rawBody);
    const replay = verifyResendSvixSignature({
      svixId: id,
      svixTimestamp: String(oldTs),
      svixSignature: oldSig,
      rawBody,
      secret,
      nowMs,
    });
    assert.equal(replay.valid, false);
    assert.equal(replay.reason, 'timestamp_out_of_window');
  });

  it('getPeriodWindow calcula semana ISO e mês anterior fechado corretamente no dia 1º', () => {
    const firstOfDec = new Date('2026-12-01T11:30:00Z');
    const monthly = getPeriodWindow('monthly', firstOfDec);
    assert.equal(monthly.key, '2026-11');
    assert.equal(monthly.title, 'Mensal');
    assert.equal(monthly.start.toISOString(), '2026-11-01T00:00:00.000Z');

    const midMonth = new Date('2026-11-26T11:30:00Z');
    const monthlyMtd = getPeriodWindow('monthly', midMonth);
    assert.equal(monthlyMtd.key, '2026-11-MTD');

    const weekly = getPeriodWindow('weekly', midMonth);
    assert.equal(weekly.title, 'Semanal');
    assert.match(weekly.key, /^2026-W\d{2}$/);
  });

  it('templates escapam HTML malicioso (anti-XSS) e exibem dados essenciais de relatórios, pagamentos e pacientes', () => {
    const xss = '<script>alert(1)</script>Clínica & Saúde';

    const clinicRep = buildClinicPeriodicReportEmail({
      clinicName: xss,
      periodLabel: '19/11 a 26/11',
      periodTitle: 'Semanal',
      propostasTotal: 12,
      propostasAprovadas: 8,
      taxaAprovacao: 66.67,
      volumeSolicitado: 48000,
      volumeAprovado: 32000,
      repassesPagosValor: 25000,
      repassesPendentesValor: 7000,
      planName: 'Pro',
      subscriptionStatus: 'ACTIVE',
      nextBillingDate: '15/12/2026',
    });
    assert.ok(!clinicRep.html.includes('<script>'));
    assert.ok(clinicRep.html.includes('&lt;script&gt;'));
    assert.ok(clinicRep.html.includes('25.000,00'));

    const repEmail = buildRepresentantePeriodicReportEmail({
      repNome: xss,
      periodLabel: 'Novembro 2026',
      periodTitle: 'Mensal',
      clinicasAtivas: 6,
      clinicasInativas30d: [{ nome: 'Clínica Parada', diasSemAtividade: 45 }],
      propostasPeriodo: 20,
      volumePeriodo: 90000,
      comissaoPeriodo: 1800,
      comissaoAReceber: 950.5,
      comissaoPrevista: 400,
      comissaoPagaPeriodo: 850,
      topClinicas: [{ nome: 'Odonto Top', volume: 40000, comissao: 800 }],
    });
    assert.ok(!repEmail.html.includes('<script>'));
    assert.ok(repEmail.html.includes('Clínica Parada'));
    assert.ok(repEmail.html.includes('950,50'));

    const payout = buildClinicPayoutEmail({
      clinicName: 'Odonto Vida',
      protocol: 'BEN-2026-123456',
      patientName: 'Maria Silva',
      partnerName: 'Konsiga',
      valorBruto: 5000,
      taxaBenavera: 124.5,
      valorLiquido: 4875.5,
      status: 'PAID',
      dataReferencia: '26/11/2026',
    });
    assert.ok(payout.subject.includes('4.875,50'));
    assert.ok(payout.html.includes('BEN-2026-123456'));

    const reminder = buildClinicBillingReminderEmail({
      clinicName: 'Odonto Vida',
      planName: 'Pro',
      amount: 299.9,
      dueDate: '29/11/2026',
      daysLeft: 3,
    });
    assert.ok(reminder.subject.includes('3 dias'));
    assert.ok(reminder.html.includes('299,90'));

    const patient = buildPatientFinancingEmail({
      patientName: 'João <img src=x>',
      clinicName: 'Odonto Vida',
      protocol: 'BEN-2026-999999',
      procedimento: 'Implante',
      valor: 6000,
      status: 'OFFERS_AVAILABLE',
      proposalUrl: 'https://www.benavera.com.br/proposta/abc123',
    });
    assert.ok(!patient.html.includes('<img src=x>'));
    assert.ok(patient.html.includes('https://www.benavera.com.br/proposta/abc123'));

    const atendente = buildAtendentePeriodicReportEmail({
      atendenteName: 'Carlos',
      periodLabel: 'Semanal',
      periodTitle: 'Semanal',
      leadsRecebidos: 14,
      leadsEmAndamento: 5,
      leadsConvertidos: 3,
      followupsAtrasados: 2,
      comissaoAprovadaValor: 600,
      comissaoPagaValor: 300,
    });
    assert.ok(atendente.html.includes('600,00'));

    const exec = buildAdminDailyExecutiveEmail({
      dateLabel: '26/11/2026',
      novosLeadsClinicas24h: 4,
      novosLeadsPacientes24h: 9,
      onboardingsPendentes: 2,
      propostas24h: 7,
      propostasAprovadas24h: 5,
      volumeAprovado24h: 35000,
      mrrAtual: 4500,
      faturasPagasMes: 3800,
      faturasPendentesTotal: 700,
      assinaturasCarencia: 1,
      assinaturasSuspensas: 0,
      comissoesRepAReceber: 1200,
      comissoesAtendentesAprovadas: 450,
      repassesPendentesValor: 12000,
    });
    assert.ok(exec.subject.includes('4.500,00'));
    assert.ok(exec.html.includes('12.000,00'));
  });

  it('alerta de novo financiamento: garante destinatário principal, mascara CPF, escapa XSS e aponta direto para a solicitação', () => {
    assert.equal(GUARANTEED_NEW_FINANCING_ALERT_EMAIL, 'rhuangumbi@gmail.com');
    assert.equal(
      buildNewFinancingDedupeKey('app-123', '  RHUANGUMBI@GMAIL.COM  '),
      'admin_new_financing:app-123:rhuangumbi@gmail.com'
    );

    const built = buildNewFinancingAdminAlertEmail({
      applicationId: '99b03dbc-645c-4c64-a93f-c7cecb6619b0',
      protocol: 'BEN-2026-572632',
      clinicName: 'Clínica <script>alert(1)</script> Sorriso',
      clinicCityState: 'São Paulo/SP',
      clinicContact: '(11) 98888-7777',
      patientName: 'Maria <img src=x onerror=alert(1)> Oliveira',
      patientCpf: '123.456.789-01',
      patientPhone: '(11) 97777-6666',
      patientEmail: 'maria@exemplo.com',
      categoria: 'Odontologia',
      procedimento: 'Protocolo sobre Implantes',
      valorTratamento: 16000,
      entrada: 1600,
      valorFinanciado: 14400,
      status: 'INTERNAL_REVIEW',
      origin: 'CLIENT_LINK',
      createdAt: '2026-12-07T17:00:00Z',
    });

    assert.ok(built.subject.includes('14.400,00'));
    assert.ok(built.subject.includes('BEN-2026-572632'));
    assert.ok(!built.html.includes('<script>'));
    assert.ok(!built.html.includes('<img src=x'));
    assert.ok(built.html.includes('/admin/solicitacoes/99b03dbc-645c-4c64-a93f-c7cecb6619b0'));
    assert.ok(built.html.includes('***.456.789-**'));
    assert.ok(!built.html.includes('12345678901'));
    assert.ok(!built.html.includes('123.456.789-01'));
    assert.ok(built.html.includes('Link de autopreenchimento do cliente'));
  });

  it('deliverWithResilience: retenta erros transitórios (429/503) com backoff e mesma Idempotency-Key', async () => {
    const calls: Array<{ from: string; idempotencyKey?: string; attempt: number }> = [];
    const sleeps: number[] = [];

    const res = await deliverWithResilience({
      primaryFrom: 'Benavera <noreply@benavera.com.br>',
      fallbackFrom: 'Benavera Alertas <onboarding@resend.dev>',
      maxAttempts: 3,
      baseDelayMs: 500,
      idempotencyKey: 'admin_new_financing:app-1:rhuangumbi@gmail.com',
      sleep: async ms => { sleeps.push(ms); },
      sendOnce: async req => {
        calls.push(req);
        if (req.attempt === 1) {
          return { statusCode: 429, errorName: 'rate_limit_exceeded', error: 'Too many requests', retryAfterMs: 900 };
        }
        if (req.attempt === 2) {
          return { statusCode: 503, error: 'Service temporarily unavailable' };
        }
        return { id: 're_success_3', statusCode: 200 };
      },
    });

    assert.equal(res.id, 're_success_3');
    assert.equal(res.error, undefined);
    assert.equal(res.attempts, 3);
    assert.equal(res.provider, 'resend');
    assert.equal(res.usedFallbackSender, false);
    assert.deepEqual(sleeps, [900, 1000]);
    assert.equal(calls.length, 3);
    assert.equal(calls[0].idempotencyKey, calls[1].idempotencyKey);
    assert.equal(calls[1].idempotencyKey, calls[2].idempotencyKey);
  });

  it('deliverWithResilience: não desperdiça retentativas em erro permanente 422', async () => {
    let count = 0;
    const sleeps: number[] = [];

    const res = await deliverWithResilience({
      primaryFrom: 'Benavera <noreply@benavera.com.br>',
      fallbackFrom: 'Benavera Alertas <onboarding@resend.dev>',
      maxAttempts: 3,
      sleep: async ms => { sleeps.push(ms); },
      sendOnce: async () => {
        count++;
        return { statusCode: 422, errorName: 'validation_error', error: 'Invalid to address' };
      },
    });

    assert.equal(count, 1);
    assert.equal(sleeps.length, 0);
    assert.equal(res.attempts, 1);
    assert.ok(res.error?.includes('Invalid to address'));
  });

  it('deliverWithResilience: faz fallback automático para onboarding@resend.dev quando domínio não está verificado (com chave isolada)', async () => {
    const calls: Array<{ from: string; idempotencyKey?: string }> = [];

    const res = await deliverWithResilience({
      primaryFrom: 'Benavera <noreply@benavera.com.br>',
      fallbackFrom: 'Benavera Alertas <onboarding@resend.dev>',
      maxAttempts: 3,
      idempotencyKey: 'admin_new_financing:app-42:rhuangumbi@gmail.com',
      sleep: async () => {},
      sendOnce: async req => {
        calls.push({ from: req.from, idempotencyKey: req.idempotencyKey });
        if (req.from.includes('benavera.com.br')) {
          return {
            statusCode: 403,
            errorName: 'validation_error',
            error: 'The benavera.com.br domain is not verified. Please, add and verify your domain on https://resend.com/domains',
          };
        }
        return { id: 're_fallback_ok', statusCode: 200 };
      },
    });

    assert.equal(res.id, 're_fallback_ok');
    assert.equal(res.error, undefined);
    assert.equal(res.provider, 'resend_fallback');
    assert.equal(res.usedFallbackSender, true);
    assert.equal(res.fromUsed, 'Benavera Alertas <onboarding@resend.dev>');
    assert.ok(isDomainNotVerifiedError(res.warning));
    assert.equal(calls.length, 2);
    assert.notEqual(calls[0].idempotencyKey, calls[1].idempotencyKey);
    assert.ok(calls[1].idempotencyKey?.endsWith(':fb'));
  });

  it('deliverWithResilience: usa provedor secundário quando Resend falha completamente', async () => {
    const res = await deliverWithResilience({
      primaryFrom: 'Benavera <noreply@benavera.com.br>',
      fallbackFrom: 'Benavera Alertas <onboarding@resend.dev>',
      maxAttempts: 2,
      sleep: async () => {},
      sendOnce: async () => ({ statusCode: 500, error: 'Resend outage' }),
      sendSecondary: async () => ({ provider: 'brevo', id: 'brevo_msg_99' }),
    });

    assert.equal(res.id, 'brevo_msg_99');
    assert.equal(res.provider, 'brevo');
    assert.equal(res.error, undefined);
    assert.equal(isRetryableEmailError({ statusCode: 500 }), true);
    assert.equal(isRetryableEmailError({ statusCode: 422, errorMessage: 'Invalid email' }), false);
  });

  it('getFromEmail usa benavera.online como remetente oficial e converte @benavera.com.br legado', () => {
    const prevEmailFrom = process.env.EMAIL_FROM;
    const prevResendFrom = process.env.RESEND_FROM_EMAIL;
    try {
      delete process.env.EMAIL_FROM;
      delete process.env.RESEND_FROM_EMAIL;
      assert.equal(DEFAULT_FROM_EMAIL, 'Benavera <noreply@benavera.online>');
      assert.equal(getFromEmail(), 'Benavera <noreply@benavera.online>');

      process.env.EMAIL_FROM = 'Benavera <noreply@benavera.com.br>';
      assert.equal(getFromEmail(), 'Benavera <noreply@benavera.online>');

      process.env.EMAIL_FROM = 'Benavera <contato@benavera.online>';
      assert.equal(getFromEmail(), 'Benavera <contato@benavera.online>');
    } finally {
      if (prevEmailFrom === undefined) delete process.env.EMAIL_FROM;
      else process.env.EMAIL_FROM = prevEmailFrom;
      if (prevResendFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
      else process.env.RESEND_FROM_EMAIL = prevResendFrom;
    }
  });
});
