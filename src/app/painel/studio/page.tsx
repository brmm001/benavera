// src/app/painel/studio/page.tsx
import { withModuleGate } from '@/components/ModuleGate';
import { StudioBuilderClient } from '@/components/painel/StudioBuilderClient';

export const dynamic = 'force-dynamic';

export default async function BenaveraStudioPage() {
  const gate = await withModuleGate('benavera_studio');
  if (!gate.allowed) return gate.element;
  return <StudioBuilderClient />;
}
