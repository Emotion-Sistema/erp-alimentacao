-- 0113: pagar na entrega, os ajustes finais da revisão do PR 414 (E29 parte 5, decisão 0073, H79 e H80). Só adiciona.
--
-- 1. O "Não entregue" com "Outro motivo" num pedido para pagar na entrega não suspende sozinho (H78): avisa a gerência (o
--    domínio) e aparece para os sócios decidirem se suspendem a conta e o telefone (H79). A decisão fica gravada (só de
--    inserção, uma por pedido, com o motivo, por um sócio ou o programador). Decidido "suspender", vale como incidente: a conta
--    e o telefone ficam suspensos até um sócio liberar aquele pedido, como nos outros incidentes.
-- 2. A linha de "quem pediu o cancelamento" (0110) passa a ser conferida pelo banco (H80): só de pedido para pagar na entrega,
--    só por quem cancela pedido online (os sócios, o administrador, o gerente e o programador) e só junto do cancelamento do
--    pedido na mesma transação (o fim "cancelado" gravado agora, no fim da transação).

-- ---------------------------------------------------------------- 1. a decisão dos sócios sobre o "Outro motivo"

CREATE TABLE loja_na_entrega_decisao (
  loja_pedido_id integer PRIMARY KEY REFERENCES loja_pedido (id),
  suspende       boolean NOT NULL,
  motivo         text NOT NULL CONSTRAINT loja_na_entrega_decisao_motivo CHECK (
    char_length(motivo) <= 300 AND motivo !~ '[[:cntrl:]]' AND motivo = btrim(motivo)
    AND char_length(regexp_replace(motivo, '[[:space:][:punct:][:digit:]\u00a0\u00ad\u115f\u1160\u200b-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3164\ufeff\uffa0]', '', 'g')) >= 10),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Um "Não entregue" com "Outro motivo" de um pedido para pagar na entrega, ainda sem a decisão dos sócios?
CREATE FUNCTION loja_na_entrega_para_decidir(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
    WHERE o.id = p_loja_pedido
      AND EXISTS (SELECT 1 FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'nao_entregue'
                  WHERE e.pedido_id = o.pedido_id AND x.motivo = 'outro')
      -- Entregue e pago numa tentativa seguinte (o pedido fechou): nada a decidir, como na H78 (revisão do PR 421).
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id AND f.situacao = 'fechado')
      AND NOT EXISTS (SELECT 1 FROM loja_na_entrega_decisao d WHERE d.loja_pedido_id = o.id))
$$;

-- A decisão: só de um "Outro motivo" ainda sem decisão, só por um sócio (ou o programador).
CREATE FUNCTION loja_na_entrega_decisao_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT loja_na_entrega_para_decidir(NEW.loja_pedido_id) THEN
    RAISE EXCEPTION 'loja_na_entrega_decisao_outro: só se decide um pedido para pagar na entrega não entregue por outro motivo' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
                 WHERE u.id = NEW.por AND u.ativo AND p.removido_em IS NULL AND p.perfil_codigo IN ('dono', 'gerente_geral', 'programador')) THEN
    RAISE EXCEPTION 'loja_na_entrega_decisao_socio: só os sócios (ou o programador) decidem' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_na_entrega_decisao_confere BEFORE INSERT ON loja_na_entrega_decisao FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_decisao_confere();
CREATE TRIGGER loja_na_entrega_decisao_imutavel BEFORE UPDATE OR DELETE ON loja_na_entrega_decisao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_na_entrega_decisao_sem_truncate BEFORE TRUNCATE ON loja_na_entrega_decisao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O incidente (0110, H78) com a decisão dos sócios: "suspender" num "Outro motivo" também suspende.
CREATE OR REPLACE FUNCTION loja_na_entrega_incidente(p_loja_pedido integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id
    WHERE o.id = p_loja_pedido
      AND ((EXISTS (SELECT 1 FROM entrega e JOIN entrega_evento x ON x.entrega_id = e.id AND x.tipo = 'nao_entregue'
                    WHERE e.pedido_id = o.pedido_id AND x.motivo IN ('ausente', 'recusou', 'endereco_errado'))
            AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id AND f.situacao = 'fechado'))
           OR EXISTS (SELECT 1 FROM loja_na_entrega_cancelamento c WHERE c.loja_pedido_id = o.id AND c.a_pedido_do_cliente)
           OR EXISTS (SELECT 1 FROM loja_na_entrega_decisao d WHERE d.loja_pedido_id = o.id AND d.suspende)))
$$;

-- ---------------------------------------------------------------- 2. "quem pediu o cancelamento" conferido

CREATE FUNCTION loja_na_entrega_cancelamento_confere() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_pedido integer;
BEGIN
  SELECT o.pedido_id INTO v_pedido FROM loja_pedido o JOIN loja_pedido_na_entrega n ON n.loja_pedido_id = o.id WHERE o.id = NEW.loja_pedido_id;
  IF v_pedido IS NULL THEN
    RAISE EXCEPTION 'loja_na_entrega_cancelamento_pedido: só de pedido para pagar na entrega' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
                 WHERE u.id = NEW.por AND u.ativo AND p.removido_em IS NULL
                   AND p.perfil_codigo IN ('dono', 'gerente_geral', 'administrador', 'gerente', 'programador')) THEN
    RAISE EXCEPTION 'loja_na_entrega_cancelamento_cargo: só quem cancela pedido online diz quem pediu' USING ERRCODE = 'check_violation';
  END IF;
  -- No fim da transação: o fim "cancelado" do pedido gravado nesta mesma transação, pelo número da transação (xmin), não
  -- pela hora (imune a ajuste de relógio; revisão do PR 421). O mesmo da 0105. Gravado dentro de um SAVEPOINT, o xmin é o
  -- da subtransação e a linha é recusada (o cancelamento não usa SAVEPOINT).
  IF NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = v_pedido AND f.situacao = 'cancelado' AND f.xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'loja_na_entrega_cancelamento_junto: só junto do cancelamento do pedido, na mesma transação' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER loja_na_entrega_cancelamento_confere AFTER INSERT ON loja_na_entrega_cancelamento DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION loja_na_entrega_cancelamento_confere();

-- ---------------------------------------------------------------- 3. papéis

REVOKE ALL ON FUNCTION loja_na_entrega_para_decidir(integer), loja_na_entrega_decisao_confere(), loja_na_entrega_cancelamento_confere() FROM PUBLIC;
-- A mesma regra fica em papeis-regras.ts: a gestão grava a decisão (só inserção); o worker e a loja não leem.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON loja_na_entrega_decisao FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE UPDATE ON loja_na_entrega_decisao FROM erp_app;
  END IF;
END $$;
