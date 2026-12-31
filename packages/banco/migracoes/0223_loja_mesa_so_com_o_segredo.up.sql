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
-- O item da mesa (achado A2 da revisão do PR 777): a loja também mudava o item do celular de OUTRO cliente na rodada aberta (a
-- observação "alergia a amendoim" apagada antes do envio; a quantidade, as escolhas e os adicionais, que vão no `escolha`; o
-- item tirado) e lançava item em nome dele. A 0182 só conferia que a sessão é daquela mesa. Agora, direto, a loja só lança,
-- muda ou tira o item da mesa da sessão cujo segredo ela tem nesta transação (o mesmo `erp.loja_mesa`). A gestão (o atendente)
-- grava em outro papel e não muda; as funções do Clube na mesa gravam no papel do dono.
-- Funções SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilhos só para current_user = 'erp_loja'.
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

-- O item da mesa: só o do celular cujo segredo a loja tem nesta transação (o dono do item; na mudança, o dono de antes), com o
-- nome dele, ainda na mesa e com a mesa aberta.
CREATE FUNCTION loja_mesa_item_so_do_dono() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v text := current_setting('erp.loja_mesa', true);
  sid integer := CASE WHEN TG_OP = 'UPDATE' THEN OLD.sessao_id ELSE NEW.sessao_id END;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pedido_rodada r JOIN pedido p ON p.id = r.pedido_id WHERE r.id = NEW.rodada_id AND p.tipo = 'mesa') THEN
    RETURN NEW; -- o pedido online e o do totem têm as regras deles (0182, 0208 e seguintes)
  END IF;
  -- O dono: o celular do segredo desta transação, com o nome dele no item (revisão do PR 781, L1: "Ana" ou "Cliente 2", nunca
  -- outro nome), ainda na mesa (sem 'removida') e com a mesa aberta (sem o fim do pedido; L2).
  IF sid IS NULL OR v IS NULL OR v !~ '^[A-Za-z0-9_-]{32}$'
     OR NOT EXISTS (SELECT 1 FROM mesa_sessao s
                    WHERE s.id = sid AND s.resumo = sha256(convert_to(v, 'UTF8'))
                      AND NEW.cliente IS NOT DISTINCT FROM coalesce(s.nome, 'Cliente ' || s.numero)
                      AND NOT EXISTS (SELECT 1 FROM mesa_sessao_evento e WHERE e.sessao_id = s.id AND e.tipo = 'removida')
                      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = s.pedido_id)) THEN
    RAISE EXCEPTION 'Na mesa, a loja pública só lança, muda ou tira o item do próprio celular (com o segredo dele, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_mesa_item_so_do_dono() FROM PUBLIC;
-- O nome vem depois de pedido_item_trava (0039) na ordem alfabética: "a rodada já foi enviada" continua aparecendo primeiro.
CREATE TRIGGER pedido_item_vem_do_proprio_celular BEFORE INSERT OR UPDATE ON pedido_item
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_mesa_item_so_do_dono();
