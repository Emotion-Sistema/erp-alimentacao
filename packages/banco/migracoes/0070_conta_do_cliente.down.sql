-- Reversão da 0070 (só desenvolvimento). Tira as contas de clientes da loja online e os vínculos; reverta junto o código
-- que as usa (packages/dominio/src/cliente-conta.ts e as rotas /api/loja/conta). As contas e os dados pessoais somem.
DROP TABLE IF EXISTS limite_tentativa;
DROP TABLE IF EXISTS cliente_convenio_fim;
DROP TABLE IF EXISTS cliente_convenio_decisao;
DROP TABLE IF EXISTS cliente_convenio_pedido;
DROP TABLE IF EXISTS cliente_funcionario_fim;
DROP TABLE IF EXISTS cliente_funcionario;
DROP TABLE IF EXISTS cliente_sessao;
DROP TABLE IF EXISTS cliente_codigo;
DROP TABLE IF EXISTS cliente_evento;
DROP TABLE IF EXISTS cliente_aceite;
DROP TABLE IF EXISTS cliente_dados;
DROP TABLE IF EXISTS cliente_conta_fim;
DROP TABLE IF EXISTS cliente_conta;
DROP FUNCTION IF EXISTS recusar_alteracao_salvo_exclusao();
