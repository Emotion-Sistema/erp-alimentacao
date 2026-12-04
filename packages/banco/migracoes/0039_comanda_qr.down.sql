-- DESTRUTIVA: apaga as sessões e os QR das mesas. Só volta se nenhum item foi marcado pelo celular.
DROP TABLE limite_publico;
CREATE OR REPLACE FUNCTION pedido_item_trava() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM pedido_rodada WHERE id = NEW.rodada_id AND estado <> 'enviada' FOR SHARE) THEN
      RAISE EXCEPTION 'A rodada já foi enviada: comece outra.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada WHERE id = OLD.rodada_id AND estado = 'enviada' FOR SHARE) THEN
    RAISE EXCEPTION 'O item já foi enviado para a produção e não muda.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.rodada_id <> OLD.rodada_id OR NEW.produto_id <> OLD.produto_id OR NEW.lancado_por <> OLD.lancado_por
     OR NEW.lancado_em <> OLD.lancado_em OR NEW.origem <> OLD.origem OR NEW.chave IS DISTINCT FROM OLD.chave
     OR NEW.cliente IS DISTINCT FROM OLD.cliente OR NEW.veio_de IS DISTINCT FROM OLD.veio_de OR OLD.removido_em IS NOT NULL THEN
    RAISE EXCEPTION 'Item do pedido: só dá para tirar ou mudar quantidade, escolhas e observação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
DROP INDEX pedido_item_sessao;
ALTER TABLE pedido_item DROP CONSTRAINT pedido_item_removido;
ALTER TABLE pedido_item ADD CONSTRAINT pedido_item_removido CHECK ((removido_por IS NULL) = (removido_em IS NULL));
ALTER TABLE pedido_item DROP CONSTRAINT pedido_item_tirado_pelo_dono;
ALTER TABLE pedido_item DROP CONSTRAINT pedido_item_quem_lancou;
ALTER TABLE pedido_item ALTER COLUMN lancado_por SET NOT NULL;
ALTER TABLE pedido_item DROP COLUMN removido_sessao;
ALTER TABLE pedido_item DROP COLUMN sessao_id;
DROP TABLE mesa_sessao_evento;
DROP TABLE mesa_sessao;
DROP TABLE mesa_qr;
