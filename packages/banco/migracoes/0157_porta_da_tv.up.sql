-- A porta da TV (ideia 28, "senha para todos", PR 4; T4 real, parte 1; decisão 0077). A TV de retirada (a tela Preparando e
-- Pronto do app do totem, `apps/totem/app/painel`) passa a ter identidade própria, no MESMO molde do totem pareado (0118):
--   - quem pode (ação `tvs.gerenciar`), logado na gestão, cadastra a TV pelo nome e recebe um código de 10 caracteres (sem 0,
--     O, 1, I nem L) que vale 10 minutos e serve uma vez só; "Gerar outro código" encerra o anterior. A gestão guarda só o
--     sal e o resumo; a hora do código é sempre a do banco (gatilho);
--   - na TV (o app do totem, papel `erp_totem`), alguém digita o código; o app sorteia o token do aparelho e chama as duas
--     etapas estreitas (SECURITY DEFINER, caminho de busca fixo), em transações separadas, como a 0118: desfazer a
--     transação não apaga a tentativa, e só o aparelho que começou a tentativa (o mesmo resumo do token) a termina;
--   - limites do pareamento no banco, os mesmos números do totem (H37): 10 por IP a cada 10 minutos, sem IP recusado, 20
--     erros em 15 minutos só avisam, teto de 500 em 15 minutos;
--   - revogada, a TV perde o acesso na hora e nunca volta (outro aparelho é outro cadastro). Nada se apaga (RC-17).
-- POR QUE tabelas próprias e não uma coluna "tipo" no totem: o token da TV não pode abrir nenhuma porta do totem (cardápio,
-- pedido, Pix, conta do app). A TV fica na parede, à vista de todos; quem tirar o cookie dela só consegue a fila de senhas.
-- O token do totem também não abre a fila (cada tabela, o seu token).
--
-- A fila (painel_fila): a ÚNICA leitura da TV. Pelo resumo do token, confere a TV (pareada, não revogada) e devolve, da
-- unidade DELA (nunca de um parâmetro), só: o número da senha do dia, a situação (preparando ou pronto), a hora em que ficou
-- pronta (para os 5 minutos no Pronto), o modo (aqui ou levar) e a origem (totem, app ou balcão). Nada de nome (nem com a
-- escolha do PR 3), itens, valores, telefone, mesa (entra no PR 6) nem número de pedido ou de qualquer linha interna.
-- O papel erp_totem continua sem ler as tabelas das senhas, das TVs e dos tickets da produção para isso: só a função.

-- Com uma transação parada na frente (uma venda aberta segura a linha da pessoa, e as chaves estrangeiras novas pedem as tabelas
-- usuario e unidade), desiste em 5 segundos em vez de segurar as vendas esperando a vez, como a 0149 e a 0152.
SET LOCAL lock_timeout = '5s';

-- 1. As TVs, por unidade (como o totem da 0118). Nome único entre as que valem (não revogadas) da unidade.
CREATE TABLE painel_tv (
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
  CONSTRAINT painel_tv_pareada_junto CHECK (
    (pareado_em IS NULL) = (pareado_por IS NULL) AND (pareado_em IS NULL) = (token_resumo IS NULL) AND (pareado_em IS NULL) = (codigo_id IS NULL)
  ),
  CONSTRAINT painel_tv_revogada_junto CHECK ((revogado_em IS NULL) = (revogado_por IS NULL)),
  CONSTRAINT painel_tv_ordem CHECK ((pareado_em IS NULL OR pareado_em >= criado_em) AND (revogado_em IS NULL OR revogado_em >= criado_em))
);
CREATE UNIQUE INDEX painel_tv_nome_vigente ON painel_tv (unidade_id, lower(nome)) WHERE revogado_em IS NULL;
CREATE INDEX painel_tv_unidade ON painel_tv (unidade_id, criado_em);

-- 2. Os códigos de pareamento. Um aberto por TV (índice único parcial; o domínio encerra o anterior na mesma transação).
CREATE TABLE painel_tv_codigo (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tv_id        integer NOT NULL REFERENCES painel_tv (id),
  sal          bytea NOT NULL CHECK (octet_length(sal) = 16),
  resumo       bytea NOT NULL CHECK (octet_length(resumo) = 32),
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  criado_por   integer NOT NULL REFERENCES usuario (id),
  expira_em    timestamptz NOT NULL,
  encerrado_em timestamptz,
  encerramento text CHECK (encerramento IN ('usado', 'substituido', 'vencido', 'revogado')),
  tentativa_id bigint,
  CONSTRAINT painel_tv_codigo_encerrado CHECK ((encerrado_em IS NULL) = (encerramento IS NULL)),
  CONSTRAINT painel_tv_codigo_usado CHECK ((encerramento IS NOT DISTINCT FROM 'usado') = (tentativa_id IS NOT NULL)),
  CONSTRAINT painel_tv_codigo_prazo CHECK (expira_em > criado_em AND expira_em <= criado_em + interval '10 minutes')
);
CREATE UNIQUE INDEX painel_tv_codigo_aberto ON painel_tv_codigo (tv_id) WHERE encerrado_em IS NULL;
CREATE INDEX painel_tv_codigo_criado ON painel_tv_codigo (criado_em);
ALTER TABLE painel_tv ADD CONSTRAINT painel_tv_codigo_usado_fk FOREIGN KEY (codigo_id) REFERENCES painel_tv_codigo (id);
-- A hora do código é sempre a do banco: o que vier no INSERT é ignorado (sem código "do futuro").
CREATE FUNCTION painel_tv_codigo_hora_do_banco() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  NEW.criado_em := clock_timestamp();
  NEW.expira_em := NEW.criado_em + interval '10 minutes';
  RETURN NEW;
END $$;
CREATE TRIGGER painel_tv_codigo_hora_do_banco BEFORE INSERT ON painel_tv_codigo FOR EACH ROW EXECUTE FUNCTION painel_tv_codigo_hora_do_banco();

-- 3. As tentativas de pareamento (como a totem_tentativa da 0118): o código que bateu (nunca mostrado à TV), o resumo do token
--    que o aparelho vai guardar se der certo, o resumo do IP (nunca o IP) e o resultado, dado na segunda etapa.
CREATE TABLE painel_tv_tentativa (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  criada_em     timestamptz NOT NULL DEFAULT clock_timestamp(),
  criada_xid    xid8 NOT NULL DEFAULT pg_current_xact_id(),
  origem_resumo text NOT NULL CHECK (origem_resumo ~ '^[0-9a-f]{64}$'),
  codigo_id     bigint REFERENCES painel_tv_codigo (id),
  token_resumo  text CHECK (token_resumo ~ '^[0-9a-f]{64}$'),
  resultado     text NOT NULL DEFAULT 'pendente'
    CHECK (resultado IN ('pendente', 'bloqueado', 'pareou', 'errado', 'vencido', 'usado', 'substituido', 'revogado')),
  avaliada_em   timestamptz,
  CONSTRAINT painel_tv_tentativa_avaliada CHECK ((resultado IN ('pendente', 'bloqueado')) = (avaliada_em IS NULL)),
  CONSTRAINT painel_tv_tentativa_token CHECK ((resultado = 'bloqueado') = (token_resumo IS NULL))
);
CREATE INDEX painel_tv_tentativa_quando ON painel_tv_tentativa (criada_em);
CREATE INDEX painel_tv_tentativa_origem ON painel_tv_tentativa (origem_resumo, criada_em);
ALTER TABLE painel_tv_codigo ADD CONSTRAINT painel_tv_codigo_tentativa FOREIGN KEY (tentativa_id) REFERENCES painel_tv_tentativa (id);

-- 4. Só os passos permitidos (RC-17): nada se apaga, nada se esvazia.
CREATE FUNCTION painel_tv_so_avanca() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.unidade_id, NEW.nome, NEW.criado_em, NEW.criado_por) IS DISTINCT FROM (OLD.id, OLD.unidade_id, OLD.nome, OLD.criado_em, OLD.criado_por) THEN
    RAISE EXCEPTION 'O cadastro da TV não muda (revogue e cadastre outra).' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.revogado_em IS NOT NULL THEN
    RAISE EXCEPTION 'TV revogada não muda mais.' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.pareado_em, NEW.pareado_por, NEW.token_resumo, NEW.codigo_id) IS DISTINCT FROM (OLD.pareado_em, OLD.pareado_por, OLD.token_resumo, OLD.codigo_id) THEN
    IF OLD.pareado_em IS NOT NULL OR NEW.revogado_em IS NOT NULL THEN
      RAISE EXCEPTION 'A TV é pareada uma vez só.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER painel_tv_so_avanca BEFORE UPDATE OR DELETE ON painel_tv FOR EACH ROW EXECUTE FUNCTION painel_tv_so_avanca();
CREATE TRIGGER painel_tv_sem_truncate BEFORE TRUNCATE ON painel_tv FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION painel_tv_codigo_so_encerra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.encerrado_em IS NOT NULL OR NEW.encerrado_em IS NULL
     OR (NEW.id, NEW.tv_id, NEW.sal, NEW.resumo, NEW.criado_em, NEW.criado_por, NEW.expira_em) IS DISTINCT FROM
        (OLD.id, OLD.tv_id, OLD.sal, OLD.resumo, OLD.criado_em, OLD.criado_por, OLD.expira_em) THEN
    RAISE EXCEPTION 'O código da TV só é encerrado, uma vez (usado, trocado, vencido ou revogado).' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.encerramento = 'vencido' AND NEW.encerrado_em <> OLD.expira_em THEN
    RAISE EXCEPTION 'Código vencido fica marcado com a hora em que venceu.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.encerramento <> 'vencido' AND OLD.expira_em <= NEW.encerrado_em THEN
    RAISE EXCEPTION 'Código já vencido só pode ser marcado como vencido.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER painel_tv_codigo_so_encerra BEFORE UPDATE OR DELETE ON painel_tv_codigo FOR EACH ROW EXECUTE FUNCTION painel_tv_codigo_so_encerra();
CREATE TRIGGER painel_tv_codigo_sem_truncate BEFORE TRUNCATE ON painel_tv_codigo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

CREATE FUNCTION painel_tv_tentativa_so_avalia() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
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
CREATE TRIGGER painel_tv_tentativa_so_avalia BEFORE UPDATE OR DELETE ON painel_tv_tentativa FOR EACH ROW EXECUTE FUNCTION painel_tv_tentativa_so_avalia();
CREATE TRIGGER painel_tv_tentativa_sem_truncate BEFORE TRUNCATE ON painel_tv_tentativa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 5. Primeira etapa (a TV): registra a tentativa e confere o código, sem dizer o resultado. As mesmas regras e os mesmos
--    números do totem (0118, item 6): só em READ COMMITTED, uma por transação, sem IP recusada, 10 por IP em 10 minutos, teto
--    de 500 em 15 minutos, 20 erros em 15 minutos avisam quem gerencia as TVs (um aviso por unidade com TV a cada hora) sem
--    bloquear. Percorre todos os códigos do último dia, sem parar no primeiro. Devolve a tentativa, ou nulo quando bloqueada.
CREATE FUNCTION painel_pareamento_tentar(p_codigo text, p_token_resumo text, p_origem_resumo text) RETURNS bigint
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
    RAISE EXCEPTION 'A tentativa de pareamento da TV só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_token_resumo IS NULL OR p_token_resumo !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Resumo do token da TV inválido.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_origem_resumo IS NULL OR p_origem_resumo !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'Origem desconhecida: sem o IP, o pareamento é recusado.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM painel_tv_tentativa t WHERE t.criada_em >= now() AND t.criada_xid = pg_current_xact_id()) THEN
    RAISE EXCEPTION 'Uma tentativa de pareamento por transação.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('painel_tv_tentativa'));
  SELECT count(*) INTO v_ip FROM painel_tv_tentativa t
  WHERE t.origem_resumo = p_origem_resumo AND t.criada_em > now() - interval '10 minutes' AND t.resultado <> 'bloqueado';
  SELECT count(*), count(*) FILTER (WHERE t.resultado <> 'pareou') INTO v_total, v_erros FROM painel_tv_tentativa t
  WHERE t.criada_em > now() - interval '15 minutes' AND t.resultado <> 'bloqueado';
  IF v_erros >= 20 THEN
    INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em)
    SELECT DISTINCT x.unidade_id, ARRAY['dono', 'administrador', 'gerente_geral', 'programador'], 'painel.pareamento_erros',
           'Muitos códigos de pareamento de TV errados nos últimos 15 minutos. Se não foi alguém da casa, pode ser uma tentativa de ataque. O pareamento continua funcionando.',
           'urgente', 'alerta', now() + interval '7 days'
    FROM painel_tv x
    WHERE x.revogado_em IS NULL
      AND NOT EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'painel.pareamento_erros' AND a.unidade_id = x.unidade_id
                        AND a.criado_em > now() - interval '1 hour');
  END IF;
  IF v_ip >= 10 OR v_total >= 500 THEN
    IF NOT EXISTS (SELECT 1 FROM painel_tv_tentativa t WHERE t.origem_resumo = p_origem_resumo AND t.resultado = 'bloqueado'
                     AND t.criada_em > now() - interval '10 minutes') THEN
      INSERT INTO painel_tv_tentativa (origem_resumo, resultado) VALUES (p_origem_resumo, 'bloqueado');
    END IF;
    RETURN NULL;
  END IF;
  IF v_codigo ~ '^[2-9A-HJKMNP-Z]{10}$' THEN
    SELECT max(c.id) INTO v_bateu FROM painel_tv_codigo c
    WHERE c.criado_em > now() - interval '1 day' AND sha256(c.sal || convert_to(v_codigo, 'UTF8')) = c.resumo;
  END IF;
  INSERT INTO painel_tv_tentativa (origem_resumo, codigo_id, token_resumo) VALUES (p_origem_resumo, v_bateu, p_token_resumo) RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- 6. Segunda etapa (a TV), em OUTRA transação, com o MESMO resumo do token da primeira (0118, item 7). Sob a trava da TV e do
--    código: o primeiro que usar leva. Grava o pareamento, marca o código e a tentativa, registra na auditoria (autor: quem
--    gerou o código, ou o autor técnico do totem quando não bateu com nenhum) e devolve a TV pareada, ou nenhuma linha.
CREATE FUNCTION painel_pareamento_usar(p_tentativa bigint, p_token_resumo text) RETURNS TABLE (id integer, unidade_id integer, nome text)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  t painel_tv_tentativa%ROWTYPE;
  c painel_tv_codigo%ROWTYPE;
  x painel_tv%ROWTYPE;
  v_resultado text;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O uso do código da TV só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO t FROM painel_tv_tentativa y WHERE y.id = p_tentativa FOR UPDATE;
  IF NOT FOUND OR t.resultado <> 'pendente' OR t.token_resumo IS DISTINCT FROM p_token_resumo OR t.criada_xid = pg_current_xact_id()
     OR pg_xact_status(t.criada_xid) IS DISTINCT FROM 'committed' THEN
    RETURN;
  END IF;
  IF t.codigo_id IS NULL THEN
    v_resultado := 'errado';
  ELSE
    -- Sempre nesta ordem (a TV, depois o código), a mesma da gestão.
    SELECT * INTO x FROM painel_tv y WHERE y.id = (SELECT z.tv_id FROM painel_tv_codigo z WHERE z.id = t.codigo_id) FOR UPDATE;
    SELECT * INTO c FROM painel_tv_codigo y WHERE y.id = t.codigo_id FOR UPDATE;
    IF c.encerrado_em IS NOT NULL THEN
      v_resultado := c.encerramento;
    ELSIF c.expira_em <= now() THEN
      v_resultado := 'vencido';
      UPDATE painel_tv_codigo y SET encerrado_em = y.expira_em, encerramento = 'vencido' WHERE y.id = c.id;
    ELSIF x.revogado_em IS NOT NULL THEN
      v_resultado := 'revogado';
    ELSIF x.pareado_em IS NOT NULL OR EXISTS (SELECT 1 FROM painel_tv y WHERE y.token_resumo = t.token_resumo) THEN
      v_resultado := 'usado';
    ELSE
      v_resultado := 'pareou';
    END IF;
  END IF;
  IF v_resultado = 'pareou' THEN
    UPDATE painel_tv y SET pareado_em = now(), pareado_por = c.criado_por, token_resumo = t.token_resumo, codigo_id = c.id WHERE y.id = x.id;
    UPDATE painel_tv_codigo y SET encerrado_em = now(), encerramento = 'usado', tentativa_id = t.id WHERE y.id = c.id;
  END IF;
  UPDATE painel_tv_tentativa y SET resultado = v_resultado, avaliada_em = now() WHERE y.id = t.id;
  INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
  VALUES (CASE WHEN t.codigo_id IS NOT NULL THEN c.criado_por ELSE (SELECT u.id FROM usuario u WHERE u.login = 'sistema.totem') END,
          'painel.parear', CASE WHEN v_resultado = 'pareou' THEN 'permitido' ELSE 'falhou' END, 'painel_tv',
          CASE WHEN t.codigo_id IS NOT NULL THEN x.id::text END,
          jsonb_build_object('tentativa', t.id, 'codigo', t.codigo_id, 'resultado', v_resultado));
  IF v_resultado = 'pareou' THEN
    RETURN QUERY SELECT x.id, x.unidade_id, x.nome;
  END IF;
END $$;

-- 7. A TV do token (pelo resumo): pareada e não revogada. O app do totem não lê a tabela.
CREATE FUNCTION painel_do_token(p_token_resumo text) RETURNS TABLE (id integer, unidade_id integer, nome text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id, t.unidade_id, t.nome FROM painel_tv t
  WHERE t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
$$;

-- 8. A recusa de acesso da TV na auditoria (como totem_acesso_recusado): sempre com o autor técnico do totem (o app da TV é o
--    do totem), só os motivos conhecidos, e só aponta uma TV que existe.
CREATE FUNCTION painel_acesso_recusado(p_motivo text, p_tv integer, p_ip text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF p_motivo IS NULL OR p_motivo NOT IN ('sem_token', 'token_invalido', 'outra_unidade') THEN
    RAISE EXCEPTION 'Motivo de recusa da TV desconhecido.' USING ERRCODE = 'check_violation';
  END IF;
  IF p_tv IS NOT NULL AND NOT EXISTS (SELECT 1 FROM painel_tv t WHERE t.id = p_tv) THEN
    RAISE EXCEPTION 'TV desconhecida.' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes, ip)
  VALUES ((SELECT u.id FROM usuario u WHERE u.login = 'sistema.totem'), 'painel.acesso', 'recusado', 'painel_tv', p_tv::text,
          jsonb_build_object('motivo', p_motivo), left(p_ip, 64));
END $$;

-- 9. A fila da TV. Confere a TV pelo resumo do token (pareada e não revogada; senão, erro 42501, e nada sai) e lê só a unidade
--    dela, no dia dela (o fuso da unidade, o mesmo dia da senha). Entram as senhas do dia de pedido para levar ou comer aqui
--    (`pedido.tipo` balcão ou retirada; nunca a entrega da loja online), ainda não encerrado (pedido_fim) e ainda não
--    entregue pela casa em todas as rodadas enviadas (a mesma regra das retiradas: "Entregue" da rodada, ou "Entregue" de
--    tudo, ou de cada área quando a rodada é retirada em partes). A situação vem da produção, pelo último toque que vale de
--    cada item que passa por ela, que ainda vale (não tirado do pedido) e cuja rodada ainda não foi entregue: todos prontos
--    para o cliente, "pronto", com a hora do último desses toques; senão, "preparando". Pronto para o cliente é a regra de
--    areasDasRodadas (retiradas.ts): na cafeteria, "pronto" ou "enviado"; na cozinha, "enviado" ("subiu" pelo Elevador) ou,
--    na unidade sem Elevador, também "pronto". Pedido sem nada pendente na produção fica pronto desde a senha.
--    O "pronto" sai depois de 5 minutos (MINUTOS_NO_PRONTO do painel; decisão do responsável de 25/12/2026). Tetos contra
--    resposta enorme num dia anormal: as 150 senhas mais antigas em preparo e as 50 prontas mais recentes. A ordem: em
--    preparo pela hora da senha (a mais antiga primeiro); prontas pela hora em que ficaram prontas (a mais recente primeiro).
CREATE FUNCTION painel_fila(p_token_resumo text)
RETURNS TABLE (senha integer, situacao text, pronto_em timestamptz, modo text, origem text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_unidade integer;
  v_dia date;
  v_elevador boolean;
BEGIN
  IF p_token_resumo IS NOT NULL AND p_token_resumo ~ '^[0-9a-f]{64}$' THEN
    SELECT t.unidade_id, (now() AT TIME ZONE u.fuso_horario)::date INTO v_unidade, v_dia
    FROM painel_tv t JOIN unidade u ON u.id = t.unidade_id
    WHERE t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL;
  END IF;
  IF v_unidade IS NULL THEN
    RAISE EXCEPTION 'TV não pareada ou revogada.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- O Elevador (a regra de areasDasRodadas, retiradas.ts): com uma estação da unidade, não revogada, na tela "elevador", a
  -- comida da cozinha só está pronta para o cliente quando sobe ("enviado"); o "pronto" na chapa ainda não chegou ao balcão.
  v_elevador := EXISTS (
    SELECT 1 FROM estacao e
    JOIN LATERAL (SELECT x.tela FROM estacao_tela x WHERE x.estacao_id = e.id ORDER BY x.id DESC LIMIT 1) t ON true
    WHERE e.unidade_id = v_unidade AND e.revogada_em IS NULL AND t.tela = 'elevador');
  RETURN QUERY
  WITH s AS (
    SELECT s.pedido_id, s.numero, s.em, p.tipo, o.pedido_id IS NOT NULL AS online, o.ponto_de_venda
    FROM pedido_senha s
    JOIN pedido p ON p.id = s.pedido_id
    LEFT JOIN loja_pedido o ON o.pedido_id = s.pedido_id
    WHERE s.unidade_id = v_unidade AND s.dia = v_dia
      AND p.tipo IN ('balcao', 'retirada')
      AND o.receber IS DISTINCT FROM 'entrega'
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = s.pedido_id)
  ),
  -- Cada rodada enviada do pedido e se a casa já a entregou (a regra de entregasDasRodadas, retiradas.ts).
  rodada AS (
    SELECT s.pedido_id, ro.id AS rodada_id,
      EXISTS (SELECT 1 FROM pedido_rodada_entregue pe WHERE pe.rodada_id = ro.id)
      OR (EXISTS (SELECT 1 FROM producao_ticket t JOIN producao_ticket_item i ON i.ticket_id = t.id JOIN pedido_item pi ON pi.id = i.pedido_item_id
                  WHERE t.rodada_id = ro.id
                    AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade)
          AND (EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento e ON e.retirada_id = rt.id AND e.tipo = 'entregue'
                       WHERE rt.rodada_id = ro.id AND rt.parte = 'tudo')
               OR (coalesce((SELECT m.modo FROM pedido_rodada_receber m WHERE m.rodada_id = ro.id ORDER BY m.id DESC LIMIT 1), 'junto') = 'partes'
                   AND NOT EXISTS (
                     SELECT 1 FROM producao_ticket t JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
                       JOIN producao_ticket_item i ON i.ticket_id = t.id JOIN pedido_item pi ON pi.id = i.pedido_item_id
                     WHERE t.rodada_id = ro.id
                       AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade
                       AND NOT EXISTS (SELECT 1 FROM retirada rt JOIN retirada_evento e ON e.retirada_id = rt.id AND e.tipo = 'entregue'
                                       WHERE rt.rodada_id = ro.id AND rt.parte = tp.area))))) AS entregue
    FROM s JOIN pedido_rodada ro ON ro.pedido_id = s.pedido_id AND ro.estado = 'enviada'
  ),
  -- Cada item da produção que ainda vale, das rodadas que a casa ainda não entregou (a rodada entregue não segura a
  -- situação), e se ele já está pronto para o cliente pelo último toque que vale (não é "desfeito" nem foi desfeito; sem
  -- toque, não está): na cafeteria, "pronto" ou "enviado"; na cozinha, "enviado", ou "pronto" quando a unidade não tem
  -- Elevador (a mesma conta de areasDasRodadas).
  item AS (
    SELECT r.pedido_id, v.em,
      coalesce(CASE WHEN tp.area = 'cozinha' THEN v.situacao = 'enviado' OR (v.situacao = 'pronto' AND NOT v_elevador)
                    ELSE v.situacao IN ('pronto', 'enviado') END, false) AS pronta
    FROM rodada r
    JOIN producao_ticket t ON t.rodada_id = r.rodada_id
    JOIN tipo_producao tp ON tp.id = t.tipo_producao_id
    JOIN producao_ticket_item i ON i.ticket_id = t.id
    JOIN pedido_item pi ON pi.id = i.pedido_item_id
    LEFT JOIN LATERAL (
      SELECT x.situacao, x.em FROM producao_item_evento x
      WHERE x.ticket_item_id = i.id AND x.situacao <> 'desfeito'
        AND NOT EXISTS (SELECT 1 FROM producao_item_evento d WHERE d.desfaz = x.id)
      ORDER BY x.id DESC LIMIT 1) v ON true
    WHERE NOT r.entregue
      AND coalesce((SELECT sum(c.quantidade) FROM pedido_item_cancelamento c WHERE c.pedido_item_id = pi.id), 0) < pi.quantidade
  ),
  fila AS (
    SELECT s.numero, s.em,
      CASE WHEN p.prontos THEN 'pronto' ELSE 'preparando' END AS situacao,
      CASE WHEN p.prontos THEN coalesce(p.ultimo, s.em) END AS pronto_em,
      CASE WHEN s.tipo = 'balcao' AND (NOT s.online OR s.ponto_de_venda = 'totem') THEN 'aqui' ELSE 'levar' END AS modo,
      CASE WHEN NOT s.online THEN 'balcao' WHEN s.ponto_de_venda = 'totem' THEN 'totem' ELSE 'app' END AS origem
    FROM s
    CROSS JOIN LATERAL (
      SELECT coalesce(bool_and(i.pronta), true) AS prontos, max(i.em) AS ultimo
      FROM item i WHERE i.pedido_id = s.pedido_id) p
    WHERE NOT coalesce((SELECT bool_and(r.entregue) FROM rodada r WHERE r.pedido_id = s.pedido_id), false)
  )
  (SELECT f.numero, f.situacao, f.pronto_em, f.modo, f.origem FROM fila f WHERE f.situacao = 'preparando' ORDER BY f.em, f.numero LIMIT 150)
  UNION ALL
  (SELECT f.numero, f.situacao, f.pronto_em, f.modo, f.origem FROM fila f
   WHERE f.situacao = 'pronto' AND f.pronto_em > now() - interval '5 minutes' ORDER BY f.pronto_em DESC, f.numero DESC LIMIT 50);
END $$;

-- 10. Permissões. Nenhuma função nova para PUBLIC. As cinco da TV só para o erp_totem (o app da TV é o do totem; nem a gestão
--    nem o worker: papeis-regras.ts, FUNCOES_DO_TOTEM). A gestão grava o cadastro, os códigos e a revogação, só nas colunas
--    dela, e nunca lê o sal, o resumo do código nem o do token; não lê as tentativas. O worker, nada. Se os papéis já existem,
--    aplica agora (a cada implantação o papeis.ts aplica de novo, pelas listas do papeis-regras.ts).
REVOKE ALL ON FUNCTION painel_pareamento_tentar(text, text, text), painel_pareamento_usar(bigint, text), painel_do_token(text),
  painel_acesso_recusado(text, integer, text), painel_fila(text), painel_tv_so_avanca(), painel_tv_codigo_so_encerra(),
  painel_tv_codigo_hora_do_banco(), painel_tv_tentativa_so_avalia() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON painel_tv, painel_tv_codigo, painel_tv_tentativa FROM erp_app;
    REVOKE EXECUTE ON FUNCTION painel_pareamento_tentar(text, text, text), painel_pareamento_usar(bigint, text), painel_do_token(text),
      painel_acesso_recusado(text, integer, text), painel_fila(text) FROM erp_app;
    GRANT SELECT (id, unidade_id, nome, criado_em, criado_por, pareado_em, pareado_por, revogado_em, revogado_por),
      INSERT (unidade_id, nome, criado_por), UPDATE (revogado_em, revogado_por) ON painel_tv TO erp_app;
    GRANT SELECT (id, tv_id, criado_em, criado_por, expira_em, encerrado_em, encerramento),
      INSERT (tv_id, sal, resumo, criado_por), UPDATE (encerrado_em, encerramento) ON painel_tv_codigo TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON painel_tv, painel_tv_codigo, painel_tv_tentativa FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION painel_pareamento_tentar(text, text, text), painel_pareamento_usar(bigint, text), painel_do_token(text),
      painel_acesso_recusado(text, integer, text), painel_fila(text) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON painel_tv, painel_tv_codigo, painel_tv_tentativa FROM erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE ALL ON painel_tv, painel_tv_codigo, painel_tv_tentativa FROM erp_totem;
    GRANT EXECUTE ON FUNCTION painel_pareamento_tentar(text, text, text), painel_pareamento_usar(bigint, text), painel_do_token(text),
      painel_acesso_recusado(text, integer, text), painel_fila(text) TO erp_totem;
  END IF;
END $$;
