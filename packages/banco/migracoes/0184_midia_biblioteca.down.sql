-- Reverte a 0184 (só em desenvolvimento). Com algum arquivo na biblioteca (mesmo um envio abandonado) ou registro da mídia na
-- auditoria, a reversão é RECUSADA: apagaria histórico (RC-17). Nada do que já existia muda na ida, então nada volta além de
-- tirar o que a 0184 criou.
-- Tirar as chaves estrangeiras pede as tabelas usuario e unidade: com uma transação parada na frente, desiste em 5 segundos.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM midia_arquivo) OR EXISTS (SELECT 1 FROM midia_pedaco)
     OR EXISTS (SELECT 1 FROM auditoria a WHERE a.acao IN ('midia.editar', 'midia.publicar')) THEN
    RAISE EXCEPTION 'A 0184 não volta: há arquivo na biblioteca de mídia ou registro dela na auditoria (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE midia_pedaco;
DROP TABLE midia_arquivo;
DROP FUNCTION midia_pedaco_confere();
DROP FUNCTION midia_arquivo_so_avanca();
DROP FUNCTION midia_arquivo_novo();
