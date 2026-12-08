-- Reversão da 0061 (só desenvolvimento). Apaga sabores, potes, movimentos, estados e eventos dos potes de
-- sorvete (os avisos já enviados ficam na central). O estoque de ingredientes não muda.
-- Reverta junto o código que usa estas tabelas (packages/dominio/src/potes*.ts, as rotas
-- /api/estoque/sorvete/*, a tela /estoque/sorvete e a tarefa do worker).
DROP TABLE IF EXISTS sorvete_pote_aviso;
DROP TABLE IF EXISTS sorvete_estado_evento;
DROP TABLE IF EXISTS sorvete_estado;
DROP TABLE IF EXISTS sorvete_contagem_linha;
DROP TABLE IF EXISTS sorvete_movimento_pote;
DROP TABLE IF EXISTS sorvete_pote;
DROP TABLE IF EXISTS sorvete_movimento;
DROP TABLE IF EXISTS sorvete_sabor_mudanca;
DROP TABLE IF EXISTS sorvete_sabor;
DROP FUNCTION IF EXISTS sorvete_pote_so_lugar();
DROP FUNCTION IF EXISTS sorvete_sabor_registrar();
DROP FUNCTION IF EXISTS sorvete_imutavel();
