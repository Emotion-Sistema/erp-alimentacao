-- Reverte a 0092: a regra `caixa_ve_tudo` volta ao texto da 0085 (só os dois sócios). A assinatura e as permissões ficam.
-- Nada é apagado: a regra só decide quem lê.

CREATE OR REPLACE FUNCTION caixa_ve_tudo(p_usuario integer, p_unidade integer) RETURNS boolean
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM usuario_perfil up WHERE up.usuario_id = p_usuario AND up.unidade_id = p_unidade
    AND up.removido_em IS NULL AND up.perfil_codigo IN ('dono', 'gerente_geral'))
$$;
