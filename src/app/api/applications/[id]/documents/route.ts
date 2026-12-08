// src/app/api/applications/[id]/documents/route.ts
// Listagem e upload de documentos complementares da Etapa 2 (Admin Benavera e Clínica autenticados)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { logEvent } from '@/lib/application-service';
import {
  generateApplicationDocumentStorageKey,
  getStorageAdapter,
  validateFile,
} from '@/lib/storage-adapter';
import {
  deriveUploaderLabel,
  getStage2DocTypeLabel,
  MAX_STAGE2_DOC_BYTES,
  MAX_STAGE2_DOCS_PER_APP,
  normalizeStage2DocType,
  sanitizeDocumentFilename,
} from '@/lib/stage2-documents';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_UPLOAD_ROLES = ['CLINIC_ADMIN', 'CLINIC_ATTENDANT', 'BENAVERA_ADMIN', 'BENAVERA_ANALYST'];

async function resolveApplicationAccess(rawId: string, session: NonNullable<Awaited<ReturnType<typeof getSession>>>) {
  const trimmed = (rawId || '').trim();
  if (!trimmed) return { error: 'Solicitação inválida.', status: 400 as const };

  const rows = UUID_RE.test(trimmed)
    ? await sql`SELECT id, clinic_id, patient_id, protocol, stage2_status FROM applications WHERE id = ${trimmed}::uuid LIMIT 1`
    : await sql`SELECT id, clinic_id, patient_id, protocol, stage2_status FROM applications WHERE protocol = ${trimmed} LIMIT 1`;

  const app = rows[0];
  if (!app) return { error: 'Solicitação não encontrada.', status: 404 as const };

  const staff = isBenaveraStaff(session.role);
  if (!staff && String(app.clinic_id) !== session.clinicId) {
    return { error: 'Acesso negado.', status: 403 as const };
  }

  return { app, staff };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const { id } = await params;
  try {
    const access = await resolveApplicationAccess(id, session);
    if ('error' in access) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    const applicationId = String(access.app.id);
    const rows = await sql`
      SELECT d.id, d.application_id, d.nome, d.tipo, d.tamanho, d.mime_type,
             d.status, d.notas, d.uploaded_by, d.created_at,
             u.name AS uploader_name, u.role::text AS uploader_role
      FROM documents d
      LEFT JOIN users u ON u.id = d.uploaded_by
      WHERE d.application_id = ${applicationId}::uuid
      ORDER BY d.created_at DESC
    `;

    const documents = rows.map(row => {
      const uploader = deriveUploaderLabel(row);
      const docId = String(row.id);
      return {
        id: docId,
        application_id: applicationId,
        nome: String(row.nome || 'documento'),
        tipo: normalizeStage2DocType(row.tipo),
        tipo_label: getStage2DocTypeLabel(row.tipo),
        tamanho: Number(row.tamanho || 0),
        mime_type: String(row.mime_type || 'application/octet-stream'),
        status: String(row.status || 'UPLOADED'),
        notas: row.notas ? String(row.notas) : null,
        uploaded_by_label: uploader.label,
        uploaded_by_client: uploader.isClient,
        view_url: `/api/applications/${applicationId}/documents/${docId}`,
        download_url: `/api/applications/${applicationId}/documents/${docId}?download=1`,
        created_at: String(row.created_at),
      };
    });

    return NextResponse.json({ documents }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Application Documents GET]', err);
    return NextResponse.json({ error: 'Erro ao listar documentos.' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });
  if (!ALLOWED_UPLOAD_ROLES.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão para enviar documentos.' }, { status: 403 });
  }

  const { id } = await params;

  try {
    const access = await resolveApplicationAccess(id, session);
    if ('error' in access) {
      return NextResponse.json({ error: access.error }, { status: access.status });
    }

    const applicationId = String(access.app.id);
    const patientId = access.app.patient_id ? String(access.app.patient_id) : null;

    const countRows = await sql`
      SELECT COUNT(*)::int AS total FROM documents WHERE application_id = ${applicationId}::uuid
    `;
    if (Number(countRows[0]?.total || 0) >= MAX_STAGE2_DOCS_PER_APP) {
      return NextResponse.json(
        { error: `Limite máximo de ${MAX_STAGE2_DOCS_PER_APP} documentos atingido para esta solicitação.` },
        { status: 400 }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file');
    const tipo = normalizeStage2DocType(formData.get('tipo'));
    const rawNote = String(formData.get('notas') || '').trim().slice(0, 300);

    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: 'Selecione um arquivo para enviar.' }, { status: 400 });
    }

    if (file.size === 0) {
      return NextResponse.json({ error: 'O arquivo selecionado está vazio.' }, { status: 400 });
    }

    if (file.size > MAX_STAGE2_DOC_BYTES) {
      return NextResponse.json(
        { error: 'Arquivo muito grande. O tamanho máximo permitido por documento é 4 MB.' },
        { status: 413 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const safeFilename = sanitizeDocumentFilename(file.name);
    const validation = await validateFile(buffer, file.type || '', safeFilename);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error || 'Arquivo inválido.' }, { status: 400 });
    }

    const detectedMime = validation.detectedMime || 'application/octet-stream';
    const storageKey = generateApplicationDocumentStorageKey(applicationId, tipo);
    const storage = getStorageAdapter();
    await storage.upload(storageKey, buffer, detectedMime);

    // Verificar se session.userId existe na tabela users (evita FK error em sessões admin fallback)
    let uploadedByUuid: string | null = null;
    if (session.userId && UUID_RE.test(session.userId)) {
      const userRows = await sql`SELECT id FROM users WHERE id = ${session.userId}::uuid LIMIT 1`;
      if (userRows[0]?.id) uploadedByUuid = String(userRows[0].id);
    }

    const fallbackNota = access.staff
      ? `Enviado pela Benavera (${session.name || 'Admin'})`
      : `Enviado pela clínica (${session.name || 'Equipe'})`;
    const finalNota = rawNote || fallbackNota;

    const inserted = await sql`
      INSERT INTO documents (
        application_id, patient_id, uploaded_by,
        nome, tipo, tamanho, mime_type, url, status, notas
      ) VALUES (
        ${applicationId}::uuid,
        ${patientId ? sql`${patientId}::uuid` : sql`NULL`},
        ${uploadedByUuid ? sql`${uploadedByUuid}::uuid` : sql`NULL`},
        ${safeFilename},
        ${tipo},
        ${buffer.length},
        ${detectedMime},
        ${storageKey},
        'UPLOADED'::document_status,
        ${finalNota}
      )
      RETURNING id, created_at
    `;

    const docId = String(inserted[0].id);

    await logEvent({
      applicationId,
      actorType: 'USER',
      actorId: uploadedByUuid || undefined,
      actorName: session.name,
      event: 'STAGE2_DOCUMENT_UPLOADED',
      metadata: {
        documentId: docId,
        tipo,
        filename: safeFilename,
        sizeBytes: buffer.length,
        source: access.staff ? 'admin' : 'clinic',
      },
    });

    const uploader = deriveUploaderLabel({
      uploaded_by: uploadedByUuid,
      uploader_name: session.name,
      uploader_role: session.role,
      notas: finalNota,
    });

    return NextResponse.json(
      {
        success: true,
        document: {
          id: docId,
          application_id: applicationId,
          nome: safeFilename,
          tipo,
          tipo_label: getStage2DocTypeLabel(tipo),
          tamanho: buffer.length,
          mime_type: detectedMime,
          status: 'UPLOADED',
          notas: finalNota,
          uploaded_by_label: uploader.label,
          uploaded_by_client: uploader.isClient,
          view_url: `/api/applications/${applicationId}/documents/${docId}`,
          download_url: `/api/applications/${applicationId}/documents/${docId}?download=1`,
          created_at: String(inserted[0].created_at),
        },
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Application Documents POST]', err);
    return NextResponse.json({ error: 'Não foi possível enviar o documento.' }, { status: 500 });
  }
}
