-- Reversão da 0068 (só desenvolvimento). Tira as regras e a área da loja online; reverta junto o código que as usa
-- (packages/dominio/src/loja-online.ts, as rotas /api/loja da loja e a seção Loja online das Configurações).
-- Nenhum pedido depende destas tabelas na parte 1 (o pedido online só nasce na E27).
DROP INDEX IF EXISTS pedido_delivery_aberto_em;
DROP TABLE IF EXISTS loja_online_bairro_versao;
DROP TABLE IF EXISTS loja_online_bairro;
DROP TABLE IF EXISTS loja_online_config;
