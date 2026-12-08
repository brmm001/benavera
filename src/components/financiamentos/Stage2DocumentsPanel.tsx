'use client';
// src/components/financiamentos/Stage2DocumentsPanel.tsx
// Componente reutilizável para envio, visualização, download e remoção de documentos da Etapa 2
// Suporta 3 contextos: 'admin' (Benavera), 'clinic' (Clínica) e 'client' (link público /preencher/[token])

import { useRef, useState } from 'react';
import {
  formatDocumentBytes,
  MAX_STAGE2_DOC_BYTES,
  MAX_STAGE2_DOCS_PER_APP,
  STAGE2_DOCUMENT_TYPES,
  type Stage2DocumentDTO,
} from '@/lib/stage2-documents';

interface Stage2DocumentsPanelProps {
  mode: 'admin' | 'clinic' | 'client';
  applicationId?: string;
  publicToken?: string;
  documents: Stage2DocumentDTO[];
  onChange: (next: Stage2DocumentDTO[]) => void;
  canUpload?: boolean;
  canDeleteAll?: boolean;
  embedded?: boolean;
}

function formatDateTimeShort(val?: string | null): string {
  if (!val) return '';
  const dt = new Date(val);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Comprime automaticamente fotos grandes de celular (> 1,5 MB) para JPEG nítido (< 1 MB)
 * antes de enviar, evitando HTTP 413 no limite de payload serverless da Vercel.
 */
async function compressImageIfNeeded(file: File): Promise<File> {
  const isImage = /^image\/(jpeg|jpg|png|webp)$/i.test(file.type || '');
  if (!isImage || file.size <= 1.5 * 1024 * 1024) {
    return file;
  }

  return new Promise<File>(resolve => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      try {
        const maxSide = 2000;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          const ratio = Math.min(maxSide / width, maxSide / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(file);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          blob => {
            if (!blob || blob.size >= file.size) {
              resolve(file);
              return;
            }
            const baseName = file.name.replace(/\.[^.]+$/, '') || 'documento';
            resolve(new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' }));
          },
          'image/jpeg',
          0.82
        );
      } catch {
        resolve(file);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };

    img.src = objectUrl;
  });
}

export default function Stage2DocumentsPanel({
  mode,
  applicationId,
  publicToken,
  documents,
  onChange,
  canUpload = true,
  canDeleteAll = false,
  embedded = false,
}: Stage2DocumentsPanelProps) {
  const [selectedTipo, setSelectedTipo] = useState<string>('RG_CNH_FRENTE');
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [okMsg, setOkMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedOption = STAGE2_DOCUMENT_TYPES.find(t => t.value === selectedTipo) || STAGE2_DOCUMENT_TYPES[0];
  const remainingSlots = Math.max(0, MAX_STAGE2_DOCS_PER_APP - documents.length);

  async function handleFilesSelected(filesList: FileList | null) {
    if (!filesList || filesList.length === 0) return;
    setErrorMsg(null);
    setOkMsg(null);

    const files = Array.from(filesList);
    if (files.length > remainingSlots) {
      setErrorMsg(`Você pode anexar no máximo mais ${remainingSlots} documento(s) nesta solicitação.`);
      if (inputRef.current) inputRef.current.value = '';
      return;
    }

    const endpoint =
      mode === 'client'
        ? `/api/preencher/${encodeURIComponent(publicToken || '')}/documents`
        : `/api/applications/${encodeURIComponent(applicationId || '')}/documents`;

    setUploading(true);
    let currentDocs = [...documents];
    let uploadedCount = 0;

    try {
      for (const rawFile of files) {
        const preparedFile = await compressImageIfNeeded(rawFile);

        if (preparedFile.size > MAX_STAGE2_DOC_BYTES) {
          setErrorMsg(
            `"${rawFile.name}" ultrapassa o limite de 4 MB. Comprima o PDF ou envie uma foto mais leve (JPG/PNG).`
          );
          continue;
        }

        const fd = new FormData();
        fd.append('file', preparedFile);
        fd.append('tipo', selectedTipo);

        const res = await fetch(endpoint, {
          method: 'POST',
          body: fd,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success || !data.document) {
          setErrorMsg(data.error || `Não foi possível enviar "${rawFile.name}".`);
          continue;
        }

        currentDocs = [data.document as Stage2DocumentDTO, ...currentDocs];
        uploadedCount++;
        onChange(currentDocs);
      }

      if (uploadedCount > 0) {
        setOkMsg(
          uploadedCount === 1
            ? 'Documento anexado com sucesso!'
            : `${uploadedCount} documentos anexados com sucesso!`
        );
      }
    } catch {
      setErrorMsg('Erro de conexão ao enviar documento. Tente novamente.');
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function handleDelete(doc: Stage2DocumentDTO) {
    setErrorMsg(null);
    setOkMsg(null);
    setDeletingId(doc.id);

    try {
      const url =
        mode === 'client'
          ? `/api/preencher/${encodeURIComponent(publicToken || '')}/documents?docId=${encodeURIComponent(doc.id)}`
          : `/api/applications/${encodeURIComponent(applicationId || '')}/documents/${encodeURIComponent(doc.id)}`;

      const res = await fetch(url, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setErrorMsg(data.error || 'Não foi possível remover este documento.');
        return;
      }

      onChange(documents.filter(d => d.id !== doc.id));
      setOkMsg('Documento removido.');
    } catch {
      setErrorMsg('Erro de conexão ao remover documento.');
    } finally {
      setDeletingId(null);
    }
  }

  const wrapperStyle: React.CSSProperties = embedded
    ? {
        marginBottom: '24px',
        padding: '18px',
        borderRadius: '12px',
        border: '1.5px solid #c7d2fe',
        background: '#f8fafc',
      }
    : {
        background: '#fff',
        borderRadius: '14px',
        padding: '24px',
        border: '1px solid #e0e7ff',
        marginBottom: '20px',
      };

  return (
    <div style={wrapperStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' }}>
        <div>
          <h3
            style={{
              margin: 0,
              fontSize: embedded ? '13px' : '15px',
              fontWeight: 800,
              color: '#1c1d4c',
              textTransform: embedded ? 'uppercase' : 'none',
              letterSpacing: embedded ? '0.06em' : '0',
            }}
          >
            📎 Documentos da Etapa 2 ({documents.length})
          </h3>
          <p style={{ margin: '4px 0 0', fontSize: '12.5px', color: '#64748b', lineHeight: 1.45 }}>
            {mode === 'client'
              ? 'Anexe fotos ou PDFs dos documentos solicitados (RG/CNH, comprovante de residência, renda, etc.). Aceita PDF, JPG, PNG ou WEBP até 4 MB.'
              : mode === 'admin'
                ? 'Envie documentos diretamente pelo painel ou visualize/baixe os arquivos enviados pela clínica e pelo cliente.'
                : 'Anexe documentos complementares do cliente (RG/CNH, residência, renda) ou acompanhe os arquivos já enviados.'}
          </p>
        </div>
      </div>

      {/* Área de Upload */}
      {canUpload && remainingSlots > 0 && (
        <div
          style={{
            background: '#fff',
            border: '1.5px dashed #818cf8',
            borderRadius: '10px',
            padding: '14px',
            marginBottom: '14px',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-end' }}>
            <div style={{ flex: '1 1 230px', minWidth: 0 }}>
              <label
                style={{
                  display: 'block',
                  fontSize: '12px',
                  fontWeight: 700,
                  color: '#334155',
                  marginBottom: '5px',
                }}
              >
                Tipo de documento
              </label>
              <select
                value={selectedTipo}
                onChange={e => setSelectedTipo(e.target.value)}
                disabled={uploading}
                style={{
                  width: '100%',
                  padding: '9px 11px',
                  border: '1.5px solid #e2e8f0',
                  borderRadius: '8px',
                  fontSize: '13.5px',
                  color: '#0f172a',
                  background: '#fff',
                  fontFamily: 'inherit',
                }}
              >
                {STAGE2_DOCUMENT_TYPES.map(opt => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '4px' }}>
                {selectedOption.hint}
              </div>
            </div>

            <div>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp,application/pdf"
                onChange={e => handleFilesSelected(e.target.files)}
                style={{ display: 'none' }}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => inputRef.current?.click()}
                style={{
                  padding: '10px 16px',
                  background: uploading ? '#94a3b8' : '#4f46e5',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '8px',
                  fontSize: '13px',
                  fontWeight: 700,
                  cursor: uploading ? 'not-allowed' : 'pointer',
                  fontFamily: 'inherit',
                  whiteSpace: 'nowrap',
                }}
              >
                {uploading ? 'Enviando…' : '📤 Selecionar / Enviar arquivo'}
              </button>
            </div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          style={{
            background: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: '8px',
            padding: '10px 12px',
            marginBottom: '12px',
            fontSize: '12.5px',
            color: '#991b1b',
            fontWeight: 600,
          }}
        >
          ⚠ {errorMsg}
        </div>
      )}

      {okMsg && (
        <div
          style={{
            background: '#ecfdf5',
            border: '1px solid #a7f3d0',
            borderRadius: '8px',
            padding: '9px 12px',
            marginBottom: '12px',
            fontSize: '12.5px',
            color: '#065f46',
            fontWeight: 600,
          }}
        >
          ✓ {okMsg}
        </div>
      )}

      {/* Lista de Documentos Anexados */}
      {documents.length === 0 ? (
        <div
          style={{
            padding: '14px',
            borderRadius: '8px',
            background: embedded ? '#fff' : '#f8fafc',
            border: '1px solid #e2e8f0',
            fontSize: '12.5px',
            color: '#94a3b8',
            textAlign: 'center',
          }}
        >
          Nenhum documento anexado até o momento.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {documents.map(doc => {
            const isPdf = (doc.mime_type || '').toLowerCase().includes('pdf');
            const canRemoveThis =
              mode === 'admin' ||
              (mode === 'clinic' && canDeleteAll) ||
              (mode === 'client' && doc.uploaded_by_client);

            return (
              <div
                key={doc.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                  padding: '11px 13px',
                  background: '#fff',
                  border: '1px solid #e2e8f0',
                  borderRadius: '10px',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 220px' }}>
                  <div
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: '8px',
                      background: isPdf ? '#fef2f2' : '#eef2ff',
                      color: isPdf ? '#dc2626' : '#4338ca',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '16px',
                      flexShrink: 0,
                    }}
                  >
                    {isPdf ? '📄' : '🖼️'}
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 800,
                          padding: '2px 7px',
                          borderRadius: '999px',
                          background: '#eef2ff',
                          color: '#4338ca',
                        }}
                      >
                        {doc.tipo_label}
                      </span>
                      <span
                        style={{
                          fontSize: '13px',
                          fontWeight: 700,
                          color: '#0f172a',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          maxWidth: '280px',
                        }}
                        title={doc.nome}
                      >
                        {doc.nome}
                      </span>
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                      {formatDocumentBytes(doc.tamanho)}
                      {doc.uploaded_by_label ? ` · ${doc.uploaded_by_label}` : ''}
                      {doc.created_at ? ` · ${formatDateTimeShort(doc.created_at)}` : ''}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                  {mode !== 'client' && doc.view_url && (
                    <a
                      href={doc.view_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        padding: '6px 10px',
                        borderRadius: '7px',
                        background: '#eef2ff',
                        color: '#4338ca',
                        fontSize: '12px',
                        fontWeight: 700,
                        textDecoration: 'none',
                        border: '1px solid #c7d2fe',
                      }}
                    >
                      👁 Abrir
                    </a>
                  )}
                  {mode !== 'client' && doc.download_url && (
                    <a
                      href={doc.download_url}
                      style={{
                        padding: '6px 10px',
                        borderRadius: '7px',
                        background: '#f8fafc',
                        color: '#334155',
                        fontSize: '12px',
                        fontWeight: 700,
                        textDecoration: 'none',
                        border: '1px solid #cbd5e1',
                      }}
                    >
                      ⬇ Baixar
                    </a>
                  )}
                  {mode === 'client' && (
                    <span
                      style={{
                        padding: '4px 8px',
                        borderRadius: '999px',
                        background: '#ecfdf5',
                        color: '#047857',
                        fontSize: '11.5px',
                        fontWeight: 700,
                      }}
                    >
                      ✓ Anexado
                    </span>
                  )}
                  {canRemoveThis && (
                    <button
                      type="button"
                      disabled={deletingId === doc.id}
                      onClick={() => handleDelete(doc)}
                      style={{
                        padding: '6px 9px',
                        borderRadius: '7px',
                        background: '#fff',
                        color: '#dc2626',
                        border: '1px solid #fecaca',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: deletingId === doc.id ? 'not-allowed' : 'pointer',
                        fontFamily: 'inherit',
                      }}
                    >
                      {deletingId === doc.id ? '…' : 'Remover'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
