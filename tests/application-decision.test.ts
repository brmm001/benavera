// tests/application-decision.test.ts
// Testes de regressão da máquina de estados e decisões de crédito (aprovar / negar / reabrir)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canTransition, resolveStatusForInternalDecision } from '../src/lib/application-service';

describe('Decisões de Crédito — State Machine e Transições', () => {
  it('mapeia REJECTED para DECLINED, APPROVED_TO_PROCEED para READY_FOR_LENDERS e NEEDS_INFORMATION para AWAITING_CLINIC', () => {
    assert.equal(resolveStatusForInternalDecision('REJECTED').nextStatus, 'DECLINED');
    assert.equal(resolveStatusForInternalDecision('APPROVED_TO_PROCEED').nextStatus, 'READY_FOR_LENDERS');
    assert.equal(resolveStatusForInternalDecision('NEEDS_INFORMATION').nextStatus, 'AWAITING_CLINIC');
    assert.equal(resolveStatusForInternalDecision('CANCELLED').nextStatus, 'CANCELLED');
    assert.equal(resolveStatusForInternalDecision('PENDING').nextStatus, null);
  });

  it('permite aprovar, negar e reabrir análise a partir das etapas ativas sem travar em INTERNAL_REVIEW', () => {
    assert.equal(canTransition('INTERNAL_REVIEW', 'APPROVED'), true);
    assert.equal(canTransition('INTERNAL_REVIEW', 'DECLINED'), true);
    assert.equal(canTransition('READY_FOR_LENDERS', 'APPROVED'), true);
    assert.equal(canTransition('READY_FOR_LENDERS', 'DECLINED'), true);
    assert.equal(canTransition('OFFERS_AVAILABLE', 'DECLINED'), true);
    assert.equal(canTransition('DECLINED', 'INTERNAL_REVIEW'), true);
    assert.equal(canTransition('PAYOUT_COMPLETED', 'DECLINED'), false);
  });
});
