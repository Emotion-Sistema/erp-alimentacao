-- 0034: cancelar item já enviado para a produção (E11 parte 3b; RC-01 "cancelamento antes e depois
-- do preparo"; decisão 0031). Só adiciona (o CHECK do tipo de movimento passa a aceitar mais um).
-- Nada do pedido se apaga (RC-17): o cancelamento é um registro novo. Se quem cancela confirma que o
-- material ainda serve, o que a venda baixou volta ao estoque num movimento 'devolucao', no lote e na
-- área de onde saiu; se não serve, o estoque fica como está (é perda física, separada do estorno
-- financeiro, que é do caixa).

ALTER TABLE estoque_movimento DROP CONSTRAINT estoque_movimento_tipo_check;
ALTER TABLE estoque_movimento ADD CONSTRAINT estoque_movimento_tipo_check CHECK (tipo IN (
  'entrada', 'saldo_inicial', 'transferencia', 'perda', 'bloqueio', 'desbloqueio', 'consumo',
  'producao', 'ajuste', 'custo', 'estorno',
  'devolucao')) NOT VALID;  -- cancelamento de venda: o que a venda baixou volta (material ainda serve)
-- Confere as linhas antigas sem segurar escrita na tabela durante a conferência.
ALTER TABLE estoque_movimento VALIDATE CONSTRAINT estoque_movimento_tipo_check;

CREATE TABLE pedido_item_cancelamento (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_item_id integer NOT NULL REFERENCES pedido_item (id),
  quantidade     integer NOT NULL CHECK (quantidade BETWEEN 1 AND 99),
  material_serve boolean NOT NULL,
  motivo         text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  -- Devolução ao estoque (só quando o material serve e havia o que devolver).
  movimento_id   bigint UNIQUE REFERENCES estoque_movimento (id),
  chave          text NOT NULL UNIQUE CHECK (length(chave) BETWEEN 8 AND 100 AND chave !~ '[[:cntrl:]]'),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (movimento_id IS NULL OR material_serve)
);
CREATE INDEX pedido_item_cancelamento_item ON pedido_item_cancelamento (pedido_item_id);

-- Só item de rodada já enviada (o rascunho sai com "tirar item") e nunca mais do que foi pedido.
CREATE FUNCTION pedido_cancelamento_confere() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  pedido integer;
  ja     integer;
BEGIN
  -- Trava a linha do item: dois cancelamentos do mesmo item somam em fila, mesmo fora do sistema.
  SELECT i.quantidade INTO pedido FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
    WHERE i.id = NEW.pedido_item_id AND r.estado = 'enviada' AND i.removido_em IS NULL FOR UPDATE OF i;
  IF pedido IS NULL THEN
    RAISE EXCEPTION 'Só se cancela item já enviado para a produção.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(quantidade), 0) INTO ja FROM pedido_item_cancelamento WHERE pedido_item_id = NEW.pedido_item_id;
  IF ja + NEW.quantidade > pedido THEN
    RAISE EXCEPTION 'Cancelamento maior do que o pedido.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_item_cancelamento_confere BEFORE INSERT ON pedido_item_cancelamento
  FOR EACH ROW EXECUTE FUNCTION pedido_cancelamento_confere();
CREATE TRIGGER pedido_item_cancelamento_imutavel BEFORE UPDATE OR DELETE ON pedido_item_cancelamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_item_cancelamento_sem_truncate BEFORE TRUNCATE ON pedido_item_cancelamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
