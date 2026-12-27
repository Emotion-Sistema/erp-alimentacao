-- Reverte a 0163 (só em desenvolvimento). Com algum chamado de totem ou aviso de chamado gravado, a reversão é RECUSADA:
-- apagaria histórico (RC-17).
-- Com uma transação parada na frente (uma venda aberta segura a linha da pessoa e da unidade, e tirar as chaves estrangeiras pede
-- essas tabelas só para si), desiste em 5 segundos em vez de esperar para sempre, como a 0149 e a 0152.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM totem_chamado) OR EXISTS (SELECT 1 FROM aviso WHERE tipo = 'totem.chamado') THEN
    RAISE EXCEPTION 'A 0163 não volta: há chamado de totem ou aviso de chamado (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION totem_chamado_abrir(text, text);
DROP TABLE totem_chamado;
DROP FUNCTION totem_chamado_so_encerra();
