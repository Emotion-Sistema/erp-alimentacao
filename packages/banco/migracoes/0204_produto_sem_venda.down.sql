-- Reverte a 0204 (só em desenvolvimento): tira o registro do "sem venda". Com algum período gravado, a reversão é RECUSADA:
-- apagaria o histórico (RC-17). As rondas sozinhas (sem período) são só o relógio do trabalho e saem junto. As tabelas ficam
-- travadas ANTES de conferir: uma ronda gravada ao mesmo tempo faz a volta esperar e ser recusada.
SET LOCAL lock_timeout = '5s';
LOCK TABLE produto_sem_venda_ronda, produto_sem_venda, produto_sem_venda_fim IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM produto_sem_venda) THEN
    RAISE EXCEPTION 'A 0204 não volta: há período "sem venda" gravado (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE produto_sem_venda_fim;
DROP TABLE produto_sem_venda;
DROP TABLE produto_sem_venda_ronda;
DROP FUNCTION produto_sem_venda_fim_confere();
DROP FUNCTION produto_sem_venda_confere();
