-- Migration: Cadastro do parceiro financeiro Soma BP2 (api_slug = 'soma')
-- Integração pronta para ativação após configurar SOMA_CLIENT_ID e SOMA_CLIENT_SECRET na Vercel.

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
  'Soma BP2',
  'Soma BP2',
  'soma',
  'API'::partner_mode,
  true,
  false,
  12,
  300.00,
  80000.00,
  60,
  0.0200
WHERE NOT EXISTS (
  SELECT 1 FROM financial_partners WHERE api_slug = 'soma'
);
