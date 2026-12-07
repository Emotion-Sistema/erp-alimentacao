-- 0057: central de alertas (decisão 0042, layout novo da gestão, parte 3). Só adiciona.
-- Cada vez que a pessoa resolve um aviso na central (botão "Resolver" ou deslizar) ou desfaz logo depois
-- ("Desfazer"), entra uma linha aqui, com quem e quando. Nada é apagado nem mudado (RC-17): a situação de
-- agora é a última linha da pessoa para aquele aviso. A data antiga de aviso_destino.resolvido_em continua
-- (só anda para a frente, migração 0004): é a primeira vez que a pessoa resolveu.
-- Os alertas de dinheiro e de autorização não passam por aqui: saem da lista quando a ação é feita
-- (conferir o fechamento, recontar o envelope, responder a autorização), e o domínio recusa o "Resolver".
CREATE TABLE aviso_resolucao (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  aviso_id   bigint  NOT NULL,
  usuario_id integer NOT NULL,
  -- true: resolveu; false: desfez a resolução.
  resolvido  boolean NOT NULL,
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Só resolve o que chegou à pessoa (a mesma linha de quem recebeu).
  FOREIGN KEY (aviso_id, usuario_id) REFERENCES aviso_destino (aviso_id, usuario_id)
);
CREATE INDEX aviso_resolucao_pessoa ON aviso_resolucao (usuario_id, aviso_id, id DESC);

CREATE TRIGGER aviso_resolucao_so_insercao
  BEFORE UPDATE OR DELETE ON aviso_resolucao
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER aviso_resolucao_sem_truncate
  BEFORE TRUNCATE ON aviso_resolucao
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
