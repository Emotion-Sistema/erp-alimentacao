-- Reverte a 0137 (só em desenvolvimento). Com algum pedido já anonimizado, a volta é RECUSADA: o contato saiu de vez e o
-- esquema de antes (telefone obrigatório) não aceitaria a linha.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM loja_pedido_contato WHERE anonimizado_em IS NOT NULL) THEN
    RAISE EXCEPTION 'A 0137 não volta: há pedidos com o contato anonimizado (LGPD).';
  END IF;
END $$;

-- As funções do aniversário voltam ao texto de antes (o da 0098).
CREATE OR REPLACE FUNCTION public.clube_cortesia_disponivel(p_conta integer)
 RETURNS date
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  cfg record;
  ini date;
BEGIN
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN NULL;
  END IF;
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'aniversario';
  IF NOT coalesce(cfg.ligado, false) OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN NULL;
  END IF;
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN NULL;
  END IF;
  SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
  IF ini IS NULL OR EXISTS (SELECT 1 FROM clube_ponto_movimento g WHERE g.conta_id = p_conta AND g.tipo = 'presente'
                            AND g.presente = 'aniversario' AND g.presente_ref = to_char(ini, 'YYYY')) THEN
    RETURN NULL;
  END IF;
  RETURN ini + 6;
END $function$;

CREATE OR REPLACE FUNCTION public.clube_cortesia_pedir(p_conta integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  ini date;
  dada boolean;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF clube_cortesia_disponivel(p_conta) IS NULL THEN
    SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
    IF clube_membro_ativo(p_conta) IS NULL OR NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false)
       OR NOT coalesce((SELECT p.ligado AND p.beneficio = 'pontos' AND p.valor IS NOT NULL FROM clube_presente p WHERE p.tipo = 'aniversario'), false) THEN
      RETURN 'indisponivel';
    END IF;
    RETURN CASE WHEN ini IS NULL THEN 'fora_da_semana' ELSE 'ja_pediu' END;
  END IF;
  PERFORM set_config('erp.clube_cortesia_pedida', p_conta::text, true);
  dada := clube_presente_aniversario(p_conta);
  PERFORM set_config('erp.clube_cortesia_pedida', '', true);
  RETURN CASE WHEN dada THEN 'dada' ELSE 'indisponivel' END;
END $function$;

CREATE OR REPLACE FUNCTION public.clube_presente_aniversario(p_conta integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  cfg record;
  ini date;
BEGIN
  IF NOT coalesce((SELECT v.ligado FROM clube_regras_versao v WHERE v.id = clube_versao_vigente()), false) THEN
    RETURN false;
  END IF;
  SELECT p.* INTO cfg FROM clube_presente p WHERE p.tipo = 'aniversario';
  IF NOT coalesce(cfg.ligado, false) OR cfg.beneficio <> 'pontos' OR cfg.valor IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_pontos:' || p_conta));
  IF clube_membro_ativo(p_conta) IS NULL OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta) THEN
    RETURN false;
  END IF;
  SELECT clube_aniversario_inicio(d.nascimento, hoje_na_loja()) INTO ini FROM clube_membro_dados d WHERE d.conta_id = p_conta;
  IF ini IS NULL THEN
    RETURN false;
  END IF;
  BEGIN
    INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
    VALUES (p_conta, 'presente', cfg.valor, 'infinity', 'aniversario', to_char(ini, 'YYYY'), (SELECT t.id FROM loja_autor_tecnico() t))
    ON CONFLICT DO NOTHING;
    RETURN FOUND;
  EXCEPTION WHEN check_violation THEN
    RAISE WARNING 'Presente de aniversário do Clube não entrou (conta %).', p_conta;
    RETURN false;
  END;
END $function$;

DROP FUNCTION clube_conta_tem_pedido_pago(integer);
DROP FUNCTION loja_conta_anonimizar_pedidos(integer);
DROP FUNCTION loja_pedidos_anonimizar(integer);
DROP FUNCTION loja_pedido_anonimizar(integer);
DROP TRIGGER pedido_imutavel ON pedido;
CREATE TRIGGER pedido_imutavel BEFORE UPDATE ON pedido FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
DROP FUNCTION pedido_so_anonimiza();
DROP TRIGGER loja_pedido_contato_nasce_inteiro ON loja_pedido_contato;
DROP FUNCTION loja_pedido_contato_nasce_inteiro();
DROP TRIGGER loja_pedido_contato_so_anonimiza ON loja_pedido_contato;
DROP TRIGGER loja_pedido_contato_imutavel ON loja_pedido_contato;
CREATE TRIGGER loja_pedido_contato_imutavel BEFORE DELETE OR UPDATE ON loja_pedido_contato FOR EACH ROW EXECUTE FUNCTION recusar_alteracao_salvo_exclusao();
DROP FUNCTION loja_pedido_contato_so_anonimiza();
DROP FUNCTION loja_pedido_anonimizavel(integer);
DROP INDEX loja_pedido_contato_por_anonimizar;
ALTER TABLE loja_pedido_contato DROP CONSTRAINT loja_pedido_contato_telefone_so_anonimizado;
ALTER TABLE loja_pedido_contato DROP CONSTRAINT loja_pedido_contato_anonimizado;
ALTER TABLE loja_pedido_contato DROP COLUMN anonimizado_em;
ALTER TABLE loja_pedido_contato ALTER COLUMN telefone SET NOT NULL;
