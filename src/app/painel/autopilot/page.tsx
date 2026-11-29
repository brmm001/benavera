// src/app/painel/autopilot/page.tsx
import { withModuleGate } from '@/components/ModuleGate';
import { AutopilotClient } from '@/components/painel/AutopilotClient';

export const dynamic = 'force-dynamic';

export default async function BenaveraAutopilotPage() {
  const gate = await withModuleGate('benavera_autopilot');
  if (!gate.allowed) return gate.element;
  return <AutopilotClient />;
}
