-- Segurança S8c do papel da loja pública (erp_loja), 30/12/2026 (decisão 0059, adendo S8c; achado da sondagem da revisão do
-- PR 773). Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja gravava em `mesa_sessao_evento` qualquer evento na sessão
-- do celular de OUTRO cliente na mesa, só pelo número da sessão: 'encerrou' (a parte dele travava, como se tivesse pedido para
-- confirmar com o atendente) e 'removida' (ele saía da comanda e não pedia mais; com um `por` qualquer da equipe). A tabela é só
-- de inserção e não tinha regra para a loja.
-- A correção: direto, a loja só grava os eventos que o celular grava ('encerrou', o "Confirmar com o atendente", e 'chamou', o
-- "Chamar o atendente"), sem `por`, e só na sessão cujo segredo ela tem NESTA transação. O código põe o segredo do celular na
-- transação (`set_config('erp.loja_mesa', segredo, true)`, que vale só até o fim dela), e o banco confere pelo resumo (o mesmo
-- sha256 de mesa-qr.ts, `resumo`) que é o daquela sessão. 'removida', 'voltou', 'enviado' e 'atendido' são da equipe, na gestão
-- (outro papel), e não mudam.
-- Função SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilho só para current_user = 'erp_loja'.
-- Nada se apaga (RC-17); a volta tira exatamente a função e o gatilho.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION loja_mesa_so_com_o_segredo() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v text := current_setting('erp.loja_mesa', true);
BEGIN
  IF NEW.tipo NOT IN ('encerrou', 'chamou') OR NEW.por IS NOT NULL
     OR v IS NULL OR v !~ '^[A-Za-z0-9_-]{32}$'
     OR NOT EXISTS (SELECT 1 FROM mesa_sessao s WHERE s.id = NEW.sessao_id AND s.resumo = sha256(convert_to(v, 'UTF8'))) THEN
    RAISE EXCEPTION 'A loja pública só grava o evento do próprio celular na mesa (com o segredo dele, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_mesa_so_com_o_segredo() FROM PUBLIC;
-- O nome vem depois dos gatilhos da tabela (0039) na ordem alfabética.
CREATE TRIGGER mesa_sessao_evento_so_do_celular BEFORE INSERT ON mesa_sessao_evento
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_mesa_so_com_o_segredo();
