-- E16 (RC-10 §7; decisão 0037): estimativa de tempo. Só adiciona e tudo só por inserção (RC-17): o que
-- vale é a última linha. Nada disto mexe no estoque nem nos tickets (RC-01).

-- Capacidade de cada tipo num turno (quantos itens ao mesmo tempo). Sem linha: vale a capacidade do
-- tipo (tipo_producao.capacidade). Capacidade nula: volta a valer a do tipo.
CREATE TABLE tipo_producao_capacidade_turno (
  id               integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tipo_producao_id integer NOT NULL REFERENCES tipo_producao (id),
  turno_id         integer NOT NULL REFERENCES turno (id),
  capacidade       smallint CHECK (capacidade BETWEEN 1 AND 50),
  por              integer NOT NULL REFERENCES usuario (id),
  em               timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX tipo_producao_capacidade_turno_ultima ON tipo_producao_capacidade_turno (tipo_producao_id, turno_id, id DESC);

-- Prioridade manual do pedido (tela Geral da cozinha; RC-10 §11 item 4): passa à frente na fila e na
-- estimativa. Vale a última linha do pedido (ligada ou não).
CREATE TABLE pedido_prioridade (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pedido_id  integer NOT NULL REFERENCES pedido (id),
  ligada     boolean NOT NULL,
  por        integer NOT NULL REFERENCES usuario (id),
  estacao_id integer REFERENCES estacao (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX pedido_prioridade_pedido ON pedido_prioridade (pedido_id, id DESC);

-- Ajustes da estimativa por unidade (hipóteses da decisão 0037; a casa muda pela tela). Vale a última.
CREATE TABLE estimativa_config (
  id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id    integer NOT NULL REFERENCES unidade (id),
  -- Conferência e elevador (cozinha) e embalagem (retirada), somados ao preparo.
  elevador_s    integer NOT NULL CHECK (elevador_s BETWEEN 0 AND 3600),
  embalagem_s   integer NOT NULL CHECK (embalagem_s BETWEEN 0 AND 3600),
  -- A previsão piorou mais que isso desde a última avisada: avisa o atendente.
  piora_s       integer NOT NULL CHECK (piora_s BETWEEN 60 AND 7200),
  -- A fila da cozinha ou da cafeteria passou disso: avisa o gerente.
  fila_alerta_s integer NOT NULL CHECK (fila_alerta_s BETWEEN 300 AND 14400),
  -- "Tudo junto": uma área pronta há mais que isso e a outra não: avisa o atendente.
  area_atraso_s integer NOT NULL CHECK (area_atraso_s BETWEEN 60 AND 3600),
  por           integer NOT NULL REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX estimativa_config_unidade ON estimativa_config (unidade_id, id DESC);

-- Tempo real medido de cada produto em cada unidade (do Iniciar ao Pronto, só itens de 1 unidade),
-- pelo lado seguro (o que a cozinha cumpre em 9 de cada 10 vezes). Geral (dia e turno nulos) ou por dia
-- da semana e turno. O worker recalcula e só grava o que mudou; vale a última linha de cada chave.
-- Segundos nulos: poucas medidas (vale o tempo do cadastro). Turno referenciado aqui (ou na capacidade
-- por turno) fica guardado: o sistema não apaga turnos.
CREATE TABLE produto_tempo_medido (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id integer NOT NULL REFERENCES unidade (id),
  produto_id integer NOT NULL REFERENCES produto (id),
  dia_semana smallint CHECK (dia_semana BETWEEN 0 AND 6),
  turno_id   integer REFERENCES turno (id),
  segundos   integer CHECK (segundos BETWEEN 20 AND 10800),
  amostras   integer NOT NULL CHECK (amostras >= 0),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT produto_tempo_medido_chave CHECK ((dia_semana IS NULL) = (turno_id IS NULL))
);
CREATE INDEX produto_tempo_medido_ultimo ON produto_tempo_medido (unidade_id, produto_id, dia_semana, turno_id, id DESC);
-- Quando o worker recalculou (para não recalcular a cada segundo).
CREATE TABLE produto_tempo_calculo (
  id       integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  gravados integer NOT NULL CHECK (gravados >= 0),
  em       timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- O que foi prometido para a rodada: no envio, e a cada piora avisada ao atendente. "Prometido x
-- realizado" compara a do envio com a hora em que ficou pronta.
CREATE TABLE rodada_estimativa (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rodada_id     integer NOT NULL REFERENCES pedido_rodada (id),
  motivo        text NOT NULL CHECK (motivo IN ('envio', 'piora')),
  -- Segundos até ficar pronto (pelo lado seguro), contados de `em`.
  pronto_s      integer NOT NULL CHECK (pronto_s BETWEEN 0 AND 86400),
  previsto_para timestamptz NOT NULL,
  faixa_de      smallint NOT NULL CHECK (faixa_de >= 0),
  faixa_ate     smallint NOT NULL CHECK (faixa_ate >= faixa_de),
  aviso_id      bigint REFERENCES aviso (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX rodada_estimativa_rodada ON rodada_estimativa (rodada_id, id DESC);
CREATE INDEX rodada_estimativa_em ON rodada_estimativa (em);
-- A do envio é uma só por rodada (worker repetido ou dois ao mesmo tempo não gravam duas).
CREATE UNIQUE INDEX rodada_estimativa_um_envio ON rodada_estimativa (rodada_id) WHERE motivo = 'envio';

-- Avisos da estimativa: fila longa (ao gerente, no máximo um a cada 30 min por unidade e área) e área
-- atrasada em "tudo junto" (ao atendente, uma vez por rodada).
CREATE TABLE estimativa_alerta (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id integer NOT NULL REFERENCES unidade (id),
  tipo       text NOT NULL CHECK (tipo IN ('fila_longa', 'area_atrasada')),
  area       text CHECK (area IN ('cozinha', 'cafeteria')),
  rodada_id  integer REFERENCES pedido_rodada (id),
  segundos   integer NOT NULL CHECK (segundos >= 0),
  aviso_id   bigint NOT NULL REFERENCES aviso (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT estimativa_alerta_alvo CHECK ((tipo = 'area_atrasada') = (rodada_id IS NOT NULL) AND (tipo = 'fila_longa') = (area IS NOT NULL))
);
CREATE INDEX estimativa_alerta_unidade ON estimativa_alerta (unidade_id, tipo, em DESC);
CREATE UNIQUE INDEX estimativa_alerta_um_por_rodada ON estimativa_alerta (rodada_id) WHERE tipo = 'area_atrasada';

-- O cálculo dos tempos medidos procura os Iniciar das últimas 8 semanas.
CREATE INDEX producao_item_evento_situacao_em ON producao_item_evento (situacao, em);

CREATE TRIGGER tipo_producao_capacidade_turno_imutavel BEFORE UPDATE OR DELETE ON tipo_producao_capacidade_turno FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER tipo_producao_capacidade_turno_sem_truncate BEFORE TRUNCATE ON tipo_producao_capacidade_turno FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_prioridade_imutavel BEFORE UPDATE OR DELETE ON pedido_prioridade FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_prioridade_sem_truncate BEFORE TRUNCATE ON pedido_prioridade FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estimativa_config_imutavel BEFORE UPDATE OR DELETE ON estimativa_config FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estimativa_config_sem_truncate BEFORE TRUNCATE ON estimativa_config FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_tempo_medido_imutavel BEFORE UPDATE OR DELETE ON produto_tempo_medido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_tempo_medido_sem_truncate BEFORE TRUNCATE ON produto_tempo_medido FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_tempo_calculo_imutavel BEFORE UPDATE OR DELETE ON produto_tempo_calculo FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER produto_tempo_calculo_sem_truncate BEFORE TRUNCATE ON produto_tempo_calculo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER rodada_estimativa_imutavel BEFORE UPDATE OR DELETE ON rodada_estimativa FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER rodada_estimativa_sem_truncate BEFORE TRUNCATE ON rodada_estimativa FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estimativa_alerta_imutavel BEFORE UPDATE OR DELETE ON estimativa_alerta FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estimativa_alerta_sem_truncate BEFORE TRUNCATE ON estimativa_alerta FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
