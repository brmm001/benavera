'use client';
// src/components/painel/StudioBuilderClient.tsx — Construtor Low-Code/No-Code (Objetos, Campos e Registros)
import { useEffect, useState } from 'react';
import { Blocks, Plus, Trash2, Database } from 'lucide-react';

interface StudioObject {
  id: string;
  slug: string;
  name: string;
  plural_name: string;
  data_classification: string;
  records_count: number;
}

interface StudioField {
  id: string;
  object_id: string;
  field_key: string;
  label: string;
  field_type: string;
  required: boolean;
  options: string[];
}

interface StudioRecord {
  id: string;
  data: Record<string, unknown>;
  created_by: string | null;
  created_at: string;
}

export function StudioBuilderClient() {
  const [objects, setObjects] = useState<StudioObject[]>([]);
  const [fields, setFields] = useState<StudioField[]>([]);
  const [records, setRecords] = useState<StudioRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [showNewObj, setShowNewObj] = useState(false);
  const [objName, setObjName] = useState('');
  const [objClass, setObjClass] = useState('COMMERCIAL');
  const [newField, setNewField] = useState({ label: '', field_type: 'text', required: false, options: '' });
  const [recordForm, setRecordForm] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function load(targetObjectId?: string) {
    const idParam = targetObjectId ?? selectedId;
    const url = idParam ? `/api/painel/studio?objectId=${idParam}` : '/api/painel/studio';
    const res = await fetch(url, { cache: 'no-store' });
    const d = await res.json();
    if (res.ok) {
      setObjects(d.objects || []);
      setFields(d.fields || []);
      setRecords(d.records || []);
      if (!idParam && d.objects?.[0]?.id) {
        setSelectedId(d.objects[0].id);
      }
    }
  }

  useEffect(() => { load(selectedId); }, [selectedId]);

  const activeObj = objects.find((o) => o.id === selectedId);
  const activeFields = fields.filter((f) => f.object_id === selectedId);

  async function createObject(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setMsg('');
    const res = await fetch('/api/painel/studio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'object',
        name: objName,
        data_classification: objClass,
        fields: [{ label: 'Título', field_type: 'text', required: true }],
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Erro ao criar objeto.');
    else {
      setObjName('');
      setShowNewObj(false);
      setMsg(`Objeto "${d.object.name}" criado com campo inicial "Título".`);
      setSelectedId(d.object.id);
      load(d.object.id);
    }
  }

  async function addField(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setErr('');
    const opts = newField.options.split(',').map((x) => x.trim()).filter(Boolean);
    const res = await fetch('/api/painel/studio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'field',
        object_id: selectedId,
        label: newField.label,
        field_type: newField.field_type,
        required: newField.required,
        options: opts,
      }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Erro ao adicionar campo.');
    else {
      setNewField({ label: '', field_type: 'text', required: false, options: '' });
      setMsg(`Campo "${d.field.label}" adicionado.`);
      load(selectedId);
    }
  }

  async function createRecord(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setErr('');
    const res = await fetch('/api/painel/studio', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'record', object_id: selectedId, data: recordForm }),
    });
    const d = await res.json();
    if (!res.ok) setErr(d.error || 'Erro de validação.');
    else {
      setRecordForm({});
      setMsg('Registro salvo e validado com sucesso.');
      load(selectedId);
    }
  }

  async function deleteRecord(id: string) {
    const res = await fetch(`/api/painel/studio?id=${id}`, { method: 'DELETE' });
    if (res.ok) {
      setMsg('Registro movido para a lixeira recuperável (90 dias).');
      load(selectedId);
    }
  }

  return (
    <div className="bv-page">
      <div className="bv-header">
        <div>
          <h1 className="bv-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Blocks size={22} color="#4040ca" /> Benavera Studio
          </h1>
          <p className="bv-subtitle">
            Construtor low-code/no-code de objetos de dados, campos tipados e formulários validados sem escrever código.
          </p>
        </div>
        <button type="button" className="bv-btn" onClick={() => setShowNewObj((v) => !v)}>
          <Plus size={15} /> Novo objeto
        </button>
      </div>

      {msg && <div className="bv-card" style={{ marginBottom: '12px', background: '#ecfdf5', borderColor: '#a7f3d0', color: '#065f46', fontSize: '13px', fontWeight: 600 }}>{msg}</div>}
      {err && <div className="bv-card" style={{ marginBottom: '12px', background: '#fef2f2', borderColor: '#fecaca', color: '#991b1b', fontSize: '13px', fontWeight: 600 }}>{err}</div>}

      {showNewObj && (
        <form onSubmit={createObject} className="bv-card" style={{ marginBottom: '20px' }}>
          <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 800 }}>Criar novo objeto personalizado</h3>
          <div className="bv-grid bv-cols-3" style={{ alignItems: 'end' }}>
            <div>
              <label className="bv-label">Nome do objeto *</label>
              <input className="bv-input" required placeholder="Ex.: Protocolo Pós-Operatório, Equipamento…" value={objName} onChange={(e) => setObjName(e.target.value)} />
            </div>
            <div>
              <label className="bv-label">Classificação LGPD</label>
              <select className="bv-select" value={objClass} onChange={(e) => setObjClass(e.target.value)}>
                <option value="COMMERCIAL">Comercial</option>
                <option value="OPERATIONAL">Operacional</option>
                <option value="CLINICAL">Clínico (Restrito LGPD)</option>
                <option value="FINANCIAL">Financeiro (Restrito)</option>
              </select>
            </div>
            <button type="submit" className="bv-btn">Criar objeto</button>
          </div>
        </form>
      )}

      {/* Lista de objetos */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '20px' }}>
        {objects.map((o) => (
          <button
            key={o.id}
            type="button"
            className={selectedId === o.id ? 'bv-btn sm' : 'bv-btn ghost sm'}
            onClick={() => setSelectedId(o.id)}
          >
            <Database size={13} /> {o.name} ({o.records_count})
          </button>
        ))}
        {objects.length === 0 && (
          <div className="bv-card" style={{ width: '100%' }}>
            <div className="bv-empty">Nenhum objeto personalizado criado ainda. Clique em &ldquo;Novo objeto&rdquo; acima.</div>
          </div>
        )}
      </div>

      {activeObj && (
        <div className="bv-grid bv-cols-2" style={{ alignItems: 'start' }}>
          {/* Field Builder */}
          <div className="bv-card">
            <h3 style={{ margin: '0 0 10px', fontSize: '15px', fontWeight: 800 }}>
              Campos de {activeObj.name} <span className="bv-badge" style={{ marginLeft: '6px', background: '#eef2ff', color: '#4040ca' }}>{activeObj.data_classification}</span>
            </h3>
            <div style={{ display: 'grid', gap: '6px', marginBottom: '14px' }}>
              {activeFields.map((f) => (
                <div key={f.id} style={{ padding: '8px 10px', background: '#f8fafc', borderRadius: '8px', fontSize: '12.5px', display: 'flex', justifyContent: 'space-between' }}>
                  <span><strong>{f.label}</strong> <span style={{ color: '#64748b' }}>({f.field_key})</span></span>
                  <span style={{ color: '#4040ca', fontWeight: 700 }}>{f.field_type}{f.required ? ' *' : ''}</span>
                </div>
              ))}
            </div>
            <form onSubmit={addField} style={{ display: 'grid', gap: '8px', borderTop: '1px solid #f1f5f9', paddingTop: '12px' }}>
              <div className="bv-label">Adicionar campo</div>
              <input className="bv-input" required placeholder="Rótulo do campo" value={newField.label} onChange={(e) => setNewField({ ...newField, label: e.target.value })} />
              <div style={{ display: 'flex', gap: '8px' }}>
                <select className="bv-select" value={newField.field_type} onChange={(e) => setNewField({ ...newField, field_type: e.target.value })}>
                  <option value="text">Texto</option>
                  <option value="number">Número</option>
                  <option value="currency">Moeda (R$)</option>
                  <option value="date">Data</option>
                  <option value="select">Seleção (opções)</option>
                  <option value="email">E-mail</option>
                  <option value="phone">Telefone</option>
                  <option value="boolean">Sim/Não</option>
                  <option value="textarea">Texto longo</option>
                </select>
                <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px', whiteSpace: 'nowrap' }}>
                  <input type="checkbox" checked={newField.required} onChange={(e) => setNewField({ ...newField, required: e.target.checked })} /> Obrigatório
                </label>
              </div>
              {newField.field_type === 'select' && (
                <input className="bv-input" placeholder="Opções separadas por vírgula (ex.: Baixa, Média, Alta)" value={newField.options} onChange={(e) => setNewField({ ...newField, options: e.target.value })} />
              )}
              <button type="submit" className="bv-btn soft sm"><Plus size={13} /> Salvar campo</button>
            </form>
          </div>

          {/* Form Builder / Novo Registro */}
          <div className="bv-card">
            <h3 style={{ margin: '0 0 10px', fontSize: '15px', fontWeight: 800 }}>Novo registro em {activeObj.name}</h3>
            <form onSubmit={createRecord} style={{ display: 'grid', gap: '10px' }}>
              {activeFields.map((f) => (
                <div key={f.id}>
                  <label className="bv-label">{f.label}{f.required ? ' *' : ''}</label>
                  {f.field_type === 'select' ? (
                    <select className="bv-select" required={f.required} value={recordForm[f.field_key] || ''} onChange={(e) => setRecordForm({ ...recordForm, [f.field_key]: e.target.value })}>
                      <option value="">Selecione…</option>
                      {(f.options || []).map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                    </select>
                  ) : f.field_type === 'boolean' ? (
                    <select className="bv-select" value={recordForm[f.field_key] || 'false'} onChange={(e) => setRecordForm({ ...recordForm, [f.field_key]: e.target.value })}>
                      <option value="false">Não</option>
                      <option value="true">Sim</option>
                    </select>
                  ) : (
                    <input
                      className="bv-input"
                      type={f.field_type === 'number' || f.field_type === 'currency' ? 'number' : f.field_type === 'date' ? 'date' : f.field_type === 'email' ? 'email' : 'text'}
                      step={f.field_type === 'currency' ? '0.01' : undefined}
                      required={f.required}
                      value={recordForm[f.field_key] || ''}
                      onChange={(e) => setRecordForm({ ...recordForm, [f.field_key]: e.target.value })}
                    />
                  )}
                </div>
              ))}
              <button type="submit" className="bv-btn">Salvar registro</button>
            </form>
          </div>
        </div>
      )}

      {activeObj && records.length > 0 && (
        <div className="bv-card" style={{ marginTop: '20px' }}>
          <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 800 }}>Registros de {activeObj.plural_name} ({records.length})</h3>
          <div className="bv-table-wrap">
            <table className="bv-table">
              <thead>
                <tr>
                  {activeFields.map((f) => <th key={f.id}>{f.label}</th>)}
                  <th>Criado em</th>
                  <th>Ação</th>
                </tr>
              </thead>
              <tbody>
                {records.map((r) => (
                  <tr key={r.id}>
                    {activeFields.map((f) => (
                      <td key={f.id}>{String(r.data?.[f.field_key] ?? '—')}</td>
                    ))}
                    <td>{new Date(r.created_at).toLocaleDateString('pt-BR')}</td>
                    <td>
                      <button type="button" className="bv-btn danger sm" onClick={() => deleteRecord(r.id)}>
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
