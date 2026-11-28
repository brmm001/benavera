// src/lib/core/events.ts
// Barramento central de eventos (core_events), Auditoria Estruturada (core_audit_logs)
// e Lixeira / Recuperação de Registros (core_trash).

import { sql } from '../benavera-db';

export async function emitCoreEvent(params: {
  clinicId: string | null;
  eventType: string;
  sourceModule: string;
  entityType?: string | null;
  entityId?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  payload?: Record<string, unknown>;
  idempotencyKey?: string | null;
}): Promise<{ emitted: boolean; id?: string }> {
  try {
    const rows = await sql`
      INSERT INTO core_events (
        clinic_id, event_type, source_module, entity_type, entity_id,
        actor_id, actor_name, payload, idempotency_key
      ) VALUES (
        ${params.clinicId ?? null},
        ${params.eventType.slice(0, 120)},
        ${params.sourceModule.slice(0, 64)},
        ${params.entityType ? params.entityType.slice(0, 64) : null},
        ${params.entityId ? params.entityId.slice(0, 120) : null},
        ${params.actorId ?? null},
        ${params.actorName ? params.actorName.slice(0, 150) : null},
        ${JSON.stringify(params.payload || {})}::jsonb,
        ${params.idempotencyKey ? params.idempotencyKey.slice(0, 160) : null}
      )
      ON CONFLICT DO NOTHING
      RETURNING id
    `;
    return { emitted: Boolean(rows[0]), id: rows[0]?.id ? String(rows[0].id) : undefined };
  } catch (err) {
    console.error('[CoreEvents] Erro ao emitir evento:', err);
    return { emitted: false };
  }
}

export async function recordCoreAudit(params: {
  clinicId?: string | null;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: string | null;
  moduleId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  beforeState?: unknown;
  afterState?: unknown;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  try {
    await sql`
      INSERT INTO core_audit_logs (
        clinic_id, actor_id, actor_name, actor_role, module_id, action,
        entity_type, entity_id, before_state, after_state, ip_address, user_agent
      ) VALUES (
        ${params.clinicId ?? null},
        ${params.actorId ?? null},
        ${params.actorName ? params.actorName.slice(0, 150) : null},
        ${params.actorRole ? params.actorRole.slice(0, 64) : null},
        ${params.moduleId.slice(0, 64)},
        ${params.action.slice(0, 80)},
        ${params.entityType.slice(0, 64)},
        ${params.entityId ? params.entityId.slice(0, 120) : null},
        ${params.beforeState !== undefined ? JSON.stringify(params.beforeState) : null}::jsonb,
        ${params.afterState !== undefined ? JSON.stringify(params.afterState) : null}::jsonb,
        ${params.ipAddress ? params.ipAddress.slice(0, 64) : null},
        ${params.userAgent ? params.userAgent.slice(0, 300) : null}
      )
    `;
  } catch (err) {
    console.error('[CoreAudit] Erro ao gravar auditoria:', err);
  }
}

export async function moveToTrash(params: {
  clinicId: string;
  entityType: 'clinic_crm_deals' | 'flow_definitions' | 'studio_records' | 'service_tickets';
  entityId: string;
  displayLabel: string;
  snapshot: Record<string, unknown>;
  deletedById?: string | null;
  deletedByName?: string | null;
}): Promise<string | null> {
  try {
    const rows = await sql`
      INSERT INTO core_trash (
        clinic_id, entity_type, entity_id, display_label, snapshot, deleted_by_id, deleted_by_name
      ) VALUES (
        ${params.clinicId}::uuid,
        ${params.entityType},
        ${params.entityId},
        ${params.displayLabel.slice(0, 200)},
        ${JSON.stringify(params.snapshot)}::jsonb,
        ${params.deletedById ?? null},
        ${params.deletedByName ? params.deletedByName.slice(0, 150) : null}
      )
      RETURNING id
    `;
    return rows[0]?.id ? String(rows[0].id) : null;
  } catch (err) {
    console.error('[CoreTrash] Erro ao mover para lixeira:', err);
    return null;
  }
}
