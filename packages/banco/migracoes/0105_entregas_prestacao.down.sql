-- DESTRUTIVA: apaga a regra de quanto o motoboy recebe (as versões) e as prestações de contas (E29 parte 3, decisão 0073).
-- Em produção, só com backup e confirmação (skill migracao-segura). As permissões dos papéis somem junto com as tabelas.
DROP TABLE entrega_prestacao_diaria;
DROP TABLE entrega_prestacao_item;
DROP TABLE entrega_prestacao;
DROP TABLE entrega_regra_bairro;
DROP TABLE entrega_regra_versao;
DROP FUNCTION entrega_prestacao_soma_confere();
DROP FUNCTION entrega_prestacao_diaria_confere();
DROP FUNCTION entrega_prestacao_item_confere();
DROP FUNCTION entrega_valor_pela_regra(integer, text, integer);
DROP FUNCTION entrega_prestacao_confere();
DROP FUNCTION entrega_regra_versao_completa();
DROP FUNCTION entrega_regra_bairro_confere();
DROP FUNCTION entrega_regra_vigente(integer);
