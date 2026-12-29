-- A loja passa a usar a função do banco para saber se a conta tem lote de pontos vencido (pendência do PR 393; anotada em
-- cerebro/para-voce-fazer.md, "Itens técnicos"). Antes, o papel erp_loja não executava clube_pontos_algum_vencido
-- (migração 0095, item 5b) e o domínio tinha uma cópia do mesmo SQL (algumLoteVencido, em saldoParaTrocar). Agora a regra
-- fica num lugar só: a função do banco.
--
-- A função não muda. Ela é SECURITY INVOKER (roda com as permissões de quem chama), STABLE, com o caminho de busca fixo
-- (pg_catalog, public, pg_temp), e devolve só um sim ou não. Ela só lê clube_ponto_movimento, que a loja já lê
-- (TABELAS_DA_LOJA.ler): dar EXECUTE não abre nenhum dado novo à loja. Por isso NÃO precisa ser SECURITY DEFINER (seria
-- poder a mais sem necessidade).
--
-- Só permissão: nenhuma tabela muda, nenhum dado muda. Reversível: a volta tira o EXECUTE da loja.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION clube_pontos_algum_vencido(integer) TO erp_loja;
  END IF;
END $$;
