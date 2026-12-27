-- Reverte a 0170 (só em desenvolvimento). A função não guarda nada a mais: os links que o totem deu ficam (pedido_acompanhe, 0158;
-- nada se apaga) e continuam abrindo pela loja até vencer.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE EXECUTE ON FUNCTION totem_acompanhe_link(text, integer, bytea, bytea) FROM erp_totem;
  END IF;
END $$;
DROP FUNCTION totem_acompanhe_link(text, integer, bytea, bytea);
