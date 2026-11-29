'use client';
// src/components/painel/ServiceDeskClient.tsx — Caixa Unificada, Chamados, SLA, Notas Internas e Base KB
import { useEffect, useState } from 'react';
import { Headphones, Plus, Send, BookOpen, CheckCircle2 } from 'lucide-react';

interface Ticket {
  id: string;
  protocol: string;
  channel: string;
  contact_name: string;
  contact_phone: string | null;
  subject: string;
  priority: string;
  status: string;
  sla_due_at: string | null;
  csat_score: number | null;
  updated_at: string;
}

interface Message {
  id: string;
  sender_type: string;
  sender_name: string;
  body: string;
  is_internal_note: boolean;
  created_at: string;
}

interface KbArticle {
  id: string;
  title: string;
  category: string;
  content: string;
  shortcut: string | null;
}

export function ServiceDeskClient() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [kb, setKb] = useState<KbArticle[]>([]);
  const [metrics, setMetrics] = useState<{ total: number; openCount: number; slaBreached: number; avgCsat: number | null }>({ total: 0, openCount: 0, slaBreached: 0, avgCsat: null });
  const [selectedId, setSelectedId] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [newTicket, setNewTicket] = useState({ contact_name: '', contact_phone: '', channel: 'WHATSAPP', priority: 'MEDIUM', subject: '', initial_message: '' });
  const [replyText, setReplyText] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [kbForm, setKbForm] = useState({ title: '', shortcut: '', content: '' });

  async function load(tid?: string) {
    const idParam = tid ?? selectedId;
    const res = await fetch(idParam ? `/api/painel/service?ticketId=${idParam}` : '/api/painel/service', { cache: 'no-store' });
    const d = await res.json();
    if (res.ok) {
      setTickets(d.tickets || []);
      setMessages(d.messages || []);
      setKb(d.kb || []);
      if (d.metrics) setMetrics(d.metrics);
      if (!idParam && d.tickets?.[0]?.id) setSelectedId(d.tickets[0].id);
    }
  }

  useEffect(() => { load(selectedId); }, [selectedId]);

  async function createTicket(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/painel/service', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'ticket', ...newTicket }),
    });
    const d = await res.json();
    if (res.ok) {
      setShowNew(false);
      setNewTicket({ contact_name: '', contact_phone: '', channel: 'WHATSAPP', priority: 'MEDIUM', subject: '', initial_message: '' });
      setSelectedId(d.ticket.id);
      load(d.ticket.id);
    }
  }

  async function sendReply(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    const res = await fetch('/api/painel/service', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'message', ticket_id: selectedId, body: replyText, is_internal_note: isInternal }),
    });
    if (res.ok) {
      setReplyText('');
      load(selectedId);
    }
  }

  async function updateTicketStatus(status: string) {
    if (!selectedId) return;
    await fetch('/api/painel/service', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: selectedId, status }),
    });
    load(selectedId);
  }

  async function addKb(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch('/api/painel/service', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'kb', ...kbForm }),
    });
    if (res.ok) {
      setKbForm({ title: '', shortcut: '', content: '' });
      load(selectedId);
    }
  }

  const activeTicket = tickets.find((t) => t.id === selectedId);

  return (
    <div className="bv-page">
      <div className="bv-header">
        <div>
          <h1 className="bv-title" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Headphones size={22} color="#4040ca" /> Benavera Service
          </h1>
          <p className="bv-subtitle">Central de atendimento omnichannel com SLA, notas internas, respostas rápidas e Base de Conhecimento.</p>
        </div>
        <button type="button" className="bv-btn" onClick={() => setShowNew((v) => !v)}><Plus size={15} /> Novo chamado</button>
      </div>

      <div className="bv-grid bv-cols-4" style={{ marginBottom: '20px' }}>
        <div className="bv-card"><div className="bv-label">Chamados abertos</div><div style={{ fontSize: '24px', fontWeight: 800, color: '#4040ca' }}>{metrics.openCount}</div></div>
        <div className="bv-card"><div className="bv-label">Fora do SLA</div><div style={{ fontSize: '24px', fontWeight: 800, color: metrics.slaBreached > 0 ? '#dc2626' : '#059669' }}>{metrics.slaBreached}</div></div>
        <div className="bv-card"><div className="bv-label">CSAT Médio</div><div style={{ fontSize: '24px', fontWeight: 800, color: '#1c1d4c' }}>{metrics.avgCsat ? `${metrics.avgCsat}/5` : '—'}</div></div>
        <div className="bv-card"><div className="bv-label">Artigos na Base KB</div><div style={{ fontSize: '24px', fontWeight: 800, color: '#0f766e' }}>{kb.length}</div></div>
      </div>

      {showNew && (
        <form onSubmit={createTicket} className="bv-card" style={{ marginBottom: '20px', display: 'grid', gap: '10px' }}>
          <div className="bv-grid bv-cols-3">
            <div><label className="bv-label">Paciente / Contato *</label><input className="bv-input" required value={newTicket.contact_name} onChange={(e) => setNewTicket({ ...newTicket, contact_name: e.target.value })} /></div>
            <div><label className="bv-label">WhatsApp / Telefone</label><input className="bv-input" value={newTicket.contact_phone} onChange={(e) => setNewTicket({ ...newTicket, contact_phone: e.target.value })} /></div>
            <div><label className="bv-label">Canal / Prioridade</label>
              <div style={{ display: 'flex', gap: '6px' }}>
                <select className="bv-select" value={newTicket.channel} onChange={(e) => setNewTicket({ ...newTicket, channel: e.target.value })}>
                  <option value="WHATSAPP">WhatsApp</option><option value="WEB_CHAT">Chat Web</option><option value="EMAIL">E-mail</option><option value="PHONE">Telefone</option>
                </select>
                <select className="bv-select" value={newTicket.priority} onChange={(e) => setNewTicket({ ...newTicket, priority: e.target.value })}>
                  <option value="LOW">Baixa</option><option value="MEDIUM">Média</option><option value="HIGH">Alta</option><option value="URGENT">Urgente (2h)</option>
                </select>
              </div>
            </div>
          </div>
          <div><label className="bv-label">Assunto *</label><input className="bv-input" required value={newTicket.subject} onChange={(e) => setNewTicket({ ...newTicket, subject: e.target.value })} /></div>
          <div><label className="bv-label">Mensagem inicial</label><textarea className="bv-input" rows={2} value={newTicket.initial_message} onChange={(e) => setNewTicket({ ...newTicket, initial_message: e.target.value })} /></div>
          <button type="submit" className="bv-btn" style={{ width: 'fit-content' }}>Abrir chamado</button>
        </form>
      )}

      <div className="bv-grid bv-cols-2" style={{ alignItems: 'start', marginBottom: '20px' }}>
        <div className="bv-card">
          <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 800 }}>Fila de atendimento ({tickets.length})</h3>
          {tickets.length === 0 ? <div className="bv-empty">Nenhum chamado registrado.</div> : (
            <div style={{ display: 'grid', gap: '8px' }}>
              {tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedId(t.id)}
                  style={{
                    textAlign: 'left',
                    padding: '12px',
                    borderRadius: '10px',
                    border: selectedId === t.id ? '2px solid #4040ca' : '1px solid #e2e8f0',
                    background: selectedId === t.id ? '#eef2ff' : '#fff',
                    cursor: 'pointer',
                    fontFamily: 'inherit',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#64748b' }}>
                    <strong>{t.protocol} · {t.channel}</strong>
                    <span>{t.priority} · {t.status}</span>
                  </div>
                  <div style={{ fontWeight: 700, color: '#1c1d4c', marginTop: '3px' }}>{t.subject}</div>
                  <div style={{ fontSize: '12px', color: '#475569' }}>{t.contact_name}</div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="bv-card">
          {!activeTicket ? (
            <div className="bv-empty">Selecione um chamado à esquerda para responder.</div>
          ) : (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: '8px', flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 800, color: '#1c1d4c' }}>{activeTicket.subject}</div>
                  <div style={{ fontSize: '12px', color: '#64748b' }}>{activeTicket.contact_name} · SLA: {activeTicket.sla_due_at ? new Date(activeTicket.sla_due_at).toLocaleString('pt-BR') : '—'}</div>
                </div>
                <button type="button" className="bv-btn soft sm" onClick={() => updateTicketStatus('RESOLVED')}>
                  <CheckCircle2 size={13} /> Resolver
                </button>
              </div>
              <div style={{ display: 'grid', gap: '8px', maxHeight: '260px', overflowY: 'auto', marginBottom: '12px' }}>
                {messages.map((m) => (
                  <div key={m.id} style={{ padding: '10px 12px', borderRadius: '10px', background: m.is_internal_note ? '#fef3c7' : m.sender_type === 'AGENT' ? '#eef2ff' : '#f8fafc', fontSize: '13px' }}>
                    <div style={{ fontSize: '11px', fontWeight: 700, color: '#475569', marginBottom: '3px' }}>
                      {m.sender_name} {m.is_internal_note ? '(Nota interna)' : ''} · {new Date(m.created_at).toLocaleTimeString('pt-BR')}
                    </div>
                    <div>{m.body}</div>
                  </div>
                ))}
              </div>
              {kb.length > 0 && (
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                  {kb.slice(0, 4).map((a) => (
                    <button key={a.id} type="button" className="bv-btn ghost sm" onClick={() => setReplyText(a.content)}>
                      /{a.shortcut || a.title.slice(0, 14)}
                    </button>
                  ))}
                </div>
              )}
              <form onSubmit={sendReply} style={{ display: 'grid', gap: '8px' }}>
                <textarea className="bv-input" rows={2} placeholder="Escreva a resposta ao paciente ou nota interna…" value={replyText} onChange={(e) => setReplyText(e.target.value)} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label style={{ fontSize: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <input type="checkbox" checked={isInternal} onChange={(e) => setIsInternal(e.target.checked)} /> Nota interna (invisível ao paciente)
                  </label>
                  <button type="submit" className="bv-btn sm"><Send size={13} /> Enviar</button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>

      {/* Base de Conhecimento / Respostas Rápidas */}
      <form onSubmit={addKb} className="bv-card">
        <h3 style={{ margin: '0 0 10px', fontSize: '15px', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '6px' }}>
          <BookOpen size={15} color="#4040ca" /> Base de Conhecimento & Respostas Rápidas
        </h3>
        <div className="bv-grid bv-cols-3" style={{ marginBottom: '8px' }}>
          <input className="bv-input" required placeholder="Título (ex.: Como funciona o parcelamento)" value={kbForm.title} onChange={(e) => setKbForm({ ...kbForm, title: e.target.value })} />
          <input className="bv-input" placeholder="Atalho (ex.: parcelamento)" value={kbForm.shortcut} onChange={(e) => setKbForm({ ...kbForm, shortcut: e.target.value })} />
          <button type="submit" className="bv-btn soft sm"><Plus size={13} /> Salvar na Base</button>
        </div>
        <textarea className="bv-input" required rows={2} placeholder="Texto padrão reutilizável pela equipe…" value={kbForm.content} onChange={(e) => setKbForm({ ...kbForm, content: e.target.value })} />
      </form>
    </div>
  );
}
