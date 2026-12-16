-- Desconto de funcionário escolhido a dedo pela gerência (decisão 0062; ideia 19 do cliente, responsável em 15/12/2026).
-- Até aqui o desconto dependia do cargo: no caixa ficavam de fora os sócios e o administrador (por causa do segundo fator)
-- e na loja online todo cargo ativo tinha (H15 da 0059, revista na 0061). Agora cada pessoa tem uma chave "Desconto de
-- funcionário: sim / não" no cadastro, que só os sócios e o administrador mudam (ação funcionarios.desconto). Uma regra
-- só, no banco (funcionario_tem_desconto), para o caixa e para a loja online:
--   tem o desconto = cadastro ativo, com algum cargo vigente, não é o autor técnico da loja e a chave está "sim".
-- Desligar vale na hora, nos dois canais, inclusive no vínculo já ligado na conta da loja (o vínculo continua existindo e
-- só é ignorado: ligar a chave de novo devolve o desconto sem código novo). Gerar o código de uso único (0061) também
-- exige a chave "sim" (no domínio) e usá-lo também (loja_codigo_usar, resultado novo "sem_desconto").
-- Nada se apaga (RC-17): cada mudança da chave fica em funcionario_desconto_chave_mudanca (quem, quando, de que valor para
-- que valor), gravada pelo próprio banco a cada mudança, e na auditoria (pelo domínio).

-- 1. A chave de cada pessoa. Sem linha = "não". `origem`: o valor inicial desta migração, o padrão ao receber o primeiro
--    cargo (cadastro) ou a escolha da gerência.
CREATE TABLE funcionario_desconto_chave (
  usuario_id integer PRIMARY KEY REFERENCES usuario (id),
  ligado     boolean NOT NULL,
  origem     text NOT NULL CHECK (origem IN ('migracao', 'cadastro', 'gerencia')),
  mudado_em  timestamptz NOT NULL DEFAULT clock_timestamp(),
  mudado_por integer REFERENCES usuario (id),
  CONSTRAINT funcionario_desconto_chave_autor CHECK (origem <> 'gerencia' OR mudado_por IS NOT NULL)
);

-- 2. O histórico das mudanças pela gerência (só inserção).
CREATE TABLE funcionario_desconto_chave_mudanca (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id integer NOT NULL REFERENCES usuario (id),
  antes      boolean NOT NULL,
  depois     boolean NOT NULL,
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT funcionario_desconto_chave_mudanca_muda CHECK (antes <> depois)
);
CREATE INDEX funcionario_desconto_chave_mudanca_pessoa ON funcionario_desconto_chave_mudanca (usuario_id, em);
CREATE TRIGGER funcionario_desconto_chave_mudanca_imutavel BEFORE UPDATE OR DELETE ON funcionario_desconto_chave_mudanca
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER funcionario_desconto_chave_mudanca_sem_truncate BEFORE TRUNCATE ON funcionario_desconto_chave_mudanca
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. O valor inicial (resposta do responsável, 15/12/2026): "sim" para quem está ativo e tem algum cargo vigente que não
--    seja o de contador (o contador externo não tem desconto); quem só tem o cargo de contador fica "não". Quem não tem
--    cargo vigente, o desligado e o autor técnico da loja ficam SEM linha, que também vale "não" (revisão da 0062, H2): se
--    ganharem cargo depois, seguem o padrão de quem entra novo (item 5), como qualquer pessoa nova. Antes dos gatilhos
--    abaixo (que recusam a origem "migracao").
INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem, mudado_em)
SELECT u.id,
       EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL AND p.perfil_codigo <> 'contador'),
       'migracao', now()
FROM usuario u
WHERE u.ativo AND u.login <> 'sistema.loja_online'
  AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL);

-- 4. Os passos permitidos na chave (o histórico nasce aqui, nunca sem ela):
--    - nada se apaga;
--    - inserir: só o padrão do cadastro (gatilho do item 5) ou a gerência; nunca de novo a origem "migracao";
--    - o padrão do cadastro só entra pelo gatilho do primeiro cargo (nunca inserido direto) e com o valor do padrão: "sim"
--      só para quem tem um cargo vigente que não seja o de contador (revisão: antes, o aplicativo criava a chave "sim" de
--      alguém sem cargo, sem autor e sem histórico, e depois dava o cargo de contador);
--    - mudar: só a gerência, com autor, e mudando o valor de verdade;
--    - o autor da gerência (revisão: antes, qualquer id era aceito): outra pessoa (ninguém muda a própria chave), ativa,
--      com cargo vigente de sócio investidor, administrador ou sócio gerente (os cargos da ação funcionarios.desconto; o
--      teste confere que são os mesmos da matriz) numa unidade em que a pessoa da chave tem ou teve cargo;
--    - o autor técnico da loja online nunca fica com "sim".
--    Limite: o banco não sabe quem está logado no aplicativo. Ele confere que o autor gravado PODE mudar a chave; quem
--    escolhe o autor é o aplicativo (exigir, em cada chamada).
CREATE FUNCTION funcionario_desconto_chave_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A chave do desconto de funcionário não se apaga.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.origem NOT IN ('cadastro', 'gerencia') THEN
    RAISE EXCEPTION 'Chave do desconto de funcionário: origem inválida.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.ligado AND EXISTS (SELECT 1 FROM usuario u WHERE u.id = NEW.usuario_id AND u.login = 'sistema.loja_online') THEN
    RAISE EXCEPTION 'O autor técnico da loja online não tem desconto de funcionário.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.origem = 'cadastro' THEN
    -- Só o gatilho do primeiro cargo (usuario_perfil_desconto_padrao) grava o padrão do cadastro. Segunda revisão: antes
    -- bastava a profundidade de gatilho 2, e o aplicativo, com permissão de tabela temporária, punha um gatilho temporário
    -- dele por cima e chegava à profundidade 2. Agora: (a) quem grava é o DONO da função do primeiro cargo (ela é SECURITY
    -- DEFINER: dentro dela, current_user é o dono; o aplicativo e o worker nunca são o dono, nem por função temporária
    -- deles); (b) a pessoa já tem um cargo vigente (o gatilho é AFTER INSERT em usuario_perfil: o cargo já existe). O (b)
    -- fecha o caminho que sobra: o aplicativo pode executar a função do primeiro cargo e ligá-la a uma tabela temporária
    -- dele, mas sem um cargo de verdade da pessoa ela é recusada aqui (quem já tem cargo já tem a chave).
    IF pg_trigger_depth() < 2
       OR current_user IS DISTINCT FROM (SELECT r.rolname FROM pg_proc f JOIN pg_roles r ON r.oid = f.proowner
                                         WHERE f.oid = 'public.funcionario_desconto_chave_padrao()'::regprocedure)
       OR NOT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL) THEN
      RAISE EXCEPTION 'Chave do desconto de funcionário: o padrão do cadastro só entra ao dar o primeiro cargo.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.ligado AND NOT EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = NEW.usuario_id AND p.removido_em IS NULL AND p.perfil_codigo <> 'contador') THEN
      RAISE EXCEPTION 'Chave do desconto de funcionário: o padrão do cadastro só é "sim" com um cargo que não seja o de contador.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.origem = 'gerencia' THEN
    IF NEW.mudado_por = NEW.usuario_id THEN
      RAISE EXCEPTION 'Ninguém muda a própria chave do desconto de funcionário.' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM usuario g JOIN usuario_perfil gp ON gp.usuario_id = g.id
      WHERE g.id = NEW.mudado_por AND g.ativo AND g.login <> 'sistema.loja_online' AND gp.removido_em IS NULL
        AND gp.perfil_codigo IN ('dono', 'administrador', 'gerente_geral')
        AND gp.unidade_id IN (SELECT p.unidade_id FROM usuario_perfil p WHERE p.usuario_id = NEW.usuario_id)) THEN
      RAISE EXCEPTION 'A chave do desconto de funcionário só muda por sócio investidor, administrador ou sócio gerente ativo da unidade da pessoa.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.usuario_id <> OLD.usuario_id OR NEW.origem <> 'gerencia' THEN
      RAISE EXCEPTION 'A chave do desconto de funcionário só muda pela gerência.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.ligado = OLD.ligado THEN
      RAISE EXCEPTION 'A chave do desconto de funcionário já está assim.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' AND NEW.origem = 'gerencia' AND NOT NEW.ligado THEN
    RAISE EXCEPTION 'A chave do desconto de funcionário já está assim.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.mudado_em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER funcionario_desconto_chave_confere BEFORE INSERT OR UPDATE OR DELETE ON funcionario_desconto_chave
  FOR EACH ROW EXECUTE FUNCTION funcionario_desconto_chave_confere();
CREATE TRIGGER funcionario_desconto_chave_sem_truncate BEFORE TRUNCATE ON funcionario_desconto_chave
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cada mudança pela gerência vai para o histórico, na mesma transação (de que valor para que valor, quem e quando).
-- SECURITY DEFINER (revisão): o aplicativo e o worker NÃO inserem no histórico (sem INSERT nem UPDATE nele, no
-- PERMISSOES_DAS_TABELAS de papeis-regras.ts, reaplicado a cada implantação); só este gatilho grava, e só a partir da chave.
CREATE FUNCTION funcionario_desconto_chave_historico() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.origem = 'gerencia' THEN
    INSERT INTO funcionario_desconto_chave_mudanca (usuario_id, antes, depois, por, em)
    VALUES (NEW.usuario_id, CASE WHEN TG_OP = 'UPDATE' THEN OLD.ligado ELSE false END, NEW.ligado, NEW.mudado_por, NEW.mudado_em);
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER funcionario_desconto_chave_historico AFTER INSERT OR UPDATE ON funcionario_desconto_chave
  FOR EACH ROW EXECUTE FUNCTION funcionario_desconto_chave_historico();

-- 5. O padrão de quem entra depois desta migração (o mesmo do valor inicial): ao receber o PRIMEIRO cargo, "sim", menos
--    o cargo de contador. Depois disso, só a gerência muda (dar ou tirar cargo não mexe na chave). Vale para todo caminho
--    que cria gente (o cadastro, a semente, o treino).
CREATE FUNCTION funcionario_desconto_chave_padrao() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO funcionario_desconto_chave (usuario_id, ligado, origem, mudado_por)
  SELECT NEW.usuario_id, NEW.perfil_codigo <> 'contador' AND u.login <> 'sistema.loja_online', 'cadastro', NEW.criado_por
  FROM usuario u WHERE u.id = NEW.usuario_id
  ON CONFLICT (usuario_id) DO NOTHING;
  RETURN NULL;
END $$;
CREATE TRIGGER usuario_perfil_desconto_padrao AFTER INSERT ON usuario_perfil
  FOR EACH ROW EXECUTE FUNCTION funcionario_desconto_chave_padrao();

-- 6. A regra única (caixa e loja online): a pessoa tem o desconto de funcionário agora?
CREATE FUNCTION funcionario_tem_desconto(p_usuario integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM usuario u JOIN funcionario_desconto_chave k ON k.usuario_id = u.id
    WHERE u.id = p_usuario AND u.ativo AND u.login <> 'sistema.loja_online' AND k.ligado
      AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL))
$$;

-- 7. A loja online pergunta pela conta do cliente: o vínculo ativo (decisão 0061) e se o desconto vale AGORA. A loja não lê
--    a chave (nem a tabela): só esta função estreita. Trava a chave da pessoa para leitura (FOR SHARE) até o fim da
--    transação de quem chamou: dentro do "Pagar", desligar a chave espera o pedido terminar, e o pedido usa o valor do
--    momento da conferência (decisão 0062, item da corrida). Sem vínculo ativo, nenhuma linha.
CREATE FUNCTION loja_funcionario_da_conta(p_conta integer) RETURNS TABLE (vinculo_id integer, usuario_id integer, vale boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_vinculo integer;
  v_usuario integer;
BEGIN
  SELECT f.id, f.usuario_id INTO v_vinculo, v_usuario FROM cliente_funcionario f
  WHERE f.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)
  ORDER BY f.id DESC LIMIT 1;
  IF v_vinculo IS NULL THEN
    RETURN;
  END IF;
  PERFORM 1 FROM funcionario_desconto_chave k WHERE k.usuario_id = v_usuario FOR SHARE;
  RETURN QUERY SELECT v_vinculo, v_usuario, funcionario_tem_desconto(v_usuario);
END $$;

-- 8. O banco confere o desconto de funcionário do pedido online ao gravá-lo (dentro do "Pagar"): só com o vínculo ativo
--    da conta e a chave "sim", e nunca acima do percentual de hoje sobre os produtos e a entrega (a mesma conta do domínio:
--    centavos inteiros, arredondando a metade para cima). Assim nem uma loja comprometida grava o desconto de quem está
--    com a chave "não".
CREATE FUNCTION loja_pedido_confere_desconto_funcionario() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_vale boolean;
  v_porcento integer;
  v_base bigint;
BEGIN
  IF NEW.desconto_tipo IS DISTINCT FROM 'funcionario' THEN
    RETURN NEW;
  END IF;
  IF NEW.conta_id IS NOT NULL THEN
    SELECT x.vale INTO v_vale FROM loja_funcionario_da_conta(NEW.conta_id) x;
  END IF;
  IF NOT coalesce(v_vale, false) THEN
    RAISE EXCEPTION 'Desconto de funcionário sem a chave "sim" no cadastro (ou sem vínculo ativo na conta): o pedido online não é gravado.'
      USING ERRCODE = 'check_violation';
  END IF;
  -- O percentual de hoje (o mesmo da gestão; sem configuração, o padrão da casa, 15%, como DESCONTO_FUNCIONARIO_PADRAO).
  SELECT c.porcento INTO v_porcento FROM funcionario_desconto_config c ORDER BY c.id DESC LIMIT 1;
  v_porcento := coalesce(v_porcento, 15);
  v_base := NEW.subtotal_centavos::bigint + NEW.taxa_entrega_centavos;
  IF NEW.desconto_centavos > least(v_base, (v_base * v_porcento + 50) / 100) THEN
    RAISE EXCEPTION 'Desconto de funcionário acima do percentual de hoje: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_pedido_desconto_funcionario BEFORE INSERT ON loja_pedido
  FOR EACH ROW EXECUTE FUNCTION loja_pedido_confere_desconto_funcionario();

-- 8b. O desconto que a loja grava em pedido_desconto (revisão: antes, a loja comprometida gravava ali um desconto de
--     funcionário de 100% de quem está com a chave "não", ou uma cortesia, em qualquer pedido, inclusive do salão). A loja
--     de verdade só grava ali o desconto do CONVÊNIO, no "Pagar", no pedido online que acabou de criar (loja-pagamento.ts:
--     o loja_pedido já gravado com o mesmo convênio e a mesma pessoa, e a chave "loja-convenio-<id do pedido online>").
--     O desconto de funcionário da loja vai no próprio loja_pedido (item 8), nunca aqui. Então, quando quem grava é o
--     papel da loja (erp_loja), só isso passa: o tipo convênio, num pedido da loja online com convênio, a versão desse
--     convênio e a regra de desconto dessa versão (a chave do "Pagar" não entra: ela só evita repetição). Os outros papéis
--     (o caixa, pelo aplicativo) seguem como antes. A fatura e os itens do convênio continuam conferidos pelos gatilhos da
--     0077 e da 0078. Sem SECURITY DEFINER: current_user é quem grava (a loja lê as tabelas consultadas aqui).
--     Segunda revisão (achado MÉDIA): a loja comprometida repetia a linha do convênio num pedido já pago e enviado, com o
--     valor que conta no limite em 0 e o dia em 2000; como o limite (da loja e do caixa) e o detalhe da fatura usam a
--     ÚLTIMA linha de cada pedido, o uso do mês da pessoa caía para zero. Agora, para a loja, a linha do convênio é UMA por
--     pedido e é a do "Pagar": o pedido ainda sem desconto, sem Pago, sem cobrança, sem rodada enviada e sem fim; a versão
--     ATUAL do convênio; o dia de hoje na loja; e o valor que conta no limite refeito pelos itens do pedido (a mesma conta
--     da 0078: os itens que valem, menos o desconto). Nada disso depende da chave de idempotência do "Pagar". O pedido é
--     travado (o "Pagar" já o trava) e só em READ COMMITTED: duas gravações ao mesmo tempo entram uma de cada vez e a
--     segunda vê a primeira.
CREATE FUNCTION pedido_desconto_confere_loja() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
  v record;
  n record;
  v_desconto bigint;
  v_agora date;
  v_inicio date;
BEGIN
  IF current_user <> 'erp_loja' THEN
    RETURN NEW;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'A loja online não muda um desconto já gravado.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo IS DISTINCT FROM 'convenio' THEN
    RAISE EXCEPTION 'A loja online só grava o desconto do convênio no pedido (o de funcionário vai no pedido online).' USING ERRCODE = 'check_violation';
  END IF;
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A loja online só grava o desconto do convênio em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  -- A trava do pedido: em READ COMMITTED, cada consulta seguinte já vê o que a outra gravação deixou.
  PERFORM 1 FROM pedido p WHERE p.id = NEW.pedido_id FOR UPDATE;
  SELECT x.id, x.convenio_id, x.desconto_centavos, x.desconto_tipo, p.unidade_id INTO o
  FROM loja_pedido x JOIN pedido p ON p.id = x.pedido_id
  WHERE x.pedido_id = NEW.pedido_id AND p.canal = 'delivery' AND x.convenio_id IS NOT NULL AND x.convenio_pessoa_id = NEW.convenio_pessoa_id;
  SELECT * INTO v FROM convenio_versao x WHERE x.id = NEW.convenio_versao_id;
  IF o.id IS NULL OR v.id IS NULL OR v.convenio_id <> o.convenio_id
     OR NOT ((v.desconto_tipo = 'porcento' AND NEW.porcento = v.desconto_porcento AND NEW.valor_centavos IS NULL)
          OR (v.desconto_tipo = 'valor' AND NEW.valor_centavos = v.desconto_valor_centavos AND NEW.porcento IS NULL)) THEN
    RAISE EXCEPTION 'A loja online só grava o desconto do convênio no próprio pedido online, com a regra do convênio.' USING ERRCODE = 'check_violation';
  END IF;
  IF v.versao <> (SELECT max(y.versao) FROM convenio_versao y WHERE y.convenio_id = v.convenio_id) THEN
    RAISE EXCEPTION 'A loja online só grava o desconto do convênio com a versão atual do acordo.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_desconto d WHERE d.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'A loja online grava um desconto só por pedido online: este pedido já tem desconto.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_pagamento x WHERE x.pedido_id = NEW.pedido_id)
     OR EXISTS (SELECT 1 FROM loja_pagamento x WHERE x.loja_pedido_id = o.id)
     OR EXISTS (SELECT 1 FROM pedido_rodada x WHERE x.pedido_id = NEW.pedido_id AND x.estado = 'enviada')
     OR EXISTS (SELECT 1 FROM pedido_fim x WHERE x.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'A loja online só grava o desconto do convênio antes do Pago, da cobrança e do envio para a cozinha.' USING ERRCODE = 'check_violation';
  END IF;
  -- O dia de hoje na unidade do pedido (o mesmo relógio do "Pagar", agoraNaLoja). O dia do início da transação também
  -- vale, mas só se ela começou há menos de 5 minutos: um "Pagar" que atravessa a meia-noite não é recusado aqui, e uma
  -- transação deixada aberta (a loja pode desligar os próprios limites de tempo) não grava o dia de ontem (3ª revisão,
  -- A3). A fatura da empresa confere o dia de novo, na 0078.
  SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date,
         CASE WHEN clock_timestamp() - now() < interval '5 minutes' THEN (now() AT TIME ZONE u.fuso_horario)::date END
    INTO v_agora, v_inicio
  FROM unidade u WHERE u.id = o.unidade_id;
  IF NEW.convenio_dia IS NULL OR v_agora IS NULL
     OR (NEW.convenio_dia IS DISTINCT FROM v_agora AND NEW.convenio_dia IS DISTINCT FROM v_inicio) THEN
    RAISE EXCEPTION 'A loja online só grava o desconto do convênio com o dia de hoje na loja.' USING ERRCODE = 'check_violation';
  END IF;
  -- O valor que conta no limite: refeito pelos itens do próprio pedido (vivos, das categorias do acordo, no máximo a
  -- quantidade de cada um e as unidades por pedido online), com o preço gravado em cada item.
  SELECT count(*) FILTER (WHERE i.id IS NULL OR i.unitario_centavos IS NULL OR q.q < 1 OR q.q > i.quantidade
                            OR (v.categorias IS NOT NULL AND NOT (pr.categoria_id = ANY (v.categorias)))) AS ruins,
         coalesce(sum(q.q), 0) AS unidades, coalesce(sum(q.q * i.unitario_centavos), 0) AS elegivel
    INTO n
    FROM (SELECT (e ->> 'itemId')::int AS item, sum((e ->> 'quantidade')::int) AS q FROM jsonb_array_elements(coalesce(NEW.itens, '[]'::jsonb)) e GROUP BY 1) q
    LEFT JOIN pedido_item i ON i.id = q.item AND i.removido_em IS NULL
      AND i.rodada_id IN (SELECT r.id FROM pedido_rodada r WHERE r.pedido_id = NEW.pedido_id)
    LEFT JOIN produto pr ON pr.id = i.produto_id;
  v_desconto := CASE v.desconto_tipo WHEN 'porcento' THEN least(n.elegivel, floor((n.elegivel * v.desconto_porcento + 50) / 100.0)::bigint)
                                     ELSE least(n.elegivel, v.desconto_valor_centavos) END;
  IF n.ruins > 0 OR n.unidades < 1 OR n.unidades > v.unidades_online OR v_desconto <= 0
     OR NEW.convenio_valor_centavos IS DISTINCT FROM n.elegivel - v_desconto
     OR o.desconto_tipo IS DISTINCT FROM 'convenio' OR o.desconto_centavos IS DISTINCT FROM v_desconto THEN
    RAISE EXCEPTION 'A loja online só grava o desconto do convênio com os itens do pedido e o valor deles (o que conta no limite).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_desconto_confere_loja BEFORE INSERT OR UPDATE ON pedido_desconto
  FOR EACH ROW EXECUTE FUNCTION pedido_desconto_confere_loja();

-- 9. O uso do código da loja (0079) também confere a chave: com "não", a tentativa fica com o resultado novo
--    "sem_desconto" e nada liga. O resto é o mesmo da 0079 (revisões incluídas).
ALTER TABLE loja_codigo_tentativa DROP CONSTRAINT loja_codigo_tentativa_resultado_check;
ALTER TABLE loja_codigo_tentativa ADD CONSTRAINT loja_codigo_tentativa_resultado_check
  CHECK (resultado IN ('pendente', 'bloqueado', 'ligou', 'errado', 'vencido', 'usado', 'substituido', 'sem_cargo', 'sem_desconto'));

CREATE OR REPLACE FUNCTION loja_codigo_usar(p_tentativa bigint, p_conta integer) RETURNS TABLE (ligou boolean, vinculo_id integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  t loja_codigo_tentativa%ROWTYPE;
  c loja_codigo_funcionario%ROWTYPE;
  v_resultado text;
  v_vinculo integer;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'O uso do código só roda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO t FROM loja_codigo_tentativa x WHERE x.id = p_tentativa AND x.conta_id = p_conta FOR UPDATE;
  IF NOT FOUND OR t.resultado <> 'pendente' OR t.criada_xid = pg_current_xact_id()
     OR pg_xact_status(t.criada_xid) IS DISTINCT FROM 'committed' THEN
    RETURN QUERY SELECT false, NULL::integer;
    RETURN;
  END IF;
  IF t.codigo_id IS NULL THEN
    v_resultado := 'errado';
  ELSE
    SELECT * INTO c FROM loja_codigo_funcionario x WHERE x.id = t.codigo_id FOR UPDATE;
    -- Decisão 0062: a chave da pessoa travada para leitura (desligar ao mesmo tempo espera esta ligação terminar).
    PERFORM 1 FROM funcionario_desconto_chave k WHERE k.usuario_id = c.usuario_id FOR SHARE;
    IF c.encerrado_em IS NOT NULL THEN
      v_resultado := c.encerramento;
    ELSIF c.expira_em <= now() THEN
      v_resultado := 'vencido';
    ELSIF NOT EXISTS (SELECT 1 FROM usuario u WHERE u.id = c.usuario_id AND u.ativo AND u.login <> 'sistema.loja_online'
                        AND EXISTS (SELECT 1 FROM usuario_perfil p WHERE p.usuario_id = u.id AND p.removido_em IS NULL)) THEN
      v_resultado := 'sem_cargo';
    ELSIF NOT funcionario_tem_desconto(c.usuario_id) THEN
      v_resultado := 'sem_desconto';
    ELSE
      v_resultado := 'ligou';
    END IF;
  END IF;
  IF v_resultado = 'ligou' THEN
    -- Revisão: uma conta e um funcionário por vez, sempre nesta ordem (primeiro a conta, depois o funcionário): dois
    -- funcionários ligando a mesma conta ao mesmo tempo não deixam dois vínculos ativos. Em READ COMMITTED, as consultas
    -- seguintes já veem o que o outro gravou.
    PERFORM pg_advisory_xact_lock(hashtext('cliente_funcionario_conta:' || p_conta));
    PERFORM pg_advisory_xact_lock(hashtext('cliente_funcionario:' || c.usuario_id));
    SELECT f.id INTO v_vinculo FROM cliente_funcionario f
    WHERE f.conta_id = p_conta AND f.usuario_id = c.usuario_id AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id);
    IF v_vinculo IS NULL THEN
      -- O funcionário em outra conta: acaba ali (quem pediu foi ele, com o código gerado na gestão).
      -- Segunda revisão: na troca cruzada (este funcionário liga outra conta enquanto outro liga a conta dele), as duas
      -- ligações encerram o mesmo vínculo antigo; o primeiro fim vale e o outro não faz nada (antes, erro de chave).
      INSERT INTO cliente_funcionario_fim (vinculo_id, motivo, por)
        SELECT f.id, 'gestao', c.usuario_id FROM cliente_funcionario f
        WHERE f.usuario_id = c.usuario_id AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)
        ON CONFLICT ON CONSTRAINT cliente_funcionario_fim_pkey DO NOTHING;
      -- Outro funcionário nesta conta: acaba (como quando o cliente desliga).
      INSERT INTO cliente_funcionario_fim (vinculo_id, motivo)
        SELECT f.id, 'cliente' FROM cliente_funcionario f
        WHERE f.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)
        ON CONFLICT ON CONSTRAINT cliente_funcionario_fim_pkey DO NOTHING;
      INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (p_conta, c.usuario_id) RETURNING id INTO v_vinculo;
    END IF;
    UPDATE loja_codigo_funcionario SET encerrado_em = now(), encerramento = 'usado', tentativa_id = t.id WHERE id = c.id;
  END IF;
  UPDATE loja_codigo_tentativa SET resultado = v_resultado, avaliada_em = now() WHERE id = t.id;
  -- Na auditoria, sem nada da conta do cliente: o funcionário do código (quando bateu), o código e a tentativa.
  INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
  VALUES (CASE WHEN t.codigo_id IS NOT NULL THEN c.usuario_id END, 'loja_online.codigo_usado',
          CASE WHEN v_resultado = 'ligou' THEN 'permitido' ELSE 'falhou' END, 'loja_online_codigo',
          CASE WHEN t.codigo_id IS NOT NULL THEN t.codigo_id::text END,
          jsonb_build_object('tentativa', t.id, 'resultado', v_resultado));
  RETURN QUERY SELECT v_resultado = 'ligou', CASE WHEN v_resultado = 'ligou' THEN v_vinculo END;
END $$;

-- 10. Funções novas: nenhuma para PUBLIC; o aplicativo e o worker executam todas (como sempre, decisão 0053); a loja,
--     só loja_funcionario_da_conta (FUNCOES_DA_LOJA em papeis-regras.ts, aplicada pelo papeis.ts). A loja não lê nem grava
--     as duas tabelas novas (não estão em TABELAS_DA_LOJA). O aplicativo e o worker leem e gravam a chave, mas o
--     histórico só leem (revisão: quem grava é o gatilho; o PERMISSOES_DAS_TABELAS tira o INSERT e o UPDATE a cada
--     implantação, porque o GRANT geral dele devolveria o que se tirasse só aqui).
REVOKE ALL ON FUNCTION funcionario_desconto_chave_confere(), funcionario_desconto_chave_historico(), funcionario_desconto_chave_padrao(),
  funcionario_tem_desconto(integer), loja_funcionario_da_conta(integer), loja_pedido_confere_desconto_funcionario(),
  pedido_desconto_confere_loja() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION funcionario_tem_desconto(integer), loja_funcionario_da_conta(integer) TO erp_app;
    GRANT SELECT, INSERT, UPDATE ON funcionario_desconto_chave TO erp_app;
    GRANT SELECT ON funcionario_desconto_chave_mudanca TO erp_app;
    REVOKE INSERT, UPDATE ON funcionario_desconto_chave_mudanca FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION funcionario_tem_desconto(integer), loja_funcionario_da_conta(integer) TO erp_worker;
    GRANT SELECT, INSERT, UPDATE ON funcionario_desconto_chave TO erp_worker;
    GRANT SELECT ON funcionario_desconto_chave_mudanca TO erp_worker;
    REVOKE INSERT, UPDATE ON funcionario_desconto_chave_mudanca FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION loja_funcionario_da_conta(integer) TO erp_loja;
  END IF;
END $$;
