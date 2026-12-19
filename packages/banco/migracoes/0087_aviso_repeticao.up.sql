-- 0087: repetições de um aviso (3ª rodada da revisão do PR 357; decisão 0011, H5). Trinta tentativas recusadas contra um
-- sócio investidor geravam trinta avisos urgentes e enterravam o que importa. Agora, para cada destinatário, vai no máximo
-- um aviso de recusa por autor e por tipo de operação a cada 10 minutos; as tentativas seguintes dentro da janela entram
-- aqui, uma linha cada, e a caixa de avisos mostra o contador ("Tentou 30 vezes desde as 14h02"). O aviso em si não muda
-- (a tabela aviso é só de inserção, 0002), e esta também: nada se altera nem se apaga (RC-17). Só adiciona.

CREATE TABLE aviso_repeticao (
  id       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aviso_id bigint NOT NULL REFERENCES aviso(id),
  em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- O que mudou nesta tentativa (ex.: a pessoa mexida e o cargo). Nunca senha, código ou CPF.
  dados    jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX aviso_repeticao_do_aviso ON aviso_repeticao (aviso_id, em);
CREATE TRIGGER aviso_repeticao_so_insercao BEFORE UPDATE OR DELETE ON aviso_repeticao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER aviso_repeticao_sem_truncate BEFORE TRUNCATE ON aviso_repeticao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
