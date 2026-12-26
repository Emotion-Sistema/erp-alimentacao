-- Reverte a 0151 (só em desenvolvimento). Com algum pedido do totem com desconto, troca ou autorização, a reversão é RECUSADA:
-- a regra da 0141 não aceitaria o pedido e apagar a coluna perderia qual autorização do celular ele usou (RC-17). Sem esse
-- pedido, a tabela das autorizações sai inteira: as pedidas e não usadas se perdem (revisão do PR 567, L3).
SET LOCAL lock_timeout = '5s'; -- como na ida: não segura as vendas esperando a vez
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido WHERE totem_autorizacao_id IS NOT NULL
               OR (ponto_de_venda = 'totem' AND (desconto_centavos > 0 OR resgate_pontos > 0)))
     OR EXISTS (SELECT 1 FROM clube_resgate_item ri JOIN pedido p ON p.id = ri.pedido_id WHERE p.aberto_por = (SELECT a.id FROM totem_autor_tecnico() a)) THEN
    RAISE EXCEPTION 'A 0151 não volta: há pedido do totem com desconto ou troca de pontos (o histórico não se apaga).';
  END IF;
END $$;

-- O papel do totem deixa de gravar o desconto e a troca (a coluna da autorização sai com ela).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE INSERT (desconto_tipo, clube_versao_id, resgate_pontos, resgate_centavos) ON loja_pedido FROM erp_totem;
    REVOKE INSERT ON clube_resgate_item FROM erp_totem;
  END IF;
END $$;

DROP FUNCTION totem_conta_autorizar(text, uuid, text);
DROP FUNCTION totem_conta_confirmacao_do_celular(text);
DROP FUNCTION totem_conta_autorizacao_situacao(text, bigint);
DROP FUNCTION totem_conta_pedir_confirmacao(text, text, integer, integer, integer[]);
DROP FUNCTION totem_conta_saldo_para_trocar(integer);
DROP FUNCTION totem_conta_premios(text);
DROP FUNCTION totem_conta_conexao_do_totem(text);
DROP TRIGGER pedido_autor_do_totem_so_pelo_totem ON pedido;
DROP FUNCTION pedido_autor_do_totem_so_pelo_totem();
DROP FUNCTION pedido_autor_e_do_totem(integer);
DROP TRIGGER clube_resgate_item_do_totem ON clube_resgate_item;
DROP FUNCTION clube_resgate_item_do_totem();

-- "A troca é só pelo app", a da 0112, letra por letra.
CREATE OR REPLACE FUNCTION clube_resgate_item_comanda_pelo_app() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido p WHERE p.id = NEW.pedido_id AND p.canal = 'loja') AND clube_dono_app_do_item(NEW.pedido_item_id) IS NULL THEN
    RAISE EXCEPTION 'A troca de pontos por prêmio é só no pedido pelo app: nada é gravado.' USING ERRCODE = 'check_violation', HINT = 'troca_so_pelo_app';
  END IF;
  RETURN NEW;
END $$;

-- O item do prêmio, o da 0112, letra por letra.
CREATE OR REPLACE FUNCTION clube_resgate_item_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  i record;
  v record;
  d integer;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_resgate:' || NEW.pedido_id));
  SELECT x.id, x.produto_id, x.quantidade, x.total_centavos, x.removido_em, x.escolha, r.pedido_id, pe.canal INTO i
    FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id JOIN pedido pe ON pe.id = r.pedido_id WHERE x.id = NEW.pedido_item_id;
  SELECT x.* INTO v FROM clube_premio_versao x WHERE x.id = NEW.premio_versao_id;
  -- 0106 (parte 5b) e 0112 (parte 5e): a troca na comanda (mesa ou balcão), lançada pelo atendente ou pelo app na mesa: a
  -- comanda aberta, o item de um dono do Clube, na rodada que ainda não foi para a cozinha, no preço da loja, até 3 prêmios
  -- valendo por dono, sem outro desconto na conta (H100).
  IF i.canal = 'loja' THEN
    d := clube_dono_app_do_item(i.id);
    IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.removido_em IS NOT NULL OR i.quantidade <> 1 OR i.escolha IS DISTINCT FROM '{}'::jsonb
       OR (SELECT r.estado FROM pedido_item x JOIN pedido_rodada r ON r.id = x.rodada_id WHERE x.id = i.id) = 'enviada'
       OR d IS NULL OR NOT clube_comanda_aberta(NEW.pedido_id)
       OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
       OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
       OR NEW.valor_centavos IS DISTINCT FROM (SELECT p.preco_centavos FROM produto p WHERE p.id = i.produto_id)
       OR clube_premios_do_dono(NEW.pedido_id, d) >= 3
       OR coalesce((SELECT x.tipo FROM pedido_desconto x WHERE x.pedido_id = NEW.pedido_id ORDER BY x.id DESC LIMIT 1), 'nenhum') <> 'nenhum' THEN
      RAISE EXCEPTION 'Prêmio do Clube na comanda que não confere com o prêmio, a comanda ou o cardápio: nada é gravado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF i.id IS NULL OR i.pedido_id <> NEW.pedido_id OR i.canal <> 'delivery' OR i.removido_em IS NOT NULL OR i.quantidade <> 1
     OR i.escolha IS DISTINCT FROM '{}'::jsonb
     OR EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = NEW.pedido_id)
     OR v.id IS NULL OR v.premio_id <> NEW.premio_id OR v.id <> clube_premio_vigente(v.premio_id) OR NOT v.ativo
     OR v.produto_id IS DISTINCT FROM i.produto_id OR NEW.pontos <> v.pontos
     OR NEW.valor_centavos IS DISTINCT FROM i.total_centavos OR NOT loja_item_no_preco_do_cardapio(i.id)
     OR (SELECT count(*) FROM clube_resgate_item x WHERE x.pedido_id = NEW.pedido_id) >= 3 THEN
    RAISE EXCEPTION 'Item de prêmio do Clube que não confere com o prêmio e o cardápio: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- A conferência do pedido do totem, a da 0120, letra por letra (CREATE OR REPLACE no lugar do CREATE).
CREATE OR REPLACE FUNCTION loja_pedido_ponto_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF current_user = 'erp_totem' AND NEW.ponto_de_venda <> 'totem' THEN
    RAISE EXCEPTION 'O totem só grava pedido do totem.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_user = 'erp_loja' AND NEW.ponto_de_venda <> 'online' THEN
    RAISE EXCEPTION 'A loja online só grava pedido online.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NEW.ponto_de_venda = 'totem' THEN
    PERFORM totem_pedido_confere(NEW.pedido_id, NEW.totem_id, NEW.subtotal_centavos);
  END IF;
  RETURN NEW;
END $$;

-- O gatilho da conexão, o da 0141, letra por letra (CREATE OR REPLACE no lugar do CREATE).
CREATE OR REPLACE FUNCTION loja_pedido_conexao_do_totem() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c totem_conta_conexao%ROWTYPE;
BEGIN
  NEW.totem_em_servico := false;
  IF NEW.ponto_de_venda <> 'totem' OR (NEW.totem_conexao_id IS NULL AND NEW.conta_id IS NULL) THEN
    RETURN NEW;
  END IF;
  IF NEW.totem_conexao_id IS NULL THEN
    RAISE EXCEPTION 'A conta do app só entra no pedido do totem pela conexão confirmada naquele totem.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT x.* INTO c FROM totem_conta_conexao x WHERE x.id = NEW.totem_conexao_id FOR SHARE;
  IF c.id IS NULL OR c.totem_id IS DISTINCT FROM NEW.totem_id OR NOT totem_conta_conexao_vale(c, clock_timestamp())
     OR (NEW.conta_id IS NOT NULL AND NEW.conta_id <> c.conta_id) THEN
    RAISE EXCEPTION 'A conta do app só entra no pedido do totem com a conexão aberta e confirmada ("Sou eu") naquele totem.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.conta_id := c.conta_id;
  NEW.totem_em_servico := clube_conta_em_servico(c.conta_id, (SELECT p.unidade_id FROM pedido p WHERE p.id = NEW.pedido_id));
  RETURN NEW;
END $$;

-- A regra do pedido do totem, a da 0141.
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_do_totem;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_do_totem CHECK (
  ponto_de_venda = 'online' OR (
    receber = 'retirada' AND bairro_id IS NULL AND ip_resumo IS NULL AND taxa_entrega_centavos = 0
    AND (conta_id IS NULL) = (totem_conexao_id IS NULL)
    AND (conta_id IS NOT NULL OR (clube_pontos = 0 AND clube_pontos_versao_id IS NULL))
    AND desconto_centavos = 0 AND desconto_tipo IS NULL AND fatura_centavos = 0 AND convenio_id IS NULL AND convenio_pessoa_id IS NULL
    AND clube_versao_id IS NULL AND resgate_pontos = 0 AND resgate_centavos = 0
    AND clube_presente_id IS NULL AND total_centavos = subtotal_centavos)) NOT VALID;
ALTER TABLE loja_pedido VALIDATE CONSTRAINT loja_pedido_do_totem;

DROP INDEX loja_pedido_autorizacao_uso;
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_autorizacao_com_conexao;
ALTER TABLE loja_pedido DROP COLUMN totem_autorizacao_id;

DROP TABLE totem_conta_autorizacao;
DROP FUNCTION totem_conta_autorizacao_guardar();
