-- E13 parte 3 (RC-20; decisão 0034): comanda pela mesa com o QR Code.
-- O QR leva a um código longo e aleatório da mesa (guardamos só o resumo SHA-256); gerar de novo
-- troca o código e o antigo para de valer. Cada celular que entra recebe uma sessão própria da
-- comanda aberta ("Cliente 1", "Cliente 2"...), que acaba quando a comanda fecha. O cliente marca
-- itens (origem 'cliente', sem funcionário), toca Encerrei, e só o atendente envia para a cozinha.
-- Tudo só por inserção: nada se apaga (RC-17).

CREATE TABLE mesa_qr (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  mesa        text NOT NULL CHECK (mesa ~ '^[a-z0-9_]{1,20}$'),
  resumo      bytea NOT NULL UNIQUE CHECK (length(resumo) = 32),
  criado_por  integer NOT NULL REFERENCES usuario (id),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Vale o último de cada mesa.
CREATE INDEX mesa_qr_ultimo ON mesa_qr (unidade_id, mesa, id DESC);
CREATE TRIGGER mesa_qr_so_insercao BEFORE UPDATE OR DELETE ON mesa_qr FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER mesa_qr_sem_truncate BEFORE TRUNCATE ON mesa_qr FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE TABLE mesa_sessao (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id   integer NOT NULL REFERENCES pedido (id),
  mesa_qr_id  integer NOT NULL REFERENCES mesa_qr (id),
  -- Resumo SHA-256 do segredo guardado no cookie do celular.
  resumo      bytea NOT NULL UNIQUE CHECK (length(resumo) = 32),
  -- "Cliente N" na ordem de chegada (a ordem fixa da divisão da conta, RC-20 5b).
  numero      smallint NOT NULL CHECK (numero BETWEEN 1 AND 50),
  nome        text CHECK (length(btrim(nome)) BETWEEN 1 AND 30 AND nome !~ '[[:cntrl:]]'),
  criada_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT mesa_sessao_numero UNIQUE (pedido_id, numero)
);
CREATE TRIGGER mesa_sessao_so_insercao BEFORE UPDATE OR DELETE ON mesa_sessao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER mesa_sessao_sem_truncate BEFORE TRUNCATE ON mesa_sessao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O que acontece com cada celular: Encerrei, Voltar ao cardápio (pelo atendente), enviado (a parte
-- dele foi para a cozinha), chamou o atendente, chamado atendido, tirado da mesa (pelo atendente).
CREATE TABLE mesa_sessao_evento (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sessao_id  integer NOT NULL REFERENCES mesa_sessao (id),
  tipo       text NOT NULL CHECK (tipo IN ('encerrou', 'voltou', 'enviado', 'chamou', 'atendido', 'removida')),
  motivo     text CHECK (motivo IN ('ajustar', 'conta', 'outro')),
  -- Funcionário que fez (voltou, enviado, removida); nulo quando foi o próprio cliente.
  por        integer REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT mesa_sessao_evento_motivo CHECK ((tipo = 'chamou') = (motivo IS NOT NULL)),
  CONSTRAINT mesa_sessao_evento_por CHECK (tipo IN ('encerrou', 'chamou') OR por IS NOT NULL)
);
CREATE INDEX mesa_sessao_evento_sessao ON mesa_sessao_evento (sessao_id, id DESC);
CREATE TRIGGER mesa_sessao_evento_so_insercao BEFORE UPDATE OR DELETE ON mesa_sessao_evento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER mesa_sessao_evento_sem_truncate BEFORE TRUNCATE ON mesa_sessao_evento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Item marcado pelo celular: sem funcionário, com a sessão. Tirado pelo próprio celular: a sessão.
ALTER TABLE pedido_item ADD COLUMN sessao_id integer REFERENCES mesa_sessao (id);
ALTER TABLE pedido_item ADD COLUMN removido_sessao integer REFERENCES mesa_sessao (id);
ALTER TABLE pedido_item ALTER COLUMN lancado_por DROP NOT NULL;
ALTER TABLE pedido_item ADD CONSTRAINT pedido_item_quem_lancou CHECK (
  (origem = 'atendente' AND lancado_por IS NOT NULL AND sessao_id IS NULL)
  OR (origem = 'cliente' AND lancado_por IS NULL AND sessao_id IS NOT NULL)
  -- Antes da E13 parte 3 o cliente só existia como rótulo lançado pelo atendente.
  OR (origem = 'cliente' AND lancado_por IS NOT NULL AND sessao_id IS NULL));
ALTER TABLE pedido_item DROP CONSTRAINT pedido_item_removido;
ALTER TABLE pedido_item ADD CONSTRAINT pedido_item_removido CHECK (
  (removido_em IS NULL AND removido_por IS NULL AND removido_sessao IS NULL)
  OR (removido_em IS NOT NULL AND (removido_por IS NULL) <> (removido_sessao IS NULL)));
-- O celular só tira o que ele mesmo marcou.
ALTER TABLE pedido_item ADD CONSTRAINT pedido_item_tirado_pelo_dono CHECK (removido_sessao IS NULL OR removido_sessao = sessao_id);
CREATE INDEX pedido_item_sessao ON pedido_item (sessao_id) WHERE sessao_id IS NOT NULL;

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
  IF NEW.rodada_id <> OLD.rodada_id OR NEW.produto_id <> OLD.produto_id OR NEW.lancado_por IS DISTINCT FROM OLD.lancado_por
     OR NEW.lancado_em <> OLD.lancado_em OR NEW.origem <> OLD.origem OR NEW.chave IS DISTINCT FROM OLD.chave
     OR NEW.cliente IS DISTINCT FROM OLD.cliente OR NEW.veio_de IS DISTINCT FROM OLD.veio_de
     OR NEW.sessao_id IS DISTINCT FROM OLD.sessao_id OR OLD.removido_em IS NOT NULL THEN
    RAISE EXCEPTION 'Item do pedido: só dá para tirar ou mudar quantidade, escolhas e observação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- Limite de requisições da página pública (por celular, por mesa e por IP): uma linha por janela
-- de 1 minuto. Contador operacional (não é histórico): pode ser limpo.
CREATE TABLE limite_publico (
  chave    text NOT NULL CHECK (length(chave) BETWEEN 1 AND 120),
  janela   timestamptz NOT NULL,
  contagem integer NOT NULL CHECK (contagem >= 1),
  PRIMARY KEY (chave, janela)
);
