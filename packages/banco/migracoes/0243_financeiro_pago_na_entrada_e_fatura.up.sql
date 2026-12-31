-- 0243: o "já pago" na entrada de mercadoria, o pagamento "pelo sócio" na própria conta e a fatura do cartão de crédito da
-- empresa (E30 PR 6b; H11 e H12 do plano; D42 e D58 da decisão 0079, adendo do PR 6b). Só adiciona (e alarga a lista de
-- origens da conta a pagar e a baixa, que passa a aceitar o pagamento sem conta do financeiro quando é o sócio que pagou).
--
-- 1. Na entrada de mercadoria (E09), quem dá a entrada (o gerente, que não vê o financeiro: H12) pode dizer que a compra JÁ
--    FOI PAGA e como (`estoque_entrada_pago`, junto da entrada): débito ou Pix de uma conta do banco, um cartão de crédito da
--    empresa, ou o dinheiro de um sócio. O worker, quando a conta da compra nasce (PR 6), grava o pagamento NA MESMA
--    transação (`fin_compra_pagar_na_entrada`): a conta nasce paga. Sem aprovação: o dinheiro já saiu (a aprovação autoriza um
--    pagamento; aqui não há o que autorizar). O banco só aceita esse pagamento sem aprovação quando ele é exatamente o que foi
--    informado na entrada, na conta que nasceu agora.
-- 2. O aporte do sócio que pagou uma conta (PR 9) grava o pagamento "pelo sócio" na própria conta (D58 fechada): uma baixa
--    por parcela, sem conta do financeiro, ligada ao aporte. A conta aparece paga. Estornar o aporte estorna esse pagamento
--    junto; o pagamento pelo sócio não se estorna sozinho. O aporte informado na entrada é lançado pelo worker em nome de quem
--    deu a entrada (o banco confere que é exatamente o informado). O aporte não entra mais no cartão de crédito (só no banco
--    ou no cofre; decisão do coordenador no PR 9b, que estava só na tela).
-- 3. A fatura do cartão de crédito da empresa (D25, "Paga no dia"; R9): todo pagamento registrado no cartão (a compra fica
--    paga no dia) e toda retirada ou pró-labore do sócio no cartão entram na fatura daquele cartão, pelo dia de fechamento e o
--    de vencimento cadastrados no cartão (cadastro manual, P3; sem os dois dias, o cartão não é usado). O estorno entra como
--    crédito (na mesma fatura, se ela ainda não fechou; senão, na seguinte). Quando a fatura fecha, o worker cria UMA conta a
--    pagar de origem "fatura" com o total, que segue a aprovação e o pagamento de sempre. Pagar a fatura não paga de novo as
--    compras dela (elas já estão pagas no cartão). Nada muda nem se apaga (RC-17).

SET LOCAL lock_timeout = '5s';

-- ---------------------------------------------------------------- a origem "fatura" e a categoria dela

ALTER TABLE fin_conta_pagar DROP CONSTRAINT fin_conta_pagar_origem_check;
ALTER TABLE fin_conta_pagar ADD CONSTRAINT fin_conta_pagar_origem_check CHECK (origem IN ('manual', 'compra', 'despesa_fixa', 'motoboy', 'fatura'));

-- A conta da fatura precisa de uma categoria; o resultado do mês (PR 18) não a soma (as compras dela já entraram, cada uma na
-- sua categoria): só os juros, a multa e o desconto do pagamento dela. Fixa (não se desativa; o nome muda).
INSERT INTO fin_categoria (pai_id, tipo, nome, chave, fixa, ordem, criado_em, atualizado_em)
SELECT g.id, g.tipo, 'Fatura do cartão de crédito', 'financeiras.fatura_cartao', true,
  (SELECT coalesce(max(c.ordem), 0) + 1 FROM fin_categoria c WHERE c.pai_id = g.id), now(), now()
FROM fin_categoria g WHERE g.chave = 'financeiras' AND g.pai_id IS NULL;

-- A categoria da fatura só na conta da fatura (revisão do PR 813, B2): ninguém lança à mão uma "fatura" (nem na despesa fixa), que
-- ficaria fora do resultado do mês sem ser fatura. E a conta da fatura não se cancela: o valor se corrige ao pagar (desconto ou
-- acréscimo).
CREATE FUNCTION fin_categoria_da_fatura_so_na_fatura() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fin_categoria WHERE id = NEW.categoria_id AND chave = 'financeiras.fatura_cartao') THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'fin_conta_pagar_versao' THEN
    IF EXISTS (SELECT 1 FROM fin_conta_pagar WHERE id = NEW.conta_id AND origem = 'fatura') THEN
      RETURN NEW;
    END IF;
  END IF;
  IF true THEN
    RAISE EXCEPTION 'A categoria "Fatura do cartão de crédito" é só da conta que nasce da fatura do cartão: escolha outra categoria.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_versao_categoria_da_fatura BEFORE INSERT ON fin_conta_pagar_versao FOR EACH ROW EXECUTE FUNCTION fin_categoria_da_fatura_so_na_fatura();
CREATE TRIGGER fin_despesa_fixa_versao_categoria_da_fatura BEFORE INSERT ON fin_despesa_fixa_versao FOR EACH ROW EXECUTE FUNCTION fin_categoria_da_fatura_so_na_fatura();

CREATE FUNCTION fin_conta_pagar_fatura_sem_cancelar() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta_pagar WHERE id = NEW.conta_id AND origem = 'fatura') THEN
    RAISE EXCEPTION 'A fatura não se cancela; corrija o valor (desconto ou acréscimo) ao pagar' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_fatura_sem_cancelar BEFORE INSERT ON fin_conta_pagar_cancelamento FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_fatura_sem_cancelar();

-- ---------------------------------------------------------------- o "já pago" informado na entrada

CREATE TABLE estoque_entrada_pago (
  movimento_id        bigint PRIMARY KEY REFERENCES estoque_movimento (id),
  -- conta: débito ou Pix de uma conta do banco; cartao: um cartão de crédito da empresa; socio: o dinheiro de um sócio.
  forma               text NOT NULL CHECK (forma IN ('conta', 'cartao', 'socio')),
  conta_financeira_id integer REFERENCES fin_conta (id),
  socio_id            integer REFERENCES usuario (id),
  por                 integer NOT NULL REFERENCES usuario (id),
  em                  timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT estoque_entrada_pago_de_onde CHECK ((forma = 'socio') = (socio_id IS NOT NULL) AND (forma = 'socio') = (conta_financeira_id IS NULL))
);
CREATE TRIGGER estoque_entrada_pago_imutavel BEFORE UPDATE OR DELETE ON estoque_entrada_pago FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_entrada_pago_sem_truncate BEFORE TRUNCATE ON estoque_entrada_pago FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Só junto da entrada (na mesma transação), de uma compra com fornecedor, sem "Vence em"; a conta é da loja (a primeira
-- unidade: o estoque é de uma loja só, D44) e está ativa: do banco no débito ou Pix, um cartão de crédito com os dois dias
-- cadastrados; o sócio é sócio da loja (sócio investidor ou sócio gerente).
CREATE FUNCTION estoque_entrada_pago_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  loja integer;
  c fin_conta;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM estoque_movimento WHERE id = NEW.movimento_id AND tipo = 'entrada' AND fornecedor_id IS NOT NULL AND xmin = pg_current_xact_id()::xid) THEN
    RAISE EXCEPTION 'O "já pago" entra junto da entrada de mercadoria, com o fornecedor.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM estoque_entrada_vencimento WHERE movimento_id = NEW.movimento_id) THEN
    RAISE EXCEPTION 'A compra já paga não tem "Vence em": escolha um dos dois.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT id INTO loja FROM unidade ORDER BY id LIMIT 1;
  IF NEW.forma = 'socio' THEN
    IF NOT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = NEW.socio_id AND up.unidade_id = loja
                   AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral')) THEN
      RAISE EXCEPTION 'Escolha um sócio da loja (sócio investidor ou sócio gerente).' USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    SELECT * INTO c FROM fin_conta WHERE id = NEW.conta_financeira_id;
    IF c.id IS NULL OR c.unidade_id <> loja OR NOT c.ativa
       OR (NEW.forma = 'conta' AND c.tipo <> 'banco') OR (NEW.forma = 'cartao' AND c.tipo <> 'cartao_credito') THEN
      RAISE EXCEPTION '%', CASE NEW.forma WHEN 'conta' THEN 'Escolha uma conta do banco ativa da loja.' ELSE 'Escolha um cartão de crédito da empresa ativo.' END
        USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.forma = 'cartao' AND (c.dia_fechamento IS NULL OR c.dia_vencimento IS NULL) THEN
      RAISE EXCEPTION 'O cartão "%" ainda não tem o dia de fechamento e o de vencimento da fatura: peça ao financeiro para cadastrar.', c.nome
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER estoque_entrada_pago_regra BEFORE INSERT ON estoque_entrada_pago FOR EACH ROW EXECUTE FUNCTION estoque_entrada_pago_regra();

-- O valor da compra pela entrada (revisão do PR 813, B1): por item, o valor da correção de custo mais nova ou, sem correção, o
-- informado na entrada (a mesma conta do worker, `compraSql` em financeiro-compras.ts). O pagamento sem aprovação só entra quando
-- a conta da compra tem EXATAMENTE este valor (nunca o que alguém gravou na conta).
CREATE FUNCTION fin_compra_valor_da_entrada(p_movimento bigint) RETURNS bigint LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(sum(coalesce(cor.valor, ii.valor_centavos)), 0)::bigint
  FROM estoque_entrada_item_informado ii
  LEFT JOIN LATERAL (
    SELECT ci.valor_informado AS valor FROM estoque_movimento_item ci JOIN estoque_movimento cm ON cm.id = ci.movimento_id
    WHERE cm.tipo = 'custo' AND cm.corrige_custo_de = ii.movimento_id AND ci.item_id = ii.item_id ORDER BY ci.movimento_id DESC LIMIT 1) cor ON true
  WHERE ii.movimento_id = p_movimento
$$;

-- ---------------------------------------------------------------- a baixa: pelo sócio e informada na entrada

-- O pagamento pelo sócio não sai de uma conta do financeiro (o dinheiro não passou pela empresa): a baixa leva o aporte.
ALTER TABLE fin_conta_pagar_baixa ALTER COLUMN conta_financeira_id DROP NOT NULL;
ALTER TABLE fin_conta_pagar_baixa ADD COLUMN socio_movimento_id integer REFERENCES fin_socio_movimento (id);
-- O pagamento informado na entrada de mercadoria (a conta da compra nasceu paga).
ALTER TABLE fin_conta_pagar_baixa ADD COLUMN entrada_id bigint REFERENCES estoque_movimento (id);
ALTER TABLE fin_conta_pagar_baixa ADD CONSTRAINT fin_conta_pagar_baixa_de_onde CHECK ((conta_financeira_id IS NULL) = (socio_movimento_id IS NOT NULL));
-- Os dois sem juros, multa nem desconto (cobrem a parcela inteira) e nunca juntos.
ALTER TABLE fin_conta_pagar_baixa ADD CONSTRAINT fin_conta_pagar_baixa_sem_acrescimo CHECK (
  (socio_movimento_id IS NULL AND entrada_id IS NULL) OR (juros_centavos = 0 AND multa_centavos = 0 AND desconto_centavos = 0 AND (socio_movimento_id IS NULL OR entrada_id IS NULL)));
CREATE UNIQUE INDEX fin_conta_pagar_baixa_do_socio ON fin_conta_pagar_baixa (socio_movimento_id, parcela) WHERE socio_movimento_id IS NOT NULL;
CREATE UNIQUE INDEX fin_conta_pagar_baixa_da_entrada ON fin_conta_pagar_baixa (entrada_id) WHERE entrada_id IS NOT NULL;

-- A baixa (a regra da 0202, com o que o 6b acrescenta): a conta travada, só READ COMMITTED; não cancelada; a versão é a que
-- vale; a parcela existe; somado ao que já está pago, não passa do valor da parcela; o dia não é futuro. Pede a APROVAÇÃO,
-- menos em dois casos, que cobrem a parcela inteira:
-- - o pagamento pelo sócio: só o que o aporte em vigor desta conta, lançado agora (na mesma transação), grava, no dia e com o
--   autor do aporte;
-- - o pagamento informado na entrada: só na conta da compra que nasceu agora, exatamente como foi informado (a mesma conta do
--   financeiro, o dia da entrada e quem deu a entrada).
-- A conta de onde saiu o dinheiro (quando não é o sócio) é da loja, ativa e de um tipo que paga; o cartão de crédito só com o
-- dia de fechamento e o de vencimento cadastrados (a fatura); a fatura do cartão não se paga com cartão.
CREATE OR REPLACE FUNCTION fin_conta_pagar_baixa_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  conta fin_conta_pagar;
  atual integer;
  valor_parcela bigint;
  pago bigint;
  origem fin_conta;
  hoje date;
  sem_aprovacao boolean := false;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'A conta a pagar só muda em READ COMMITTED.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO conta FROM fin_conta_pagar WHERE id = NEW.conta_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento WHERE conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'A conta está cancelada: não se paga.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT max(versao) INTO atual FROM fin_conta_pagar_versao WHERE conta_id = NEW.conta_id;
  IF atual IS DISTINCT FROM NEW.versao THEN
    RAISE EXCEPTION 'A conta mudou: abra de novo antes de pagar.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.socio_movimento_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM fin_socio_movimento m
      WHERE m.id = NEW.socio_movimento_id AND m.tipo = 'aporte' AND m.conta_pagar_id = NEW.conta_id AND m.xmin = pg_current_xact_id()::xid
        AND m.dia = NEW.dia AND m.por = NEW.por
        AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id)) THEN
      RAISE EXCEPTION 'O pagamento pelo sócio só entra junto do aporte que pagou a conta.' USING ERRCODE = 'check_violation';
    END IF;
    sem_aprovacao := true;
  ELSIF NEW.entrada_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM fin_conta_pagar k JOIN fin_conta_pagar_compra l ON l.conta_id = k.id
      JOIN estoque_movimento m ON m.id = l.movimento_id JOIN estoque_entrada_pago p ON p.movimento_id = m.id
      JOIN unidade u ON u.id = k.unidade_id
      WHERE k.id = NEW.conta_id AND k.xmin = pg_current_xact_id()::xid AND l.movimento_id = NEW.entrada_id
        AND p.forma IN ('conta', 'cartao') AND p.conta_financeira_id = NEW.conta_financeira_id AND p.por = NEW.por
        AND NEW.dia = (m.criado_em AT TIME ZONE u.fuso_horario)::date AND NEW.principal_centavos = fin_compra_valor_da_entrada(m.id)) THEN
      RAISE EXCEPTION 'O pagamento informado na entrada só entra junto da conta da compra, como foi informado.' USING ERRCODE = 'check_violation';
    END IF;
    sem_aprovacao := true;
  END IF;
  IF NOT sem_aprovacao AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao WHERE conta_id = NEW.conta_id AND versao = NEW.versao) THEN
    RAISE EXCEPTION 'A conta ainda não foi aprovada: só conta aprovada é paga.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT p.valor_centavos INTO valor_parcela
  FROM fin_conta_pagar_parcela p JOIN fin_conta_pagar_versao v ON v.id = p.versao_id
  WHERE v.conta_id = NEW.conta_id AND v.versao = NEW.versao AND p.numero = NEW.parcela;
  IF valor_parcela IS NULL THEN
    RAISE EXCEPTION 'Parcela não encontrada nesta conta.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(b.principal_centavos), 0) INTO pago FROM fin_conta_pagar_baixa b
  WHERE b.conta_id = NEW.conta_id AND b.versao = NEW.versao AND b.parcela = NEW.parcela
    AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = b.id);
  IF pago + NEW.principal_centavos > valor_parcela THEN
    RAISE EXCEPTION 'O pagamento passa do que falta pagar desta parcela.' USING ERRCODE = 'check_violation';
  END IF;
  IF sem_aprovacao AND (pago <> 0 OR NEW.principal_centavos <> valor_parcela) THEN
    RAISE EXCEPTION 'O pagamento pelo sócio ou informado na entrada cobre a parcela inteira.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.socio_movimento_id IS NULL THEN
    SELECT * INTO origem FROM fin_conta WHERE id = NEW.conta_financeira_id;
    IF origem.id IS NULL OR origem.unidade_id <> conta.unidade_id OR NOT origem.ativa OR NOT fin_conta_pagar_pode_sair_de(origem.tipo) THEN
      RAISE EXCEPTION 'Escolha uma conta ativa da loja de onde saiu o dinheiro (banco, cofre ou cartão da empresa).' USING ERRCODE = 'check_violation';
    END IF;
    IF origem.tipo = 'cartao_credito' AND conta.origem = 'fatura' THEN
      RAISE EXCEPTION 'A fatura do cartão se paga pelo banco ou pelo cofre, não com um cartão.' USING ERRCODE = 'check_violation';
    END IF;
    IF origem.tipo = 'cartao_credito' AND (origem.dia_fechamento IS NULL OR origem.dia_vencimento IS NULL) THEN
      RAISE EXCEPTION 'O cartão "%" ainda não tem o dia de fechamento e o de vencimento da fatura: cadastre os dois antes de pagar com ele.', origem.nome
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date INTO hoje FROM unidade u WHERE u.id = conta.unidade_id;
  IF NEW.dia > hoje THEN
    RAISE EXCEPTION 'O pagamento é de hoje ou de um dia que já passou.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;

-- O aporte em vigor conta como pagamento em todas as regras da conta (a 0220), menos para o pagamento pelo sócio que o próprio
-- aporte grava (a regra da baixa confere que é ele, lançado agora).
CREATE OR REPLACE FUNCTION fin_conta_pagar_sem_aporte() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'fin_conta_pagar_versao' THEN
    IF NEW.versao = 1 THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'fin_conta_pagar_baixa' THEN
    IF NEW.socio_movimento_id IS NOT NULL THEN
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

-- O pagamento pelo sócio só sai junto do aporte: estorna-se o aporte (em Movimento dos sócios), e o pagamento sai com ele.
CREATE FUNCTION fin_conta_pagar_baixa_estorno_do_socio() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_conta_pagar_baixa b WHERE b.id = NEW.baixa_id AND b.socio_movimento_id IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = b.socio_movimento_id)) THEN
    RAISE EXCEPTION 'Este pagamento foi feito com o dinheiro do sócio: um sócio estorna o aporte em Movimento dos sócios (o pagamento sai junto).'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_pagar_baixa_estorno_do_socio BEFORE INSERT ON fin_conta_pagar_baixa_estorno FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_baixa_estorno_do_socio();

-- O pagamento pelo sócio não passou por conta nenhuma da empresa: não se concilia com o extrato (a conciliação da 0239 compara a
-- conta do pagamento com a da linha, e a conta nula passaria).
CREATE FUNCTION fin_conciliacao_item_sem_socio() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.baixa_id IS NOT NULL AND EXISTS (SELECT 1 FROM fin_conta_pagar_baixa b WHERE b.id = NEW.baixa_id AND b.conta_financeira_id IS NULL) THEN
    RAISE EXCEPTION 'O pagamento feito com o dinheiro do sócio não passou pelo banco: não se concilia com o extrato.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conciliacao_item_sem_socio BEFORE INSERT ON fin_conciliacao_item FOR EACH ROW EXECUTE FUNCTION fin_conciliacao_item_sem_socio();

-- ---------------------------------------------------------------- o movimento dos sócios

-- A regra da 0220, com o que o 6b acrescenta: o aporte informado na entrada é lançado em nome de quem deu a entrada (que não é
-- sócio), e só exatamente como foi informado (a conta da compra que nasceu agora, o sócio, o valor da conta e o dia da
-- entrada); o aporte entra no banco ou no cofre, nunca no cartão de crédito; a retirada e o pró-labore no cartão só com os
-- dias da fatura cadastrados.
CREATE OR REPLACE FUNCTION fin_socio_movimento_regra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cf fin_conta;
BEGIN
  IF NOT fin_pode_ver_socios(NEW.por, NEW.unidade_id) AND NOT (
    NEW.tipo = 'aporte' AND NEW.conta_financeira_id IS NULL AND EXISTS (
      SELECT 1 FROM fin_conta_pagar k JOIN fin_conta_pagar_compra l ON l.conta_id = k.id
      JOIN estoque_movimento m ON m.id = l.movimento_id JOIN estoque_entrada_pago p ON p.movimento_id = m.id
      JOIN unidade u ON u.id = k.unidade_id
      WHERE k.id = NEW.conta_pagar_id AND k.unidade_id = NEW.unidade_id AND k.xmin = pg_current_xact_id()::xid
        AND p.forma = 'socio' AND p.socio_id = NEW.socio_id AND p.por = NEW.por
        AND NEW.dia = (m.criado_em AT TIME ZONE u.fuso_horario)::date AND NEW.valor_centavos = fin_compra_valor_da_entrada(m.id))) THEN
    RAISE EXCEPTION 'Só os sócios lançam o movimento dos sócios.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = NEW.socio_id AND up.unidade_id = NEW.unidade_id
                 AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral')) THEN
    RAISE EXCEPTION 'O movimento é de um sócio da loja (sócio investidor ou sócio gerente).' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.conta_financeira_id IS NOT NULL THEN
    SELECT * INTO cf FROM fin_conta WHERE id = NEW.conta_financeira_id;
    IF cf.id IS NULL OR cf.unidade_id <> NEW.unidade_id OR NOT cf.ativa THEN
      RAISE EXCEPTION 'Escolha uma conta do financeiro ativa da loja.' USING ERRCODE = 'check_violation';
    END IF;
    IF cf.tipo = 'cartao_credito' AND NEW.tipo = 'aporte' THEN
      RAISE EXCEPTION 'O aporte entra numa conta do banco ou no cofre, não no cartão de crédito.' USING ERRCODE = 'check_violation';
    END IF;
    IF cf.tipo = 'cartao_credito' AND (cf.dia_fechamento IS NULL OR cf.dia_vencimento IS NULL) THEN
      RAISE EXCEPTION 'O cartão "%" ainda não tem o dia de fechamento e o de vencimento da fatura: cadastre os dois antes de usar o cartão.', cf.nome
        USING ERRCODE = 'check_violation';
    END IF;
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

-- ---------------------------------------------------------------- a fatura do cartão

-- O dia `p_dia` (1 a 31) no mês de `p_mes`; no mês sem esse dia, o último dia do mês (como a D48 da despesa fixa).
CREATE FUNCTION fin_dia_no_mes(p_mes date, p_dia integer) RETURNS date LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT date_trunc('month', p_mes)::date
    + (least(p_dia, extract(day FROM date_trunc('month', p_mes) + interval '1 month' - interval '1 day')::integer) - 1)
$$;
-- O primeiro dia `p_dia` do mês DEPOIS de `p_depois` (estritamente depois).
CREATE FUNCTION fin_cartao_proximo_dia(p_depois date, p_dia integer) RETURNS date LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN fin_dia_no_mes(p_depois, p_dia) > p_depois THEN fin_dia_no_mes(p_depois, p_dia)
              ELSE fin_dia_no_mes((date_trunc('month', p_depois) + interval '1 month')::date, p_dia) END
$$;

-- Uma fatura por cartão e dia de fechamento. As compras (e retiradas) até a VÉSPERA do fechamento entram nela; as do dia do
-- fechamento em diante, na seguinte. O vencimento é o primeiro dia de vencimento do cartão depois do fechamento.
CREATE TABLE fin_cartao_fatura (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  cartao_id   integer NOT NULL REFERENCES fin_conta (id),
  fechamento  date NOT NULL CHECK (fechamento >= date '2020-01-01'),
  vencimento  date NOT NULL,
  em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_cartao_fatura_vence_depois CHECK (vencimento > fechamento),
  CONSTRAINT fin_cartao_fatura_uma_por_dia UNIQUE (cartao_id, fechamento)
);
CREATE TRIGGER fin_cartao_fatura_imutavel BEFORE UPDATE OR DELETE ON fin_cartao_fatura FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_cartao_fatura_sem_truncate BEFORE TRUNCATE ON fin_cartao_fatura FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O que entrou na fatura: o pagamento de uma conta no cartão (o total pago: coberto + juros + multa - desconto), a retirada ou
-- o pró-labore do sócio no cartão, e o estorno de cada um (negativo). Um de cada por registro de origem.
CREATE TABLE fin_cartao_fatura_item (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  fatura_id      bigint NOT NULL REFERENCES fin_cartao_fatura (id),
  -- credito: o crédito da fatura anterior que fechou negativa (revisão do PR 813, L1).
  tipo           text NOT NULL CHECK (tipo IN ('pagamento', 'pagamento_estorno', 'socio', 'socio_estorno', 'credito')),
  baixa_id       bigint REFERENCES fin_conta_pagar_baixa (id),
  movimento_id   integer REFERENCES fin_socio_movimento (id),
  credito_de     bigint UNIQUE REFERENCES fin_cartao_fatura (id),
  valor_centavos bigint NOT NULL CHECK (valor_centavos <> 0 AND abs(valor_centavos) <= 300000000000),
  -- O dia em que entrou (o do pagamento ou do movimento; no estorno, o dia do estorno na loja).
  dia            date NOT NULL,
  -- Quem registrou o pagamento ou o movimento (e o estorno); o crédito da fatura anterior é do sistema (sem pessoa).
  por            integer REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_cartao_fatura_item_autor CHECK ((por IS NULL) = (tipo = 'credito')),
  CONSTRAINT fin_cartao_fatura_item_origem CHECK ((tipo IN ('pagamento', 'pagamento_estorno')) = (baixa_id IS NOT NULL) AND (tipo IN ('socio', 'socio_estorno')) = (movimento_id IS NOT NULL)
    AND (tipo = 'credito') = (credito_de IS NOT NULL)),
  CONSTRAINT fin_cartao_fatura_item_sinal CHECK ((tipo IN ('pagamento', 'socio')) = (valor_centavos > 0))
);
CREATE UNIQUE INDEX fin_cartao_fatura_item_da_baixa ON fin_cartao_fatura_item (tipo, baixa_id) WHERE baixa_id IS NOT NULL;
CREATE UNIQUE INDEX fin_cartao_fatura_item_do_movimento ON fin_cartao_fatura_item (tipo, movimento_id) WHERE movimento_id IS NOT NULL;
CREATE INDEX fin_cartao_fatura_item_fatura ON fin_cartao_fatura_item (fatura_id, id);
CREATE TRIGGER fin_cartao_fatura_item_imutavel BEFORE UPDATE OR DELETE ON fin_cartao_fatura_item FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_cartao_fatura_item_sem_truncate BEFORE TRUNCATE ON fin_cartao_fatura_item FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A fatura fechada: o total e a conta a pagar dela (sem conta quando o total é zero ou negativo; o negativo passa como crédito para
-- a fatura seguinte). Uma vez só.
CREATE TABLE fin_cartao_fatura_fechamento (
  fatura_id      bigint PRIMARY KEY REFERENCES fin_cartao_fatura (id),
  conta_pagar_id integer UNIQUE REFERENCES fin_conta_pagar (id),
  total_centavos bigint NOT NULL,
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_cartao_fatura_fechamento_conta CHECK ((conta_pagar_id IS NOT NULL) = (total_centavos > 0))
);
CREATE TRIGGER fin_cartao_fatura_fechamento_imutavel BEFORE UPDATE OR DELETE ON fin_cartao_fatura_fechamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_cartao_fatura_fechamento_sem_truncate BEFORE TRUNCATE ON fin_cartao_fatura_fechamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O cartão que já tem fatura não fica sem os dias (o estorno de um pagamento dele precisa achar a fatura seguinte): os dias
-- mudam (valem para o que entrar depois), mas não ficam em branco.
CREATE FUNCTION fin_conta_cartao_com_fatura() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (NEW.dia_fechamento IS NULL OR NEW.dia_vencimento IS NULL) AND EXISTS (SELECT 1 FROM fin_cartao_fatura f WHERE f.cartao_id = NEW.id) THEN
    RAISE EXCEPTION 'O cartão "%" já tem fatura: o dia de fechamento e o de vencimento podem mudar, mas não ficar em branco.', NEW.nome
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_cartao_com_fatura BEFORE UPDATE OF dia_fechamento, dia_vencimento ON fin_conta FOR EACH ROW
  WHEN (OLD.tipo = 'cartao_credito') EXECUTE FUNCTION fin_conta_cartao_com_fatura();

-- A conta de origem "fatura" só nasce com o fechamento dela (adiado: o fechamento vem depois da conta, na mesma transação).
CREATE FUNCTION fin_conta_pagar_fatura_tem_fechamento() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.origem = 'fatura' AND NOT EXISTS (SELECT 1 FROM fin_cartao_fatura_fechamento WHERE conta_pagar_id = NEW.id) THEN
    RAISE EXCEPTION 'A conta da fatura do cartão nasce com o fechamento dela.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER fin_conta_pagar_fatura_tem_fechamento AFTER INSERT ON fin_conta_pagar DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION fin_conta_pagar_fatura_tem_fechamento();

-- Põe um valor na fatura aberta do cartão (com a trava do cartão: o fechamento e os pagamentos ao mesmo tempo entram um depois
-- do outro). A fatura é a do dia (fecha no primeiro dia de fechamento DEPOIS dele); se essa já fechou, ou se nem existe e o
-- vencimento dela já passou (um pagamento registrado com data antiga: não nasce uma fatura já vencida), vai para a seguinte.
-- `p_fatura`: a fatura do registro de origem, para o estorno entrar nela enquanto ainda não fechou. Só os gatilhos abaixo chamam.
CREATE FUNCTION fin_cartao_fatura_incluir(p_cartao integer, p_dia date, p_valor bigint, p_tipo text, p_baixa bigint, p_movimento integer, p_por integer, p_fatura bigint)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  c fin_conta;
  hoje date;
  fech date;
  fat bigint;
  fechada boolean;
  item bigint;
  voltas integer := 0;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fin_cartao:' || p_cartao));
  SELECT * INTO c FROM fin_conta WHERE id = p_cartao;
  IF c.dia_fechamento IS NULL OR c.dia_vencimento IS NULL THEN
    RAISE EXCEPTION 'O cartão "%" ainda não tem o dia de fechamento e o de vencimento da fatura.', c.nome USING ERRCODE = 'check_violation';
  END IF;
  SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date INTO hoje FROM unidade u WHERE u.id = c.unidade_id;
  IF p_fatura IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin_cartao_fatura_fechamento x WHERE x.fatura_id = p_fatura) THEN
    fat := p_fatura;
  ELSE
    fech := fin_cartao_proximo_dia(p_dia, c.dia_fechamento);
    LOOP
      SELECT f.id INTO fat FROM fin_cartao_fatura f WHERE f.cartao_id = p_cartao AND f.fechamento = fech;
      fechada := fat IS NOT NULL AND EXISTS (SELECT 1 FROM fin_cartao_fatura_fechamento x WHERE x.fatura_id = fat);
      EXIT WHEN (fat IS NOT NULL AND NOT fechada) OR (fat IS NULL AND fin_cartao_proximo_dia(fech, c.dia_vencimento) > hoje);
      fech := fin_cartao_proximo_dia(fech, c.dia_fechamento);
      fat := NULL;
      -- Nunca em laço sem fim (cada volta anda um mês; 600 são 50 anos).
      voltas := voltas + 1;
      IF voltas > 600 THEN
        RAISE EXCEPTION 'Não achei a fatura aberta do cartão "%".', c.nome USING ERRCODE = 'check_violation';
      END IF;
    END LOOP;
    IF fat IS NULL THEN
      INSERT INTO fin_cartao_fatura (cartao_id, fechamento, vencimento) VALUES (p_cartao, fech, fin_cartao_proximo_dia(fech, c.dia_vencimento)) RETURNING id INTO fat;
    END IF;
  END IF;
  INSERT INTO fin_cartao_fatura_item (fatura_id, tipo, baixa_id, movimento_id, valor_centavos, dia, por)
  VALUES (fat, p_tipo, p_baixa, p_movimento, p_valor, p_dia, p_por) RETURNING id INTO item;
  RETURN item;
END $$;
REVOKE ALL ON FUNCTION fin_cartao_fatura_incluir(integer, date, bigint, text, bigint, integer, integer, bigint) FROM PUBLIC;

-- O pagamento no cartão entra na fatura (o total pago; o desconto de 100% não entra); o estorno dele entra como crédito.
CREATE FUNCTION fin_cartao_da_baixa() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  b fin_conta_pagar_baixa;
  item fin_cartao_fatura_item;
  hoje date;
BEGIN
  IF TG_TABLE_NAME = 'fin_conta_pagar_baixa' THEN
    b := NEW;
  ELSE
    SELECT * INTO b FROM fin_conta_pagar_baixa WHERE id = NEW.baixa_id;
  END IF;
  IF b.conta_financeira_id IS NULL OR NOT EXISTS (SELECT 1 FROM fin_conta WHERE id = b.conta_financeira_id AND tipo = 'cartao_credito') THEN
    RETURN NULL;
  END IF;
  IF TG_TABLE_NAME = 'fin_conta_pagar_baixa' THEN
    IF b.principal_centavos + b.juros_centavos + b.multa_centavos - b.desconto_centavos > 0 THEN
      PERFORM fin_cartao_fatura_incluir(b.conta_financeira_id, b.dia, b.principal_centavos + b.juros_centavos + b.multa_centavos - b.desconto_centavos, 'pagamento', b.id, NULL, b.por, NULL);
    END IF;
  ELSE
    -- Só o que entrou numa fatura sai dela (o pagamento de zero, com desconto de 100%, não entrou).
    SELECT * INTO item FROM fin_cartao_fatura_item WHERE tipo = 'pagamento' AND baixa_id = b.id;
    IF item.id IS NOT NULL THEN
      SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date INTO hoje FROM fin_conta c JOIN unidade u ON u.id = c.unidade_id WHERE c.id = b.conta_financeira_id;
      PERFORM fin_cartao_fatura_incluir(b.conta_financeira_id, hoje, -item.valor_centavos, 'pagamento_estorno', b.id, NULL, NEW.por, item.fatura_id);
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER fin_cartao_da_baixa AFTER INSERT ON fin_conta_pagar_baixa FOR EACH ROW EXECUTE FUNCTION fin_cartao_da_baixa();
CREATE TRIGGER fin_cartao_da_baixa_estorno AFTER INSERT ON fin_conta_pagar_baixa_estorno FOR EACH ROW EXECUTE FUNCTION fin_cartao_da_baixa();

-- Depois do movimento do sócio: o aporte que pagou uma conta grava o pagamento pelo sócio em cada parcela da versão que vale
-- (D58 fechada; a regra do aporte já conferiu, com a conta travada, que ela não tem pagamento e que o valor é o da conta); a
-- retirada e o pró-labore no cartão entram na fatura. O estorno do aporte estorna o pagamento pelo sócio (com o mesmo motivo,
-- pela mesma pessoa); o da retirada no cartão entra na fatura como crédito.
CREATE FUNCTION fin_socio_movimento_depois() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  m fin_socio_movimento;
  p record;
  b record;
  item fin_cartao_fatura_item;
  hoje date;
BEGIN
  IF TG_TABLE_NAME = 'fin_socio_movimento' THEN
    m := NEW;
    IF m.conta_pagar_id IS NOT NULL THEN
      FOR p IN
        SELECT v.versao, x.numero, x.valor_centavos FROM fin_conta_pagar_versao v JOIN fin_conta_pagar_parcela x ON x.versao_id = v.id
        WHERE v.conta_id = m.conta_pagar_id AND v.versao = (SELECT max(v2.versao) FROM fin_conta_pagar_versao v2 WHERE v2.conta_id = m.conta_pagar_id)
        ORDER BY x.numero
      LOOP
        INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, socio_movimento_id, dia, principal_centavos, chave, por)
        VALUES (m.conta_pagar_id, p.versao, p.numero, NULL, m.id, m.dia, p.valor_centavos, 'socio-' || lpad(m.id::text, 10, '0') || '-' || p.numero, m.por);
      END LOOP;
    ELSIF EXISTS (SELECT 1 FROM fin_conta WHERE id = m.conta_financeira_id AND tipo = 'cartao_credito') THEN
      PERFORM fin_cartao_fatura_incluir(m.conta_financeira_id, m.dia, m.valor_centavos, 'socio', NULL, m.id, m.por, NULL);
    END IF;
  ELSE
    SELECT * INTO m FROM fin_socio_movimento WHERE id = NEW.movimento_id;
    FOR b IN SELECT x.id FROM fin_conta_pagar_baixa x WHERE x.socio_movimento_id = m.id
               AND NOT EXISTS (SELECT 1 FROM fin_conta_pagar_baixa_estorno e WHERE e.baixa_id = x.id) ORDER BY x.id LOOP
      INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES (b.id, left('Aporte do sócio estornado: ' || NEW.motivo, 300), NEW.por);
    END LOOP;
    SELECT * INTO item FROM fin_cartao_fatura_item WHERE tipo = 'socio' AND movimento_id = m.id;
    IF item.id IS NOT NULL THEN
      SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date INTO hoje FROM unidade u WHERE u.id = m.unidade_id;
      PERFORM fin_cartao_fatura_incluir(m.conta_financeira_id, hoje, -item.valor_centavos, 'socio_estorno', NULL, m.id, NEW.por, item.fatura_id);
    END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER fin_socio_movimento_depois AFTER INSERT ON fin_socio_movimento FOR EACH ROW EXECUTE FUNCTION fin_socio_movimento_depois();
CREATE TRIGGER fin_socio_movimento_estorno_depois AFTER INSERT ON fin_socio_movimento_estorno FOR EACH ROW EXECUTE FUNCTION fin_socio_movimento_depois();

-- Fecha a fatura (o worker chama no dia do fechamento ou depois, no dia da loja): com a trava do cartão, UMA vez só. Total acima
-- de zero: cria a conta a pagar de origem "fatura" (a categoria fixa da fatura, uma parcela no vencimento da fatura, quem lançou
-- = quem registrou o primeiro valor dela; nasce "a aprovar"). Zero ou crédito: fecha sem conta. Devolve a conta (ou nada), o
-- total e se fechou agora (para o aviso sair uma vez).
-- Na fatura que fechou negativa, devolve também a fatura seguinte que recebeu o crédito (o número e o dia do fechamento): o worker
-- não lê os itens da fatura (revisão do PR 813, 2ª rodada, B3).
CREATE FUNCTION fin_cartao_fatura_fechar(p_fatura bigint, OUT conta_id integer, OUT total_centavos bigint, OUT fechou_agora boolean,
  OUT fatura_seguinte bigint, OUT fechamento_seguinte date)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  f fin_cartao_fatura;
  c fin_conta;
  hoje date;
  categoria integer;
  autor integer;
  versao_id bigint;
  proxima date;
  fat bigint;
BEGIN
  SELECT * INTO f FROM fin_cartao_fatura WHERE id = p_fatura;
  IF f.id IS NULL THEN
    RAISE EXCEPTION 'Fatura não encontrada.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('fin_cartao:' || f.cartao_id));
  SELECT x.conta_pagar_id, x.total_centavos INTO conta_id, total_centavos FROM fin_cartao_fatura_fechamento x WHERE x.fatura_id = f.id;
  IF FOUND THEN
    fechou_agora := false;
    SELECT x.id, x.fechamento INTO fatura_seguinte, fechamento_seguinte
    FROM fin_cartao_fatura_item i JOIN fin_cartao_fatura x ON x.id = i.fatura_id WHERE i.credito_de = f.id;
    RETURN;
  END IF;
  SELECT * INTO c FROM fin_conta WHERE id = f.cartao_id;
  SELECT (clock_timestamp() AT TIME ZONE u.fuso_horario)::date INTO hoje FROM unidade u WHERE u.id = c.unidade_id;
  IF f.fechamento > hoje THEN
    RAISE EXCEPTION 'A fatura ainda não fechou.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(i.valor_centavos), 0) INTO total_centavos FROM fin_cartao_fatura_item i WHERE i.fatura_id = f.id;
  conta_id := NULL;
  -- Fechou negativa (os estornos passaram das compras; revisão do PR 813, L1): o crédito passa para a fatura seguinte do cartão
  -- (a primeira que ainda não fechou depois desta), como um item, e a conta dela já sai com o desconto.
  IF total_centavos < 0 THEN
    proxima := fin_cartao_proximo_dia(f.fechamento, c.dia_fechamento);
    LOOP
      SELECT x.id INTO fat FROM fin_cartao_fatura x WHERE x.cartao_id = f.cartao_id AND x.fechamento = proxima;
      EXIT WHEN fat IS NULL OR NOT EXISTS (SELECT 1 FROM fin_cartao_fatura_fechamento y WHERE y.fatura_id = fat);
      proxima := fin_cartao_proximo_dia(proxima, c.dia_fechamento);
      fat := NULL;
    END LOOP;
    IF fat IS NULL THEN
      INSERT INTO fin_cartao_fatura (cartao_id, fechamento, vencimento) VALUES (f.cartao_id, proxima, fin_cartao_proximo_dia(proxima, c.dia_vencimento)) RETURNING id INTO fat;
    END IF;
    -- O crédito é do sistema (o fechamento): sem o autor de um item da fatura anterior (revisão do PR 813, 2ª rodada, L2).
    INSERT INTO fin_cartao_fatura_item (fatura_id, tipo, credito_de, valor_centavos, dia, por)
    VALUES (fat, 'credito', f.id, total_centavos, f.fechamento, NULL);
    fatura_seguinte := fat;
    fechamento_seguinte := proxima;
  END IF;
  IF total_centavos > 0 THEN
    SELECT id INTO categoria FROM fin_categoria WHERE chave = 'financeiras.fatura_cartao';
    SELECT i.por INTO autor FROM fin_cartao_fatura_item i WHERE i.fatura_id = f.id AND i.valor_centavos > 0 ORDER BY i.id LIMIT 1;
    INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (c.unidade_id, 'fatura', autor) RETURNING id INTO conta_id;
    INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
    VALUES (conta_id, 1, NULL, categoria, 'Fatura do cartão ' || c.nome || ' (fechou em ' || to_char(f.fechamento, 'DD/MM/YYYY') || ')',
      date_trunc('month', f.fechamento)::date, total_centavos, 1, NULL, 'fatura-cartao-' || lpad(f.id::text, 14, '0'), autor)
    RETURNING id INTO versao_id;
    INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (versao_id, 1, f.vencimento, total_centavos, NULL);
  END IF;
  INSERT INTO fin_cartao_fatura_fechamento (fatura_id, conta_pagar_id, total_centavos) VALUES (f.id, conta_id, total_centavos);
  fechou_agora := true;
END $$;
REVOKE ALL ON FUNCTION fin_cartao_fatura_fechar(bigint) FROM PUBLIC;

-- O pagamento informado na entrada (o worker chama logo depois de criar a conta da compra, na mesma transação): grava a baixa
-- (débito, Pix ou cartão) ou o aporte do sócio (que grava o pagamento pelo sócio). Devolve 'pago', 'socio', nada (a entrada não
-- disse "já pago") ou o motivo de não ter gravado (a conta fica a aprovar e o worker avisa o financeiro para registrar o
-- pagamento NESTA conta). Só na conta da compra que nasceu agora.
CREATE FUNCTION fin_compra_pagar_na_entrada(p_conta integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record;
  p estoque_entrada_pago;
  c fin_conta;
  valor bigint;
  parcelas integer;
BEGIN
  SELECT x.id, x.unidade_id, l.movimento_id, m.autor_id, (m.criado_em AT TIME ZONE u.fuso_horario)::date AS dia, fo.nome AS fornecedor,
    x.xmin = pg_current_xact_id()::xid AS agora
  INTO k
  FROM fin_conta_pagar x JOIN fin_conta_pagar_compra l ON l.conta_id = x.id JOIN estoque_movimento m ON m.id = l.movimento_id
  JOIN unidade u ON u.id = x.unidade_id LEFT JOIN fornecedor fo ON fo.id = m.fornecedor_id
  WHERE x.id = p_conta FOR UPDATE OF x;
  IF k.id IS NULL OR NOT k.agora THEN
    RAISE EXCEPTION 'O pagamento da entrada só entra junto da conta da compra que nasce agora.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO p FROM estoque_entrada_pago WHERE movimento_id = k.movimento_id;
  IF p.movimento_id IS NULL THEN
    RETURN NULL;
  END IF;
  SELECT v.valor_centavos, v.parcelas INTO valor, parcelas FROM fin_conta_pagar_versao v WHERE v.conta_id = p_conta ORDER BY v.versao DESC LIMIT 1;
  IF parcelas <> 1 THEN
    RETURN 'a conta da compra não nasceu com uma parcela só';
  END IF;
  -- O valor é o da compra na entrada, nunca o que alguém gravou na conta (revisão do PR 813, B1): diferente, recusa.
  IF valor IS DISTINCT FROM fin_compra_valor_da_entrada(k.movimento_id) THEN
    RAISE EXCEPTION 'O valor da conta (% centavos) não é o da compra na entrada (% centavos): o pagamento informado não é registrado.', valor, fin_compra_valor_da_entrada(k.movimento_id)
      USING ERRCODE = 'check_violation';
  END IF;
  IF p.forma = 'socio' THEN
    IF NOT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p.socio_id AND up.unidade_id = k.unidade_id
                   AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral')) THEN
      RETURN 'a pessoa informada não é mais sócia da loja';
    END IF;
    INSERT INTO fin_socio_movimento (unidade_id, socio_id, tipo, valor_centavos, dia, conta_financeira_id, conta_pagar_id, descricao, chave, por)
    VALUES (k.unidade_id, p.socio_id, 'aporte', valor, k.dia, NULL, p_conta,
      left('Pagou a compra de ' || coalesce(k.fornecedor, 'fornecedor') || ' (entrada de mercadoria nº ' || k.movimento_id || ', informado na entrada)', 200),
      'entrada-socio-' || lpad(k.movimento_id::text, 14, '0'), p.por);
    RETURN 'socio';
  END IF;
  SELECT * INTO c FROM fin_conta WHERE id = p.conta_financeira_id;
  IF NOT c.ativa OR c.unidade_id <> k.unidade_id THEN
    RETURN 'a conta "' || c.nome || '" foi desativada';
  END IF;
  IF c.tipo = 'cartao_credito' AND (c.dia_fechamento IS NULL OR c.dia_vencimento IS NULL) THEN
    RETURN 'o cartão "' || c.nome || '" está sem o dia de fechamento ou o de vencimento da fatura';
  END IF;
  INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, entrada_id, dia, principal_centavos, chave, por)
  VALUES (p_conta, 1, 1, p.conta_financeira_id, k.movimento_id, k.dia, valor, 'entrada-' || lpad(k.movimento_id::text, 14, '0'), p.por);
  RETURN 'pago';
END $$;
REVOKE ALL ON FUNCTION fin_compra_pagar_na_entrada(integer) FROM PUBLIC;

-- A entrada com "já pago" desfeita antes de a conta nascer (revisão do PR 813): o financeiro é avisado uma vez (confira se o
-- dinheiro saiu). Só o worker grava a marca, junto do aviso.
CREATE TABLE fin_compra_pago_desfeita_aviso (
  movimento_id bigint PRIMARY KEY REFERENCES estoque_movimento (id),
  aviso_id     bigint NOT NULL UNIQUE REFERENCES aviso (id),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER fin_compra_pago_desfeita_aviso_imutavel BEFORE UPDATE OR DELETE ON fin_compra_pago_desfeita_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_compra_pago_desfeita_aviso_sem_truncate BEFORE TRUNCATE ON fin_compra_pago_desfeita_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A auditoria que o worker grava em nome de uma pessoa (a regra da 0242, Segurança S11c): os três casos do 6b, com o mesmo rigor dos
-- outros (a linha gravada NESTA transação e a pessoa certa na origem): o pagamento informado na entrada (custos.ver, no
-- pagamento), o aporte informado na entrada (financeiro.socios, no movimento) e a conta da fatura (financeiro.gerenciar, lançar,
-- em nome de quem registrou o primeiro valor positivo). O resto, igual ao da 0242; a volta devolve a da 0242.
CREATE OR REPLACE FUNCTION worker_auditoria_tecnica() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  conta bigint;
  operacao text := NEW.detalhes ->> 'operacao';
  quem integer := NEW.usuario_id;
  gravada boolean;
  origem boolean;
BEGIN
  IF quem IS NULL OR worker_autor_e_tecnico(quem) THEN
    RETURN NEW;
  END IF;
  -- A conta a pagar automática (as tarefas da compra, do motoboy e da despesa fixa; as ações e operações do código delas).
  IF NEW.alvo_tipo = 'fin_conta_pagar' AND NEW.alvo_id ~ '^[0-9]{1,18}$' AND NEW.resultado = 'permitido'
     AND (NEW.acao, operacao) IN (('custos.ver', 'lancar_conta_a_pagar'), ('custos.ver', 'mudar_conta_a_pagar'),
                                  ('estoque.desfazer', 'cancelar_conta_a_pagar'), ('motoboys.organizar', 'lancar_conta_a_pagar'),
                                  ('financeiro.gerenciar', 'mudar_conta_a_pagar'), ('financeiro.gerenciar', 'cancelar_conta_a_pagar'),
                                  ('financeiro.gerenciar', 'lancar_conta_a_pagar'),
                                  ('financeiro.despesas_fixas', 'lancar_conta_a_pagar'),
                                  ('financeiro.contas_pagar_aprovar', 'aprovar_conta_a_pagar')) THEN
    conta := NEW.alvo_id::bigint;
    -- A linha da conta que a tarefa gravou agora, com esta pessoa como autor.
    gravada := CASE operacao
      WHEN 'lancar_conta_a_pagar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar c WHERE c.id = conta AND c.criado_por = quem AND worker_desta_transacao(c.xmin))
      WHEN 'mudar_conta_a_pagar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_versao v WHERE v.conta_id = conta AND v.por = quem AND worker_desta_transacao(v.xmin))
      WHEN 'cancelar_conta_a_pagar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_cancelamento x WHERE x.conta_id = conta AND x.por = quem AND worker_desta_transacao(x.xmin))
      WHEN 'aprovar_conta_a_pagar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_aprovacao a WHERE a.conta_id = conta AND a.por = quem AND worker_desta_transacao(a.xmin))
    END;
    -- E a pessoa é quem fez o ato de origem da conta.
    origem := CASE NEW.acao
      -- A compra: o autor da entrada (lançar), da correção do custo (mudar) ou de quem a desfez (cancelar).
      WHEN 'custos.ver' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_compra cc JOIN estoque_movimento m
                                       ON (operacao = 'lancar_conta_a_pagar' AND m.id = cc.movimento_id)
                                       OR (operacao = 'mudar_conta_a_pagar' AND m.corrige_custo_de = cc.movimento_id)
                                     WHERE cc.conta_id = conta AND m.autor_id = quem)
      WHEN 'estoque.desfazer' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_compra cc JOIN estoque_movimento m ON m.estorno_de = cc.movimento_id
                                           WHERE cc.conta_id = conta AND m.autor_id = quem)
      -- O motoboy: quem fechou a prestação (lançar) ou quem registrou a diferença nela (mudar, cancelar).
      WHEN 'motoboys.organizar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_motoboy cm JOIN entrega_prestacao p ON p.id = cm.prestacao_id
                                             WHERE cm.conta_id = conta AND p.fechada_por = quem)
      -- A fatura do cartão (E30 PR 6b, migração 0243): lançar, em nome de quem registrou o primeiro valor positivo dela.
      WHEN 'financeiro.gerenciar' THEN CASE WHEN operacao = 'lancar_conta_a_pagar'
        THEN EXISTS (SELECT 1 FROM fin_cartao_fatura_fechamento x
                     WHERE x.conta_pagar_id = conta
                       AND (SELECT i.por FROM fin_cartao_fatura_item i WHERE i.fatura_id = x.fatura_id AND i.valor_centavos > 0 ORDER BY i.id LIMIT 1) = quem)
        ELSE EXISTS (SELECT 1 FROM fin_conta_pagar_motoboy cm JOIN entrega_prestacao_ajuste aj ON aj.prestacao_id = cm.prestacao_id
                     WHERE cm.conta_id = conta AND aj.por = quem) END
      -- A despesa fixa: o autor da versão do modelo (lançar) ou quem aprovou o modelo (aprovar).
      WHEN 'financeiro.despesas_fixas' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_despesa_fixa df JOIN fin_despesa_fixa_versao v ON v.id = df.despesa_versao_id
                                                    WHERE df.conta_id = conta AND v.por = quem)
      WHEN 'financeiro.contas_pagar_aprovar' THEN EXISTS (SELECT 1 FROM fin_conta_pagar_despesa_fixa df JOIN fin_despesa_fixa_aprovacao a ON a.id = df.despesa_aprovacao_id
                                                          WHERE df.conta_id = conta AND a.por = quem)
    END;
    IF gravada AND origem THEN
      RETURN NEW;
    END IF;
  END IF;
  -- O "já pago" da entrada (E30 PR 6b, migração 0243): o pagamento gravado agora na conta da compra, por quem deu a entrada (e
  -- informou o pagamento), e o aporte do sócio informado na entrada, lançado agora em nome dessa pessoa.
  IF NEW.acao = 'custos.ver' AND NEW.alvo_tipo = 'fin_conta_pagar_baixa' AND NEW.alvo_id ~ '^[0-9]{1,18}$' AND NEW.resultado = 'permitido'
     AND operacao = 'pagar_conta_a_pagar'
     AND EXISTS (SELECT 1 FROM fin_conta_pagar_baixa b JOIN fin_conta_pagar_compra cc ON cc.conta_id = b.conta_id
                   JOIN estoque_movimento m ON m.id = cc.movimento_id JOIN estoque_entrada_pago p ON p.movimento_id = m.id
                 WHERE b.id = NEW.alvo_id::bigint AND worker_desta_transacao(b.xmin) AND m.autor_id = quem AND p.por = quem
                   AND (b.por = quem OR EXISTS (SELECT 1 FROM fin_socio_movimento s WHERE s.id = b.socio_movimento_id AND s.por = quem))) THEN
    RETURN NEW;
  END IF;
  IF NEW.acao = 'financeiro.socios' AND NEW.alvo_tipo = 'fin_socio_movimento' AND NEW.alvo_id ~ '^[0-9]{1,18}$' AND NEW.resultado = 'permitido'
     AND operacao = 'lancar_movimento_do_socio'
     AND EXISTS (SELECT 1 FROM fin_socio_movimento s JOIN fin_conta_pagar_compra cc ON cc.conta_id = s.conta_pagar_id
                   JOIN estoque_movimento m ON m.id = cc.movimento_id JOIN estoque_entrada_pago p ON p.movimento_id = m.id
                 WHERE s.id = NEW.alvo_id::bigint AND worker_desta_transacao(s.xmin) AND s.tipo = 'aporte' AND s.por = quem
                   AND p.forma = 'socio' AND p.por = quem AND m.autor_id = quem) THEN
    RETURN NEW;
  END IF;
  -- O código de funcionário da loja que venceu agora: em nome do dono do código, uma vez só.
  IF NEW.acao = 'loja_online.ligar_minha_conta' AND NEW.alvo_tipo = 'loja_online_codigo' AND NEW.alvo_id ~ '^[0-9]{1,18}$'
     AND NEW.resultado = 'permitido' AND operacao = 'vencido'
     AND EXISTS (SELECT 1 FROM loja_codigo_funcionario k WHERE k.id = NEW.alvo_id::bigint AND k.usuario_id = quem
                   AND k.encerramento = 'vencido' AND worker_desta_transacao(k.xmin))
     AND NOT EXISTS (SELECT 1 FROM auditoria a WHERE a.alvo_tipo = 'loja_online_codigo' AND a.alvo_id = NEW.alvo_id
                       AND a.detalhes ->> 'operacao' = 'vencido') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'O worker só grava auditoria sem autor, com o autor técnico ou do que a tarefa dele gravou agora.'
    USING ERRCODE = 'insufficient_privilege';
END $$;


-- ---------------------------------------------------------------- o que já existe: os aportes que pagaram uma conta

-- Os aportes em vigor que pagaram uma conta antes desta migração ganham o pagamento pelo sócio (como se tivessem sido lançados
-- agora): a conta passa a aparecer paga, e o resultado do mês lê só o pagamento (nunca os dois). A regra da baixa (que só
-- aceita o pagamento pelo sócio junto do aporte, na mesma transação) e a do aporte em vigor ficam desligadas só aqui.
ALTER TABLE fin_conta_pagar_baixa DISABLE TRIGGER fin_conta_pagar_baixa_regra;
ALTER TABLE fin_conta_pagar_baixa DISABLE TRIGGER fin_conta_pagar_baixa_sem_aporte;
INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, socio_movimento_id, dia, principal_centavos, chave, por)
SELECT m.conta_pagar_id, v.versao, x.numero, NULL, m.id, m.dia, x.valor_centavos, 'socio-' || lpad(m.id::text, 10, '0') || '-' || x.numero, m.por
FROM fin_socio_movimento m
JOIN LATERAL (SELECT * FROM fin_conta_pagar_versao v WHERE v.conta_id = m.conta_pagar_id ORDER BY v.versao DESC LIMIT 1) v ON true
JOIN fin_conta_pagar_parcela x ON x.versao_id = v.id
WHERE m.conta_pagar_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM fin_socio_movimento_estorno e WHERE e.movimento_id = m.id)
ORDER BY m.id, x.numero;
ALTER TABLE fin_conta_pagar_baixa ENABLE TRIGGER fin_conta_pagar_baixa_regra;
ALTER TABLE fin_conta_pagar_baixa ENABLE TRIGGER fin_conta_pagar_baixa_sem_aporte;
