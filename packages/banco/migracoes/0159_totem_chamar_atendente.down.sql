-- Reverte a 0159 (só em desenvolvimento). Com algum chamado de totem ou aviso de chamado gravado, a reversão é RECUSADA:
-- apagaria histórico (RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM totem_chamado) OR EXISTS (SELECT 1 FROM aviso WHERE tipo = 'totem.chamado') THEN
    RAISE EXCEPTION 'A 0159 não volta: há chamado de totem ou aviso de chamado (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION totem_chamado_abrir(text, text);
DROP TABLE totem_chamado;
DROP FUNCTION totem_chamado_so_encerra();
