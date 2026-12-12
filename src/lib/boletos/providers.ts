// src/lib/boletos/providers.ts
// Adaptadores server-only para emissão bancária de Boleto Parcelado (Mercado Pago bolbradesco, Asaas v3 e Manual)

import { getBaseUrl } from '@/lib/email-engine';
import {
  createMpBoletoPayment,
  getMpPayment,
  isMercadoPagoConfigured,
} from '@/lib/mercadopago';
import type { BoletoInstallmentStatus, BoletoProvider } from './pricing';
import { diffCalendarDays, todayIsoDateOnly } from './pricing';

export interface BoletoProviderAvailability {
  id: BoletoProvider;
  configured: boolean;
  reason: string;
}

export interface IssueSingleBoletoInput {
  externalReference: string;
  amount: number;
  dueDate: string; // YYYY-MM-DD
  description: string;
  patientNome: string;
  patientCpf: string;
  patientEmail?: string | null;
  patientCelular?: string | null;
  patientAddress: {
    cep?: string | null;
    logradouro?: string | null;
    numero?: string | null;
    bairro?: string | null;
    cidade?: string | null;
    estado?: string | null;
  };
  providerCustomerId?: string | null;
}

export interface IssuedBankSlip {
  provider: BoletoProvider;
  providerPaymentId: string | null;
  providerCustomerId?: string | null;
  digitableLine: string | null;
  barcode: string | null;
  pdfUrl: string | null;
  expiresAt: string | null;
  warning?: string;
}

function getAsaasApiKey(): string {
  return (process.env.ASAAS_API_KEY || '').trim();
}

function getAsaasApiBase(): string {
  const env = (process.env.ASAAS_API_BASE || '').trim().replace(/\/$/, '');
  if (env) return env;
  const isSandbox = String(process.env.ASAAS_SANDBOX || '').toLowerCase() === 'true';
  return isSandbox ? 'https://sandbox.asaas.com/api/v3' : 'https://api.asaas.com/v3';
}

export function getBoletoProvidersAvailability(): BoletoProviderAvailability[] {
  const mpOk = isMercadoPagoConfigured();
  const asaasOk = Boolean(getAsaasApiKey());
  return [
    {
      id: 'mercadopago',
      configured: mpOk,
      reason: mpOk
        ? 'Conectado via MERCADOPAGO_ACCESS_TOKEN (Boleto Bradesco registrado)'
        : 'Defina MERCADOPAGO_ACCESS_TOKEN na Vercel',
    },
    {
      id: 'asaas',
      configured: asaasOk,
      reason: asaasOk
        ? 'Conectado via ASAAS_API_KEY (Carnê completo de boletos v3)'
        : 'Defina ASAAS_API_KEY na Vercel',
    },
    {
      id: 'manual',
      configured: true,
      reason: 'Sempre disponível (carnê interno com gestão e venda/antecipação)',
    },
  ];
}

export function resolveConfiguredBoletoProvider(preferred: BoletoProvider): BoletoProvider {
  const list = getBoletoProvidersAvailability();
  const match = list.find(p => p.id === preferred && p.configured);
  if (match) return match.id;
  if (list.find(p => p.id === 'mercadopago' && p.configured)) return 'mercadopago';
  return 'manual';
}

function sanitizeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

// ── 1. MERCADO PAGO (bolbradesco via /v1/payments) ────────────────────────────

export async function issueMercadoPagoSingleBoleto(
  input: IssueSingleBoletoInput
): Promise<IssuedBankSlip> {
  if (!isMercadoPagoConfigured()) {
    return {
      provider: 'manual',
      providerPaymentId: null,
      digitableLine: null,
      barcode: null,
      pdfUrl: null,
      expiresAt: null,
      warning: 'Mercado Pago não configurado.',
    };
  }

  const zipDigits = String(input.patientAddress.cep || '').replace(/\D/g, '');
  const cpfDigits = String(input.patientCpf || '').replace(/\D/g, '');
  const email =
    (input.patientEmail && input.patientEmail.includes('@')
      ? input.patientEmail.trim().toLowerCase()
      : null) || `paciente+${cpfDigits || 'boleto'}@benavera.online`;

  if (
    (cpfDigits.length !== 11 && cpfDigits.length !== 14) ||
    zipDigits.length !== 8 ||
    !input.patientAddress.logradouro?.trim() ||
    !input.patientAddress.cidade?.trim() ||
    !input.patientAddress.estado?.trim()
  ) {
    return {
      provider: 'manual',
      providerPaymentId: null,
      digitableLine: null,
      barcode: null,
      pdfUrl: null,
      expiresAt: null,
      warning:
        'Para emitir o boleto bancário registrado no Mercado Pago, preencha CPF/CNPJ e endereço completo (CEP, rua, cidade e UF). O carnê foi criado normalmente e você pode emitir o boleto depois.',
    };
  }

  // Mercado Pago bolbradesco aceita expiração entre 1 e 30 dias a partir da emissão
  const daysToDue = diffCalendarDays(todayIsoDateOnly(), input.dueDate);
  const expiresInDays = Math.max(1, Math.min(29, daysToDue > 0 ? daysToDue : 3));
  const baseUrl = getBaseUrl();

  const res = await createMpBoletoPayment({
    amount: input.amount,
    description: input.description,
    externalReference: input.externalReference,
    payerEmail: email,
    payerFullName: input.patientNome,
    payerDocument: cpfDigits,
    payerAddress: {
      zipCode: zipDigits,
      streetName: input.patientAddress.logradouro.trim(),
      streetNumber: (input.patientAddress.numero || 'S/N').trim(),
      neighborhood: (input.patientAddress.bairro || 'Centro').trim(),
      city: input.patientAddress.cidade.trim(),
      federalUnit: input.patientAddress.estado.trim().toUpperCase().slice(0, 2),
    },
    notificationUrl: `${baseUrl}/api/webhooks/boletos/mercadopago`,
    idempotencyKey: `${input.externalReference}_${Date.now()}`,
    expiresInDays,
  });

  return {
    provider: 'mercadopago',
    providerPaymentId: res.id,
    digitableLine: res.digitableLine,
    barcode: res.barcode,
    pdfUrl: res.pdfUrl,
    expiresAt: res.expiresAt,
  };
}

// ── 2. ASAAS v3 (Customer + Carnê completo ou boleto individual) ──────────────

async function ensureAsaasCustomer(input: {
  nome: string;
  cpfCnpj: string;
  email?: string | null;
  celular?: string | null;
  address?: IssueSingleBoletoInput['patientAddress'];
  existingCustomerId?: string | null;
}): Promise<string> {
  if (input.existingCustomerId) return input.existingCustomerId;
  const apiKey = getAsaasApiKey();
  const base = getAsaasApiBase();
  const cpfDigits = String(input.cpfCnpj || '').replace(/\D/g, '');

  // Busca cliente existente pelo CPF/CNPJ
  if (cpfDigits.length === 11 || cpfDigits.length === 14) {
    const searchRes = await fetch(
      `${base}/customers?cpfCnpj=${encodeURIComponent(cpfDigits)}&limit=1`,
      { headers: { access_token: apiKey, Accept: 'application/json' }, signal: AbortSignal.timeout(12000) }
    );
    if (searchRes.ok) {
      const searchJson = (await searchRes.json().catch(() => ({}))) as { data?: Array<{ id?: string }> };
      if (searchJson.data?.[0]?.id) return String(searchJson.data[0].id);
    }
  }

  const payload: Record<string, unknown> = {
    name: input.nome.trim().slice(0, 120),
    cpfCnpj: cpfDigits,
    ...(input.email ? { email: input.email.trim().toLowerCase() } : {}),
    ...(input.celular ? { mobilePhone: String(input.celular).replace(/\D/g, '') } : {}),
    ...(input.address?.cep ? { postalCode: String(input.address.cep).replace(/\D/g, '') } : {}),
    ...(input.address?.logradouro ? { address: input.address.logradouro.trim().slice(0, 120) } : {}),
    ...(input.address?.numero ? { addressNumber: input.address.numero.trim().slice(0, 20) } : {}),
    ...(input.address?.bairro ? { province: input.address.bairro.trim().slice(0, 80) } : {}),
    notificationDisabled: false,
  };

  const createRes = await fetch(`${base}/customers`, {
    method: 'POST',
    headers: {
      access_token: apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15000),
  });
  const data = (await createRes.json().catch(() => ({}))) as Record<string, unknown>;
  if (!createRes.ok || !data.id) {
    const errMsg =
      Array.isArray(data.errors) && data.errors[0] && typeof (data.errors[0] as any).description === 'string'
        ? String((data.errors[0] as any).description)
        : `Asaas retornou HTTP ${createRes.status} ao criar cliente.`;
    throw new Error(errMsg);
  }
  return String(data.id);
}

export async function issueAsaasSingleBoleto(
  input: IssueSingleBoletoInput
): Promise<IssuedBankSlip> {
  const apiKey = getAsaasApiKey();
  if (!apiKey) {
    return {
      provider: 'manual',
      providerPaymentId: null,
      digitableLine: null,
      barcode: null,
      pdfUrl: null,
      expiresAt: null,
      warning: 'ASAAS_API_KEY não configurada.',
    };
  }

  const base = getAsaasApiBase();
  const customerId = await ensureAsaasCustomer({
    nome: input.patientNome,
    cpfCnpj: input.patientCpf,
    email: input.patientEmail,
    celular: input.patientCelular,
    address: input.patientAddress,
    existingCustomerId: input.providerCustomerId,
  });

  const payRes = await fetch(`${base}/payments`, {
    method: 'POST',
    headers: {
      access_token: apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      customer: customerId,
      billingType: 'BOLETO',
      value: Number(input.amount.toFixed(2)),
      dueDate: input.dueDate,
      description: input.description.slice(0, 250),
      externalReference: input.externalReference,
    }),
    signal: AbortSignal.timeout(15000),
  });

  const pay = (await payRes.json().catch(() => ({}))) as Record<string, unknown>;
  if (!payRes.ok || !pay.id) {
    const errMsg =
      Array.isArray(pay.errors) && pay.errors[0] && typeof (pay.errors[0] as any).description === 'string'
        ? String((pay.errors[0] as any).description)
        : `Asaas retornou HTTP ${payRes.status} ao emitir boleto.`;
    throw new Error(errMsg);
  }

  const paymentId = String(pay.id);
  let digitableLine: string | null = null;
  let barcode: string | null = null;

  try {
    const idRes = await fetch(`${base}/payments/${encodeURIComponent(paymentId)}/identificationField`, {
      headers: { access_token: apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    if (idRes.ok) {
      const idJson = (await idRes.json().catch(() => ({}))) as Record<string, unknown>;
      digitableLine = typeof idJson.identificationField === 'string' ? idJson.identificationField : null;
      barcode = typeof idJson.barCode === 'string' ? idJson.barCode : null;
    }
  } catch {
    // linha digitável é opcional se o PDF já foi retornado
  }

  return {
    provider: 'asaas',
    providerPaymentId: paymentId,
    providerCustomerId: customerId,
    digitableLine,
    barcode,
    pdfUrl: sanitizeHttpsUrl(pay.bankSlipUrl || pay.invoiceUrl),
    expiresAt: `${input.dueDate}T23:59:59-03:00`,
  };
}

// ── Dispatcher Unificado de Emissão & Consulta ───────────────────────────────

export async function issueBankSlipForInstallment(
  provider: BoletoProvider,
  input: IssueSingleBoletoInput
): Promise<IssuedBankSlip> {
  if (provider === 'asaas') {
    return issueAsaasSingleBoleto(input);
  }
  if (provider === 'mercadopago') {
    return issueMercadoPagoSingleBoleto(input);
  }
  return {
    provider: 'manual',
    providerPaymentId: null,
    digitableLine: null,
    barcode: null,
    pdfUrl: null,
    expiresAt: null,
  };
}

export function mapMercadoPagoBoletoStatus(mpStatus: string): BoletoInstallmentStatus {
  const s = String(mpStatus || '').toLowerCase();
  if (s === 'approved') return 'PAID';
  if (s === 'cancelled' || s === 'rejected') return 'CANCELLED';
  return 'PENDING';
}

export function mapAsaasBoletoStatus(asaasStatus: string): BoletoInstallmentStatus {
  const s = String(asaasStatus || '').toUpperCase();
  if (s === 'RECEIVED' || s === 'CONFIRMED' || s === 'RECEIVED_IN_CASH') return 'PAID';
  if (s === 'OVERDUE') return 'OVERDUE';
  if (s === 'DELETED' || s === 'REFUNDED') return 'CANCELLED';
  return 'PENDING';
}

export async function checkInstallmentProviderStatus(params: {
  provider: BoletoProvider;
  providerPaymentId?: string | null;
}): Promise<{ status: BoletoInstallmentStatus; paid: boolean; paidAmount?: number | null }> {
  if (!params.providerPaymentId) {
    return { status: 'PENDING', paid: false };
  }
  if (params.provider === 'mercadopago' && isMercadoPagoConfigured()) {
    try {
      const mp = await getMpPayment(params.providerPaymentId);
      const status = mapMercadoPagoBoletoStatus(mp.status);
      return {
        status,
        paid: status === 'PAID',
        paidAmount: typeof mp.transaction_amount === 'number' ? mp.transaction_amount : null,
      };
    } catch {
      return { status: 'PENDING', paid: false };
    }
  }
  if (params.provider === 'asaas' && getAsaasApiKey()) {
    try {
      const res = await fetch(
        `${getAsaasApiBase()}/payments/${encodeURIComponent(params.providerPaymentId)}`,
        {
          headers: { access_token: getAsaasApiKey(), Accept: 'application/json' },
          signal: AbortSignal.timeout(12000),
        }
      );
      if (!res.ok) return { status: 'PENDING', paid: false };
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      const status = mapAsaasBoletoStatus(String(data.status || ''));
      return {
        status,
        paid: status === 'PAID',
        paidAmount: Number(data.value || 0) > 0 ? Number(data.value) : null,
      };
    } catch {
      return { status: 'PENDING', paid: false };
    }
  }
  return { status: 'PENDING', paid: false };
}
