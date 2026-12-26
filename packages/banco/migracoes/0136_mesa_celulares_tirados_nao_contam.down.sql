-- Reverte a 0136 (só em desenvolvimento): volta a faixa 1 a 50. NOT VALID para a reversão não falhar quando já houver
-- celular acima de 50 numa comanda: as linhas que já existem ficam como estão e só as novas são conferidas. Não apaga nada.
ALTER TABLE mesa_sessao
  DROP CONSTRAINT mesa_sessao_numero_check,
  ADD CONSTRAINT mesa_sessao_numero_check CHECK (numero BETWEEN 1 AND 50) NOT VALID;
