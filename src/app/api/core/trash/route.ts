// src/app/api/core/trash/route.ts
// Lixeira e Recuperação de Registros (Soft Delete — Lote 1 Benavera Core)
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { isValidUuid } from '@/lib/core/security';
import { recordCoreAudit } from '@/lib/core/events';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!session.clinicId) return NextResponse.json({ error: 'Acesso exclusivo de clínicas.' }, { status: 403 });

  const items = await sql`
    SELECT id, entity_type, entity_id, display_label, deleted_by_name, deleted_at, purge_after
    FROM core_trash
    WHERE clinic_id = ${session.clinicId}::uuid AND restored_at IS NULL
    ORDER BY deleted_at DESC
    LIMIT 100
  `;

  return NextResponse.json({ success: true, items }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!session.clinicId || !['CLINIC_ADMIN', 'CLINIC_ATTENDANT'].includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para restaurar registros.' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const trashId = String(body.trashId || '');
  if (!isValidUuid(trashId)) {
    return NextResponse.json({ error: 'ID de lixeira inválido.' }, { status: 400 });
  }

  try {
    const rows = await sql`
      SELECT * FROM core_trash
      WHERE id = ${trashId}::uuid AND clinic_id = ${session.clinicId}::uuid AND restored_at IS NULL
      LIMIT 1
    `;
    const item = rows[0];
    if (!item) return NextResponse.json({ error: 'Registro não encontrado na lixeira.' }, { status: 404 });

    const snap = (item.snapshot || {}) as Record<string, unknown>;
    const entityType = String(item.entity_type);

    if (entityType === 'clinic_crm_deals') {
      await sql`
        INSERT INTO clinic_crm_deals (
          id, clinic_id, patient_name, patient_phone, patient_email, procedimento,
          valor, stage, responsavel, notas, custom_fields, next_action_at
        ) VALUES (
          ${String(snap.id)}::uuid, ${session.clinicId}::uuid,
          ${String(snap.patient_name || 'Paciente')},
          ${snap.patient_phone ? String(snap.patient_phone) : null},
          ${snap.patient_email ? String(snap.patient_email) : null},
          ${snap.procedimento ? String(snap.procedimento) : null},
          ${Number(snap.valor || 0)},
          ${String(snap.stage || 'novo_paciente')},
          ${snap.responsavel ? String(snap.responsavel) : session.name},
          ${snap.notas ? String(snap.notas) : null},
          ${JSON.stringify(snap.custom_fields || {})}::jsonb,
          ${snap.next_action_at ? String(snap.next_action_at) : null}
        )
        ON CONFLICT (id) DO NOTHING
      `;
    } else if (entityType === 'flow_definitions') {
      await sql`
        INSERT INTO flow_definitions (
          id, clinic_id, name, description, trigger_type, trigger_config, nodes, edges, version, status, created_by, updated_by
        ) VALUES (
          ${String(snap.id)}::uuid, ${session.clinicId}::uuid,
          ${String(snap.name || 'Fluxo restaurado')},
          ${snap.description ? String(snap.description) : null},
          ${String(snap.trigger_type || 'manual')},
          ${JSON.stringify(snap.trigger_config || {})}::jsonb,
          ${JSON.stringify(snap.nodes || [])}::jsonb,
          ${JSON.stringify(snap.edges || [])}::jsonb,
          ${Number(snap.version || 1)},
          'DRAFT',
          ${snap.created_by ? String(snap.created_by) : session.name},
          ${session.name}
        )
        ON CONFLICT (id) DO NOTHING
      `;
    } else if (entityType === 'studio_records') {
      await sql`
        INSERT INTO studio_records (id, object_id, clinic_id, data, created_by, updated_by)
        VALUES (
          ${String(snap.id)}::uuid,
          ${String(snap.object_id)}::uuid,
          ${session.clinicId}::uuid,
          ${JSON.stringify(snap.data || {})}::jsonb,
          ${snap.created_by ? String(snap.created_by) : session.name},
          ${session.name}
        )
        ON CONFLICT (id) DO NOTHING
      `;
    } else {
      return NextResponse.json({ error: `Restauração ainda não habilitada para ${entityType} neste lote.` }, { status: 400 });
    }

    await sql`
      UPDATE core_trash SET restored_at = NOW(), restored_by_name = ${session.name}
      WHERE id = ${trashId}::uuid AND clinic_id = ${session.clinicId}::uuid
    `;

    await recordCoreAudit({
      clinicId: session.clinicId,
      actorId: session.userId,
      actorName: session.name,
      actorRole: session.role,
      moduleId: 'benavera_core',
      action: 'RESTORE_FROM_TRASH',
      entityType,
      entityId: String(item.entity_id),
      afterState: { trashId },
    });

    return NextResponse.json({ success: true, restoredEntityType: entityType, restoredEntityId: String(item.entity_id) });
  } catch (err) {
    console.error('[API Core Trash POST]', err);
    return NextResponse.json({ error: 'Erro ao restaurar registro da lixeira.' }, { status: 500 });
  }
}
