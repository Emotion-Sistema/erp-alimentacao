-- Reverte a 0083: apaga o gatilho do cancelado pela loja, volta a função da 0077 e tira o caminho de busca fixo das
-- funções que a 0083 fixou (nenhum dado muda).
-- ATENÇÃO: reabre o furo da fatura do convênio (a loja cancelando pedido enviado). Só com a loja online fora do ar.
DROP TRIGGER pedido_fim_cancelado_pela_loja ON pedido_fim;
DROP FUNCTION pedido_fim_cancelado_pela_loja();

CREATE OR REPLACE FUNCTION pedido_fim_da_loja() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.por = (SELECT t.id FROM loja_autor_tecnico() t) OR current_user = 'erp_loja')
     AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'A loja online só encerra pedido da loja online.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
-- O CREATE OR REPLACE sem SET já tira o caminho fixo; dito de novo para ficar claro.
ALTER FUNCTION pedido_fim_da_loja() RESET search_path;

ALTER FUNCTION caixa_recebimento_na_sessao() RESET search_path;
ALTER FUNCTION convenio_mes_aberto() RESET search_path;
ALTER FUNCTION estoque_correcao_de_custo_certa() RESET search_path;
ALTER FUNCTION estoque_historico_imutavel() RESET search_path;
ALTER FUNCTION estoque_item_de_preparo() RESET search_path;
ALTER FUNCTION estoque_reserva_confere() RESET search_path;
ALTER FUNCTION estoque_saldo_nao_some() RESET search_path;
ALTER FUNCTION estoque_saldo_so_quantidade() RESET search_path;
ALTER FUNCTION fiscal_pedir_nota_no_pago() RESET search_path;
ALTER FUNCTION loja_pagamento_so_avanca() RESET search_path;
ALTER FUNCTION pedido_item_trava() RESET search_path;
ALTER FUNCTION pedido_rodada_trava() RESET search_path;
ALTER FUNCTION pedido_so_no_envio() RESET search_path;
ALTER FUNCTION recusar_alteracao() RESET search_path;
ALTER FUNCTION recusar_alteracao_salvo_exclusao() RESET search_path;
ALTER FUNCTION loja_codigo_funcionario_so_encerra() RESET search_path;
ALTER FUNCTION loja_codigo_tentativa_so_avalia() RESET search_path;
ALTER FUNCTION loja_estorno_confere() RESET search_path;
ALTER FUNCTION loja_estorno_evento_confere() RESET search_path;
ALTER FUNCTION fim_do_aviso(integer, timestamp with time zone) RESET search_path;
ALTER FUNCTION hoje_na_loja() RESET search_path;
ALTER FUNCTION situacao_de_venda(integer, text, integer, timestamp with time zone) RESET search_path;
ALTER FUNCTION turno_em(integer, timestamp with time zone) RESET search_path;
