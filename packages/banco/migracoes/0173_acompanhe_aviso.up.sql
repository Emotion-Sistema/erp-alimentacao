-- Aviso no celular "Senha 047 pronta" pelo "Acompanhe" sem conta (plano da senha para todos, PR 10; ideia 28, S6 e D8;
-- decisões 0071, 0076 e 0077). Quem pediu no balcão, no totem ou no app abre o link do Acompanhe (o QR do papel ou da tela
-- final) e toca "Avisar no celular": quando a senha fica Pronta, o worker manda UM aviso, só com a senha (nunca nome, itens,
-- valores ou mesa), pelo mesmo Web Push da 0087 (o mesmo par de chaves VAPID).
--   - a inscrição liga o aparelho (o endereço do servidor de push do navegador e as duas chaves públicas dele) a UM pedido;
--     o banco nunca guarda o segredo do link (só o resumo, em pedido_acompanhe, 0158);
--   - só pelo link que vale (pedido_acompanhe_vale: o dia da senha, no fuso da unidade, e até 2 h depois do fim) e só com o
--     pedido ainda aberto; no máximo 5 aparelhos por pedido (H5 da 0071) e 20 inscrições no total; o mesmo aparelho de
--     novo fica com a mesma;
--   - UM aviso por inscrição, para sempre (a chave única segura o evento repetido: duas voltas, reinício, dois workers);
--   - LGPD, só o mínimo e por pouco tempo: a inscrição termina quando o aviso sai (ou desiste de sair), quando o pedido termina
--     ou é entregue, ou
--     quando o link vence (no máximo a meia-noite do dia da senha); terminada, perde o endereço, as duas chaves e até o resumo
--     do endereço (ficam só o pedido, a hora e o motivo). Nada se apaga (RC-17);
--   - a loja (página pública) NÃO lê nem grava as tabelas: só as duas funções estreitas (SECURITY DEFINER, caminho de busca
--     fixo), pelo resumo do segredo do link. O worker lê, termina e esvazia as inscrições (não cria) e cria e anda os envios. A
--     gestão não tem acesso nenhum. Nenhuma baixa, ticket, pagamento, senha ou entrega muda (RC-01).

-- A chave estrangeira para pedido pede a vez na tabela pedido: espera no máximo 5 s (como a 0158). Passou disso, falha e volta
-- inteira, e a implantação volta para a versão anterior sem mudar nada.
SET LOCAL lock_timeout = '5s';

-- 1. A inscrição de cada aparelho num pedido.
CREATE TABLE acompanhe_aviso_inscricao (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- O número público que vai dentro do aviso (o aparelho acha por ele o link que só ele guarda).
  ref             uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  pedido_id       integer NOT NULL REFERENCES pedido (id),
  endpoint        text CHECK (char_length(endpoint) <= 1024),
  p256dh          text CHECK (char_length(p256dh) <= 100),
  auth            text CHECK (char_length(auth) <= 40),
  endpoint_resumo bytea CHECK (length(endpoint_resumo) = 32),
  criada_em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  fim_em          timestamptz,
  -- 'nao_entregue': o aviso desistiu ou venceu sem sair (revisão do PR 684, L1); a inscrição não guarda mais nada.
  fim_motivo      text CHECK (fim_motivo IN ('parou', 'avisado', 'pedido_terminou', 'venceu', 'servidor_recusou', 'nao_entregue')),
  limpa_em        timestamptz,
  CONSTRAINT acompanhe_aviso_inscricao_fim CHECK ((fim_em IS NULL) = (fim_motivo IS NULL)),
  CONSTRAINT acompanhe_aviso_inscricao_limpa CHECK (limpa_em IS NULL OR fim_em IS NOT NULL),
  CONSTRAINT acompanhe_aviso_inscricao_dados CHECK (
    (limpa_em IS NULL) = (endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL AND endpoint_resumo IS NOT NULL)
    AND (limpa_em IS NULL OR (endpoint IS NULL AND p256dh IS NULL AND auth IS NULL AND endpoint_resumo IS NULL)))
);
CREATE UNIQUE INDEX acompanhe_aviso_inscricao_aparelho ON acompanhe_aviso_inscricao (pedido_id, endpoint_resumo) WHERE fim_em IS NULL;
-- O worker só olha as que ainda guardam dados do aparelho.
CREATE INDEX acompanhe_aviso_inscricao_suja ON acompanhe_aviso_inscricao (pedido_id) WHERE limpa_em IS NULL;

-- Só termina (uma vez) e, depois de terminada, só esvazia os dados do aparelho (uma vez). Nada mais muda.
CREATE FUNCTION acompanhe_aviso_inscricao_so_termina() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.ref <> OLD.ref OR NEW.pedido_id <> OLD.pedido_id OR NEW.criada_em <> OLD.criada_em
     OR (OLD.fim_em IS NOT NULL AND (NEW.fim_em IS DISTINCT FROM OLD.fim_em OR NEW.fim_motivo IS DISTINCT FROM OLD.fim_motivo))
     OR (OLD.limpa_em IS NOT NULL AND NEW.limpa_em IS DISTINCT FROM OLD.limpa_em)
     OR (NEW.limpa_em IS NULL AND (NEW.endpoint IS DISTINCT FROM OLD.endpoint OR NEW.p256dh IS DISTINCT FROM OLD.p256dh
         OR NEW.auth IS DISTINCT FROM OLD.auth OR NEW.endpoint_resumo IS DISTINCT FROM OLD.endpoint_resumo)) THEN
    RAISE EXCEPTION 'A inscrição do aviso da senha só termina e esvazia os dados do aparelho.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER acompanhe_aviso_inscricao_so_termina BEFORE UPDATE ON acompanhe_aviso_inscricao FOR EACH ROW EXECUTE FUNCTION acompanhe_aviso_inscricao_so_termina();
CREATE TRIGGER acompanhe_aviso_inscricao_sem_apagar BEFORE DELETE ON acompanhe_aviso_inscricao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER acompanhe_aviso_inscricao_sem_truncate BEFORE TRUNCATE ON acompanhe_aviso_inscricao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. O aviso "Senha 047 pronta": UM por inscrição (a chave única é a inscrição, sem contar o "superado": o aviso que nunca saiu
--    porque a cozinha desfez o "pronto" antes do envio; quando o pedido fica pronto de novo, nasce outro, uma vez só).
CREATE TABLE acompanhe_aviso_envio (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inscricao_id integer NOT NULL REFERENCES acompanhe_aviso_inscricao (id),
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  situacao     text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'enviado', 'sem_inscricao', 'desistiu', 'vencido', 'superado')),
  tentativas   smallint NOT NULL DEFAULT 0 CHECK (tentativas BETWEEN 0 AND 20),
  proxima_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  resposta     smallint CHECK (resposta BETWEEN 0 AND 999),
  terminado_em timestamptz,
  CONSTRAINT acompanhe_aviso_envio_fim CHECK ((situacao = 'pendente') = (terminado_em IS NULL))
);
CREATE UNIQUE INDEX acompanhe_aviso_envio_uma_vez ON acompanhe_aviso_envio (inscricao_id) WHERE situacao <> 'superado';
CREATE INDEX acompanhe_aviso_envio_pendente ON acompanhe_aviso_envio (proxima_em) WHERE situacao = 'pendente';

CREATE FUNCTION acompanhe_aviso_envio_so_avanca() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.inscricao_id <> OLD.inscricao_id OR NEW.criado_em <> OLD.criado_em
     OR OLD.situacao <> 'pendente' OR NEW.tentativas < OLD.tentativas THEN
    RAISE EXCEPTION 'O aviso da senha só anda para a frente.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER acompanhe_aviso_envio_so_avanca BEFORE UPDATE ON acompanhe_aviso_envio FOR EACH ROW EXECUTE FUNCTION acompanhe_aviso_envio_so_avanca();
CREATE TRIGGER acompanhe_aviso_envio_sem_apagar BEFORE DELETE ON acompanhe_aviso_envio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER acompanhe_aviso_envio_sem_truncate BEFORE TRUNCATE ON acompanhe_aviso_envio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. "Avisar no celular" pela página pública, pelo resumo do segredo do link. Resultado: 'ligado' (com a ref), 'nao_encontrado'
--    (link errado, vencido ou inexistente: a mesma resposta lá fora), 'terminou' (o pedido já acabou) ou 'muitos' (5 aparelhos).
--    Quem chama já conferiu o endereço (servidor de push conhecido) e as chaves; a situação (na fila ou preparando) também.
CREATE FUNCTION acompanhe_aviso_ligar(p_link bytea, p_endpoint text, p_p256dh text, p_auth text, p_endpoint_resumo bytea)
RETURNS TABLE (ref uuid, resultado text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pedido integer;
  v_fim text;
  v_ref uuid;
BEGIN
  SELECT l.pedido_id, l.fim INTO v_pedido, v_fim FROM acompanhe_do_link_em(p_link, now()) l;
  IF v_pedido IS NULL THEN RETURN QUERY SELECT NULL::uuid, 'nao_encontrado'::text; RETURN; END IF;
  IF v_fim IS NOT NULL THEN RETURN QUERY SELECT NULL::uuid, 'terminou'::text; RETURN; END IF;
  -- Dois toques ao mesmo tempo no mesmo pedido: um espera o outro (o teto e "o mesmo aparelho" contam certo).
  PERFORM pg_advisory_xact_lock(hashtext('acompanhe_aviso:' || v_pedido));
  SELECT i.ref INTO v_ref FROM acompanhe_aviso_inscricao i WHERE i.pedido_id = v_pedido AND i.fim_em IS NULL AND i.endpoint_resumo = p_endpoint_resumo;
  IF v_ref IS NOT NULL THEN RETURN QUERY SELECT v_ref, 'ligado'::text; RETURN; END IF;
  -- No máximo 5 aparelhos ao mesmo tempo, e no máximo 20 inscrições no pedido inteiro (revisão do PR 684, L3: ligar e parar
  -- em sequência criaria linhas sem fim).
  IF (SELECT count(*) FROM acompanhe_aviso_inscricao i WHERE i.pedido_id = v_pedido AND i.fim_em IS NULL) >= 5
     OR (SELECT count(*) FROM acompanhe_aviso_inscricao i WHERE i.pedido_id = v_pedido) >= 20 THEN
    RETURN QUERY SELECT NULL::uuid, 'muitos'::text; RETURN;
  END IF;
  INSERT INTO acompanhe_aviso_inscricao (pedido_id, endpoint, p256dh, auth, endpoint_resumo)
  VALUES (v_pedido, p_endpoint, p_p256dh, p_auth, p_endpoint_resumo) RETURNING acompanhe_aviso_inscricao.ref INTO v_ref;
  RETURN QUERY SELECT v_ref, 'ligado'::text;
END $$;
REVOKE ALL ON FUNCTION acompanhe_aviso_ligar(bytea, text, text, text, bytea) FROM PUBLIC;

-- 4. "Parar os avisos" deste aparelho (pelo resumo do endereço que só ele sabe). Falso: o link não vale (a mesma resposta 404).
CREATE FUNCTION acompanhe_aviso_parar(p_link bytea, p_endpoint_resumo bytea) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pedido integer;
BEGIN
  SELECT l.pedido_id INTO v_pedido FROM acompanhe_do_link_em(p_link, now()) l;
  IF v_pedido IS NULL THEN RETURN false; END IF;
  UPDATE acompanhe_aviso_inscricao SET fim_em = clock_timestamp(), fim_motivo = 'parou'
  WHERE pedido_id = v_pedido AND endpoint_resumo = p_endpoint_resumo AND fim_em IS NULL;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION acompanhe_aviso_parar(bytea, bytea) FROM PUBLIC;

-- 5. Permissões (as mesmas que o papeis.ts aplica a cada implantação, papeis-regras.ts): as duas funções só da loja
--    (FUNCOES_DA_LOJA); a gestão sem acesso às tabelas; o worker lê, termina e esvazia a inscrição (não cria) e cria e anda os
--    envios (sem apagar).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON acompanhe_aviso_inscricao, acompanhe_aviso_envio FROM erp_app;
    REVOKE EXECUTE ON FUNCTION acompanhe_aviso_ligar(bytea, text, text, text, bytea), acompanhe_aviso_parar(bytea, bytea) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT SELECT, UPDATE ON acompanhe_aviso_inscricao TO erp_worker;
    REVOKE INSERT, DELETE, TRUNCATE, REFERENCES, TRIGGER ON acompanhe_aviso_inscricao FROM erp_worker;
    GRANT SELECT, INSERT, UPDATE ON acompanhe_aviso_envio TO erp_worker;
    REVOKE DELETE, TRUNCATE, REFERENCES, TRIGGER ON acompanhe_aviso_envio FROM erp_worker;
    GRANT USAGE, SELECT ON SEQUENCE acompanhe_aviso_envio_id_seq TO erp_worker;
    REVOKE EXECUTE ON FUNCTION acompanhe_aviso_ligar(bytea, text, text, text, bytea), acompanhe_aviso_parar(bytea, bytea) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION acompanhe_aviso_ligar(bytea, text, text, text, bytea), acompanhe_aviso_parar(bytea, bytea) TO erp_loja;
  END IF;
END $$;
