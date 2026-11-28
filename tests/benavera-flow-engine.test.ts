// tests/benavera-flow-engine.test.ts
// Testes do Motor Benavera Flow (NL-to-Flow, Ramificações, Anti-Loop, Anti-SSRF e Aprovação Humana)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  compileNaturalLanguageToFlow,
  executeFlowGraph,
  interpolateTemplate,
  validateFlowGraph,
  type FlowEdge,
  type FlowNode,
} from '../src/lib/flow/engine';

describe('Benavera Flow — Motor de Automações e Compilador NL-to-Flow', () => {
  it('compila o cenário clínico completo da Seção 9 em grafo visual validado e executável', async () => {
    const prompt =
      'Quando um paciente receber um orçamento e não responder em 48 horas, envie uma mensagem personalizada. Caso o motivo seja financeiro, apresente as opções de financiamento autorizadas. Se não responder em cinco dias, crie uma tarefa para a recepcionista.';
    const graph = compileNaturalLanguageToFlow(prompt);
    const val = validateFlowGraph(graph.nodes, graph.edges);

    assert.equal(val.valid, true, `Erros de validação inesperados: ${val.errors.join(', ')}`);
    assert.ok(graph.nodes.some((n) => n.type === 'wait' && n.config.hours === 48));
    assert.ok(graph.nodes.some((n) => n.type === 'offer_financing'));
    assert.ok(graph.nodes.some((n) => n.type === 'create_task'));

    // Caminho TRUE (motivo financeiro) -> oferece financiamento
    const resTrue = await executeFlowGraph({
      nodes: graph.nodes,
      edges: graph.edges,
      mode: 'DRY_RUN',
      payload: {
        patient: { name: 'Maria', phone: '11988887777' },
        deal: { procedimento: 'Implante', objection: 'financeiro' },
      },
    });
    assert.equal(resTrue.status, 'COMPLETED');
    const finStep = resTrue.steps.find((s) => s.nodeType === 'offer_financing');
    assert.ok(finStep);
    assert.match(String(finStep.output.renderedMessage), /Maria/);
    assert.match(String(finStep.output.renderedMessage), /Implante/);

    // Caminho FALSE (outro motivo) -> aguarda 5 dias (120h) e cria tarefa para recepção
    const resFalse = await executeFlowGraph({
      nodes: graph.nodes,
      edges: graph.edges,
      mode: 'DRY_RUN',
      payload: {
        patient: { name: 'João', phone: '11977776666' },
        deal: { procedimento: 'Faceta', objection: 'agenda' },
      },
    });
    assert.equal(resFalse.status, 'COMPLETED');
    assert.ok(resFalse.steps.some((s) => s.nodeType === 'create_task'));
  });

  it('interrompe execução em loops infinitos respeitando maxSteps', async () => {
    const nodes: FlowNode[] = [
      { id: 'a', type: 'trigger', label: 'Start', config: {} },
      { id: 'b', type: 'wait', label: 'Wait 1', config: { hours: 1 } },
      { id: 'c', type: 'wait', label: 'Wait 2', config: { hours: 1 } },
    ];
    const edges: FlowEdge[] = [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'b', target: 'c' },
      { id: 'e3', source: 'c', target: 'b' },
    ];

    const res = await executeFlowGraph({ nodes, edges, payload: {}, mode: 'DRY_RUN', maxSteps: 8 });
    assert.equal(res.status, 'FAILED');
    assert.match(String(res.error), /anti-loop/i);
  });

  it('pausa fluxo em blocos de aprovação humana e bloqueia HTTP SSRF na validação', async () => {
    const ssrfNodes: FlowNode[] = [
      { id: 't', type: 'trigger', label: 'Start', config: {} },
      { id: 'h', type: 'http_request', label: 'Hook Interno', config: { url: 'http://169.254.169.254/latest' } },
    ];
    const val = validateFlowGraph(ssrfNodes, [{ id: 'e1', source: 't', target: 'h' }]);
    assert.equal(val.valid, false);

    const approvalNodes: FlowNode[] = [
      { id: 't', type: 'trigger', label: 'Start', config: {} },
      { id: 'ap', type: 'human_approval', label: 'Aprovar desconto > 15%', config: { approverRole: 'CLINIC_ADMIN' } },
    ];
    const run = await executeFlowGraph({
      nodes: approvalNodes,
      edges: [{ id: 'e1', source: 't', target: 'ap' }],
      payload: {},
      mode: 'LIVE',
    });
    assert.equal(run.status, 'WAITING_APPROVAL');
    assert.equal(interpolateTemplate('Olá {{patient.name}} ({{deal.valor}})', { patient: { name: 'Ana' }, deal: { valor: 5000 } }), 'Olá Ana (5000)');
  });
});
