'use client';
// src/app/atendente/senha/page.tsx
// Página de troca de senha autenticada na Área do Atendente

import ChangePasswordCard from '@/components/auth/ChangePasswordCard';

export default function AtendenteSenhaPage() {
  return (
    <div style={{ padding: '32px 40px', maxWidth: '860px', margin: '0 auto', fontFamily: 'inherit' }}>
      <div style={{ marginBottom: '24px' }}>
        <h1 style={{ fontSize: '24px', fontWeight: 800, color: '#0f172a', margin: '0 0 6px' }}>
          Minha Senha
        </h1>
        <p style={{ fontSize: '14px', color: '#64748b', margin: 0 }}>
          Atualize sua senha de acesso à Área do Atendente Benavera.
        </p>
      </div>
      <ChangePasswordCard accentColor="#059669" />
    </div>
  );
}
