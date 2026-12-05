-- E18 parte 1 (RC-13 §5; decisão 0039): conferência do fechamento do caixa. Só adiciona; tudo só por
-- inserção (RC-17). Dinheiro sempre em centavos inteiros.

-- Tolerância da diferença no fechamento (hipótese: R$ 2,00, pergunta 19 do roteiro). Até ela, o sistema
-- confere sozinho; acima, o fechamento espera o gerente e o alerta vai para gerente, dono e administrador.
ALTER TABLE caixa_config
  ADD COLUMN tolerancia_centavos integer NOT NULL DEFAULT 200 CHECK (tolerancia_centavos BETWEEN 0 AND 100000);

-- Apuração gravada no mesmo instante do fechamento: o dinheiro que o sistema esperava na gaveta e a
-- diferença (contado - esperado). O operador nunca vê esta tabela.
CREATE TABLE caixa_apuracao (
  sessao_id           integer PRIMARY KEY REFERENCES caixa_fechamento (sessao_id),
  esperado_centavos   integer NOT NULL CHECK (esperado_centavos BETWEEN -100000000 AND 300000000),
  diferenca_centavos  integer NOT NULL CHECK (diferenca_centavos BETWEEN -300000000 AND 300000000),
  tolerancia_centavos integer NOT NULL CHECK (tolerancia_centavos BETWEEN 0 AND 100000),
  em                  timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER caixa_apuracao_imutavel BEFORE UPDATE OR DELETE ON caixa_apuracao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_apuracao_sem_truncate BEFORE TRUNCATE ON caixa_apuracao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Fechamentos de antes desta etapa: apurados agora, com a mesma conta do sistema.
INSERT INTO caixa_apuracao (sessao_id, esperado_centavos, diferenca_centavos, tolerancia_centavos)
SELECT f.sessao_id, e.esperado, f.contado_centavos - e.esperado, 200
FROM caixa_fechamento f
JOIN caixa_sessao s ON s.id = f.sessao_id
CROSS JOIN LATERAL (SELECT (s.fundo_centavos
  + coalesce((SELECT sum(CASE m.tipo WHEN 'suprimento' THEN m.valor_centavos ELSE -m.valor_centavos END) FROM caixa_movimento m WHERE m.sessao_id = s.id), 0)
  + coalesce((SELECT sum(p.valor_centavos) FROM pedido_pagamento p WHERE p.sessao_id = s.id AND p.forma = 'dinheiro'), 0)
  - coalesce((SELECT sum(p.valor_centavos) FROM pedido_pagamento_estorno x JOIN pedido_pagamento p ON p.id = x.pagamento_id
              WHERE x.sessao_id = s.id AND p.forma = 'dinheiro'), 0)
  + coalesce((SELECT sum(q.valor_centavos) FROM funcionario_conta_quitacao q WHERE q.sessao_id = s.id AND q.forma = 'dinheiro'), 0)
  )::integer AS esperado) e;

-- Conferência do fechamento: uma por sessão. Automática (diferença dentro da tolerância) ou do gerente,
-- que não pode ser o operador e sempre escreve a justificativa.
CREATE TABLE caixa_conferencia (
  sessao_id     integer PRIMARY KEY REFERENCES caixa_apuracao (sessao_id),
  automatica    boolean NOT NULL,
  justificativa text CHECK (length(btrim(justificativa)) BETWEEN 3 AND 500 AND justificativa !~ '[[:cntrl:]]'),
  por           integer REFERENCES usuario (id),
  em            timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT caixa_conferencia_quem CHECK (automatica = (por IS NULL)),
  CONSTRAINT caixa_conferencia_justifica CHECK (automatica OR justificativa IS NOT NULL)
);

CREATE FUNCTION caixa_conferencia_outro() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a record;
BEGIN
  SELECT s.operador_id, ap.diferenca_centavos, ap.tolerancia_centavos INTO a
    FROM caixa_sessao s JOIN caixa_apuracao ap ON ap.sessao_id = s.id WHERE s.id = NEW.sessao_id;
  IF NEW.por IS NOT NULL AND NEW.por = a.operador_id THEN
    RAISE EXCEPTION 'Quem fechou o caixa não confere o próprio fechamento.';
  END IF;
  IF NEW.automatica AND abs(a.diferenca_centavos) > a.tolerancia_centavos THEN
    RAISE EXCEPTION 'Diferença acima da tolerância: só o gerente confere.';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER caixa_conferencia_regra BEFORE INSERT ON caixa_conferencia FOR EACH ROW EXECUTE FUNCTION caixa_conferencia_outro();
CREATE TRIGGER caixa_conferencia_imutavel BEFORE UPDATE OR DELETE ON caixa_conferencia FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER caixa_conferencia_sem_truncate BEFORE TRUNCATE ON caixa_conferencia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Fechamentos antigos dentro da tolerância ficam conferidos; os outros esperam o gerente.
INSERT INTO caixa_conferencia (sessao_id, automatica)
SELECT sessao_id, true FROM caixa_apuracao WHERE abs(diferenca_centavos) <= tolerancia_centavos;
-- E o evento para o financeiro (E21) de cada um, como nos fechamentos novos.
INSERT INTO outbox_evento (tipo, agregado, agregado_id, dados)
SELECT 'caixa.fechamento_conferido', 'caixa_sessao', sessao_id::text, jsonb_build_object('sessaoId', sessao_id)
FROM caixa_conferencia ON CONFLICT (tipo, agregado, agregado_id) DO NOTHING;

-- Alerta: aviso para quem cuida da loja (gerente para cima), fora do turno também, até a data de validade.
ALTER TABLE aviso DROP CONSTRAINT aviso_natureza_check;
ALTER TABLE aviso ADD CONSTRAINT aviso_natureza_check CHECK (natureza IN ('operacional', 'comunicado', 'alerta'));
-- (Pode já existir: o down mantém a regra, porque alerta não se apaga.)
ALTER TABLE aviso DROP CONSTRAINT IF EXISTS aviso_alerta_tem_validade;
ALTER TABLE aviso ADD CONSTRAINT aviso_alerta_tem_validade CHECK (natureza <> 'alerta' OR expira_em IS NOT NULL);
