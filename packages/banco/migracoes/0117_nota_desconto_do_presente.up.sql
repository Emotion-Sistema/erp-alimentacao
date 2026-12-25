-- 0117: o desconto do Clube da loja online e o do presente na nota fiscal, NO ITEM (decisão 0048, H10, revista em 25/12/2026
-- com a resposta do contador ao responsável: "O desconto do Clube e o prêmio trocado por pontos aparecem na nota fiscal como
-- desconto no item? Sim!"). A nota é montada pelo worker (papel erp_worker).
-- 1. clube_presente_item_do_pedido: o worker não lê nada dos presentes (migração 0107: clube_presente_uso fica fora dele).
--    Para o desconto do presente ir no item em que o banco o pôs, esta função devolve só o item e o desconto do uso do pedido
--    (nada da conta, do presente nem de quem usou). Só leitura.
-- 2. loja_pedido_clube_item: os itens do pedido online que entraram no desconto do Clube, gravados PELO BANCO no "Pagar" (na
--    mesma transação, quando o pedido online nasce com o desconto do Clube): a categoria ativa e da versão gravada, o prêmio
--    fora (a mesma regra do desconto). Assim a nota não depende da categoria de AGORA do produto (revisão do PR 428, MÉDIO 1:
--    trocar a categoria depois mudava o item do desconto na nota emitida de novo e dava o falso "paga de novo com outra
--    venda"). Só de inserção (RC-17), só pelo gatilho. Pedido de antes da 0117 não tem linha: a nota reparte o desconto pelos
--    itens pagos, sem olhar a categoria (caixa-conta.ts).
-- Reversível (0117 down) só sem linha em loja_pedido_clube_item (os registros não se apagam, RC-17).

CREATE FUNCTION clube_presente_item_do_pedido(p_pedido integer) RETURNS TABLE (pedido_item_id integer, desconto_centavos integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT u.pedido_item_id, u.desconto_centavos
  FROM clube_presente_uso u JOIN loja_pedido o ON o.id = u.loja_pedido_id
  WHERE o.pedido_id = p_pedido
  ORDER BY u.id
$$;
REVOKE ALL ON FUNCTION clube_presente_item_do_pedido(integer) FROM PUBLIC;
COMMENT ON FUNCTION clube_presente_item_do_pedido(integer) IS 'Nota fiscal (0048, H10): o item e o desconto do presente do Clube no pedido online, para o desconto ir no item.';

CREATE TABLE loja_pedido_clube_item (
  pedido_item_id integer PRIMARY KEY REFERENCES pedido_item (id),
  loja_pedido_id integer NOT NULL REFERENCES loja_pedido (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX loja_pedido_clube_item_pedido ON loja_pedido_clube_item (loja_pedido_id);
CREATE TRIGGER loja_pedido_clube_item_imutavel BEFORE UPDATE OR DELETE ON loja_pedido_clube_item FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_pedido_clube_item_sem_truncate BEFORE TRUNCATE ON loja_pedido_clube_item FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
COMMENT ON TABLE loja_pedido_clube_item IS 'Nota fiscal (0048, H10): os itens do pedido online que entraram no desconto do Clube, gravados pelo banco no Pagar.';

-- Quem barra a gestão, o worker e a loja é a PERMISSÃO (o REVOKE abaixo e em papeis-regras.ts): eles não gravam nesta tabela.
-- A marca erp.loja_pedido_clube_item (ligada só dentro do gatilho) é só uma trava contra engano de quem tem permissão (o dono
-- das tabelas, o superusuário, uma manutenção): ela não protege contra eles, que podem ligar a marca na própria sessão.
CREATE FUNCTION loja_pedido_clube_item_so_pelo_pedido() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_setting('erp.loja_pedido_clube_item', true) IS DISTINCT FROM 'sim' THEN
    RAISE EXCEPTION 'Os itens do Clube do pedido online só são gravados pelo banco, quando o pedido nasce.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_clube_item_so_pelo_pedido() FROM PUBLIC;
CREATE TRIGGER loja_pedido_clube_item_so_pelo_pedido BEFORE INSERT ON loja_pedido_clube_item FOR EACH ROW EXECUTE FUNCTION loja_pedido_clube_item_so_pelo_pedido();

-- O pedido online nasce com o desconto do Clube: grava os itens que participam (a mesma base do gatilho
-- loja_pedido_confere_desconto_clube da 0090, sem os itens de prêmio, como o desconto da loja calcula).
CREATE FUNCTION loja_pedido_grava_clube_item() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v record;
BEGIN
  IF NEW.desconto_tipo IS DISTINCT FROM 'clube' THEN
    RETURN NULL;
  END IF;
  SELECT * INTO v FROM clube_regras_versao x WHERE x.id = NEW.clube_versao_id;
  PERFORM set_config('erp.loja_pedido_clube_item', 'sim', true);
  INSERT INTO loja_pedido_clube_item (pedido_item_id, loja_pedido_id)
  SELECT i.id, NEW.id
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto p ON p.id = i.produto_id JOIN categoria c ON c.id = p.categoria_id
  WHERE r.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND c.ativo AND (v.todas_as_categorias OR c.id = ANY (v.categorias))
    AND NOT EXISTS (SELECT 1 FROM clube_resgate_item ri WHERE ri.pedido_item_id = i.id)
  ORDER BY i.id;
  PERFORM set_config('erp.loja_pedido_clube_item', '', true);
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_grava_clube_item() FROM PUBLIC;
CREATE TRIGGER loja_pedido_grava_clube_item AFTER INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_grava_clube_item();

-- Permissões: a gestão e o worker só leem (a nota); ninguém grava direto; a loja não lê.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION clube_presente_item_do_pedido(integer) TO erp_app;
    GRANT SELECT ON loja_pedido_clube_item TO erp_app;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON loja_pedido_clube_item FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION clube_presente_item_do_pedido(integer) TO erp_worker;
    GRANT SELECT ON loja_pedido_clube_item TO erp_worker;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON loja_pedido_clube_item FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON loja_pedido_clube_item FROM erp_loja;
  END IF;
END $$;
