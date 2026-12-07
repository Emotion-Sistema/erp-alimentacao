-- 0058: "Dar ciência" nos alertas de dinheiro sem ação no sistema (decisão 0042, parte 3; decisão do
-- coordenador de 07/12/2026, hipótese reversível). Só adiciona.
-- Diferença achada na recontagem de um envelope (caixa.envelope), na contagem surpresa (caixa.surpresa) e os
-- padrões do vigia do caixa (caixa.diferenca_repetida, caixa.estorno_rapido, caixa.muitos_descontos): quem tem
-- caixa.conferir dá ciência com uma justificativa. Uma ciência por alerta, para todos que o recebem (como a
-- conferência do fechamento). Nada muda nem se apaga (RC-17); a auditoria também registra.
CREATE TABLE aviso_ciencia (
  aviso_id      bigint PRIMARY KEY REFERENCES aviso (id),
  por           integer NOT NULL REFERENCES usuario (id),
  justificativa text NOT NULL CHECK (char_length(btrim(justificativa)) BETWEEN 10 AND 500 AND justificativa !~ '[[:cntrl:]]'),
  em            timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER aviso_ciencia_so_insercao
  BEFORE UPDATE OR DELETE ON aviso_ciencia
  FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER aviso_ciencia_sem_truncate
  BEFORE TRUNCATE ON aviso_ciencia
  FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
