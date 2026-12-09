-- Reversão da 0065 (só desenvolvimento e homologação; em produção, procedimento manual da skill migracao-segura).
-- Reverta junto o código fiscal (packages/dominio/src/fiscal*.ts, as rotas e as telas).
--
-- O gatilho do Pago sai primeiro (nenhuma nota nova é pedida). Os registros fiscais (configuração, cadastro fiscal dos
-- produtos, documentos, eventos, envios e respostas) nunca se apagam (RC-17): vazios, saem; com registros, ficam
-- guardados em tabelas de arquivo. Os eventos "fiscal.*" da outbox ficam (a outbox é só de inserção). O "lado do
-- provedor" do simulador é de mentira e é descartado.
--
-- RISCO DAS REFERÊNCIAS (chave de idempotência no emissor): a referência é ERP<código da instalação>U<loja>P<pedido>N<seq>.
-- O código da instalação (fiscal_instalacao) vai para o arquivo junto; subir a 0065 de novo sorteia OUTRO código, então
-- as notas novas não repetem referências que o emissor já conhece (o que faria o emissor devolver uma nota antiga para um
-- pedido novo). Se alguém recriar a tabela à mão com o código antigo, ou restaurar um backup e refazer pedidos, as
-- referências ERP<código>U..P..N1 podem repetir: troque o código (uma linha nova em fiscal_instalacao) antes de religar a
-- emissão. Com um emissor real, combine isso com o contador e o provedor.
DROP TRIGGER fiscal_pedir_nota_no_pago ON pedido_conta_evento;
DROP FUNCTION fiscal_pedir_nota_no_pago();

DROP TABLE fiscal_simulador_chamada;
DROP TABLE fiscal_simulador_cenario;
DROP TABLE fiscal_simulador_cancelamento;
DROP TABLE fiscal_simulador_nota;

DO $$
DECLARE
  sufixo text := to_char(clock_timestamp(), 'YYYYMMDDHH24MISS');
  t text;
  i record;
  -- Com qualquer registro, todas vão para o arquivo juntas (as referências entre elas continuam valendo).
  tem boolean := EXISTS (SELECT 1 FROM fiscal_resposta) OR EXISTS (SELECT 1 FROM fiscal_envio)
    OR EXISTS (SELECT 1 FROM fiscal_documento_evento) OR EXISTS (SELECT 1 FROM fiscal_documento)
    OR EXISTS (SELECT 1 FROM produto_fiscal) OR EXISTS (SELECT 1 FROM fiscal_config);
BEGIN
  -- Da folha para a raiz.
  FOREACH t IN ARRAY ARRAY['fiscal_resposta', 'fiscal_envio', 'fiscal_documento_situacao', 'fiscal_documento_evento', 'fiscal_documento', 'produto_fiscal', 'fiscal_config', 'fiscal_instalacao'] LOOP
    IF tem THEN
      -- Índices com nome fixo também mudam de nome (para subir de novo sem conflito).
      FOR i IN SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = t LOOP
        EXECUTE format('ALTER INDEX %I RENAME TO %I', i.indexname, left(i.indexname, 40) || '_' || sufixo);
      END LOOP;
      EXECUTE format('ALTER TABLE %I RENAME TO %I', t, t || '_arquivo_' || sufixo);
    ELSE
      EXECUTE format('DROP TABLE %I', t);
    END IF;
  END LOOP;
END $$;

-- As funções dos gatilhos ficam enquanto alguma tabela de arquivo as usa.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fiscal_documento_evento_transicao') THEN
    DROP FUNCTION fiscal_documento_evento_transicao();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fiscal_documento_regra') THEN
    DROP FUNCTION fiscal_documento_regra();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fiscal_documento_evento_espelho') THEN
    DROP FUNCTION fiscal_documento_evento_espelho();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'fiscal_documento_situacao_so_pelo_evento') THEN
    DROP FUNCTION fiscal_documento_situacao_so_pelo_evento();
  END IF;
END $$;
