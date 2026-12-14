// app/api/applications/[id]/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getSession, isBenaveraStaff } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import { maskCpfCnpj } from '@/lib/financing-fields';
import {
  deriveUploaderLabel,
  getStage2DocTypeLabel,
  normalizeStage2DocType,
} from '@/lib/stage2-documents';
import { resolveStage2OfferFromApp } from '@/lib/stage2-offer';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const { id } = await params;
  const trimmedId = (id || '').trim();
  if (!trimmedId) {
    return NextResponse.json({ error: 'Não encontrado.' }, { status: 404 });
  }

  try {
    const isUuid = UUID_RE.test(trimmedId);
    const rows = isUuid
      ? await sql`
          SELECT a.*,
            p.nome as patient_nome, p.cpf as patient_cpf, p.data_nascimento as patient_nasc,
            p.sexo as patient_sexo, p.estado_civil as patient_estado_civil,
            p.nacionalidade as patient_nacionalidade, p.naturalidade as patient_naturalidade,
            p.alfabetizado as patient_alfabetizado, p.telefone as patient_telefone,
            p.celular as patient_celular, p.email as patient_email,
            p.nome_mae as patient_nome_mae, p.nome_pai as patient_nome_pai,
            p.rg_numero as patient_rg_numero, p.rg_orgao_emissor as patient_rg_orgao_emissor,
            p.rg_data_emissao as patient_rg_data_emissao, p.rg_estado as patient_rg_estado,
            p.beneficio_matricula as patient_beneficio_matricula,
            p.referencias as patient_referencias,
            p.cep as patient_cep, p.logradouro as patient_logradouro, p.numero as patient_numero,
            p.complemento as patient_complemento, p.bairro as patient_bairro,
            p.cidade as patient_cidade, p.estado as patient_estado,
            p.renda_mensal as patient_renda, p.profissao as patient_profissao, p.vinculo as patient_vinculo,
            c.nome_fantasia as clinic_nome, c.cnpj as clinic_cnpj,
            c.telefone as clinic_telefone, c.whatsapp as clinic_whatsapp, c.email as clinic_email,
            c.cidade as clinic_cidade, c.estado as clinic_estado,
            u.name as creator_name, u.email as creator_email,
            analyst.name as analyst_name
          FROM applications a
          LEFT JOIN patients p ON p.id = a.patient_id
          LEFT JOIN clinics c ON c.id = a.clinic_id
          LEFT JOIN users u ON u.id = a.created_by_user_id
          LEFT JOIN users analyst ON analyst.id = a.assigned_analyst_id
          WHERE a.id = ${trimmedId}::uuid
        `
      : await sql`
          SELECT a.*,
            p.nome as patient_nome, p.cpf as patient_cpf, p.data_nascimento as patient_nasc,
            p.sexo as patient_sexo, p.estado_civil as patient_estado_civil,
            p.nacionalidade as patient_nacionalidade, p.naturalidade as patient_naturalidade,
            p.alfabetizado as patient_alfabetizado, p.telefone as patient_telefone,
            p.celular as patient_celular, p.email as patient_email,
            p.nome_mae as patient_nome_mae, p.nome_pai as patient_nome_pai,
            p.rg_numero as patient_rg_numero, p.rg_orgao_emissor as patient_rg_orgao_emissor,
            p.rg_data_emissao as patient_rg_data_emissao, p.rg_estado as patient_rg_estado,
            p.beneficio_matricula as patient_beneficio_matricula,
            p.referencias as patient_referencias,
            p.cep as patient_cep, p.logradouro as patient_logradouro, p.numero as patient_numero,
            p.complemento as patient_complemento, p.bairro as patient_bairro,
            p.cidade as patient_cidade, p.estado as patient_estado,
            p.renda_mensal as patient_renda, p.profissao as patient_profissao, p.vinculo as patient_vinculo,
            c.nome_fantasia as clinic_nome, c.cnpj as clinic_cnpj,
            c.telefone as clinic_telefone, c.whatsapp as clinic_whatsapp, c.email as clinic_email,
            c.cidade as clinic_cidade, c.estado as clinic_estado,
            u.name as creator_name, u.email as creator_email,
            analyst.name as analyst_name
          FROM applications a
          LEFT JOIN patients p ON p.id = a.patient_id
          LEFT JOIN clinics c ON c.id = a.clinic_id
          LEFT JOIN users u ON u.id = a.created_by_user_id
          LEFT JOIN users analyst ON analyst.id = a.assigned_analyst_id
          WHERE a.protocol = ${trimmedId}
          LIMIT 1
        `;

    if (!rows[0]) return NextResponse.json({ error: 'Não encontrado.' }, { status: 404 });

    const app = rows[0];
    const applicationId = String(app.id);

    // Multi-tenant: clínica só pode ver suas próprias solicitações
    const staff = isBenaveraStaff(session.role);
    if (!staff && String(app.clinic_id) !== session.clinicId) {
      return NextResponse.json({ error: 'Acesso negado.' }, { status: 403 });
    }

    // Buscar consentimento LGPD registrado (coluna accepted_at)
    const [consentRows, proposals, events, attempts, documents] = await Promise.all([
      sql`
        SELECT consent_version, ip_address, accepted_at
        FROM consent_records
        WHERE application_id = ${applicationId}::uuid
        ORDER BY accepted_at DESC
        LIMIT 1
      `,
      sql`
        SELECT pr.*, fp.nome as partner_nome, fp.api_slug as partner_api_slug
        FROM proposals pr
        LEFT JOIN financial_partners fp ON fp.id = pr.partner_id
        WHERE pr.application_id = ${applicationId}::uuid AND pr.ativa = true
        ORDER BY pr.created_at ASC
      `,
      sql`
        SELECT * FROM event_logs
        WHERE application_id = ${applicationId}::uuid
        ORDER BY created_at ASC
      `,
      sql`
        SELECT fa.*, fp.nome as partner_nome, fp.api_slug as partner_api_slug
        FROM funding_attempts fa
        LEFT JOIN financial_partners fp ON fp.id = fa.partner_id
        WHERE fa.application_id = ${applicationId}::uuid
        ORDER BY fa.submitted_at ASC
      `,
      sql`
        SELECT d.id, d.application_id, d.nome, d.tipo, d.tamanho, d.mime_type,
               d.status, d.notas, d.uploaded_by, d.created_at,
               u.name AS uploader_name, u.role::text AS uploader_role
        FROM documents d
        LEFT JOIN users u ON u.id = d.uploaded_by
        WHERE d.application_id = ${applicationId}::uuid
        ORDER BY d.created_at DESC
      `,
    ]);

    // Mascarar CPF/CNPJ para visualização padrão da clínica, preservando valor editável quando Etapa 2 está aberta
    if (!staff && app.patient_cpf) {
      const rawDoc = String(app.patient_cpf);
      if (String(app.stage2_status || '') === 'PENDING') {
        app.patient_cpf_editable = rawDoc;
      }
      app.patient_cpf = maskCpfCnpj(rawDoc);
    }
    if (!staff && app.stage2_data && typeof app.stage2_data === 'object' && String(app.stage2_status || '') !== 'PENDING') {
      const s2 = app.stage2_data as Record<string, unknown>;
      if (s2.cpfCnpj) {
        app.stage2_data = { ...s2, cpfCnpj: maskCpfCnpj(s2.cpfCnpj) };
      }
    }

    const safeProposals = staff
      ? proposals
      : proposals.map((pr: any) => ({
          ...pr,
          partner_id: null,
          partner_nome: 'Benavera',
          partner_api_slug: null,
        }));

    const safeEvents = staff
      ? events
      : events
          .filter((evt: any) => {
            const name = String(evt.event || '').toLowerCase();
            if (name.includes('konsiga') || name.includes('parcelex') || name.includes('presenca') || name.includes('soma')) return false;
            const metaPartner = String((evt.metadata as any)?.partner || '').toLowerCase();
            if (metaPartner === 'konsiga' || metaPartner === 'parcelex' || metaPartner === 'presenca' || metaPartner === 'soma') return false;
            return true;
          })
          .map((evt: any) => ({
            ...evt,
            metadata: null,
          }));

    const safeAttempts = staff ? attempts : [];

    const safeDocuments = documents.map((d: any) => {
      const uploader = deriveUploaderLabel(d);
      const docId = String(d.id);
      return {
        id: docId,
        application_id: applicationId,
        nome: String(d.nome || 'documento'),
        tipo: normalizeStage2DocType(d.tipo),
        tipo_label: getStage2DocTypeLabel(d.tipo),
        tamanho: Number(d.tamanho || 0),
        mime_type: String(d.mime_type || 'application/octet-stream'),
        status: String(d.status || 'UPLOADED'),
        notas: d.notas ? String(d.notas) : null,
        uploaded_by_label: uploader.label,
        uploaded_by_client: uploader.isClient,
        view_url: `/api/applications/${applicationId}/documents/${docId}`,
        download_url: `/api/applications/${applicationId}/documents/${docId}?download=1`,
        created_at: String(d.created_at),
      };
    });

    const resolvedStage2Offer = resolveStage2OfferFromApp(app.stage2_offer, safeProposals);

    return NextResponse.json(
      {
        application: app,
        stage2Offer: resolvedStage2Offer,
        proposals: safeProposals,
        events: safeEvents,
        attempts: safeAttempts,
        documents: safeDocuments,
        consent: consentRows[0] || null,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    console.error('[Application GET by ID]', err);
    return NextResponse.json({ error: 'Erro ao buscar solicitação.' }, { status: 500 });
  }
}
