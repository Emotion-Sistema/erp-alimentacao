-- 0220: o movimento dos sócios: aporte, retirada e pró-labore (E30 PR 9; H19 ajustada pelas respostas R6 e R9; decisão 0079,
-- adendo do PR 9). Só adiciona.
--
-- Cada movimento leva o nome do sócio (o sócio investidor `dono` ou o sócio gerente `gerente_geral` da loja), o tipo, o valor
-- em centavos, o dia e a conta do financeiro por onde o dinheiro entrou (aporte) ou saiu (retirada e pró-labore). O aporte
-- que pagou uma conta a pagar direto (a compra paga com o dinheiro do sócio investidor, resposta R9) leva a conta a pagar e
-- pode não ter conta do financeiro (o dinheiro não passou pela empresa). Aporte e retirada ficam fora do resultado (só no
-- fluxo de caixa); o pró-labore, em linha própria abaixo do resultado da operação (H19). Só os sócios veem e lançam (resposta
-- R6; P2 pela recomendação: os sócios lançam) e, como toda ação, o programador. Nada muda nem se apaga (RC-17): desfazer é um
-- estorno, com motivo, uma vez só.

SET LOCAL lock_timeout = '5s';

-- Quem vê e lança o movimento dos sócios, pelo cargo vigente na loja: a mesma lista do aplicativo (`financeiro.socios`); o
-- teste da migração confere que as duas batem.
CREATE FUNCTION fin_pode_ver_socios(p_usuario integer, p_unidade integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p_usuario AND up.unidade_id = p_unidade
    AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral', 'programador'))
$$;

CREATE TABLE fin_socio_movimento (
  id                   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id           integer NOT NULL REFERENCES unidade (id),
  -- O sócio (dono ou gerente_geral vigente na loja quando o movimento foi lançado).
  socio_id             integer NOT NULL REFERENCES usuario (id),
  tipo                 text NOT NULL CHECK (tipo IN ('aporte', 'retirada', 'pro_labore')),
  valor_centavos       bigint NOT NULL CHECK (valor_centavos BETWEEN 1 AND 100000000000),
  -- O dia em que o dinheiro entrou ou saiu (hoje ou um dia que já passou, no dia da loja).
  dia                  date NOT NULL CHECK (dia >= date '2020-01-01'),
  -- Por onde o dinheiro entrou ou saiu (uma conta do financeiro da loja, 0185).
  conta_financeira_id  integer REFERENCES fin_conta (id),
  -- O aporte que pagou esta conta a pagar direto (resposta R9).
  conta_pagar_id       integer REFERENCES fin_conta_pagar (id),
  descricao            text NOT NULL CHECK (length(btrim(descricao)) BETWEEN 3 AND 200 AND descricao !~ '[[:cntrl:]]'),
  chave                text NOT NULL UNIQUE CHECK (chave ~ '^[0-9A-Za-z_-]{16,80}$'),
  por                  integer NOT NULL REFERENCES usuario (id),
  em                   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_socio_movimento_por_onde CHECK (conta_financeira_id IS NOT NULL OR conta_pagar_id IS NOT NULL),
  CONSTRAINT fin_socio_movimento_conta_pagar CHECK (conta_pagar_id IS NULL OR tipo = 'aporte'),
  -- Ou entrou numa conta do financeiro, ou pagou uma conta a pagar direto: nunca os dois (revisão do PR 775, L4).
  CONSTRAINT fin_socio_movimento_um_caminho CHECK (conta_financeira_id IS NULL OR conta_pagar_id IS NULL)
);
CREATE INDEX fin_socio_movimento_unidade ON fin_socio_movimento (unidade_id, dia DESC, id DESC);
CREATE TRIGGER fin_socio_movimento_imutavel BEFORE UPDATE OR DELETE ON fin_socio_movimento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_socio_movimento_sem_truncate BEFORE TRUNCATE ON fin_socio_movimento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O movimento: quem lança tem o cargo; o sócio é sócio da loja; a conta do financeiro é da loja e está ativa; a conta a pagar
-- é da loja e não está cancelada; o dia não é depois de hoje (no dia da loja).
CREATE FUNCTION fin_socio_movimento_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT fin_pode_ver_socios(NEW.por, NEW.unidade_id) THEN
    RAISE EXCEPTION 'Só os sócios lançam o movimento dos sócios.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = NEW.socio_id AND up.unidade_id = NEW.unidade_id
                 AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral')) THEN
    RAISE EXCEPTION 'O movimento é de um sócio da loja (sócio investidor ou sócio gerente).' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.conta_financeira_id IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM fin_conta c WHERE c.id = NEW.conta_financeira_id AND c.unidade_id = NEW.unidade_id AND c.ativa) THEN
    RAISE EXCEPTION 'Escolha uma conta do financeiro ativa da loja.' USING ERRCODE = 'check_violation';
  END IF;
  -- A conta paga pelo sócio, uma vez só (o dobro): a conta travada PRIMEIRO, como no pagamento e no cancelamento (a mesma
  -- ordem: sem impasse; revisão do PR 775, L2), e TODA conferência do estado da conta DEPOIS da trava (2ª rodada, B1: o
  -- cancelamento que entra enquanto o aporte espera é visto). A conta da loja e não cancelada; nenhum outro aporte em vigor
  -- (não estornado) para ela; sem pagamento em vigor (já paga pela empresa: não); o aporte IGUAL ao valor da versão que vale.
  IF NEW.conta_pagar_id IS NOT NULL THEN
    PERFORM 1 FROM fin_conta_pagar WHERE id = NEW.conta_pagar_id FOR UPDATE;
    IF NOT EXISTS (
      SELECT 1 FROM fin_conta_pagar c WHERE c.id = NEW.conta_pagar_id AND c.unidade_id = NEW.unidade_id
        AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = c.id)) THEN
      RAISE EXCEPTION 'A conta a pagar é de outra loja ou está cancelada.' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM fin_socio_movimento m WHERE m.conta_pagar_id = NEW.conta_pagar_id
               AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno x WHERE x.movimento_id = m.id)) THEN
      RAISE EXCEPTION 'Esta conta a pagar já foi paga por um aporte do sócio: peça a um sócio para estornar aquele aporte antes.' USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM fin_conta_pagar_baixa b WHERE b.conta_id = NEW.conta_pagar_id
               AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id)) THEN
      RAISE EXCEPTION 'Esta conta a pagar já tem pagamento registrado: o sócio não paga de novo.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.valor_centavos IS DISTINCT FROM (SELECT v.valor_centavos FROM fin_conta_pagar_versao v WHERE v.conta_id = NEW.conta_pagar_id ORDER BY v.versao DESC LIMIT 1) THEN
      RAISE EXCEPTION 'O aporte que paga uma conta a pagar tem de ser igual ao valor da conta.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.dia > (SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date FROM unidade u WHERE u.id = NEW.unidade_id) THEN
    RAISE EXCEPTION 'O dia do movimento não pode ser depois de hoje.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_socio_movimento_regra BEFORE INSERT ON fin_socio_movimento FOR EACH ROW EXECUTE FUNCTION fin_socio_movimento_regra();

-- O aporte em vigor conta como pagamento em todas as regras da conta (revisão do PR 775, B1): a conta paga pelo sócio não
-- recebe pagamento pela empresa, não muda (versão nova) e não é cancelada até o aporte ser estornado (o registro "pelo sócio"
-- na própria conta é o PR 6b). Vale para a gestão e para o worker. A conta travada (FOR UPDATE), a mesma trava do aporte.
CREATE FUNCTION fin_conta_pagar_sem_aporte() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'fin_conta_pagar_versao' THEN
    IF NEW.versao = 1 THEN
      RETURN NEW;
    END IF;
  END IF;
  PERFORM 1 FROM public.fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.fin_socio_movimento m WHERE m.conta_pagar_id = NEW.conta_id
             AND NOT EXISTS (SELECT 1 FROM public.fin_socio_movimento_estorno x WHERE x.movimento_id = m.id)) THEN
    RAISE EXCEPTION '%', CASE TG_TABLE_NAME
      WHEN 'fin_conta_pagar_baixa' THEN 'Esta conta já foi paga com o dinheiro do sócio (aporte): não registre outro pagamento.'
      WHEN 'fin_conta_pagar_versao' THEN 'Esta conta foi paga pelo sócio (aporte): peça a um sócio para estornar o aporte antes de mudar a conta.'
      ELSE 'Esta conta foi paga pelo sócio (aporte): peça a um sócio para estornar o aporte antes de cancelar a conta.' END
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_baixa_sem_aporte BEFORE INSERT ON fin_conta_pagar_baixa FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_sem_aporte();
CREATE TRIGGER fin_conta_pagar_versao_sem_aporte BEFORE INSERT ON fin_conta_pagar_versao FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_sem_aporte();
CREATE TRIGGER fin_conta_pagar_cancelamento_sem_aporte BEFORE INSERT ON fin_conta_pagar_cancelamento FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_sem_aporte();

-- Desfazer: um estorno, com motivo, uma vez só (a chave primária), por quem tem o cargo.
CREATE TABLE fin_socio_movimento_estorno (
  movimento_id  integer PRIMARY KEY REFERENCES fin_socio_movimento (id),
  motivo        text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  por           integer NOT NULL REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_socio_movimento_estorno_imutavel BEFORE UPDATE OR DELETE ON fin_socio_movimento_estorno FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_socio_movimento_estorno_sem_truncate BEFORE TRUNCATE ON fin_socio_movimento_estorno FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE FUNCTION fin_socio_movimento_estorno_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT fin_pode_ver_socios(NEW.por, (SELECT m.unidade_id FROM fin_socio_movimento m WHERE m.id = NEW.movimento_id)) THEN
    RAISE EXCEPTION 'Só os sócios desfazem o movimento dos sócios.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_socio_movimento_estorno_regra BEFORE INSERT ON fin_socio_movimento_estorno FOR EACH ROW EXECUTE FUNCTION fin_socio_movimento_estorno_regra();

-- O aviso de vencimento (0205) da conta que o sócio pagou (aporte em vigor) sai sozinho quando o aporte entra: a conta não
-- parece devida (D58, decisão do coordenador). Estornado o aporte, a conta volta a ser devida (e o aviso a contar).
CREATE FUNCTION fin_conta_pagar_aviso_pelo_socio_em(aviso bigint) RETURNS timestamptz LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT min(m.em) FROM fin_conta_pagar_aviso x JOIN fin_socio_movimento m ON m.conta_pagar_id = x.conta_id
  WHERE x.aviso_id = aviso AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id)
$$;

