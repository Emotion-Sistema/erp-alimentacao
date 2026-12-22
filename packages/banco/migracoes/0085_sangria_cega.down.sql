-- Reverte a 0085 (só em desenvolvimento) sem perder nada (RC-17): quem viu o valor fica numa tabela de arquivo; as duas
-- regras voltam ao texto da 0049 e da 0048.
-- Com a volta, quem viu o valor (ou fez a contagem surpresa depois da sangria) volta a poder recontar, e a conferência
-- volta a não esperar a recontagem.

CREATE OR REPLACE FUNCTION caixa_conferencia_outro() RETURNS trigger LANGUAGE plpgsql AS $$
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
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION caixa_envelope_recontagem_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE e record;
BEGIN
  SELECT en.valor_centavos, s.operador_id, en.por, m.autorizado_por INTO e
    FROM caixa_envelope en JOIN caixa_sessao s ON s.id = en.sessao_id LEFT JOIN caixa_movimento m ON m.id = en.movimento_id
    WHERE en.id = NEW.envelope_id;
  IF NEW.por = e.operador_id OR NEW.por = e.por THEN
    RAISE EXCEPTION 'Quem fechou o caixa não reconta o próprio envelope.';
  END IF;
  IF NEW.por = e.autorizado_por THEN
    RAISE EXCEPTION 'Quem autorizou a sangria não reconta o envelope dela.';
  END IF;
  IF (NOT NEW.encontrado AND NEW.contado_detalhe <> '{}'::jsonb) THEN
    RAISE EXCEPTION 'Envelope não encontrado não tem contagem.';
  END IF;
  IF NEW.diferenca_centavos <> NEW.contado_centavos - e.valor_centavos THEN
    RAISE EXCEPTION 'Diferença da recontagem não confere.';
  END IF;
  RETURN NEW;
END $$;

DROP FUNCTION caixa_conhece_o_envelope(integer, integer);
DROP FUNCTION caixa_cego(integer);
DROP FUNCTION caixa_motivo_cego(integer);
DROP FUNCTION caixa_esperam_frente(integer);
DROP FUNCTION caixa_esperam_atras(integer);
DROP FUNCTION caixa_cadeia_frente(integer);
DROP FUNCTION caixa_cadeia_atras_corte(integer);
DROP FUNCTION caixa_cadeia_atras(integer);
DROP FUNCTION caixa_passa_adiante_sem_conferencia(integer);
DROP FUNCTION caixa_passa_adiante(integer);
DROP FUNCTION caixa_cadeia_limite();
DROP FUNCTION caixa_ve_tudo(integer, integer);
DROP FUNCTION caixa_envelope_esperando(integer);
DROP FUNCTION caixa_sessao_seguinte(integer);
DROP FUNCTION caixa_sessao_anterior(integer);
DROP INDEX caixa_sessao_terminal_abertura;
DROP INDEX caixa_envelope_sessao;

-- Quem viu o valor vai para a tabela de arquivo (a primeira volta a cria; uma volta seguinte junta as linhas nela).
DO $$
BEGIN
  IF to_regclass('caixa_autorizacao_visto_arquivo_0085') IS NULL THEN
    ALTER TABLE caixa_autorizacao_visto RENAME TO caixa_autorizacao_visto_arquivo_0085;
    ALTER TABLE caixa_autorizacao_visto_arquivo_0085 RENAME CONSTRAINT caixa_autorizacao_visto_pkey TO caixa_autorizacao_visto_arquivo_0085_pkey;
    ALTER TABLE caixa_autorizacao_visto_arquivo_0085 DROP CONSTRAINT caixa_autorizacao_visto_pedido_id_fkey;
    ALTER TABLE caixa_autorizacao_visto_arquivo_0085 DROP CONSTRAINT caixa_autorizacao_visto_usuario_id_fkey;
    ALTER INDEX caixa_autorizacao_visto_usuario RENAME TO caixa_autorizacao_visto_arquivo_0085_usuario;
  ELSE
    INSERT INTO caixa_autorizacao_visto_arquivo_0085 (pedido_id, usuario_id, em)
      SELECT pedido_id, usuario_id, em FROM caixa_autorizacao_visto ON CONFLICT DO NOTHING;
    DROP TABLE caixa_autorizacao_visto;
  END IF;
END $$;
