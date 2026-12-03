-- 0036: disponibilidade para venda (E12; RC-09 seção 2; decisão 0033). Só adiciona.
-- O que cada canal pode vender é CALCULADO das fichas e do estoque (L = F - B - R), nunca digitado.
-- Aqui ficam só os dois ajustes que as pessoas fazem: o botão "acabou" da produção e a margem de
-- segurança do delivery por item do estoque.

-- "Acabou": a produção marca o produto como esgotado com um toque, mesmo que o sistema mostre saldo.
-- O produto sai de todos os canais até alguém marcar "voltou". Nada se apaga: marcar e voltar são
-- registros, com autor e horário.
CREATE TABLE produto_acabou (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id integer NOT NULL REFERENCES unidade (id),
  produto_id integer NOT NULL REFERENCES produto (id),
  motivo     text CHECK (length(btrim(motivo)) BETWEEN 2 AND 200 AND motivo !~ '[[:cntrl:]]'),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE produto_acabou_fim (
  acabou_id integer PRIMARY KEY REFERENCES produto_acabou (id),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX produto_acabou_produto ON produto_acabou (unidade_id, produto_id);

-- Um "acabou" aberto por produto e unidade, garantido aqui: a trava no produto põe em fila dois
-- toques ao mesmo tempo (o segundo espera e então vê o primeiro).
CREATE FUNCTION produto_acabou_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM produto WHERE id = NEW.produto_id FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM produto_acabou a WHERE a.unidade_id = NEW.unidade_id AND a.produto_id = NEW.produto_id
             AND NOT EXISTS (SELECT 1 FROM produto_acabou_fim f WHERE f.acabou_id = a.id)) THEN
    RAISE EXCEPTION 'Este produto já está marcado como acabou.' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER produto_acabou_confere BEFORE INSERT ON produto_acabou FOR EACH ROW EXECUTE FUNCTION produto_acabou_confere();

-- Margem de segurança do delivery (RC-09: o estoque do sistema é teórico; no online, segurar uma
-- parte para não vender o que não existe). Por item do estoque, na unidade do estoque. A última
-- linha do item vale; as anteriores ficam como histórico.
CREATE TABLE estoque_margem_online (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  item_id    integer NOT NULL REFERENCES estoque_item (id),
  quantidade numeric(16, 4) NOT NULL CHECK (quantidade >= 0 AND quantidade <= 999999999),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX estoque_margem_online_item ON estoque_margem_online (item_id, id DESC);

-- Nada se apaga nem muda (RC-17).
CREATE TRIGGER produto_acabou_imutavel BEFORE UPDATE OR DELETE ON produto_acabou FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_acabou_fim_imutavel BEFORE UPDATE OR DELETE ON produto_acabou_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_margem_online_imutavel BEFORE UPDATE OR DELETE ON estoque_margem_online FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_acabou_sem_truncate BEFORE TRUNCATE ON produto_acabou FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_acabou_fim_sem_truncate BEFORE TRUNCATE ON produto_acabou_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_margem_online_sem_truncate BEFORE TRUNCATE ON estoque_margem_online FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
