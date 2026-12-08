// src/app/api/applications/[id]/documents/[docId]/route.ts
// Visualização, download e exclusão segura de documentos da Etapa 2 (Admin e Clínica autenticados)

import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { logEvent } from '@/lib/application-service';
import { getStorageAdapter } from '@/lib/storage-adapter';
import { isValidApplicationDocStorageKey, sanitizeDocumentFilename } from '@/lib/stage2-documents';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function loadDocumentForSession(
  rawAppId: string,
  rawDocId: string,
  session: NonNullable<Awaited<ReturnType<typeof getSession>>>
) {
  if (!UUID_RE.test((rawDocId || '').trim())) {
    return { error: 'Documento inválido.', status: 400 as const };
  }

  const trimmedApp = (rawAppId || '').trim();
  const appRows = UUID_RE.test(trimmedApp)
    ? await sql`SELECT id, clinic_id, stage2_status FROM applications WHERE id = ${trimmedApp}::uuid LIMIT 1`
    : await sql`SELECT id, clinic_id, stage2_status FROM applications WHERE protocol = ${trimmedApp} LIMIT 1`;

  const app = appRows[0];
  if (!app) return { error: 'Solicitação não encontrada.', status: 404 as const };

  const staff = isBenaveraStaff(session.role);
  if (!staff && String(app.clinic_id) !== session.clinicId) {
    return { error: 'Acesso negado.', status: 403 as const };
  }

  const docRows = await sql`
    SELECT id, application_id, uploaded_by, nome, tipo, mime_type, url
    FROM documents
    WHERE id = ${rawDocId.trim()}::uuid AND application_id = ${String(app.id)}::uuid
    LIMIT 1
  `;

  const doc = docRows[0];
  if (!doc) return { error: 'Documento não encontrado.', status: 404 as const };

  return { app, doc, staff };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; docId: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const { id, docId } = await params;

  try {
    const res = await loadDocumentForSession(id, docId, session);
    if ('error' in res) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }

    const storageKey = String(res.doc.url || '');
    if (!isValidApplicationDocStorageKey(storageKey)) {
      return NextResponse.json({ error: 'Chave do arquivo inválida.' }, { status: 400 });
    }

    const storage = getStorageAdapter();
    const file = await storage.readFile(storageKey);
    if (!file) {
      return NextResponse.json({ error: 'Arquivo não encontrado no armazenamento.' }, { status: 404 });
    }

    const safeName = sanitizeDocumentFilename(res.doc.nome).replace(/"/g, '');
    const isDownload = request.nextUrl.searchParams.get('download') === '1';
    const disposition = isDownload ? 'attachment' : 'inline';

    return new NextResponse(new Uint8Array(file.buffer), {
      headers: {
        'Content-Type': String(res.doc.mime_type || file.mimeType || 'application/octet-stream'),
        'Content-Disposition': `${disposition}; filename="${safeName}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (err) {
    console.error('[Application Document GET]', err);
    return NextResponse.json({ error: 'Erro ao carregar arquivo.' }, { status: 500 });
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; docId: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const { id, docId } = await params;

  try {
    const res = await loadDocumentForSession(id, docId, session);
    if ('error' in res) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }

    const canDelete =
      res.staff ||
      String(res.app.stage2_status || '') === 'PENDING' ||
      (res.doc.uploaded_by && String(res.doc.uploaded_by) === session.userId);

    if (!canDelete) {
      return NextResponse.json(
        { error: 'Sem permissão para remover este documento após o envio da Etapa 2.' },
        { status: 403 }
      );
    }

    const applicationId = String(res.app.id);
    const storageKey = String(res.doc.url || '');

    await sql`
      DELETE FROM documents
      WHERE id = ${String(res.doc.id)}::uuid AND application_id = ${applicationId}::uuid
    `;

    if (isValidApplicationDocStorageKey(storageKey)) {
      const storage = getStorageAdapter();
      await storage.delete(storageKey).catch(() => {});
    }

    await logEvent({
      applicationId,
      actorType: 'USER',
      actorId: UUID_RE.test(session.userId) ? session.userId : undefined,
      actorName: session.name,
      event: 'STAGE2_DOCUMENT_DELETED',
      metadata: {
        documentId: String(res.doc.id),
        tipo: String(res.doc.tipo || 'OUTRO'),
        filename: String(res.doc.nome || ''),
      },
    });

    return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Application Document DELETE]', err);
    return NextResponse.json({ error: 'Erro ao remover documento.' }, { status: 500 });
  }
}
