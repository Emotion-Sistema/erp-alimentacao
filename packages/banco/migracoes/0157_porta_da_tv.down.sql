-- Reverte a 0157 (só em desenvolvimento). Com alguma TV cadastrada, código gerado, tentativa de pareamento ou registro da TV
-- na auditoria, a reversão é RECUSADA: apagaria histórico (RC-17). Nada do que já existia muda na ida, então nada volta além
-- de tirar o que a 0157 criou.
-- Com uma transação parada na frente (tirar as chaves estrangeiras pede as tabelas usuario e unidade), desiste em 5 segundos
-- em vez de esperar para sempre, como a 0149 e a 0152.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM painel_tv) OR EXISTS (SELECT 1 FROM painel_tv_codigo) OR EXISTS (SELECT 1 FROM painel_tv_tentativa)
     OR EXISTS (SELECT 1 FROM auditoria a WHERE a.acao IN ('painel.parear', 'painel.acesso', 'tvs.gerenciar'))
     OR EXISTS (SELECT 1 FROM aviso a WHERE a.tipo = 'painel.pareamento_erros') THEN
    RAISE EXCEPTION 'A 0157 não volta: há TV, código, tentativa de pareamento ou registro da TV (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION painel_fila(text);
DROP FUNCTION painel_acesso_recusado(text, integer, text);
DROP FUNCTION painel_do_token(text);
DROP FUNCTION painel_pareamento_usar(bigint, text);
DROP FUNCTION painel_pareamento_tentar(text, text, text);
ALTER TABLE painel_tv DROP CONSTRAINT painel_tv_codigo_usado_fk;
ALTER TABLE painel_tv_codigo DROP CONSTRAINT painel_tv_codigo_tentativa;
DROP TABLE painel_tv_tentativa;
DROP TABLE painel_tv_codigo;
DROP TABLE painel_tv;
DROP FUNCTION painel_tv_tentativa_so_avalia();
DROP FUNCTION painel_tv_codigo_so_encerra();
DROP FUNCTION painel_tv_codigo_hora_do_banco();
DROP FUNCTION painel_tv_so_avanca();
