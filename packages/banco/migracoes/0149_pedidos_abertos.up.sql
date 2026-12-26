-- 0149: a lista curta dos pedidos abertos (faxina, item 45).
--
-- Para saber quais pedidos estão abertos, o banco comparava todos os pedidos já feitos com todos os já terminados, a cada
-- poucos segundos em cada aparelho: cerca de 30 ms com 80 mil pedidos, e mais a cada mês. Agora lê esta lista, que tem só os
-- abertos. Um índice não resolve: "terminou" mora em outra tabela (pedido_fim), e índice só enxerga a própria.
--
-- Não é histórico nem verdade nova: o pedido está aberto enquanto não tem linha em pedido_fim, como sempre. A lista só diz
-- onde procurar, e quem lê continua conferindo o pedido_fim. Por isso o único erro que faria mal é FALTAR um pedido aberto, e o
-- banco não deixa:
--   - o pedido entra na lista na mesma transação em que nasce, e sai na mesma em que termina (fechado ou cancelado); se a
--     transação for desfeita, os dois voltam juntos. O pedido terminado nunca reabre (pedido_fim não muda nem se apaga);
--   - tirar da lista um pedido que ainda não terminou é recusado, a quem quer que seja; esvaziar a tabela também;
--   - ninguém grava nela direto: nem a gestão, nem o worker (recusado pelo gatilho, seja qual for a permissão da tabela).

-- Nenhum pedido nasce nem termina enquanto a lista é montada (leitura continua): quem já estava aberto entra pela carga, quem
-- vier depois, pelo gatilho.
-- Espera no máximo 5 s pela vez: com uma transação parada na frente, quem vende ficaria esperando atrás da migração. Passou
-- disso, ela falha e volta inteira, e a implantação volta para a versão anterior sem mudar nada.
SET LOCAL lock_timeout = '5s';
LOCK TABLE pedido, pedido_fim IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE pedido_aberto (
  pedido_id integer PRIMARY KEY REFERENCES pedido (id)
);
INSERT INTO pedido_aberto (pedido_id)
  SELECT p.id FROM pedido p WHERE NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id);

CREATE FUNCTION pedido_abriu() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO pedido_aberto (pedido_id) VALUES (NEW.id) ON CONFLICT (pedido_id) DO NOTHING;
  RETURN NULL;
END $$;
CREATE FUNCTION pedido_terminou() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  DELETE FROM pedido_aberto WHERE pedido_id = NEW.pedido_id;
  RETURN NULL;
END $$;
-- As funções acima rodam como o dono do banco; quem grava direto roda como ele mesmo (gestão, worker, loja, totem).
CREATE FUNCTION pedido_aberto_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR current_user <> (SELECT pg_get_userbyid(c.relowner) FROM pg_class c WHERE c.oid = TG_RELID) THEN
    RAISE EXCEPTION 'A lista de pedidos abertos só muda quando o pedido nasce ou termina.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = OLD.pedido_id) THEN
      RAISE EXCEPTION 'O pedido % ainda está aberto: não sai da lista.', OLD.pedido_id USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pedido_abriu(), pedido_terminou(), pedido_aberto_confere() FROM PUBLIC;

CREATE TRIGGER pedido_aberto_confere BEFORE INSERT OR UPDATE OR DELETE ON pedido_aberto FOR EACH ROW EXECUTE FUNCTION pedido_aberto_confere();
CREATE TRIGGER pedido_aberto_sem_truncate BEFORE TRUNCATE ON pedido_aberto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_abriu AFTER INSERT ON pedido FOR EACH ROW EXECUTE FUNCTION pedido_abriu();
CREATE TRIGGER pedido_terminou AFTER INSERT ON pedido_fim FOR EACH ROW EXECUTE FUNCTION pedido_terminou();

-- O banco já sabe, desde a primeira pergunta, que a lista é curta.
ANALYZE pedido_aberto;
