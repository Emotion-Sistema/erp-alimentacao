-- Reverte a 0121 (só em desenvolvimento). Com alguma batida gravada, episódio "sem sinal" ou alerta de sinal do totem, a
-- reversão é RECUSADA: apagaria histórico (RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM totem_conexao) OR EXISTS (SELECT 1 FROM totem_sem_sinal) OR EXISTS (SELECT 1 FROM totem_sem_sinal_lembrete)
     OR EXISTS (SELECT 1 FROM aviso WHERE tipo IN ('totem.sem_sinal', 'totem.voltou')) THEN
    RAISE EXCEPTION 'A 0121 não volta: há batida de totem, episódio sem sinal ou alerta de sinal do totem (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION totem_sinal_vigiar();
DROP FUNCTION totem_sinal_vigiar_em(timestamptz);
DROP FUNCTION totem_batimento(text);
DROP TABLE totem_sem_sinal_lembrete;
DROP TABLE totem_sem_sinal;
DROP TABLE totem_conexao;
DROP FUNCTION totem_sem_sinal_so_encerra();
DROP FUNCTION totem_conexao_so_avanca();
