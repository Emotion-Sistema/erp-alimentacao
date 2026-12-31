-- Segurança S8d do papel da loja pública (erp_loja), 31/12/2026 (decisão 0059, adendo S8d; achado da revisão do PR 778).
-- Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja encerrava a sessão da conta de OUTRO cliente
-- (`UPDATE cliente_sessao SET encerrada_em = ...`, só pelo número) e escolhia a hora, até no passado. A 0133 só deixava gravar o
-- fim uma vez. Com a sessão encerrada, o Clube do celular dele na mesa deixa de valer e o alerta de alergia daquele cliente
-- some do item da mesa, mesmo já na cozinha.
-- A correção: quando quem grava é a loja, o banco põe a própria hora no fim (`now()`, a hora da transação; a loja não escolhe)
-- e só aceita a mudança da sessão de uma conta cuja sessão a loja tem NESTA transação: o código põe o segredo da sessão do
-- aparelho (`set_config('erp.loja_sessao', segredo, true)`, o mesmo nome da 0215 e da 0222), e o banco confere pelo resumo
-- (sha256) que ela é da mesma conta e ainda vale, ou terminou nesta transação. É o que os caminhos de verdade fazem: sair deste
-- aparelho, sair de todos, a exclusão da conta e a sessão anterior do aparelho ao entrar de novo.
-- Função SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilho só para current_user = 'erp_loja'.
-- Nada se apaga (RC-17); a volta tira exatamente a função e o gatilho.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION loja_sessao_so_com_o_segredo() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v text := current_setting('erp.loja_sessao', true);
BEGIN
  IF v IS NULL OR v !~ '^[A-Za-z0-9_-]{43}$'
     OR NOT EXISTS (SELECT 1 FROM cliente_sessao s
                    WHERE s.resumo = sha256(convert_to(v, 'UTF8')) AND s.conta_id = OLD.conta_id AND s.expira_em > now()
                      AND (s.encerrada_em IS NULL OR s.encerrada_em = now())) THEN
    RAISE EXCEPTION 'A loja pública só encerra a sessão da conta do próprio cliente (com o segredo da sessão dele, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- A hora do fim é a do banco (a da transação), nunca a que a loja mandou.
  IF OLD.encerrada_em IS NULL AND NEW.encerrada_em IS NOT NULL THEN
    NEW.encerrada_em := now();
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_sessao_so_com_o_segredo() FROM PUBLIC;
-- O nome vem depois de cliente_sessao_so_encerra (0133) na ordem alfabética: a recusa de mudar outra coluna ou reabrir a sessão
-- continua aparecendo primeiro.
CREATE TRIGGER cliente_sessao_so_encerra_com_o_segredo BEFORE UPDATE ON cliente_sessao
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_sessao_so_com_o_segredo();
