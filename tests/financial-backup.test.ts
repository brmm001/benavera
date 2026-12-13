// tests/financial-backup.test.ts
// Testes unitários do backup financeiro horário em banco separado e isolamento exato por clínica

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHourlySnapshotKey,
  computeClinicLedgerSnapshot,
  extractSafeDbHost,
} from '../src/lib/financial-backup';

describe('Backup Financeiro Horário — Isolamento por Clínica e Integridade SHA-256', () => {
  it('Isola rigorosamente valores de cada clínica sem misturar saldos e gera SHA-256 determinístico', () => {
    const input = {
      clinics: [
        { id: 'clinic-a', nome_fantasia: 'Clínica Alpha', cnpj: '11111111000111', chave_pix: 'alpha@pix' },
        { id: 'clinic-b', nome_fantasia: 'Clínica Beta', cnpj: '22222222000122', chave_pix: 'beta@pix' },
      ],
      cardLinks: [
        { clinic_id: 'clinic-a', status: 'PAID', payout_status: 'PAID_OUT', net_amount: 1500 },
        { clinic_id: 'clinic-a', status: 'PAID', payout_status: 'PENDING_PAYOUT', net_amount: 2500 },
        { clinic_id: 'clinic-a', status: 'PENDING', payout_status: 'NOT_READY', net_amount: 9999 }, // ignorado
        { clinic_id: 'clinic-b', status: 'PAID', payout_status: 'PENDING_PAYOUT', net_amount: 4200 },
      ],
      payouts: [
        { clinic_id: 'clinic-a', status: 'PAID', valor_liquido_clinica: 3000 },
        { clinic_id: 'clinic-b', status: 'SCHEDULED', valor_liquido_clinica: 1800 },
      ],
      boletoPlans: [
        { clinic_id: 'clinic-a', status: 'ACTIVE', valor_total_parcelas: 6000 },
        { clinic_id: 'clinic-b', status: 'CANCELLED', valor_total_parcelas: 5000 }, // ignorado
      ],
      boletoInstallments: [
        { clinic_id: 'clinic-a', status: 'PAID', amount: 600, paid_amount: 600 },
        { clinic_id: 'clinic-a', status: 'PENDING', amount: 600 },
      ],
      boletoAnticipations: [
        { clinic_id: 'clinic-a', status: 'PAID_OUT', net_advance_amount: 4100 },
        { clinic_id: 'clinic-b', status: 'APPROVED', net_advance_amount: 2900 },
        { clinic_id: 'clinic-b', status: 'REQUESTED', net_advance_amount: 5000 }, // ainda não aprovado
      ],
    };

    const snap1 = computeClinicLedgerSnapshot(input);
    const snap2 = computeClinicLedgerSnapshot(input);

    assert.equal(snap1.clinicsCount, 2);
    assert.equal(snap1.payloadSha256, snap2.payloadSha256);
    assert.equal(snap1.payloadSha256.length, 64);

    const alpha = snap1.clinicRows.find((r) => r.clinicId === 'clinic-a')!;
    const beta = snap1.clinicRows.find((r) => r.clinicId === 'clinic-b')!;

    // Clínica Alpha: liquidado = 1500 (cartão) + 3000 (financ) + 4100 (boleto ant) = 8600
    assert.equal(alpha.cardPaidNet, 4000);
    assert.equal(alpha.cardPaidOut, 1500);
    assert.equal(alpha.cardPendingPayout, 2500);
    assert.equal(alpha.totalClinicLiquidado, 8600);
    assert.equal(alpha.totalClinicAReceber, 2500);

    // Clínica Beta: liquidado = 0, a receber = 4200 (cartão) + 1800 (financ) + 2900 (boleto ant) = 8900
    assert.equal(beta.cardPaidNet, 4200);
    assert.equal(beta.totalClinicLiquidado, 0);
    assert.equal(beta.totalClinicAReceber, 8900);

    assert.equal(snap1.totalCardPaidNet, 8200);
    assert.equal(snap1.totalBoletoFace, 6000);
    assert.equal(snap1.totalBoletoPaid, 600);
    assert.equal(snap1.grandTotalClinicNet, 8600 + 2500 + 8900);
  });

  it('Gera chave horária determinística e extrai host seguro sem vazar senha', () => {
    const key = buildHourlySnapshotKey(new Date('2026-12-13T22:45:10.000Z'));
    assert.equal(key, 'hourly:2026-12-13T22');

    const safe = extractSafeDbHost(
      'postgresql://user:super_secret_password@ep-bold-king.us-east-1.aws.neon.tech/benavera_backup?sslmode=require'
    );
    assert.equal(safe, 'ep-bold-king.us-east-1.aws.neon.tech/benavera_backup');
    assert.ok(!safe!.includes('super_secret_password'));
    assert.equal(extractSafeDbHost(''), null);
  });
});
