-- A conferência da exclusão a pedido (LGPD; RC-21 §5a), só de leitura (revisão do PR 803): a conta está apagada DE VERDADE? O
-- fim gravado, nenhum dado pessoal da conta (cliente_dados), nenhum cadastro do Clube (clube_membro_dados), nenhuma alergia
-- (clube_membro_alergia) e nenhuma participação no Clube sem o fim. A loja não lê essas tabelas (Portão 3, M1): antes ela
-- conferia chamando loja_conta_apagar_vinculos, que apaga (e só recusa por acaso). Esta só lê e devolve sim ou não, sem nenhum
-- dado; a loja chama depois do "Apagar minha conta" que voltou sem o e-mail (a sessão terminou no meio, ou outra aba já apagou).
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION loja_conta_esta_apagada(p_conta integer) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta)
     AND NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta)
     AND NOT EXISTS (SELECT 1 FROM clube_membro_dados c WHERE c.conta_id = p_conta)
     AND NOT EXISTS (SELECT 1 FROM clube_membro_alergia a WHERE a.conta_id = p_conta)
     AND NOT EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = p_conta
                       AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id))
$$;
REVOKE ALL ON FUNCTION loja_conta_esta_apagada(integer) FROM PUBLIC;
-- A loja executa (a implantação dá, pela lista FUNCOES_DA_LOJA de papeis-regras.ts). Aqui também, para valer já na migração.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION loja_conta_esta_apagada(integer) TO erp_loja;
  END IF;
END $$;
