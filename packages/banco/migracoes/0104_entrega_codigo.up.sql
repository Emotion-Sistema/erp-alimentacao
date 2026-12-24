-- E29 Entregas, parte 2 (decisão 0073; RC-14, critérios 2 e 3): o código de confirmação da entrega.
-- O cliente vê 4 números na página do pedido quando o motoboy toca Saí; na porta, o motoboy digita o código e toca Entregue.
-- O banco nunca guarda o código: só o sal da entrega e o resumo com a chave do cofre (ERP_CHAVE_ENTREGA, fora do banco).
-- Quatro números se adivinham com 10 mil tentativas: a proteção de verdade é o limite de tentativas, aqui no banco.
--   entrega_codigo            o sal e o resumo de cada entrega (um por entrega, nascido no Saí);
--   entrega_codigo_tentativa  cada toque de Entregue com código: a chave do toque (o reenvio sem sinal conta uma vez),
--                             se acertou, quem, a hora no aparelho e a hora em que chegou;
--   entrega_codigo_liberacao  o caixa, depois de falar com o cliente: mais 3 tentativas, ou entregar sem o código; com o
--                             motivo, quem e quando.
-- Tudo só de inserção (RC-17). As tentativas só entram pela função entrega_codigo_tentar, que confere a trava (3 erros
-- seguidos) e compara o resumo; o Entregue do motoboy só entra no banco com uma tentativa certa ou com a liberação "sem código".

CREATE TABLE entrega_codigo (
  entrega_id  integer PRIMARY KEY REFERENCES entrega (id),
  sal         bytea NOT NULL CHECK (octet_length(sal) = 16),
  resumo      bytea NOT NULL CHECK (octet_length(resumo) = 32),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE entrega_codigo_tentativa (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entrega_id   integer NOT NULL REFERENCES entrega (id),
  -- A chave sorteada pelo aparelho a cada toque: o mesmo toque reenviado (sem sinal, resposta perdida) não conta de novo.
  chave        uuid NOT NULL CONSTRAINT entrega_codigo_tentativa_chave UNIQUE,
  acertou      boolean NOT NULL,
  por          integer NOT NULL REFERENCES usuario (id),
  -- A hora do toque no aparelho (sem sinal, a de antes do envio). Nula se estava fora do razoável (relógio errado).
  tocado_em    timestamptz,
  recebido_em  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX entrega_codigo_tentativa_entrega ON entrega_codigo_tentativa (entrega_id, id);

CREATE TABLE entrega_codigo_liberacao (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  entrega_id  integer NOT NULL REFERENCES entrega (id),
  tipo        text NOT NULL CHECK (tipo IN ('nova_chance', 'sem_codigo')),
  motivo      text NOT NULL CHECK (char_length(motivo) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]' AND motivo = btrim(motivo)),
  por         integer NOT NULL REFERENCES usuario (id),
  em          timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX entrega_codigo_liberacao_entrega ON entrega_codigo_liberacao (entrega_id, id);
-- "Entregar sem código" uma vez só por entrega (dois toques do caixa não gravam duas).
CREATE UNIQUE INDEX entrega_codigo_sem_codigo_uma_vez ON entrega_codigo_liberacao (entrega_id) WHERE tipo = 'sem_codigo';

-- A entrega está na rua: saiu, não terminou e o pedido não terminou. Senão, a mensagem do erro.
CREATE FUNCTION entrega_na_rua(p_entrega integer) RETURNS text
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = p_entrega AND x.tipo = 'saiu') THEN 'a entrega ainda não saiu'
    WHEN EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = p_entrega AND x.tipo IN ('entregue', 'nao_entregue', 'tirada')) THEN 'esta entrega já terminou'
    WHEN EXISTS (SELECT 1 FROM entrega e JOIN pedido_fim f ON f.pedido_id = e.pedido_id WHERE e.id = p_entrega) THEN 'o pedido já terminou'
  END
$$;

-- Os erros seguidos: as tentativas erradas depois da última "nova chance" do caixa.
CREATE FUNCTION entrega_codigo_erros_seguidos(p_entrega integer) RETURNS integer
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT count(*)::integer FROM entrega_codigo_tentativa t
  WHERE t.entrega_id = p_entrega AND NOT t.acertou
    AND t.recebido_em > coalesce((SELECT max(l.em) FROM entrega_codigo_liberacao l WHERE l.entrega_id = p_entrega AND l.tipo = 'nova_chance'), '-infinity')
$$;

-- O código nasce no Saí (o mesmo toque), uma vez por entrega.
CREATE FUNCTION entrega_codigo_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = NEW.entrega_id AND x.tipo = 'saiu')
     OR EXISTS (SELECT 1 FROM entrega_evento x WHERE x.entrega_id = NEW.entrega_id AND x.tipo IN ('entregue', 'nao_entregue', 'tirada')) THEN
    RAISE EXCEPTION 'entrega: o código nasce no Saí' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- A liberação do caixa: só com a entrega na rua, nunca por quem está com ela; "nova chance" só com a entrega travada (3 erros
-- seguidos).
CREATE FUNCTION entrega_codigo_liberacao_confere() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_erro text;
BEGIN
  -- Uma ordem só de travas (2ª revisão do PR 399): o pedido antes da entrega.
  PERFORM 1 FROM pedido p JOIN entrega e ON e.pedido_id = p.id WHERE e.id = NEW.entrega_id FOR UPDATE OF p;
  PERFORM 1 FROM entrega WHERE id = NEW.entrega_id FOR UPDATE;
  v_erro := entrega_na_rua(NEW.entrega_id);
  IF v_erro IS NOT NULL THEN
    RAISE EXCEPTION 'entrega: %', v_erro USING ERRCODE = 'check_violation';
  END IF;
  -- Quem está com a entrega (o motoboy da saída) não libera o próprio código, nem com outro cargo ativo (revisão do PR 403).
  IF EXISTS (SELECT 1 FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id WHERE e.id = NEW.entrega_id AND s.motoboy_id = NEW.por) THEN
    RAISE EXCEPTION 'entrega: quem está com a entrega não pode liberar o próprio código' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.tipo = 'nova_chance' AND entrega_codigo_erros_seguidos(NEW.entrega_id) < 3 THEN
    RAISE EXCEPTION 'entrega: o código não está travado' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- O Entregue do motoboy (migração 0099) só com o código certo ou com a liberação "sem código" do caixa.
CREATE FUNCTION entrega_evento_codigo_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.tipo = 'entregue'
     AND NOT EXISTS (SELECT 1 FROM entrega_codigo_tentativa t WHERE t.entrega_id = NEW.entrega_id AND t.acertou)
     AND NOT EXISTS (SELECT 1 FROM entrega_codigo_liberacao l WHERE l.entrega_id = NEW.entrega_id AND l.tipo = 'sem_codigo') THEN
    RAISE EXCEPTION 'entrega: Entregue sem o código do cliente' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- Uma tentativa do código (só por aqui: o aplicativo não insere tentativa direto). Trava a entrega; o mesmo toque (a chave)
-- devolve o resultado gravado; com 3 erros seguidos, recusa sem gravar; senão compara o resumo e grava. Quem toca é o motoboy
-- da saída. A hora do aparelho só vale entre 5 min antes do Saí e 2 min à frente do relógio do banco.
CREATE FUNCTION entrega_codigo_tentar(p_entrega integer, p_resumo bytea, p_chave uuid, p_por integer, p_tocado_em timestamptz)
RETURNS TABLE (acertou boolean, erros_seguidos integer, repetida boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_motoboy integer;
  v_feita entrega_codigo_tentativa%ROWTYPE;
  v_resumo bytea;
  v_saiu timestamptz;
  v_erro text;
  v_certo boolean;
BEGIN
  -- Uma ordem só de travas (2ª revisão do PR 399): o pedido antes da entrega (quem chama pelo domínio já travou os dois).
  PERFORM 1 FROM pedido p JOIN entrega e ON e.pedido_id = p.id WHERE e.id = p_entrega FOR UPDATE OF p;
  SELECT s.motoboy_id INTO v_motoboy FROM entrega e JOIN entrega_saida s ON s.id = e.saida_id WHERE e.id = p_entrega FOR UPDATE OF e;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'entrega: entrega não encontrada' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v_feita FROM entrega_codigo_tentativa t WHERE t.chave = p_chave;
  IF FOUND THEN
    IF v_feita.entrega_id <> p_entrega OR v_feita.por <> p_por THEN
      RAISE EXCEPTION 'entrega: a chave do toque é de outra entrega' USING ERRCODE = 'unique_violation';
    END IF;
    RETURN QUERY SELECT v_feita.acertou, entrega_codigo_erros_seguidos(p_entrega), true;
    RETURN;
  END IF;
  IF p_por IS DISTINCT FROM v_motoboy THEN
    RAISE EXCEPTION 'entrega: só o motoboy da saída toca este passo' USING ERRCODE = 'check_violation';
  END IF;
  v_erro := entrega_na_rua(p_entrega);
  IF v_erro IS NOT NULL THEN
    RAISE EXCEPTION 'entrega: %', v_erro USING ERRCODE = 'check_violation';
  END IF;
  SELECT c.resumo INTO v_resumo FROM entrega_codigo c WHERE c.entrega_id = p_entrega;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'entrega: esta entrega não tem código' USING ERRCODE = 'check_violation';
  END IF;
  IF entrega_codigo_erros_seguidos(p_entrega) >= 3 THEN
    RAISE EXCEPTION 'entrega: código travado' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.em INTO v_saiu FROM entrega_evento x WHERE x.entrega_id = p_entrega AND x.tipo = 'saiu';
  v_certo := p_resumo IS NOT NULL AND p_resumo = v_resumo;
  INSERT INTO entrega_codigo_tentativa (entrega_id, chave, acertou, por, tocado_em)
  VALUES (p_entrega, p_chave, v_certo, p_por,
          CASE WHEN p_tocado_em BETWEEN v_saiu - interval '5 minutes' AND clock_timestamp() + interval '2 minutes' THEN p_tocado_em END);
  RETURN QUERY SELECT v_certo, entrega_codigo_erros_seguidos(p_entrega), false;
END $$;

-- Ninguém executa a tentativa pelo PUBLIC (o papeis.ts dá ao aplicativo e tira do worker; a loja não tem).
REVOKE EXECUTE ON FUNCTION entrega_codigo_tentar(integer, bytea, uuid, integer, timestamptz) FROM PUBLIC;

CREATE TRIGGER entrega_codigo_confere BEFORE INSERT ON entrega_codigo FOR EACH ROW EXECUTE FUNCTION entrega_codigo_confere();
CREATE TRIGGER entrega_codigo_liberacao_confere BEFORE INSERT ON entrega_codigo_liberacao FOR EACH ROW EXECUTE FUNCTION entrega_codigo_liberacao_confere();
-- O nome vem depois de entrega_evento_confere (o PostgreSQL dispara pela ordem do nome): a ordem dos passos é conferida antes.
CREATE TRIGGER entrega_evento_exige_codigo BEFORE INSERT ON entrega_evento FOR EACH ROW EXECUTE FUNCTION entrega_evento_codigo_confere();

CREATE TRIGGER entrega_codigo_imutavel BEFORE UPDATE OR DELETE ON entrega_codigo FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_codigo_sem_truncate BEFORE TRUNCATE ON entrega_codigo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_codigo_tentativa_imutavel BEFORE UPDATE OR DELETE ON entrega_codigo_tentativa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_codigo_tentativa_sem_truncate BEFORE TRUNCATE ON entrega_codigo_tentativa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_codigo_liberacao_imutavel BEFORE UPDATE OR DELETE ON entrega_codigo_liberacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER entrega_codigo_liberacao_sem_truncate BEFORE TRUNCATE ON entrega_codigo_liberacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
