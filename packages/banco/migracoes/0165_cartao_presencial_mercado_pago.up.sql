-- Cartão presencial pela Mercado Pago Point (decisão 0066, H250 a H259; decisão do responsável de 26/12/2026): o que o
-- adaptador precisa guardar, porque a Mercado Pago só consulta uma ordem pelo número DELA (order_id, "ORD" + 26 letras e
-- números) e não pela nossa referência (consulta pelo external_reference: NÃO ENCONTRADA na documentação; H254).
-- Só inserção (RC-17). Nenhum dado de pessoa nem de cartão: a referência, o terminal, o valor e os números da Mercado Pago.
-- NENHUM papel além de erp_app e erp_worker (o GRANT geral de papeis-regras.ts) usa estas tabelas direto: a loja e o site não
-- recebem nada. O totem (que inicia, consulta e cancela pelo servidor dele, como no simulador da 0161; nota B4 da H86) só
-- executa as quatro funções estreitas do fim deste arquivo, pela referência: nunca lê nem grava as tabelas.

-- 1. A cobrança como foi pedida, gravada ANTES de falar com a Mercado Pago: a mesma referência sempre manda o MESMO pedido
--    (a mesma chave de idempotência com outro corpo seria recusada por ela), e outro valor ou terminal é recusado aqui.
CREATE TABLE cartao_presencial_mp_cobranca (
  referencia        text PRIMARY KEY CHECK (referencia ~ '^[A-Za-z0-9]{1,35}$'),
  terminal          text NOT NULL CHECK (terminal ~ '^[A-Za-z0-9_-]{1,64}$'),
  valor_centavos    integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  validade_segundos integer NOT NULL CHECK (validade_segundos BETWEEN 30 AND 10800),
  descricao         text NOT NULL CHECK (char_length(descricao) <= 140),
  criada_em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER cartao_presencial_mp_cobranca_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_mp_cobranca FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_mp_cobranca_sem_truncate BEFORE TRUNCATE ON cartao_presencial_mp_cobranca FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. O número da ordem que a Mercado Pago deu: UM por cobrança e uma cobrança por ordem (a primeira gravação vale).
CREATE TABLE cartao_presencial_mp_ordem (
  referencia text PRIMARY KEY REFERENCES cartao_presencial_mp_cobranca (referencia),
  order_id   text NOT NULL UNIQUE CHECK (order_id ~ '^ORD[A-Za-z0-9]{26}$'),
  criada_em  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER cartao_presencial_mp_ordem_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_mp_ordem FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_mp_ordem_sem_truncate BEFORE TRUNCATE ON cartao_presencial_mp_ordem FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. Cada envio da criação à Mercado Pago e cada recusa certa dela (a ordem NÃO foi criada: terminal ocupado, pedido
--    inválido, credencial recusada). Sem o número da ordem, a consulta só diz "ela não conhece" quando TODO envio foi
--    recusado com certeza; senão (resposta perdida), não adivinha.
CREATE TABLE cartao_presencial_mp_envio (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  referencia text NOT NULL REFERENCES cartao_presencial_mp_cobranca (referencia),
  resultado  text NOT NULL CHECK (resultado IN ('enviado', 'recusado')),
  codigo     text CHECK (codigo ~ '^[A-Za-z0-9_]{1,64}$'),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT cartao_presencial_mp_envio_codigo CHECK ((resultado = 'recusado') = (codigo IS NOT NULL))
);
CREATE INDEX cartao_presencial_mp_envio_referencia ON cartao_presencial_mp_envio (referencia);
CREATE TRIGGER cartao_presencial_mp_envio_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_mp_envio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_mp_envio_sem_truncate BEFORE TRUNCATE ON cartao_presencial_mp_envio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4. A devolução que a Mercado Pago aceitou (resposta 201 do /refund), pela NOSSA chave: a mesma chave é sempre a mesma
--    devolução. A situação (processando, feita) vem sempre da consulta da ordem.
CREATE TABLE cartao_presencial_mp_devolucao (
  chave          text PRIMARY KEY CHECK (chave ~ '^[A-Za-z0-9]{1,35}$'),
  order_id       text NOT NULL REFERENCES cartao_presencial_mp_ordem (order_id),
  valor_centavos integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  id_devolucao   text NOT NULL UNIQUE CHECK (id_devolucao ~ '^[A-Za-z0-9]{1,64}$'),
  criada_em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX cartao_presencial_mp_devolucao_ordem ON cartao_presencial_mp_devolucao (order_id);
CREATE TRIGGER cartao_presencial_mp_devolucao_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_mp_devolucao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_mp_devolucao_sem_truncate BEFORE TRUNCATE ON cartao_presencial_mp_devolucao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 5. A devolução PEDIDA por nós, gravada ANTES de mandar o /refund (H260): uma ordem `refunded` só conta como o pagamento que
--    houve (e a devolução que nós pedimos) se houver pedido nosso; sem ele (estorno pelo painel ou na maquininha), "conferir".
CREATE TABLE cartao_presencial_mp_devolucao_pedida (
  chave          text PRIMARY KEY CHECK (chave ~ '^[A-Za-z0-9]{1,35}$'),
  order_id       text NOT NULL REFERENCES cartao_presencial_mp_ordem (order_id),
  valor_centavos integer NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000),
  criada_em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX cartao_presencial_mp_devolucao_pedida_ordem ON cartao_presencial_mp_devolucao_pedida (order_id);
CREATE TRIGGER cartao_presencial_mp_devolucao_pedida_imutavel BEFORE UPDATE OR DELETE ON cartao_presencial_mp_devolucao_pedida FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER cartao_presencial_mp_devolucao_pedida_sem_truncate BEFORE TRUNCATE ON cartao_presencial_mp_devolucao_pedida FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 6. As funções estreitas (SECURITY DEFINER) do adaptador: a gestão, o worker e o totem usam as mesmas. Pela referência (35
--    letras e números sorteadas: ninguém adivinha a de outro), sem devolver nada de pessoa.
-- VOLATILE (e não STABLE): as contas usam clock_timestamp(), que muda dentro do mesmo comando.
-- A cobrança como está guardada, com o número da ordem e as contas de prazo, idempotência (24 h, a da Mercado Pago; H244) e envios.
CREATE FUNCTION cartao_presencial_mp_linha(p_ref text)
RETURNS TABLE (referencia text, terminal text, valor integer, validade integer, descricao text, criada_em timestamptz,
               vencida_ha_mais_de_uma_hora boolean, passou_da_idempotencia boolean, order_id text, so_recusas boolean,
               devolucao_pedida boolean)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT c.referencia, c.terminal, c.valor_centavos, c.validade_segundos, c.descricao, c.criada_em,
         c.criada_em + make_interval(secs => c.validade_segundos) + interval '1 hour' < clock_timestamp(),
         c.criada_em + interval '24 hours' < clock_timestamp(),
         o.order_id,
         (SELECT count(*) FILTER (WHERE e.resultado = 'enviado') = count(*) FILTER (WHERE e.resultado = 'recusado')
            FROM cartao_presencial_mp_envio e WHERE e.referencia = c.referencia),
         EXISTS (SELECT 1 FROM cartao_presencial_mp_devolucao_pedida d WHERE d.order_id = o.order_id)
  FROM cartao_presencial_mp_cobranca c LEFT JOIN cartao_presencial_mp_ordem o ON o.referencia = c.referencia
  WHERE c.referencia = p_ref
$$;

-- Grava o pedido (a primeira gravação vale) e devolve a linha.
CREATE FUNCTION cartao_presencial_mp_pedir(p_ref text, p_terminal text, p_valor integer, p_validade integer, p_descricao text)
RETURNS TABLE (referencia text, terminal text, valor integer, validade integer, descricao text, criada_em timestamptz,
               vencida_ha_mais_de_uma_hora boolean, passou_da_idempotencia boolean, order_id text, so_recusas boolean,
               devolucao_pedida boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
BEGIN
  INSERT INTO cartao_presencial_mp_cobranca AS c (referencia, terminal, valor_centavos, validade_segundos, descricao)
  VALUES (p_ref, p_terminal, p_valor, p_validade, p_descricao) ON CONFLICT ON CONSTRAINT cartao_presencial_mp_cobranca_pkey DO NOTHING;
  RETURN QUERY SELECT * FROM cartao_presencial_mp_linha(p_ref);
END $$;

-- Um envio da criação (p_codigo nulo) ou a recusa certa dela (o código da Mercado Pago).
CREATE FUNCTION cartao_presencial_mp_enviar(p_ref text, p_codigo text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  INSERT INTO cartao_presencial_mp_envio (referencia, resultado, codigo) VALUES (p_ref, CASE WHEN p_codigo IS NULL THEN 'enviado' ELSE 'recusado' END, p_codigo)
$$;

-- Grava o número da ordem (a primeira gravação vale) e devolve o que ficou gravado.
CREATE FUNCTION cartao_presencial_mp_gravar_ordem(p_ref text, p_order text)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v text;
BEGIN
  INSERT INTO cartao_presencial_mp_ordem (referencia, order_id) VALUES (p_ref, p_order) ON CONFLICT DO NOTHING;
  SELECT o.order_id INTO v FROM cartao_presencial_mp_ordem o WHERE o.referencia = p_ref;
  RETURN v;
END $$;

REVOKE ALL ON FUNCTION cartao_presencial_mp_linha(text), cartao_presencial_mp_pedir(text, text, integer, integer, text), cartao_presencial_mp_enviar(text, text),
  cartao_presencial_mp_gravar_ordem(text, text) FROM PUBLIC;
DO $$
DECLARE
  r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['erp_app', 'erp_worker', 'erp_totem'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION cartao_presencial_mp_linha(text), cartao_presencial_mp_pedir(text, text, integer, integer, text), '
        'cartao_presencial_mp_enviar(text, text), cartao_presencial_mp_gravar_ordem(text, text) TO %I', r);
    END IF;
  END LOOP;
END $$;
