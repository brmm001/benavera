// src/lib/financial-backup.ts
// Motor de backup financeiro horário (a cada 1 hora) em BANCO DE DADOS SEPARADO (Neon cross-region).
// Salva snapshots imutáveis dos saldos exatos por clínica + registros granulares + checksum SHA-256.

import { createHash } from 'node:crypto';
import { neon, type NeonQueryFunction } from '@neondatabase/serverless';
import { sql } from '@/lib/benavera-db';

export interface ClinicBalanceSnapshotRow {
  clinicId: string;
  clinicNome: string;
  clinicCnpj: string | null;
  clinicPixKey: string | null;
  cardPaidNet: number;
  cardPendingPayout: number;
  cardPaidOut: number;
  financingPaidNet: number;
  financingPendingNet: number;
  boletoPaidAmount: number;
  boletoAnticipatedPaid: number;
  boletoAnticipatedPending: number;
  totalClinicLiquidado: number;
  totalClinicAReceber: number;
  rowSha256: string;
}

export interface ComputedBackupSnapshot {
  clinicsCount: number;
  totalCardPaidNet: number;
  totalCardPendingPayout: number;
  totalPayoutsPaid: number;
  totalPayoutsPending: number;
  totalBoletoFace: number;
  totalBoletoPaid: number;
  totalBoletoAnticipatedNet: number;
  grandTotalClinicNet: number;
  clinicRows: ClinicBalanceSnapshotRow[];
  payloadSha256: string;
}

function round2(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

export function buildHourlySnapshotKey(now: Date = new Date()): string {
  const iso = now.toISOString().slice(0, 13); // YYYY-MM-DDTHH (UTC)
  return `hourly:${iso}`;
}

export function extractSafeDbHost(rawUrl: string | null | undefined): string | null {
  const clean = String(rawUrl || '').replace(/^["']|["']$/g, '').trim();
  if (!clean) return null;
  try {
    const u = new URL(clean);
    const dbName = u.pathname.replace(/^\//, '') || 'postgres';
    return `${u.hostname}/${dbName}`;
  } catch {
    return null;
  }
}

export function getBackupDatabaseConfig(): {
  url: string | null;
  targetHost: string | null;
  isSeparateFromPrimary: boolean;
  reason?: string;
} {
  const rawBackup = (
    process.env.FINANCIAL_BACKUP_DATABASE_URL ||
    process.env.BACKUP_DATABASE_URL ||
    ''
  )
    .replace(/^["']|["']$/g, '')
    .trim();

  if (!rawBackup) {
    return {
      url: null,
      targetHost: null,
      isSeparateFromPrimary: false,
      reason: 'FINANCIAL_BACKUP_DATABASE_URL não configurada nas variáveis de ambiente.',
    };
  }

  const backupHost = extractSafeDbHost(rawBackup);
  const primaryHost = extractSafeDbHost(process.env.DATABASE_URL);
  if (!backupHost) {
    return {
      url: null,
      targetHost: null,
      isSeparateFromPrimary: false,
      reason: 'FINANCIAL_BACKUP_DATABASE_URL possui formato de URL inválido.',
    };
  }

  if (primaryHost && backupHost.toLowerCase() === primaryHost.toLowerCase()) {
    return {
      url: null,
      targetHost: backupHost,
      isSeparateFromPrimary: false,
      reason:
        'FINANCIAL_BACKUP_DATABASE_URL aponta para o mesmo banco primário (DATABASE_URL). Configure um banco separado.',
    };
  }

  return {
    url: rawBackup,
    targetHost: backupHost,
    isSeparateFromPrimary: true,
  };
}

let _backupSqlCache: { url: string; client: NeonQueryFunction<false, false> } | null = null;

function getBackupSql(): { client: NeonQueryFunction<false, false>; targetHost: string } {
  const cfg = getBackupDatabaseConfig();
  if (!cfg.url || !cfg.targetHost || !cfg.isSeparateFromPrimary) {
    throw new Error(cfg.reason || 'Banco separado de backup não configurado.');
  }
  if (!_backupSqlCache || _backupSqlCache.url !== cfg.url) {
    _backupSqlCache = {
      url: cfg.url,
      client: neon<false, false>(cfg.url),
    };
  }
  return { client: _backupSqlCache.client, targetHost: cfg.targetHost };
}

/**
 * Calcula saldos exatos isolados por clínica + checksums determinísticos SHA-256 (função pura para testes).
 */
export function computeClinicLedgerSnapshot(input: {
  clinics: Array<{ id: string; nome_fantasia: string; cnpj?: string | null; chave_pix?: string | null }>;
  cardLinks: Array<{ clinic_id: string; status: string; payout_status: string; net_amount: number }>;
  payouts: Array<{ clinic_id: string; status: string; valor_liquido_clinica?: number | null; valor_financiado?: number | null }>;
  boletoPlans: Array<{ clinic_id: string; status: string; valor_total_parcelas: number }>;
  boletoInstallments: Array<{ clinic_id: string; status: string; amount: number; paid_amount?: number | null }>;
  boletoAnticipations: Array<{ clinic_id: string; status: string; net_advance_amount: number }>;
}): ComputedBackupSnapshot {
  const byClinic = new Map<
    string,
    {
      clinicId: string;
      clinicNome: string;
      clinicCnpj: string | null;
      clinicPixKey: string | null;
      cardPaidNet: number;
      cardPendingPayout: number;
      cardPaidOut: number;
      financingPaidNet: number;
      financingPendingNet: number;
      boletoPaidAmount: number;
      boletoAnticipatedPaid: number;
      boletoAnticipatedPending: number;
    }
  >();

  for (const c of input.clinics) {
    byClinic.set(String(c.id), {
      clinicId: String(c.id),
      clinicNome: String(c.nome_fantasia || 'Clínica'),
      clinicCnpj: c.cnpj ? String(c.cnpj) : null,
      clinicPixKey: c.chave_pix ? String(c.chave_pix) : null,
      cardPaidNet: 0,
      cardPendingPayout: 0,
      cardPaidOut: 0,
      financingPaidNet: 0,
      financingPendingNet: 0,
      boletoPaidAmount: 0,
      boletoAnticipatedPaid: 0,
      boletoAnticipatedPending: 0,
    });
  }

  const ensureClinic = (clinicId: string) => {
    const id = String(clinicId);
    let entry = byClinic.get(id);
    if (!entry) {
      entry = {
        clinicId: id,
        clinicNome: 'Clínica',
        clinicCnpj: null,
        clinicPixKey: null,
        cardPaidNet: 0,
        cardPendingPayout: 0,
        cardPaidOut: 0,
        financingPaidNet: 0,
        financingPendingNet: 0,
        boletoPaidAmount: 0,
        boletoAnticipatedPaid: 0,
        boletoAnticipatedPending: 0,
      };
      byClinic.set(id, entry);
    }
    return entry;
  };

  for (const l of input.cardLinks) {
    if (String(l.status).toUpperCase() !== 'PAID') continue;
    const entry = ensureClinic(l.clinic_id);
    const net = Number(l.net_amount || 0);
    entry.cardPaidNet += net;
    if (String(l.payout_status).toUpperCase() === 'PAID_OUT') {
      entry.cardPaidOut += net;
    } else {
      entry.cardPendingPayout += net;
    }
  }

  const pendingPayoutStatuses = new Set([
    'SCHEDULED',
    'PROCESSING',
    'AWAITING_DISBURSEMENT',
    'AWAITING_CONTRACT',
  ]);
  for (const p of input.payouts) {
    const entry = ensureClinic(p.clinic_id);
    const st = String(p.status || '').toUpperCase();
    const net = Number(p.valor_liquido_clinica ?? p.valor_financiado ?? 0);
    if (st === 'PAID') {
      entry.financingPaidNet += net;
    } else if (pendingPayoutStatuses.has(st)) {
      entry.financingPendingNet += net;
    }
  }

  let totalBoletoFace = 0;
  for (const bp of input.boletoPlans) {
    if (String(bp.status).toUpperCase() !== 'CANCELLED') {
      totalBoletoFace += Number(bp.valor_total_parcelas || 0);
    }
  }

  for (const bi of input.boletoInstallments) {
    if (String(bi.status).toUpperCase() !== 'PAID') continue;
    const entry = ensureClinic(bi.clinic_id);
    entry.boletoPaidAmount += Number(bi.paid_amount ?? bi.amount ?? 0);
  }

  for (const ba of input.boletoAnticipations) {
    const entry = ensureClinic(ba.clinic_id);
    const st = String(ba.status || '').toUpperCase();
    const net = Number(ba.net_advance_amount || 0);
    if (st === 'PAID_OUT') {
      entry.boletoAnticipatedPaid += net;
    } else if (st === 'APPROVED') {
      entry.boletoAnticipatedPending += net;
    }
  }

  const clinicRows: ClinicBalanceSnapshotRow[] = Array.from(byClinic.values())
    .sort((a, b) => a.clinicId.localeCompare(b.clinicId))
    .map(c => {
      const cardPaidNet = round2(c.cardPaidNet);
      const cardPendingPayout = round2(c.cardPendingPayout);
      const cardPaidOut = round2(c.cardPaidOut);
      const financingPaidNet = round2(c.financingPaidNet);
      const financingPendingNet = round2(c.financingPendingNet);
      const boletoPaidAmount = round2(c.boletoPaidAmount);
      const boletoAnticipatedPaid = round2(c.boletoAnticipatedPaid);
      const boletoAnticipatedPending = round2(c.boletoAnticipatedPending);
      const totalClinicLiquidado = round2(cardPaidOut + financingPaidNet + boletoAnticipatedPaid);
      const totalClinicAReceber = round2(
        cardPendingPayout + financingPendingNet + boletoAnticipatedPending
      );

      const canonical = JSON.stringify({
        clinicId: c.clinicId,
        cardPaidNet,
        cardPendingPayout,
        cardPaidOut,
        financingPaidNet,
        financingPendingNet,
        boletoPaidAmount,
        boletoAnticipatedPaid,
        boletoAnticipatedPending,
        totalClinicLiquidado,
        totalClinicAReceber,
      });

      return {
        clinicId: c.clinicId,
        clinicNome: c.clinicNome,
        clinicCnpj: c.clinicCnpj,
        clinicPixKey: c.clinicPixKey,
        cardPaidNet,
        cardPendingPayout,
        cardPaidOut,
        financingPaidNet,
        financingPendingNet,
        boletoPaidAmount,
        boletoAnticipatedPaid,
        boletoAnticipatedPending,
        totalClinicLiquidado,
        totalClinicAReceber,
        rowSha256: sha256Hex(canonical),
      };
    });

  const totalCardPaidNet = round2(clinicRows.reduce((s, r) => s + r.cardPaidNet, 0));
  const totalCardPendingPayout = round2(clinicRows.reduce((s, r) => s + r.cardPendingPayout, 0));
  const totalPayoutsPaid = round2(clinicRows.reduce((s, r) => s + r.financingPaidNet, 0));
  const totalPayoutsPending = round2(clinicRows.reduce((s, r) => s + r.financingPendingNet, 0));
  const totalBoletoPaid = round2(clinicRows.reduce((s, r) => s + r.boletoPaidAmount, 0));
  const totalBoletoAnticipatedNet = round2(
    clinicRows.reduce((s, r) => s + r.boletoAnticipatedPaid + r.boletoAnticipatedPending, 0)
  );
  const grandTotalClinicNet = round2(
    clinicRows.reduce((s, r) => s + r.totalClinicLiquidado + r.totalClinicAReceber, 0)
  );

  const payloadSha256 = sha256Hex(
    JSON.stringify({
      clinicsCount: clinicRows.length,
      grandTotalClinicNet,
      rows: clinicRows.map(r => `${r.clinicId}:${r.rowSha256}`),
    })
  );

  return {
    clinicsCount: clinicRows.length,
    totalCardPaidNet,
    totalCardPendingPayout,
    totalPayoutsPaid,
    totalPayoutsPending,
    totalBoletoFace: round2(totalBoletoFace),
    totalBoletoPaid,
    totalBoletoAnticipatedNet,
    grandTotalClinicNet,
    clinicRows,
    payloadSha256,
  };
}

async function ensureBackupSchema(backupSql: NeonQueryFunction<false, false>) {
  await backupSql`
    CREATE TABLE IF NOT EXISTS backup_snapshots (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      snapshot_key VARCHAR(80) NOT NULL UNIQUE,
      trigger_source VARCHAR(30) NOT NULL DEFAULT 'cron_hourly',
      clinics_count INTEGER NOT NULL DEFAULT 0,
      total_card_paid_net NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_card_pending_payout NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_payouts_paid NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_payouts_pending NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_boleto_face NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_boleto_paid NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_boleto_anticipated_net NUMERIC(14,2) NOT NULL DEFAULT 0,
      grand_total_clinic_net NUMERIC(14,2) NOT NULL DEFAULT 0,
      records_count INTEGER NOT NULL DEFAULT 0,
      payload_sha256 VARCHAR(64) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await backupSql`
    CREATE TABLE IF NOT EXISTS backup_clinic_balances (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      snapshot_id UUID NOT NULL REFERENCES backup_snapshots(id) ON DELETE CASCADE,
      clinic_id UUID NOT NULL,
      clinic_nome VARCHAR(255) NOT NULL,
      clinic_cnpj VARCHAR(32),
      clinic_pix_key VARCHAR(200),
      card_paid_net NUMERIC(14,2) NOT NULL DEFAULT 0,
      card_pending_payout NUMERIC(14,2) NOT NULL DEFAULT 0,
      card_paid_out NUMERIC(14,2) NOT NULL DEFAULT 0,
      financing_paid_net NUMERIC(14,2) NOT NULL DEFAULT 0,
      financing_pending_net NUMERIC(14,2) NOT NULL DEFAULT 0,
      boleto_paid_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
      boleto_anticipated_paid NUMERIC(14,2) NOT NULL DEFAULT 0,
      boleto_anticipated_pending NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_clinic_liquidado NUMERIC(14,2) NOT NULL DEFAULT 0,
      total_clinic_a_receber NUMERIC(14,2) NOT NULL DEFAULT 0,
      row_sha256 VARCHAR(64) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await backupSql`
    CREATE TABLE IF NOT EXISTS backup_financial_records (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      snapshot_id UUID NOT NULL REFERENCES backup_snapshots(id) ON DELETE CASCADE,
      clinic_id UUID NOT NULL,
      source_table VARCHAR(50) NOT NULL,
      source_record_id UUID NOT NULL,
      net_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
      gross_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
      status VARCHAR(50) NOT NULL,
      payout_status VARCHAR(50),
      record_data JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
}

export async function runFinancialBackupToSeparateDb(options: {
  triggerSource: 'cron_hourly' | 'admin_manual';
  forceNewSnapshot?: boolean;
}) {
  const startedAt = Date.now();
  const snapshotKey = options.forceNewSnapshot
    ? `manual:${new Date().toISOString()}`
    : buildHourlySnapshotKey(new Date());

  const cfg = getBackupDatabaseConfig();
  if (!cfg.url || !cfg.isSeparateFromPrimary || !cfg.targetHost) {
    const errMsg = cfg.reason || 'Banco separado de backup não configurado.';
    await sql`
      INSERT INTO financial_backup_runs (snapshot_key, trigger_source, status, target_host, duration_ms, error_message)
      VALUES (${snapshotKey}, ${options.triggerSource}, 'FAILED', ${cfg.targetHost}, ${Date.now() - startedAt}, ${errMsg})
    `.catch(() => {});
    throw new Error(errMsg);
  }

  try {
    const { client: backupSql, targetHost } = getBackupSql();
    await ensureBackupSchema(backupSql);

    // Idempotência para disparos duplicados dentro da mesma hora
    if (!options.forceNewSnapshot) {
      const existing = await backupSql`
        SELECT id, payload_sha256, clinics_count, records_count, grand_total_clinic_net, created_at
        FROM backup_snapshots
        WHERE snapshot_key = ${snapshotKey}
        LIMIT 1
      `;
      if (existing[0]) {
        return {
          skippedDuplicate: true,
          snapshotKey,
          backupSnapshotId: String(existing[0].id),
          targetHost,
          clinicsCount: Number(existing[0].clinics_count || 0),
          recordsCount: Number(existing[0].records_count || 0),
          grandTotalClinicNet: Number(existing[0].grand_total_clinic_net || 0),
          payloadSha256: String(existing[0].payload_sha256),
          durationMs: Date.now() - startedAt,
        };
      }
    }

    // 1. Leitura completa do estado financeiro atual no banco primário
    const [clinics, cardLinks, payouts, boletoPlans, boletoInstallments, boletoAnticipations] =
      await Promise.all([
        sql`SELECT id, nome_fantasia, cnpj, chave_pix FROM clinics ORDER BY id ASC`,
        sql`
          SELECT id, code, clinic_id, provider, patient_nome, descricao, net_amount, gross_amount,
                 paid_amount, paid_installments, card_brand, status, payout_status, paid_at, payout_paid_at, created_at
          FROM card_payment_links
        `.catch(() => []),
        sql`
          SELECT id, application_id, clinic_id, valor_tratamento, valor_financiado, taxa_benavera,
                 valor_liquido_clinica, status::text AS status, data_prevista, data_paga, created_at
          FROM payouts
        `.catch(() => []),
        sql`
          SELECT id, code, protocol, clinic_id, patient_nome, descricao, valor_tratamento, valor_entrada,
                 valor_financiado, valor_total_parcelas, installments_count, status, created_at
          FROM boleto_plans
        `.catch(() => []),
        sql`
          SELECT id, plan_id, clinic_id, installment_number, due_date, amount, status, paid_amount,
                 paid_at, anticipation_status
          FROM boleto_installments
        `.catch(() => []),
        sql`
          SELECT id, code, plan_id, clinic_id, status, face_value, discount_amount, fixed_fee_amount,
                 net_advance_amount, pix_key, settled_at, settlement_reference, created_at
          FROM boleto_anticipations
        `.catch(() => []),
      ]);

    const computed = computeClinicLedgerSnapshot({
      clinics: clinics.map((c: any) => ({
        id: String(c.id),
        nome_fantasia: String(c.nome_fantasia || ''),
        cnpj: c.cnpj ? String(c.cnpj) : null,
        chave_pix: c.chave_pix ? String(c.chave_pix) : null,
      })),
      cardLinks: cardLinks.map((l: any) => ({
        clinic_id: String(l.clinic_id),
        status: String(l.status),
        payout_status: String(l.payout_status || ''),
        net_amount: Number(l.net_amount || 0),
      })),
      payouts: payouts.map((p: any) => ({
        clinic_id: String(p.clinic_id),
        status: String(p.status),
        valor_liquido_clinica: p.valor_liquido_clinica !== null ? Number(p.valor_liquido_clinica) : null,
        valor_financiado: p.valor_financiado !== null ? Number(p.valor_financiado) : null,
      })),
      boletoPlans: boletoPlans.map((bp: any) => ({
        clinic_id: String(bp.clinic_id),
        status: String(bp.status),
        valor_total_parcelas: Number(bp.valor_total_parcelas || 0),
      })),
      boletoInstallments: boletoInstallments.map((bi: any) => ({
        clinic_id: String(bi.clinic_id),
        status: String(bi.status),
        amount: Number(bi.amount || 0),
        paid_amount: bi.paid_amount !== null ? Number(bi.paid_amount) : null,
      })),
      boletoAnticipations: boletoAnticipations.map((ba: any) => ({
        clinic_id: String(ba.clinic_id),
        status: String(ba.status),
        net_advance_amount: Number(ba.net_advance_amount || 0),
      })),
    });

    // Monta registros granulares para backup integral
    const granularRecords: Array<{
      clinicId: string;
      sourceTable: string;
      sourceRecordId: string;
      netAmount: number;
      grossAmount: number;
      status: string;
      payoutStatus: string | null;
      recordData: unknown;
    }> = [];

    for (const l of cardLinks as any[]) {
      granularRecords.push({
        clinicId: String(l.clinic_id),
        sourceTable: 'card_payment_links',
        sourceRecordId: String(l.id),
        netAmount: Number(l.net_amount || 0),
        grossAmount: Number(l.paid_amount ?? l.gross_amount ?? 0),
        status: String(l.status || 'PENDING'),
        payoutStatus: l.payout_status ? String(l.payout_status) : null,
        recordData: l,
      });
    }
    for (const p of payouts as any[]) {
      granularRecords.push({
        clinicId: String(p.clinic_id),
        sourceTable: 'payouts',
        sourceRecordId: String(p.id),
        netAmount: Number(p.valor_liquido_clinica ?? p.valor_financiado ?? 0),
        grossAmount: Number(p.valor_financiado ?? p.valor_tratamento ?? 0),
        status: String(p.status || ''),
        payoutStatus: String(p.status || ''),
        recordData: p,
      });
    }
    for (const bp of boletoPlans as any[]) {
      granularRecords.push({
        clinicId: String(bp.clinic_id),
        sourceTable: 'boleto_plans',
        sourceRecordId: String(bp.id),
        netAmount: Number(bp.valor_financiado || 0),
        grossAmount: Number(bp.valor_total_parcelas || 0),
        status: String(bp.status || 'ACTIVE'),
        payoutStatus: null,
        recordData: bp,
      });
    }
    for (const ba of boletoAnticipations as any[]) {
      granularRecords.push({
        clinicId: String(ba.clinic_id),
        sourceTable: 'boleto_anticipations',
        sourceRecordId: String(ba.id),
        netAmount: Number(ba.net_advance_amount || 0),
        grossAmount: Number(ba.face_value || 0),
        status: String(ba.status || ''),
        payoutStatus: String(ba.status || ''),
        recordData: ba,
      });
    }

    // 2. Grava cabeçalho do snapshot no BANCO SEPARADO
    const snapInserted = await backupSql`
      INSERT INTO backup_snapshots (
        snapshot_key, trigger_source, clinics_count,
        total_card_paid_net, total_card_pending_payout,
        total_payouts_paid, total_payouts_pending,
        total_boleto_face, total_boleto_paid, total_boleto_anticipated_net,
        grand_total_clinic_net, records_count, payload_sha256
      ) VALUES (
        ${snapshotKey}, ${options.triggerSource}, ${computed.clinicsCount},
        ${computed.totalCardPaidNet}, ${computed.totalCardPendingPayout},
        ${computed.totalPayoutsPaid}, ${computed.totalPayoutsPending},
        ${computed.totalBoletoFace}, ${computed.totalBoletoPaid}, ${computed.totalBoletoAnticipatedNet},
        ${computed.grandTotalClinicNet}, ${granularRecords.length}, ${computed.payloadSha256}
      )
      RETURNING id, created_at
    `;
    const snapshotId = String(snapInserted[0].id);

    // 3. Grava saldo consolidado de CADA clínica no banco separado
    for (const row of computed.clinicRows) {
      await backupSql`
        INSERT INTO backup_clinic_balances (
          snapshot_id, clinic_id, clinic_nome, clinic_cnpj, clinic_pix_key,
          card_paid_net, card_pending_payout, card_paid_out,
          financing_paid_net, financing_pending_net,
          boleto_paid_amount, boleto_anticipated_paid, boleto_anticipated_pending,
          total_clinic_liquidado, total_clinic_a_receber, row_sha256
        ) VALUES (
          ${snapshotId}::uuid, ${row.clinicId}::uuid, ${row.clinicNome}, ${row.clinicCnpj}, ${row.clinicPixKey},
          ${row.cardPaidNet}, ${row.cardPendingPayout}, ${row.cardPaidOut},
          ${row.financingPaidNet}, ${row.financingPendingNet},
          ${row.boletoPaidAmount}, ${row.boletoAnticipatedPaid}, ${row.boletoAnticipatedPending},
          ${row.totalClinicLiquidado}, ${row.totalClinicAReceber}, ${row.rowSha256}
        )
      `;
    }

    // 4. Grava os registros financeiros individuais no banco separado
    for (const rec of granularRecords) {
      await backupSql`
        INSERT INTO backup_financial_records (
          snapshot_id, clinic_id, source_table, source_record_id,
          net_amount, gross_amount, status, payout_status, record_data
        ) VALUES (
          ${snapshotId}::uuid, ${rec.clinicId}::uuid, ${rec.sourceTable}, ${rec.sourceRecordId}::uuid,
          ${rec.netAmount}, ${rec.grossAmount}, ${rec.status}, ${rec.payoutStatus},
          ${JSON.stringify(rec.recordData)}::jsonb
        )
      `;
    }

    const durationMs = Date.now() - startedAt;

    // 5. Registra auditoria do backup bem-sucedido no banco primário
    await sql`
      INSERT INTO financial_backup_runs (
        snapshot_key, backup_snapshot_id, trigger_source, status, target_host,
        clinics_count, records_count, grand_total_clinic_net, payload_sha256, duration_ms
      ) VALUES (
        ${snapshotKey}, ${snapshotId}::uuid, ${options.triggerSource}, 'OK', ${targetHost},
        ${computed.clinicsCount}, ${granularRecords.length}, ${computed.grandTotalClinicNet},
        ${computed.payloadSha256}, ${durationMs}
      )
    `;

    return {
      skippedDuplicate: false,
      snapshotKey,
      backupSnapshotId: snapshotId,
      targetHost,
      clinicsCount: computed.clinicsCount,
      recordsCount: granularRecords.length,
      grandTotalClinicNet: computed.grandTotalClinicNet,
      payloadSha256: computed.payloadSha256,
      durationMs,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erro desconhecido no backup financeiro.';
    await sql`
      INSERT INTO financial_backup_runs (snapshot_key, trigger_source, status, target_host, duration_ms, error_message)
      VALUES (${snapshotKey}, ${options.triggerSource}, 'FAILED', ${cfg.targetHost}, ${Date.now() - startedAt}, ${msg.slice(0, 800)})
    `.catch(() => {});
    throw err;
  }
}

export async function getFinancialBackupOverview() {
  const cfg = getBackupDatabaseConfig();
  const recentRuns = await sql`
    SELECT * FROM financial_backup_runs
    ORDER BY created_at DESC
    LIMIT 24
  `.catch(() => []);

  let remoteSnapshots: Array<Record<string, unknown>> = [];
  let remoteError: string | null = null;

  if (cfg.isSeparateFromPrimary && cfg.url) {
    try {
      const { client: backupSql } = getBackupSql();
      const snaps = await backupSql`
        SELECT id, snapshot_key, trigger_source, clinics_count, records_count,
               total_card_paid_net, total_card_pending_payout, total_payouts_paid,
               total_payouts_pending, total_boleto_anticipated_net, grand_total_clinic_net,
               payload_sha256, created_at
        FROM backup_snapshots
        ORDER BY created_at DESC
        LIMIT 12
      `;
      remoteSnapshots = snaps.map((s: any) => ({
        ...s,
        total_card_paid_net: Number(s.total_card_paid_net || 0),
        total_card_pending_payout: Number(s.total_card_pending_payout || 0),
        total_payouts_paid: Number(s.total_payouts_paid || 0),
        total_payouts_pending: Number(s.total_payouts_pending || 0),
        total_boleto_anticipated_net: Number(s.total_boleto_anticipated_net || 0),
        grand_total_clinic_net: Number(s.grand_total_clinic_net || 0),
      }));
    } catch (err) {
      remoteError = err instanceof Error ? err.message : 'Não foi possível consultar o banco separado.';
    }
  }

  return {
    configured: cfg.isSeparateFromPrimary,
    targetHost: cfg.targetHost,
    configReason: cfg.reason || null,
    remoteError,
    recentRuns: recentRuns.map((r: any) => ({
      ...r,
      grand_total_clinic_net: Number(r.grand_total_clinic_net || 0),
    })),
    remoteSnapshots,
  };
}
