-- Reverte a 0160 (só em desenvolvimento). A função só lê: nada a guardar. Tira a permissão do papel do totem e a função.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE EXECUTE ON FUNCTION totem_conta_ultimo_pedido(text) FROM erp_totem;
  END IF;
END $$;
DROP FUNCTION totem_conta_ultimo_pedido(text);
DROP FUNCTION totem_repetir_itens(integer);
