-- Volta da 0222 (Segurança S8b): tira exatamente os gatilhos e a função, sem tocar em dado. Com a volta, a loja pública volta a
-- poder encerrar a conta e os vínculos de outro cliente: só para desfazer uma implantação.
SET LOCAL lock_timeout = '5s';

DROP TRIGGER loja_vinculo_so_do_proprio ON cliente_convenio_fim;
DROP TRIGGER loja_vinculo_so_do_proprio ON clube_membro_fim;
DROP TRIGGER loja_vinculo_so_do_proprio ON cliente_funcionario_fim;
DROP TRIGGER loja_vinculo_so_do_proprio ON cliente_conta_fim;
DROP FUNCTION loja_vinculo_so_do_proprio();
