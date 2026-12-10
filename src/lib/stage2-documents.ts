// src/lib/stage2-documents.ts
// Catálogo, validação e sanitização dos documentos anexados na Etapa 2 do financiamento

export const MAX_STAGE2_DOC_BYTES = 4 * 1024 * 1024; // 4 MB (compatível com limite 4.5 MB da Vercel)
export const MAX_STAGE2_DOCS_PER_APP = 15;

export interface Stage2DocumentTypeOption {
  value: string;
  label: string;
  hint: string;
}

export const STAGE2_DOCUMENT_TYPES: readonly Stage2DocumentTypeOption[] = [
  {
    value: 'RG_CNH_FRENTE',
    label: 'RG ou CNH (Frente)',
    hint: 'Foto nítida ou PDF da frente do documento oficial com foto',
  },
  {
    value: 'RG_CNH_VERSO',
    label: 'RG ou CNH (Verso)',
    hint: 'Verso do RG ou CNH aberta (com CPF e dados legíveis)',
  },
  {
    value: 'COMPROVANTE_RESIDENCIA',
    label: 'Comprovante de Residência',
    hint: 'Conta de água, luz, internet ou fatura recente (até 90 dias)',
  },
  {
    value: 'CONTA_LUZ',
    label: 'Fatura / Conta de Luz (Energia)',
    hint: 'Conta de energia elétrica recente (obrigatória para Crédito Pessoal na Conta de Luz)',
  },
  {
    value: 'COMPROVANTE_RENDA',
    label: 'Comprovante de Renda / Holerite',
    hint: 'Holerite, contracheque, extrato INSS ou declaração de IR',
  },
  {
    value: 'EXTRATO_BANCARIO',
    label: 'Extrato Bancário / Benefício',
    hint: 'Extrato bancário recente ou extrato do benefício',
  },
  {
    value: 'SELFIE_DOCUMENTO',
    label: 'Selfie com Documento',
    hint: 'Foto do titular segurando o documento ao lado do rosto',
  },
  {
    value: 'ORCAMENTO_TRATAMENTO',
    label: 'Orçamento / Contrato da Clínica',
    hint: 'Orçamento do procedimento ou contrato assinado',
  },
  {
    value: 'OUTRO',
    label: 'Outro Documento',
    hint: 'Qualquer documento complementar solicitado pela análise',
  },
] as const;

const VALID_TYPE_SET = new Set(STAGE2_DOCUMENT_TYPES.map(t => t.value));
const TYPE_LABEL_MAP = new Map(STAGE2_DOCUMENT_TYPES.map(t => [t.value, t.label]));

export function normalizeStage2DocType(raw: unknown): string {
  const s = String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_]/g, '');
  return VALID_TYPE_SET.has(s) ? s : 'OUTRO';
}

export function getStage2DocTypeLabel(tipo: unknown): string {
  const key = normalizeStage2DocType(tipo);
  return TYPE_LABEL_MAP.get(key) || 'Outro Documento';
}

export function sanitizeDocumentFilename(raw: unknown): string {
  const base = String(raw ?? 'documento')
    .replace(/\\/g, '/')
    .split('/')
    .pop() || 'documento';

  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'documento';
  }
  return cleaned.slice(0, 160);
}

export function isValidApplicationDocStorageKey(key: unknown): key is string {
  if (typeof key !== 'string') return false;
  const trimmed = key.trim();
  if (!trimmed || trimmed.length > 250) return false;
  if (trimmed.includes('..') || trimmed.includes('\\')) return false;
  return /^applications\/[0-9a-f-]{36}\/stage2\/[a-zA-Z0-9_.-]+$/i.test(trimmed);
}

export function formatDocumentBytes(bytes: number | null | undefined): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}

export interface Stage2DocumentDTO {
  id: string;
  application_id?: string;
  nome: string;
  tipo: string;
  tipo_label: string;
  tamanho: number;
  mime_type: string;
  status: string;
  notas: string | null;
  uploaded_by_label: string;
  uploaded_by_client: boolean;
  view_url?: string;
  download_url?: string;
  created_at: string;
}

export function deriveUploaderLabel(row: {
  uploaded_by?: unknown;
  uploader_name?: unknown;
  uploader_role?: unknown;
  notas?: unknown;
}): { label: string; isClient: boolean } {
  if (!row.uploaded_by) {
    const nota = String(row.notas || '').trim();
    if (nota.toLowerCase().includes('benavera') || nota.toLowerCase().includes('admin')) {
      return { label: nota, isClient: false };
    }
    return { label: 'Cliente (link Etapa 2)', isClient: true };
  }
  const role = String(row.uploader_role || '');
  const name = String(row.uploader_name || '').trim();
  if (role.startsWith('BENAVERA_')) {
    return { label: name ? `Benavera (${name})` : 'Benavera', isClient: false };
  }
  return { label: name ? `Clínica (${name})` : 'Clínica', isClient: false };
}
