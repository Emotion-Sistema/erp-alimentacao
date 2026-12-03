-- 0031: pedido e baixa única (E11 parte 1; decisão 0031; RC-01 e RC-20). Só adiciona.
-- Pedido = a comanda (mesa, balcão, retirada). Rodada = um envio para a produção. Item na rodada
-- aberta é rascunho (não reserva nem baixa). Enviar a rodada, numa transação só: preço aplicado,
-- baixa pela ficha (uma vez, chave da rodada), detalhamento do consumo, tickets por tipo de produção
-- e evento na outbox. Depois de enviada, nada da rodada muda (alteração e cancelamento: parte 3).

CREATE TABLE pedido (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  tipo        text NOT NULL CHECK (tipo IN ('mesa', 'balcao', 'retirada')),
  -- Código do mapa de mesas (mesa_numero.codigo); só no tipo mesa.
  mesa        text CHECK (mesa ~ '^[a-z0-9_]{1,20}$'),
  canal       text NOT NULL DEFAULT 'loja' CHECK (canal IN ('loja', 'delivery')),
  -- Chave contra repetição do "abrir" (toque duplo, reenvio do aparelho).
  chave       text UNIQUE CHECK (length(chave) BETWEEN 8 AND 100),
  aberto_por  integer NOT NULL REFERENCES usuario (id),
  aberto_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT pedido_mesa_no_tipo CHECK ((tipo = 'mesa') = (mesa IS NOT NULL))
);
-- Fechamento (pago e entregue, ou cancelado): uma vez só. O caixa (E17) é quem fecha.
CREATE TABLE pedido_fim (
  pedido_id  integer PRIMARY KEY REFERENCES pedido (id),
  situacao   text NOT NULL CHECK (situacao IN ('fechado', 'cancelado')),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Uma mesa tem no máximo um pedido aberto: garantido no "abrir", sob a trava da mesa (o fim fica em
-- outra tabela, então um índice único não alcança).
CREATE INDEX pedido_mesa ON pedido (unidade_id, mesa) WHERE mesa IS NOT NULL;

CREATE TABLE pedido_rodada (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id   integer NOT NULL REFERENCES pedido (id),
  numero      integer NOT NULL CHECK (numero BETWEEN 1 AND 999),
  -- RC-20: aberta -> cliente_encerrou -> em_conferencia -> enviada (ou volta para aberta).
  estado      text NOT NULL DEFAULT 'aberta' CHECK (estado IN ('aberta', 'cliente_encerrou', 'em_conferencia', 'enviada')),
  criada_por  integer NOT NULL REFERENCES usuario (id),
  criada_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  enviada_por integer REFERENCES usuario (id),
  enviada_em  timestamptz,
  -- O consumo de estoque do envio (nulo se nada da rodada baixa estoque).
  movimento_id bigint UNIQUE REFERENCES estoque_movimento (id),
  CONSTRAINT pedido_rodada_numero UNIQUE (pedido_id, numero),
  CONSTRAINT pedido_rodada_envio CHECK ((estado = 'enviada') = (enviada_por IS NOT NULL AND enviada_em IS NOT NULL)),
  CONSTRAINT pedido_rodada_movimento CHECK (movimento_id IS NULL OR estado = 'enviada')
);
-- No máximo uma rodada não enviada por pedido.
CREATE UNIQUE INDEX pedido_rodada_uma_aberta ON pedido_rodada (pedido_id) WHERE estado <> 'enviada';

-- Mudanças de estado da rodada (histórico; nada se apaga).
CREATE TABLE pedido_rodada_evento (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rodada_id  integer NOT NULL REFERENCES pedido_rodada (id),
  de         text CHECK (de IN ('aberta', 'cliente_encerrou', 'em_conferencia', 'enviada')),
  para       text NOT NULL CHECK (para IN ('aberta', 'cliente_encerrou', 'em_conferencia', 'enviada')),
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_rodada_evento_rodada ON pedido_rodada_evento (rodada_id, id);

CREATE TABLE pedido_item (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rodada_id      integer NOT NULL REFERENCES pedido_rodada (id),
  produto_id     integer NOT NULL REFERENCES produto (id),
  quantidade     integer NOT NULL CHECK (quantidade BETWEEN 1 AND 99),
  -- Escolhas como vieram (tamanhoId, adicionais, combo); o servidor confere no envio.
  escolha        jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(escolha) = 'object'),
  observacao     text CHECK (length(btrim(observacao)) BETWEEN 1 AND 200 AND observacao !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'),
  -- Quem marcou: o atendente ou o cliente pelo QR da mesa (RC-20), com o rótulo do cliente.
  origem         text NOT NULL DEFAULT 'atendente' CHECK (origem IN ('atendente', 'cliente')),
  cliente        text CHECK (length(btrim(cliente)) BETWEEN 1 AND 40 AND cliente !~ '[[:cntrl:]]'),
  lancado_por    integer NOT NULL REFERENCES usuario (id),
  lancado_em     timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Chave contra repetição do lançamento (toque duplo, reenvio do aparelho).
  chave          text UNIQUE CHECK (length(chave) BETWEEN 8 AND 100),
  -- Tirado da rodada aberta (não apaga: fica o registro).
  removido_por   integer REFERENCES usuario (id),
  removido_em    timestamptz,
  -- Preço aplicado, gravado no envio (o servidor relê do banco; nunca o da tela).
  unitario_centavos integer CHECK (unitario_centavos BETWEEN 0 AND 9999999),
  total_centavos    integer CHECK (total_centavos BETWEEN 0 AND 99999999),
  preco          jsonb CHECK (preco IS NULL OR jsonb_typeof(preco) = 'object'),
  CONSTRAINT pedido_item_removido CHECK ((removido_por IS NULL) = (removido_em IS NULL)),
  CONSTRAINT pedido_item_preco CHECK ((unitario_centavos IS NULL) = (total_centavos IS NULL) AND (unitario_centavos IS NULL) = (preco IS NULL)),
  CONSTRAINT pedido_item_preco_sem_removido CHECK (unitario_centavos IS NULL OR removido_em IS NULL)
);
CREATE INDEX pedido_item_rodada ON pedido_item (rodada_id, id);

-- O que cada item tirou do estoque (ou por que não tirou), gravado no envio. Só inserção.
CREATE TABLE pedido_item_consumo (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_item_id  integer NOT NULL REFERENCES pedido_item (id),
  -- O produto cuja ficha foi usada (no combo, o da opção) e o que a ficha descreve.
  produto_id      integer NOT NULL REFERENCES produto (id),
  -- O adicional, quando a linha é da ficha dele (ou de quando ele não tem ficha).
  adicional_id    integer REFERENCES adicional (id),
  ficha_id        integer REFERENCES ficha (id),
  ficha_versao_id integer REFERENCES ficha_versao (id),
  ingrediente_id  integer REFERENCES ingrediente (id),
  preparo_id      integer REFERENCES ficha (id),
  area            text CHECK (area IN ('cozinha', 'bebidas_salao', 'cafeteria', 'sorvete')),
  -- Quantidade na unidade do estoque (fração exata "n/d" e o arredondado a 4 casas).
  quantidade      numeric(16, 4) CHECK (quantidade >= 0),
  exata           text CHECK (exata ~ '^-?[0-9]+/[0-9]+$'),
  -- Sem baixa: sem ficha, ficha com pendência, desligada (hipótese da decisão 0031).
  sem_baixa       text CHECK (sem_baixa IN ('sem_ficha', 'ficha_pendente')),
  motivo          text CHECK (length(motivo) <= 500),
  CONSTRAINT pedido_item_consumo_um CHECK (
    (sem_baixa IS NULL AND num_nonnulls(ingrediente_id, preparo_id) = 1 AND quantidade IS NOT NULL AND exata IS NOT NULL AND area IS NOT NULL AND ficha_versao_id IS NOT NULL)
    OR (sem_baixa IS NOT NULL AND ingrediente_id IS NULL AND preparo_id IS NULL AND quantidade IS NULL AND exata IS NULL AND area IS NULL))
);
CREATE INDEX pedido_item_consumo_item ON pedido_item_consumo (pedido_item_id);

-- Um ticket por tipo de produção em cada rodada enviada (combo: cada opção na tela do seu tipo).
CREATE TABLE producao_ticket (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rodada_id        integer NOT NULL REFERENCES pedido_rodada (id),
  tipo_producao_id integer NOT NULL REFERENCES tipo_producao (id),
  criado_em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT producao_ticket_um_por_tipo UNIQUE (rodada_id, tipo_producao_id)
);
CREATE TABLE producao_ticket_item (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ticket_id       integer NOT NULL REFERENCES producao_ticket (id),
  pedido_item_id  integer NOT NULL REFERENCES pedido_item (id),
  -- O que se faz (no combo, o produto da opção), com o tamanho e os adicionais em texto.
  produto_id      integer NOT NULL REFERENCES produto (id),
  quantidade      integer NOT NULL CHECK (quantidade BETWEEN 1 AND 99),
  descricao       text NOT NULL CHECK (length(descricao) BETWEEN 1 AND 500)
);
CREATE INDEX producao_ticket_item_ticket ON producao_ticket_item (ticket_id, id);

-- Outbox (decisão 0003: fila no PostgreSQL). Gravado na mesma transação do fato; o worker entrega
-- (parte 2). Um evento por fato: o mesmo fato de novo é recusado pela chave única.
CREATE TABLE outbox_evento (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo        text NOT NULL CHECK (tipo ~ '^[a-z_]+\.[a-z_]+$'),
  agregado    text NOT NULL CHECK (agregado ~ '^[a-z_]+$'),
  agregado_id text NOT NULL CHECK (length(agregado_id) BETWEEN 1 AND 60),
  dados       jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(dados) = 'object'),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT outbox_evento_um_por_fato UNIQUE (tipo, agregado, agregado_id)
);

-- Depois de enviada, a rodada não muda (nem volta de estado); itens dela também não.
CREATE FUNCTION pedido_rodada_trava() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.estado = 'enviada' THEN
    RAISE EXCEPTION 'A rodada já foi enviada para a produção e não muda.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.pedido_id <> OLD.pedido_id OR NEW.numero <> OLD.numero OR NEW.criada_por <> OLD.criada_por OR NEW.criada_em <> OLD.criada_em THEN
    RAISE EXCEPTION 'A rodada só muda de estado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_enviada_nao_muda BEFORE UPDATE ON pedido_rodada
  FOR EACH ROW EXECUTE FUNCTION pedido_rodada_trava();

CREATE FUNCTION pedido_item_trava() RETURNS trigger LANGUAGE plpgsql AS $$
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
     OR NEW.cliente IS DISTINCT FROM OLD.cliente OR OLD.removido_em IS NOT NULL THEN
    RAISE EXCEPTION 'Item do pedido: só dá para tirar ou mudar quantidade, escolhas e observação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_item_trava BEFORE INSERT OR UPDATE ON pedido_item
  FOR EACH ROW EXECUTE FUNCTION pedido_item_trava();

-- Ticket e detalhamento do consumo nascem só no envio (antes de a rodada virar enviada).
CREATE FUNCTION pedido_so_no_envio() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r integer;
BEGIN
  IF TG_TABLE_NAME = 'producao_ticket' THEN
    r := NEW.rodada_id;
  ELSE
    SELECT rodada_id INTO r FROM pedido_item WHERE id = NEW.pedido_item_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pedido_rodada WHERE id = r AND estado <> 'enviada' FOR SHARE) THEN
    RAISE EXCEPTION 'A rodada já foi enviada: nada novo entra nela.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER producao_ticket_so_no_envio BEFORE INSERT ON producao_ticket FOR EACH ROW EXECUTE FUNCTION pedido_so_no_envio();
CREATE TRIGGER producao_ticket_item_so_no_envio BEFORE INSERT ON producao_ticket_item FOR EACH ROW EXECUTE FUNCTION pedido_so_no_envio();
CREATE TRIGGER pedido_item_consumo_so_no_envio BEFORE INSERT ON pedido_item_consumo FOR EACH ROW EXECUTE FUNCTION pedido_so_no_envio();

-- Nada se apaga (RC-17); o que é histórico não muda.
CREATE TRIGGER pedido_sem_apagar BEFORE DELETE ON pedido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_imutavel BEFORE UPDATE ON pedido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_sem_apagar BEFORE DELETE ON pedido_rodada FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_item_sem_apagar BEFORE DELETE ON pedido_item FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_fim_imutavel BEFORE UPDATE OR DELETE ON pedido_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_evento_imutavel BEFORE UPDATE OR DELETE ON pedido_rodada_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_item_consumo_imutavel BEFORE UPDATE OR DELETE ON pedido_item_consumo FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_imutavel BEFORE UPDATE OR DELETE ON producao_ticket FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_item_imutavel BEFORE UPDATE OR DELETE ON producao_ticket_item FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER outbox_evento_imutavel BEFORE UPDATE OR DELETE ON outbox_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_sem_truncate BEFORE TRUNCATE ON pedido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_fim_sem_truncate BEFORE TRUNCATE ON pedido_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_sem_truncate BEFORE TRUNCATE ON pedido_rodada FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_evento_sem_truncate BEFORE TRUNCATE ON pedido_rodada_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_item_sem_truncate BEFORE TRUNCATE ON pedido_item FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_item_consumo_sem_truncate BEFORE TRUNCATE ON pedido_item_consumo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_sem_truncate BEFORE TRUNCATE ON producao_ticket FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER producao_ticket_item_sem_truncate BEFORE TRUNCATE ON producao_ticket_item FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER outbox_evento_sem_truncate BEFORE TRUNCATE ON outbox_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
