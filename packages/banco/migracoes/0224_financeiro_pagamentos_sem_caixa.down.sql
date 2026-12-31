-- Reverte a 0224 (só em desenvolvimento): tira os pagamentos sem caixa do financeiro. Com algum dia sem caixa lançado, um fato
-- ligado, uma linha do canal totem, ou uma tentativa ou um aviso do dia sem caixa, a reversão é RECUSADA: apagaria o
-- histórico (RC-17). As tabelas ficam travadas ANTES de conferir: um lançamento gravado ao mesmo tempo faz a volta esperar e
-- ser recusada, em vez de ser apagado.
SET LOCAL lock_timeout = '5s';
LOCK TABLE fin_lancamento, fin_lancamento_linha, fin_lancamento_sem_caixa, fin_automatico_tentativa, fin_automatico_aviso, fin_sem_caixa_inicio IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM fin_lancamento WHERE origem_tipo = 'sem_caixa_dia') OR EXISTS (SELECT 1 FROM fin_lancamento_sem_caixa)
     OR EXISTS (SELECT 1 FROM fin_lancamento_linha WHERE canal = 'totem')
     OR EXISTS (SELECT 1 FROM fin_automatico_tentativa WHERE origem = 'sem_caixa_dia') OR EXISTS (SELECT 1 FROM fin_automatico_aviso WHERE origem = 'sem_caixa_dia') THEN
    RAISE EXCEPTION 'A 0224 não volta: há dia sem caixa lançado, ou tentativa ou aviso dele (o histórico não se apaga).';
  END IF;
END $$;

DROP FUNCTION fin_sem_caixa_aviso_resolvido_em(bigint);
ALTER TABLE fin_automatico_aviso DROP CONSTRAINT fin_automatico_aviso_demora;
ALTER TABLE fin_automatico_aviso ADD CONSTRAINT fin_automatico_aviso_demora CHECK (tipo <> 'demora' OR origem = 'motoboy_conta');
ALTER TABLE fin_automatico_aviso DROP CONSTRAINT fin_automatico_aviso_origem_check;
ALTER TABLE fin_automatico_aviso ADD CONSTRAINT fin_automatico_aviso_origem_check CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste'));
ALTER TABLE fin_automatico_tentativa DROP CONSTRAINT fin_automatico_tentativa_origem_check;
ALTER TABLE fin_automatico_tentativa ADD CONSTRAINT fin_automatico_tentativa_origem_check CHECK (origem IN ('motoboy_conta', 'motoboy_ajuste'));

DROP TRIGGER fin_lancamento_sem_caixa_fato_confere ON fin_lancamento_sem_caixa;
DROP TRIGGER fin_lancamento_linha_sem_caixa_confere ON fin_lancamento_linha;
DROP TRIGGER fin_lancamento_sem_caixa_confere ON fin_lancamento;
DROP FUNCTION fin_lancamento_sem_caixa_confere();
DROP FUNCTION fin_sem_caixa_confere_lancamento(bigint);
DROP TRIGGER fin_lancamento_linha_sem_caixa ON fin_lancamento_linha;
DROP FUNCTION fin_lancamento_linha_sem_caixa();
DROP TRIGGER fin_lancamento_sem_caixa_origem ON fin_lancamento;
DROP FUNCTION fin_lancamento_sem_caixa_origem();

DROP TABLE fin_lancamento_sem_caixa;
DROP FUNCTION fin_lancamento_sem_caixa_regra();
DROP FUNCTION fin_sem_caixa_origem_do_alvo(bigint);
DROP FUNCTION fin_sem_caixa_alvo(integer, date, text);
DROP FUNCTION fin_sem_caixa_origem(integer, date, text);
DROP VIEW fin_sem_caixa_fato;
DROP INDEX pedido_pagamento_estorno_sem_caixa;
DROP INDEX pedido_pagamento_sem_caixa;
DROP TABLE fin_sem_caixa_inicio;

ALTER TABLE fin_lancamento_linha DROP CONSTRAINT fin_lancamento_linha_canal_check;
ALTER TABLE fin_lancamento_linha ADD CONSTRAINT fin_lancamento_linha_canal_check CHECK (canal IN ('mesa', 'balcao', 'retirada', 'delivery', 'sorveteria'));
ALTER TABLE fin_lancamento DROP CONSTRAINT fin_lancamento_origem_tipo_check;
ALTER TABLE fin_lancamento ADD CONSTRAINT fin_lancamento_origem_tipo_check CHECK (origem_tipo IN ('caixa_fechamento', 'sorveteria_dia'));
