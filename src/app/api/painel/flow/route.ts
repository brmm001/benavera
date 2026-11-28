// src/app/api/painel/flow/route.ts
// API: Benavera Flow — Motor Visual de Automações (CRUD, NL-to-Flow, Dry-Run & Execução)
import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/benavera-db';
import { requireClinicModule } from '@/lib/clinic-modules';
import { isValidUuid } from '@/lib/core/security';
import { checkAndConsumeQuota } from '@/lib/core/quotas';
import { emitCoreEvent, moveToTrash, recordCoreAudit } from '@/lib/core/events';
import {
  CLINIC_FLOW_TEMPLATES,
  compileNaturalLanguageToFlow,
  executeFlowGraph,
  validateFlowGraph,
  type FlowEdge,
  type FlowNode,
} from '@/lib/flow/engine';

export async function GET() {
  const g = await requireClinicModule('benavera_flow');
  if (!g.ok) return g.response;

  const [flows, runs] = await Promise.all([
    sql`
      SELECT * FROM flow_definitions
      WHERE clinic_id = ${g.ctx.clinicId}::uuid AND status <> 'ARCHIVED'
      ORDER BY updated_at DESC
      LIMIT 100
    `,
    sql`
      SELECT fr.*, fd.name AS flow_name
      FROM flow_runs fr
      JOIN flow_definitions fd ON fd.id = fr.flow_id
      WHERE fr.clinic_id = ${g.ctx.clinicId}::uuid
      ORDER BY fr.started_at DESC
      LIMIT 40
    `,
  ]);

  return NextResponse.json(
    { success: true, flows, runs, templates: CLINIC_FLOW_TEMPLATES },
    { headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function POST(request: NextRequest) {
  const g = await requireClinicModule('benavera_flow');
  if (!g.ok) return g.response;

  try {
    const body = await request.json().catch(() => ({}));
    const action = String(body.action || 'create');

    // 1. Compilar linguagem natural em fluxo visual editável
    if (action === 'compile_nl') {
      const prompt = String(body.prompt || '').trim();
      if (prompt.length < 10) {
        return NextResponse.json({ error: 'Descreva a automação com pelo menos 10 caracteres.' }, { status: 400 });
      }
      const graph = compileNaturalLanguageToFlow(prompt);
      const validation = validateFlowGraph(graph.nodes, graph.edges);
      return NextResponse.json({ success: true, graph, validation });
    }

    // 2. Criar novo fluxo e registrar versão 1
    if (action === 'create') {
      const name = String(body.name || '').trim();
      if (!name) return NextResponse.json({ error: 'Nome do fluxo é obrigatório.' }, { status: 400 });
      const nodes = (Array.isArray(body.nodes) ? body.nodes : []) as FlowNode[];
      const edges = (Array.isArray(body.edges) ? body.edges : []) as FlowEdge[];
      const validation = validateFlowGraph(nodes, edges);
      if (!validation.valid) {
        return NextResponse.json({ error: validation.errors.join(' ') }, { status: 400 });
      }

      const rows = await sql`
        INSERT INTO flow_definitions (
          clinic_id, name, description, trigger_type, trigger_config, nodes, edges, version, status, created_by, updated_by
        ) VALUES (
          ${g.ctx.clinicId}::uuid,
          ${name.slice(0, 160)},
          ${body.description ? String(body.description).slice(0, 1000) : null},
          ${String(body.trigger_type || 'manual').slice(0, 48)},
          ${JSON.stringify(body.trigger_config || {})}::jsonb,
          ${JSON.stringify(nodes)}::jsonb,
          ${JSON.stringify(edges)}::jsonb,
          1,
          ${body.status === 'ACTIVE' ? 'ACTIVE' : 'DRAFT'},
          ${g.ctx.session.name},
          ${g.ctx.session.name}
        )
        RETURNING *
      `;

      const flow = rows[0];
      await sql`
        INSERT INTO flow_versions (flow_id, clinic_id, version, snapshot, created_by)
        VALUES (${String(flow.id)}::uuid, ${g.ctx.clinicId}::uuid, 1, ${JSON.stringify(flow)}::jsonb, ${g.ctx.session.name})
      `;

      await recordCoreAudit({
        clinicId: g.ctx.clinicId,
        actorId: g.ctx.session.userId,
        actorName: g.ctx.session.name,
        actorRole: g.ctx.session.role,
        moduleId: 'benavera_flow',
        action: 'CREATE_FLOW',
        entityType: 'flow_definitions',
        entityId: String(flow.id),
        afterState: { name: flow.name, nodesCount: nodes.length },
      });

      return NextResponse.json({ success: true, flow }, { status: 201 });
    }

    // 3. Executar fluxo (DRY_RUN ou LIVE)
    if (action === 'run') {
      const flowId = String(body.flow_id || '');
      if (!isValidUuid(flowId)) return NextResponse.json({ error: 'ID do fluxo inválido.' }, { status: 400 });

      const mode: 'DRY_RUN' | 'LIVE' = body.mode === 'LIVE' ? 'LIVE' : 'DRY_RUN';
      const flowRows = await sql`
        SELECT * FROM flow_definitions
        WHERE id = ${flowId}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid
        LIMIT 1
      `;
      const flow = flowRows[0];
      if (!flow) return NextResponse.json({ error: 'Fluxo não encontrado.' }, { status: 404 });

      if (mode === 'LIVE') {
        const quota = await checkAndConsumeQuota({
          clinicId: g.ctx.clinicId,
          moduleId: 'benavera_flow',
          metricKey: 'flow_runs',
          quantity: 1,
          actorId: g.ctx.session.userId,
          metadata: { flowId },
        });
        if (!quota.allowed) {
          return NextResponse.json({ error: quota.reason, quota }, { status: 429 });
        }
      }

      const payload = (body.payload && typeof body.payload === 'object' ? body.payload : {}) as Record<string, unknown>;
      const report = await executeFlowGraph({
        nodes: (flow.nodes as FlowNode[]) || [],
        edges: (flow.edges as FlowEdge[]) || [],
        payload,
        mode,
        maxSteps: Number(flow.max_steps_per_run || 50),
        handlers: {
          onCreateTask: async (task) => {
            const due = new Date(Date.now() + task.dueInDays * 24 * 60 * 60 * 1000).toISOString();
            const tRows = await sql`
              INSERT INTO clinic_crm_tasks (clinic_id, title, responsavel, due_at, completed)
              VALUES (${g.ctx.clinicId}::uuid, ${task.title.slice(0, 200)}, ${task.assignee.slice(0, 100)}, ${due}, FALSE)
              RETURNING id
            `;
            return { createdTaskId: String(tRows[0]?.id || '') };
          },
          onRecordMessageIntent: async (msg) => {
            await emitCoreEvent({
              clinicId: g.ctx.clinicId,
              eventType: 'FLOW_MESSAGE_QUEUED',
              sourceModule: 'benavera_flow',
              entityType: 'flow_definitions',
              entityId: flowId,
              actorId: g.ctx.session.userId,
              actorName: g.ctx.session.name,
              payload: msg,
            });
            return { queuedEvent: 'FLOW_MESSAGE_QUEUED' };
          },
        },
      });

      const runRows = await sql`
        INSERT INTO flow_runs (
          flow_id, clinic_id, mode, status, idempotency_key, trigger_payload, steps_log, error_message, finished_at
        ) VALUES (
          ${flowId}::uuid,
          ${g.ctx.clinicId}::uuid,
          ${mode},
          ${report.status},
          ${body.idempotency_key ? String(body.idempotency_key).slice(0, 160) : null},
          ${JSON.stringify(payload)}::jsonb,
          ${JSON.stringify(report.steps)}::jsonb,
          ${report.error ?? null},
          NOW()
        )
        RETURNING *
      `;

      return NextResponse.json({ success: true, run: runRows[0], report });
    }

    return NextResponse.json({ error: 'Ação inválida.' }, { status: 400 });
  } catch (err) {
    console.error('[API Painel Flow POST]', err);
    return NextResponse.json({ error: 'Erro ao processar automação.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const g = await requireClinicModule('benavera_flow');
  if (!g.ok) return g.response;

  try {
    const body = await request.json().catch(() => ({}));
    const id = String(body.id || '');
    if (!isValidUuid(id)) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 });

    const existingRows = await sql`
      SELECT * FROM flow_definitions WHERE id = ${id}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid LIMIT 1
    `;
    const existing = existingRows[0];
    if (!existing) return NextResponse.json({ error: 'Fluxo não encontrado.' }, { status: 404 });

    const nextNodes = Array.isArray(body.nodes) ? (body.nodes as FlowNode[]) : (existing.nodes as FlowNode[]);
    const nextEdges = Array.isArray(body.edges) ? (body.edges as FlowEdge[]) : (existing.edges as FlowEdge[]);
    const validation = validateFlowGraph(nextNodes, nextEdges);
    if (!validation.valid) return NextResponse.json({ error: validation.errors.join(' ') }, { status: 400 });

    const nextStatus = ['DRAFT', 'ACTIVE', 'PAUSED'].includes(String(body.status))
      ? String(body.status)
      : String(existing.status);
    const nextVersion = Number(existing.version || 1) + 1;

    const updated = await sql`
      UPDATE flow_definitions SET
        name = ${body.name ? String(body.name).slice(0, 160) : String(existing.name)},
        status = ${nextStatus},
        nodes = ${JSON.stringify(nextNodes)}::jsonb,
        edges = ${JSON.stringify(nextEdges)}::jsonb,
        version = ${nextVersion},
        updated_by = ${g.ctx.session.name},
        updated_at = NOW()
      WHERE id = ${id}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid
      RETURNING *
    `;

    await sql`
      INSERT INTO flow_versions (flow_id, clinic_id, version, snapshot, created_by)
      VALUES (${id}::uuid, ${g.ctx.clinicId}::uuid, ${nextVersion}, ${JSON.stringify(updated[0])}::jsonb, ${g.ctx.session.name})
    `;

    return NextResponse.json({ success: true, flow: updated[0] });
  } catch (err) {
    console.error('[API Painel Flow PATCH]', err);
    return NextResponse.json({ error: 'Erro ao atualizar fluxo.' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const g = await requireClinicModule('benavera_flow');
  if (!g.ok) return g.response;

  const id = request.nextUrl.searchParams.get('id') || '';
  if (!isValidUuid(id)) return NextResponse.json({ error: 'ID inválido.' }, { status: 400 });

  const rows = await sql`
    SELECT * FROM flow_definitions WHERE id = ${id}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid LIMIT 1
  `;
  if (!rows[0]) return NextResponse.json({ error: 'Fluxo não encontrado.' }, { status: 404 });

  await moveToTrash({
    clinicId: g.ctx.clinicId,
    entityType: 'flow_definitions',
    entityId: id,
    displayLabel: `Fluxo: ${String(rows[0].name)}`,
    snapshot: rows[0] as Record<string, unknown>,
    deletedById: g.ctx.session.userId,
    deletedByName: g.ctx.session.name,
  });

  await sql`DELETE FROM flow_definitions WHERE id = ${id}::uuid AND clinic_id = ${g.ctx.clinicId}::uuid`;
  return NextResponse.json({ success: true, movedToTrash: true });
}
