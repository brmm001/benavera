// src/app/painel/flow/page.tsx
import { withModuleGate } from '@/components/ModuleGate';
import { FlowBuilderClient } from '@/components/painel/FlowBuilderClient';

export const dynamic = 'force-dynamic';

export default async function BenaveraFlowPage() {
  const gate = await withModuleGate('benavera_flow');
  if (!gate.allowed) return gate.element;
  return <FlowBuilderClient />;
}
