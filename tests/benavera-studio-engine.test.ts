// tests/benavera-studio-engine.test.ts
// Testes do Benavera Studio (normalização de slugs e validação dinâmica de campos/registros)

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSlug, validateStudioRecordData, type StudioFieldDefinition } from '../src/lib/studio/engine';

describe('Benavera Studio — Validação Dinâmica de Registros Personalizados', () => {
  const schema: StudioFieldDefinition[] = [
    { field_key: 'titulo', label: 'Título', field_type: 'text', required: true },
    { field_key: 'valor', label: 'Valor', field_type: 'currency', required: true },
    { field_key: 'prioridade', label: 'Prioridade', field_type: 'select', required: true, options: ['Baixa', 'Alta'] },
    { field_key: 'email', label: 'E-mail', field_type: 'email', required: false },
  ];

  it('valida tipos, obrigatoriedade e opções de select corretamente', () => {
    assert.equal(normalizeSlug('Protocolo Pós-Operatório #1'), 'protocolo_pos_operatorio_1');

    const bad = validateStudioRecordData(schema, { valor: 'abc', prioridade: 'Critica', email: 'invalido' });
    assert.equal(bad.valid, false);
    assert.equal(bad.errors.length, 4);

    const ok = validateStudioRecordData(schema, {
      titulo: 'Revisão 7 dias',
      valor: '350.5',
      prioridade: 'Alta',
      email: 'Paciente@Clinica.com.br',
    });
    assert.equal(ok.valid, true);
    assert.equal(ok.sanitized.valor, 350.5);
    assert.equal(ok.sanitized.email, 'paciente@clinica.com.br');
  });
});
