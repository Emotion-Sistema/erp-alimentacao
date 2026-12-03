-- Desfaz a 0037 (DESTRUTIVA). Apaga o nome para chamar, a taxa gravada nos pedidos, a configuração
-- da taxa e a ligação das cópias do envio por partes. NÃO rodar em produção depois que houver uso.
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
     OR NEW.cliente IS DISTINCT FROM OLD.cliente OR OLD.removido_em IS NOT NULL THEN
    RAISE EXCEPTION 'Item do pedido: só dá para tirar ou mudar quantidade, escolhas e observação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE pedido_item DROP COLUMN IF EXISTS veio_de;
DROP TABLE IF EXISTS pedido_servico_config;
ALTER TABLE pedido DROP CONSTRAINT IF EXISTS pedido_nome_sem_mesa;
ALTER TABLE pedido DROP COLUMN IF EXISTS servico_porcento;
ALTER TABLE pedido DROP COLUMN IF EXISTS nome;
