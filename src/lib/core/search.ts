// src/lib/core/search.ts
// Busca Global Multi-Entidade rigorosamente isolada por clinic_id (Benavera Core)

import { sql } from '../benavera-db';

export interface GlobalSearchHit {
  entityType: 'patient' | 'application' | 'crm_deal' | 'digital_proposal' | 'service_ticket' | 'studio_record';
  id: string;
  title: string;
  subtitle: string;
  href: string;
  badge?: string;
}

export async function runTenantGlobalSearch(clinicId: string, rawQuery: string): Promise<GlobalSearchHit[]> {
  const q = rawQuery.trim();
  if (q.length < 2) return [];
  const wild = `%${q}%`;

  const [patients, apps, deals, proposals, tickets] = await Promise.all([
    sql`
      SELECT id, nome, celular, email
      FROM patients
      WHERE clinic_id = ${clinicId}::uuid
        AND (nome ILIKE ${wild} OR email ILIKE ${wild} OR celular ILIKE ${wild})
      ORDER BY created_at DESC
      LIMIT 6
    `.catch(() => []),
    sql`
      SELECT a.id, a.protocol, a.procedimento, a.valor_financiado, a.status::text AS status, p.nome AS patient_nome
      FROM applications a
      LEFT JOIN patients p ON p.id = a.patient_id
      WHERE a.clinic_id = ${clinicId}::uuid
        AND (a.protocol ILIKE ${wild} OR a.procedimento ILIKE ${wild} OR p.nome ILIKE ${wild})
      ORDER BY a.created_at DESC
      LIMIT 6
    `.catch(() => []),
    sql`
      SELECT id, patient_name, procedimento, valor, stage
      FROM clinic_crm_deals
      WHERE clinic_id = ${clinicId}::uuid
        AND (patient_name ILIKE ${wild} OR procedimento ILIKE ${wild} OR notas ILIKE ${wild})
      ORDER BY updated_at DESC
      LIMIT 6
    `.catch(() => []),
    sql`
      SELECT id, token, patient_name, total, status
      FROM clinic_digital_proposals
      WHERE clinic_id = ${clinicId}::uuid
        AND (patient_name ILIKE ${wild} OR patient_phone ILIKE ${wild})
      ORDER BY created_at DESC
      LIMIT 6
    `.catch(() => []),
    sql`
      SELECT id, protocol, contact_name, subject, status
      FROM service_tickets
      WHERE clinic_id = ${clinicId}::uuid
        AND (protocol ILIKE ${wild} OR contact_name ILIKE ${wild} OR subject ILIKE ${wild})
      ORDER BY updated_at DESC
      LIMIT 6
    `.catch(() => []),
  ]);

  const hits: GlobalSearchHit[] = [];

  for (const p of patients) {
    hits.push({
      entityType: 'patient',
      id: String(p.id),
      title: String(p.nome),
      subtitle: [p.celular, p.email].filter(Boolean).join(' · ') || 'Paciente',
      href: '/pacientes',
      badge: 'Paciente',
    });
  }

  for (const a of apps) {
    hits.push({
      entityType: 'application',
      id: String(a.id),
      title: `${String(a.protocol)} — ${String(a.patient_nome || 'Paciente')}`,
      subtitle: `${String(a.procedimento || 'Financiamento')} · R$ ${Number(a.valor_financiado || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      href: `/financiamentos/${String(a.id)}`,
      badge: String(a.status),
    });
  }

  for (const d of deals) {
    hits.push({
      entityType: 'crm_deal',
      id: String(d.id),
      title: String(d.patient_name),
      subtitle: `${String(d.procedimento || 'Oportunidade CRM')} · R$ ${Number(d.valor || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      href: '/painel/crm',
      badge: String(d.stage),
    });
  }

  for (const dp of proposals) {
    hits.push({
      entityType: 'digital_proposal',
      id: String(dp.id),
      title: `Orçamento: ${String(dp.patient_name)}`,
      subtitle: `R$ ${Number(dp.total || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`,
      href: `/orcamento/${String(dp.token)}`,
      badge: String(dp.status),
    });
  }

  for (const t of tickets) {
    hits.push({
      entityType: 'service_ticket',
      id: String(t.id),
      title: `${String(t.protocol)} — ${String(t.subject)}`,
      subtitle: String(t.contact_name),
      href: '/painel/service',
      badge: String(t.status),
    });
  }

  return hits;
}
