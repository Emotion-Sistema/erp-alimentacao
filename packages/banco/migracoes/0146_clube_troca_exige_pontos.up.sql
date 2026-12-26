-- 0146: Clube E-MOTION: a linha da troca (clube_resgate_item) só fica gravada com a saída dos pontos na MESMA transação
-- (revisão de segurança de 28/12/2026; decisão 0072, parte 4 e parte 5e). Reversível (0146 down: só tira o gatilho e a função;
-- nenhum dado muda).
--
-- A brecha: o papel da loja (erp_loja) grava direto em clube_resgate_item (precisa, no "Pagar" do pedido online). A
-- conferência da linha (clube_resgate_item_confere) olha o item, o prêmio, a versão, os pontos e a comanda, mas não sabe quem
-- grava, e nada exigia que a linha viesse junto com a saída dos pontos: na comanda da mesa só a função clube_mesa_trocar
-- fazia as duas coisas. Um servidor da loja adulterado gravava a linha direto para o item de um membro: no envio e no caixa a
-- conta saía com o desconto "Prêmio do Clube E-MOTION (pontos)" e o saldo do membro não mexia.
--
-- A regra (no banco, para qualquer papel, inclusive o dono): cada linha nova de clube_resgate_item precisa, no fim da
-- transação que a gravou, de uma das duas saídas de pontos abaixo. Sem ela, nada é gravado (a transação inteira volta).
--   (a) A troca do item (a comanda: o celular da mesa ou o membro pelo app): o movimento 'resgate' DESTE item
--       (clube_ponto_movimento.pedido_item_id), do dono do item pelo app (clube_dono_app_do_item), com os mesmos pontos.
--   (b) A troca do pedido online (delivery; e o totem, quando o pedido do totem gravar a linha): o pedido online deste pedido,
--       com resgate_pontos igual à soma dos pontos de TODAS as linhas do pedido, e o movimento 'resgate' desse pedido online
--       (clube_ponto_movimento.loja_pedido_id), da conta do pedido, com esse total.
-- As saídas de pontos só nascem pelas funções e gatilhos do banco (nenhum papel público grava em clube_ponto_movimento), e
-- cada uma é conferida na hora (saldo, membro ativo, nada vencido, a trava da conta). O movimento 'resgate' do item só
-- entra com a linha já gravada (clube_ponto_movimento_confere_comanda lê a linha) e há no máximo um por item; o pedido
-- online só entra com as linhas já gravadas (clube_resgate_item_confere recusa linha nova em pedido que já tem pedido online)
-- e há no máximo um 'resgate' por pedido online. Por isso "existe no fim da transação" é o mesmo que "foi gravado na mesma
-- transação".
--
-- Por que a conferência adiada (DEFERRABLE INITIALLY DEFERRED) e não tirar o INSERT da loja: no pedido online (e no do totem,
-- PR 567) a linha é gravada ANTES do pedido online, e os pontos saem no INSERT do pedido online (loja_pedido_resgata_pontos);
-- na mesa, a linha sai antes do movimento, na mesma função. Uma regra conferida no fim da transação vale para os três
-- caminhos, para todo papel que grave a linha, sem mudar o código da loja. Pedir a conferência na hora (SET CONSTRAINTS ...
-- IMMEDIATE) só a deixa mais rígida: a linha gravada sem os pontos ainda é recusada.
-- Travas: a conferência só LÊ (sem trava de linha nem trava de aviso); não cria espera nem impasse novo. A ordem das travas
-- das funções da troca (o pedido, depois a conta) não muda.
-- Linhas de antes desta migração não são conferidas (o gatilho é de inserção). Para auditar na homologação (só leitura):
--   SELECT ri.* FROM clube_resgate_item ri
--   WHERE NOT EXISTS (SELECT 1 FROM clube_ponto_movimento m WHERE m.pedido_item_id = ri.pedido_item_id AND m.tipo = 'resgate')
--     AND NOT EXISTS (SELECT 1 FROM loja_pedido o JOIN clube_ponto_movimento m ON m.loja_pedido_id = o.id AND m.tipo = 'resgate'
--                     WHERE o.pedido_id = ri.pedido_id);

CREATE FUNCTION clube_resgate_item_exige_pontos() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  o record;
BEGIN
  -- (a) A troca do item: o movimento deste item, do dono do item pelo app, com os mesmos pontos.
  IF EXISTS (SELECT 1 FROM clube_ponto_movimento m
             WHERE m.pedido_item_id = NEW.pedido_item_id AND m.tipo = 'resgate' AND m.pontos = -NEW.pontos
               AND m.conta_id IS NOT DISTINCT FROM clube_dono_app_do_item(NEW.pedido_item_id)) THEN
    RETURN NULL;
  END IF;
  -- (b) A troca do pedido online: o total das linhas do pedido saiu da conta do pedido, de uma vez.
  SELECT x.id, x.conta_id, x.resgate_pontos INTO o FROM loja_pedido x WHERE x.pedido_id = NEW.pedido_id;
  IF o.id IS NOT NULL AND o.conta_id IS NOT NULL AND o.resgate_pontos > 0
     AND o.resgate_pontos = (SELECT sum(ri.pontos) FROM clube_resgate_item ri WHERE ri.pedido_id = NEW.pedido_id)
     AND EXISTS (SELECT 1 FROM clube_ponto_movimento m
                 WHERE m.loja_pedido_id = o.id AND m.tipo = 'resgate' AND m.conta_id = o.conta_id AND m.pontos = -o.resgate_pontos) THEN
    RETURN NULL;
  END IF;
  RAISE EXCEPTION 'Troca de pontos do Clube sem a saída dos pontos na mesma transação: nada é gravado.'
    USING ERRCODE = 'check_violation', HINT = 'troca_sem_pontos';
END $$;
REVOKE ALL ON FUNCTION clube_resgate_item_exige_pontos() FROM PUBLIC;
CREATE CONSTRAINT TRIGGER clube_resgate_item_exige_pontos AFTER INSERT ON clube_resgate_item DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION clube_resgate_item_exige_pontos();
