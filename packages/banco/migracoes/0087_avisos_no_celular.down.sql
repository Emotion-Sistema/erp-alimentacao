-- Reverte a 0087: apaga as tabelas dos avisos no celular e as funções dos gatilhos. Perde só as inscrições e o registro
-- dos avisos (os avisos param; o link do pedido continua atualizando sozinho). Nenhuma outra tabela muda.
DROP TABLE loja_aviso_envio;
DROP TABLE loja_aviso_inscricao_fim;
DROP TABLE loja_aviso_inscricao;
DROP FUNCTION loja_aviso_envio_so_avanca();
DROP FUNCTION loja_aviso_inscricao_fim_fixo();
DROP FUNCTION loja_aviso_inscricao_so_limpa();
DROP FUNCTION loja_aviso_inscricao_confere();
