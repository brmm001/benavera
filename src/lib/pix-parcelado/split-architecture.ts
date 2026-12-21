// src/lib/pix-parcelado/split-architecture.ts
// Arquitetura preparada para futura integração com o Split oficial de Marketplace da Pagaleve
// Documentação oficial: https://docs.pagaleve.com.br/reference/split-de-pagamentos
//
// REGRA DE CONFORMIDADE OBRIGATÓRIA:
// Este módulo NÃO executa split, NÃO simula repasses e NÃO processa pagamentos de terceiros
// enquanto a Pagaleve não autorizar formalmente a conta Marketplace da Benavera.

import { roundBrl, toCents, type PixParceladoSettingsDTO } from './types';

export type PagaleveRecipientRole = 'marketplace' | 'seller';

/**
 * Contrato oficial do objeto `recipients[]` da API Pagaleve (`POST /v1/payments` e `POST /v1/payments/{id}/capture`).
 */
export interface PagaleveSplitRecipient {
  provider_id: string;
  name: string;
  role: PagaleveRecipientRole;
  /** Valor em centavos destinado ao recebedor */
  amount: number;
  charge_processing_fee: boolean;
  chargeback_liable: boolean;
  /** Comissão destinada ao marketplace (em centavos, aplicável no item seller) */
  commission_amount?: number;
}

export interface PagaleveSplitPlanPreview {
  mode: 'NONE_PENDING_APPROVAL' | 'MARKETPLACE_SPLIT_READY';
  executable: false;
  authorizationStatus: string;
  reason: string;
  totalAmountCents: number;
  benaveraFeePercent: number;
  marketplaceCommissionCents: number;
  clinicNetCents: number;
  /** Estrutura compatível com `POST /v1/payments` — apenas blueprint até autorização formal Pagaleve */
  recipientsBlueprint: PagaleveSplitRecipient[] | null;
}

export interface PagaleveSplitReadinessChecklist {
  formalEnvFlagActive: boolean;
  settingsEnabled: boolean;
  authorizationStatus: string;
  authorizationReference: string | null;
  marketplaceProviderIdConfigured: boolean;
  canExecuteLiveSplit: boolean;
  blockingReasons: string[];
}

/**
 * Verifica se o split oficial da Pagaleve possui TODAS as travas formais aprovadas.
 * Por segurança regulatória, exige dupla trava: variável de ambiente de servidor + aprovação registrada no banco.
 */
export function evaluatePagaleveSplitReadiness(
  settings: PixParceladoSettingsDTO,
  env: NodeJS.ProcessEnv = process.env
): PagaleveSplitReadinessChecklist {
  const formalEnvFlagActive =
    String(env.PAGALEVE_MARKETPLACE_SPLIT_AUTHORIZED || '').trim().toLowerCase() === 'true';
  const settingsEnabled = Boolean(settings.marketplace_split_enabled);
  const marketplaceProviderIdConfigured = Boolean(
    settings.marketplace_provider_id && settings.marketplace_provider_id.trim().length >= 3
  );
  const statusAuthorized = settings.split_authorization_status === 'AUTHORIZED';
  const hasAuthRef = Boolean(
    settings.split_authorization_reference && settings.split_authorization_reference.trim().length >= 4
  );

  const blockingReasons: string[] = [];
  if (!formalEnvFlagActive) {
    blockingReasons.push(
      'Variável de ambiente PAGALEVE_MARKETPLACE_SPLIT_AUTHORIZED não está ativa (trava de segurança ativa).'
    );
  }
  if (!statusAuthorized) {
    blockingReasons.push(
      `Status de aprovação comercial na Pagaleve ainda é "${settings.split_authorization_status}" (requer AUTHORIZED).`
    );
  }
  if (!hasAuthRef) {
    blockingReasons.push('Protocolo/contrato de autorização formal da Pagaleve ainda não registrado.');
  }
  if (!marketplaceProviderIdConfigured) {
    blockingReasons.push('Identificador provider_id da Benavera como Marketplace não configurado.');
  }
  if (!settingsEnabled) {
    blockingReasons.push('Flag administrativa marketplace_split_enabled está desativada.');
  }

  return {
    formalEnvFlagActive,
    settingsEnabled,
    authorizationStatus: settings.split_authorization_status,
    authorizationReference: settings.split_authorization_reference,
    marketplaceProviderIdConfigured,
    canExecuteLiveSplit: blockingReasons.length === 0,
    blockingReasons,
  };
}

/**
 * Trava explícita em tempo de execução: impede qualquer tentativa de executar split ou repasse
 * automático antes da autorização formal da Pagaleve.
 */
export function assertPagaleveSplitExecutionAllowed(
  settings: PixParceladoSettingsDTO,
  clinicSellerProviderId: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env
): void {
  const readiness = evaluatePagaleveSplitReadiness(settings, env);
  if (!readiness.canExecuteLiveSplit) {
    throw new Error(
      `PAGALEVE_SPLIT_NOT_AUTHORIZED: Split oficial da Pagaleve não autorizado para execução (${readiness.blockingReasons[0]}).`
    );
  }
  if (!clinicSellerProviderId || clinicSellerProviderId.trim().length < 3) {
    throw new Error(
      'PAGALEVE_SELLER_NOT_ONBOARDED: Clínica ainda não possui seller provider_id homologado na Pagaleve.'
    );
  }
}

/**
 * Monta exclusivamente a estrutura de referência (`blueprint`) de acordo com a especificação
 * oficial do Split de Liquidações da Pagaleve, sempre com `executable: false` quando ainda
 * não homologado. NÃO envia nem simula transferência de valores.
 */
export function buildPagaleveSplitBlueprint(params: {
  amountBrl: number;
  settings: PixParceladoSettingsDTO;
  clinicName: string;
  clinicSellerProviderId?: string | null;
  clinicCustomFeePercent?: number | null;
}): PagaleveSplitPlanPreview {
  const totalAmountCents = toCents(roundBrl(params.amountBrl));
  const rawFee =
    params.clinicCustomFeePercent !== null && params.clinicCustomFeePercent !== undefined
      ? Number(params.clinicCustomFeePercent)
      : Number(params.settings.default_benavera_fee_percent || 0);
  const benaveraFeePercent = Math.max(0, Math.min(30, Number.isFinite(rawFee) ? rawFee : 0));

  const marketplaceCommissionCents = Math.min(
    totalAmountCents,
    Math.round((totalAmountCents * benaveraFeePercent) / 100)
  );
  const clinicNetCents = Math.max(0, totalAmountCents - marketplaceCommissionCents);

  const marketplaceId = params.settings.marketplace_provider_id?.trim() || null;
  const sellerId = params.clinicSellerProviderId?.trim() || null;

  const recipientsBlueprint: PagaleveSplitRecipient[] | null =
    marketplaceId && sellerId && totalAmountCents > 0
      ? [
          {
            provider_id: marketplaceId,
            name: 'Benavera Marketplace',
            role: 'marketplace',
            amount: marketplaceCommissionCents,
            charge_processing_fee: true,
            chargeback_liable: true,
          },
          {
            provider_id: sellerId,
            name: params.clinicName.slice(0, 80),
            role: 'seller',
            amount: clinicNetCents,
            charge_processing_fee: false,
            chargeback_liable: false,
            commission_amount: marketplaceCommissionCents,
          },
        ]
      : null;

  return {
    mode: 'NONE_PENDING_APPROVAL',
    executable: false,
    authorizationStatus: params.settings.split_authorization_status,
    reason:
      'Split oficial Pagaleve preparado apenas em nível arquitetural. Nenhum repasse ou split é executado até autorização formal da Pagaleve.',
    totalAmountCents,
    benaveraFeePercent,
    marketplaceCommissionCents,
    clinicNetCents,
    recipientsBlueprint,
  };
}
