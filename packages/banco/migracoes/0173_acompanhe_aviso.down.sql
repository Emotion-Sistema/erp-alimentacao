-- Reverte a 0173 (só em desenvolvimento). RECUSADA se alguém já ligou o aviso da senha (RC-17: o histórico não se perde em
-- silêncio). Sem nenhuma inscrição, tira as funções e as tabelas.
SET LOCAL lock_timeout = '5s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM acompanhe_aviso_inscricao) THEN
    RAISE EXCEPTION 'Volta da 0173 recusada: há aviso da senha ligado (RC-17). Faça o backup e trate à mão.';
  END IF;
END $$;
DROP FUNCTION acompanhe_aviso_parar(bytea, bytea);
DROP FUNCTION acompanhe_aviso_ligar(bytea, text, text, text, bytea);
DROP TABLE acompanhe_aviso_envio;
DROP FUNCTION acompanhe_aviso_envio_so_avanca();
DROP TABLE acompanhe_aviso_inscricao;
DROP FUNCTION acompanhe_aviso_inscricao_so_termina();
