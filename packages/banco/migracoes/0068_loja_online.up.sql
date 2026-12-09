-- 0068: loja online, parte 1 (E26, decisão 0051; RC-08). Só adiciona.
-- Nada aqui cria pedido, ticket, reserva ou baixa: o pedido online só entra no fluxo do RC-01 na E27, depois da
-- confirmação autenticada do provedor de pagamento.
--
-- loja_online_config: as regras da loja online de cada unidade. Nada se apaga nem muda (RC-17): cada mudança na
-- gestão é uma linha nova, com quem e quando; vale a última (maior id) da unidade. Sem linha: o padrão do código.
CREATE TABLE loja_online_config (
  id                          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id                  integer NOT NULL REFERENCES unidade (id),
  aceita_entrega              boolean NOT NULL,
  aceita_retirada             boolean NOT NULL,
  -- Dinheiro em centavos inteiros. Pedido mínimo sobre os produtos (sem a taxa); 0 = sem mínimo.
  pedido_minimo_centavos      integer NOT NULL CHECK (pedido_minimo_centavos BETWEEN 0 AND 1000000),
  -- Frete grátis quando os produtos passam deste valor; nulo = nunca.
  frete_gratis_acima_centavos integer CHECK (frete_gratis_acima_centavos IS NULL OR frete_gratis_acima_centavos BETWEEN 1 AND 1000000),
  -- Limite de pedidos online por faixa de horário (nulo = sem limite) e o tamanho da faixa.
  limite_por_faixa            integer CHECK (limite_por_faixa IS NULL OR limite_por_faixa BETWEEN 1 AND 500),
  faixa_minutos               smallint NOT NULL CHECK (faixa_minutos IN (15, 30, 60)),
  -- Minutos a mais na previsão que o cliente vê (cozinha cheia, chuva): o "prazo ajustável" do RC-08.
  prazo_extra_min             smallint NOT NULL CHECK (prazo_extra_min BETWEEN 0 AND 180),
  -- Pagamento online (E27) e pagar na entrega (hipótese da 0051): DESLIGADOS. O banco não aceita ligar; quem ligar
  -- precisa de uma migração nova, junto com a confirmação autenticada do provedor (regra inegociável).
  pagamento_online            boolean NOT NULL DEFAULT false CHECK (NOT pagamento_online),
  pagar_na_entrega            boolean NOT NULL DEFAULT false CHECK (NOT pagar_na_entrega),
  por                         integer NOT NULL REFERENCES usuario (id),
  em                          timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX loja_online_config_atual ON loja_online_config (unidade_id, id DESC);

CREATE TRIGGER loja_online_config_so_insercao BEFORE UPDATE OR DELETE ON loja_online_config
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_online_config_sem_truncate BEFORE TRUNCATE ON loja_online_config
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Área de entrega por bairro (hipótese da 0051: lista de bairros, sem CEP nem distância, sem serviço de fora).
-- loja_online_bairro é só a identidade; o nome, a taxa, o tempo de entrega e se está ativo ficam nas versões
-- (vale a última). Desativar é uma versão nova com ativo = false: nada se apaga.
CREATE TABLE loja_online_bairro (
  id          integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id  integer NOT NULL REFERENCES unidade (id),
  criado_por  integer NOT NULL REFERENCES usuario (id),
  criado_em   timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX loja_online_bairro_unidade ON loja_online_bairro (unidade_id, id);

CREATE TABLE loja_online_bairro_versao (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bairro_id       integer NOT NULL REFERENCES loja_online_bairro (id),
  nome            text NOT NULL CHECK (length(nome) BETWEEN 2 AND 60 AND nome !~ '[[:cntrl:]]' AND nome = btrim(nome)),
  -- Taxa de entrega em centavos (até R$ 500,00).
  taxa_centavos   integer NOT NULL CHECK (taxa_centavos BETWEEN 0 AND 50000),
  -- Tempo do motoboy até o bairro, somado à previsão da cozinha.
  minutos_entrega smallint NOT NULL CHECK (minutos_entrega BETWEEN 0 AND 180),
  ativo           boolean NOT NULL,
  por             integer NOT NULL REFERENCES usuario (id),
  em              timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX loja_online_bairro_versao_atual ON loja_online_bairro_versao (bairro_id, id DESC);

CREATE TRIGGER loja_online_bairro_so_insercao BEFORE UPDATE OR DELETE ON loja_online_bairro
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_online_bairro_sem_truncate BEFORE TRUNCATE ON loja_online_bairro
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_online_bairro_versao_so_insercao BEFORE UPDATE OR DELETE ON loja_online_bairro_versao
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER loja_online_bairro_versao_sem_truncate BEFORE TRUNCATE ON loja_online_bairro_versao
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Limite de pedidos por faixa: conta os pedidos do delivery desde o começo da faixa de agora.
-- Sem CONCURRENTLY: cada migração roda numa transação (migrar.ts) e o PostgreSQL não aceita CONCURRENTLY nela. As
-- gravações em pedido esperam a criação; a tabela é pequena hoje (decisão 0051 item 6).
CREATE INDEX pedido_delivery_aberto_em ON pedido (unidade_id, aberto_em) WHERE canal = 'delivery';
