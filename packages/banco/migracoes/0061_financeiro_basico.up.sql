-- 0061: financeiro básico (E21 parte 1; RC-15 critérios 2 e 5; RC-13 §3a; decisão 0044). Só adiciona.
--
-- 1. Lançamentos vindos do fechamento do caixa, sem digitação. Quando o fechamento fica conferido (evento
--    `caixa.fechamento_conferido` da outbox, decisão 0039), o worker grava um lançamento com as linhas por dia de
--    competência, tipo, forma de pagamento, bandeira e canal. Cada lançamento tem uma ORIGEM (o fechamento; depois,
--    o dia da sorveteria) e uma VERSÃO: a versão 1 é o original; correção da origem vira uma versão nova só com a
--    diferença (compensação). Nada se apaga nem muda (RC-17): só inserção. A chave única (origem, versão) garante um
--    lançamento só por origem e versão, também com dois workers ao mesmo tempo.
-- 2. Aviso ao gerente quando a conta do funcionário passa de um valor (RC-13 §3a): o limite (histórico, vale a
--    última linha; sem linha, R$ 200,00) e cada aviso dado (uma vez por funcionário até a próxima quitação).

CREATE TABLE fin_lancamento (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  -- De onde veio: o fechamento do caixa (origem_id = id da caixa_sessao) ou o dia da sorveteria (outra parte da E21).
  origem_tipo text NOT NULL CHECK (origem_tipo IN ('caixa_fechamento', 'sorveteria_dia')),
  origem_id   text NOT NULL CHECK (origem_id ~ '^[0-9A-Za-z_-]{1,60}$'),
  versao      integer NOT NULL CHECK (versao BETWEEN 1 AND 1000),
  -- A versão 1 é o original; as outras, compensações (só a diferença do que já estava lançado).
  natureza    text NOT NULL CHECK (natureza IN ('original', 'compensacao')),
  -- O evento da outbox que deu origem (quando veio do worker).
  evento_id   bigint REFERENCES outbox_evento (id),
  motivo      text CHECK (length(btrim(motivo)) BETWEEN 3 AND 300 AND motivo !~ '[[:cntrl:]]'),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT fin_lancamento_um_por_versao UNIQUE (origem_tipo, origem_id, versao),
  CONSTRAINT fin_lancamento_natureza CHECK ((versao = 1) = (natureza = 'original')),
  CONSTRAINT fin_lancamento_motivo CHECK (natureza = 'original' OR motivo IS NOT NULL)
);
CREATE INDEX fin_lancamento_unidade ON fin_lancamento (unidade_id, id);

CREATE TABLE fin_lancamento_linha (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lancamento_id  bigint NOT NULL REFERENCES fin_lancamento (id),
  -- Dia de competência (o dia da loja, no fuso dela) em que o dinheiro entrou ou saiu.
  competencia    date NOT NULL CHECK (competencia >= date '2020-01-01'),
  -- venda e estorno_venda: pagamentos de pedidos (o estorno no dia e no caixa em que foi feito, com valor negativo);
  -- quitacao_funcionario e estorno_quitacao: o funcionário pagando a conta dele; diferenca_caixa: sobra (+) ou falta (-)
  -- do dinheiro contado no fechamento.
  tipo           text NOT NULL CHECK (tipo IN ('venda', 'estorno_venda', 'quitacao_funcionario', 'estorno_quitacao', 'diferenca_caixa')),
  forma          text NOT NULL CHECK (forma IN ('dinheiro', 'pix', 'debito', 'credito', 'vale_refeicao', 'vale_alimentacao', 'conta_funcionario')),
  bandeira       text CHECK (length(btrim(bandeira)) BETWEEN 2 AND 30 AND bandeira !~ '[[:cntrl:]]'),
  canal          text CHECK (canal IN ('mesa', 'balcao', 'retirada', 'delivery', 'sorveteria')),
  -- Quantos pagamentos (na compensação, a diferença: pode ser negativa).
  quantidade     integer NOT NULL CHECK (quantidade BETWEEN -1000000 AND 1000000),
  valor_centavos bigint NOT NULL CHECK (valor_centavos BETWEEN -100000000000 AND 100000000000),
  CONSTRAINT fin_lancamento_linha_canal CHECK ((tipo IN ('venda', 'estorno_venda')) = (canal IS NOT NULL)),
  CONSTRAINT fin_lancamento_linha_diferenca CHECK (tipo <> 'diferenca_caixa' OR (forma = 'dinheiro' AND bandeira IS NULL)),
  CONSTRAINT fin_lancamento_linha_nao_vazia CHECK (quantidade <> 0 OR valor_centavos <> 0)
);
CREATE INDEX fin_lancamento_linha_lancamento ON fin_lancamento_linha (lancamento_id);
CREATE INDEX fin_lancamento_linha_competencia ON fin_lancamento_linha (competencia, lancamento_id);

-- O lançamento do fechamento só nasce depois da conferência (pelo sistema ou pelo gerente): o banco confere.
CREATE FUNCTION fin_lancamento_regra() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.origem_tipo = 'caixa_fechamento' THEN
    IF NEW.origem_id !~ '^[0-9]{1,10}$' OR NOT EXISTS (
      SELECT 1 FROM caixa_sessao s JOIN caixa_conferencia c ON c.sessao_id = s.id
      WHERE s.id = NEW.origem_id::bigint AND s.unidade_id = NEW.unidade_id
    ) THEN
      RAISE EXCEPTION 'O fechamento ainda não foi conferido: não entra no financeiro.' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  -- Versões em ordem, sem pular (a 2 só depois da 1).
  IF NEW.versao > 1 AND NOT EXISTS (
    SELECT 1 FROM fin_lancamento WHERE origem_tipo = NEW.origem_tipo AND origem_id = NEW.origem_id AND versao = NEW.versao - 1
  ) THEN
    RAISE EXCEPTION 'Versão do lançamento fora de ordem.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER fin_lancamento_regra BEFORE INSERT ON fin_lancamento FOR EACH ROW EXECUTE FUNCTION fin_lancamento_regra();

-- Nada se apaga nem muda (RC-17; RC-15: "nada é apagado, só estornado").
CREATE TRIGGER fin_lancamento_imutavel BEFORE UPDATE OR DELETE ON fin_lancamento FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_lancamento_sem_truncate BEFORE TRUNCATE ON fin_lancamento FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_lancamento_linha_imutavel BEFORE UPDATE OR DELETE ON fin_lancamento_linha FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER fin_lancamento_linha_sem_truncate BEFORE TRUNCATE ON fin_lancamento_linha FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O worker procura os fechamentos conferidos ainda sem lançamento pela outbox (tipo e data, índice da 0032).

-- Limite do aviso da conta do funcionário (RC-13 §3a: "o gerente recebe aviso acima de um valor que ele define").
-- Histórico: vale a última linha. Sem linha, R$ 200,00 (hipótese da decisão 0044).
CREATE TABLE funcionario_conta_aviso_config (
  id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  limite_centavos integer NOT NULL CHECK (limite_centavos BETWEEN 100 AND 100000000),
  por            integer NOT NULL REFERENCES usuario (id),
  em             timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER funcionario_conta_aviso_config_imutavel BEFORE UPDATE OR DELETE ON funcionario_conta_aviso_config FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER funcionario_conta_aviso_config_sem_truncate BEFORE TRUNCATE ON funcionario_conta_aviso_config FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Cada aviso dado: uma vez por funcionário até a próxima quitação (desde_quitacao_id = a última quitação que havia
-- quando o aviso saiu; 0 = nenhuma). A chave primária garante um só, também com dois workers.
CREATE TABLE funcionario_conta_aviso (
  funcionario_id    integer NOT NULL REFERENCES usuario (id),
  desde_quitacao_id integer NOT NULL CHECK (desde_quitacao_id >= 0),
  saldo_centavos    bigint NOT NULL,
  limite_centavos   integer NOT NULL,
  aviso_id          bigint,
  em                timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (funcionario_id, desde_quitacao_id)
);
CREATE TRIGGER funcionario_conta_aviso_imutavel BEFORE UPDATE OR DELETE ON funcionario_conta_aviso FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER funcionario_conta_aviso_sem_truncate BEFORE TRUNCATE ON funcionario_conta_aviso FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
