// src/lib/card-links/split.ts
// Lógica pura (cliente + servidor) para pagamento dividido em 2 cartões na mesma compra

import { roundCents } from './pricing';

export const MIN_SPLIT_CARD_AMOUNT = 10;
export const MIN_TOTAL_FOR_SPLIT = 20;

export type SplitPartStatus = 'OPEN' | 'PENDING' | 'PAID' | 'REJECTED';

export interface SplitCardPart {
  amount: number;
  status: SplitPartStatus;
  paymentId: string | null;
  installments: number | null;
  brand: string | null;
  lastFour: string | null;
  paidAt: string | null;
}

export interface SplitPaymentState {
  enabled: true;
  totalAmount: number;
  card1: SplitCardPart;
  card2: SplitCardPart;
}

export function canUseSplitPayment(grossAmount: number): boolean {
  return Number.isFinite(grossAmount) && grossAmount >= MIN_TOTAL_FOR_SPLIT;
}

/**
 * Calcula e valida a divisão exata (até o último centavo) entre Cartão 1 e Cartão 2.
 * Garante que `card1Amount + card2Amount === totalAmount` e que ambos sejam >= R$ 10,00.
 */
export function computeSplitAmounts(
  totalAmountRaw: number,
  requestedCard1Amount?: number | null
):
  | { ok: true; totalAmount: number; card1Amount: number; card2Amount: number }
  | { ok: false; error: string } {
  const totalCents = Math.round(Number(totalAmountRaw || 0) * 100);
  const minTotalCents = Math.round(MIN_TOTAL_FOR_SPLIT * 100);
  const minCardCents = Math.round(MIN_SPLIT_CARD_AMOUNT * 100);

  if (!Number.isFinite(totalCents) || totalCents < minTotalCents) {
    return {
      ok: false,
      error: `O pagamento com 2 cartões exige um valor mínimo total de R$ ${MIN_TOTAL_FOR_SPLIT.toFixed(2).replace('.', ',')}.`,
    };
  }

  let card1Cents: number;
  if (requestedCard1Amount === undefined || requestedCard1Amount === null) {
    card1Cents = Math.floor(totalCents / 2);
  } else {
    const parsed = Number(requestedCard1Amount);
    if (!Number.isFinite(parsed)) {
      return { ok: false, error: 'Informe um valor válido para o 1º cartão.' };
    }
    card1Cents = Math.round(parsed * 100);
  }

  const card2Cents = totalCents - card1Cents;

  if (card1Cents < minCardCents) {
    return {
      ok: false,
      error: `O valor do 1º cartão deve ser de pelo menos R$ ${MIN_SPLIT_CARD_AMOUNT.toFixed(2).replace('.', ',')}.`,
    };
  }
  if (card2Cents < minCardCents) {
    return {
      ok: false,
      error: `O valor restante para o 2º cartão deve ser de pelo menos R$ ${MIN_SPLIT_CARD_AMOUNT.toFixed(2).replace('.', ',')}.`,
    };
  }

  return {
    ok: true,
    totalAmount: totalCents / 100,
    card1Amount: card1Cents / 100,
    card2Amount: card2Cents / 100,
  };
}

/**
 * Extrai o `orderNsu` base e o número do cartão (`1` ou `2`) de um `external_reference` do Mercado Pago.
 * Ex: `bvcard_abc123_1700000_p1` → `{ orderNsu: 'bvcard_abc123_1700000', part: 1 }`
 */
export function parseSplitExternalReference(externalRef: string): {
  orderNsu: string;
  part: 1 | 2 | null;
} {
  const clean = String(externalRef || '').trim();
  const match = clean.match(/^(bvcard_[a-z0-9]+_\d+)_p([12])$/i);
  if (match) {
    return {
      orderNsu: match[1],
      part: match[2] === '1' ? 1 : 2,
    };
  }
  return { orderNsu: clean, part: null };
}

function normalizePart(raw: unknown): SplitCardPart {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const stRaw = String(obj.status || 'OPEN').toUpperCase();
  const status: SplitPartStatus =
    stRaw === 'PAID' || stRaw === 'PENDING' || stRaw === 'REJECTED' ? stRaw : 'OPEN';
  return {
    amount: roundCents(Number(obj.amount || 0)),
    status,
    paymentId: typeof obj.paymentId === 'string' && obj.paymentId.trim() ? obj.paymentId.trim() : null,
    installments:
      typeof obj.installments === 'number' && Number.isFinite(obj.installments) && obj.installments > 0
        ? Math.round(obj.installments)
        : null,
    brand: typeof obj.brand === 'string' && obj.brand.trim() ? obj.brand.trim().toLowerCase() : null,
    lastFour: typeof obj.lastFour === 'string' && obj.lastFour.trim() ? obj.lastFour.trim().slice(-4) : null,
    paidAt: typeof obj.paidAt === 'string' && obj.paidAt.trim() ? obj.paidAt.trim() : null,
  };
}

export function readSplitPaymentState(metadata: unknown): SplitPaymentState | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const sp = (metadata as Record<string, unknown>).splitPayment;
  if (!sp || typeof sp !== 'object') return null;
  const rec = sp as Record<string, unknown>;
  if (!rec.enabled) return null;

  const totalAmount = roundCents(Number(rec.totalAmount || 0));
  const card1 = normalizePart(rec.card1);
  const card2 = normalizePart(rec.card2);
  if (totalAmount <= 0 || card1.amount <= 0 || card2.amount <= 0) return null;

  return {
    enabled: true,
    totalAmount,
    card1,
    card2,
  };
}

export function createInitialSplitState(totalAmount: number, card1Amount: number, card2Amount: number): SplitPaymentState {
  return {
    enabled: true,
    totalAmount: roundCents(totalAmount),
    card1: {
      amount: roundCents(card1Amount),
      status: 'OPEN',
      paymentId: null,
      installments: null,
      brand: null,
      lastFour: null,
      paidAt: null,
    },
    card2: {
      amount: roundCents(card2Amount),
      status: 'OPEN',
      paymentId: null,
      installments: null,
      brand: null,
      lastFour: null,
      paidAt: null,
    },
  };
}

export function applySplitPartUpdate(
  state: SplitPaymentState,
  part: 1 | 2,
  patch: Partial<SplitCardPart>
): {
  nextState: SplitPaymentState;
  bothPaid: boolean;
  totalPaidAmount: number;
  combinedBrand: string;
} {
  const targetKey = part === 1 ? 'card1' : 'card2';
  const currentPart = state[targetKey];
  const updatedPart: SplitCardPart = {
    ...currentPart,
    ...patch,
    // Nunca regride de PAID para PENDING/OPEN
    status: currentPart.status === 'PAID' ? 'PAID' : (patch.status ?? currentPart.status),
    paidAt:
      currentPart.paidAt ??
      (patch.status === 'PAID' ? (patch.paidAt || new Date().toISOString()) : null),
  };

  const nextState: SplitPaymentState = {
    ...state,
    [targetKey]: updatedPart,
  };

  const bothPaid = nextState.card1.status === 'PAID' && nextState.card2.status === 'PAID';
  const totalPaidAmount = roundCents(
    (nextState.card1.status === 'PAID' ? nextState.card1.amount : 0) +
      (nextState.card2.status === 'PAID' ? nextState.card2.amount : 0)
  );
  const b1 = nextState.card1.brand || 'cartao';
  const b2 = nextState.card2.brand || 'cartao';
  const combinedBrand = b1 === b2 ? `${b1} (2 cartões)` : `${b1} + ${b2}`;

  return { nextState, bothPaid, totalPaidAmount, combinedBrand };
}
