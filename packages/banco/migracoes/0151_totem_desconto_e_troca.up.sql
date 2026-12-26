-- Totem de autoatendimento, PR T3b parte 2b: o desconto da conta do app (funcionário ou Clube) e a troca de pontos por prêmio
-- no pedido do totem, com a confirmação no celular da própria conta (decisão 0066, H13; decisões do responsável de 25/12/2026,
-- item 1; regra da revisão do PR 442 e nota B2 da revisão do PR 538; plano cerebro/frentes/totens-plano-t3b2-t2c.md, seção A;
-- hipóteses H113 a H124).
--   - O totem PEDE a confirmação (totem_conta_pedir_confirmacao) com o desconto, o subtotal e os prêmios. O banco sorteia 2
--     dígitos, que o totem mostra; a pessoa DIGITA esses 2 dígitos no celular da própria conta (totem_conta_autorizar). Vale 10
--     minutos, para aquela conexão (a conta conectada e confirmada com "Sou eu") e para aqueles valores. Nunca para um totem: a
--     autorização não guarda nem confere o totem_id que o servidor do totem diz (nota B2 da revisão do PR 538).
--   - O pedido do totem só leva desconto ou prêmio com a autorização: o gatilho da conexão (0141) confere que ela é da MESMA
--     conexão do pedido, foi autorizada no celular, não venceu, não acabou e tem exatamente o desconto, o subtotal, os pontos e
--     os prêmios do pedido. Uso único (índice único no loja_pedido). O funcionário em serviço tem o desconto de funcionário, mas
--     não o Clube nem a troca (decisão do responsável, 25/12, item 2).
--   - A troca no totem usa a máquina da loja online (0095/0098): o item do prêmio (1 unidade, sem escolha) no preço da LOJA
--     (o do totem), a linha clube_resgate_item, os pontos tirados UMA vez no INSERT do pedido (loja_pedido_resgata_pontos) e
--     devolvidos quando o Pix vence, falha ou é cancelado (loja_pagamento_desfaz_resgate). O subtotal é o dos itens pagos; a
--     soma de todos os itens é o subtotal mais o valor dos prêmios.
--   - Convênio e presente de desconto continuam fora do totem (H13; H116).
-- Só adiciona (e troca três funções do gatilho e uma regra, guardadas letra por letra na volta). Reversível (0151 down).

-- Espera no máximo 5 s pela vez (como a 0149): ela mexe no loja_pedido, no pedido e no clube_resgate_item; com uma venda parada
-- na frente, quem vende ficaria esperando atrás da migração. Passou disso, ela falha e volta inteira, sem mudar nada.
SET LOCAL lock_timeout = '5s';

-- 1. A autorização no celular. Só de inserção e com os passos permitidos (RC-17): os erros só sobem, a autorização é gravada
--    uma vez e o fim é gravado uma vez. A hora, o código opaco do celular (ref) e os 2 dígitos são sempre do banco.
CREATE TABLE totem_conta_autorizacao (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- O celular só vê este código opaco (nunca o número interno nem o da conexão).
  ref                  uuid NOT NULL UNIQUE,
  conexao_id           bigint NOT NULL REFERENCES totem_conta_conexao (id),
  digitos              text NOT NULL CHECK (digitos ~ '^[0-9]{2}$'),
  desconto_tipo        text CHECK (desconto_tipo IN ('funcionario', 'clube')),
  desconto_centavos    integer NOT NULL CHECK (desconto_centavos BETWEEN 0 AND 100000000),
  -- Os itens pagos (sem os prêmios), em centavos: o "valor" a que a autorização se amarra.
  subtotal_centavos    integer NOT NULL CHECK (subtotal_centavos BETWEEN 1 AND 100000000),
  -- As versões dos prêmios (ordenadas; repetida = o mesmo prêmio duas vezes) e os pontos que elas pedem.
  premios              integer[] NOT NULL,
  resgate_pontos       integer NOT NULL CHECK (resgate_pontos BETWEEN 0 AND 300000),
  pedida_em            timestamptz NOT NULL,
  expira_em            timestamptz NOT NULL,
  erros                integer NOT NULL CHECK (erros BETWEEN 0 AND 3),
  autorizada_em        timestamptz,
  autorizada_sessao_id bigint REFERENCES cliente_sessao (id),
  encerrada_em         timestamptz,
  encerramento         text CHECK (encerramento IN ('substituida', 'erros')),
  CONSTRAINT totem_conta_autorizacao_desconto CHECK ((desconto_centavos > 0) = (desconto_tipo IS NOT NULL)),
  CONSTRAINT totem_conta_autorizacao_algo CHECK (desconto_centavos > 0 OR resgate_pontos > 0),
  CONSTRAINT totem_conta_autorizacao_premios CHECK (cardinality(premios) <= 3 AND array_position(premios, NULL) IS NULL
    AND (resgate_pontos > 0) = (cardinality(premios) > 0)),
  CONSTRAINT totem_conta_autorizacao_prazo CHECK (expira_em = pedida_em + interval '10 minutes'),
  CONSTRAINT totem_conta_autorizacao_fim CHECK ((encerrada_em IS NULL) = (encerramento IS NULL)),
  CONSTRAINT totem_conta_autorizacao_quem CHECK ((autorizada_em IS NULL) = (autorizada_sessao_id IS NULL))
);
-- Uma pedida aberta por conexão (pedir de novo encerra a anterior: o carrinho mudou).
CREATE UNIQUE INDEX totem_conta_autorizacao_aberta ON totem_conta_autorizacao (conexao_id) WHERE encerrada_em IS NULL;

CREATE FUNCTION totem_conta_autorizacao_guardar() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  b bytea;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Os 2 dígitos sorteados pelo banco (gen_random_uuid usa o gerador seguro do PostgreSQL; os 2 primeiros bytes são sorteados).
    b := uuid_send(gen_random_uuid());
    NEW.digitos := lpad(((get_byte(b, 0) * 256 + get_byte(b, 1)) % 100)::text, 2, '0');
    NEW.ref := gen_random_uuid();
    NEW.pedida_em := clock_timestamp();
    NEW.expira_em := NEW.pedida_em + interval '10 minutes';
    NEW.erros := 0;
    NEW.autorizada_em := NULL;
    NEW.autorizada_sessao_id := NULL;
    NEW.encerrada_em := NULL;
    NEW.encerramento := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.encerrada_em IS NOT NULL
     OR (NEW.id, NEW.ref, NEW.conexao_id, NEW.digitos, NEW.desconto_tipo, NEW.desconto_centavos, NEW.subtotal_centavos, NEW.premios, NEW.resgate_pontos,
         NEW.pedida_em, NEW.expira_em) IS DISTINCT FROM
        (OLD.id, OLD.ref, OLD.conexao_id, OLD.digitos, OLD.desconto_tipo, OLD.desconto_centavos, OLD.subtotal_centavos, OLD.premios, OLD.resgate_pontos,
         OLD.pedida_em, OLD.expira_em)
     OR NEW.erros < OLD.erros OR (NEW.erros > OLD.erros AND OLD.autorizada_em IS NOT NULL)
     OR (OLD.autorizada_em IS NOT NULL AND (NEW.autorizada_em, NEW.autorizada_sessao_id) IS DISTINCT FROM (OLD.autorizada_em, OLD.autorizada_sessao_id))
     OR (OLD.autorizada_em IS NULL AND NEW.autorizada_em IS NOT NULL AND (NEW.encerrada_em IS NOT NULL OR NEW.erros <> OLD.erros)) THEN
    RAISE EXCEPTION 'A autorização do totem só anda: os erros, a autorização no celular e o fim, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_conta_autorizacao_guardar BEFORE INSERT OR UPDATE OR DELETE ON totem_conta_autorizacao FOR EACH ROW EXECUTE FUNCTION totem_conta_autorizacao_guardar();
CREATE TRIGGER totem_conta_autorizacao_sem_truncate BEFORE TRUNCATE ON totem_conta_autorizacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. A autorização usada no pedido do totem: uma vez só (o índice único; duas gravações ao mesmo tempo: a segunda espera e é
--    recusada).
ALTER TABLE loja_pedido ADD COLUMN totem_autorizacao_id bigint REFERENCES totem_conta_autorizacao (id);
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_autorizacao_com_conexao CHECK (totem_autorizacao_id IS NULL OR totem_conexao_id IS NOT NULL) NOT VALID;
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_autorizacao_com_conexao;
CREATE UNIQUE INDEX loja_pedido_autorizacao_uso ON loja_pedido (totem_autorizacao_id) WHERE totem_autorizacao_id IS NOT NULL;

-- 3. O pedido do totem retira no balcão, sem nada do delivery. A conta (e os pontos) só com a conexão (0141). Agora também o
--    desconto de funcionário ou do Clube e a troca de pontos, SÓ com a autorização do celular; convênio, fatura e presente,
--    nunca (H13; H116). Refeita NOT VALID e validada em seguida (como na 0120 e na 0141).
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_do_totem;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_do_totem CHECK (
  ponto_de_venda = 'online' OR (
    receber = 'retirada' AND bairro_id IS NULL AND ip_resumo IS NULL AND taxa_entrega_centavos = 0
    AND (conta_id IS NULL) = (totem_conexao_id IS NULL)
    AND (conta_id IS NOT NULL OR (clube_pontos = 0 AND clube_pontos_versao_id IS NULL))
    AND (desconto_tipo IS NULL OR desconto_tipo IN ('funcionario', 'clube'))
    AND (totem_autorizacao_id IS NOT NULL) = (desconto_centavos > 0 OR resgate_pontos > 0)
    AND fatura_centavos = 0 AND convenio_id IS NULL AND convenio_pessoa_id IS NULL AND clube_presente_id IS NULL)) NOT VALID;
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_do_totem;

-- 4. O gatilho da conexão do pedido do totem (o da 0141; o nome vem antes dos outros gatilhos do loja_pedido: a conta já está
--    preenchida quando a conferência dos pontos, do desconto e da troca olha para ela). Igual ao da 0141, mais: com desconto ou
--    troca, a autorização do celular desta MESMA conexão (travada: duas gravações ao mesmo tempo passam uma de cada vez),
--    autorizada, sem fim, dentro dos 10 minutos e com exatamente o tipo e o valor do desconto, o subtotal, os pontos e os
--    prêmios do pedido (os itens de prêmio já gravados). O totem_id não entra na autorização (nota B2 da revisão do PR 538): ela
--    vale pela conexão, que o banco confere. Em serviço, sem o Clube e sem troca (decisão do responsável, 25/12, item 2).
CREATE OR REPLACE FUNCTION loja_pedido_conexao_do_totem() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c totem_conta_conexao%ROWTYPE;
  z totem_conta_autorizacao%ROWTYPE;
  v_premios integer[];
BEGIN
  NEW.totem_em_servico := false;
  IF NEW.ponto_de_venda <> 'totem' OR (NEW.totem_conexao_id IS NULL AND NEW.conta_id IS NULL AND NEW.totem_autorizacao_id IS NULL) THEN
    RETURN NEW;
  END IF;
  IF NEW.totem_conexao_id IS NULL THEN
    RAISE EXCEPTION 'A conta do app só entra no pedido do totem pela conexão confirmada naquele totem.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.* INTO c FROM totem_conta_conexao x WHERE x.id = NEW.totem_conexao_id FOR SHARE;
  IF c.id IS NULL OR c.totem_id IS DISTINCT FROM NEW.totem_id OR NOT totem_conta_conexao_vale(c, clock_timestamp())
     OR (NEW.conta_id IS NOT NULL AND NEW.conta_id <> c.conta_id) THEN
    RAISE EXCEPTION 'A conta do app só entra no pedido do totem com a conexão aberta e confirmada ("Sou eu") naquele totem.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.conta_id := c.conta_id;
  NEW.totem_em_servico := clube_conta_em_servico(c.conta_id, (SELECT p.unidade_id FROM pedido p WHERE p.id = NEW.pedido_id));
  -- 0151 (PR T3b parte 2b): o desconto e a troca só com a autorização do celular, desta conexão e destes valores.
  IF NEW.totem_autorizacao_id IS NOT NULL OR NEW.desconto_centavos > 0 OR NEW.resgate_pontos > 0 THEN
    IF NEW.totem_em_servico AND (NEW.desconto_tipo = 'clube' OR NEW.resgate_pontos > 0) THEN
      RAISE EXCEPTION 'Em serviço, o pedido do totem não tem o desconto do Clube nem a troca de pontos.' USING ERRCODE = 'check_violation', HINT = 'totem_em_servico';
    END IF;
    SELECT a.* INTO z FROM totem_conta_autorizacao a WHERE a.id = NEW.totem_autorizacao_id FOR UPDATE;
    v_premios := ARRAY(SELECT ri.premio_versao_id FROM clube_resgate_item ri WHERE ri.pedido_id = NEW.pedido_id ORDER BY ri.premio_versao_id);
    IF z.id IS NULL OR z.conexao_id <> c.id OR z.autorizada_em IS NULL OR z.encerrada_em IS NOT NULL OR z.expira_em <= clock_timestamp()
       OR z.desconto_tipo IS DISTINCT FROM NEW.desconto_tipo OR z.desconto_centavos <> NEW.desconto_centavos
       OR z.subtotal_centavos <> NEW.subtotal_centavos OR z.resgate_pontos <> NEW.resgate_pontos OR z.premios <> v_premios THEN
      RAISE EXCEPTION 'Desconto ou troca de pontos no pedido do totem sem a confirmação no celular da conta (ou com outro valor).' USING ERRCODE = 'check_violation', HINT = 'totem_sem_autorizacao';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- 5. A conferência do pedido do totem (0120) soma TODOS os itens: os pagos (o subtotal) e os de prêmio (resgate_centavos).
CREATE OR REPLACE FUNCTION loja_pedido_ponto_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' AND NEW.ponto_de_venda <> 'totem' THEN
    RAISE EXCEPTION 'O totem só grava pedido do totem.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_user = 'erp_loja' AND NEW.ponto_de_venda <> 'online' THEN
    RAISE EXCEPTION 'A loja online só grava pedido online.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.ponto_de_venda = 'totem' THEN
    -- 0151: a soma dos itens do pedido do totem é o subtotal (itens pagos) mais o valor dos prêmios trocados por pontos.
    PERFORM totem_pedido_confere(NEW.pedido_id, NEW.totem_id, NEW.subtotal_centavos + NEW.resgate_centavos);
  END IF;
  RETURN NEW;
END $$;

-- 6. O item do prêmio no pedido do totem (o da 0112, mais o ramo do totem, antes do da comanda: os dois são do canal da loja).
--    O pedido aberto pelo totem, antes de existir o loja_pedido (o "Pagar" grava os prêmios antes do pedido do totem), na rodada
--    que ainda não foi para a cozinha, 1 unidade sem escolha, a versão que vale agora e ativa, os pontos dela, o preço da LOJA
--    (o do totem, conferido como os outros itens) e até 3 prêmios por pedido. Quem troca e se pode trocar (membro, Clube
--    ligado, saldo, em serviço, a autorização) o pedido do totem confere no INSERT dele.
CREATE OR REPLACE FUNCTION clube_resgate_item_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  v record;
  d integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_resgate:' || NEW.pedido_id));
  SELECT x.id, x.produto_id, x.quantidade, x.total_centavos, x.removido_em, x.escolha, r.pedido_id, pe.canal, pe.aberto_por, r.estado AS rodada INTO i
    FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id JOIN pedido pe ON pe.id = r.pedido_id WHERE x.id = NEW.pedido_item_id;
  SELECT x.* INTO v FROM clube_premio_versao x WHERE x.id = NEW.premio_versao_id;
  -- 0151 (PR T3b parte 2b): a troca no pedido do totem.
  IF i.canal = 'loja' AND i.aberto_por IS NOT DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a) THEN
    IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.removido_em IS NOT NULL OR i.quantidade <> 1 OR i.escolha IS DISTINCT FROM '{}'::jsonb
       OR i.rodada = 'enviada'
       OR EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id)
       OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
       OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
       OR NEW.valor_centavos IS DISTINCT FROM i.total_centavos OR NOT totem_item_no_preco_da_loja(i.id)
       OR (SELECT count(*) FROM clube_resgate_item x WHERE x.pedido_id = NEW.pedido_id) >= 3 THEN
      RAISE EXCEPTION 'Item de prêmio do Clube que não confere com o prêmio e o cardápio: o pedido do totem não é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  -- 0106 (parte 5b) e 0112 (parte 5e): a troca na comanda (mesa ou balcão), lançada pelo atendente ou pelo app na mesa: a
  -- comanda aberta, o item de um dono do Clube, na rodada que ainda não foi para a cozinha, no preço da loja, até 3 prêmios
  -- valendo por dono, sem outro desconto na conta (H100).
  IF i.canal = 'loja' THEN
    d := clube_dono_app_do_item(i.id);
    IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.removido_em IS NOT NULL OR i.quantidade <> 1 OR i.escolha IS DISTINCT FROM '{}'::jsonb
       OR (SELECT r.estado FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id WHERE x.id = i.id) = 'enviada'
       OR d IS NULL OR NOT clube_comanda_aberta(NEW.pedido_id)
       OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
       OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
       OR NEW.valor_centavos IS DISTINCT FROM (SELECT p.preco_centavos FROM produto p WHERE p.id = i.produto_id)
       OR clube_premios_do_dono(NEW.pedido_id, d) >= 3
       OR coalesce((SELECT x.tipo FROM pedido_desconto x WHERE x.pedido_id = NEW.pedido_id ORDER BY x.id DESC LIMIT 1), 'nenhum') <> 'nenhum' THEN
      RAISE EXCEPTION 'Prêmio do Clube na comanda que não confere com o prêmio, a comanda ou o cardápio: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.canal <> 'delivery' OR i.removido_em IS NOT NULL OR i.quantidade <> 1
     OR i.escolha IS DISTINCT FROM '{}'::jsonb
     OR EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id)
     OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
     OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
     OR NEW.valor_centavos IS DISTINCT FROM i.total_centavos OR NOT loja_item_no_preco_do_cardapio(i.id)
     OR (SELECT count(*) FROM clube_resgate_item x WHERE x.pedido_id = NEW.pedido_id) >= 3 THEN
    RAISE EXCEPTION 'Item de prêmio do Clube que não confere com o prêmio e o cardápio: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 6b. "A troca é só pelo app" (0111/0112): o pedido do totem com a conta do app conectada também é pelo app (o pedido do totem
--     confere a conexão e a autorização do celular no INSERT dele). O resto é o da 0112.
CREATE OR REPLACE FUNCTION clube_resgate_item_comanda_pelo_app() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.pedido_id AND p.canal = 'loja'
               AND p.aberto_por IS DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a))
     AND clube_dono_app_do_item(NEW.pedido_item_id) IS NULL THEN
    RAISE EXCEPTION 'A troca de pontos por prêmio é só no pedido pelo app: nada é gravado.' USING ERRCODE = 'check_violation', HINT = 'troca_so_pelo_app';
  END IF;
  RETURN NEW;
END $$;

-- 6c. Revisão do PR 567, B1: o papel do totem só grava a linha da troca (clube_resgate_item) em pedido do PRÓPRIO totem (o canal
--     da loja, aberto pelo autor técnico do totem; o resto, o ramo do totem do item do prêmio confere). Nunca na comanda de uma
--     mesa ou do balcão, nem no pedido online: lá a troca não passa pela autorização do celular nem tira os pontos do saldo no
--     INSERT do pedido do totem. Sem SECURITY DEFINER de propósito: `current_user` é o papel de quem grava.
CREATE FUNCTION clube_resgate_item_do_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user <> 'erp_totem' THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.pedido_id AND p.canal = 'loja' AND p.aberto_por IS NOT DISTINCT FROM (SELECT a.id FROM totem_autor_tecnico() a)) THEN
    RAISE EXCEPTION 'O totem só grava troca de pontos no pedido do próprio totem.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clube_resgate_item_do_totem BEFORE INSERT ON clube_resgate_item FOR EACH ROW EXECUTE FUNCTION clube_resgate_item_do_totem();

-- 6d. Revisão do PR 567, L2: o pedido aberto pelo autor técnico do totem é a marca que dispensa a "troca só pelo app" (6b) e
--     escolhe o ramo do totem no item do prêmio (6). Só o papel do totem abre (ou passa a ter) esse autor; a gestão, o worker, a
--     loja e o site, nunca. O dono das tabelas (as migrações e os testes) continua podendo. Sem SECURITY DEFINER de propósito.
--     O "é o autor do totem?" por uma função estreita (só sim ou não; quem abre pedido não precisa ler o cadastro da equipe).
CREATE FUNCTION pedido_autor_e_do_totem(p_usuario integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario u WHERE u.id = p_usuario AND u.login = 'sistema.totem')
$$;
CREATE FUNCTION pedido_autor_do_totem_so_pelo_totem() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.aberto_por IS NULL OR current_user = 'erp_totem'
     OR pg_has_role(current_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = 'pedido'::regclass), 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF pedido_autor_e_do_totem(NEW.aberto_por) THEN
    RAISE EXCEPTION 'Só o totem abre pedido com o autor técnico do totem.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_autor_do_totem_so_pelo_totem BEFORE INSERT OR UPDATE OF aberto_por ON pedido FOR EACH ROW EXECUTE FUNCTION pedido_autor_do_totem_so_pelo_totem();

-- 7. Ajudante: a conexão aberta e confirmada deste totem que vale agora, e a unidade do totem (sem travar). Só para as funções
--    abaixo (nenhum papel executa).
CREATE FUNCTION totem_conta_conexao_do_totem(p_token_resumo text)
RETURNS TABLE (totem_id integer, unidade_id integer, conexao_id bigint, conta_id integer)
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT t.id, t.unidade_id, x.id, x.conta_id FROM totem_do_token(p_token_resumo) k
  JOIN totem t ON t.id = k.id AND t.revogado_em IS NULL AND t.pareado_em IS NOT NULL
  JOIN totem_conta_conexao x ON x.totem_id = t.id AND x.encerrada_em IS NULL
  WHERE totem_conta_conexao_vale(x, clock_timestamp())
$$;

-- 8. Os pontos que dá para trocar agora (o extrato menos os lotes já vencidos que o banco ainda não gravou; a mesma conta da
--    situação do totem, 0124, e de saldoParaTrocar). Só para as funções abaixo.
CREATE FUNCTION totem_conta_saldo_para_trocar(p_conta integer) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT (coalesce((SELECT sum(m.pontos) FROM clube_ponto_movimento m WHERE m.conta_id = p_conta), 0)
          - coalesce((SELECT sum(l.restante) FROM clube_pontos_lotes(p_conta) l WHERE l.expira_em <= clock_timestamp() AND l.restante > 0), 0))::integer
$$;

-- 9. Totem: os prêmios que a conta conectada e confirmada pode trocar agora (a versão que vale, ativa, com produto). Só para
--    membro ativo, fora do serviço e com o Clube ligado; senão, nenhuma linha. Da conta, só os pontos para trocar agora (nunca
--    negativos), os mesmos que a situação já mostra no totem (H15, H76). O totem confere o produto (vende no totem, à venda,
--    preço da loja sem escolha).
CREATE FUNCTION totem_conta_premios(p_token_resumo text)
RETURNS TABLE (premio_id integer, versao_id integer, nome text, pontos integer, produto_id integer, saldo integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  k record;
BEGIN
  SELECT x.* INTO k FROM totem_conta_conexao_do_totem(p_token_resumo) x;
  IF k.conta_id IS NULL OR clube_membro_ativo(k.conta_id) IS NULL OR clube_conta_em_servico(k.conta_id, k.unidade_id)
     OR NOT coalesce((SELECT r.ligado FROM clube_regras_versao r WHERE r.id = clube_versao_vigente()), false) THEN
    RETURN;
  END IF;
  RETURN QUERY SELECT q.premio_id, q.id, q.nome, q.pontos, q.produto_id, greatest(0, totem_conta_saldo_para_trocar(k.conta_id)) FROM (
    SELECT DISTINCT ON (v.premio_id) v.premio_id, v.id, v.nome, v.pontos, v.produto_id, v.ativo FROM clube_premio_versao v ORDER BY v.premio_id, v.id DESC) q
  WHERE q.ativo AND q.produto_id IS NOT NULL
  ORDER BY q.pontos, q.premio_id;
END $$;

-- 10. Totem: pede a confirmação no celular (o totem mostra os 2 dígitos). As travas na ordem do "Pagar" (0141): a da conta (a
--     da 0124) e a linha do totem FOR SHARE; depois, tudo relido. Confere o que a conta tem direito agora (funcionário com a chave
--     "sim"; Clube: membro, fora do serviço, a regra que vale, ligada, no teto do percentual; prêmios: membro, fora do serviço,
--     Clube ligado, as versões que valem, ativas, com produto, e o saldo para trocar que cobre tudo) e encerra a pedida anterior
--     desta conexão ("substituida": o carrinho mudou). O valor exato do desconto o pedido confere no INSERT (as regras do
--     loja_pedido). Resultado: ok (com o número, os 2 dígitos e o prazo), sem_conta (nenhuma conexão aberta e confirmada que vale
--     neste totem), nao_vale (o desconto não vale para esta conta agora), sem_pontos (o saldo não cobre a troca) ou sem_premio
--     (um prêmio não vale mais).
CREATE FUNCTION totem_conta_pedir_confirmacao(p_token_resumo text, p_desconto_tipo text, p_desconto_centavos integer, p_subtotal_centavos integer,
                                              p_premios integer[])
RETURNS TABLE (resultado text, autorizacao_id bigint, digitos text, expira_em timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_totem integer;
  v_unidade integer;
  v_conta integer;
  v_agora timestamptz;
  c totem_conta_conexao%ROWTYPE;
  r clube_regras_versao%ROWTYPE;
  v_servico boolean;
  v_vale boolean;
  v_porcento integer;
  v_premios integer[];
  v_pontos integer := 0;
  v_ruins integer;
  a totem_conta_autorizacao%ROWTYPE;
BEGIN
  IF p_desconto_centavos IS NULL OR p_subtotal_centavos IS NULL OR p_premios IS NULL
     OR p_desconto_centavos < 0 OR p_desconto_centavos > p_subtotal_centavos OR p_subtotal_centavos < 1 OR p_subtotal_centavos > 100000000
     OR (p_desconto_centavos > 0) <> (p_desconto_tipo IS NOT NULL) OR (p_desconto_tipo IS NOT NULL AND p_desconto_tipo NOT IN ('funcionario', 'clube'))
     OR cardinality(p_premios) > 3 OR array_position(p_premios, NULL) IS NOT NULL
     OR (p_desconto_centavos = 0 AND cardinality(p_premios) = 0) THEN
    RAISE EXCEPTION 'Pedido de confirmação do totem em formato inválido.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT t.id INTO v_totem FROM totem_do_token(p_token_resumo) t;
  IF v_totem IS NULL THEN
    RETURN QUERY SELECT 'sem_conta'::text, NULL::bigint, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  SELECT x.conta_id INTO v_conta FROM totem_conta_conexao x WHERE x.totem_id = v_totem AND x.encerrada_em IS NULL;
  IF v_conta IS NULL THEN
    RETURN QUERY SELECT 'sem_conta'::text, NULL::bigint, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('totem_conta_conexao'), v_conta);
  SELECT t.id, t.unidade_id INTO v_totem, v_unidade FROM totem t WHERE t.id = v_totem AND t.revogado_em IS NULL AND t.pareado_em IS NOT NULL FOR SHARE;
  v_agora := clock_timestamp();
  SELECT x.* INTO c FROM totem_conta_conexao x WHERE x.totem_id = v_totem AND x.encerrada_em IS NULL;
  IF v_totem IS NULL OR c.id IS NULL OR c.conta_id IS DISTINCT FROM v_conta OR NOT totem_conta_conexao_vale(c, v_agora) THEN
    RETURN QUERY SELECT 'sem_conta'::text, NULL::bigint, NULL::text, NULL::timestamptz;
    RETURN;
  END IF;
  v_servico := clube_conta_em_servico(v_conta, v_unidade);
  SELECT x.* INTO r FROM clube_regras_versao x WHERE x.id = clube_versao_vigente();
  IF p_desconto_tipo = 'funcionario' THEN
    SELECT x.vale INTO v_vale FROM loja_funcionario_da_conta(v_conta) x;
    v_porcento := coalesce((SELECT k.porcento FROM funcionario_desconto_config k ORDER BY k.id DESC LIMIT 1), 15);
    IF NOT coalesce(v_vale, false) OR p_desconto_centavos > least(p_subtotal_centavos::bigint, (p_subtotal_centavos::bigint * v_porcento + 50) / 100) THEN
      RETURN QUERY SELECT 'nao_vale'::text, NULL::bigint, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;
  ELSIF p_desconto_tipo = 'clube' THEN
    IF clube_membro_ativo(v_conta) IS NULL OR v_servico OR r.id IS NULL OR NOT r.ligado OR r.desconto_pb <= 0
       OR p_desconto_centavos > (p_subtotal_centavos::bigint * r.desconto_pb) / 10000
       OR (r.teto_desconto_centavos IS NOT NULL AND p_desconto_centavos > r.teto_desconto_centavos) THEN
      RETURN QUERY SELECT 'nao_vale'::text, NULL::bigint, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;
  END IF;
  v_premios := ARRAY(SELECT x FROM unnest(p_premios) x ORDER BY x);
  IF cardinality(v_premios) > 0 THEN
    IF clube_membro_ativo(v_conta) IS NULL OR v_servico OR r.id IS NULL OR NOT r.ligado THEN
      RETURN QUERY SELECT 'nao_vale'::text, NULL::bigint, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;
    SELECT count(*) FILTER (WHERE v.id IS NULL OR NOT v.ativo OR v.produto_id IS NULL OR v.id <> clube_premio_vigente(v.premio_id)), coalesce(sum(v.pontos), 0)
      INTO v_ruins, v_pontos
      FROM unnest(v_premios) x (versao) LEFT JOIN clube_premio_versao v ON v.id = x.versao;
    IF v_ruins > 0 THEN
      RETURN QUERY SELECT 'sem_premio'::text, NULL::bigint, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;
    IF totem_conta_saldo_para_trocar(v_conta) < v_pontos THEN
      RETURN QUERY SELECT 'sem_pontos'::text, NULL::bigint, NULL::text, NULL::timestamptz;
      RETURN;
    END IF;
  END IF;
  UPDATE totem_conta_autorizacao x SET encerrada_em = v_agora, encerramento = 'substituida' WHERE x.conexao_id = c.id AND x.encerrada_em IS NULL;
  INSERT INTO totem_conta_autorizacao (ref, conexao_id, digitos, desconto_tipo, desconto_centavos, subtotal_centavos, premios, resgate_pontos, pedida_em, expira_em, erros)
  VALUES (gen_random_uuid(), c.id, '00', p_desconto_tipo, p_desconto_centavos, p_subtotal_centavos, v_premios, v_pontos, v_agora, v_agora, 0)
  RETURNING * INTO a;
  RETURN QUERY SELECT 'ok'::text, a.id, a.digitos, a.expira_em;
END $$;

-- 11. Totem: a situação da confirmação que ele pediu (a tela pergunta a cada poucos segundos) e os valores dela (os que o próprio
--     totem pediu: o "Revisar" só aplica o desconto e os prêmios quando batem com o pedido de agora). Só a do próprio totem pelo
--     token (a autorização vale pela conexão; aqui é só para mostrar). Estado: aguardando, autorizada, usada (já foi para um
--     pedido), vencida (os 10 minutos), encerrada (substituída, 3 erros no celular ou a conexão acabou) ou nao_existe.
CREATE FUNCTION totem_conta_autorizacao_situacao(p_token_resumo text, p_autorizacao bigint)
RETURNS TABLE (estado text, desconto_tipo text, desconto_centavos integer, subtotal_centavos integer, premios integer[], resgate_pontos integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_totem integer;
  a totem_conta_autorizacao%ROWTYPE;
  c totem_conta_conexao%ROWTYPE;
  v_estado text;
BEGIN
  SELECT t.id INTO v_totem FROM totem_do_token(p_token_resumo) t;
  SELECT x.* INTO a FROM totem_conta_autorizacao x WHERE x.id = p_autorizacao;
  SELECT x.* INTO c FROM totem_conta_conexao x WHERE x.id = a.conexao_id;
  IF v_totem IS NULL OR a.id IS NULL OR c.totem_id IS DISTINCT FROM v_totem THEN
    RETURN QUERY SELECT 'nao_existe'::text, NULL::text, NULL::integer, NULL::integer, NULL::integer[], NULL::integer;
    RETURN;
  END IF;
  v_estado := CASE
    WHEN EXISTS (SELECT 1 FROM loja_pedido o WHERE o.totem_autorizacao_id = a.id) THEN 'usada'
    WHEN a.encerrada_em IS NOT NULL OR NOT totem_conta_conexao_vale(c, clock_timestamp()) THEN 'encerrada'
    WHEN a.expira_em <= clock_timestamp() THEN 'vencida'
    WHEN a.autorizada_em IS NOT NULL THEN 'autorizada'
    ELSE 'aguardando' END;
  RETURN QUERY SELECT v_estado, a.desconto_tipo, a.desconto_centavos, a.subtotal_centavos, a.premios, a.resgate_pontos;
END $$;

-- 12. Celular (a loja): a confirmação que o totem pediu para a própria conta, para a página /totem mostrar o que vai ser usado
--     (o tipo e o valor do desconto, o subtotal, os prêmios com os pontos) e pedir os 2 dígitos. Só a da conexão aberta e
--     confirmada da conta da sessão, ainda aberta, sem uso e dentro do prazo. Nunca os 2 dígitos. Só lê.
CREATE FUNCTION totem_conta_confirmacao_do_celular(p_segredo_conta text)
RETURNS TABLE (ref uuid, totem_nome text, desconto_tipo text, desconto_centavos integer, subtotal_centavos integer, resgate_pontos integer,
               premios text[], expira_em timestamptz, autorizada boolean, erros integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.ref, t.nome, a.desconto_tipo, a.desconto_centavos, a.subtotal_centavos, a.resgate_pontos,
    ARRAY(SELECT v.nome FROM unnest(a.premios) WITH ORDINALITY u (versao, n) JOIN clube_premio_versao v ON v.id = u.versao ORDER BY u.n),
    a.expira_em, a.autorizada_em IS NOT NULL, a.erros
  FROM totem_conta_sessao(p_segredo_conta) k
  JOIN totem_conta_conexao x ON x.conta_id = k.conta_id AND x.encerrada_em IS NULL
  JOIN totem t ON t.id = x.totem_id AND t.revogado_em IS NULL
  JOIN totem_conta_autorizacao a ON a.conexao_id = x.id AND a.encerrada_em IS NULL
  WHERE totem_conta_conexao_vale(x, clock_timestamp()) AND a.expira_em > clock_timestamp()
    AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.totem_autorizacao_id = a.id)
$$;

-- 13. Celular (a loja): "Usar" com os 2 dígitos que o totem mostra. Trava a conta (a mesma trava da 0124 e do "Pagar": o
--     "Pagar" do totem e as duas confirmações ao mesmo tempo passam uma de cada vez) e depois a autorização. Só a da conexão
--     aberta e confirmada da PRÓPRIA conta, que vale agora, aberta, sem uso e dentro dos 10 minutos. Dígitos errados contam (3
--     erros encerram a pedida: o totem pede de novo). Já autorizada: autorizada de novo (repetir não muda nada). Resultado:
--     autorizada, digitos_errados (com quantos restam), sem_tentativas, nao_serve (a MESMA para errada, vencida, encerrada,
--     usada, de outra conta ou de conexão que acabou) ou sem_conta (a sessão não vale).
CREATE FUNCTION totem_conta_autorizar(p_segredo_conta text, p_ref uuid, p_digitos text)
RETURNS TABLE (resultado text, restam integer)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_sessao bigint;
  v_conta integer;
  v_agora timestamptz;
  a totem_conta_autorizacao%ROWTYPE;
  c totem_conta_conexao%ROWTYPE;
BEGIN
  SELECT s.sessao_id, s.conta_id INTO v_sessao, v_conta FROM totem_conta_sessao(p_segredo_conta) s;
  IF v_conta IS NULL THEN
    RETURN QUERY SELECT 'sem_conta'::text, NULL::integer;
    RETURN;
  END IF;
  IF p_ref IS NULL THEN
    RETURN QUERY SELECT 'nao_serve'::text, NULL::integer;
    RETURN;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('totem_conta_conexao'), v_conta);
  SELECT x.* INTO a FROM totem_conta_autorizacao x WHERE x.ref = p_ref FOR UPDATE;
  SELECT x.* INTO c FROM totem_conta_conexao x WHERE x.id = a.conexao_id;
  v_agora := clock_timestamp();
  IF a.id IS NULL OR c.conta_id IS DISTINCT FROM v_conta OR NOT totem_conta_conexao_vale(c, v_agora)
     OR NOT EXISTS (SELECT 1 FROM totem_conta_sessao(p_segredo_conta) s WHERE s.sessao_id = v_sessao)
     OR a.encerrada_em IS NOT NULL OR a.expira_em <= v_agora
     OR EXISTS (SELECT 1 FROM loja_pedido o WHERE o.totem_autorizacao_id = a.id) THEN
    RETURN QUERY SELECT 'nao_serve'::text, NULL::integer;
    RETURN;
  END IF;
  IF a.autorizada_em IS NOT NULL THEN
    RETURN QUERY SELECT 'autorizada'::text, NULL::integer;
    RETURN;
  END IF;
  IF p_digitos IS NULL OR p_digitos !~ '^[0-9]{2}$' OR p_digitos <> a.digitos THEN
    IF a.erros + 1 >= 3 THEN
      UPDATE totem_conta_autorizacao x SET erros = a.erros + 1, encerrada_em = v_agora, encerramento = 'erros' WHERE x.id = a.id;
      RETURN QUERY SELECT 'sem_tentativas'::text, 0;
    ELSE
      UPDATE totem_conta_autorizacao x SET erros = a.erros + 1 WHERE x.id = a.id;
      RETURN QUERY SELECT 'digitos_errados'::text, 3 - (a.erros + 1);
    END IF;
    RETURN;
  END IF;
  UPDATE totem_conta_autorizacao x SET autorizada_em = v_agora, autorizada_sessao_id = v_sessao WHERE x.id = a.id;
  RETURN QUERY SELECT 'autorizada'::text, NULL::integer;
END $$;

-- 14. Permissões. Nenhuma função nova para PUBLIC. As do totem (prêmios, pedir a confirmação e a situação dela) só para o
--     erp_totem; as do celular (ver a confirmação e autorizar) só para o erp_loja (papeis-regras.ts: FUNCOES_DO_TOTEM e
--     FUNCOES_DA_LOJA). A tabela da autorização: nenhum papel lê nem grava direto. O papel do totem grava no loja_pedido o
--     desconto (tipo, valor e a versão do Clube), a troca (pontos e valor) e o número da autorização, e insere o item do prêmio;
--     continua sem ler a conta, o Clube, as conexões e as autorizações.
REVOKE ALL ON FUNCTION totem_conta_autorizacao_guardar(), clube_resgate_item_do_totem(), pedido_autor_do_totem_so_pelo_totem(), pedido_autor_e_do_totem(integer), totem_conta_conexao_do_totem(text), totem_conta_premios(text), totem_conta_saldo_para_trocar(integer),
  totem_conta_pedir_confirmacao(text, text, integer, integer, integer[]), totem_conta_autorizacao_situacao(text, bigint),
  totem_conta_confirmacao_do_celular(text), totem_conta_autorizar(text, uuid, text) FROM PUBLIC;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker', 'erp_loja', 'erp_totem'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON totem_conta_autorizacao FROM %I', r);
      EXECUTE format('REVOKE EXECUTE ON FUNCTION totem_conta_conexao_do_totem(text), totem_conta_premios(text), totem_conta_saldo_para_trocar(integer), '
        'totem_conta_pedir_confirmacao(text, text, integer, integer, integer[]), totem_conta_autorizacao_situacao(text, bigint), '
        'totem_conta_confirmacao_do_celular(text), totem_conta_autorizar(text, uuid, text) FROM %I', r);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_conta_premios(text), totem_conta_pedir_confirmacao(text, text, integer, integer, integer[]),
      totem_conta_autorizacao_situacao(text, bigint) TO erp_totem;
    GRANT INSERT (desconto_tipo, clube_versao_id, resgate_pontos, resgate_centavos, totem_autorizacao_id) ON loja_pedido TO erp_totem;
    GRANT INSERT (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos) ON clube_resgate_item TO erp_totem;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION totem_conta_confirmacao_do_celular(text), totem_conta_autorizar(text, uuid, text) TO erp_loja;
  END IF;
  -- L2 (revisão do PR 567): quem abre pedido (a gestão, o worker e a loja) responde "é o autor do totem?" (só sim ou não).
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker', 'erp_loja'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION pedido_autor_e_do_totem(integer) TO %I', r);
    END IF;
  END LOOP;
END $$;
