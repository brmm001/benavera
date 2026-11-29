// src/app/painel/search/page.tsx
import { withModuleGate } from '@/components/ModuleGate';
import { SearchSeoClient } from '@/components/painel/SearchSeoClient';

export const dynamic = 'force-dynamic';

export default async function BenaveraSearchPage() {
  const gate = await withModuleGate('benavera_search');
  if (!gate.allowed) return gate.element;
  return <SearchSeoClient />;
}
