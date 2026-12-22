-- 0092: o Programador vê tudo sobre o dinheiro do caixa, como os sócios (decisões 0011 e 0069; responsável: "Programador
-- pode fazer tudo"). A regra do banco `caixa_ve_tudo` (0085) passa a aceitar o cargo `programador`, igual à lista
-- CARGOS_QUE_VEEM_TUDO do aplicativo (o teste "quem vê tudo" confere que as duas batem). Só a lista muda: CREATE OR
-- REPLACE mantém a assinatura, o dono e as permissões (nenhuma para PUBLIC; erp_app e erp_worker executam). Nada é
-- apagado.

CREATE OR REPLACE FUNCTION caixa_ve_tudo(p_usuario integer, p_unidade integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p_usuario AND up.unidade_id = p_unidade
    AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral', 'programador'))
$$;
