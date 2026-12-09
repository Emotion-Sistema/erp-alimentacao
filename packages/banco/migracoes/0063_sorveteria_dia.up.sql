-- 0063: o dia da sorveteria 60 Sabores no financeiro (E21 parte 3; RC-11 caminho 5; RC-15; decisão 0046). Só adiciona.
--
-- O fechamento do dia que o sistema da franquia mostra (valor total, atendimentos, valor por forma de pagamento e, se
-- houver, o peso) entra aqui por uma FONTE (hoje: lançado à mão; depois, exportação, API, e-mail ou XML). Cada versão é
-- uma linha nova (só inserção): a versão 1 é o original; a correção é a versão seguinte, com motivo, e nunca apaga a
-- anterior (RC-17). O painel lê sempre a última versão de cada dia, venha de que fonte vier.
-- O dinheiro vai ao financeiro pela origem `sorveteria_dia` (fin_lancamento da 0062), como linha PRÓPRIA (canal
-- sorveteria): a correção entra lá só pela diferença (compensação). Nada é escrito no sistema da franquia.

-- Todas as restrições têm nome explícito: reverter e aplicar de novo dá os mesmos nomes (sem os "_check1" automáticos).
CREATE TABLE sorveteria_fechamento (
  id                        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id                integer NOT NULL REFERENCES unidade (id),
  -- O dia de venda da sorveteria (o dia da loja, no fuso dela).
  dia                       date NOT NULL CONSTRAINT sorveteria_fechamento_dia_valido CHECK (dia >= date '2020-01-01'),
  versao                    integer NOT NULL CONSTRAINT sorveteria_fechamento_versao_valida CHECK (versao BETWEEN 1 AND 1000),
  -- De onde veio o número (a interface única de coleta, decisão 0046). Hoje só 'manual'.
  fonte                     text NOT NULL CONSTRAINT sorveteria_fechamento_fonte_valida CHECK (fonte IN ('manual', 'exportacao', 'api', 'email', 'xml')),
  -- Referência na fonte (nome do arquivo, número do relatório); nulo no lançamento à mão.
  referencia                text CONSTRAINT sorveteria_fechamento_referencia_valida CHECK (length(btrim(referencia)) BETWEEN 1 AND 200 AND referencia !~ '[[:cntrl:]]'),
  total_centavos            bigint NOT NULL CONSTRAINT sorveteria_fechamento_total_valido CHECK (total_centavos BETWEEN 0 AND 10000000000),
  atendimentos              integer NOT NULL CONSTRAINT sorveteria_fechamento_atendimentos_validos CHECK (atendimentos BETWEEN 0 AND 100000),
  dinheiro_centavos         bigint NOT NULL CONSTRAINT sorveteria_fechamento_dinheiro_valido CHECK (dinheiro_centavos BETWEEN 0 AND 10000000000),
  pix_centavos              bigint NOT NULL CONSTRAINT sorveteria_fechamento_pix_valido CHECK (pix_centavos BETWEEN 0 AND 10000000000),
  debito_centavos           bigint NOT NULL CONSTRAINT sorveteria_fechamento_debito_valido CHECK (debito_centavos BETWEEN 0 AND 10000000000),
  credito_centavos          bigint NOT NULL CONSTRAINT sorveteria_fechamento_credito_valido CHECK (credito_centavos BETWEEN 0 AND 10000000000),
  vale_refeicao_centavos    bigint NOT NULL CONSTRAINT sorveteria_fechamento_vale_refeicao_valido CHECK (vale_refeicao_centavos BETWEEN 0 AND 10000000000),
  vale_alimentacao_centavos bigint NOT NULL CONSTRAINT sorveteria_fechamento_vale_alimentacao_valido CHECK (vale_alimentacao_centavos BETWEEN 0 AND 10000000000),
  -- Peso vendido, se o fechamento da franquia mostrar (gramas inteiras; opcional).
  peso_gramas               integer CONSTRAINT sorveteria_fechamento_peso_valido CHECK (peso_gramas BETWEEN 0 AND 100000000),
  -- Assinatura dos números (sem autor nem fonte): o mesmo fechamento lançado de novo não vira versão nova.
  assinatura                text NOT NULL CONSTRAINT sorveteria_fechamento_assinatura_valida CHECK (assinatura ~ '^[0-9a-f]{64}$'),
  motivo                    text CONSTRAINT sorveteria_fechamento_motivo_valido CHECK (length(btrim(motivo)) BETWEEN 5 AND 300 AND motivo !~ '[[:cntrl:]]'),
  -- Quem lançou (no lançamento à mão é obrigatório; uma fonte automática pode não ter pessoa).
  por                       integer REFERENCES usuario (id),
  em                        timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- O lançamento do financeiro que esta versão gerou (nulo quando o dinheiro não mudou: só atendimentos ou peso).
  lancamento_id             bigint REFERENCES fin_lancamento (id),
  CONSTRAINT sorveteria_fechamento_um_por_versao UNIQUE (unidade_id, dia, versao),
  -- A soma das formas é o total: o mesmo dinheiro, sem sobra nem falta (confere a digitação).
  CONSTRAINT sorveteria_fechamento_soma CHECK (
    total_centavos = dinheiro_centavos + pix_centavos + debito_centavos + credito_centavos + vale_refeicao_centavos + vale_alimentacao_centavos
  ),
  CONSTRAINT sorveteria_fechamento_motivo CHECK ((versao = 1) = (motivo IS NULL)),
  CONSTRAINT sorveteria_fechamento_manual_tem_autor CHECK (fonte <> 'manual' OR por IS NOT NULL)
);
CREATE INDEX sorveteria_fechamento_dia ON sorveteria_fechamento (unidade_id, dia, versao DESC);

-- Versões em ordem, sem pular (a 2 só depois da 1), e o lançamento do financeiro tem de ser desta origem.
CREATE FUNCTION sorveteria_fechamento_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.versao > 1 AND NOT EXISTS (
    SELECT 1 FROM sorveteria_fechamento WHERE unidade_id = NEW.unidade_id AND dia = NEW.dia AND versao = NEW.versao - 1
  ) THEN
    RAISE EXCEPTION 'Versão do fechamento da sorveteria fora de ordem.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.lancamento_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM fin_lancamento f
    WHERE f.id = NEW.lancamento_id AND f.origem_tipo = 'sorveteria_dia' AND f.unidade_id = NEW.unidade_id
      AND f.origem_id = NEW.unidade_id::text || '-' || to_char(NEW.dia, 'YYYY-MM-DD')
  ) THEN
    RAISE EXCEPTION 'O lançamento do financeiro não é deste dia da sorveteria.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER sorveteria_fechamento_regra BEFORE INSERT ON sorveteria_fechamento FOR EACH ROW EXECUTE FUNCTION sorveteria_fechamento_regra();

-- Nada se apaga nem muda (RC-17): a correção é uma versão nova.
CREATE TRIGGER sorveteria_fechamento_imutavel BEFORE UPDATE OR DELETE ON sorveteria_fechamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER sorveteria_fechamento_sem_truncate BEFORE TRUNCATE ON sorveteria_fechamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
