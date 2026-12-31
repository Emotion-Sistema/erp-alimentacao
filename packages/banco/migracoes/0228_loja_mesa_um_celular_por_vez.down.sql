-- Volta da 0228 (Segurança S8f): tira exatamente o gatilho e a função, sem tocar em dado. Com a volta, a loja pública volta a
-- poder encher a mesa de celulares falsos: só para desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER mesa_sessao_um_celular_por_vez ON mesa_sessao;
DROP FUNCTION loja_mesa_um_celular_por_vez();
DROP FUNCTION loja_mesa_nome_para_comparar(text);
DROP FUNCTION loja_mesa_tem_invisivel(text);
