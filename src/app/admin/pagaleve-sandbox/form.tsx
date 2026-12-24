'use client';
import { useState, type FormEvent } from 'react';

const endpoint = '/api/admin/pagaleve-sandbox';
const fields = [
  ['amount', 'Valor em centavos', 'number'],
  ['first_name', 'Nome', 'text'],
  ['last_name', 'Sobrenome', 'text'],
  ['cpf', 'CPF de teste (11 dígitos)', 'text'],
  ['phone', 'Telefone de teste', 'tel'],
  ['email', 'E-mail de teste', 'email'],
];

export default function Form() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      const { amount, ...shopper } = Object.fromEntries(new FormData(e.currentTarget));
      const reference = sessionStorage.getItem('bv.pending') || crypto.randomUUID();
      sessionStorage.setItem('bv.pending', reference);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reference, amount: Number(amount), shopper }),
      });
      if (res.status === 400) {
        setMessage('Revise os campos e use apenas dígitos no CPF.');
        return;
      }
      if (!res.ok) throw new Error();
      const { id, url } = await res.json();
      sessionStorage.setItem('bv.checkout', id);
      sessionStorage.removeItem('bv.pending');
      location.assign(url);
    } catch {
      setMessage('Confira o pedido no painel sandbox antes de tentar novamente com os mesmos dados.');
    } finally {
      setBusy(false);
    }
  }
  async function check() {
    const id = sessionStorage.getItem('bv.checkout');
    if (!id) return setMessage('Nenhum checkout nesta aba.');
    try {
      const res = await fetch(endpoint + '?id=' + encodeURIComponent(id), { cache: 'no-store' });
      if (!res.ok) throw new Error();
      const data = await res.json();
      setMessage(
        'Último checkout nesta aba • ' +
          (data.amount / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) +
          ' • ' +
          data.state,
      );
    } catch {
      setMessage('Consulta indisponível.');
    }
  }
  return (
    <main
      style={{ maxWidth: 540, margin: '32px auto', padding: 24, background: 'white', color: '#11323e' }}
    >
      <h1>Pagaleve • Homologação</h1>
      <p>Use somente dados de teste autorizados pela Pagaleve. Não insira dados de pacientes.</p>
      <button type="button" onClick={check}>
        Consultar último checkout desta aba
      </button>
      <p role="status">{message}</p>
      <form autoComplete="off" onSubmit={submit} style={{ display: 'grid', gap: 14 }}>
        {fields.map(([name, label, type]) => (
          <label key={name}>
            {label}
            <input
              name={name}
              type={type}
              required
              min={1}
              style={{ display: 'block', width: '100%', padding: 8, border: '1px solid #91a6ac' }}
            />
          </label>
        ))}
        <button disabled={busy} style={{ background: '#095e58', color: 'white', padding: 12 }}>
          Abrir checkout de teste
        </button>
      </form>
    </main>
  );
}
