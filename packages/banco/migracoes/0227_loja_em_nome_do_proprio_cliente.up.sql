-- Segurança S8e do papel da loja pública (erp_loja), 31/12/2026 (decisão 0059, adendo S8e; achado da revisão do PR 778).
-- Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja gravava, só pelo número, em nome de OUTRO cliente:
--   - `cliente_aceite`: um consentimento (LGPD) que ele não deu (as alergias, as ofertas, o Clube);
--   - `cliente_evento`: um registro da conta dele que ele não fez;
--   - `cliente_convenio_pedido`: um pedido de vínculo com convênio em nome dele;
--   - `clube_ofertas_inscricao_fim`: o fim das ofertas no celular dele;
--   - `loja_aviso_inscricao_fim`: o fim dos avisos do pedido dele.
-- A correção, a mesma regra da S8b ("só em nome do cliente da sessão desta transação"): a loja só grava estas linhas para a
-- conta da sessão cujo segredo ela tem NESTA transação (`erp.loja_sessao`; a sessão vale, ou terminou nesta transação:
-- `encerrada_em = now()`). O aviso do pedido tem dono pelo pedido: também vale o segredo do link dele nesta transação
-- (`erp.loja_link`, o da 0215), que é como o "Parar os avisos" da página do pedido funciona (também para o convidado).
-- As funções do banco que gravam essas linhas (entrar, o Clube, o descadastro das ofertas) rodam no papel do dono; o worker e a
-- gestão gravam em outro papel. Nenhum deles passa por esta regra.
-- Função SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilhos só para current_user = 'erp_loja'.
-- Nada se apaga (RC-17); a volta tira exatamente a função e os cinco gatilhos.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION loja_em_nome_do_proprio_cliente() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d jsonb := to_jsonb(NEW);
  v_conta integer;
  v_pedido integer;
  v text := current_setting('erp.loja_sessao', true);
  v_link text := current_setting('erp.loja_link', true);
BEGIN
  IF TG_TABLE_NAME IN ('cliente_aceite', 'cliente_evento', 'cliente_convenio_pedido') THEN
    v_conta := (d ->> 'conta_id')::integer;
  ELSIF TG_TABLE_NAME = 'clube_ofertas_inscricao_fim' THEN
    SELECT i.conta_id INTO v_conta FROM clube_ofertas_inscricao i WHERE i.id = (d ->> 'inscricao_id')::bigint;
  ELSE
    SELECT s.conta_id, i.loja_pedido_id INTO v_conta, v_pedido
    FROM loja_aviso_inscricao i LEFT JOIN cliente_sessao s ON s.id = i.sessao_id WHERE i.id = (d ->> 'inscricao_id')::bigint;
    -- O link do pedido desta transação (o "Parar os avisos" da página do pedido).
    IF v_link IS NOT NULL AND v_link <> '' AND length(v_link) <= 200
       AND EXISTS (SELECT 1 FROM loja_pedido_link l WHERE l.loja_pedido_id = v_pedido
                     AND l.resumo = sha256(convert_to('loja-acompanhar:' || v_link, 'UTF8'))) THEN
      RETURN NEW;
    END IF;
  END IF;
  IF v_conta IS NULL OR v IS NULL OR v !~ '^[A-Za-z0-9_-]{43}$'
     OR NOT EXISTS (SELECT 1 FROM cliente_sessao s
                    WHERE s.resumo = sha256(convert_to(v, 'UTF8')) AND s.conta_id = v_conta AND s.expira_em > now()
                      AND (s.encerrada_em IS NULL OR s.encerrada_em = now())) THEN
    RAISE EXCEPTION 'A loja pública só grava em nome do próprio cliente (o da sessão da conta ou o do link do pedido, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_em_nome_do_proprio_cliente() FROM PUBLIC;

CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON cliente_aceite
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON cliente_evento
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON cliente_convenio_pedido
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON clube_ofertas_inscricao_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
CREATE TRIGGER loja_em_nome_do_proprio_cliente BEFORE INSERT ON loja_aviso_inscricao_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_em_nome_do_proprio_cliente();
