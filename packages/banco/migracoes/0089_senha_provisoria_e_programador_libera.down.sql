-- Reverte a 0089 (só em desenvolvimento). Recusa se alguém está com senha provisória (sem a marca, a senha provisória,
-- que outra pessoa conhece, viraria a senha de sempre da pessoa, sem ela trocar) ou se já há liberação feita por um
-- programador (a regra antiga não a aceitaria; nada é apagado).

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM usuario WHERE senha_provisoria) THEN
    RAISE EXCEPTION 'Há pessoas com senha provisória (usuario.senha_provisoria): defina a senha delas antes de reverter a 0089.';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada_liberacao WHERE cargo = 'programador') THEN
    RAISE EXCEPTION 'Há venda sem saldo liberada por um programador: a 0089 não é revertida (nada é apagado).';
  END IF;
END $$;

ALTER TABLE pedido_rodada_liberacao DROP CONSTRAINT pedido_rodada_liberacao_cargo_check;
ALTER TABLE pedido_rodada_liberacao ADD CONSTRAINT pedido_rodada_liberacao_cargo_check
  CHECK (cargo IN ('supervisor', 'gerente_geral', 'gerente'));

ALTER TABLE usuario DROP COLUMN senha_provisoria;
