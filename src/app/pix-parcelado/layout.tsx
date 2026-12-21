import { ClinicLayoutShell } from '@/components/ClinicLayoutShell';

export default async function PixParceladoLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <ClinicLayoutShell>{children}</ClinicLayoutShell>;
}
