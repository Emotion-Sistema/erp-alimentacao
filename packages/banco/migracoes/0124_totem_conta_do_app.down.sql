-- Reverte a 0124 (só em desenvolvimento). Com algum código de QR gerado ou alguma conexão registrada, a reversão é RECUSADA:
-- apagaria histórico (RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM totem_conta_codigo) OR EXISTS (SELECT 1 FROM totem_conta_conexao) THEN
    RAISE EXCEPTION 'A 0124 não volta: há código do QR da conta ou conexão de conta ao totem registrada (o histórico não se apaga).';
  END IF;
END $$;

DROP TRIGGER totem_conta_ao_revogar ON totem;
DROP FUNCTION totem_conta_ao_revogar();
DROP FUNCTION totem_conta_sair_celular(text);
DROP FUNCTION totem_conta_do_celular(text);
DROP FUNCTION totem_conta_conectar(text, text, uuid);
DROP FUNCTION totem_conta_previa(text, text);
DROP FUNCTION totem_conta_confirmar(text);
DROP FUNCTION totem_conta_encerrar(text, text);
DROP FUNCTION totem_conta_situacao(text, bigint);
DROP FUNCTION totem_conta_codigo_novo(text, bytea);
DROP FUNCTION totem_conta_arrumar(integer, timestamptz);
DROP FUNCTION totem_conta_sessao(text);
DROP TABLE totem_conta_conexao;
DROP TABLE totem_conta_codigo;
DROP FUNCTION totem_conta_conexao_guardar();
DROP FUNCTION totem_conta_codigo_guardar();
DROP TRIGGER totem_conta_ref_nao_muda ON totem;
DROP FUNCTION totem_conta_ref_nao_muda();
ALTER TABLE totem DROP CONSTRAINT totem_ref_unica;
ALTER TABLE totem DROP COLUMN ref;
