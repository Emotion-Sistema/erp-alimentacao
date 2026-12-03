-- 0035: reserva de estoque (E11 parte 4; RC-01 "L = F - B - R"; decisão 0031). Só adiciona.
-- Pedido que ainda espera confirmação (pagamento online, E26) segura o que vai consumir por um prazo.
-- Reservado (R) não é estoque separado: o saldo físico não muda. Livre para venda = físico livre
-- (em uso + guardado, sem bloqueado nem vencido) menos o reservado ativo. Uma reserva é ativa enquanto
-- não terminou e o prazo não passou (o prazo vence sozinho, sem precisar do worker).
-- Na liberação para produção a reserva da própria rodada vira consumo ("convertida"), na mesma
-- transação da baixa: o livre para venda não cai de novo.

CREATE TABLE estoque_reserva (
  id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  rodada_id  integer NOT NULL REFERENCES pedido_rodada (id),
  expira_em  timestamptz NOT NULL,
  por        integer NOT NULL REFERENCES usuario (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (expira_em > em AND expira_em <= em + interval '2 hours')
);
CREATE INDEX estoque_reserva_rodada ON estoque_reserva (rodada_id);
CREATE INDEX estoque_reserva_expira ON estoque_reserva (expira_em);

-- O que cada reserva segura, por item do estoque e área (na unidade do estoque).
CREATE TABLE estoque_reserva_linha (
  reserva_id integer NOT NULL REFERENCES estoque_reserva (id),
  item_id    integer NOT NULL REFERENCES estoque_item (id),
  area       text NOT NULL CHECK (area IN ('cozinha', 'bebidas_salao', 'cafeteria', 'sorvete')),
  quantidade numeric(16, 4) NOT NULL CHECK (quantidade > 0),
  PRIMARY KEY (reserva_id, item_id, area)
);
CREATE INDEX estoque_reserva_linha_item ON estoque_reserva_linha (item_id, area);

-- Fim da reserva: convertida (virou baixa no envio), solta (desistiu, mudou a rodada) ou expirada
-- (registro do worker; o prazo já valia antes). Uma vez só.
CREATE TABLE estoque_reserva_fim (
  reserva_id integer PRIMARY KEY REFERENCES estoque_reserva (id),
  situacao   text NOT NULL CHECK (situacao IN ('convertida', 'solta', 'expirada')),
  por        integer REFERENCES usuario (id),
  movimento_id bigint REFERENCES estoque_movimento (id),
  em         timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((situacao = 'expirada') = (por IS NULL)),
  CHECK (movimento_id IS NULL OR situacao = 'convertida')
);

-- Rodada enviada não reserva (já baixou).
CREATE FUNCTION estoque_reserva_confere() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_rodada WHERE id = NEW.rodada_id AND estado = 'enviada') THEN
    RAISE EXCEPTION 'Rodada já enviada não reserva.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER estoque_reserva_confere BEFORE INSERT ON estoque_reserva FOR EACH ROW EXECUTE FUNCTION estoque_reserva_confere();

-- Nada se apaga nem muda (RC-17).
CREATE TRIGGER estoque_reserva_imutavel BEFORE UPDATE OR DELETE ON estoque_reserva FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_reserva_linha_imutavel BEFORE UPDATE OR DELETE ON estoque_reserva_linha FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_reserva_fim_imutavel BEFORE UPDATE OR DELETE ON estoque_reserva_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_reserva_sem_truncate BEFORE TRUNCATE ON estoque_reserva FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_reserva_linha_sem_truncate BEFORE TRUNCATE ON estoque_reserva_linha FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER estoque_reserva_fim_sem_truncate BEFORE TRUNCATE ON estoque_reserva_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
