// src/app/api/core/units/route.ts
// Gestão de Filiais e Unidades por Organização (Benavera Core)
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { isValidUuid } from '@/lib/core/security';
import { recordCoreAudit } from '@/lib/core/events';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!session.clinicId) return NextResponse.json({ error: 'Acesso exclusivo de clínicas.' }, { status: 403 });

  const units = await sql`
    SELECT * FROM core_units
    WHERE clinic_id = ${session.clinicId}::uuid
    ORDER BY is_headquarters DESC, created_at ASC
  `;
  return NextResponse.json({ success: true, units }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!session.clinicId || session.role !== 'CLINIC_ADMIN') {
    return NextResponse.json({ error: 'Apenas administradores da clínica podem criar unidades.' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const name = String(body.name || '').trim();
  if (!name) return NextResponse.json({ error: 'Nome da unidade é obrigatório.' }, { status: 400 });

  const rows = await sql`
    INSERT INTO core_units (clinic_id, name, code, cnpj, phone, city, state, timezone, currency, is_headquarters)
    VALUES (
      ${session.clinicId}::uuid,
      ${name.slice(0, 160)},
      ${body.code ? String(body.code).slice(0, 40) : null},
      ${body.cnpj ? String(body.cnpj).slice(0, 24) : null},
      ${body.phone ? String(body.phone).slice(0, 30) : null},
      ${body.city ? String(body.city).slice(0, 100) : null},
      ${body.state ? String(body.state).slice(0, 4).toUpperCase() : null},
      ${body.timezone ? String(body.timezone).slice(0, 64) : 'America/Sao_Paulo'},
      ${body.currency ? String(body.currency).slice(0, 8).toUpperCase() : 'BRL'},
      ${Boolean(body.is_headquarters)}
    )
    RETURNING *
  `;

  await recordCoreAudit({
    clinicId: session.clinicId,
    actorId: session.userId,
    actorName: session.name,
    actorRole: session.role,
    moduleId: 'benavera_core',
    action: 'CREATE_UNIT',
    entityType: 'core_units',
    entityId: String(rows[0].id),
    afterState: rows[0],
  });

  return NextResponse.json({ success: true, unit: rows[0] }, { status: 201 });
}

export async function PATCH(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!session.clinicId || session.role !== 'CLINIC_ADMIN') {
    return NextResponse.json({ error: 'Apenas administradores da clínica podem editar unidades.' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const id = String(body.id || '');
  if (!isValidUuid(id)) return NextResponse.json({ error: 'ID de unidade inválido.' }, { status: 400 });

  const rows = await sql`
    UPDATE core_units SET
      name = COALESCE(${body.name ? String(body.name).slice(0, 160) : null}, name),
      active = COALESCE(${typeof body.active === 'boolean' ? body.active : null}, active),
      city = COALESCE(${body.city !== undefined ? String(body.city).slice(0, 100) : null}, city),
      state = COALESCE(${body.state !== undefined ? String(body.state).slice(0, 4).toUpperCase() : null}, state),
      updated_at = NOW()
    WHERE id = ${id}::uuid AND clinic_id = ${session.clinicId}::uuid
    RETURNING *
  `;
  if (!rows[0]) return NextResponse.json({ error: 'Unidade não encontrada.' }, { status: 404 });
  return NextResponse.json({ success: true, unit: rows[0] });
}
