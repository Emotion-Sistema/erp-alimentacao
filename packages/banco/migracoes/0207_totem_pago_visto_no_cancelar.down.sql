-- Reverte a 0207: tira a função do pago visto do cancelar do totem. Nenhuma tabela muda.
SET LOCAL lock_timeout = '5s';
DROP FUNCTION totem_cobranca_pago_visto(text, integer);
