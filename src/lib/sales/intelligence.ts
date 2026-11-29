// src/lib/sales/intelligence.ts
// BENAVERA SALES INTELLIGENCE (Seção 5)
// - Lead Scoring explicável (0-100) com fatores transparentes
// - Probabilidade de fechamento com nível de confiança explícito
// - Próxima melhor ação recomendada integrada ao financiamento Benavera

export interface DealInput {
  id: string;
  patientName: string;
  valor: number;
  stage: string;
  hasPhone: boolean;
  hasEmail: boolean;
  hasFinancingApplication: boolean;
  financingStatus?: string | null;
  daysSinceLastUpdate: number;
  procedimento?: string | null;
}

export interface DealIntelligence {
  dealId: string;
  patientName: string;
  leadScore: number; // 0-100
  winProbabilityPct: number; // 0-100
  confidenceLevel: 'LOW' | 'MEDIUM' | 'HIGH';
  priority: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';
  factors: string[];
  nextBestAction: string;
}

const STAGE_BASE_PROBABILITY: Record<string, number> = {
  novo_paciente: 18,
  avaliacao: 32,
  orcamento: 48,
  negociacao: 64,
  financiamento: 76,
  fechado: 100,
  perdido: 0,
};

export function scoreClinicDeal(
  deal: DealInput,
  historicalSampleSize = 0
): DealIntelligence {
  const factors: string[] = [];

  if (deal.stage === 'fechado') {
    return {
      dealId: deal.id,
      patientName: deal.patientName,
      leadScore: 100,
      winProbabilityPct: 100,
      confidenceLevel: 'HIGH',
      priority: 'LOW',
      factors: ['Negociação já concluída (fechado).'],
      nextBestAction: 'Acompanhar execução do tratamento e solicitar avaliação de satisfação.',
    };
  }

  if (deal.stage === 'perdido') {
    return {
      dealId: deal.id,
      patientName: deal.patientName,
      leadScore: 15,
      winProbabilityPct: 8,
      confidenceLevel: 'MEDIUM',
      priority: 'LOW',
      factors: ['Oportunidade marcada como perdida — elegível apenas para campanha de reativação.'],
      nextBestAction: 'Incluir em campanha de reativação após 30 dias com opção de parcelamento.',
    };
  }

  let score = 35;
  let prob = STAGE_BASE_PROBABILITY[deal.stage] ?? 25;

  // Valor comercial
  if (deal.valor >= 10_000) {
    score += 20;
    factors.push('Alto valor de tratamento (≥ R$ 10.000).');
  } else if (deal.valor >= 3_000) {
    score += 12;
    factors.push('Ticket médio relevante (≥ R$ 3.000).');
  }

  // Qualidade de contato
  if (deal.hasPhone) {
    score += 10;
  } else {
    score -= 10;
    factors.push('Telefone/WhatsApp ausente reduz velocidade de contato.');
  }
  if (deal.hasEmail) score += 5;

  // Integração nativa com financiamento Benavera
  if (deal.hasFinancingApplication) {
    score += 18;
    prob += 12;
    factors.push('Possui solicitação de financiamento vinculada na Benavera.');
    if (deal.financingStatus === 'OFFERS_AVAILABLE' || deal.financingStatus === 'PRE_APPROVED') {
      score += 12;
      prob += 15;
      factors.push('Proposta de crédito disponível aguardando escolha do paciente.');
    }
  }

  // Decaimento por inatividade (gargalo)
  if (deal.daysSinceLastUpdate >= 7) {
    score -= 20;
    prob -= 22;
    factors.push(`Parado há ${deal.daysSinceLastUpdate} dias (risco alto de perda).`);
  } else if (deal.daysSinceLastUpdate >= 3) {
    score -= 8;
    prob -= 8;
    factors.push(`Sem atualização há ${deal.daysSinceLastUpdate} dias.`);
  } else {
    score += 8;
    factors.push('Interação recente (últimas 48h).');
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  const finalProb = Math.max(5, Math.min(95, Math.round(prob)));

  // Confiança honesta baseada no volume histórico real da clínica
  const confidenceLevel: DealIntelligence['confidenceLevel'] =
    historicalSampleSize >= 50 ? 'HIGH' : historicalSampleSize >= 15 ? 'MEDIUM' : 'LOW';

  let priority: DealIntelligence['priority'] = 'MEDIUM';
  if (deal.daysSinceLastUpdate >= 3 && deal.valor >= 3000) priority = 'URGENT';
  else if (finalScore >= 75) priority = 'HIGH';
  else if (finalScore < 40) priority = 'LOW';

  let nextBestAction = 'Realizar contato ativo pelo WhatsApp para avançar etapa.';
  if (deal.financingStatus === 'OFFERS_AVAILABLE') {
    nextBestAction = 'Enviar imediatamente o link da proposta aprovada para o paciente escolher a parcela.';
  } else if (deal.stage === 'orcamento' && !deal.hasFinancingApplication && deal.valor >= 2000) {
    nextBestAction = 'Oferecer simulação de financiamento Benavera para remover barreira de valor à vista.';
  } else if (deal.daysSinceLastUpdate >= 5) {
    nextBestAction = 'Acionar fluxo de recuperação de orçamento e agendar retorno com a recepção.';
  }

  return {
    dealId: deal.id,
    patientName: deal.patientName,
    leadScore: finalScore,
    winProbabilityPct: finalProb,
    confidenceLevel,
    priority,
    factors,
    nextBestAction,
  };
}
