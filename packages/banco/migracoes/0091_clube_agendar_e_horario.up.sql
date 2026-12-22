-- 0091: Clube E-MOTION, parte 2 (decisão 0072). Só os sócios mudam o Clube (matriz no código, sem migração) e:
--   1. uma troca das regras pode ser AGENDADA para depois (a versão já existe, com `vale_desde` no futuro) e CANCELADA
--      antes de começar a valer (registro só de inserção: quem, quando e por quê);
--   2. o gatilho do pedido online confere também o HORÁRIO do desconto (dia e janela da versão, no relógio da loja);
--   3. os pontos começam DESLIGADOS (respostas do responsável de 22/12/2026, H13 a H15: "Sócios decidem, deixe para ser
--      manual"): o padrão das regras passa de 1 ponto por real a 0, e a linha que ninguém salvou ainda fica com 0.
-- Só adiciona e troca funções; reversível (0091 down).

-- 1. A troca agendada que foi cancelada antes de valer. Só inserção; uma por versão.
CREATE TABLE clube_regras_versao_cancelada (
  versao_id integer PRIMARY KEY REFERENCES clube_regras_versao (id),
  por       integer NOT NULL REFERENCES usuario (id),
  motivo    text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 200 AND motivo !~ '[[:cntrl:]]'),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER clube_regras_versao_cancelada_so_insercao BEFORE UPDATE OR DELETE ON clube_regras_versao_cancelada FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_regras_versao_cancelada_sem_truncate BEFORE TRUNCATE ON clube_regras_versao_cancelada FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Só se cancela o que ainda não começou a valer (o passado não muda). A trava das regras (a mesma da gestão e do
-- "Pagar") faz o cancelar e uma troca nova passarem um de cada vez.
CREATE FUNCTION clube_regras_versao_cancelada_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_regras'));
  IF NOT EXISTS (SELECT 1 FROM clube_regras_versao v WHERE v.id = NEW.versao_id AND v.vale_desde > clock_timestamp()) THEN
    RAISE EXCEPTION 'Só se cancela uma troca do Clube que ainda não começou a valer.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_regras_versao_cancelada_confere() FROM PUBLIC;
CREATE TRIGGER clube_regras_versao_cancelada_confere BEFORE INSERT ON clube_regras_versao_cancelada FOR EACH ROW EXECUTE FUNCTION clube_regras_versao_cancelada_confere();

-- A versão que vale agora: a mais nova já começada e não cancelada.
CREATE OR REPLACE FUNCTION clube_versao_vigente() RETURNS integer LANGUAGE sql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id FROM clube_regras_versao v
  WHERE v.vale_desde <= clock_timestamp() AND NOT EXISTS (SELECT 1 FROM clube_regras_versao_cancelada c WHERE c.versao_id = v.id)
  ORDER BY v.vale_desde DESC, v.id DESC LIMIT 1
$$;

-- 2. O horário do desconto de uma versão num momento do relógio da loja (dia ISO, 1 = segunda ... 7 = domingo; janela com
--    início incluído e fim não, como o domínio). Janela sem início ou sem fim: não vale (revisão do PR 371, item 5). Função
--    à parte para dar para conferir qualquer dia e hora (domingo, a fronteira da janela) sem depender de quando o teste roda.
CREATE FUNCTION clube_horario_vale(p_horarios jsonb, p_momento timestamp) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((
    SELECT CASE h ->> 'modo'
      WHEN 'todo_horario' THEN true
      WHEN 'janela' THEN (h ->> 'inicio') IS NOT NULL AND (h ->> 'fim') IS NOT NULL
        AND p_momento::time >= (h ->> 'inicio')::time AND p_momento::time < (h ->> 'fim')::time
      ELSE false END
    FROM jsonb_array_elements(p_horarios) h WHERE (h ->> 'dia')::int = extract(isodow FROM p_momento)::int LIMIT 1), false)
$$;
REVOKE ALL ON FUNCTION clube_horario_vale(jsonb, timestamp) FROM PUBLIC;

-- 2b. O gatilho do desconto do Clube no pedido online, agora com o horário da versão (revisão do PR 365, rodada 2, item 4):
--    o momento no relógio da loja DO PEDIDO (o fuso da unidade dele), no mesmo instante que o domínio usa (o começo da
--    transação do "Pagar"). O resto é o da 0090: membro ativo, versão vigente e ligada, itens que participam e teto.
CREATE OR REPLACE FUNCTION loja_pedido_confere_desconto_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  v_base bigint;
  v_momento timestamp;
BEGIN
  IF NEW.desconto_tipo IS DISTINCT FROM 'clube' THEN
    RETURN NEW;
  END IF;
  IF NEW.conta_id IS NULL OR clube_membro_ativo(NEW.conta_id) IS NULL THEN
    RAISE EXCEPTION 'Desconto do Clube sem membro ativo: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v FROM clube_regras_versao x WHERE x.id = NEW.clube_versao_id;
  IF v.id IS DISTINCT FROM clube_versao_vigente() OR NOT v.ligado OR v.desconto_pb <= 0 THEN
    RAISE EXCEPTION 'Desconto do Clube com regra que não vale agora: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT now() AT TIME ZONE u.fuso_horario INTO v_momento
  FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = NEW.pedido_id;
  -- "IS NOT TRUE": um resultado vazio (horário quebrado) também recusa (revisão do PR 371, item 5).
  IF v_momento IS NULL OR clube_horario_vale(v.horarios, v_momento) IS NOT TRUE THEN
    RAISE EXCEPTION 'Desconto do Clube fora do horário do desconto: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(i.total_centavos), 0) INTO v_base
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto p ON p.id = i.produto_id JOIN categoria c ON c.id = p.categoria_id
  WHERE r.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND c.ativo AND (v.todas_as_categorias OR c.id = ANY(v.categorias));
  v_base := least(v_base, NEW.subtotal_centavos::bigint);
  IF NEW.desconto_centavos > (v_base * v.desconto_pb) / 10000
     OR (v.teto_desconto_centavos IS NOT NULL AND NEW.desconto_centavos > v.teto_desconto_centavos) THEN
    RAISE EXCEPTION 'Desconto do Clube acima do percentual ou do teto: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- 3. Pontos desligados até os sócios definirem (H13 a H15). Nenhum pedido usa pontos ainda (parte 3). Se nenhuma pessoa
--    salvou as regras ainda (só a versão 1, da 0090), uma versão nova igual à vigente, com 0 ponto, passa a valer desde já
--    (revisão do PR 371, item 3: a versão vigente também, não só a linha da tela). Sem autor: é desta migração.
ALTER TABLE clube_regras ALTER COLUMN pontos_por_real SET DEFAULT 0;
UPDATE clube_regras SET pontos_por_real = 0 WHERE atualizado_por IS NULL AND pontos_por_real = 1;
INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, categorias, teto_desconto_centavos, pontos_por_real, horarios)
SELECT v.ligado, v.desconto_pb, v.todas_as_categorias, v.categorias, v.teto_desconto_centavos, 0, v.horarios
FROM clube_regras_versao v
WHERE v.id = clube_versao_vigente() AND v.pontos_por_real <> 0
  AND NOT EXISTS (SELECT 1 FROM clube_regras_versao x WHERE x.criada_por IS NOT NULL);

-- 4. As regras do agendamento também no banco (revisão do PR 371, item 6), para toda versão nova: nada no passado (antes
--    do começo da transação); ou vale já, ou de 5 minutos a 90 dias à frente; e uma troca pendente por vez (com uma
--    esperando a hora e não cancelada, nenhuma versão nova). A trava das regras (a mesma da gestão, do cancelar e do
--    "Pagar") faz duas trocas ao mesmo tempo passarem uma de cada vez.
CREATE FUNCTION clube_regras_versao_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_regras'));
  IF NEW.vale_desde < now() THEN
    RAISE EXCEPTION 'Troca do Clube no passado: não é gravada.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.vale_desde > clock_timestamp()
     AND (NEW.vale_desde < now() + interval '5 minutes' OR NEW.vale_desde > clock_timestamp() + interval '90 days') THEN
    RAISE EXCEPTION 'Troca do Clube agendada fora do prazo (de 5 minutos a 90 dias à frente): não é gravada.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_regras_versao v WHERE v.vale_desde > clock_timestamp()
             AND NOT EXISTS (SELECT 1 FROM clube_regras_versao_cancelada c WHERE c.versao_id = v.id)) THEN
    RAISE EXCEPTION 'Já há uma troca do Clube agendada: cancele antes de gravar outra.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_regras_versao_confere() FROM PUBLIC;
CREATE TRIGGER clube_regras_versao_confere BEFORE INSERT ON clube_regras_versao FOR EACH ROW EXECUTE FUNCTION clube_regras_versao_confere();
