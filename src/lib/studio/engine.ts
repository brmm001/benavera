// src/lib/studio/engine.ts
// BENAVERA STUDIO — Motor Low-Code / No-Code (Object Builder, Field Builder e Validação Dinâmica)

export type StudioFieldType =
  | 'text'
  | 'number'
  | 'currency'
  | 'date'
  | 'boolean'
  | 'select'
  | 'email'
  | 'phone'
  | 'url'
  | 'textarea';

export interface StudioFieldDefinition {
  field_key: string;
  label: string;
  field_type: StudioFieldType;
  required: boolean;
  options?: string[];
}

export const VALID_STUDIO_FIELD_TYPES = new Set<StudioFieldType>([
  'text',
  'number',
  'currency',
  'date',
  'boolean',
  'select',
  'email',
  'phone',
  'url',
  'textarea',
]);

export function normalizeSlug(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

export interface RecordValidationResult {
  valid: boolean;
  sanitized: Record<string, unknown>;
  errors: string[];
}

/** Valida e normaliza um registro dinâmico contra o schema configurado no Benavera Studio. */
export function validateStudioRecordData(
  fields: StudioFieldDefinition[],
  rawData: Record<string, unknown>
): RecordValidationResult {
  const errors: string[] = [];
  const sanitized: Record<string, unknown> = {};

  for (const field of fields) {
    const raw = rawData[field.field_key];
    const isEmpty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');

    if (field.required && isEmpty) {
      errors.push(`O campo obrigatório "${field.label}" não foi preenchido.`);
      continue;
    }

    if (isEmpty) {
      sanitized[field.field_key] = null;
      continue;
    }

    switch (field.field_type) {
      case 'number':
      case 'currency': {
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          errors.push(`O campo "${field.label}" deve ser numérico.`);
        } else {
          sanitized[field.field_key] = field.field_type === 'currency' ? Number(n.toFixed(2)) : n;
        }
        break;
      }
      case 'boolean': {
        sanitized[field.field_key] = raw === true || raw === 'true' || raw === 1 || raw === '1';
        break;
      }
      case 'date': {
        const d = new Date(String(raw));
        if (Number.isNaN(d.getTime())) {
          errors.push(`O campo "${field.label}" contém uma data inválida.`);
        } else {
          sanitized[field.field_key] = String(raw).slice(0, 32);
        }
        break;
      }
      case 'email': {
        const email = String(raw).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          errors.push(`O campo "${field.label}" precisa conter um e-mail válido.`);
        } else {
          sanitized[field.field_key] = email.slice(0, 160);
        }
        break;
      }
      case 'url': {
        try {
          const u = new URL(String(raw).trim());
          if (u.protocol !== 'http:' && u.protocol !== 'https:') {
            errors.push(`O campo "${field.label}" aceita apenas URLs HTTP/HTTPS.`);
          } else {
            sanitized[field.field_key] = u.toString().slice(0, 500);
          }
        } catch {
          errors.push(`O campo "${field.label}" contém uma URL inválida.`);
        }
        break;
      }
      case 'select': {
        const val = String(raw).trim();
        const opts = Array.isArray(field.options) ? field.options : [];
        if (opts.length > 0 && !opts.includes(val)) {
          errors.push(`Valor inválido para "${field.label}". Opções válidas: ${opts.join(', ')}.`);
        } else {
          sanitized[field.field_key] = val.slice(0, 160);
        }
        break;
      }
      default: {
        sanitized[field.field_key] = String(raw).trim().slice(0, 2000);
      }
    }
  }

  return { valid: errors.length === 0, sanitized, errors };
}
