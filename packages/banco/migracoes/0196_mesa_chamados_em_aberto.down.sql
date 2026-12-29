-- Reverte a 0196: apaga a função dos chamados em aberto do celular da mesa e o índice dos chamados (nenhum dado a desfazer).
DROP FUNCTION IF EXISTS mesa_chamados_em_aberto(integer);
DROP INDEX IF EXISTS mesa_sessao_evento_chamado_em;
