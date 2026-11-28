// src/lib/flow/engine.ts
// BENAVERA FLOW — Motor Proprietário de Automações Visuais (Seção 9)
// - Validação estrutural de grafo (DAG / anti-loop / anti-SSRF)
// - Interpolação segura de variáveis {{campo.subcampo}}
// - Execução passo a passo com modo DRY_RUN (simulação) e LIVE
// - Compilador Linguagem Natural -> Fluxo Visual Editável e Testável

import { validateExternalUrlSyntax } from '../core/security';

export type FlowTriggerType =
  | 'budget_created'
  | 'budget_no_response'
  | 'deal_stage_changed'
  | 'application_approved'
  | 'ticket_created'
  | 'manual'
  | 'webhook'
  | 'schedule';

export type FlowNodeType =
  | 'trigger'
  | 'condition'
  | 'wait'
  | 'send_message'
  | 'create_task'
  | 'update_record'
  | 'offer_financing'
  | 'human_approval'
  | 'http_request'
  | 'ai_classify';

export interface FlowNode {
  id: string;
  type: FlowNodeType;
  label: string;
  config: Record<string, unknown>;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  branch?: 'true' | 'false' | 'default';
}

export interface FlowGraph {
  name: string;
  description: string;
  triggerType: FlowTriggerType;
  nodes: FlowNode[];
  edges: FlowEdge[];
}

export interface FlowStepResult {
  stepNumber: number;
  nodeId: string;
  nodeType: FlowNodeType;
  label: string;
  status: 'EXECUTED' | 'SIMULATED' | 'SKIPPED' | 'WAITING_APPROVAL' | 'FAILED';
  branchTaken?: 'true' | 'false' | 'default';
  output: Record<string, unknown>;
  error?: string;
}

export interface FlowExecutionReport {
  status: 'COMPLETED' | 'WAITING_APPROVAL' | 'FAILED';
  mode: 'DRY_RUN' | 'LIVE';
  steps: FlowStepResult[];
  error?: string;
}

export interface FlowValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateFlowGraph(nodes: FlowNode[], edges: FlowEdge[]): FlowValidationResult {
  const errors: string[] = [];
  if (!Array.isArray(nodes) || nodes.length === 0) {
    return { valid: false, errors: ['O fluxo precisa ter ao menos um bloco de gatilho.'] };
  }
  if (nodes.length > 60) {
    errors.push('O fluxo excede o limite de 60 blocos por definição.');
  }

  const ids = new Set<string>();
  let triggerCount = 0;
  for (const n of nodes) {
    if (!n.id || ids.has(n.id)) errors.push(`ID de bloco duplicado ou inválido: ${n.id}`);
    ids.add(n.id);
    if (n.type === 'trigger') triggerCount++;
    if (n.type === 'http_request') {
      const url = String(n.config?.url || '');
      const check = validateExternalUrlSyntax(url);
      if (!check.safe) {
        errors.push(`Bloco HTTP "${n.label}": ${check.error}`);
      }
    }
  }

  if (triggerCount !== 1) {
    errors.push('O fluxo deve conter exatamente 1 bloco de gatilho inicial.');
  }

  for (const e of edges) {
    if (!ids.has(e.source) || !ids.has(e.target)) {
      errors.push(`Conexão inválida (${e.source} -> ${e.target}): bloco inexistente.`);
    }
    if (e.source === e.target) {
      errors.push(`Auto-loop detectado no bloco ${e.source}.`);
    }
  }

  return { valid: errors.length === 0, errors };
}

function getPathValue(obj: Record<string, unknown>, path: string): unknown {
  const keys = path.trim().split('.');
  let current: unknown = obj;
  for (const k of keys) {
    if (current && typeof current === 'object' && k in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[k];
    } else {
      return undefined;
    }
  }
  return current;
}

/** Interpola placeholders {{patient.name}} de forma segura (sem eval). */
export function interpolateTemplate(template: string, context: Record<string, unknown>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key: string) => {
    const val = getPathValue(context, key);
    if (val === undefined || val === null) return '';
    return String(val);
  });
}

export function evaluateConditionNode(
  config: Record<string, unknown>,
  context: Record<string, unknown>
): boolean {
  const field = String(config.field || '');
  const operator = String(config.operator || 'equals');
  const expected = config.value;
  const actual = getPathValue(context, field);

  switch (operator) {
    case 'equals':
      return String(actual ?? '').toLowerCase() === String(expected ?? '').toLowerCase();
    case 'not_equals':
      return String(actual ?? '').toLowerCase() !== String(expected ?? '').toLowerCase();
    case 'contains':
      return String(actual ?? '').toLowerCase().includes(String(expected ?? '').toLowerCase());
    case 'gt':
      return Number(actual) > Number(expected);
    case 'gte':
      return Number(actual) >= Number(expected);
    case 'lt':
      return Number(actual) < Number(expected);
    case 'lte':
      return Number(actual) <= Number(expected);
    case 'exists':
      return actual !== undefined && actual !== null && String(actual).trim() !== '';
    default:
      return false;
  }
}

export interface FlowRuntimeHandlers {
  onCreateTask?: (task: { title: string; dueInDays: number; assignee: string }) => Promise<Record<string, unknown>>;
  onRecordMessageIntent?: (msg: { channel: string; message: string; to: string }) => Promise<Record<string, unknown>>;
}

/**
 * Executa o grafo de automação com proteção de limite de passos (anti-loop infinito),
 * suporte a ramificação condicional, aprovação humana e simulação DRY_RUN.
 */
export async function executeFlowGraph(params: {
  nodes: FlowNode[];
  edges: FlowEdge[];
  payload: Record<string, unknown>;
  mode: 'DRY_RUN' | 'LIVE';
  maxSteps?: number;
  handlers?: FlowRuntimeHandlers;
}): Promise<FlowExecutionReport> {
  const validation = validateFlowGraph(params.nodes, params.edges);
  if (!validation.valid) {
    return {
      status: 'FAILED',
      mode: params.mode,
      steps: [],
      error: validation.errors.join(' '),
    };
  }

  const maxSteps = Math.min(100, Math.max(1, params.maxSteps ?? 50));
  const nodeMap = new Map(params.nodes.map((n) => [n.id, n]));
  const triggerNode = params.nodes.find((n) => n.type === 'trigger');
  if (!triggerNode) {
    return { status: 'FAILED', mode: params.mode, steps: [], error: 'Gatilho não encontrado.' };
  }

  const steps: FlowStepResult[] = [];
  const context: Record<string, unknown> = { ...params.payload };
  let currentNode: FlowNode | undefined = triggerNode;
  let stepNumber = 0;

  while (currentNode) {
    stepNumber++;
    if (stepNumber > maxSteps) {
      return {
        status: 'FAILED',
        mode: params.mode,
        steps,
        error: `Limite máximo de ${maxSteps} passos excedido (proteção anti-loop).`,
      };
    }

    let branchTaken: 'true' | 'false' | 'default' = 'default';
    let output: Record<string, unknown> = {};
    let status: FlowStepResult['status'] = params.mode === 'DRY_RUN' ? 'SIMULATED' : 'EXECUTED';

    if (currentNode.type === 'trigger') {
      output = { triggerType: currentNode.config.triggerType || 'manual', payloadKeys: Object.keys(params.payload) };
    } else if (currentNode.type === 'condition') {
      const result = evaluateConditionNode(currentNode.config, context);
      branchTaken = result ? 'true' : 'false';
      output = { field: currentNode.config.field, operator: currentNode.config.operator, result };
    } else if (currentNode.type === 'wait') {
      const hours = Math.max(1, Number(currentNode.config.hours) || 24);
      output = { waitHours: hours, note: params.mode === 'DRY_RUN' ? 'Espera simulada imediatamente.' : 'Agendamento registrado na fila.' };
    } else if (currentNode.type === 'send_message' || currentNode.type === 'offer_financing') {
      const channel = String(currentNode.config.channel || 'whatsapp');
      const template = String(currentNode.config.message || '');
      const rendered = interpolateTemplate(template, context);
      const to = interpolateTemplate(String(currentNode.config.to || '{{patient.phone}}'), context);
      output = {
        channel,
        to,
        renderedMessage: rendered,
        includesFinancingOptions: currentNode.type === 'offer_financing',
      };
      if (params.mode === 'LIVE' && params.handlers?.onRecordMessageIntent) {
        const res = await params.handlers.onRecordMessageIntent({ channel, message: rendered, to });
        output = { ...output, ...res };
      }
    } else if (currentNode.type === 'create_task') {
      const title = interpolateTemplate(String(currentNode.config.title || 'Follow-up com paciente'), context);
      const assignee = String(currentNode.config.assignee || 'Recepção');
      const dueInDays = Math.max(0, Number(currentNode.config.dueInDays) || 1);
      output = { title, assignee, dueInDays };
      if (params.mode === 'LIVE' && params.handlers?.onCreateTask) {
        const res = await params.handlers.onCreateTask({ title, dueInDays, assignee });
        output = { ...output, ...res };
      }
    } else if (currentNode.type === 'human_approval') {
      status = 'WAITING_APPROVAL';
      output = { approverRole: String(currentNode.config.approverRole || 'CLINIC_ADMIN'), reason: String(currentNode.config.reason || 'Aprovação obrigatória antes de prosseguir.') };
      steps.push({ stepNumber, nodeId: currentNode.id, nodeType: currentNode.type, label: currentNode.label, status, output });
      return { status: 'WAITING_APPROVAL', mode: params.mode, steps };
    } else if (currentNode.type === 'http_request') {
      const url = interpolateTemplate(String(currentNode.config.url || ''), context);
      const urlCheck = validateExternalUrlSyntax(url);
      if (!urlCheck.safe) {
        steps.push({
          stepNumber,
          nodeId: currentNode.id,
          nodeType: currentNode.type,
          label: currentNode.label,
          status: 'FAILED',
          output: { url },
          error: urlCheck.error,
        });
        return { status: 'FAILED', mode: params.mode, steps, error: urlCheck.error };
      }
      output = { url: urlCheck.normalizedUrl, method: String(currentNode.config.method || 'POST'), simulated: params.mode === 'DRY_RUN' };
    } else {
      output = { config: currentNode.config };
    }

    steps.push({
      stepNumber,
      nodeId: currentNode.id,
      nodeType: currentNode.type,
      label: currentNode.label,
      status,
      branchTaken,
      output,
    });

    // Próxima aresta
    const nextEdge =
      params.edges.find((e) => e.source === currentNode!.id && e.branch === branchTaken) ||
      params.edges.find((e) => e.source === currentNode!.id && (!e.branch || e.branch === 'default'));

    currentNode = nextEdge ? nodeMap.get(nextEdge.target) : undefined;
  }

  return { status: 'COMPLETED', mode: params.mode, steps };
}

/**
 * Compilador determinístico Linguagem Natural -> Grafo Visual Benavera Flow (Seção 9).
 * Interpreta descrições operacionais em português e produz um fluxo editável e validado.
 */
export function compileNaturalLanguageToFlow(prompt: string): FlowGraph {
  const clean = prompt.trim();
  const lower = clean.toLowerCase();

  // Detectar horas / dias de espera mencionados
  const hoursMatch = lower.match(/(\d+)\s*h(?:oras?)?/);
  const daysMatch = lower.match(/(\d+|cinco|tres|três|dois|sete)\s*dias?/);
  const wordToNum: Record<string, number> = { dois: 2, tres: 3, três: 3, cinco: 5, sete: 7 };
  const firstWaitHours = hoursMatch ? Number(hoursMatch[1]) : 48;
  const secondWaitDays = daysMatch
    ? (wordToNum[daysMatch[1]] ?? (Number(daysMatch[1]) || 5))
    : 5;

  const isBudgetFlow = lower.includes('orçamento') || lower.includes('orcamento') || lower.includes('proposta');
  const mentionsFinancing = lower.includes('financ') || lower.includes('parcela') || lower.includes('dinheiro') || lower.includes('valor');
  const mentionsTask = lower.includes('tarefa') || lower.includes('recepcionista') || lower.includes('lembrete') || lower.includes('equipe');
  const mentionsApproval = lower.includes('aprovação') || lower.includes('aprovacao') || lower.includes('gerente') || lower.includes('desconto');

  const triggerType: FlowTriggerType = isBudgetFlow
    ? 'budget_no_response'
    : lower.includes('chamado') || lower.includes('ticket')
      ? 'ticket_created'
      : 'deal_stage_changed';

  const nodes: FlowNode[] = [
    {
      id: 'n1',
      type: 'trigger',
      label: isBudgetFlow ? 'Gatilho: Orçamento enviado ao paciente' : 'Gatilho: Evento comercial na clínica',
      config: { triggerType },
    },
    {
      id: 'n2',
      type: 'wait',
      label: `Aguardar ${firstWaitHours}h sem resposta`,
      config: { hours: firstWaitHours },
    },
    {
      id: 'n3',
      type: 'send_message',
      label: 'Enviar mensagem personalizada de acompanhamento',
      config: {
        channel: 'whatsapp',
        to: '{{patient.phone}}',
        message: 'Olá {{patient.name}}! Passando para saber se ficou alguma dúvida sobre o orçamento de {{deal.procedimento}}. Posso ajudar a encontrar a melhor condição para você?',
      },
    },
  ];

  const edges: FlowEdge[] = [
    { id: 'e1', source: 'n1', target: 'n2', branch: 'default' },
    { id: 'e2', source: 'n2', target: 'n3', branch: 'default' },
  ];

  let lastId = 'n3';

  if (mentionsFinancing) {
    nodes.push({
      id: 'n4',
      type: 'condition',
      label: 'Motivo informado é financeiro?',
      config: { field: 'deal.objection', operator: 'equals', value: 'financeiro' },
    });
    nodes.push({
      id: 'n5',
      type: 'offer_financing',
      label: 'Apresentar opções de financiamento autorizadas',
      config: {
        channel: 'whatsapp',
        to: '{{patient.phone}}',
        message: 'Olá {{patient.name}}! Conseguimos simular parcelamento via Benavera para o seu {{deal.procedimento}} (sujeito à análise de crédito dos parceiros). Deseja receber o link de simulação?',
      },
    });
    edges.push({ id: 'e3', source: lastId, target: 'n4', branch: 'default' });
    edges.push({ id: 'e4', source: 'n4', target: 'n5', branch: 'true' });

    if (mentionsTask) {
      nodes.push({
        id: 'n6',
        type: 'wait',
        label: `Aguardar ${secondWaitDays} dias sem resposta`,
        config: { hours: secondWaitDays * 24 },
      });
      nodes.push({
        id: 'n7',
        type: 'create_task',
        label: 'Criar tarefa para recepcionista / consultora',
        config: {
          title: 'Contato ativo: recuperar orçamento de {{patient.name}} ({{deal.procedimento}})',
          assignee: 'Recepção',
          dueInDays: 1,
        },
      });
      edges.push({ id: 'e5', source: 'n4', target: 'n6', branch: 'false' });
      edges.push({ id: 'e6', source: 'n6', target: 'n7', branch: 'default' });
    }
    lastId = 'n5';
  } else if (mentionsTask) {
    nodes.push({
      id: 'n4',
      type: 'create_task',
      label: 'Criar tarefa para equipe',
      config: {
        title: 'Acompanhar {{patient.name}} — {{deal.procedimento}}',
        assignee: 'Recepção',
        dueInDays: 1,
      },
    });
    edges.push({ id: 'e3', source: lastId, target: 'n4', branch: 'default' });
    lastId = 'n4';
  }

  if (mentionsApproval) {
    const apId = `n${nodes.length + 1}`;
    nodes.push({
      id: apId,
      type: 'human_approval',
      label: 'Solicitar aprovação humana antes de condição especial',
      config: { approverRole: 'CLINIC_ADMIN', reason: 'Validação de desconto ou condição comercial.' },
    });
    edges.push({ id: `e${edges.length + 1}`, source: lastId, target: apId, branch: 'default' });
  }

  return {
    name: clean.length > 60 ? `${clean.slice(0, 57)}…` : clean || 'Automação de Recuperação Clínica',
    description: `Fluxo gerado a partir de linguagem natural: "${clean.slice(0, 240)}"`,
    triggerType,
    nodes,
    edges,
  };
}

export const CLINIC_FLOW_TEMPLATES: FlowGraph[] = [
  compileNaturalLanguageToFlow(
    'Quando um paciente receber um orçamento e não responder em 48 horas, envie uma mensagem personalizada. Caso o motivo seja financeiro, apresente as opções de financiamento autorizadas. Se não responder em cinco dias, crie uma tarefa para a recepcionista.'
  ),
  {
    name: 'Boas-vindas e agendamento de avaliação',
    description: 'Recepciona novos leads da clínica e gera tarefa de confirmação de agenda.',
    triggerType: 'deal_stage_changed',
    nodes: [
      { id: 't1', type: 'trigger', label: 'Novo paciente cadastrado no CRM', config: { triggerType: 'deal_stage_changed' } },
      {
        id: 't2',
        type: 'send_message',
        label: 'Enviar boas-vindas com horários',
        config: {
          channel: 'whatsapp',
          to: '{{patient.phone}}',
          message: 'Olá {{patient.name}}! Recebemos seu interesse em {{deal.procedimento}}. Qual o melhor horário para agendarmos sua avaliação?',
        },
      },
      {
        id: 't3',
        type: 'create_task',
        label: 'Confirmar presença na avaliação',
        config: { title: 'Confirmar avaliação de {{patient.name}}', assignee: 'Recepção', dueInDays: 1 },
      },
    ],
    edges: [
      { id: 'te1', source: 't1', target: 't2', branch: 'default' },
      { id: 'te2', source: 't2', target: 't3', branch: 'default' },
    ],
  },
];
