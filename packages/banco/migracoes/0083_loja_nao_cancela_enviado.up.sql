-- 0083: a loja online não cancela pedido que já foi para a cozinha, e só cancela junto com o estorno da fatura da empresa
-- (decisão 0059, seção "A loja não cancela pedido enviado"; achado do revisor de 16/12/2026, existe desde a 0077).
--
-- O furo: o papel da loja (erp_loja) gravava o fim "cancelado" num pedido do convênio já pago na fatura e já enviado para a
-- cozinha. Nenhum gatilho desfaz a fatura, então o lançamento continuava; mas o limite da pessoa (0078) não conta pedido
-- cancelado. Repetindo "Pagar" e "cancelar", a empresa era cobrada sem limite (prova: 3 voltas de R$ 20,00 com limite de
-- R$ 30,00 no mês = R$ 60,00 na fatura e o uso do mês em R$ 0,00). O código nunca faz isso (loja-pagamento.ts,
-- soltarEEncerrarPedido: com rodada enviada, não cancela); só o banco deixava.
--
-- "Quem grava é a loja" = o papel erp_loja, ou o autor técnico da loja ("sistema.loja_online") por qualquer papel (o
-- worker encerra o pedido que venceu com ele). A gerência (uma pessoa, pelo aplicativo) não passa por estas regras: ela
-- cancela o pedido enviado, com a devolução e a fatura desfeita (loja-estorno.ts).
--
-- 1. Fim "cancelado" pela loja: conferido no FIM da transação (gatilho adiado), porque o código grava o fim primeiro e o
--    estorno da fatura depois (o banco só aceita esse estorno com o pedido já cancelado, 0077). Recusa se:
--      - alguma rodada do pedido foi enviada para a cozinha; ou
--      - algum Pago do pedido ficou sem estorno (a fatura da empresa tem de sair na mesma transação; Pix ou cartão
--        online só existem com a rodada enviada, então também não pode sobrar nenhum).
--    Pedir a conferência na hora (SET CONSTRAINTS ... IMMEDIATE) só a deixa mais rígida (o estorno ainda não existe).
-- 2. Fim "fechado" pela loja: recusado sempre. O código da loja nunca fecha pedido (quem fecha é o Pago com o Entregue, na
--    gestão); um "fechado" falso não baixa o uso do mês, mas travaria o estorno da fatura do pedido que vence sem pagar.
--
-- Sem SECURITY DEFINER de propósito (como a 0077): o usuário corrente tem de ser o de quem grava. O gatilho não precisa
-- de EXECUTE para a loja; nenhuma função nova é chamada por ela (a lista de funções da loja não muda).
--
-- 3. Caminho de busca fixo (2ª rodada do revisor, 16/12/2026). Sem ele, o nome "pedido_rodada" dentro da função é
--    procurado primeiro nas tabelas temporárias de quem grava: a loja criava uma tabela temporária vazia com esse nome e
--    o gatilho não via a rodada enviada (prova A2); o mesmo enganava o estorno da fatura (prova A4, desde a 0077). Agora
--    as funções que a loja alcança procuram em pg_catalog, depois em public e só no fim nas temporárias. Continuam SEM
--    SECURITY DEFINER. A lista abaixo saiu de um levantamento no banco: os gatilhos das tabelas que a loja grava (e das
--    que eles gravam), os gatilhos adiados e as funções que a loja executa, todos os que estavam sem caminho fixo. O
--    teste loja-papel.teste.ts confere que nenhuma volta a ficar sem. E a loja deixa de criar tabela temporária
--    (permissoesDaLoja, em papeis-regras.ts), em toda implantação e nos testes.
--
-- Reverter: o .down.sql volta a função da 0077, apaga o gatilho novo e tira o caminho fixo das funções do item 3 (nenhum
-- dado muda). Reabre o furo: a 0083 é condição antes do "Publique tudo" da loja online, junto com a 0080.

-- 1. Cancelado pela loja: sem rodada enviada e sem Pago em pé, no fim da transação.
CREATE FUNCTION pedido_fim_cancelado_pela_loja() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (current_user = 'erp_loja' OR NEW.por = (SELECT t.id FROM loja_autor_tecnico() t)) THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = NEW.pedido_id AND r.estado = 'enviada') THEN
    RAISE EXCEPTION 'A loja online não cancela pedido que já foi para a cozinha (só a gerência cancela, com a devolução).'
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_pagamento p WHERE p.pedido_id = NEW.pedido_id
               AND NOT EXISTS (SELECT 1 FROM pedido_pagamento_estorno e WHERE e.pagamento_id = p.id)) THEN
    RAISE EXCEPTION 'A loja online só cancela o pedido junto com o estorno da fatura da empresa (e sem nenhum outro Pago).'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER pedido_fim_cancelado_pela_loja AFTER INSERT ON pedido_fim
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.situacao = 'cancelado')
  EXECUTE FUNCTION pedido_fim_cancelado_pela_loja();

-- 2. A loja só encerra pedido da loja online (0077) e nunca como "fechado".
CREATE OR REPLACE FUNCTION pedido_fim_da_loja() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.por = (SELECT t.id FROM loja_autor_tecnico() t) OR current_user = 'erp_loja')
     AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id) THEN
    RAISE EXCEPTION 'A loja online só encerra pedido da loja online.' USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.por = (SELECT t.id FROM loja_autor_tecnico() t) OR current_user = 'erp_loja') AND NEW.situacao = 'fechado' THEN
    RAISE EXCEPTION 'A loja online não fecha pedido: quem fecha é o Pago com o Entregue, na gestão.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- Nenhuma função para PUBLIC (decisão 0053); o aplicativo e o worker executam pelos privilégios padrão do dono.
REVOKE ALL ON FUNCTION pedido_fim_cancelado_pela_loja() FROM PUBLIC;

-- 3. Caminho de busca fixo nas funções que a loja alcança (as duas acima já nascem com ele).
-- Gatilhos das tabelas que a loja grava:
ALTER FUNCTION caixa_recebimento_na_sessao() SET search_path = pg_catalog, public, pg_temp;       -- Pago e estorno (prova A4)
ALTER FUNCTION convenio_mes_aberto() SET search_path = pg_catalog, public, pg_temp;               -- fatura em mês aberto
ALTER FUNCTION estoque_correcao_de_custo_certa() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION estoque_historico_imutavel() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION estoque_item_de_preparo() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION estoque_reserva_confere() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION estoque_saldo_nao_some() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION estoque_saldo_so_quantidade() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION fiscal_pedir_nota_no_pago() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION loja_pagamento_so_avanca() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION pedido_item_trava() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION pedido_rodada_trava() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION pedido_so_no_envio() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION recusar_alteracao() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION recusar_alteracao_salvo_exclusao() SET search_path = pg_catalog, public, pg_temp;
-- Gatilhos das tabelas que as funções estreitas da loja gravam (já rodavam com o caminho fixo de quem as chama; fixos
-- aqui também, para não depender disso):
ALTER FUNCTION loja_codigo_funcionario_so_encerra() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION loja_codigo_tentativa_so_avalia() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION loja_estorno_confere() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION loja_estorno_evento_confere() SET search_path = pg_catalog, public, pg_temp;
-- Funções que a loja executa direto (a 4ª, turno_em, também é usada pelo cálculo dos tempos do worker, a cada 6 horas;
-- com o caminho fixo ela deixa de ser embutida na consulta: medido, cerca de 10 microssegundos a mais por linha):
ALTER FUNCTION fim_do_aviso(integer, timestamp with time zone) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION hoje_na_loja() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION situacao_de_venda(integer, text, integer, timestamp with time zone) SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION turno_em(integer, timestamp with time zone) SET search_path = pg_catalog, public, pg_temp;
