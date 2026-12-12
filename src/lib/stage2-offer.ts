// src/lib/stage2-offer.ts
// Estrutura, validação e calculadora de oferta pré-aprovada da Etapa 2
// (Total liberado + opções de parcelamento visíveis já na Etapa 2 para clínica e cliente)

export interface Stage2InstallmentOption {
  parcelas: number;
  valorParcela: number;
  valorTotal: number;
  taxaMensal?: number | null; // Fração decimal (ex: 0.0249 = 2,49% a.m.)
  destaque?: string | null;
}

export interface Stage2CreditOffer {
  totalLiberado: number;
  entradaSugerida?: number | null;
  opcoesParcelamento: Stage2InstallmentOption[];
  observacao?: string | null;
  selectedParcelas?: number | null;
  selectedValorParcela?: number | null;
  selectedAt?: string | null;
  updatedAt?: string | null;
}

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function parseMoneyInput(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? roundMoney(raw) : 0;
  }
  const s = String(raw ?? '').trim();
  if (!s) return 0;
  // Suporta formato brasileiro ("1.234,56" ou "R$ 1.234,56") e formato decimal ("1234.56")
  const cleaned = s.replace(/[R$\s]/g, '');
  if (cleaned.includes(',')) {
    const num = Number(cleaned.replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(num) ? roundMoney(num) : 0;
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? roundMoney(num) : 0;
}

/**
 * Calcula valor da parcela usando Tabela Price.
 * @param principal Valor total liberado (R$)
 * @param monthlyRatePercent Taxa mensal em percentual (ex: 2.49 para 2,49% a.m.)
 * @param parcelas Número de parcelas (1..120)
 */
export function computePriceInstallment(
  principal: number,
  monthlyRatePercent: number,
  parcelas: number
): number {
  const n = Math.max(1, Math.min(120, Math.round(parcelas)));
  if (!Number.isFinite(principal) || principal <= 0) return 0;
  const r = Number.isFinite(monthlyRatePercent) && monthlyRatePercent > 0 ? monthlyRatePercent / 100 : 0;
  if (r <= 0) return roundMoney(principal / n);
  const factor = Math.pow(1 + r, n);
  const pmt = (principal * r * factor) / (factor - 1);
  return roundMoney(pmt);
}

/**
 * Gera tabela pronta de opções de parcelamento a partir do total liberado e taxa mensal (%).
 */
export function generateDefaultInstallmentOptions(
  totalLiberado: number,
  monthlyRatePercent = 2.49,
  terms: number[] = [6, 12, 18, 24, 36]
): Stage2InstallmentOption[] {
  const principal = roundMoney(totalLiberado);
  if (principal <= 0) return [];
  const rateDecimal =
    Number.isFinite(monthlyRatePercent) && monthlyRatePercent > 0
      ? Math.round((monthlyRatePercent / 100) * 10000) / 10000
      : null;

  const uniqueTerms = Array.from(
    new Set(terms.map(t => Math.round(t)).filter(t => Number.isFinite(t) && t >= 1 && t <= 120))
  ).sort((a, b) => a - b);

  return uniqueTerms.map(parcelas => {
    const valorParcela = computePriceInstallment(principal, monthlyRatePercent, parcelas);
    return {
      parcelas,
      valorParcela,
      valorTotal: roundMoney(valorParcela * parcelas),
      taxaMensal: rateDecimal,
      destaque: parcelas === 12 ? 'Mais escolhida' : null,
    };
  });
}

/**
 * Normaliza e valida um objeto de oferta da Etapa 2 (vindo do admin ou do banco).
 */
export function normalizeStage2Offer(
  raw: unknown
): { ok: true; data: Stage2CreditOffer } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'Dados da oferta da Etapa 2 inválidos.' };
  }
  const input = raw as Record<string, unknown>;
  const totalLiberado = parseMoneyInput(input.totalLiberado ?? input.total_liberado);
  if (totalLiberado <= 0) {
    return { ok: false, error: 'Informe um valor de Total Liberado maior que zero.' };
  }

  const entradaRaw = input.entradaSugerida ?? input.entrada_sugerida;
  const entradaSugerida =
    entradaRaw !== undefined && entradaRaw !== null && String(entradaRaw).trim() !== ''
      ? Math.max(0, parseMoneyInput(entradaRaw))
      : null;

  const rawOptions = Array.isArray(input.opcoesParcelamento ?? input.opcoes_parcelamento)
    ? ((input.opcoesParcelamento ?? input.opcoes_parcelamento) as unknown[])
    : [];

  const dedupMap = new Map<number, Stage2InstallmentOption>();
  for (const item of rawOptions) {
    if (!item || typeof item !== 'object') continue;
    const o = item as Record<string, unknown>;
    const parcelas = Math.round(Number(o.parcelas));
    const valorParcela = parseMoneyInput(o.valorParcela ?? o.valor_parcela);
    if (!Number.isFinite(parcelas) || parcelas < 1 || parcelas > 120) continue;
    if (!Number.isFinite(valorParcela) || valorParcela <= 0) continue;

    const valorTotalRaw = parseMoneyInput(o.valorTotal ?? o.valor_total);
    const valorTotal = valorTotalRaw > 0 ? valorTotalRaw : roundMoney(valorParcela * parcelas);

    let taxaMensal: number | null = null;
    const rawTaxa = o.taxaMensal ?? o.taxa_mensal;
    if (rawTaxa !== undefined && rawTaxa !== null && String(rawTaxa).trim() !== '') {
      const parsedTaxa = Number(String(rawTaxa).replace(',', '.'));
      if (Number.isFinite(parsedTaxa) && parsedTaxa > 0) {
        // Se digitado como 2.49 (%), converte para 0.0249; se já veio 0.0249, mantém
        taxaMensal = parsedTaxa > 1 ? Math.round((parsedTaxa / 100) * 10000) / 10000 : Math.round(parsedTaxa * 10000) / 10000;
      }
    }

    const destaque = typeof o.destaque === 'string' && o.destaque.trim() ? o.destaque.trim().slice(0, 40) : null;

    dedupMap.set(parcelas, {
      parcelas,
      valorParcela,
      valorTotal,
      taxaMensal,
      destaque,
    });
  }

  const opcoesParcelamento = Array.from(dedupMap.values()).sort((a, b) => a.parcelas - b.parcelas);
  if (opcoesParcelamento.length === 0) {
    return {
      ok: false,
      error: 'Adicione pelo menos uma opção de parcelamento com quantidade de parcelas e valor da parcela.',
    };
  }

  const observacao =
    typeof input.observacao === 'string' && input.observacao.trim()
      ? input.observacao.trim().slice(0, 500)
      : null;

  let selectedParcelas: number | null = null;
  let selectedValorParcela: number | null = null;
  let selectedAt: string | null = null;

  const rawSel = Number(input.selectedParcelas ?? input.selected_parcelas);
  if (Number.isFinite(rawSel) && rawSel > 0) {
    const match = opcoesParcelamento.find(o => o.parcelas === Math.round(rawSel));
    if (match) {
      selectedParcelas = match.parcelas;
      selectedValorParcela = match.valorParcela;
      selectedAt =
        typeof (input.selectedAt ?? input.selected_at) === 'string'
          ? String(input.selectedAt ?? input.selected_at)
          : null;
    }
  }

  return {
    ok: true,
    data: {
      totalLiberado,
      entradaSugerida,
      opcoesParcelamento,
      observacao,
      selectedParcelas,
      selectedValorParcela,
      selectedAt,
      updatedAt:
        typeof input.updatedAt === 'string' && input.updatedAt
          ? input.updatedAt
          : new Date().toISOString(),
    },
  };
}

/**
 * Resolve a oferta a ser exibida na Etapa 2 a partir de `applications.stage2_offer`
 * ou, caso ainda não configurada, sintetiza automaticamente a partir das `proposals` ativas.
 */
export function resolveStage2OfferFromApp(
  rawStage2Offer: unknown,
  proposals?: Array<Record<string, unknown>> | null
): Stage2CreditOffer | null {
  if (rawStage2Offer && typeof rawStage2Offer === 'object') {
    const parsed = normalizeStage2Offer(rawStage2Offer);
    if (parsed.ok) return parsed.data;
  }

  if (Array.isArray(proposals) && proposals.length > 0) {
    const valid = proposals.filter(
      p => Number(p?.parcelas || 0) > 0 && Number(p?.valor_parcela || 0) > 0
    );
    if (valid.length > 0) {
      const maxLiberado = Math.max(...valid.map(p => Number(p.valor_financiado || 0)));
      const firstEntrada = valid[0]?.entrada !== undefined ? Number(valid[0].entrada) : null;
      const selected = valid.find(p => Boolean(p.selecionada));

      const synthesized = normalizeStage2Offer({
        totalLiberado: maxLiberado > 0 ? maxLiberado : Number(valid[0].valor_parcela) * Number(valid[0].parcelas),
        entradaSugerida: firstEntrada && firstEntrada > 0 ? firstEntrada : null,
        opcoesParcelamento: valid.map(p => ({
          parcelas: Number(p.parcelas),
          valorParcela: Number(p.valor_parcela),
          valorTotal: p.valor_total ? Number(p.valor_total) : undefined,
          taxaMensal: p.taxa_mensal ? Number(p.taxa_mensal) : null,
        })),
        selectedParcelas: selected ? Number(selected.parcelas) : null,
        selectedValorParcela: selected ? Number(selected.valor_parcela) : null,
        selectedAt: selected?.selecionada_at ? String(selected.selecionada_at) : null,
      });
      if (synthesized.ok) return synthesized.data;
    }
  }

  return null;
}

/**
 * Aplica a escolha de parcelamento feita pelo cliente ou pela clínica sobre a oferta existente.
 */
export function applyStage2OfferSelection(
  currentOffer: Stage2CreditOffer | null,
  selectedParcelasRaw: unknown
): Stage2CreditOffer | null {
  if (!currentOffer) return null;
  const parsedParcelas = Math.round(Number(selectedParcelasRaw));
  if (!Number.isFinite(parsedParcelas) || parsedParcelas <= 0) {
    return currentOffer;
  }
  const match = currentOffer.opcoesParcelamento.find(o => o.parcelas === parsedParcelas);
  if (!match) return currentOffer;
  return {
    ...currentOffer,
    selectedParcelas: match.parcelas,
    selectedValorParcela: match.valorParcela,
    selectedAt: new Date().toISOString(),
  };
}
