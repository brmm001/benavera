// src/app/api/boleto/[code]/route.ts
// API pública zero-PII para o paciente consultar seu carnê de boleto parcelado e gerar 2ª via da parcela

import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/benavera-db';
import { isValidBoletoCode } from '@/lib/boletos/pricing';
import { issueInstallmentBankSlip } from '@/lib/boletos/service';

function maskName(nome: string): string {
  const parts = String(nome || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] || 'Paciente';
  return `${parts[0]} ${parts.slice(1).map(p => `${p[0]}.`).join(' ')}`;
}

function normDate(raw: unknown): string {
  if (!raw) return '';
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  return String(raw).slice(0, 10);
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;
  if (!isValidBoletoCode(code)) {
    return NextResponse.json({ error: 'Código de carnê inválido.' }, { status: 400 });
  }

  try {
    const rows = await sql`
      SELECT bp.id, bp.code, bp.protocol, bp.patient_nome, bp.descricao,
             bp.valor_tratamento, bp.valor_entrada, bp.valor_financiado, bp.valor_total_parcelas,
             bp.installments_count, bp.monthly_interest_percent, bp.status, bp.provider, bp.created_at,
             c.nome_fantasia AS clinic_nome, c.whatsapp AS clinic_whatsapp, c.telefone AS clinic_telefone
      FROM boleto_plans bp
      JOIN clinics c ON c.id = bp.clinic_id
      WHERE bp.code = ${code}
      LIMIT 1
    `;
    const plan = rows[0];
    if (!plan) {
      return NextResponse.json({ error: 'Carnê de boleto não encontrado.' }, { status: 404 });
    }

    const instRows = await sql`
      SELECT id, installment_number, due_date, amount, status, provider,
             digitable_line, barcode, pdf_url, bank_slip_expires_at, paid_at
      FROM boleto_installments
      WHERE plan_id = ${plan.id}::uuid
      ORDER BY installment_number ASC
    `;

    return NextResponse.json(
      {
        plan: {
          code: plan.code,
          protocol: plan.protocol,
          patientDisplayName: maskName(String(plan.patient_nome || '')),
          clinicName: String(plan.clinic_nome || 'Clínica'),
          clinicPhone: plan.clinic_whatsapp || plan.clinic_telefone || null,
          descricao: String(plan.descricao || ''),
          valorTratamento: Number(plan.valor_tratamento || 0),
          valorEntrada: Number(plan.valor_entrada || 0),
          valorFinanciado: Number(plan.valor_financiado || 0),
          valorTotalParcelas: Number(plan.valor_total_parcelas || 0),
          installmentsCount: Number(plan.installments_count || 1),
          monthlyInterestPercent: Number(plan.monthly_interest_percent || 0),
          status: String(plan.status),
          provider: String(plan.provider),
          createdAt: plan.created_at,
        },
        installments: instRows.map(r => ({
          id: String(r.id),
          installmentNumber: Number(r.installment_number),
          dueDate: normDate(r.due_date),
          amount: Number(r.amount || 0),
          status: String(r.status),
          provider: String(r.provider),
          digitableLine: r.digitable_line ? String(r.digitable_line) : null,
          barcode: r.barcode ? String(r.barcode) : null,
          pdfUrl: r.pdf_url ? String(r.pdf_url) : null,
          bankSlipExpiresAt: r.bank_slip_expires_at,
          paidAt: r.paid_at,
        })),
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[API Public Boleto GET]', err);
    return NextResponse.json({ error: 'Erro ao consultar carnê.' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code } = await params;
  if (!isValidBoletoCode(code)) {
    return NextResponse.json({ error: 'Código de carnê inválido.' }, { status: 400 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const installmentId = String(body.installmentId || '').trim();
    if (!installmentId) {
      return NextResponse.json({ error: 'Informe a parcela desejada.' }, { status: 400 });
    }

    // Garante que a parcela realmente pertence ao carnê do código público
    const check = await sql`
      SELECT bi.id FROM boleto_installments bi
      JOIN boleto_plans bp ON bp.id = bi.plan_id
      WHERE bp.code = ${code} AND bi.id = ${installmentId}::uuid
      LIMIT 1
    `;
    if (!check[0]) {
      return NextResponse.json({ error: 'Parcela não pertence a este carnê.' }, { status: 404 });
    }

    const updated = await issueInstallmentBankSlip(installmentId, null);
    return NextResponse.json({
      success: true,
      installment: {
        id: String(updated.id),
        digitableLine: updated.digitable_line ? String(updated.digitable_line) : null,
        barcode: updated.barcode ? String(updated.barcode) : null,
        pdfUrl: updated.pdf_url ? String(updated.pdf_url) : null,
        bankSlipExpiresAt: updated.bank_slip_expires_at,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Não foi possível emitir o boleto desta parcela.';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
