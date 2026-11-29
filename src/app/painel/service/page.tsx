// src/app/painel/service/page.tsx
import { withModuleGate } from '@/components/ModuleGate';
import { ServiceDeskClient } from '@/components/painel/ServiceDeskClient';

export const dynamic = 'force-dynamic';

export default async function BenaveraServicePage() {
  const gate = await withModuleGate('benavera_service');
  if (!gate.allowed) return gate.element;
  return <ServiceDeskClient />;
}
