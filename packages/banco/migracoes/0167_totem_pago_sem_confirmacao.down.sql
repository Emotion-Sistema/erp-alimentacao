-- Reverte a 0167 (só em desenvolvimento). Com algum "pago visto" gravado, a reversão é RECUSADA: apagaria o fato de que o
-- provedor disse pago (RC-17). Nada do que já existia muda na ida.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM totem_pago_visto) THEN
    RAISE EXCEPTION 'A 0167 não volta: há "pago visto" do totem gravado (o histórico não se apaga).';
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE SELECT (id, nome) ON totem FROM erp_worker;
  END IF;
END $$;
DROP TABLE totem_pago_visto;
DROP FUNCTION totem_pago_visto_guardar();
