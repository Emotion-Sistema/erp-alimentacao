-- "Acompanhe" público sem conta (ideia 28, S4; plano da senha para todos, PR 7; decisão 0076). Quem pediu no balcão, no
-- totem ou no app abre um link (depois, num QR no comprovante e no totem) e vê só a senha, a situação (na fila, preparando,
-- pronto) e quantos estão na frente. Nada de nome, itens, valores, telefone, mesa ou id interno.
--   - UM link por pedido, para sempre (pedido_acompanhe, chave = o pedido): o servidor sorteia um SAL (16 bytes) e tira o
--     segredo do link do sal e da chave do cofre (HMAC; a mesma ideia do código da entrega, 0104). O banco guarda o sal e o
--     RESUMO SHA-256 do segredo; nunca o segredo. Uma cópia do banco sozinha não abre link nenhum (falta a chave), e quem tem
--     a chave refaz o MESMO link (reimpressão, reenvio, a tela do totem perguntando de novo): nunca dois links por pedido;
--   - só pedido COM senha do dia ganha link (o totem, o app para retirar e, quando entrar, o balcão: 0123, 0147, 0155);
--   - vale até 2 h depois do fim do pedido (fechado ou cancelado) e NO MÁXIMO até o fim do dia da senha, no fuso da unidade
--     (D8, aprovado em 26/12/2026). A regra mora num lugar só (pedido_acompanhe_vale), usada por quem dá o link e por quem lê;
--   - a loja (a página pública) NÃO lê a tabela: só a função estreita acompanhe_do_link (SECURITY DEFINER, caminho de busca
--     fixo), pelo resumo do segredo, que devolve só o que o servidor precisa para calcular a situação (o pedido, a unidade, a
--     senha e o fim). Link errado, vencido ou de pedido inexistente: nenhuma linha (a mesma resposta lá fora). A regra com o
--     instante (acompanhe_do_link_em) não é de nenhum papel: só a função sem instante e os testes, como dono;
--   - nada se apaga nem muda (RC-17): a tabela é só de inserção. Nenhuma baixa, ticket, pagamento ou senha muda (RC-01).

-- A chave estrangeira para pedido pede a vez na tabela pedido. Espera no máximo 5 s: com uma venda parada na frente, quem
-- vende ficaria esperando atrás da migração. Passou disso, ela falha e volta inteira (como a 0149), e a implantação volta
-- para a versão anterior sem mudar nada.
SET LOCAL lock_timeout = '5s';

-- 1. O link de cada pedido (um só).
CREATE TABLE pedido_acompanhe (
  pedido_id integer PRIMARY KEY REFERENCES pedido (id),
  -- O sal sorteado no servidor (o segredo sai dele e da chave do cofre).
  sal       bytea NOT NULL CHECK (octet_length(sal) = 16),
  -- O resumo SHA-256 do segredo do link (a página acha o pedido por ele).
  resumo    bytea NOT NULL UNIQUE CHECK (octet_length(resumo) = 32),
  criado_em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER pedido_acompanhe_imutavel BEFORE UPDATE OR DELETE ON pedido_acompanhe FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER pedido_acompanhe_sem_truncate BEFORE TRUNCATE ON pedido_acompanhe FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. A regra da validade (D8), num lugar só: o pedido tem senha; ainda é o dia da senha no fuso da unidade; e, se acabou
--    (fechado ou cancelado), faz menos de 2 h. Comum (sem SECURITY DEFINER): quem chama precisa ler as tabelas.
CREATE FUNCTION pedido_acompanhe_vale(p_pedido integer, p_agora timestamptz) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM pedido_senha s JOIN unidade u ON u.id = s.unidade_id
    WHERE s.pedido_id = p_pedido
      -- O fim do dia da senha: a meia-noite seguinte no fuso da unidade (o fuso da sessão não conta).
      AND p_agora < ((s.dia + 1)::timestamp AT TIME ZONE u.fuso_horario)
      AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p_pedido AND f.em <= p_agora - interval '2 hours'))
$$;

-- 3. A leitura da página pública, pelo resumo do segredo. Só o mínimo para o servidor calcular a situação; nunca o sal, o
--    resumo, o nome, a mesa ou os itens.
CREATE FUNCTION acompanhe_do_link_em(p_resumo bytea, p_agora timestamptz)
RETURNS TABLE (pedido_id integer, unidade_id integer, numero integer, fim text, online boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT a.pedido_id, s.unidade_id, s.numero, f.situacao,
    EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = a.pedido_id)
  FROM pedido_acompanhe a JOIN pedido_senha s ON s.pedido_id = a.pedido_id
  LEFT JOIN pedido_fim f ON f.pedido_id = a.pedido_id
  WHERE a.resumo = p_resumo AND pedido_acompanhe_vale(a.pedido_id, p_agora)
$$;
REVOKE ALL ON FUNCTION acompanhe_do_link_em(bytea, timestamptz) FROM PUBLIC;

CREATE FUNCTION acompanhe_do_link(p_resumo bytea)
RETURNS TABLE (pedido_id integer, unidade_id integer, numero integer, fim text, online boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM acompanhe_do_link_em(p_resumo, now())
$$;
REVOKE ALL ON FUNCTION acompanhe_do_link(bytea) FROM PUBLIC;

-- 4. Permissões (as mesmas que o papeis.ts aplica a cada implantação, papeis-regras.ts): a leitura pública só para a loja
--    (FUNCOES_DA_LOJA); a regra com o instante, de ninguém; a gestão grava o link (as permissões de sempre nas tabelas); o
--    worker não precisa da tabela.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE EXECUTE ON FUNCTION acompanhe_do_link(bytea), acompanhe_do_link_em(bytea, timestamptz) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE EXECUTE ON FUNCTION acompanhe_do_link(bytea), acompanhe_do_link_em(bytea, timestamptz) FROM erp_worker;
    REVOKE ALL ON pedido_acompanhe FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    GRANT EXECUTE ON FUNCTION acompanhe_do_link(bytea) TO erp_loja;
  END IF;
END $$;
