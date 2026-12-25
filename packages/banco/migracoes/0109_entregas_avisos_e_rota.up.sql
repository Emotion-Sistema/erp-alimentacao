-- E29 Entregas, parte 4 (decisão 0073; RC-14, RC-17, RC-18; ideia nº 23): avisos e o dia do motoboy. Sem dinheiro.
--   entrega_problema                o "Problema na entrega" do motoboy (avisa o caixa e o supervisor), uma vez por toque;
--   entrega_ifood_retirada (+anulada) a retirada de um pedido do iFood pelo entregador do iFood (só o registro);
--   equipe_aviso_inscricao / _envio  o aviso no celular da EQUIPE (Web Push, o mesmo par de chaves da loja online, decisão
--                                   0071): hoje só "saída nova" para o motoboy, mesmo com a tela apagada;
--   loja_aviso_envio.saida          o aviso "saiu para entrega" ao cliente também na 2ª saída (nota B4 da revisão do PR 399).
-- Tudo só de inserção (RC-17), com quem e quando. A inscrição do aparelho só muda para terminar e esvaziar os dados do
-- aparelho (como a da loja, 0087); o envio só anda para a frente.

-- ---------------------------------------------------------------- Problema na entrega
CREATE TABLE entrega_problema (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entrega_id  integer NOT NULL REFERENCES entrega (id),
  motivo      text NOT NULL CHECK (motivo IN ('endereco', 'cliente_nao_atende', 'moto', 'acidente', 'atraso', 'outro')),
  observacao  text CHECK (char_length(observacao) BETWEEN 1 AND 200 AND observacao !~ '[[:cntrl:]]' AND observacao = btrim(observacao)),
  -- A chave sorteada pelo aparelho a cada toque: o toque repetido (sem sinal, dois toques) grava uma vez só.
  chave       uuid NOT NULL,
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT entrega_problema_chave UNIQUE (chave),
  CONSTRAINT entrega_problema_outro CHECK (motivo <> 'outro' OR observacao IS NOT NULL)
);
CREATE INDEX entrega_problema_entrega ON entrega_problema (entrega_id, em);

-- Só o motoboy da saída, com a entrega em andamento (não terminou, o pedido não terminou). A ordem de travas do projeto:
-- pedido, depois a entrega (a mesma do entrega_evento_confere).
CREATE FUNCTION entrega_problema_confere() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_pedido integer;
  v_motoboy integer;
BEGIN
  SELECT e.pedido_id INTO v_pedido FROM entrega e WHERE e.id = NEW.entrega_id;
  PERFORM 1 FROM pedido WHERE id = v_pedido FOR UPDATE;
  SELECT s.motoboy_id INTO v_motoboy FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id WHERE e.id = NEW.entrega_id FOR UPDATE OF e;
  IF NEW.por IS DISTINCT FROM v_motoboy THEN
    RAISE EXCEPTION 'entrega: só o motoboy da saída avisa um problema' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = NEW.entrega_id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada'))
     OR EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = v_pedido) THEN
    RAISE EXCEPTION 'entrega: esta entrega já terminou' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER entrega_problema_confere BEFORE INSERT ON entrega_problema FOR EACH ROW EXECUTE FUNCTION entrega_problema_confere();
CREATE TRIGGER entrega_problema_imutavel BEFORE UPDATE OR DELETE ON entrega_problema FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_problema_sem_truncate BEFORE TRUNCATE ON entrega_problema FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- retirada pelos motoboys do iFood (RC-14)
-- Só o registro (código do pedido no iFood, quem retirou, a hora do servidor). Não há integração com o iFood.
CREATE TABLE entrega_ifood_retirada (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  codigo      text NOT NULL CHECK (char_length(codigo) BETWEEN 2 AND 30 AND codigo ~ '^[A-Za-z0-9#-]+$'),
  entregador  text NOT NULL CHECK (char_length(entregador) BETWEEN 2 AND 60 AND entregador !~ '[[:cntrl:]]' AND entregador = btrim(entregador)),
  observacao  text CHECK (char_length(observacao) BETWEEN 1 AND 200 AND observacao !~ '[[:cntrl:]]' AND observacao = btrim(observacao)),
  chave       uuid NOT NULL,
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT entrega_ifood_retirada_chave UNIQUE (chave)
);
CREATE INDEX entrega_ifood_retirada_unidade ON entrega_ifood_retirada (unidade_id, em DESC);

-- Registrado por engano: um registro novo que anula o anterior, com o motivo (nada se apaga; RC-17). Uma vez só.
CREATE TABLE entrega_ifood_retirada_anulada (
  retirada_id integer PRIMARY KEY REFERENCES entrega_ifood_retirada (id),
  motivo      text NOT NULL CHECK (char_length(motivo) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]' AND motivo = btrim(motivo)),
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER entrega_ifood_retirada_imutavel BEFORE UPDATE OR DELETE ON entrega_ifood_retirada FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_ifood_retirada_sem_truncate BEFORE TRUNCATE ON entrega_ifood_retirada FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_ifood_retirada_anulada_imutavel BEFORE UPDATE OR DELETE ON entrega_ifood_retirada_anulada FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_ifood_retirada_anulada_sem_truncate BEFORE TRUNCATE ON entrega_ifood_retirada_anulada FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- aviso no celular da equipe (Web Push)
-- A inscrição do aparelho da pessoa, ligada à SESSÃO (sai com ela: "Sair", sessão vencida ou revogada param os avisos). Um
-- aparelho, uma inscrição ativa (o resumo do endereço): outra pessoa que liga no mesmo aparelho encerra a anterior.
CREATE TABLE equipe_aviso_inscricao (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id      integer NOT NULL REFERENCES usuario (id),
  sessao_id       text NOT NULL REFERENCES sessao (id),
  endpoint        text CHECK (char_length(endpoint) <= 1024),
  p256dh          text CHECK (char_length(p256dh) <= 100),
  auth            text CHECK (char_length(auth) <= 40),
  endpoint_resumo bytea NOT NULL CHECK (length(endpoint_resumo) = 32),
  criada_em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  fim_em          timestamptz,
  fim_motivo      text CHECK (fim_motivo IN ('parou', 'sessao_terminou', 'servidor_recusou', 'outra_inscricao')),
  limpa_em        timestamptz,
  CONSTRAINT equipe_aviso_inscricao_fim CHECK ((fim_em IS NULL) = (fim_motivo IS NULL)),
  CONSTRAINT equipe_aviso_inscricao_limpa CHECK (limpa_em IS NULL OR fim_em IS NOT NULL),
  CONSTRAINT equipe_aviso_inscricao_dados CHECK ((limpa_em IS NULL) = (endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL))
);
CREATE UNIQUE INDEX equipe_aviso_inscricao_aparelho ON equipe_aviso_inscricao (endpoint_resumo) WHERE fim_em IS NULL;
CREATE INDEX equipe_aviso_inscricao_ativa ON equipe_aviso_inscricao (usuario_id) WHERE fim_em IS NULL;

-- Só termina (uma vez) e, depois de terminada, só esvazia os dados do aparelho (uma vez). Nada mais muda.
CREATE FUNCTION equipe_aviso_inscricao_so_termina() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.usuario_id <> OLD.usuario_id OR NEW.sessao_id <> OLD.sessao_id OR NEW.endpoint_resumo <> OLD.endpoint_resumo
     OR NEW.criada_em <> OLD.criada_em
     OR (OLD.fim_em IS NOT NULL AND (NEW.fim_em IS DISTINCT FROM OLD.fim_em OR NEW.fim_motivo IS DISTINCT FROM OLD.fim_motivo))
     OR (OLD.limpa_em IS NOT NULL AND NEW.limpa_em IS DISTINCT FROM OLD.limpa_em)
     OR (NEW.limpa_em IS NULL AND (NEW.endpoint IS DISTINCT FROM OLD.endpoint OR NEW.p256dh IS DISTINCT FROM OLD.p256dh OR NEW.auth IS DISTINCT FROM OLD.auth)) THEN
    RAISE EXCEPTION 'A inscrição do aviso no celular só termina e esvazia os dados do aparelho.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER equipe_aviso_inscricao_so_termina BEFORE UPDATE ON equipe_aviso_inscricao FOR EACH ROW EXECUTE FUNCTION equipe_aviso_inscricao_so_termina();
CREATE TRIGGER equipe_aviso_inscricao_sem_apagar BEFORE DELETE ON equipe_aviso_inscricao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER equipe_aviso_inscricao_sem_truncate BEFORE TRUNCATE ON equipe_aviso_inscricao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cada aviso da central (E05) que vai a cada aparelho: UM por aviso e por inscrição (a chave única segura duas voltas do
-- worker, o reinício e dois workers).
CREATE TABLE equipe_aviso_envio (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inscricao_id integer NOT NULL REFERENCES equipe_aviso_inscricao (id),
  aviso_id     bigint NOT NULL REFERENCES aviso (id),
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  situacao     text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'enviado', 'sem_inscricao', 'desistiu', 'vencido')),
  tentativas   smallint NOT NULL DEFAULT 0 CHECK (tentativas BETWEEN 0 AND 20),
  proxima_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  resposta     smallint CHECK (resposta BETWEEN 0 AND 999),
  terminado_em timestamptz,
  CONSTRAINT equipe_aviso_envio_uma_vez UNIQUE (inscricao_id, aviso_id),
  CONSTRAINT equipe_aviso_envio_fim CHECK ((situacao = 'pendente') = (terminado_em IS NULL))
);
CREATE INDEX equipe_aviso_envio_pendente ON equipe_aviso_envio (proxima_em) WHERE situacao = 'pendente';

CREATE FUNCTION equipe_aviso_envio_so_avanca() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.inscricao_id <> OLD.inscricao_id OR NEW.aviso_id <> OLD.aviso_id OR NEW.criado_em <> OLD.criado_em
     OR OLD.situacao <> 'pendente' OR NEW.tentativas < OLD.tentativas THEN
    RAISE EXCEPTION 'O aviso no celular só anda para a frente.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER equipe_aviso_envio_so_avanca BEFORE UPDATE ON equipe_aviso_envio FOR EACH ROW EXECUTE FUNCTION equipe_aviso_envio_so_avanca();
CREATE TRIGGER equipe_aviso_envio_sem_apagar BEFORE DELETE ON equipe_aviso_envio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER equipe_aviso_envio_sem_truncate BEFORE TRUNCATE ON equipe_aviso_envio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- ---------------------------------------------------------------- "saiu para entrega" também na 2ª saída (B4)
-- O aviso ao cliente era um por etapa e por inscrição. A saída nova (o pedido voltou com "Não entregue" e saiu de novo) é
-- outro "saiu para entrega": a chave única passa a contar a saída (1ª, 2ª...). As outras etapas ficam com a saída 1.
ALTER TABLE loja_aviso_envio ADD COLUMN saida smallint NOT NULL DEFAULT 1 CHECK (saida BETWEEN 1 AND 50);
ALTER TABLE loja_aviso_envio ADD CONSTRAINT loja_aviso_envio_saida CHECK (saida = 1 OR etapa = 'saiu_para_entrega');
DROP INDEX loja_aviso_envio_uma_vez;
CREATE UNIQUE INDEX loja_aviso_envio_uma_vez ON loja_aviso_envio (inscricao_id, etapa, saida) WHERE situacao <> 'superado';
CREATE OR REPLACE FUNCTION loja_aviso_envio_so_avanca() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.inscricao_id <> OLD.inscricao_id OR NEW.etapa <> OLD.etapa OR NEW.saida <> OLD.saida OR NEW.criado_em <> OLD.criado_em
     OR OLD.situacao <> 'pendente' OR NEW.tentativas < OLD.tentativas THEN
    RAISE EXCEPTION 'O aviso só anda para a frente (de pendente para enviado, superado, sem inscrição ou desistiu).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- permissões (as mesmas de papeis-regras.ts)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    -- A gestão grava o problema e a retirada do iFood (só inserção) e liga ou para o aviso do próprio aparelho. Nunca lê
    -- o endereço nem as chaves do aparelho; nunca vê os envios (são do worker).
    REVOKE UPDATE ON entrega_problema, entrega_ifood_retirada, entrega_ifood_retirada_anulada FROM erp_app;
    REVOKE ALL ON equipe_aviso_inscricao, equipe_aviso_envio FROM erp_app;
    GRANT SELECT (id, usuario_id, sessao_id, endpoint_resumo, criada_em, fim_em, fim_motivo), INSERT, UPDATE (fim_em, fim_motivo) ON equipe_aviso_inscricao TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    -- O worker manda os avisos: lê e termina as inscrições (e esvazia os dados do aparelho), cria e anda os envios. Lê o
    -- problema (o dia do motoboy não é dele: só leitura, como as entregas); não lê a retirada do iFood.
    REVOKE INSERT, UPDATE ON entrega_problema FROM erp_worker;
    REVOKE ALL ON entrega_ifood_retirada, entrega_ifood_retirada_anulada FROM erp_worker;
    REVOKE INSERT ON equipe_aviso_inscricao FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    -- A previsão da parada na página do pedido (ideia nº 23): a ordem da parada na saída e a saída (só o número; nem quem
    -- é o motoboy, nem quem montou: a loja continua sem ler entrega_saida).
    GRANT SELECT (saida_id, ordem) ON entrega TO erp_loja;
  END IF;
END $$;
