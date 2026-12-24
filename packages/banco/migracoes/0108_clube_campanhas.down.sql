-- 0108 down: tira as campanhas por notificação, os aparelhos das ofertas, as chaves e o aviso antes de vencer, e volta o
-- aceite das ofertas à versão 2026-12-19 (letra por letra a função da 0100). Recusada se alguma campanha já foi enviada,
-- algum aparelho já se inscreveu ou alguma chave já foi mudada: a volta apagaria o histórico de quem mandou mensagem a
-- clientes, para quem e quem ligou a chave (RC-17).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM clube_campanha_disparo) OR EXISTS (SELECT 1 FROM clube_ofertas_inscricao) OR EXISTS (SELECT 1 FROM clube_chave)
     OR EXISTS (SELECT 1 FROM clube_aviso_envio) THEN
    RAISE EXCEPTION 'A 0108 não volta: já há campanha enviada, aparelho inscrito ou chave mudada.';
  END IF;
END $$;

DROP FUNCTION clube_ofertas_descadastrar(text);
DROP FUNCTION clube_avisos_de_vencimento(integer);
DROP FUNCTION clube_campanha_enviar(integer, integer, integer, text);
DROP FUNCTION clube_campanha_previa(integer);
DROP FUNCTION clube_campanha_resumo(integer);
DROP FUNCTION clube_campanha_do_dia(integer, timestamptz);
DROP FUNCTION clube_campanha_publico_agora(integer);
DROP FUNCTION clube_campanha_passa_do_limite(integer);
DROP TRIGGER clube_aviso_envio_so_avanca ON clube_aviso_envio;
DROP FUNCTION clube_aviso_envio_so_avanca();
DROP TABLE clube_aviso_envio;
DROP TRIGGER clube_campanha_nasce_agendada ON clube_campanha;
DROP TRIGGER clube_campanha_so_envia_pelo_disparo ON clube_campanha;
DROP FUNCTION clube_campanha_so_envia_pelo_disparo();
DROP TABLE clube_campanha_disparo;
DROP TRIGGER clube_ofertas_param_ao_sair ON clube_membro_dados;
DROP TRIGGER clube_ofertas_param_ao_desligar ON clube_membro_dados;
DROP FUNCTION clube_ofertas_param();
DROP TABLE clube_ofertas_inscricao_fim;
DROP TABLE clube_ofertas_inscricao;
DROP FUNCTION clube_ofertas_inscricao_so_limpa();
DROP FUNCTION clube_ofertas_inscricao_confere();
DROP FUNCTION clube_recebe_ofertas(integer);
DROP FUNCTION clube_ofertas_inscricao_ativa(bigint);
DROP FUNCTION clube_ofertas_aparelhos_por_conta();
DROP TABLE clube_chave;
DROP FUNCTION clube_chave_confere();
DROP FUNCTION clube_pode_enviar_campanhas(integer);
DROP FUNCTION clube_chave_ligada(text);

CREATE OR REPLACE FUNCTION clube_versao_do_aceite(p_tipo text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_tipo WHEN 'clube' THEN '2026-12-24b' WHEN 'alergias' THEN '2026-12-19' WHEN 'ofertas' THEN '2026-12-19' END
$$;
