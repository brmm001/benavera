// src/lib/client-financing-link.ts
// Helpers, validação de Etapa 2 simplificada (sem expor PII) e geração de links/WhatsApp para o cliente preencher

import { randomBytes } from 'node:crypto';
import { formatPhoneBR, onlyDigits } from './financing-fields';

export type ClientFinancingLinkMode = 'STAGE1' | 'STAGE2';

export interface Stage2ExtraFields {
  profissao: string;
  vinculo: string;
  rendaMensal: number;
  empresaNome: string;
  tempoAtividade: string;
  telefoneComercial: string;
  bancoNome: string;
  bancoAgencia: string;
  bancoConta: string;
  chavePix: string;
  observacoesComplementares: string;
}

export function generateClientLinkToken(): string {
  return randomBytes(32).toString('hex');
}

export function isValidClientLinkToken(token: string): boolean {
  return /^[a-f0-9]{32,80}$/i.test(String(token || '').trim());
}

export function buildClientFinancingUrl(token: string, origin?: string | null): string {
  const base =
    (origin && origin.replace(/\/+$/, '')) ||
    (process.env.NEXT_PUBLIC_BASE_URL || 'https://www.benavera.com.br').replace(/\/+$/, '');
  return `${base}/preencher/${token}`;
}

export function buildClientWhatsAppShareUrl(params: {
  phone?: string | null;
  clientName?: string | null;
  clinicName?: string | null;
  url: string;
  mode: ClientFinancingLinkMode;
  procedimento?: string | null;
}): string {
  const digits = onlyDigits(params.phone || '');
  const phone = digits.length >= 10 ? (digits.startsWith('55') ? digits : `55${digits}`) : '';
  const firstName = (params.clientName || '').trim().split(/\s+/)[0];
  const greeting = firstName ? `Olá, ${firstName}!` : 'Olá!';
  const clinic = params.clinicName ? ` da clínica ${params.clinicName}` : '';
  const proc = params.procedimento ? ` para ${params.procedimento}` : '';

  const text =
    params.mode === 'STAGE2'
      ? `${greeting} Sua Etapa 1 do financiamento${clinic} foi liberada! Acesse este link seguro para preencher as informações complementares da Etapa 2:\n\n${params.url}`
      : `${greeting} Aqui está o link seguro${clinic} para você preencher seus dados do financiamento${proc}:\n\n${params.url}`;

  const encoded = encodeURIComponent(text);
  return phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function validateStage2ExtraOnlyPayload(
  raw: unknown
): { ok: true; data: Stage2ExtraFields } | { ok: false; errors: string[] } {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errors: string[] = [];
  const str = (key: string) => String(input[key] ?? '').trim();

  const profissao = str('profissao');
  if (profissao.length < 2) {
    errors.push('Profissão / Ocupação é obrigatória.');
  }

  const vinculo = str('vinculo').toUpperCase();
  if (!vinculo) {
    errors.push('Vínculo profissional é obrigatório.');
  }

  const rendaRaw = str('rendaMensal');
  const cleanedRenda = rendaRaw.replace(/[R$\s.]/g, '').replace(',', '.');
  const rendaNum = Number(cleanedRenda);
  if (!rendaRaw || !Number.isFinite(rendaNum) || rendaNum <= 0) {
    errors.push('Informe uma Renda Mensal (R$) válida.');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const telefoneComercialRaw = str('telefoneComercial');

  return {
    ok: true,
    data: {
      profissao,
      vinculo,
      rendaMensal: Math.round(rendaNum * 100) / 100,
      empresaNome: str('empresaNome'),
      tempoAtividade: str('tempoAtividade'),
      telefoneComercial: telefoneComercialRaw ? formatPhoneBR(telefoneComercialRaw) : '',
      bancoNome: str('bancoNome'),
      bancoAgencia: str('bancoAgencia'),
      bancoConta: str('bancoConta'),
      chavePix: str('chavePix'),
      observacoesComplementares: str('observacoesComplementares'),
    },
  };
}
