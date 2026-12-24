-- Volta da 0105 (E29 parte 3, decisão 0073). RECUSADA se houver qualquer versão da regra, prestação ou ajuste gravado (RC-17:
-- o histórico de dinheiro não se perde em silêncio; revisão do PR 409, B6). Sem linhas, tira tudo o que a ida criou. As
-- permissões dos papéis somem junto com as tabelas.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM entrega_regra_versao) OR EXISTS (SELECT 1 FROM entrega_prestacao) OR EXISTS (SELECT 1 FROM entrega_prestacao_ajuste) THEN
    RAISE EXCEPTION 'Volta da 0105 recusada: há regra do motoboy, prestação de contas ou ajuste gravados (RC-17). Faça o backup e trate à mão.';
  END IF;
END $$;
DROP TABLE entrega_prestacao_ajuste;
DROP TABLE entrega_prestacao_diaria;
DROP TABLE entrega_prestacao_item;
DROP TABLE entrega_prestacao;
DROP TABLE entrega_regra_bairro;
DROP TABLE entrega_regra_versao;
DROP FUNCTION entrega_prestacao_ajuste_confere();
DROP FUNCTION entrega_prestacao_soma_confere();
DROP FUNCTION entrega_prestacao_diaria_confere();
DROP FUNCTION entrega_prestacao_item_confere();
DROP FUNCTION entrega_versao_da_diaria(integer, integer, date);
DROP FUNCTION entrega_regra_da_entrega(integer, timestamptz, text, integer);
DROP FUNCTION entrega_valor_pela_regra(integer, text, integer);
DROP FUNCTION entrega_prestacao_confere();
DROP FUNCTION entrega_regra_versao_completa();
DROP FUNCTION entrega_regra_bairro_confere();
DROP FUNCTION entrega_dia_da_loja(integer, timestamptz);
DROP FUNCTION entrega_regra_vigente_em(integer, timestamptz);
