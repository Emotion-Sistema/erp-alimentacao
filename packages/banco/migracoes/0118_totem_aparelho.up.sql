-- Totem de autoatendimento, PR T1a: o aparelho (decisão 0066, item 5; hipóteses H35 e H37). O totem é um aparelho da casa
-- sem pessoa logada, no molde da estação da cozinha (token só pelo resumo, revogação) e do código de uso único da loja
-- online (migração 0079: sal e resumo, duas etapas no banco, limite de tentativas no banco):
--   - o gerente, logado na gestão (Configurações, Totens), cadastra o totem pelo nome e recebe um código de 10 caracteres
--     (sem 0, O, 1, I nem L) que vale 10 minutos e serve uma vez só; "Gerar outro código" encerra o anterior. A gestão
--     guarda só o sal e o resumo (SHA-256 de sal + código), nunca o código. A hora do código é sempre a do banco (gatilho);
--   - no totem (apps/totem, PR T3a), alguém digita o código; o app sorteia o token do aparelho e chama duas funções
--     estreitas (SECURITY DEFINER, caminho de busca fixo): totem_pareamento_tentar (registra a tentativa com o resumo do
--     token e o resumo do IP, e confere o código, SEM dizer o resultado) e, em OUTRA transação, totem_pareamento_usar (com
--     o mesmo resumo do token: dá o resultado e, se bateu, devolve o totem pareado). Em duas etapas pelo mesmo motivo da
--     0079: um papel do totem comprometido poderia desfazer (ROLLBACK) a transação para apagar a tentativa;
--   - limites no banco (H37): por IP, 10 tentativas a cada 10 minutos (antes de parear não existe aparelho para contar;
--     sem IP, recusado); 20 erros em 15 minutos, somando todos, só AVISAM quem gerencia os totens (um aviso por unidade a
--     cada hora) e NÃO bloqueiam o pareamento (bloquear deixaria qualquer um travar o pareamento de todos); um teto alto,
--     500 tentativas em 15 minutos somando todas, só contra encher a tabela. Só em READ COMMITTED (como a 0079);
--   - o token do aparelho fica no banco só pelo resumo (SHA-256 em hexadecimal, como a estação). O totem pareado vale até
--     ser revogado; revogado, nunca volta (outro aparelho é outro cadastro). Um totem é pareado uma vez só;
--   - autor técnico `sistema.totem` (como o `sistema.loja_online` da 0074): nunca entra, sem senha, sem cargo, sem CPF e
--     sem matrícula. As travas da 0081 passam a valer para os dois. É o autor das tentativas que não batem com nenhum
--     código e das recusas de acesso do totem (RC-17: nada sem autor) e, nos próximos PRs, dos pedidos do totem;
--   - o papel de banco do totem (`erp_totem`) só executa as quatro funções do totem (as três do aparelho e a que registra
--     a recusa de acesso, sempre com o autor técnico); nenhuma tabela (papeis-regras.ts, permissoesDoTotem).
-- Nada se apaga: totem revogado, código usado, trocado ou vencido e cada tentativa ficam com o resultado (RC-17).

-- 1. O autor técnico do totem: as travas da 0081 passam a valer para os dois autores técnicos.
ALTER TABLE usuario DROP CONSTRAINT usuario_matricula_obrigatoria;
ALTER TABLE usuario ADD CONSTRAINT usuario_matricula_obrigatoria CHECK (matricula IS NOT NULL OR login IN ('sistema.loja_online', 'sistema.totem'));
ALTER TABLE usuario DROP CONSTRAINT usuario_tecnico_nao_entra;
ALTER TABLE usuario ADD CONSTRAINT usuario_tecnico_nao_entra CHECK (
  lower(login) NOT IN ('sistema.loja_online', 'sistema.totem')
  OR (NOT ativo AND senha_hash IS NULL AND codigo_hash IS NULL AND totp_segredo IS NULL AND totp_pendente IS NULL AND matricula IS NULL)
);

CREATE OR REPLACE FUNCTION usuario_matricula_guardar() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.matricula := CASE WHEN NEW.login IN ('sistema.loja_online', 'sistema.totem') THEN NULL ELSE nextval('public.usuario_matricula_seq') END;
    RETURN NEW;
  END IF;
  IF NEW.matricula IS DISTINCT FROM OLD.matricula THEN
    RAISE EXCEPTION 'a matrícula não muda (pessoa %)', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- As mensagens continuam as da 0081 para o autor técnico da loja ("da loja"); para o do totem, "do totem".
CREATE OR REPLACE FUNCTION usuario_tecnico_guardar() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_de text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF lower(OLD.login) IN ('sistema.loja_online', 'sistema.totem') THEN
      v_de := CASE lower(OLD.login) WHEN 'sistema.totem' THEN 'do totem' ELSE 'da loja' END;
      RAISE EXCEPTION 'o autor técnico % não se apaga', v_de USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF lower(OLD.login) IN ('sistema.loja_online', 'sistema.totem') AND (NEW.login, NEW.nome) IS DISTINCT FROM (OLD.login, OLD.nome) THEN
    v_de := CASE lower(OLD.login) WHEN 'sistema.totem' THEN 'do totem' ELSE 'da loja' END;
    RAISE EXCEPTION 'o autor técnico % não muda de login nem de nome', v_de USING ERRCODE = 'check_violation';
  END IF;
  IF lower(NEW.login) IN ('sistema.loja_online', 'sistema.totem') AND lower(OLD.login) <> lower(NEW.login) THEN
    v_de := CASE lower(NEW.login) WHEN 'sistema.totem' THEN 'do totem' ELSE 'da loja' END;
    RAISE EXCEPTION 'o login % é do autor técnico %', lower(NEW.login), v_de USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION usuario_tecnico_sem_pessoa() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_login text;
BEGIN
  SELECT lower(u.login) INTO v_login FROM usuario u WHERE u.id = NEW.usuario_id AND lower(u.login) IN ('sistema.loja_online', 'sistema.totem');
  IF v_login IS NOT NULL THEN
    RAISE EXCEPTION 'o autor técnico % não é pessoa: sem cargo e sem CPF (%)', CASE v_login WHEN 'sistema.totem' THEN 'do totem' ELSE 'da loja' END, TG_TABLE_NAME
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

INSERT INTO usuario (nome, login, senha_hash, ativo, desligado_em) VALUES ('Totem (sistema)', 'sistema.totem', NULL, false, now());

-- 2. Os totens, por unidade. Nome único entre os que valem (não revogados) da unidade. O pareamento (quando, por quem: o
--    gerente que gerou o código usado; o resumo do token e o código) é gravado uma vez, junto, só pela função
--    totem_pareamento_usar; a revogação (quando, por quem) também uma vez, e depois dela nada muda.
CREATE TABLE totem (
  id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id   integer NOT NULL REFERENCES unidade (id),
  nome         text NOT NULL CHECK (nome = btrim(nome) AND char_length(nome) BETWEEN 2 AND 40),
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  criado_por   integer NOT NULL REFERENCES usuario (id),
  pareado_em   timestamptz,
  pareado_por  integer REFERENCES usuario (id),
  token_resumo text UNIQUE CHECK (token_resumo ~ '^[0-9a-f]{64}$'),
  codigo_id    bigint,
  revogado_em  timestamptz,
  revogado_por integer REFERENCES usuario (id),
  CONSTRAINT totem_pareado_junto CHECK (
    (pareado_em IS NULL) = (pareado_por IS NULL) AND (pareado_em IS NULL) = (token_resumo IS NULL) AND (pareado_em IS NULL) = (codigo_id IS NULL)
  ),
  CONSTRAINT totem_revogado_junto CHECK ((revogado_em IS NULL) = (revogado_por IS NULL)),
  CONSTRAINT totem_ordem CHECK ((pareado_em IS NULL OR pareado_em >= criado_em) AND (revogado_em IS NULL OR revogado_em >= criado_em))
);
CREATE UNIQUE INDEX totem_nome_vigente ON totem (unidade_id, lower(nome)) WHERE revogado_em IS NULL;
CREATE INDEX totem_unidade ON totem (unidade_id, criado_em);

-- 3. Os códigos de pareamento. Um aberto por totem (índice único parcial; o domínio encerra o anterior na mesma transação).
CREATE TABLE totem_codigo (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  totem_id     integer NOT NULL REFERENCES totem (id),
  sal          bytea NOT NULL CHECK (octet_length(sal) = 16),
  resumo       bytea NOT NULL CHECK (octet_length(resumo) = 32),
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  criado_por   integer NOT NULL REFERENCES usuario (id),
  expira_em    timestamptz NOT NULL,
  -- Como acabou: usado pelo totem, trocado por um novo ("Gerar outro código"), vencido ou cancelado com a revogação.
  encerrado_em timestamptz,
  encerramento text CHECK (encerramento IN ('usado', 'substituido', 'vencido', 'revogado')),
  tentativa_id bigint,
  CONSTRAINT totem_codigo_encerrado CHECK ((encerrado_em IS NULL) = (encerramento IS NULL)),
  CONSTRAINT totem_codigo_usado CHECK ((encerramento IS NOT DISTINCT FROM 'usado') = (tentativa_id IS NOT NULL)),
  CONSTRAINT totem_codigo_prazo CHECK (expira_em > criado_em AND expira_em <= criado_em + interval '10 minutes')
);
CREATE UNIQUE INDEX totem_codigo_aberto ON totem_codigo (totem_id) WHERE encerrado_em IS NULL;
CREATE INDEX totem_codigo_criado ON totem_codigo (criado_em);
ALTER TABLE totem ADD CONSTRAINT totem_codigo_usado_fk FOREIGN KEY (codigo_id) REFERENCES totem_codigo (id);
-- A hora do código é sempre a do banco (revisão do PR 430, B1): o que vier no INSERT é ignorado; o código nasce agora e vale
-- 10 minutos. Sem isso, quem grava pela gestão poderia criar um código "do futuro", valendo por semanas.
CREATE FUNCTION totem_codigo_hora_do_banco() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.criado_em := clock_timestamp();
  NEW.expira_em := NEW.criado_em + interval '10 minutes';
  RETURN NEW;
END $$;
CREATE TRIGGER totem_codigo_hora_do_banco BEFORE INSERT ON totem_codigo FOR EACH ROW EXECUTE FUNCTION totem_codigo_hora_do_banco();

-- 4. As tentativas de pareamento. O código que bateu (nunca mostrado ao totem), o resumo do token que o aparelho vai
--    guardar se der certo, o resumo do IP de onde veio (SHA-256 em hexadecimal, nunca o IP) e o resultado, dado na segunda
--    etapa. `criada_xid`: a transação que gravou (a segunda etapa só aceita tentativa de outra transação, já confirmada). A
--    tentativa bloqueada não tem token (não é avaliada).
CREATE TABLE totem_tentativa (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  criada_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  criada_xid   xid8 NOT NULL DEFAULT pg_current_xact_id(),
  origem_resumo text NOT NULL CHECK (origem_resumo ~ '^[0-9a-f]{64}$'),
  codigo_id    bigint REFERENCES totem_codigo (id),
  token_resumo text CHECK (token_resumo ~ '^[0-9a-f]{64}$'),
  resultado    text NOT NULL DEFAULT 'pendente'
    CHECK (resultado IN ('pendente', 'bloqueado', 'pareou', 'errado', 'vencido', 'usado', 'substituido', 'revogado')),
  avaliada_em  timestamptz,
  CONSTRAINT totem_tentativa_avaliada CHECK ((resultado IN ('pendente', 'bloqueado')) = (avaliada_em IS NULL)),
  CONSTRAINT totem_tentativa_token CHECK ((resultado = 'bloqueado') = (token_resumo IS NULL))
);
CREATE INDEX totem_tentativa_quando ON totem_tentativa (criada_em);
CREATE INDEX totem_tentativa_origem ON totem_tentativa (origem_resumo, criada_em);
ALTER TABLE totem_codigo ADD CONSTRAINT totem_codigo_tentativa FOREIGN KEY (tentativa_id) REFERENCES totem_tentativa (id);

-- 5. Só os passos permitidos (RC-17): nada se apaga, nada se esvazia.
CREATE FUNCTION totem_so_avanca() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.unidade_id, NEW.nome, NEW.criado_em, NEW.criado_por) IS DISTINCT FROM (OLD.id, OLD.unidade_id, OLD.nome, OLD.criado_em, OLD.criado_por) THEN
    RAISE EXCEPTION 'O cadastro do totem não muda (revogue e cadastre outro).' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revogado_em IS NOT NULL THEN
    RAISE EXCEPTION 'Totem revogado não muda mais.' USING ERRCODE = 'check_violation';
  END IF;
  -- O pareamento: uma vez só, de "sem nada" para "tudo junto" (a regra totem_pareado_junto confere o resto), nunca na
  -- mesma gravação da revogação.
  IF (NEW.pareado_em, NEW.pareado_por, NEW.token_resumo, NEW.codigo_id) IS DISTINCT FROM (OLD.pareado_em, OLD.pareado_por, OLD.token_resumo, OLD.codigo_id) THEN
    IF OLD.pareado_em IS NOT NULL OR NEW.revogado_em IS NOT NULL THEN
      RAISE EXCEPTION 'O totem é pareado uma vez só.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_so_avanca BEFORE UPDATE OR DELETE ON totem FOR EACH ROW EXECUTE FUNCTION totem_so_avanca();
CREATE TRIGGER totem_sem_truncate BEFORE TRUNCATE ON totem FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION totem_codigo_so_encerra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.encerrado_em IS NOT NULL OR NEW.encerrado_em IS NULL
     OR (NEW.id, NEW.totem_id, NEW.sal, NEW.resumo, NEW.criado_em, NEW.criado_por, NEW.expira_em) IS DISTINCT FROM
        (OLD.id, OLD.totem_id, OLD.sal, OLD.resumo, OLD.criado_em, OLD.criado_por, OLD.expira_em) THEN
    RAISE EXCEPTION 'O código do totem só é encerrado, uma vez (usado, trocado, vencido ou revogado).' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.encerramento = 'vencido' AND NEW.encerrado_em <> OLD.expira_em THEN
    RAISE EXCEPTION 'Código vencido fica marcado com a hora em que venceu.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.encerramento <> 'vencido' AND OLD.expira_em <= NEW.encerrado_em THEN
    RAISE EXCEPTION 'Código já vencido só pode ser marcado como vencido.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_codigo_so_encerra BEFORE UPDATE OR DELETE ON totem_codigo FOR EACH ROW EXECUTE FUNCTION totem_codigo_so_encerra();
CREATE TRIGGER totem_codigo_sem_truncate BEFORE TRUNCATE ON totem_codigo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION totem_tentativa_so_avalia() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.criada_em, NEW.criada_xid, NEW.origem_resumo, NEW.codigo_id, NEW.token_resumo) IS DISTINCT FROM
     (OLD.id, OLD.criada_em, OLD.criada_xid, OLD.origem_resumo, OLD.codigo_id, OLD.token_resumo) THEN
    RAISE EXCEPTION 'A tentativa não muda.' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.resultado <> 'pendente' OR NEW.resultado IN ('pendente', 'bloqueado') THEN
    RAISE EXCEPTION 'A tentativa recebe o resultado uma vez só.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_tentativa_so_avalia BEFORE UPDATE OR DELETE ON totem_tentativa FOR EACH ROW EXECUTE FUNCTION totem_tentativa_so_avalia();
CREATE TRIGGER totem_tentativa_sem_truncate BEFORE TRUNCATE ON totem_tentativa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 6. Primeira etapa, chamada pelo totem: registra a tentativa (com o resumo do token que o aparelho sorteou e o do IP) e
--    confere o código, sem dizer o resultado.
--    - Só em READ COMMITTED; uma tentativa por transação (como a 0079). Sem IP, recusada (origem desconhecida).
--    - Limites (H37 da 0066; revisão do PR 430, M2): por IP, 10 tentativas em 10 minutos; somando todas, um teto alto (500
--      em 15 minutos) só contra encher a tabela. Passou de um deles: no máximo uma linha "bloqueado" por IP a cada 10
--      minutos, e não conta. A tentativa ainda sem resultado conta.
--    - Aviso: 20 tentativas sem sucesso em 15 minutos, somando todas, avisam quem gerencia os totens em cada unidade com
--      totem, no máximo um aviso por unidade a cada hora. O aviso NÃO bloqueia o pareamento.
--    - Compara com os códigos do último dia (abertos ou não, para o registro dizer "vencido" ou "usado"); percorre
--      todos, sem parar no primeiro (o tempo não diz se bateu).
--    Devolve o número da tentativa, ou nulo quando bloqueada.
CREATE FUNCTION totem_pareamento_tentar(p_codigo text, p_token_resumo text, p_origem_resumo text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_codigo text := upper(coalesce(p_codigo, ''));
  v_bateu bigint;
  v_id bigint;
  v_ip integer;
  v_total integer;
  v_erros integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A tentativa de pareamento só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_token_resumo IS NULL OR p_token_resumo !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Resumo do token do totem inválido.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_origem_resumo IS NULL OR p_origem_resumo !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Origem desconhecida: sem o IP, o pareamento é recusado.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM totem_tentativa t WHERE t.criada_em >= now() AND t.criada_xid = pg_current_xact_id()) THEN
    RAISE EXCEPTION 'Uma tentativa de pareamento por transação.' USING ERRCODE = 'check_violation';
  END IF;
  -- Uma de cada vez em todo o sistema: as contagens abaixo (comandos novos, em READ COMMITTED) veem as tentativas já
  -- gravadas de vez.
  PERFORM pg_advisory_xact_lock(hashtext('totem_tentativa'));
  SELECT count(*) INTO v_ip FROM totem_tentativa t
  WHERE t.origem_resumo = p_origem_resumo AND t.criada_em > now() - interval '10 minutes' AND t.resultado <> 'bloqueado';
  SELECT count(*), count(*) FILTER (WHERE t.resultado <> 'pareou') INTO v_total, v_erros FROM totem_tentativa t
  WHERE t.criada_em > now() - interval '15 minutes' AND t.resultado <> 'bloqueado';
  IF v_erros >= 20 THEN
    INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em)
    SELECT DISTINCT x.unidade_id, ARRAY['dono', 'administrador', 'gerente_geral', 'programador'], 'totem.pareamento_erros',
           'Muitos códigos de pareamento de totem errados nos últimos 15 minutos. Se não foi alguém da casa, pode ser uma tentativa de ataque. O pareamento continua funcionando.',
           'urgente', 'alerta', now() + interval '7 days'
    FROM totem x
    WHERE x.revogado_em IS NULL
      AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'totem.pareamento_erros' AND a.unidade_id = x.unidade_id
                        AND a.criado_em > now() - interval '1 hour');
  END IF;
  IF v_ip >= 10 OR v_total >= 500 THEN
    IF NOT EXISTS (SELECT 1 FROM totem_tentativa t WHERE t.origem_resumo = p_origem_resumo AND t.resultado = 'bloqueado'
                     AND t.criada_em > now() - interval '10 minutes') THEN
      INSERT INTO totem_tentativa (origem_resumo, resultado) VALUES (p_origem_resumo, 'bloqueado');
    END IF;
    RETURN NULL;
  END IF;
  IF v_codigo ~ '^[2-9A-HJKMNP-Z]{10}$' THEN
    SELECT max(c.id) INTO v_bateu FROM totem_codigo c
    WHERE c.criado_em > now() - interval '1 day' AND sha256(c.sal || convert_to(v_codigo, 'UTF8')) = c.resumo;
  END IF;
  INSERT INTO totem_tentativa (origem_resumo, codigo_id, token_resumo) VALUES (p_origem_resumo, v_bateu, p_token_resumo) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- 7. Segunda etapa, chamada pelo totem em OUTRA transação, com o MESMO resumo do token da primeira (revisão do PR 430, B6: só
--    o aparelho que começou a tentativa sabe o token; com outro, a tentativa nem é avaliada e continua esperando o dono).
--    Só aceita tentativa ainda sem resultado e já gravada de vez por uma transação anterior (desfazer a transação não apaga
--    tentativa nenhuma). Sob a trava do totem e do código: o primeiro que usar leva; os outros recebem "não". Grava o
--    pareamento, marca o código como usado e a tentativa com o resultado, e registra na auditoria: autor é o gerente que
--    gerou o código (quando bateu) ou o autor técnico do totem (quando não bateu com nenhum). Devolve o totem pareado (na
--    mesma transação: sem segunda consulta que uma revogação no meio deixaria vazia), ou nenhuma linha.
CREATE FUNCTION totem_pareamento_usar(p_tentativa bigint, p_token_resumo text) RETURNS TABLE (id integer, unidade_id integer, nome text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  t totem_tentativa%ROWTYPE;
  c totem_codigo%ROWTYPE;
  x totem%ROWTYPE;
  v_resultado text;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O uso do código do totem só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO t FROM totem_tentativa y WHERE y.id = p_tentativa FOR UPDATE;
  IF NOT FOUND OR t.resultado <> 'pendente' OR t.token_resumo IS DISTINCT FROM p_token_resumo OR t.criada_xid = pg_current_xact_id()
     OR pg_xact_status(t.criada_xid) IS DISTINCT FROM 'committed' THEN
    RETURN;
  END IF;
  IF t.codigo_id IS NULL THEN
    v_resultado := 'errado';
  ELSE
    -- Sempre nesta ordem (o totem, depois o código), a mesma da gestão: duas tentativas do mesmo código não se travam.
    SELECT * INTO x FROM totem y WHERE y.id = (SELECT z.totem_id FROM totem_codigo z WHERE z.id = t.codigo_id) FOR UPDATE;
    SELECT * INTO c FROM totem_codigo y WHERE y.id = t.codigo_id FOR UPDATE;
    IF c.encerrado_em IS NOT NULL THEN
      v_resultado := c.encerramento;
    ELSIF c.expira_em <= now() THEN
      v_resultado := 'vencido';
      UPDATE totem_codigo y SET encerrado_em = y.expira_em, encerramento = 'vencido' WHERE y.id = c.id;
    ELSIF x.revogado_em IS NOT NULL THEN
      v_resultado := 'revogado';
    ELSIF x.pareado_em IS NOT NULL OR EXISTS (SELECT 1 FROM totem y WHERE y.token_resumo = t.token_resumo) THEN
      v_resultado := 'usado';
    ELSE
      v_resultado := 'pareou';
    END IF;
  END IF;
  IF v_resultado = 'pareou' THEN
    UPDATE totem y SET pareado_em = now(), pareado_por = c.criado_por, token_resumo = t.token_resumo, codigo_id = c.id WHERE y.id = x.id;
    UPDATE totem_codigo y SET encerrado_em = now(), encerramento = 'usado', tentativa_id = t.id WHERE y.id = c.id;
  END IF;
  UPDATE totem_tentativa y SET resultado = v_resultado, avaliada_em = now() WHERE y.id = t.id;
  INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
  VALUES (CASE WHEN t.codigo_id IS NOT NULL THEN c.criado_por ELSE (SELECT u.id FROM usuario u WHERE u.login = 'sistema.totem') END,
          'totem.parear', CASE WHEN v_resultado = 'pareou' THEN 'permitido' ELSE 'falhou' END, 'totem',
          CASE WHEN t.codigo_id IS NOT NULL THEN x.id::text END,
          jsonb_build_object('tentativa', t.id, 'codigo', t.codigo_id, 'resultado', v_resultado));
  IF v_resultado = 'pareou' THEN
    RETURN QUERY SELECT x.id, x.unidade_id, x.nome;
  END IF;
END $$;

-- 8. O totem do token (pelo resumo): pareado e não revogado. O totem não lê a tabela.
CREATE FUNCTION totem_do_token(p_token_resumo text) RETURNS TABLE (id integer, unidade_id integer, nome text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id, t.unidade_id, t.nome FROM totem t
  WHERE t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
$$;

-- 9. A recusa de acesso do totem na auditoria (revisão do PR 430, B5): o papel do totem não grava na auditoria direto; esta
--    função grava, sempre com o autor técnico do totem, só os motivos conhecidos, e só aponta um totem que existe.
CREATE FUNCTION totem_acesso_recusado(p_motivo text, p_totem integer, p_ip text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_motivo IS NULL OR p_motivo NOT IN ('sem_token', 'token_invalido', 'outra_unidade') THEN
    RAISE EXCEPTION 'Motivo de recusa do totem desconhecido.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_totem IS NOT NULL AND NOT EXISTS (SELECT 1 FROM totem t WHERE t.id = p_totem) THEN
    RAISE EXCEPTION 'Totem desconhecido.' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes, ip)
  VALUES ((SELECT u.id FROM usuario u WHERE u.login = 'sistema.totem'), 'totem.acesso', 'recusado', 'totem', p_totem::text,
          jsonb_build_object('motivo', p_motivo), left(p_ip, 64));
END $$;

-- 10. Permissões. Funções novas: nenhuma para PUBLIC; as quatro do totem só para o erp_totem (nem a gestão nem o worker:
--    papeis-regras.ts). A gestão grava o cadastro, os códigos e a revogação, só nas colunas dela (o código sem a hora, que
--    é do banco), e nunca lê o sal, o resumo do código nem o do token; não lê as tentativas. O worker nada, por enquanto. Se
--    os papéis já existem, aplica agora (a cada implantação o papeis.ts aplica de novo, pelas listas do papeis-regras.ts).
REVOKE ALL ON FUNCTION totem_pareamento_tentar(text, text, text), totem_pareamento_usar(bigint, text), totem_do_token(text),
  totem_acesso_recusado(text, integer, text), totem_so_avanca(), totem_codigo_so_encerra(), totem_codigo_hora_do_banco(),
  totem_tentativa_so_avalia() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON totem, totem_codigo, totem_tentativa FROM erp_app;
    REVOKE EXECUTE ON FUNCTION totem_pareamento_tentar(text, text, text), totem_pareamento_usar(bigint, text), totem_do_token(text),
      totem_acesso_recusado(text, integer, text) FROM erp_app;
    GRANT SELECT (id, unidade_id, nome, criado_em, criado_por, pareado_em, pareado_por, revogado_em, revogado_por),
      INSERT (unidade_id, nome, criado_por), UPDATE (revogado_em, revogado_por) ON totem TO erp_app;
    GRANT SELECT (id, totem_id, criado_em, criado_por, expira_em, encerrado_em, encerramento),
      INSERT (totem_id, sal, resumo, criado_por), UPDATE (encerrado_em, encerramento) ON totem_codigo TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON totem, totem_codigo, totem_tentativa FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION totem_pareamento_tentar(text, text, text), totem_pareamento_usar(bigint, text), totem_do_token(text),
      totem_acesso_recusado(text, integer, text) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_pareamento_tentar(text, text, text), totem_pareamento_usar(bigint, text), totem_do_token(text),
      totem_acesso_recusado(text, integer, text) TO erp_totem;
  END IF;
END $$;
