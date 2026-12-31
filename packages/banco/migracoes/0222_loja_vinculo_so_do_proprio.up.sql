-- Segurança S8b do papel da loja pública (erp_loja), 30/12/2026 (decisão 0059, adendo S8b; achado da sondagem da revisão do
-- PR 773). Condição: alguém executar SQL como erp_loja (o processo da loja invadido ou uma injeção).
--
-- O furo (reproduzido em PostgreSQL real com o papel da loja): a loja gravava o fim de um vínculo de QUALQUER cliente, só
-- pelo número: `cliente_conta_fim` (a conta de outro cliente encerrada, com os gatilhos da exclusão rodando),
-- `cliente_funcionario_fim` (o desconto de funcionário de outro desligado), `clube_membro_fim` (outro cliente fora do Clube) e
-- `cliente_convenio_fim` (o convênio de outro desligado). As quatro tabelas são só de inserção e não tinham regra para a loja.
-- A correção, uma regra só para as quatro: a loja só encerra vínculo do PRÓPRIO cliente, o da sessão da conta que ela tem
-- NESTA transação. O código põe o segredo da sessão na transação (`set_config('erp.loja_sessao', segredo, true)`, que vale só
-- até o fim dela; o mesmo nome da 0215), e o banco confere pelo resumo (sha256, como loja_sessao_da_conta) que a sessão é da
-- conta dona do vínculo e ainda vale. Na exclusão da conta (LGPD), o código apaga os dados e encerra as sessões antes de gravar
-- o fim: por isso vale também a sessão encerrada NESTA transação, com a hora dela (`encerrada_em = now()`, a hora da
-- transação, que a exclusão grava). Não pelo `xmin`: um `UPDATE cliente_sessao SET encerrada_em = encerrada_em` renova o `xmin`
-- de uma sessão encerrada antes e a faria valer de novo (revisão do PR 778, L1).
-- As funções do banco que encerram vínculo (o código de funcionário usado em outra conta, a troca do Clube, a exclusão dos
-- vínculos) gravam no papel do dono e não passam por esta regra. A gestão (erp_app) também não.
-- Função SECURITY DEFINER com o caminho de busca fixo, sem EXECUTE para ninguém; gatilhos só para current_user = 'erp_loja'.
-- Nada se apaga (RC-17); a volta tira exatamente a função e os gatilhos.

SET LOCAL lock_timeout = '5s';

CREATE FUNCTION loja_vinculo_so_do_proprio() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_conta integer;
  v text := current_setting('erp.loja_sessao', true);
BEGIN
  -- A conta dona do vínculo (pelo JSON da linha: cada tabela tem a sua coluna).
  v_conta := CASE TG_TABLE_NAME
    WHEN 'cliente_conta_fim' THEN (to_jsonb(NEW) ->> 'conta_id')::integer
    WHEN 'cliente_funcionario_fim' THEN (SELECT f.conta_id FROM cliente_funcionario f WHERE f.id = (to_jsonb(NEW) ->> 'vinculo_id')::integer)
    WHEN 'clube_membro_fim' THEN (SELECT m.conta_id FROM clube_membro m WHERE m.id = (to_jsonb(NEW) ->> 'membro_id')::integer)
    WHEN 'cliente_convenio_fim' THEN (SELECT p.conta_id FROM cliente_convenio_pedido p WHERE p.id = (to_jsonb(NEW) ->> 'pedido_id')::integer)
  END;
  IF v_conta IS NULL OR v IS NULL OR v !~ '^[A-Za-z0-9_-]{43}$'
     OR NOT EXISTS (SELECT 1 FROM cliente_sessao s
                    WHERE s.resumo = sha256(convert_to(v, 'UTF8')) AND s.conta_id = v_conta AND s.expira_em > now()
                      AND (s.encerrada_em IS NULL OR s.encerrada_em = now())) THEN
    RAISE EXCEPTION 'A loja pública só encerra vínculo do próprio cliente (o da conta da sessão, nesta transação).'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_vinculo_so_do_proprio() FROM PUBLIC;

CREATE TRIGGER loja_vinculo_so_do_proprio BEFORE INSERT ON cliente_conta_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_vinculo_so_do_proprio();
CREATE TRIGGER loja_vinculo_so_do_proprio BEFORE INSERT ON cliente_funcionario_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_vinculo_so_do_proprio();
CREATE TRIGGER loja_vinculo_so_do_proprio BEFORE INSERT ON clube_membro_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_vinculo_so_do_proprio();
CREATE TRIGGER loja_vinculo_so_do_proprio BEFORE INSERT ON cliente_convenio_fim
  FOR EACH ROW WHEN (current_user = 'erp_loja') EXECUTE FUNCTION loja_vinculo_so_do_proprio();
