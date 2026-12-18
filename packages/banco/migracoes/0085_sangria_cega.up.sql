-- Sangria cega até a recontagem (decisão 0069; resposta do responsável de 17/12/2026 à decisão 0039, item 16: "ESCONDER").
-- Ninguém que possa recontar um envelope vê o valor declarado antes de recontá-lo. O valor continua gravado em
-- caixa_movimento e caixa_envelope (RC-17); o que muda é o que se mostra, e quem pode recontar.
-- Só adiciona (tabela nova) e troca o corpo de duas regras; nenhum dado muda.
--
-- 1. caixa_autorizacao_visto: quem viu o valor de um pedido de sangria pelo celular (Autorizações → "Ver o valor", ou
--    ao responder). Só inserção.
-- 2. A recontagem passa a recusar também (além de quem fechou, fez ou autorizou a sangria):
--    a) quem viu o valor de um pedido de sangria daquele caixa, feito até a hora da sangria: o pedido usado nela, ou um
--       pedido não usado (recusado, vencido) com o mesmo valor (o caixa pediu de novo e outra pessoa aprovou);
--    b) quem fez uma contagem surpresa daquele caixa depois da sangria (viu o esperado da gaveta, que já a descontava).
--    Os sócios (dono e gerente_geral) não entram nesses dois bloqueios: veem tudo sobre dinheiro e recontam assim mesmo
--    (responsável, 18/12/2026). Quem autorizou a sangria continua sem recontar, sócio ou não.
-- 3. A conferência do fechamento (do sistema ou do gerente) espera a recontagem de todos os envelopes daquele caixa:
--    a diferença e o "conferido" deixariam deduzir o valor dos envelopes.
-- As duas regras passam a ter o search_path fixo (pg_catalog, public, pg_temp), como as funções da 0080 e da 0084.

CREATE TABLE caixa_autorizacao_visto (
  pedido_id  integer NOT NULL REFERENCES caixa_autorizacao_pedido (id),
  usuario_id integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (pedido_id, usuario_id)
);
CREATE INDEX caixa_autorizacao_visto_usuario ON caixa_autorizacao_visto (usuario_id);
CREATE TRIGGER caixa_autorizacao_visto_imutavel BEFORE UPDATE OR DELETE ON caixa_autorizacao_visto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_autorizacao_visto_sem_truncate BEFORE TRUNCATE ON caixa_autorizacao_visto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
-- Ida depois de uma volta: quem viu volta da tabela de arquivo (a volta guarda lá; nada se perde). O arquivo continua.
DO $$
BEGIN
  IF to_regclass('caixa_autorizacao_visto_arquivo_0085') IS NOT NULL THEN
    INSERT INTO caixa_autorizacao_visto (pedido_id, usuario_id, em)
      SELECT a.pedido_id, a.usuario_id, a.em FROM caixa_autorizacao_visto_arquivo_0085 a
      WHERE EXISTS (SELECT 1 FROM caixa_autorizacao_pedido p WHERE p.id = a.pedido_id) AND EXISTS (SELECT 1 FROM usuario u WHERE u.id = a.usuario_id)
      ON CONFLICT DO NOTHING;
  END IF;
END $$;

-- A regra única de "esta pessoa já conhece o valor desta sangria" (o aplicativo usa a mesma função). Os sócios (dono e
-- gerente_geral com cargo vigente na loja do caixa) veem tudo sobre dinheiro e recontam mesmo assim (responsável,
-- 18/12/2026): para eles, nunca.
CREATE FUNCTION caixa_conhece_a_sangria(p_usuario integer, p_movimento integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT NOT EXISTS (
      SELECT 1 FROM caixa_movimento m JOIN caixa_sessao s ON s.id = m.sessao_id
      JOIN usuario_perfil up ON up.usuario_id = p_usuario AND up.unidade_id = s.unidade_id AND up.removido_em IS NULL
        AND up.perfil_codigo IN ('dono', 'gerente_geral')
      WHERE m.id = p_movimento)
  AND (EXISTS (
      SELECT 1 FROM caixa_movimento m JOIN caixa_autorizacao_pedido p ON p.sessao_id = m.sessao_id AND p.operacao = 'sangria'
      JOIN caixa_autorizacao_visto v ON v.pedido_id = p.id AND v.usuario_id = p_usuario
      WHERE m.id = p_movimento AND p.criado_em <= m.em
        AND (
          -- o pedido usado nesta sangria
          EXISTS (SELECT 1 FROM caixa_autorizacao_uso u WHERE u.pedido_id = p.id AND u.alvo_tipo = 'caixa_movimento' AND u.alvo_id = m.id::text)
          -- ou um pedido não usado (recusado, vencido) com o mesmo valor
          OR (NOT EXISTS (SELECT 1 FROM caixa_autorizacao_uso u WHERE u.pedido_id = p.id)
              AND p.contexto->>'valorCentavos' = m.valor_centavos::text)))
    OR EXISTS (
      SELECT 1 FROM caixa_movimento m JOIN caixa_contagem_surpresa c ON c.sessao_id = m.sessao_id
      WHERE m.id = p_movimento AND c.por = p_usuario AND c.inicio >= m.em))
$$;

CREATE OR REPLACE FUNCTION caixa_envelope_recontagem_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE e record;
BEGIN
  SELECT en.valor_centavos, s.operador_id, en.por, m.autorizado_por, en.movimento_id INTO e
    FROM caixa_envelope en JOIN caixa_sessao s ON s.id = en.sessao_id LEFT JOIN caixa_movimento m ON m.id = en.movimento_id
    WHERE en.id = NEW.envelope_id;
  IF NEW.por = e.operador_id OR NEW.por = e.por THEN
    RAISE EXCEPTION 'Quem fechou o caixa não reconta o próprio envelope.';
  END IF;
  IF NEW.por = e.autorizado_por THEN
    RAISE EXCEPTION 'Quem autorizou a sangria não reconta o envelope dela.';
  END IF;
  IF e.movimento_id IS NOT NULL AND caixa_conhece_a_sangria(NEW.por, e.movimento_id) THEN
    RAISE EXCEPTION 'Quem já viu o valor desta sangria não reconta o envelope dela.';
  END IF;
  IF (NOT NEW.encontrado AND NEW.contado_detalhe <> '{}'::jsonb) THEN
    RAISE EXCEPTION 'Envelope não encontrado não tem contagem.';
  END IF;
  IF NEW.diferenca_centavos <> NEW.contado_centavos - e.valor_centavos THEN
    RAISE EXCEPTION 'Diferença da recontagem não confere.';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION caixa_conferencia_outro() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record;
BEGIN
  SELECT s.operador_id, ap.diferenca_centavos, ap.tolerancia_centavos INTO a
    FROM caixa_sessao s JOIN caixa_apuracao ap ON ap.sessao_id = s.id WHERE s.id = NEW.sessao_id;
  IF NEW.por IS NOT NULL AND NEW.por = a.operador_id THEN
    RAISE EXCEPTION 'Quem fechou o caixa não confere o próprio fechamento.';
  END IF;
  IF NEW.automatica AND abs(a.diferenca_centavos) > a.tolerancia_centavos THEN
    RAISE EXCEPTION 'Diferença acima da tolerância: só o gerente confere.';
  END IF;
  IF EXISTS (SELECT 1 FROM caixa_envelope en WHERE en.sessao_id = NEW.sessao_id
               AND NOT EXISTS (SELECT 1 FROM caixa_envelope_recontagem r WHERE r.envelope_id = en.id)) THEN
    RAISE EXCEPTION 'Reconte antes os envelopes deste caixa.';
  END IF;
  RETURN NEW;
END $$;

-- Permissões de sempre: nenhuma para PUBLIC; o aplicativo e o worker executam a regra.
REVOKE ALL ON FUNCTION caixa_conhece_a_sangria(integer, integer) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT EXECUTE ON FUNCTION caixa_conhece_a_sangria(integer, integer) TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    GRANT EXECUTE ON FUNCTION caixa_conhece_a_sangria(integer, integer) TO erp_worker;
  END IF;
END $$;
