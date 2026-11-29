// src/app/api/painel/service/route.ts
// API: Benavera Service — Caixa de Entrada Unificada, Chamados, SLA, CSAT/NPS e Base de Conhecimento
import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/benavera-db';
import { requireClinicModule } from '@/lib/clinic-modules';
import { isValidUuid } from '@/lib/core/security';
import { checkAndConsumeQuota } from '@/lib/core/quotas';
import { emitCoreEvent } from '@/lib/core/events';

const SLA_HOURS_BY_PRIORITY: Record<string, number> = {
  URGENT: 2,
  HIGH: 6,
  MEDIUM: 24,
  LOW: 72,
};

export async function GET(request: NextRequest) {
  const g = await requireClinicModule('benavera_service');
  if (!g.ok) return g.response;

  const ticketId = request.nextUrl.searchParams.get('ticketId');

  const [tickets, kb] = await Promise.all([
    sql`
      SELECT * FROM service_tickets
      WHERE clinic_id = ${g.ctx.clinicId}::uuid
      ORDER BY updated_at DESC
      LIMIT 150
    `,
    sql`
      SELECT * FROM service_kb_articles
      WHERE clinic_id = ${g.ctx.clinicId}::uuid AND published = TRUE
      ORDER BY updated_at DESC
      LIMIT 80
    `,
  ]);

  let messages: Record<string, unknown>[] = [];
  if (ticketId && isValidUuid(ticketId)) {
    messages = await sql`
      SELECT * FROM service_messages
      WHERE ticket_id = ${ticketId}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid
      ORDER BY created_at ASC
    `;
  }

  const now = Date.now();
  const openCount = tickets.filter((t) => !['RESOLVED', 'CLOSED'].includes(String(t.status))).length;
  const slaBreached = tickets.filter(
    (t) => !['RESOLVED', 'CLOSED'].includes(String(t.status)) && t.sla_due_at && Date.parse(String(t.sla_due_at)) < now
  ).length;
  const csatVals = tickets.map((t) => Number(t.csat_score)).filter((v) => v >= 1 && v <= 5);
  const avgCsat = csatVals.length > 0 ? Number((csatVals.reduce((a, b) => a + b, 0) / csatVals.length).toFixed(2)) : null;

  return NextResponse.json(
    {
      success: true,
      tickets,
      messages,
      kb,
      metrics: { total: tickets.length, openCount, slaBreached, avgCsat },
    },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: NextRequest) {
  const g = await requireClinicModule('benavera_service');
  if (!g.ok) return g.response;

  try {
    const body = await request.json().catch(() => ({}));
    const kind = String(body.kind || 'ticket');

    if (kind === 'ticket') {
      const contactName = String(body.contact_name || '').trim();
      const subject = String(body.subject || '').trim();
      if (!contactName || !subject) {
        return NextResponse.json({ error: 'Nome do paciente/contato e assunto são obrigatórios.' }, { status: 400 });
      }

      const quota = await checkAndConsumeQuota({
        clinicId: g.ctx.clinicId,
        moduleId: 'benavera_service',
        metricKey: 'service_tickets',
        quantity: 1,
        actorId: g.ctx.session.userId,
      });
      if (!quota.allowed) return NextResponse.json({ error: quota.reason, quota }, { status: 429 });

      const priority = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(String(body.priority)) ? String(body.priority) : 'MEDIUM';
      const channel = ['WHATSAPP', 'WEB_CHAT', 'EMAIL', 'SMS', 'PHONE', 'INTERNAL'].includes(String(body.channel))
        ? String(body.channel)
        : 'WHATSAPP';
      const protocol = `SRV-${new Date().getFullYear()}-${String(Math.floor(100000 + Math.random() * 900000))}`;
      const slaDue = new Date(Date.now() + (SLA_HOURS_BY_PRIORITY[priority] || 24) * 3600 * 1000).toISOString();

      const rows = await sql`
        INSERT INTO service_tickets (
          clinic_id, protocol, channel, contact_name, contact_phone, contact_email,
          subject, category, priority, status, assigned_to, sla_due_at
        ) VALUES (
          ${g.ctx.clinicId}::uuid, ${protocol}, ${channel}, ${contactName.slice(0, 160)},
          ${body.contact_phone ? String(body.contact_phone).slice(0, 40) : null},
          ${body.contact_email ? String(body.contact_email).slice(0, 160) : null},
          ${subject.slice(0, 200)},
          ${String(body.category || 'atendimento').slice(0, 64)},
          ${priority}, 'OPEN', ${g.ctx.session.name}, ${slaDue}
        )
        RETURNING *
      `;

      const ticket = rows[0];
      if (body.initial_message && String(body.initial_message).trim()) {
        await sql`
          INSERT INTO service_messages (ticket_id, clinic_id, sender_type, sender_name, body, is_internal_note)
          VALUES (${String(ticket.id)}::uuid, ${g.ctx.clinicId}::uuid, 'CUSTOMER', ${contactName.slice(0, 150)}, ${String(body.initial_message).slice(0, 3000)}, FALSE)
        `;
      }

      await emitCoreEvent({
        clinicId: g.ctx.clinicId,
        eventType: 'SERVICE_TICKET_CREATED',
        sourceModule: 'benavera_service',
        entityType: 'service_tickets',
        entityId: String(ticket.id),
        actorId: g.ctx.session.userId,
        actorName: g.ctx.session.name,
        payload: { protocol, priority, channel },
      });

      return NextResponse.json({ success: true, ticket }, { status: 201 });
    }

    if (kind === 'message') {
      const ticketId = String(body.ticket_id || '');
      const text = String(body.body || '').trim();
      if (!isValidUuid(ticketId) || !text) {
        return NextResponse.json({ error: 'Chamado e mensagem são obrigatórios.' }, { status: 400 });
      }
      const check = await sql`SELECT id, first_response_at FROM service_tickets WHERE id = ${ticketId}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid LIMIT 1`;
      if (!check[0]) return NextResponse.json({ error: 'Chamado não encontrado.' }, { status: 404 });

      const isInternal = Boolean(body.is_internal_note);
      const rows = await sql`
        INSERT INTO service_messages (ticket_id, clinic_id, sender_type, sender_name, body, is_internal_note)
        VALUES (${ticketId}::uuid, ${g.ctx.clinicId}::uuid, 'AGENT', ${g.ctx.session.name}, ${text.slice(0, 3000)}, ${isInternal})
        RETURNING *
      `;

      await sql`
        UPDATE service_tickets SET
          first_response_at = CASE WHEN ${!isInternal} AND first_response_at IS NULL THEN NOW() ELSE first_response_at END,
          status = CASE WHEN status = 'OPEN' AND ${!isInternal} THEN 'IN_PROGRESS' ELSE status END,
          updated_at = NOW()
        WHERE id = ${ticketId}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid
      `;

      return NextResponse.json({ success: true, message: rows[0] }, { status: 201 });
    }

    if (kind === 'kb') {
      const title = String(body.title || '').trim();
      const content = String(body.content || '').trim();
      if (!title || !content) return NextResponse.json({ error: 'Título e conteúdo obrigatórios.' }, { status: 400 });
      const rows = await sql`
        INSERT INTO service_kb_articles (clinic_id, title, category, content, shortcut, created_by)
        VALUES (
          ${g.ctx.clinicId}::uuid, ${title.slice(0, 200)}, ${String(body.category || 'geral').slice(0, 80)},
          ${content.slice(0, 4000)}, ${body.shortcut ? String(body.shortcut).slice(0, 40) : null}, ${g.ctx.session.name}
        )
        RETURNING *
      `;
      return NextResponse.json({ success: true, article: rows[0] }, { status: 201 });
    }

    return NextResponse.json({ error: 'Operação inválida.' }, { status: 400 });
  } catch (err) {
    console.error('[API Painel Service POST]', err);
    return NextResponse.json({ error: 'Erro ao salvar no Benavera Service.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const g = await requireClinicModule('benavera_service');
  if (!g.ok) return g.response;

  const body = await request.json().catch(() => ({}));
  const id = String(body.id || '');
  if (!isValidUuid(id)) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 });

  const status = ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'].includes(String(body.status))
    ? String(body.status)
    : null;
  const csat = body.csat_score !== undefined ? Math.min(5, Math.max(1, Number(body.csat_score))) : null;
  const nps = body.nps_score !== undefined ? Math.min(10, Math.max(0, Number(body.nps_score))) : null;

  const rows = await sql`
    UPDATE service_tickets SET
      status = COALESCE(${status}, status),
      csat_score = COALESCE(${csat}, csat_score),
      nps_score = COALESCE(${nps}, nps_score),
      resolved_at = CASE WHEN ${status === 'RESOLVED' || status === 'CLOSED'} THEN COALESCE(resolved_at, NOW()) ELSE resolved_at END,
      updated_at = NOW()
    WHERE id = ${id}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid
    RETURNING *
  `;
  if (!rows[0]) return NextResponse.json({ error: 'Chamado não encontrado.' }, { status: 404 });
  return NextResponse.json({ success: true, ticket: rows[0] });
}
