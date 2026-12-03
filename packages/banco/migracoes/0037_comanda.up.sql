-- 0037: comanda no aparelho do atendente (E13 parte 1; decisão 0034; RC-20). Só adiciona.
-- Nome para chamar no balcão e na retirada; taxa de serviço gravada no pedido (a casa hoje não cobra,
-- mas pode ligar); item que ficou "para depois" quando a rodada foi enviada por partes.

-- Nome para chamar o cliente (balcão e retirada). Mesa não usa: a mesa já diz quem é.
ALTER TABLE pedido ADD COLUMN nome text
  CHECK (length(btrim(nome)) BETWEEN 1 AND 40 AND nome !~ '[[:cntrl:]]');
ALTER TABLE pedido ADD CONSTRAINT pedido_nome_sem_mesa CHECK (nome IS NULL OR tipo <> 'mesa');

-- Taxa de serviço que valia quando o pedido foi aberto (porcentagem inteira; 0 = sem serviço).
ALTER TABLE pedido ADD COLUMN servico_porcento smallint NOT NULL DEFAULT 0
  CHECK (servico_porcento BETWEEN 0 AND 20);

-- Configuração da taxa de serviço por unidade (histórico; vale a última linha). Só na mesa.
CREATE TABLE pedido_servico_config (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id integer NOT NULL REFERENCES unidade (id),
  porcento   smallint NOT NULL CHECK (porcento BETWEEN 0 AND 20),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_servico_config_unidade ON pedido_servico_config (unidade_id, id DESC);
CREATE TRIGGER pedido_servico_config_imutavel BEFORE UPDATE OR DELETE ON pedido_servico_config
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_servico_config_sem_truncate BEFORE TRUNCATE ON pedido_servico_config
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Envio por partes: o item que ficou para depois passa para a rodada seguinte como uma cópia que
-- aponta para o original (o original fica tirado). Assim a rodada enviada guarda só o que foi.
ALTER TABLE pedido_item ADD COLUMN veio_de integer UNIQUE REFERENCES pedido_item (id);

-- A trava do item passa a proteger também a origem da cópia.
CREATE OR REPLACE FUNCTION pedido_item_trava() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- FOR SHARE: espera um envio em andamento (que trava a rodada) e então vê que ela foi enviada.
    IF NOT EXISTS (SELECT 1 FROM pedido_rodada WHERE id = NEW.rodada_id AND estado <> 'enviada' FOR SHARE) THEN
      RAISE EXCEPTION 'A rodada já foi enviada: comece outra.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada WHERE id = OLD.rodada_id AND estado = 'enviada' FOR SHARE) THEN
    RAISE EXCEPTION 'O item já foi enviado para a produção e não muda.' USING ERRCODE = 'check_violation';
  END IF;
  -- Na rodada não enviada só muda: tirar (uma vez) e o preço aplicado no envio.
  IF NEW.rodada_id <> OLD.rodada_id OR NEW.produto_id <> OLD.produto_id OR NEW.lancado_por <> OLD.lancado_por
     OR NEW.lancado_em <> OLD.lancado_em OR NEW.origem <> OLD.origem OR NEW.chave IS DISTINCT FROM OLD.chave
     OR NEW.cliente IS DISTINCT FROM OLD.cliente OR NEW.veio_de IS DISTINCT FROM OLD.veio_de OR OLD.removido_em IS NOT NULL THEN
    RAISE EXCEPTION 'Item do pedido: só dá para tirar ou mudar quantidade, escolhas e observação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
