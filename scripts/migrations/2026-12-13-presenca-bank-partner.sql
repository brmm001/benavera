-- Migration: Cadastro do parceiro financeiro Presença Bank (api_slug = 'presenca')
-- Integração pronta para ativação após configurar PRESENCA_API_KEY na Vercel.

INSERT INTO financial_partners (
  nome,
  nome_legal,
  api_slug,
  modo,
  ativo,
  integration_active,
  prioridade,
  ticket_minimo,
  ticket_maximo,
  prazo_maximo,
  comissao_benavera_percent
)
SELECT
  'Presença Bank',
  'Presença Bank',
  'presenca',
  'API'::partner_mode,
  true,
  false,
  15,
  300.00,
  80000.00,
  60,
  0.0200
WHERE NOT EXISTS (
  SELECT 1 FROM financial_partners WHERE api_slug = 'presenca'
);
