-- Reverte a 0177 (só em desenvolvimento): as funções da anonimização voltam ao texto da 0137, os gatilhos do item e do
-- ticket ao de antes (0039, 0078 e 0031) e as funções novas saem. As observações já tiradas não voltam (saíram de vez); o
-- esquema de antes aceita o item sem observação, então a volta não precisa recusar.

SET LOCAL lock_timeout = '5s';

DROP TRIGGER loja_pedido_so_em_pedido_online ON loja_pedido;
DROP FUNCTION loja_pedido_so_em_pedido_online();
DROP TRIGGER producao_ticket_item_so_anonimiza ON producao_ticket_item;
DROP TRIGGER producao_ticket_item_imutavel ON producao_ticket_item;
CREATE TRIGGER producao_ticket_item_imutavel BEFORE UPDATE OR DELETE ON producao_ticket_item FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
DROP FUNCTION producao_ticket_item_so_anonimiza();

CREATE OR REPLACE FUNCTION public.pedido_item_trava()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- FOR SHARE: espera um envio em andamento (que trava a rodada) e então vê que ela foi enviada.
    IF NOT EXISTS (SELECT 1 FROM pedido_rodada WHERE id = NEW.rodada_id AND estado <> 'enviada' FOR SHARE) THEN
      RAISE EXCEPTION 'A rodada já foi enviada: comece outra.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada WHERE id = OLD.rodada_id AND estado = 'enviada' FOR SHARE) THEN
    RAISE EXCEPTION 'O item já foi enviado para a produção e não muda.' USING ERRCODE = 'check_violation';
  END IF;
  -- Na rodada não enviada só muda: tirar (uma vez) e o preço aplicado no envio.
  IF NEW.rodada_id <> OLD.rodada_id OR NEW.produto_id <> OLD.produto_id OR NEW.lancado_por IS DISTINCT FROM OLD.lancado_por
     OR NEW.lancado_em <> OLD.lancado_em OR NEW.origem <> OLD.origem OR NEW.chave IS DISTINCT FROM OLD.chave
     OR NEW.cliente IS DISTINCT FROM OLD.cliente OR NEW.veio_de IS DISTINCT FROM OLD.veio_de
     OR NEW.sessao_id IS DISTINCT FROM OLD.sessao_id OR OLD.removido_em IS NOT NULL THEN
    RAISE EXCEPTION 'Item do pedido: só dá para tirar ou mudar quantidade, escolhas e observação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.pedido_item_do_pedido_online()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE r integer;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW IS NOT DISTINCT FROM OLD THEN
      RETURN NEW;
    END IF;
    r := OLD.rodada_id;
  ELSE
    r := NEW.rodada_id;
  END IF;
  IF EXISTS (SELECT 1 FROM pedido_rodada y JOIN loja_pedido o ON o.pedido_id = y.pedido_id WHERE y.id IN (r, NEW.rodada_id)) THEN
    RAISE EXCEPTION 'Os itens do pedido online não mudam depois de o pedido ser gravado (o preço, a fatura e a cobrança já foram conferidos com eles).'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $function$;

-- As da 0137, letra por letra.
CREATE OR REPLACE FUNCTION loja_pedido_anonimizavel(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN pedido_fim f ON f.pedido_id = o.pedido_id
    WHERE o.id = p_loja_pedido
      AND ((o.conta_id IS NOT NULL AND EXISTS (SELECT 1 FROM cliente_conta_fim x WHERE x.conta_id = o.conta_id)
                                   AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = o.conta_id))
        OR (o.conta_id IS NULL AND f.em <= now() - interval '90 days')))
$$;

CREATE OR REPLACE FUNCTION loja_pedido_anonimizar(p_loja_pedido integer) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_pedido integer;
  v_contato boolean;
  v_mudou boolean := false;
BEGIN
  SELECT o.pedido_id, EXISTS (SELECT 1 FROM loja_pedido_contato k WHERE k.loja_pedido_id = o.id) INTO v_pedido, v_contato
  FROM loja_pedido o WHERE o.id = p_loja_pedido;
  IF v_pedido IS NULL OR NOT loja_pedido_anonimizavel(p_loja_pedido) THEN
    RETURN false;
  END IF;
  IF v_contato THEN
    PERFORM 1 FROM loja_pedido_contato k WHERE k.loja_pedido_id = p_loja_pedido AND k.anonimizado_em IS NULL FOR UPDATE SKIP LOCKED;
    IF FOUND THEN
      UPDATE loja_pedido_contato SET nome = 'Cliente', telefone = NULL, endereco = NULL, anonimizado_em = clock_timestamp()
      WHERE loja_pedido_id = p_loja_pedido;
      v_mudou := true;
    END IF;
  END IF;
  UPDATE pedido SET nome = 'Cliente' WHERE id = v_pedido AND nome IS NOT NULL AND nome <> 'Cliente';
  RETURN v_mudou OR FOUND;
END $$;

CREATE OR REPLACE FUNCTION loja_pedidos_anonimizar(p_limite integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  r record;
  n integer := 0;
BEGIN
  IF p_limite IS NULL OR p_limite NOT BETWEEN 1 AND 10000 THEN
    RAISE EXCEPTION 'Limite da anonimização fora de 1 a 10000.' USING ERRCODE = 'check_violation';
  END IF;
  FOR r IN
    SELECT o.id FROM loja_pedido o JOIN pedido_fim f ON f.pedido_id = o.pedido_id JOIN pedido p ON p.id = o.pedido_id
    LEFT JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
    -- Falta tirar: o contato (loja online) ou, sem contato (totem), o nome do pedido.
    WHERE (k.anonimizado_em IS NULL AND k.loja_pedido_id IS NOT NULL OR (k.loja_pedido_id IS NULL AND p.nome IS NOT NULL AND p.nome <> 'Cliente'))
      AND ((o.conta_id IS NOT NULL AND EXISTS (SELECT 1 FROM cliente_conta_fim x WHERE x.conta_id = o.conta_id)
                                   AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = o.conta_id))
        OR (o.conta_id IS NULL AND f.em <= now() - interval '90 days'))
    ORDER BY o.id LIMIT p_limite
  LOOP
    IF loja_pedido_anonimizar(r.id) THEN n := n + 1; END IF;
  END LOOP;
  RETURN n;
END $$;

DROP FUNCTION pedido_item_tira_observacao(pedido_item, pedido_item);
DROP FUNCTION producao_descricao_sem_observacao(text, text);
DROP FUNCTION loja_pedido_parado_prazo();
