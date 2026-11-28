// src/app/api/painel/studio/route.ts
// API: Benavera Studio — Construtor Low-Code / No-Code (Objetos, Campos e Registros Validados)
import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/benavera-db';
import { requireClinicModule } from '@/lib/clinic-modules';
import { isValidUuid, type DataClassification } from '@/lib/core/security';
import { checkAndConsumeQuota } from '@/lib/core/quotas';
import { moveToTrash, recordCoreAudit } from '@/lib/core/events';
import {
  normalizeSlug,
  VALID_STUDIO_FIELD_TYPES,
  validateStudioRecordData,
  type StudioFieldDefinition,
  type StudioFieldType,
} from '@/lib/studio/engine';

const VALID_CLASSIFICATIONS = new Set<DataClassification>(['COMMERCIAL', 'CLINICAL', 'FINANCIAL', 'OPERATIONAL']);

export async function GET(request: NextRequest) {
  const g = await requireClinicModule('benavera_studio');
  if (!g.ok) return g.response;

  const objectId = request.nextUrl.searchParams.get('objectId');

  const [objects, fields] = await Promise.all([
    sql`
      SELECT o.*, (SELECT COUNT(*) FROM studio_records r WHERE r.object_id = o.id) AS records_count
      FROM studio_objects o
      WHERE o.clinic_id = ${g.ctx.clinicId}::uuid AND o.active = TRUE
      ORDER BY o.created_at DESC
    `,
    sql`
      SELECT * FROM studio_fields
      WHERE clinic_id = ${g.ctx.clinicId}::uuid
      ORDER BY sort_order ASC, created_at ASC
    `,
  ]);

  let records: Record<string, unknown>[] = [];
  if (objectId && isValidUuid(objectId)) {
    records = await sql`
      SELECT * FROM studio_records
      WHERE clinic_id = ${g.ctx.clinicId}::uuid AND object_id = ${objectId}::uuid
      ORDER BY created_at DESC
      LIMIT 200
    `;
  }

  return NextResponse.json(
    { success: true, objects, fields, records },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: NextRequest) {
  const g = await requireClinicModule('benavera_studio');
  if (!g.ok) return g.response;

  try {
    const body = await request.json().catch(() => ({}));
    const kind = String(body.kind || 'object');

    if (kind === 'object') {
      const name = String(body.name || '').trim();
      if (!name) return NextResponse.json({ error: 'Nome do objeto é obrigatório.' }, { status: 400 });
      const slug = normalizeSlug(String(body.slug || name));
      if (!slug) return NextResponse.json({ error: 'Slug inválido.' }, { status: 400 });
      const classification = VALID_CLASSIFICATIONS.has(body.data_classification)
        ? (body.data_classification as DataClassification)
        : 'COMMERCIAL';

      const objRows = await sql`
        INSERT INTO studio_objects (clinic_id, slug, name, plural_name, description, icon, data_classification, created_by)
        VALUES (
          ${g.ctx.clinicId}::uuid,
          ${slug},
          ${name.slice(0, 120)},
          ${String(body.plural_name || `${name}s`).slice(0, 120)},
          ${body.description ? String(body.description).slice(0, 600) : null},
          ${body.icon ? String(body.icon).slice(0, 40) : 'Database'},
          ${classification},
          ${g.ctx.session.name}
        )
        RETURNING *
      `;
      const createdObj = objRows[0];

      const initialFields = Array.isArray(body.fields) ? body.fields : [];
      for (let idx = 0; idx < initialFields.length && idx < 40; idx++) {
        const f = initialFields[idx] as Record<string, unknown>;
        const label = String(f.label || '').trim();
        const key = normalizeSlug(String(f.field_key || label));
        const fType = String(f.field_type || 'text') as StudioFieldType;
        if (!label || !key || !VALID_STUDIO_FIELD_TYPES.has(fType)) continue;
        await sql`
          INSERT INTO studio_fields (object_id, clinic_id, field_key, label, field_type, required, options, sort_order)
          VALUES (
            ${String(createdObj.id)}::uuid,
            ${g.ctx.clinicId}::uuid,
            ${key},
            ${label.slice(0, 120)},
            ${fType},
            ${Boolean(f.required)},
            ${JSON.stringify(Array.isArray(f.options) ? f.options : [])}::jsonb,
            ${idx}
          )
          ON CONFLICT (object_id, field_key) DO NOTHING
        `;
      }

      await recordCoreAudit({
        clinicId: g.ctx.clinicId,
        actorId: g.ctx.session.userId,
        actorName: g.ctx.session.name,
        actorRole: g.ctx.session.role,
        moduleId: 'benavera_studio',
        action: 'CREATE_OBJECT',
        entityType: 'studio_objects',
        entityId: String(createdObj.id),
        afterState: { name, slug, classification },
      });

      return NextResponse.json({ success: true, object: createdObj }, { status: 201 });
    }

    if (kind === 'field') {
      const objectId = String(body.object_id || '');
      if (!isValidUuid(objectId)) return NextResponse.json({ error: 'Objeto inválido.' }, { status: 400 });
      const label = String(body.label || '').trim();
      const key = normalizeSlug(String(body.field_key || label));
      const fType = String(body.field_type || 'text') as StudioFieldType;
      if (!label || !key || !VALID_STUDIO_FIELD_TYPES.has(fType)) {
        return NextResponse.json({ error: 'Nome ou tipo de campo inválido.' }, { status: 400 });
      }
      const ownerCheck = await sql`SELECT id FROM studio_objects WHERE id = ${objectId}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid LIMIT 1`;
      if (!ownerCheck[0]) return NextResponse.json({ error: 'Objeto não encontrado.' }, { status: 404 });

      const rows = await sql`
        INSERT INTO studio_fields (object_id, clinic_id, field_key, label, field_type, required, options)
        VALUES (
          ${objectId}::uuid, ${g.ctx.clinicId}::uuid, ${key}, ${label.slice(0, 120)}, ${fType},
          ${Boolean(body.required)}, ${JSON.stringify(Array.isArray(body.options) ? body.options : [])}::jsonb
        )
        RETURNING *
      `;
      return NextResponse.json({ success: true, field: rows[0] }, { status: 201 });
    }

    if (kind === 'record') {
      const objectId = String(body.object_id || '');
      if (!isValidUuid(objectId)) return NextResponse.json({ error: 'Objeto inválido.' }, { status: 400 });

      const quota = await checkAndConsumeQuota({
        clinicId: g.ctx.clinicId,
        moduleId: 'benavera_studio',
        metricKey: 'studio_records',
        quantity: 1,
        actorId: g.ctx.session.userId,
      });
      if (!quota.allowed) return NextResponse.json({ error: quota.reason, quota }, { status: 429 });

      const fieldsRows = await sql`
        SELECT field_key, label, field_type, required, options
        FROM studio_fields
        WHERE object_id = ${objectId}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid
        ORDER BY sort_order ASC
      `;
      if (fieldsRows.length === 0) {
        return NextResponse.json({ error: 'Objeto sem campos definidos ou não encontrado.' }, { status: 404 });
      }

      const defs: StudioFieldDefinition[] = fieldsRows.map((f) => ({
        field_key: String(f.field_key),
        label: String(f.label),
        field_type: String(f.field_type) as StudioFieldType,
        required: Boolean(f.required),
        options: Array.isArray(f.options) ? (f.options as string[]) : [],
      }));

      const rawData = (body.data && typeof body.data === 'object' ? body.data : {}) as Record<string, unknown>;
      const validation = validateStudioRecordData(defs, rawData);
      if (!validation.valid) {
        return NextResponse.json({ error: validation.errors.join(' ') }, { status: 400 });
      }

      const rows = await sql`
        INSERT INTO studio_records (object_id, clinic_id, data, created_by, updated_by)
        VALUES (${objectId}::uuid, ${g.ctx.clinicId}::uuid, ${JSON.stringify(validation.sanitized)}::jsonb, ${g.ctx.session.name}, ${g.ctx.session.name})
        RETURNING *
      `;
      return NextResponse.json({ success: true, record: rows[0] }, { status: 201 });
    }

    return NextResponse.json({ error: 'Tipo de operação inválido.' }, { status: 400 });
  } catch (err) {
    console.error('[API Painel Studio POST]', err);
    return NextResponse.json({ error: 'Erro ao salvar no Benavera Studio (verifique duplicidade de slug/campo).' }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const g = await requireClinicModule('benavera_studio');
  if (!g.ok) return g.response;

  const id = request.nextUrl.searchParams.get('id') || '';
  if (!isValidUuid(id)) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 });

  const rows = await sql`
    SELECT * FROM studio_records WHERE id = ${id}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid LIMIT 1
  `;
  if (!rows[0]) return NextResponse.json({ error: 'Registro não encontrado.' }, { status: 404 });

  await moveToTrash({
    clinicId: g.ctx.clinicId,
    entityType: 'studio_records',
    entityId: id,
    displayLabel: `Registro Studio (${id.slice(0, 8)})`,
    snapshot: rows[0] as Record<string, unknown>,
    deletedById: g.ctx.session.userId,
    deletedByName: g.ctx.session.name,
  });

  await sql`DELETE FROM studio_records WHERE id = ${id}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid`;
  return NextResponse.json({ success: true, movedToTrash: true });
}
