// src/app/api/preencher/[token]/documents/route.ts
// Upload e remoção de documentos da Etapa 2 pelo próprio cliente via link público tokenizado

import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/benavera-db';
import { logEvent } from '@/lib/application-service';
import { isValidClientLinkToken } from '@/lib/client-financing-link';
import {
  generateApplicationDocumentStorageKey,
  getStorageAdapter,
  validateFile,
} from '@/lib/storage-adapter';
import {
  getStage2DocTypeLabel,
  isValidApplicationDocStorageKey,
  MAX_STAGE2_DOC_BYTES,
  MAX_STAGE2_DOCS_PER_APP,
  normalizeStage2DocType,
  sanitizeDocumentFilename,
} from '@/lib/stage2-documents';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function validateStage2LinkForDocs(token: string) {
  const trimmed = (token || '').trim();
  if (!isValidClientLinkToken(trimmed)) {
    return { error: 'Link inválido.', status: 404 as const };
  }

  const rows = await sql`
    SELECT l.id AS link_id, l.status AS link_status, l.expires_at, l.application_id,
           c.ativo AS clinic_ativo,
           a.patient_id, a.stage2_status,
           p.nome AS patient_nome
    FROM client_financing_links l
    JOIN clinics c ON c.id = l.clinic_id
    LEFT JOIN applications a ON a.id = l.application_id
    LEFT JOIN patients p ON p.id = a.patient_id
    WHERE l.token = ${trimmed}
    LIMIT 1
  `;

  const row = rows[0];
  if (!row || !row.clinic_ativo) {
    return { error: 'Link não encontrado.', status: 404 as const };
  }
  if (String(row.link_status) === 'REVOKED') {
    return { error: 'Este link foi cancelado pela clínica.', status: 410 as const };
  }
  const isExpired = row.expires_at ? new Date(String(row.expires_at)).getTime() < Date.now() : false;
  if (isExpired) {
    return { error: 'Este link expirou. Solicite um novo link à clínica.', status: 410 as const };
  }
  if (!row.application_id || String(row.stage2_status || '') !== 'PENDING') {
    return { error: 'O envio de documentos da Etapa 2 não está aberto neste link.', status: 409 as const };
  }

  return {
    linkId: String(row.link_id),
    applicationId: String(row.application_id),
    patientId: row.patient_id ? String(row.patient_id) : null,
    patientNome: row.patient_nome ? String(row.patient_nome) : 'Cliente',
  };
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;

  try {
    const ctx = await validateStage2LinkForDocs(token);
    if ('error' in ctx) {
      return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    }

    const countRows = await sql`
      SELECT COUNT(*)::int AS total FROM documents WHERE application_id = ${ctx.applicationId}::uuid
    `;
    if (Number(countRows[0]?.total || 0) >= MAX_STAGE2_DOCS_PER_APP) {
      return NextResponse.json(
        { error: `Limite máximo de ${MAX_STAGE2_DOCS_PER_APP} documentos atingido.` },
        { status: 400 }
      );
    }

    const formData = await request.formData();
    const file = formData.get('file');
    const tipo = normalizeStage2DocType(formData.get('tipo'));

    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: 'Selecione um arquivo para enviar.' }, { status: 400 });
    }
    if (file.size === 0) {
      return NextResponse.json({ error: 'O arquivo selecionado está vazio.' }, { status: 400 });
    }
    if (file.size > MAX_STAGE2_DOC_BYTES) {
      return NextResponse.json(
        { error: 'Arquivo muito grande. O tamanho máximo por arquivo é 4 MB.' },
        { status: 413 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const safeFilename = sanitizeDocumentFilename(file.name);
    const validation = await validateFile(buffer, file.type || '', safeFilename);
    if (!validation.valid) {
      return NextResponse.json({ error: validation.error || 'Formato de arquivo não permitido.' }, { status: 400 });
    }

    const detectedMime = validation.detectedMime || 'application/octet-stream';
    const storageKey = generateApplicationDocumentStorageKey(ctx.applicationId, tipo);
    const storage = getStorageAdapter();
    await storage.upload(storageKey, buffer, detectedMime);

    const ip = request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || '0.0.0.0';
    const nota = 'Enviado pelo cliente (link Etapa 2)';

    const inserted = await sql`
      INSERT INTO documents (
        application_id, patient_id, uploaded_by,
        nome, tipo, tamanho, mime_type, url, status, notas
      ) VALUES (
        ${ctx.applicationId}::uuid,
        ${ctx.patientId ? sql`${ctx.patientId}::uuid` : sql`NULL`},
        NULL,
        ${safeFilename},
        ${tipo},
        ${buffer.length},
        ${detectedMime},
        ${storageKey},
        'UPLOADED'::document_status,
        ${nota}
      )
      RETURNING id, created_at
    `;

    const docId = String(inserted[0].id);

    await logEvent({
      applicationId: ctx.applicationId,
      actorType: 'PATIENT',
      actorName: ctx.patientNome,
      event: 'STAGE2_DOCUMENT_UPLOADED',
      ip,
      metadata: {
        documentId: docId,
        tipo,
        filename: safeFilename,
        sizeBytes: buffer.length,
        source: 'client_link',
        linkId: ctx.linkId,
      },
    });

    return NextResponse.json(
      {
        success: true,
        document: {
          id: docId,
          nome: safeFilename,
          tipo,
          tipo_label: getStage2DocTypeLabel(tipo),
          tamanho: buffer.length,
          mime_type: detectedMime,
          status: 'UPLOADED',
          notas: nota,
          uploaded_by_label: 'Cliente (link Etapa 2)',
          uploaded_by_client: true,
          created_at: String(inserted[0].created_at),
        },
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Public Preencher Documents POST]', err);
    return NextResponse.json({ error: 'Não foi possível enviar o documento. Tente novamente.' }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const docId = (request.nextUrl.searchParams.get('docId') || '').trim();
  if (!UUID_RE.test(docId)) {
    return NextResponse.json({ error: 'Documento inválido.' }, { status: 400 });
  }

  try {
    const ctx = await validateStage2LinkForDocs(token);
    if ('error' in ctx) {
      return NextResponse.json({ error: ctx.error }, { status: ctx.status });
    }

    // Cliente só pode remover documentos enviados por ele próprio (uploaded_by IS NULL) enquanto a Etapa 2 estiver aberta
    const docRows = await sql`
      SELECT id, nome, tipo, url
      FROM documents
      WHERE id = ${docId}::uuid
        AND application_id = ${ctx.applicationId}::uuid
        AND uploaded_by IS NULL
      LIMIT 1
    `;

    const doc = docRows[0];
    if (!doc) {
      return NextResponse.json({ error: 'Documento não encontrado ou não pode ser removido neste link.' }, { status: 404 });
    }

    await sql`
      DELETE FROM documents
      WHERE id = ${docId}::uuid AND application_id = ${ctx.applicationId}::uuid AND uploaded_by IS NULL
    `;

    const storageKey = String(doc.url || '');
    if (isValidApplicationDocStorageKey(storageKey)) {
      const storage = getStorageAdapter();
      await storage.delete(storageKey).catch(() => {});
    }

    await logEvent({
      applicationId: ctx.applicationId,
      actorType: 'PATIENT',
      actorName: ctx.patientNome,
      event: 'STAGE2_DOCUMENT_DELETED',
      metadata: {
        documentId: docId,
        tipo: String(doc.tipo || 'OUTRO'),
        filename: String(doc.nome || ''),
        source: 'client_link',
      },
    });

    return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Public Preencher Documents DELETE]', err);
    return NextResponse.json({ error: 'Erro ao remover documento.' }, { status: 500 });
  }
}
