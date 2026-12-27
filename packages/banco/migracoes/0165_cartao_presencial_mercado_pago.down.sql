-- Reverte a 0165 (só em desenvolvimento). Com qualquer cobrança, ordem ou devolução da Mercado Pago gravada, a reversão é
-- RECUSADA (apagaria histórico de dinheiro; RC-17).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM cartao_presencial_mp_cobranca) OR EXISTS (SELECT 1 FROM cartao_presencial_mp_ordem)
     OR EXISTS (SELECT 1 FROM cartao_presencial_mp_envio)
     OR EXISTS (SELECT 1 FROM cartao_presencial_mp_devolucao)
     OR EXISTS (SELECT 1 FROM cartao_presencial_mp_devolucao_pedida) THEN
    RAISE EXCEPTION 'A 0165 não volta: há cobrança, ordem ou devolução da Mercado Pago gravada (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION cartao_presencial_mp_gravar_ordem(text, text);
DROP FUNCTION cartao_presencial_mp_enviar(text, text);
DROP FUNCTION cartao_presencial_mp_pedir(text, text, integer, integer, text);
DROP FUNCTION cartao_presencial_mp_linha(text);
DROP TABLE cartao_presencial_mp_devolucao_pedida;
DROP TABLE cartao_presencial_mp_devolucao;
DROP TABLE cartao_presencial_mp_envio;
DROP TABLE cartao_presencial_mp_ordem;
DROP TABLE cartao_presencial_mp_cobranca;
