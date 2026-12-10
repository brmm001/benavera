// app/api/patients/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { sql } from '@/lib/benavera-db';
import {
  formatCep,
  formatCpfCnpj,
  formatPhoneBR,
  isValidCpfCnpjLength,
  maskCpfCnpj,
  normalizeDateInput,
  validateStage1BasicPayload,
  validateStage2FinancingPayload,
} from '@/lib/financing-fields';

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const search = searchParams.get('search') || '';
  const id = searchParams.get('id') || '';
  const clinicId = session.clinicId;

  if (!clinicId) return NextResponse.json({ patients: [] });

  try {
    let rows;
    if (id) {
      rows = await sql`
        SELECT
          id, nome, cpf, data_nascimento, sexo, estado_civil, nacionalidade, naturalidade,
          alfabetizado, telefone, celular, email, nome_mae, nome_pai,
          rg_numero, rg_orgao_emissor, rg_data_emissao, rg_estado, beneficio_matricula,
          cep, logradouro, numero, complemento, bairro, cidade, estado,
          renda_mensal, profissao, vinculo, referencias
        FROM patients
        WHERE clinic_id = ${clinicId} AND id = ${id}
        LIMIT 1
      `;
    } else if (search) {
      const q = `%${search}%`;
      rows = await sql`
        SELECT
          id, nome, cpf, data_nascimento, sexo, estado_civil, nacionalidade, naturalidade,
          alfabetizado, telefone, celular, email, nome_mae, nome_pai,
          rg_numero, rg_orgao_emissor, rg_data_emissao, rg_estado, beneficio_matricula,
          cep, logradouro, numero, complemento, bairro, cidade, estado,
          renda_mensal, profissao, vinculo, referencias
        FROM patients
        WHERE clinic_id = ${clinicId}
          AND (nome ILIKE ${q} OR cpf ILIKE ${q} OR celular ILIKE ${q})
        ORDER BY nome ASC LIMIT 20
      `;
    } else {
      rows = await sql`
        SELECT
          id, nome, cpf, data_nascimento, sexo, estado_civil, nacionalidade, naturalidade,
          alfabetizado, telefone, celular, email, nome_mae, nome_pai,
          rg_numero, rg_orgao_emissor, rg_data_emissao, rg_estado, beneficio_matricula,
          cep, logradouro, numero, complemento, bairro, cidade, estado,
          renda_mensal, profissao, vinculo, referencias
        FROM patients WHERE clinic_id = ${clinicId}
        ORDER BY nome ASC LIMIT 50
      `;
    }

    const patients = rows.map(p => ({
      ...p,
      cpf_masked: maskCpfCnpj(p.cpf),
    }));

    return NextResponse.json({ patients }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[Patients GET]', err);
    return NextResponse.json({ error: 'Erro ao buscar pacientes.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Não autenticado.' }, { status: 401 });

  const allowedRoles = ['CLINIC_ADMIN', 'CLINIC_ATTENDANT', 'BENAVERA_ADMIN'];
  if (!allowedRoles.includes(session.role)) {
    return NextResponse.json({ error: 'Sem permissão.' }, { status: 403 });
  }

  const clinicId = session.clinicId;
  if (!clinicId) return NextResponse.json({ error: 'Clínica não identificada.' }, { status: 400 });

  try {
    const body = await request.json();

    // Fluxo da Etapa 1 (Modalidade + dados iniciais de contato + endereço residencial)
    if (body.stage1Basic) {
      const validation = validateStage1BasicPayload(body);
      if (!validation.ok) {
        return NextResponse.json(
          { error: validation.errors[0], errors: validation.errors },
          { status: 400 }
        );
      }
      const d = validation.data;

      const existing = body.patientId
        ? await sql`SELECT id FROM patients WHERE clinic_id = ${clinicId} AND id = ${String(body.patientId)}::uuid LIMIT 1`
        : await sql`SELECT id FROM patients WHERE clinic_id = ${clinicId} AND cpf = ${d.cpfCnpj} LIMIT 1`;

      if (existing[0]) {
        const pid = String(existing[0].id);
        await sql`
          UPDATE patients
          SET
            cpf = ${d.cpfCnpj},
            nome = ${d.nome},
            data_nascimento = ${d.dataNascimento}::date,
            celular = ${d.celular},
            email = ${d.email},
            cep = ${d.cep},
            logradouro = ${d.logradouro},
            numero = ${d.numero},
            bairro = ${d.bairro},
            complemento = ${d.complemento || null},
            cidade = ${d.cidade},
            estado = ${d.estado},
            updated_at = NOW()
          WHERE id = ${pid}::uuid AND clinic_id = ${clinicId}
        `;
        return NextResponse.json({ id: pid, existing: true });
      }

      const rows = await sql`
        INSERT INTO patients (
          clinic_id, nome, cpf, data_nascimento, celular, email,
          cep, logradouro, numero, bairro, complemento, cidade, estado
        ) VALUES (
          ${clinicId}, ${d.nome}, ${d.cpfCnpj}, ${d.dataNascimento}::date, ${d.celular}, ${d.email},
          ${d.cep}, ${d.logradouro}, ${d.numero}, ${d.bairro}, ${d.complemento || null}, ${d.cidade}, ${d.estado}
        )
        RETURNING id
      `;
      return NextResponse.json({ id: String(rows[0].id), existing: false }, { status: 201 });
    }

    // Fluxo completo do formulário de financiamento (retrocompatível)
    if (body.fullValidation) {
      const validation = validateStage2FinancingPayload(body);
      if (!validation.ok) {
        return NextResponse.json(
          { error: validation.errors[0], errors: validation.errors },
          { status: 400 }
        );
      }
      const d = validation.data;
      const referenciasJson = JSON.stringify(d.referencias);

      // Se veio patientId da própria clínica ou já existe mesmo CPF/CNPJ na clínica, atualiza todos os campos
      const existing = body.patientId
        ? await sql`SELECT id FROM patients WHERE clinic_id = ${clinicId} AND id = ${String(body.patientId)}::uuid LIMIT 1`
        : await sql`SELECT id FROM patients WHERE clinic_id = ${clinicId} AND cpf = ${d.cpfCnpj} LIMIT 1`;

      if (existing[0]) {
        const pid = String(existing[0].id);
        await sql`
          UPDATE patients
          SET
            cpf = ${d.cpfCnpj},
            nome = ${d.nome},
            data_nascimento = ${d.dataNascimento}::date,
            sexo = ${d.sexo},
            estado_civil = ${d.estadoCivil || null},
            nacionalidade = ${d.nacionalidade},
            naturalidade = ${d.naturalidade},
            alfabetizado = ${d.alfabetizado},
            telefone = ${d.telefone || null},
            celular = ${d.celular},
            email = ${d.email},
            nome_mae = ${d.nomeMae},
            nome_pai = ${d.nomePai || null},
            rg_numero = ${d.rgNumero},
            rg_orgao_emissor = ${d.rgOrgaoEmissor},
            rg_data_emissao = ${d.rgDataEmissao}::date,
            rg_estado = ${d.rgEstado},
            beneficio_matricula = ${d.beneficioMatricula},
            cep = ${d.cep},
            logradouro = ${d.logradouro},
            numero = ${d.numero},
            bairro = ${d.bairro},
            complemento = ${d.complemento || null},
            cidade = ${d.cidade},
            estado = ${d.estado},
            referencias = ${referenciasJson}::jsonb,
            updated_at = NOW()
          WHERE id = ${pid}::uuid AND clinic_id = ${clinicId}
        `;
        return NextResponse.json({ id: pid, existing: true });
      }

      const rows = await sql`
        INSERT INTO patients (
          clinic_id, nome, cpf, data_nascimento, sexo, estado_civil,
          nacionalidade, naturalidade, alfabetizado, telefone, celular, email,
          nome_mae, nome_pai, rg_numero, rg_orgao_emissor, rg_data_emissao, rg_estado,
          beneficio_matricula, cep, logradouro, numero, bairro, complemento,
          cidade, estado, referencias
        ) VALUES (
          ${clinicId}, ${d.nome}, ${d.cpfCnpj}, ${d.dataNascimento}::date, ${d.sexo}, ${d.estadoCivil || null},
          ${d.nacionalidade}, ${d.naturalidade}, ${d.alfabetizado}, ${d.telefone || null}, ${d.celular}, ${d.email},
          ${d.nomeMae}, ${d.nomePai || null}, ${d.rgNumero}, ${d.rgOrgaoEmissor}, ${d.rgDataEmissao}::date, ${d.rgEstado},
          ${d.beneficioMatricula}, ${d.cep}, ${d.logradouro}, ${d.numero}, ${d.bairro}, ${d.complemento || null},
          ${d.cidade}, ${d.estado}, ${referenciasJson}::jsonb
        )
        RETURNING id
      `;
      return NextResponse.json({ id: String(rows[0].id), existing: false }, { status: 201 });
    }

    // Fluxo simples retrocompatível (cadastro rápido em /pacientes)
    const { nome, cpf, dataNascimento, celular, email } = body;
    if (!nome || !cpf) {
      return NextResponse.json({ error: 'Nome e CPF/CNPJ são obrigatórios.' }, { status: 400 });
    }

    const formattedDoc = formatCpfCnpj(String(cpf));
    if (!isValidCpfCnpjLength(formattedDoc)) {
      return NextResponse.json({ error: 'Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.' }, { status: 400 });
    }

    const existing = await sql`
      SELECT id FROM patients WHERE clinic_id = ${clinicId} AND cpf = ${formattedDoc}
    `;

    if (existing[0]) {
      return NextResponse.json({ id: String(existing[0].id), existing: true });
    }

    const dob = normalizeDateInput(dataNascimento) || null;
    const rows = await sql`
      INSERT INTO patients (
        clinic_id, nome, cpf, data_nascimento, celular, email,
        cep, logradouro, numero, bairro, complemento, cidade, estado
      ) VALUES (
        ${clinicId}, ${String(nome).trim()}, ${formattedDoc}, ${dob}::date,
        ${celular ? formatPhoneBR(String(celular)) : null}, ${email ? String(email).trim().toLowerCase() : null},
        ${body.cep ? formatCep(String(body.cep)) : null},
        ${body.logradouro ? String(body.logradouro).trim() : null},
        ${body.numero ? String(body.numero).trim() : null},
        ${body.bairro ? String(body.bairro).trim() : null},
        ${body.complemento ? String(body.complemento).trim() : null},
        ${body.cidade ? String(body.cidade).trim() : null},
        ${body.estado ? String(body.estado).trim().toUpperCase().slice(0, 2) : null}
      )
      RETURNING id
    `;

    return NextResponse.json({ id: String(rows[0].id), existing: false }, { status: 201 });
  } catch (err) {
    console.error('[Patients POST]', err);
    return NextResponse.json({ error: 'Erro ao cadastrar paciente.' }, { status: 500 });
  }
}
