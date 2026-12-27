-- Totem: o Pix pago que demora a ser confirmado (decisão 0066, "Para o T3a, da faxina", item 2; adendo H270 a H274).
-- Enquanto o Pix do totem não é confirmado, o totem fica preso na tela do Pix, de propósito, para não cobrar duas vezes. Se o
-- provedor já disse que foi pago e a confirmação não terminou (falhou e vai ser tentada de novo, ou está presa numa trava), a
-- equipe da unidade precisa saber: o cliente está esperando na frente do totem. Esta tabela guarda só o FATO "o provedor disse
-- pago", uma linha por cobrança, a primeira vez, gravado FORA da transação da confirmação:
--   - pela conferência do worker, logo que o provedor responde "paga", ANTES de tentar confirmar (uma instrução curta, sem trava
--     da cobrança: por isso NÃO há chave estrangeira para loja_pagamento; a regra de que a cobrança existe e é Pix do totem fica
--     no gatilho, que só lê);
--   - pelo aviso autenticado do provedor, só quando a confirmação dá erro (nada a mais no caminho que confirma na hora).
-- A vigia do worker (o domínio, totem-pago-sem-confirmacao.ts, num ciclo próprio) olha as que passaram de 2 minutos sem a
-- cobrança ser confirmada e manda UM aviso por cobrança (a linha é marcada com o aviso, uma vez, na mesma transação). O aviso
-- some sozinho (resolvido pelo sistema) quando a cobrança fica paga ou vai para devolver. Nada é liberado, confirmado nem
-- cobrado por aqui: é só aviso. Só o Pix: o cartão presencial do totem tem os avisos dele (PR 633). Nada se apaga (RC-17).

-- Sem trava em tabela usada pela venda além da chave estrangeira nova (pede a tabela aviso): desiste em 5 s em vez de segurar
-- as vendas esperando a vez, como a 0149.
SET LOCAL lock_timeout = '5s';

CREATE TABLE totem_pago_visto (
  -- A cobrança (loja_pagamento.id). Sem chave estrangeira, de propósito (veja acima): o gatilho confere que ela existe.
  loja_pagamento_id integer PRIMARY KEY,
  -- A hora do banco em que o provedor disse "pago" pela primeira vez (o gatilho põe; o que vier no INSERT é ignorado).
  visto_em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- A hora do pagamento, como o provedor informou (pode faltar quando a resposta veio incompleta).
  pago_em           timestamptz,
  origem            text NOT NULL CHECK (origem IN ('aviso', 'conferencia')),
  -- O aviso à equipe, quando saiu (uma vez).
  aviso_id          bigint REFERENCES aviso (id)
);
-- A vigia lê só o último dia (o fato mais velho sem aviso não chama mais ninguém): o índice não acumula leitura.
CREATE INDEX totem_pago_visto_sem_aviso ON totem_pago_visto (visto_em) WHERE aviso_id IS NULL;

-- Só nasce para cobrança Pix do totem; a hora é do banco. Depois, só o aviso é marcado, uma vez; nada se apaga.
CREATE FUNCTION totem_pago_visto_guardar() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id
                   WHERE lp.id = NEW.loja_pagamento_id AND o.ponto_de_venda = 'totem' AND lp.forma = 'pix') THEN
      RAISE EXCEPTION 'O "pago visto" é só de cobrança Pix do totem.' USING ERRCODE = 'check_violation';
    END IF;
    NEW.visto_em := clock_timestamp();
    NEW.aviso_id := NULL;
    RETURN NEW;
  END IF;
  IF (NEW.loja_pagamento_id, NEW.visto_em, NEW.pago_em, NEW.origem) IS DISTINCT FROM (OLD.loja_pagamento_id, OLD.visto_em, OLD.pago_em, OLD.origem)
     OR OLD.aviso_id IS NOT NULL OR NEW.aviso_id IS NULL THEN
    RAISE EXCEPTION 'O "pago visto" do totem não muda; só o aviso é marcado, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_pago_visto_guardar BEFORE INSERT OR UPDATE OR DELETE ON totem_pago_visto FOR EACH ROW EXECUTE FUNCTION totem_pago_visto_guardar();
CREATE TRIGGER totem_pago_visto_sem_truncate BEFORE TRUNCATE ON totem_pago_visto FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
REVOKE ALL ON FUNCTION totem_pago_visto_guardar() FROM PUBLIC;

-- Permissões (as mesmas do papeis-regras.ts, que o papeis.ts aplica a cada implantação). A gestão (o aviso autenticado do
-- provedor chega pela rota dela) e o worker (a conferência) gravam o fato; só o worker marca o aviso (a vigia). Nem a loja
-- nem o totem tocam nesta tabela.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON totem_pago_visto FROM erp_app;
    GRANT SELECT, INSERT (loja_pagamento_id, pago_em, origem) ON totem_pago_visto TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON totem_pago_visto FROM erp_worker;
    GRANT SELECT, INSERT (loja_pagamento_id, pago_em, origem), UPDATE (aviso_id) ON totem_pago_visto TO erp_worker;
    -- O texto do aviso traz o nome do totem: o worker lê só o número e o nome (nunca o token, o pareamento ou os códigos).
    GRANT SELECT (id, nome) ON totem TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON totem_pago_visto FROM erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE ALL ON totem_pago_visto FROM erp_totem;
  END IF;
END $$;
