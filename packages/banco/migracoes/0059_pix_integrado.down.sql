-- Reversão da 0059 (só desenvolvimento e homologação; em produção, procedimento manual da skill
-- migracao-segura). Reverta junto o código do Pix integrado (packages/dominio/src/pix*.ts e as rotas).
--
-- Recusa se o provedor já marcou algum Pago: esses pagamentos não têm pessoa como autor e o "por" voltaria
-- a ser obrigatório; apagá-los seria apagar dinheiro recebido (RC-17). Sem Pago do provedor, as cobranças e
-- os avisos são guardados em tabelas de arquivo (nada se apaga); só o "banco" do simulador é descartado.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pedido_pagamento WHERE pix_cobranca_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM pedido_conta_evento WHERE pix_cobranca_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM pedido_fim WHERE pix_cobranca_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Há Pagos feitos pelo provedor Pix: a reversão apagaria dinheiro recebido. Use o procedimento manual.';
  END IF;
END $$;

-- A trava do recebimento volta a ser a da 0045.
CREATE OR REPLACE FUNCTION caixa_recebimento_na_sessao() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s record;
BEGIN
  SELECT operador_id, unidade_id, fechada_em INTO s FROM caixa_sessao WHERE id = NEW.sessao_id FOR SHARE;
  IF s.fechada_em IS NOT NULL THEN
    RAISE EXCEPTION 'Este caixa já foi fechado.';
  END IF;
  IF NEW.por <> s.operador_id THEN
    RAISE EXCEPTION 'Só o operador do caixa recebe e estorna na própria sessão.';
  END IF;
  -- O caixa de uma loja só recebe pedidos da mesma loja.
  IF TG_TABLE_NAME = 'pedido_pagamento' THEN
    IF NOT EXISTS (SELECT 1 FROM pedido p WHERE p.id = (to_jsonb(NEW) ->> 'pedido_id')::int AND p.unidade_id = s.unidade_id) THEN
      RAISE EXCEPTION 'Pedido de outra loja.';
    END IF;
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE pedido_fim DROP CONSTRAINT pedido_fim_autor;
ALTER TABLE pedido_fim ALTER COLUMN por SET NOT NULL;
ALTER TABLE pedido_fim DROP COLUMN pix_cobranca_id;
ALTER TABLE pedido_conta_evento DROP CONSTRAINT pedido_conta_evento_autor;
ALTER TABLE pedido_conta_evento ALTER COLUMN por SET NOT NULL;
ALTER TABLE pedido_conta_evento DROP COLUMN pix_cobranca_id;
ALTER TABLE pedido_pagamento DROP CONSTRAINT pedido_pagamento_autor;
ALTER TABLE pedido_pagamento ALTER COLUMN por SET NOT NULL;
ALTER TABLE pedido_pagamento DROP COLUMN pix_cobranca_id;

DROP TABLE pix_simulador_pagamento;
DROP TABLE pix_simulador_cobranca;

-- Cobranças e avisos: vazios, saem; com registros, ficam guardados com outro nome (subir de novo cria os novos).
DO $$
DECLARE sufixo text := to_char(clock_timestamp(), 'YYYYMMDDHH24MISS');
BEGIN
  IF EXISTS (SELECT 1 FROM pix_aviso) OR EXISTS (SELECT 1 FROM pix_cobranca) THEN
    EXECUTE format('ALTER TABLE pix_aviso RENAME TO %I', 'pix_aviso_arquivo_' || sufixo);
    EXECUTE format('ALTER TABLE pix_cobranca RENAME TO %I', 'pix_cobranca_arquivo_' || sufixo);
    -- Os índices e restrições com nome fixo também mudam de nome (para subir de novo sem conflito).
    EXECUTE format('ALTER INDEX pix_cobranca_pagamento RENAME TO %I', 'pix_cobranca_pagamento_' || sufixo);
    EXECUTE format('ALTER INDEX pix_cobranca_uma_aguardando RENAME TO %I', 'pix_cobranca_uma_aguardando_' || sufixo);
    EXECUTE format('ALTER INDEX pix_cobranca_conferir RENAME TO %I', 'pix_cobranca_conferir_' || sufixo);
    EXECUTE format('ALTER INDEX pix_cobranca_pedido RENAME TO %I', 'pix_cobranca_pedido_' || sufixo);
    EXECUTE format('ALTER INDEX pix_aviso_um_efeito RENAME TO %I', 'pix_aviso_um_efeito_' || sufixo);
    EXECUTE format('ALTER INDEX pix_aviso_quando RENAME TO %I', 'pix_aviso_quando_' || sufixo);
    EXECUTE format('ALTER INDEX pix_aviso_cobranca RENAME TO %I', 'pix_aviso_cobranca_' || sufixo);
    EXECUTE format('ALTER INDEX pix_cobranca_encerradas RENAME TO %I', 'pix_cobranca_encerradas_' || sufixo);
    EXECUTE format('ALTER INDEX pix_cobranca_pkey RENAME TO %I', 'pix_cobranca_pkey_' || sufixo);
    EXECUTE format('ALTER INDEX pix_cobranca_txid_key RENAME TO %I', 'pix_cobranca_txid_key_' || sufixo);
    EXECUTE format('ALTER INDEX pix_cobranca_chave_key RENAME TO %I', 'pix_cobranca_chave_key_' || sufixo);
    EXECUTE format('ALTER INDEX pix_aviso_pkey RENAME TO %I', 'pix_aviso_pkey_' || sufixo);
  ELSE
    DROP TABLE pix_aviso;
    DROP TABLE pix_cobranca;
  END IF;
END $$;
-- A função do gatilho fica enquanto a tabela de arquivo a usa.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'pix_cobranca_transicao') THEN
    DROP FUNCTION pix_cobranca_muda_uma_vez();
  END IF;
END $$;
