import { notFound } from 'next/navigation';
import { getJwtSession } from '@/lib/auth';
import { sandboxConfig } from '@/lib/pix-parcelado/direct-sandbox';
import Form from './form';

export default async function SandboxPage() {
  if (!sandboxConfig() || (await getJwtSession())?.role !== 'BENAVERA_ADMIN') notFound();
  return <Form />;
}
