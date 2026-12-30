-- 0219: a prestação de contas do motoboy vira conta a pagar (E30 PR 8; decisão 0073, H35; decisão 0079, adendo do PR 8).
--
-- A prestação fechada no caixa (E29 parte 3) com valor (nenhuma entrega "a definir" e o devido acima de zero: o valor pela
-- regra, as diárias e as diferenças do financeiro) gera, pelo worker, UMA conta a pagar ao motoboy (origem "motoboy"; a
-- prestação é a chave). A diferença registrada depois pelo financeiro dá uma versão nova à conta que está como nasceu, ou
-- cancela a conta zerada sem pagamento; nos outros casos, um aviso. Cada diferença é acertada uma vez só. A prestação "a
-- definir" nunca tem valor (a diferença é recusada nela, 0105) e não vira conta. As tentativas que falham e os avisos ficam
-- registrados (o mesmo cuidado da compra recebida, revisões dos PRs 768 e 771). Nada muda nem se apaga (RC-17).

SET LOCAL lock_timeout = '5s';

ALTER TABLE fin_conta_pagar DROP CONSTRAINT fin_conta_pagar_origem_check;
ALTER TABLE fin_conta_pagar ADD CONSTRAINT fin_conta_pagar_origem_check CHECK (origem IN ('manual', 'compra', 'despesa_fixa', 'motoboy'));

-- Desde quando a prestação vira conta: as de antes foram pagas por fora (H35 da 0073). Uma linha só.
CREATE TABLE fin_motoboy_inicio (
  unica  boolean PRIMARY KEY DEFAULT true CHECK (unica),
  desde  timestamptz NOT NULL
);
INSERT INTO fin_motoboy_inicio (desde) VALUES (clock_timestamp());
CREATE TRIGGER fin_motoboy_inicio_imutavel BEFORE UPDATE OR DELETE ON fin_motoboy_inicio FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_motoboy_inicio_sem_truncate BEFORE TRUNCATE ON fin_motoboy_inicio FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A conta de cada prestação, por geração (revisão do PR 774, B1): a 1ª conta é a geração 1; uma nova só nasce quando a
-- anterior foi cancelada PELO PRÓPRIO SISTEMA (o devido zerou) e o devido voltou a ficar acima de zero. Uma conta não
-- cancelada por prestação, sempre (o histórico não muda, RC-17).
CREATE TABLE fin_conta_pagar_motoboy (
  conta_id      integer PRIMARY KEY REFERENCES fin_conta_pagar (id),
  prestacao_id  integer NOT NULL REFERENCES entrega_prestacao (id),
  geracao       smallint NOT NULL CHECK (geracao BETWEEN 1 AND 1000),
  CONSTRAINT fin_conta_pagar_motoboy_geracao UNIQUE (prestacao_id, geracao)
);
CREATE TRIGGER fin_conta_pagar_motoboy_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_motoboy FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_motoboy_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_motoboy FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A ligação nasce junto da conta (na mesma transação), com a origem "motoboy", na loja da prestação, de uma prestação fechada
-- desde o começo (fin_motoboy_inicio).
CREATE FUNCTION fin_conta_pagar_motoboy_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  conta public.fin_conta_pagar;
BEGIN
  SELECT * INTO conta FROM public.fin_conta_pagar WHERE id = NEW.conta_id AND xmin = pg_current_xact_id()::xid;
  IF conta.id IS NULL OR conta.origem <> 'motoboy' THEN
    RAISE EXCEPTION 'A ligação com a prestação nasce junto da conta, com a origem "motoboy".' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.entrega_prestacao p CROSS JOIN public.fin_motoboy_inicio i
                 WHERE p.id = NEW.prestacao_id AND p.unidade_id = conta.unidade_id AND p.fechada_em >= i.desde) THEN
    RAISE EXCEPTION 'A prestação é de outra loja ou de antes do financeiro.' USING ERRCODE = 'check_violation';
  END IF;
  -- A geração seguinte, só depois da anterior cancelada pelo próprio sistema (o acerto "cancelada"); nunca com outra conta
  -- da prestação em aberto, nem depois do cancelamento por uma pessoa.
  PERFORM pg_advisory_xact_lock(hashtext('fin_motoboy:' || NEW.prestacao_id));
  IF NEW.geracao <> coalesce((SELECT max(l.geracao) FROM public.fin_conta_pagar_motoboy l WHERE l.prestacao_id = NEW.prestacao_id), 0) + 1 THEN
    RAISE EXCEPTION 'Geração da conta do motoboy fora de ordem.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.fin_conta_pagar_motoboy l WHERE l.prestacao_id = NEW.prestacao_id
             AND NOT EXISTS (SELECT 1 FROM public.fin_conta_pagar_motoboy_acerto k WHERE k.conta_id = l.conta_id AND k.acao = 'cancelada')) THEN
    RAISE EXCEPTION 'A prestação já tem conta (ou a conta foi cancelada por uma pessoa): o sistema não cria outra.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_motoboy_regra BEFORE INSERT ON fin_conta_pagar_motoboy FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_motoboy_regra();

-- A conta com a origem "motoboy" nasce com a ligação (no fim da transação).
CREATE FUNCTION fin_conta_pagar_motoboy_tem_ligacao() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.origem = 'motoboy' AND NOT EXISTS (SELECT 1 FROM public.fin_conta_pagar_motoboy WHERE conta_id = NEW.id) THEN
    RAISE EXCEPTION 'A conta do motoboy nasce ligada à prestação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_conta_pagar_motoboy_tem_ligacao AFTER INSERT ON fin_conta_pagar
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_motoboy_tem_ligacao();

-- Cada diferença registrada depois da conta, acertada uma vez (a chave é a diferença): versão nova, cancelada (zerou), aviso
-- ou nada (o mesmo valor, ou a conta já cancelada).
CREATE TABLE fin_conta_pagar_motoboy_acerto (
  ajuste_id  integer PRIMARY KEY REFERENCES entrega_prestacao_ajuste (id),
  conta_id   integer NOT NULL REFERENCES fin_conta_pagar (id),
  acao       text NOT NULL CHECK (acao IN ('versao', 'cancelada', 'avisada', 'nada')),
  aviso_id   bigint REFERENCES aviso (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_conta_pagar_motoboy_acerto_aviso CHECK ((acao = 'avisada') = (aviso_id IS NOT NULL))
);
CREATE TRIGGER fin_conta_pagar_motoboy_acerto_imutavel BEFORE UPDATE OR DELETE ON fin_conta_pagar_motoboy_acerto FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_pagar_motoboy_acerto_sem_truncate BEFORE TRUNCATE ON fin_conta_pagar_motoboy_acerto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
-- A diferença é da prestação daquela conta.
CREATE FUNCTION fin_conta_pagar_motoboy_acerto_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.fin_conta_pagar_motoboy l JOIN public.entrega_prestacao_ajuste a ON a.prestacao_id = l.prestacao_id
                 WHERE l.conta_id = NEW.conta_id AND a.id = NEW.ajuste_id) THEN
    RAISE EXCEPTION 'O acerto é de uma diferença da prestação desta conta.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_motoboy_acerto_regra BEFORE INSERT ON fin_conta_pagar_motoboy_acerto FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_motoboy_acerto_regra();

-- ---------------------------------------------------------------- tentativas e avisos do que o worker lança sozinho

-- Cada tentativa que falhou (o erro técnico fica aqui), pelo que se tentava: a conta de uma prestação ('motoboy_conta', alvo =
-- a prestação) ou o acerto de uma diferença ('motoboy_ajuste', alvo = a diferença).
CREATE TABLE fin_automatico_tentativa (
  id      integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  origem  text NOT NULL CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste')),
  alvo    bigint NOT NULL CHECK (alvo > 0),
  erro    text NOT NULL CHECK (length(erro) BETWEEN 1 AND 500),
  em      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fin_automatico_tentativa_alvo ON fin_automatico_tentativa (origem, alvo);
CREATE TRIGGER fin_automatico_tentativa_imutavel BEFORE UPDATE OR DELETE ON fin_automatico_tentativa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_automatico_tentativa_sem_truncate BEFORE TRUNCATE ON fin_automatico_tentativa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Os avisos dados, um de cada tipo por alvo: 'falha' (3 falhas: saiu da fila, acerte à mão) e 'demora' (24 horas com valor
-- sem a conta: continua na fila, não lance à mão).
CREATE TABLE fin_automatico_aviso (
  origem    text NOT NULL CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste')),
  alvo      bigint NOT NULL CHECK (alvo > 0),
  tipo      text NOT NULL CHECK (tipo IN ('falha', 'demora', 'diferenca')),
  aviso_id  bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em        timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (origem, alvo, tipo),
  CONSTRAINT fin_automatico_aviso_demora CHECK (tipo <> 'demora' OR origem = 'motoboy_conta'),
  -- 'diferenca': a diferença que chegou depois do aviso das 3 falhas (o devido atualizado; revisão do PR 774, L2).
  CONSTRAINT fin_automatico_aviso_diferenca CHECK (tipo <> 'diferenca' OR origem = 'motoboy_ajuste')
);
CREATE TRIGGER fin_automatico_aviso_imutavel BEFORE UPDATE OR DELETE ON fin_automatico_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_automatico_aviso_sem_truncate BEFORE TRUNCATE ON fin_automatico_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O aviso de demora da prestação sai sozinho quando a conta dela nasce ou quando vem o aviso das 3 falhas (que manda lançar
-- à mão).
CREATE FUNCTION fin_motoboy_demora_resolvida_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT least(
    -- Só a conta criada DEPOIS do aviso (revisão do PR 774, 2ª rodada, L2): a de uma geração anterior não resolve.
    (SELECT min(c.criado_em) FROM fin_conta_pagar_motoboy l JOIN fin_conta_pagar c ON c.id = l.conta_id WHERE l.prestacao_id = d.alvo AND c.criado_em >= d.em),
    (SELECT f.em FROM fin_automatico_aviso f WHERE f.origem = d.origem AND f.alvo = d.alvo AND f.tipo = 'falha' AND f.em >= d.em))
  FROM fin_automatico_aviso d WHERE d.aviso_id = aviso AND d.tipo = 'demora'
$$;

-- ---------------------------------------------------------------- o worker

-- O worker passa a gravar também a conta do motoboy (continua recusado em qualquer outra; revisões dos PRs 768 e 771).
CREATE OR REPLACE FUNCTION fin_conta_pagar_worker_so_compra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  origem text;
  conta integer;
BEGIN
  IF current_user <> 'erp_worker' THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'fin_conta_pagar' THEN
    origem := NEW.origem;
  ELSIF TG_TABLE_NAME = 'fin_conta_pagar_parcela' THEN
    SELECT c.origem INTO origem FROM fin_conta_pagar_versao v JOIN fin_conta_pagar c ON c.id = v.conta_id WHERE v.id = NEW.versao_id;
  ELSE
    SELECT c.origem INTO origem FROM fin_conta_pagar c WHERE c.id = NEW.conta_id;
  END IF;
  IF origem IS NULL OR origem NOT IN ('compra', 'despesa_fixa', 'motoboy') THEN
    RAISE EXCEPTION 'O worker só grava a conta da compra recebida, a da despesa fixa e a do motoboy.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Na conta da despesa fixa lançada à mão, o worker não grava versão, parcela nem cancelamento (revisão do PR 771, L2).
  IF origem = 'despesa_fixa' AND TG_TABLE_NAME <> 'fin_conta_pagar' THEN
    IF TG_TABLE_NAME = 'fin_conta_pagar_parcela' THEN
      SELECT v.conta_id INTO conta FROM fin_conta_pagar_versao v WHERE v.id = NEW.versao_id;
    ELSE
      conta := NEW.conta_id;
    END IF;
  END IF;
  IF origem = 'despesa_fixa' AND EXISTS (SELECT 1 FROM fin_conta_pagar_despesa_fixa l WHERE l.conta_id = conta AND NOT l.automatica) THEN
    RAISE EXCEPTION 'O worker não mexe na conta da despesa fixa lançada à mão.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
