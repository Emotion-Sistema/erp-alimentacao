-- Reverte a 0196: apaga a função dos chamados em aberto do celular da mesa (nenhum dado a desfazer).
DROP FUNCTION IF EXISTS mesa_chamados_em_aberto(integer);
