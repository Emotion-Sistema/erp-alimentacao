-- Totem de autoatendimento, PR T1b: o batimento e o alerta "totem sem sinal" (decisão 0066, item 5; H29; hipóteses H50 a
-- H54). Depende da 0118 (o aparelho pareado).
--   - o totem pareado manda "estou vivo" de tempos em tempos (o app do totem, a cada 30 s, só com a fonte de verdade). Entra
--     por uma função estreita do papel do totem (totem_batimento, SECURITY DEFINER, caminho de busca fixo), com o RESUMO do
--     token do aparelho: só o totem pareado e não revogado do token grava, e só a própria linha;
--   - a última conexão fica numa tabela com UMA linha por totem (totem_conexao), que só anda para a frente. Não é histórico
--     (RC-17; justificativa na 0066, H50): gravar cada batida seria uma linha a cada 30 s por totem, sem nada a contar. O que é
--     fato fica para sempre: cada "sem sinal" (totem_sem_sinal: quando começou, até quando, como acabou) e os alertas (aviso);
--   - limite da frequência no banco: no máximo uma gravação a cada 20 segundos por totem; a batida mais cedo não grava nada
--     e diz quando foi a última;
--   - a vigia do worker (totem_sinal_vigiar(), a cada minuto, SEM parâmetro: sempre a hora do banco; a regra mora em
--     totem_sinal_vigiar_em(instante), que nenhum papel executa: só ela e os testes, como dono): totem pareado sem batida há
--     3 minutos, com a loja aberta há pelo menos 3 minutos (horário da unidade, com as datas especiais), abre UM episódio "sem
--     sinal" (trava e índice único: um aberto por totem); o domínio manda o alerta na mesma transação. A batida depois do
--     começo do episódio o encerra como "voltou" (e o domínio manda o aviso de que voltou). Totem revogado com episódio
--     aberto: encerrado como "revogado", sem aviso. Fora do horário da loja nenhum episódio começa. Episódio ainda aberto na
--     abertura seguinte da loja: um lembrete por dia (H55; totem_sem_sinal_lembrete). O worker executa só a vigia: nenhuma
--     tabela do totem. O alerta do episódio que acabou aparece como resolvido pelo sistema (a gestão lê quando o episódio
--     acabou; o fato fica no episódio, nada se apaga).
-- Nada se apaga (RC-17): a linha da conexão só anda; o episódio só é encerrado, uma vez.

-- 1. A última conexão de cada totem (uma linha por totem; nasce na primeira batida).
CREATE TABLE totem_conexao (
  totem_id  integer PRIMARY KEY REFERENCES totem (id),
  ultima_em timestamptz NOT NULL
);

CREATE FUNCTION totem_conexao_so_avanca() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'A última conexão do totem não se apaga.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.totem_id <> OLD.totem_id OR NEW.ultima_em < OLD.ultima_em THEN
    RAISE EXCEPTION 'A última conexão do totem só anda para a frente.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_conexao_so_avanca BEFORE UPDATE OR DELETE ON totem_conexao FOR EACH ROW EXECUTE FUNCTION totem_conexao_so_avanca();
CREATE TRIGGER totem_conexao_sem_truncate BEFORE TRUNCATE ON totem_conexao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. Os episódios "sem sinal": o último sinal antes de sumir (a batida, ou o pareamento se nunca bateu), quando a vigia viu
--    (e o alerta saiu), quando e como acabou (voltou, com a hora da batida de volta; ou revogado).
CREATE TABLE totem_sem_sinal (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  totem_id          integer NOT NULL REFERENCES totem (id),
  ultimo_sinal_em   timestamptz NOT NULL,
  aberto_em         timestamptz NOT NULL,
  fim_em            timestamptz,
  fim               text CHECK (fim IN ('voltou', 'revogado')),
  sinal_de_volta_em timestamptz,
  CONSTRAINT totem_sem_sinal_ordem CHECK (ultimo_sinal_em < aberto_em AND (fim_em IS NULL OR fim_em >= aberto_em)),
  CONSTRAINT totem_sem_sinal_fim CHECK ((fim_em IS NULL) = (fim IS NULL)),
  CONSTRAINT totem_sem_sinal_volta CHECK ((fim IS NOT DISTINCT FROM 'voltou') = (sinal_de_volta_em IS NOT NULL)
    AND (sinal_de_volta_em IS NULL OR sinal_de_volta_em > ultimo_sinal_em))
);
-- Um episódio aberto por totem: duas vigias juntas não abrem dois (nem mandam dois alertas).
CREATE UNIQUE INDEX totem_sem_sinal_aberto ON totem_sem_sinal (totem_id) WHERE fim_em IS NULL;
CREATE INDEX totem_sem_sinal_totem ON totem_sem_sinal (totem_id, aberto_em);

CREATE FUNCTION totem_sem_sinal_so_encerra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.fim_em IS NOT NULL OR NEW.fim_em IS NULL
     OR (NEW.id, NEW.totem_id, NEW.ultimo_sinal_em, NEW.aberto_em) IS DISTINCT FROM (OLD.id, OLD.totem_id, OLD.ultimo_sinal_em, OLD.aberto_em) THEN
    RAISE EXCEPTION 'O episódio sem sinal do totem só é encerrado, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER totem_sem_sinal_so_encerra BEFORE UPDATE OR DELETE ON totem_sem_sinal FOR EACH ROW EXECUTE FUNCTION totem_sem_sinal_so_encerra();
CREATE TRIGGER totem_sem_sinal_sem_truncate BEFORE TRUNCATE ON totem_sem_sinal FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2b. Os lembretes (H55): o episódio ainda aberto na abertura seguinte da loja manda um lembrete por dia (o dia da unidade).
CREATE TABLE totem_sem_sinal_lembrete (
  episodio_id bigint NOT NULL REFERENCES totem_sem_sinal (id),
  dia         date NOT NULL,
  criado_em   timestamptz NOT NULL,
  PRIMARY KEY (episodio_id, dia)
);
CREATE TRIGGER totem_sem_sinal_lembrete_so_insercao BEFORE UPDATE OR DELETE ON totem_sem_sinal_lembrete FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER totem_sem_sinal_lembrete_sem_truncate BEFORE TRUNCATE ON totem_sem_sinal_lembrete FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 3. A batida, chamada pelo totem com o resumo do token do aparelho (o domínio confere antes com exigirTotem; aqui confere de
--    novo, sob a trava de leitura do totem: a revogação, que trava o totem para mudar, espera ou vem antes). Só o totem pareado
--    e não revogado do token. Grava no máximo uma vez a cada 20 segundos (H50); antes disso, não grava. A batida cedo demais
--    é respondida por uma leitura SEM trava nem escrita (revisão do PR 440, B2): só depois dos 20 segundos ela trava e grava.
--    Devolve o totem, se gravou e a última conexão; token de nenhum totem que vale: nenhuma linha.
CREATE FUNCTION totem_batimento(p_token_resumo text) RETURNS TABLE (totem_id integer, gravado boolean, ultima_em timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_totem integer;
  v_ultima timestamptz;
BEGIN
  IF p_token_resumo IS NULL OR p_token_resumo !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;
  -- Cedo demais: responde sem travar nem gravar.
  SELECT t.id, c.ultima_em INTO v_totem, v_ultima FROM totem t JOIN totem_conexao c ON c.totem_id = t.id
  WHERE t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
    AND c.ultima_em > now() - interval '20 seconds';
  IF v_totem IS NOT NULL THEN
    RETURN QUERY SELECT v_totem, false, v_ultima;
    RETURN;
  END IF;
  SELECT t.id INTO v_totem FROM totem t
  WHERE t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
  FOR SHARE;
  IF v_totem IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO totem_conexao AS c (totem_id, ultima_em) VALUES (v_totem, now())
  ON CONFLICT (totem_id) DO UPDATE SET ultima_em = EXCLUDED.ultima_em
    WHERE c.ultima_em <= EXCLUDED.ultima_em - interval '20 seconds'
  RETURNING c.ultima_em INTO v_ultima;
  IF v_ultima IS NOT NULL THEN
    RETURN QUERY SELECT v_totem, true, v_ultima;
  ELSE
    RETURN QUERY SELECT v_totem, false, (SELECT c.ultima_em FROM totem_conexao c WHERE c.totem_id = v_totem);
  END IF;
END $$;

-- 4. A vigia do sinal. A regra, num instante (`totem_sinal_vigiar_em`): só a vigia do worker a chama (com a hora do banco) e
--    os testes, como dono, com instantes fixos para não depender da hora do dia. NENHUM papel a executa (revisão do PR 440,
--    B1: um worker com defeito não abre episódio nem manda alerta com uma hora inventada; episódio e alerta são fatos para
--    sempre). Uma vigia de cada vez (trava). Devolve os fatos novos, com o instante usado: 'voltou' (episódio encerrado agora
--    pela batida de volta), 'sem_sinal' (episódio aberto agora; `nunca_bateu` quando o último sinal é o pareamento) e
--    'lembrete' (H55: episódio ainda aberto na abertura seguinte da loja, um por dia). Os revogados com episódio aberto são
--    encerrados sem devolver nada (sem aviso).
CREATE FUNCTION totem_sinal_vigiar_em(p_agora timestamptz)
RETURNS TABLE (evento text, episodio bigint, totem_id integer, unidade_id integer, nome text, sinal_em timestamptz, nunca_bateu boolean, agora timestamptz)
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_agora timestamptz := coalesce(p_agora, now());
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('totem_sem_sinal'));
  UPDATE totem_sem_sinal e SET fim_em = greatest(v_agora, e.aberto_em), fim = 'revogado'
  FROM totem t WHERE t.id = e.totem_id AND e.fim_em IS NULL AND t.revogado_em IS NOT NULL;
  -- Voltou: uma batida depois do último sinal do episódio. A qualquer hora (fecha um alerta que já saiu; H52).
  RETURN QUERY
    WITH v AS (
      UPDATE totem_sem_sinal e SET fim_em = greatest(v_agora, e.aberto_em), fim = 'voltou', sinal_de_volta_em = c.ultima_em
      FROM totem_conexao c
      WHERE c.totem_id = e.totem_id AND e.fim_em IS NULL AND c.ultima_em > e.ultimo_sinal_em
      RETURNING e.id, e.totem_id, c.ultima_em)
    SELECT 'voltou'::text, v.id, t.id, t.unidade_id, t.nome, v.ultima_em, false, v_agora FROM v JOIN totem t ON t.id = v.totem_id ORDER BY v.id;
  -- Sem sinal: pareado, não revogado, sem batida há 3 minutos (nunca bateu: conta do pareamento), a loja aberta agora e 3
  -- minutos antes (H50 e H52), e sem episódio aberto.
  RETURN QUERY
    WITH n AS (
      INSERT INTO totem_sem_sinal (totem_id, ultimo_sinal_em, aberto_em)
      SELECT t.id, coalesce(c.ultima_em, t.pareado_em), v_agora
      FROM totem t LEFT JOIN totem_conexao c ON c.totem_id = t.id
      WHERE t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
        AND coalesce(c.ultima_em, t.pareado_em) < v_agora - interval '3 minutes'
        AND unidade_aberta_em(t.unidade_id, v_agora) AND unidade_aberta_em(t.unidade_id, v_agora - interval '3 minutes')
        AND NOT EXISTS (SELECT 1 FROM totem_sem_sinal e WHERE e.totem_id = t.id AND e.fim_em IS NULL)
      ORDER BY t.id
      RETURNING id, totem_id, ultimo_sinal_em)
    SELECT 'sem_sinal'::text, n.id, t.id, t.unidade_id, t.nome, n.ultimo_sinal_em,
           NOT EXISTS (SELECT 1 FROM totem_conexao c WHERE c.totem_id = t.id), v_agora
    FROM n JOIN totem t ON t.id = n.totem_id ORDER BY n.id;
  -- Lembrete (H55): episódio aberto num dia anterior (o dia da unidade), a loja aberta agora e 3 minutos antes, e ainda sem
  -- lembrete hoje. Um por dia.
  RETURN QUERY
    WITH l AS (
      INSERT INTO totem_sem_sinal_lembrete (episodio_id, dia, criado_em)
      SELECT e.id, (v_agora AT TIME ZONE u.fuso_horario)::date, v_agora
      FROM totem_sem_sinal e JOIN totem t ON t.id = e.totem_id JOIN unidade u ON u.id = t.unidade_id
      WHERE e.fim_em IS NULL
        AND (v_agora AT TIME ZONE u.fuso_horario)::date > (e.aberto_em AT TIME ZONE u.fuso_horario)::date
        AND unidade_aberta_em(t.unidade_id, v_agora) AND unidade_aberta_em(t.unidade_id, v_agora - interval '3 minutes')
      ORDER BY e.id
      ON CONFLICT (episodio_id, dia) DO NOTHING
      RETURNING episodio_id)
    SELECT 'lembrete'::text, e.id, t.id, t.unidade_id, t.nome, e.ultimo_sinal_em,
           NOT EXISTS (SELECT 1 FROM totem_conexao c WHERE c.totem_id = t.id), v_agora
    FROM l JOIN totem_sem_sinal e ON e.id = l.episodio_id JOIN totem t ON t.id = e.totem_id ORDER BY e.id;
END $$;

-- A vigia do worker: sem parâmetro, sempre a hora do banco.
CREATE FUNCTION totem_sinal_vigiar()
RETURNS TABLE (evento text, episodio bigint, totem_id integer, unidade_id integer, nome text, sinal_em timestamptz, nunca_bateu boolean, agora timestamptz)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT * FROM totem_sinal_vigiar_em(now())
$$;

-- 5. Permissões (as mesmas listas do papeis-regras.ts, que o papeis.ts aplica a cada implantação). Nenhuma função nova para
--    PUBLIC. A batida só para o erp_totem; a vigia sem parâmetro só para o erp_worker; a regra com o instante, para NENHUM
--    papel. A gestão só LÊ a última conexão (Configurações, Totens) e, dos episódios, só o número e quando acabaram (o alerta
--    "Totem sem sinal" do episódio que acabou aparece resolvido pelo sistema). O worker e o totem: nenhuma tabela do totem.
REVOKE ALL ON FUNCTION totem_batimento(text), totem_sinal_vigiar(), totem_sinal_vigiar_em(timestamptz), totem_conexao_so_avanca(),
  totem_sem_sinal_so_encerra() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON totem_conexao, totem_sem_sinal, totem_sem_sinal_lembrete FROM erp_app;
    GRANT SELECT (totem_id, ultima_em) ON totem_conexao TO erp_app;
    GRANT SELECT (id, fim_em) ON totem_sem_sinal TO erp_app;
    REVOKE EXECUTE ON FUNCTION totem_batimento(text), totem_sinal_vigiar(), totem_sinal_vigiar_em(timestamptz) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON totem_conexao, totem_sem_sinal, totem_sem_sinal_lembrete FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION totem_batimento(text), totem_sinal_vigiar_em(timestamptz) FROM erp_worker;
    GRANT EXECUTE ON FUNCTION totem_sinal_vigiar() TO erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT EXECUTE ON FUNCTION totem_batimento(text) TO erp_totem;
  END IF;
END $$;
