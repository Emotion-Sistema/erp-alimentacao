-- 0180: base do financeiro completo (E30 PR 1; RC-15; decisão 0079). Só adiciona.
--
-- 1. Contas onde o dinheiro fica (H9 da E30, ajustada pelas respostas R1, R7 e R9): conta no banco ou de pagamento (Itaú,
--    Unicred, Mercado Pago), cartão de crédito da empresa (a fatura vira conta a pagar, R9) e o cofre da loja (um por
--    loja). O tipo nunca muda; o nome, a instituição, os dias do cartão e o "ativa" mudam com autor e hora (e a auditoria
--    guarda o antes e o depois). Conta nunca se apaga: só se desativa.
-- 2. Saldo inicial de cada conta (R7: "deixe manual"): um lançamento manual com data, valor em centavos, motivo, autor e
--    hora. Só inserção: corrigir é lançar outro (vale o último); o anterior fica no histórico.
-- 3. Plano de contas gerencial em dois níveis (H1): grupos e categorias. A categoria nunca se apaga, só se desativa; o
--    grupo e o tipo (receita, custo, despesa, investimento, sócios) nunca mudam. As que o sistema vai usar sozinho nos
--    próximos PRs (juros, taxas de cartão, motoboys, aporte, retirada...) têm uma chave fixa e não se desativam.
--    O plano é da empresa (como o cadastro de fornecedores, E07); as contas são da loja.

-- ---------------------------------------------------------------- contas

CREATE TABLE fin_conta (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id      integer NOT NULL REFERENCES unidade (id),
  -- banco: conta corrente ou de pagamento (Itaú, Unicred, Mercado Pago); cartao_credito: cartão de crédito da empresa;
  -- cofre: o dinheiro guardado na loja (decisões 0042 e 0069).
  tipo            text NOT NULL CHECK (tipo IN ('banco', 'cartao_credito', 'cofre')),
  nome            text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 60 AND nome !~ '[[:cntrl:]]'),
  instituicao     text CHECK (length(btrim(instituicao)) BETWEEN 2 AND 60 AND instituicao !~ '[[:cntrl:]]'),
  -- Só no cartão de crédito, e opcionais até o responsável dizer (P3 do plano): o dia em que a fatura fecha e o dia em que vence.
  dia_fechamento  smallint CHECK (dia_fechamento BETWEEN 1 AND 31),
  dia_vencimento  smallint CHECK (dia_vencimento BETWEEN 1 AND 31),
  ativa           boolean NOT NULL DEFAULT true,
  criado_por      integer NOT NULL REFERENCES usuario (id),
  criado_em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_por  integer NOT NULL REFERENCES usuario (id),
  atualizado_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_conta_dias_so_no_cartao CHECK (tipo = 'cartao_credito' OR (dia_fechamento IS NULL AND dia_vencimento IS NULL)),
  CONSTRAINT fin_conta_cofre_sem_instituicao CHECK (tipo <> 'cofre' OR instituicao IS NULL)
);
-- Nome único na loja, ativa ou não (a desativada se reativa; não se cadastra de novo).
CREATE UNIQUE INDEX fin_conta_nome ON fin_conta (unidade_id, lower(btrim(nome)));
-- Um cofre por loja.
CREATE UNIQUE INDEX fin_conta_um_cofre ON fin_conta (unidade_id) WHERE tipo = 'cofre';

-- O tipo, a loja e quem criou nunca mudam; a hora da mudança é a do banco. Nada se apaga (RC-17).
CREATE FUNCTION fin_conta_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.unidade_id <> OLD.unidade_id OR NEW.tipo <> OLD.tipo
     OR NEW.criado_por <> OLD.criado_por OR NEW.criado_em <> OLD.criado_em THEN
    RAISE EXCEPTION 'O tipo, a loja e quem criou a conta não mudam.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.atualizado_em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_regra BEFORE UPDATE ON fin_conta FOR EACH ROW EXECUTE FUNCTION fin_conta_regra();
CREATE TRIGGER fin_conta_sem_apagar BEFORE DELETE ON fin_conta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_sem_truncate BEFORE TRUNCATE ON fin_conta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Saldo inicial: só inserção; vale o último de cada conta (maior id).
CREATE TABLE fin_conta_saldo_inicial (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id        integer NOT NULL REFERENCES fin_conta (id),
  -- O dia em que o saldo valia (no fim do dia).
  data            date NOT NULL CHECK (data >= date '2020-01-01'),
  -- Pode ser negativo (conta no limite, fatura do cartão em aberto).
  valor_centavos  bigint NOT NULL CHECK (valor_centavos BETWEEN -100000000000 AND 100000000000),
  motivo          text NOT NULL CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  por             integer NOT NULL REFERENCES usuario (id),
  em              timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX fin_conta_saldo_inicial_conta ON fin_conta_saldo_inicial (conta_id, id);
CREATE TRIGGER fin_conta_saldo_inicial_imutavel BEFORE UPDATE OR DELETE ON fin_conta_saldo_inicial FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_conta_saldo_inicial_sem_truncate BEFORE TRUNCATE ON fin_conta_saldo_inicial FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O saldo inicial só entra em conta ativa.
CREATE FUNCTION fin_conta_saldo_inicial_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM fin_conta WHERE id = NEW.conta_id AND ativa) THEN
    RAISE EXCEPTION 'A conta está desativada: reative antes de lançar o saldo inicial.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_conta_saldo_inicial_regra BEFORE INSERT ON fin_conta_saldo_inicial FOR EACH ROW EXECUTE FUNCTION fin_conta_saldo_inicial_regra();

-- ---------------------------------------------------------------- plano de contas

CREATE TABLE fin_categoria (
  id              integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- NULL = grupo (primeiro nível); preenchido = categoria dentro do grupo (segundo nível). Nunca um terceiro nível.
  pai_id          integer REFERENCES fin_categoria (id),
  -- O tipo vem do grupo e diz onde a linha entra no resultado do mês (PR 18). Sócios ficam fora do resultado da operação (H19).
  tipo            text NOT NULL CHECK (tipo IN ('receita', 'custo', 'despesa', 'investimento', 'socios')),
  nome            text NOT NULL CHECK (length(btrim(nome)) BETWEEN 2 AND 60 AND nome !~ '[[:cntrl:]]'),
  -- A chave estável das que vieram com o sistema (o nome pode mudar; a chave, não).
  chave           text UNIQUE CHECK (chave ~ '^[a-z]+(\.[a-z_]+)?$'),
  -- Usada pelo sistema sozinho nos próximos PRs: não se desativa (o nome pode mudar).
  fixa            boolean NOT NULL DEFAULT false,
  ordem           integer NOT NULL CHECK (ordem BETWEEN 1 AND 100000),
  ativa           boolean NOT NULL DEFAULT true,
  -- NULL só nas que vieram com o sistema (esta migração).
  criado_por      integer REFERENCES usuario (id),
  criado_em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  atualizado_por  integer REFERENCES usuario (id),
  atualizado_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_categoria_fixa_tem_chave CHECK (NOT fixa OR chave IS NOT NULL),
  CONSTRAINT fin_categoria_sem_si_mesma CHECK (pai_id IS NULL OR pai_id <> id)
);
-- Nome único dentro do grupo (e entre os grupos), ativa ou não.
CREATE UNIQUE INDEX fin_categoria_nome ON fin_categoria (coalesce(pai_id, 0), lower(btrim(nome)));
CREATE INDEX fin_categoria_pai ON fin_categoria (pai_id, ordem);

-- As regras do plano, no banco (a tela e o domínio conferem antes, com a mesma trava):
-- dois níveis só; a categoria tem o tipo do grupo; grupo desativado não recebe categoria ativa; grupo com categoria ativa
-- não se desativa; a fixa não se desativa; grupo, tipo, chave, "fixa" e quem criou nunca mudam. Uma trava só para o plano:
-- duas mudanças ao mesmo tempo (desativar o grupo e reativar uma categoria dele) entram uma depois da outra.
CREATE FUNCTION fin_categoria_regra() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  grupo fin_categoria;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('fin_categoria'));
  IF TG_OP = 'UPDATE' THEN
    IF NEW.id <> OLD.id OR NEW.pai_id IS DISTINCT FROM OLD.pai_id OR NEW.tipo <> OLD.tipo OR NEW.chave IS DISTINCT FROM OLD.chave
       OR NEW.fixa <> OLD.fixa OR NEW.criado_por IS DISTINCT FROM OLD.criado_por OR NEW.criado_em <> OLD.criado_em THEN
      RAISE EXCEPTION 'O grupo, o tipo e a chave da categoria não mudam.' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.ativa AND NOT NEW.ativa THEN
      IF NEW.fixa THEN
        RAISE EXCEPTION 'Esta categoria é usada pelo sistema: não se desativa.' USING ERRCODE = 'check_violation';
      END IF;
      IF NEW.pai_id IS NULL AND EXISTS (SELECT 1 FROM fin_categoria WHERE pai_id = NEW.id AND ativa) THEN
        RAISE EXCEPTION 'O grupo tem categorias ativas: desative-as antes.' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
    NEW.atualizado_em := clock_timestamp();
  END IF;
  IF NEW.pai_id IS NOT NULL AND (TG_OP = 'INSERT' OR (NEW.ativa AND NOT OLD.ativa)) THEN
    SELECT * INTO grupo FROM fin_categoria WHERE id = NEW.pai_id;
    IF grupo.pai_id IS NOT NULL THEN
      RAISE EXCEPTION 'O plano tem só dois níveis: grupo e categoria.' USING ERRCODE = 'check_violation';
    END IF;
    IF grupo.tipo <> NEW.tipo THEN
      RAISE EXCEPTION 'A categoria tem o tipo do grupo.' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.ativa AND NOT grupo.ativa THEN
      RAISE EXCEPTION 'O grupo está desativado: reative o grupo antes.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_categoria_regra BEFORE INSERT OR UPDATE ON fin_categoria FOR EACH ROW EXECUTE FUNCTION fin_categoria_regra();
CREATE TRIGGER fin_categoria_sem_apagar BEFORE DELETE ON fin_categoria FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_categoria_sem_truncate BEFORE TRUNCATE ON fin_categoria FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O plano inicial (H1 da E30). Os sócios e o financeiro mudam os nomes, criam e desativam depois; se o contador mandar o
-- plano dele (pergunta C1), ajustamos os nomes. "fixa" = o sistema vai usar sozinho num próximo PR.
-- Ida depois de uma volta (só em desenvolvimento): o plano, as contas e os saldos voltam do arquivo, com os mesmos números,
-- no lugar do plano inicial (nada se perde; o arquivo continua). Sem arquivo, o plano inicial.
DO $$
BEGIN
  IF to_regclass('fin_categoria_arquivo_0180') IS NOT NULL THEN
    EXECUTE 'INSERT INTO fin_categoria (id, pai_id, tipo, nome, chave, fixa, ordem, ativa, criado_por, criado_em, atualizado_por, atualizado_em)
      OVERRIDING SYSTEM VALUE
      SELECT id, pai_id, tipo, nome, chave, fixa, ordem, ativa, criado_por, criado_em, atualizado_por, atualizado_em
      FROM fin_categoria_arquivo_0180 ORDER BY pai_id IS NOT NULL, id';
    EXECUTE 'INSERT INTO fin_conta (id, unidade_id, tipo, nome, instituicao, dia_fechamento, dia_vencimento, ativa, criado_por, criado_em, atualizado_por, atualizado_em)
      OVERRIDING SYSTEM VALUE
      SELECT id, unidade_id, tipo, nome, instituicao, dia_fechamento, dia_vencimento, ativa, criado_por, criado_em, atualizado_por, atualizado_em
      FROM fin_conta_arquivo_0180 ORDER BY id';
    -- O saldo de uma conta desativada depois volta também (a regra "só em conta ativa" vale para o lançamento novo).
    ALTER TABLE fin_conta_saldo_inicial DISABLE TRIGGER fin_conta_saldo_inicial_regra;
    EXECUTE 'INSERT INTO fin_conta_saldo_inicial (id, conta_id, data, valor_centavos, motivo, por, em) OVERRIDING SYSTEM VALUE
      SELECT id, conta_id, data, valor_centavos, motivo, por, em FROM fin_conta_saldo_inicial_arquivo_0180 ORDER BY id';
    ALTER TABLE fin_conta_saldo_inicial ENABLE TRIGGER fin_conta_saldo_inicial_regra;
    PERFORM setval(pg_get_serial_sequence('fin_categoria', 'id'), max(id)) FROM fin_categoria HAVING count(*) > 0;
    PERFORM setval(pg_get_serial_sequence('fin_conta', 'id'), max(id)) FROM fin_conta HAVING count(*) > 0;
    PERFORM setval(pg_get_serial_sequence('fin_conta_saldo_inicial', 'id'), max(id)) FROM fin_conta_saldo_inicial HAVING count(*) > 0;
  END IF;
END $$;

WITH grupos (chave, tipo, nome, ordem) AS (
  VALUES
    ('receitas', 'receita', 'Receitas', 10),
    ('custo', 'custo', 'Custo das vendas', 20),
    ('pessoal', 'despesa', 'Pessoal', 30),
    ('ocupacao', 'despesa', 'Ocupação', 40),
    ('taxas', 'despesa', 'Taxas e tarifas', 50),
    ('manutencao', 'despesa', 'Manutenção e materiais', 60),
    ('marketing', 'despesa', 'Marketing', 70),
    ('servicos', 'despesa', 'Serviços', 80),
    ('impostos', 'despesa', 'Impostos', 90),
    ('financeiras', 'despesa', 'Financeiras', 100),
    ('investimentos', 'investimento', 'Investimentos', 110),
    ('socios', 'socios', 'Sócios', 120)
)
INSERT INTO fin_categoria (pai_id, tipo, nome, chave, fixa, ordem)
SELECT NULL, tipo, nome, chave, false, ordem FROM grupos WHERE to_regclass('fin_categoria_arquivo_0180') IS NULL ORDER BY ordem;

WITH categorias (grupo, chave, nome, fixa, ordem) AS (
  VALUES
    ('receitas', 'receitas.vendas_casa', 'Vendas da casa', true, 1),
    ('receitas', 'receitas.delivery', 'Delivery', true, 2),
    ('receitas', 'receitas.convenio', 'Convênio', true, 3),
    ('receitas', 'receitas.sorveteria', 'Sorveteria', true, 4),
    ('receitas', 'receitas.outras', 'Outras receitas', false, 5),
    ('custo', 'custo.comida', 'Comida e ingredientes', true, 1),
    ('custo', 'custo.bebidas', 'Bebidas', false, 2),
    ('custo', 'custo.embalagens', 'Embalagens e descartáveis', false, 3),
    ('pessoal', 'pessoal.salarios', 'Salários', false, 1),
    ('pessoal', 'pessoal.encargos', 'Encargos', false, 2),
    ('pessoal', 'pessoal.beneficios', 'Benefícios', false, 3),
    ('ocupacao', 'ocupacao.aluguel', 'Aluguel', false, 1),
    ('ocupacao', 'ocupacao.condominio', 'Condomínio', false, 2),
    ('ocupacao', 'ocupacao.iptu', 'IPTU', false, 3),
    ('ocupacao', 'ocupacao.energia', 'Energia', false, 4),
    ('ocupacao', 'ocupacao.agua', 'Água', false, 5),
    ('ocupacao', 'ocupacao.gas', 'Gás', false, 6),
    ('ocupacao', 'ocupacao.internet', 'Internet e telefone', false, 7),
    ('taxas', 'taxas.cartao', 'Taxas de cartão', true, 1),
    ('taxas', 'taxas.bancarias', 'Tarifas bancárias', false, 2),
    ('taxas', 'taxas.motoboys', 'Motoboys', true, 3),
    ('manutencao', 'manutencao.manutencao', 'Manutenção', false, 1),
    ('manutencao', 'manutencao.utensilios', 'Utensílios', false, 2),
    ('manutencao', 'manutencao.limpeza', 'Limpeza', false, 3),
    ('manutencao', 'manutencao.materiais', 'Materiais', true, 4),
    ('marketing', 'marketing.divulgacao', 'Divulgação', false, 1),
    ('servicos', 'servicos.contabilidade', 'Contabilidade', false, 1),
    ('servicos', 'servicos.sistemas', 'Sistemas', false, 2),
    ('servicos', 'servicos.outros', 'Outros serviços', false, 3),
    ('impostos', 'impostos.guias', 'Guias de impostos', true, 1),
    ('financeiras', 'financeiras.juros', 'Juros', true, 1),
    ('financeiras', 'financeiras.multas', 'Multas', true, 2),
    ('financeiras', 'financeiras.descontos', 'Descontos obtidos', true, 3),
    ('investimentos', 'investimentos.equipamentos', 'Equipamentos', false, 1),
    ('socios', 'socios.pro_labore', 'Pró-labore', true, 1),
    ('socios', 'socios.retiradas', 'Retiradas', true, 2),
    ('socios', 'socios.aportes', 'Aportes', true, 3)
)
INSERT INTO fin_categoria (pai_id, tipo, nome, chave, fixa, ordem)
SELECT g.id, g.tipo, c.nome, c.chave, c.fixa, c.ordem
FROM categorias c JOIN fin_categoria g ON g.chave = c.grupo AND g.pai_id IS NULL
WHERE to_regclass('fin_categoria_arquivo_0180') IS NULL
ORDER BY g.ordem, c.ordem;
