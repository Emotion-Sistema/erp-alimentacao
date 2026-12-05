-- E17 parte 3 (RC-20 §5b; decisão 0038): dividir a conta entre quem paga. Só adiciona; só por inserção
-- (RC-17): cada divisão é uma versão nova (vale a última). Os centavos de cada parte são calculados na
-- hora pela regra (resto um centavo por vez para os primeiros da lista), então a soma das partes é
-- sempre o valor do item e a soma das contas é o total da mesa.

CREATE TABLE pedido_divisao (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id integer NOT NULL REFERENCES pedido (id),
  chave     text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  por       integer NOT NULL REFERENCES usuario (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_divisao_pedido ON pedido_divisao (pedido_id, id DESC);

-- Uma regra por item (ou uma para a conta inteira, item nulo): quem paga e como divide.
--   iguais: em partes iguais (pesos nulos);
--   porcento: pesos em centésimos de por cento, somando 10000 (100%);
--   valor: pesos em centavos, somando o valor do item quando a divisão foi gravada.
CREATE TABLE pedido_divisao_regra (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  divisao_id     integer NOT NULL REFERENCES pedido_divisao (id),
  pedido_item_id integer REFERENCES pedido_item (id),
  modo           text NOT NULL CHECK (modo IN ('iguais', 'porcento', 'valor')),
  pagadores      text[] NOT NULL CHECK (cardinality(pagadores) BETWEEN 1 AND 30),
  pesos          integer[],
  CONSTRAINT pedido_divisao_regra_pesos CHECK (
    (modo = 'iguais' AND pesos IS NULL)
    OR (modo <> 'iguais' AND pesos IS NOT NULL AND cardinality(pesos) = cardinality(pagadores) AND 0 <= ALL (pesos))),
  CONSTRAINT pedido_divisao_regra_conta CHECK (pedido_item_id IS NOT NULL OR modo = 'iguais')
);
CREATE UNIQUE INDEX pedido_divisao_regra_item ON pedido_divisao_regra (divisao_id, coalesce(pedido_item_id, 0));

-- Regra de ouro conferida pelo banco: pagadores sem repetir e sem nome vazio; porcentagens somam 100%;
-- no modo valor, a soma é o
-- valor do item agora (preço gravado × quantidade que vale); o item é do mesmo pedido da divisão.
CREATE FUNCTION pedido_divisao_regra_confere() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE valor integer; ped integer;
BEGIN
  IF (SELECT count(DISTINCT lower(btrim(p))) FROM unnest(NEW.pagadores) p) <> cardinality(NEW.pagadores)
     OR EXISTS (SELECT 1 FROM unnest(NEW.pagadores) p WHERE length(btrim(p)) NOT BETWEEN 1 AND 40 OR p ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'Divisão com quem paga repetido ou sem nome.';
  END IF;
  IF NEW.modo = 'porcento' AND (SELECT sum(x) FROM unnest(NEW.pesos) x) IS DISTINCT FROM 10000 THEN
    RAISE EXCEPTION 'As porcentagens não somam 100%%.';
  END IF;
  IF NEW.pedido_item_id IS NOT NULL THEN
    SELECT r.pedido_id, i.unitario_centavos * (i.quantidade - coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id), 0))
      INTO ped, valor
      FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE i.id = NEW.pedido_item_id;
    IF ped IS DISTINCT FROM (SELECT d.pedido_id FROM pedido_divisao d WHERE d.id = NEW.divisao_id) THEN
      RAISE EXCEPTION 'Item de outro pedido.';
    END IF;
    IF NEW.modo = 'valor' AND (SELECT sum(x) FROM unnest(NEW.pesos) x) IS DISTINCT FROM valor THEN
      RAISE EXCEPTION 'A soma das partes não fecha o valor do item.';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_divisao_regra_confere BEFORE INSERT ON pedido_divisao_regra FOR EACH ROW EXECUTE FUNCTION pedido_divisao_regra_confere();

CREATE TRIGGER pedido_divisao_imutavel BEFORE UPDATE OR DELETE ON pedido_divisao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_divisao_sem_truncate BEFORE TRUNCATE ON pedido_divisao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_divisao_regra_imutavel BEFORE UPDATE OR DELETE ON pedido_divisao_regra FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_divisao_regra_sem_truncate BEFORE TRUNCATE ON pedido_divisao_regra FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O pagamento pode dizer de quem é a parte paga (conta dividida). Nulo: da mesa.
ALTER TABLE pedido_pagamento ADD COLUMN pagador text CHECK (length(btrim(pagador)) BETWEEN 1 AND 40 AND pagador !~ '[[:cntrl:]]');
