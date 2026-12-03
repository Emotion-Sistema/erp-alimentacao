-- 0033: venda sem saldo liberada na hora (E11 parte 3; RC-01 "loja física aceita autorização";
-- decisões 0006 e 0031 item 7). Só adiciona.
-- Quando falta insumo, o supervisor ou o gerente geral (cargo vigente na unidade do pedido)
-- digita a própria senha no aparelho de quem lança; a rodada vai para a produção, o estoque baixa o
-- que há e o que faltou fica no movimento (estoque_movimento_item.faltou, aparece na contagem).
-- Aqui fica quem liberou e o que faltou. Uma linha por rodada; nada muda depois.
CREATE TABLE pedido_rodada_liberacao (
  rodada_id      integer PRIMARY KEY REFERENCES pedido_rodada (id),
  autorizado_por integer NOT NULL REFERENCES usuario (id),
  -- Cargo com que liberou (o cargo da pessoa pode mudar depois).
  cargo          text NOT NULL CHECK (cargo IN ('supervisor', 'gerente_geral')),
  em             timestamptz NOT NULL DEFAULT clock_timestamp(),
  faltas         jsonb NOT NULL CHECK (jsonb_typeof(faltas) = 'array' AND jsonb_array_length(faltas) > 0)
);
CREATE TRIGGER pedido_rodada_liberacao_imutavel BEFORE UPDATE OR DELETE ON pedido_rodada_liberacao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_rodada_liberacao_sem_truncate BEFORE TRUNCATE ON pedido_rodada_liberacao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
-- Só no envio: depois que a rodada foi enviada, ninguém acrescenta liberação.
CREATE FUNCTION pedido_liberacao_so_no_envio() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pedido_rodada WHERE id = NEW.rodada_id AND estado <> 'enviada' FOR SHARE) THEN
    RAISE EXCEPTION 'A rodada já foi enviada: nada novo entra nela.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pedido_rodada_liberacao_so_no_envio BEFORE INSERT ON pedido_rodada_liberacao FOR EACH ROW EXECUTE FUNCTION pedido_liberacao_so_no_envio();
