-- 2026-12-02: Restringe o plano gratuito aos módulos essenciais (financiamentos e repasses)
-- Mantém todos os módulos avançados (CRM, IA, Flow, Studio, Search, Service, Autopilot, etc.) nos planos pagos.

UPDATE saas_plans
SET
  name = 'Plano Gratuito',
  description = 'Plano gratuito essencial para enviar e acompanhar financiamentos, repasses e pacientes.',
  module_ids = ARRAY['central_propostas', 'central_repasses'],
  updated_at = NOW()
WHERE is_free = TRUE
  AND archived = FALSE;
