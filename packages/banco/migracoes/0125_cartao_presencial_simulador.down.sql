-- Reverte a 0125 (só em desenvolvimento). Com qualquer cobrança simulada ou devolução simulada do cartão presencial
-- gravada, a reversão é RECUSADA (apagaria histórico; RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cartao_presencial_simulador_cobranca) OR EXISTS (SELECT 1 FROM cartao_presencial_simulador_fim)
     OR EXISTS (SELECT 1 FROM simulador_devolucao WHERE provedor = 'simulador_cartao_presencial') THEN
    RAISE EXCEPTION 'A 0125 não volta: há cobrança ou devolução do cartão presencial simulado gravada (o histórico não se apaga).';
  END IF;
END $$;

DROP TABLE cartao_presencial_simulador_fim;
DROP TABLE cartao_presencial_simulador_cobranca;
