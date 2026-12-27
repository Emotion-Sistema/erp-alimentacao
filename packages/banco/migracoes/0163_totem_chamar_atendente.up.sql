-- Totem de autoatendimento: "Chamar atendente" avisa a equipe de verdade (decisão 0066, H25 e H27; hipóteses H220 a H226).
-- Depende da 0118 (o aparelho pareado) e dos avisos da E05 (decisão 0013: por cargo ativo, unidade e turno; o sino).
--   - o totem pareado chama por UMA função estreita do papel do totem (totem_chamado_abrir, SECURITY DEFINER, caminho de busca
--     fixo), com o RESUMO do token do aparelho: só o totem pareado e não revogado do token chama, e só por ele mesmo. O papel do
--     totem não lê nem grava a tabela dos chamados nem os avisos;
--   - um chamado ABERTO por totem (trava por totem e índice único): tocar de novo com o chamado aberto há menos de 5 minutos não
--     cria nada e responde "já chamamos" (H221). Aberto há 5 minutos ou mais sem ninguém marcar "atendido": o toque fecha esse como
--     "sem resposta" (pelo sistema) e abre um novo, com um aviso novo (a equipe é lembrada; H222);
--   - no máximo UM chamado novo por minuto por totem (H223): o toque dentro do minuto do último responde "já chamamos";
--   - o aviso (tipo totem.chamado, urgente, operacional: vale até o fim do turno) vai para os cargos de atendimento da unidade
--     do totem, atendente e supervisor (os mesmos do chamado da mesa; H220). O texto tem o nome do totem, o horário e a tela em
--     que o cliente está (o motivo que a tela tem; H224). Nenhum dado pessoal: o totem não sabe quem é o cliente;
--   - "atendido": a gestão marca, com autor e horário do banco (RC-17), uma vez; o "sem resposta" é só do sistema (a função do
--     totem; o gatilho recusa de qualquer outro papel). Nada se apaga.

-- As chaves estrangeiras para totem, unidade e usuario pedem trava nessas tabelas (usadas pela venda): com uma transação parada na
-- frente, desiste em 5 segundos em vez de segurar as vendas na fila.
SET LOCAL lock_timeout = '5s';

-- 1. Os chamados.
CREATE TABLE totem_chamado (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  totem_id     integer NOT NULL REFERENCES totem (id),
  unidade_id   integer NOT NULL REFERENCES unidade (id),
  -- A tela em que o cliente estava (o que a tela do totem diz); nula quando a tela não mandou ou mandou outra coisa.
  tela         text CHECK (tela IN ('inicio', 'mesa', 'cardapio', 'produto', 'observacao', 'pedido', 'confirmarMesa', 'nome',
                 'pagamento', 'pix', 'pronto', 'vencido', 'devolucao', 'cancelado', 'semrede')),
  criado_em    timestamptz NOT NULL DEFAULT now(),
  fim_em       timestamptz,
  fim          text CHECK (fim IN ('atendido', 'sem_resposta')),
  atendido_por integer REFERENCES usuario (id),
  CONSTRAINT totem_chamado_fim CHECK ((fim_em IS NULL) = (fim IS NULL) AND (fim_em IS NULL OR fim_em >= criado_em)),
  CONSTRAINT totem_chamado_quem CHECK ((fim IS NOT DISTINCT FROM 'atendido') = (atendido_por IS NOT NULL))
);
-- Um chamado aberto por totem: dois toques juntos não abrem dois (nem mandam dois avisos).
CREATE UNIQUE INDEX totem_chamado_aberto ON totem_chamado (totem_id) WHERE fim_em IS NULL;
CREATE INDEX totem_chamado_totem ON totem_chamado (totem_id, criado_em);

-- Nasce aberto, com a hora do banco; depois só é encerrado, uma vez, com a hora do banco (quem grava não escolhe a hora).
CREATE FUNCTION totem_chamado_so_encerra() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.fim_em IS NOT NULL OR NEW.fim IS NOT NULL OR NEW.atendido_por IS NOT NULL THEN
      RAISE EXCEPTION 'O chamado do totem nasce aberto.' USING ERRCODE = 'check_violation';
    END IF;
    NEW.criado_em := now();
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.fim_em IS NOT NULL OR NEW.fim IS NULL
     OR (NEW.id, NEW.totem_id, NEW.unidade_id, NEW.tela, NEW.criado_em) IS DISTINCT FROM (OLD.id, OLD.totem_id, OLD.unidade_id, OLD.tela, OLD.criado_em) THEN
    RAISE EXCEPTION 'O chamado do totem só é encerrado, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  -- "Sem resposta" só pela função do totem (que roda como o dono dela); a gestão só marca "atendido".
  IF NEW.fim = 'sem_resposta' AND current_user::text IS DISTINCT FROM (SELECT pg_get_userbyid(p.proowner)::text FROM pg_proc p
                                     WHERE p.oid = 'totem_chamado_abrir(text, text)'::regprocedure) THEN
    RAISE EXCEPTION 'O chamado do totem só fica "sem resposta" pelo sistema.' USING ERRCODE = 'check_violation';
  END IF;
  NEW.fim_em := greatest(now(), OLD.criado_em);
  RETURN NEW;
END $$;
CREATE TRIGGER totem_chamado_so_encerra BEFORE INSERT OR UPDATE OR DELETE ON totem_chamado FOR EACH ROW EXECUTE FUNCTION totem_chamado_so_encerra();
CREATE TRIGGER totem_chamado_sem_truncate BEFORE TRUNCATE ON totem_chamado FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 2. Chamar, pelo totem, com o resumo do token do aparelho (o domínio confere antes com exigirTotem; aqui confere de novo,
--    sob a trava do totem). Devolve a situação ('chamado': chamado novo e aviso; 'ja_chamado': nada novo), o número e a hora
--    do chamado que vale. Token de nenhum totem que vale: nenhuma linha.
CREATE FUNCTION totem_chamado_abrir(p_token_resumo text, p_tela text)
RETURNS TABLE (situacao text, chamado_id bigint, chamado_em timestamptz)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
#variable_conflict use_column
DECLARE
  v_totem  integer;
  v_unid   integer;
  v_nome   text;
  v_tela   text;
  v_aberto totem_chamado%ROWTYPE;
  v_ultimo timestamptz;
  v_id     bigint;
  v_em     timestamptz;
  v_onde   text;
  v_fuso   text;
BEGIN
  IF p_token_resumo IS NULL OR p_token_resumo !~ '^[0-9a-f]{64}$' THEN
    RETURN;
  END IF;
  SELECT t.id, t.unidade_id, t.nome INTO v_totem, v_unid, v_nome FROM totem t
  WHERE t.token_resumo = p_token_resumo AND t.pareado_em IS NOT NULL AND t.revogado_em IS NULL
  FOR SHARE OF t;
  IF v_totem IS NULL THEN
    RETURN;
  END IF;
  -- Um toque de cada vez por totem: o segundo espera o primeiro e vê o chamado que ele abriu.
  PERFORM pg_advisory_xact_lock(hashtext('totem_chamado'), v_totem);
  v_tela := CASE WHEN p_tela IN ('inicio', 'mesa', 'cardapio', 'produto', 'observacao', 'pedido', 'confirmarMesa', 'nome',
    'pagamento', 'pix', 'pronto', 'vencido', 'devolucao', 'cancelado', 'semrede') THEN p_tela END;
  -- Travado: um "atendido" da gestão ao mesmo tempo termina antes (e aí o chamado já não está aberto) ou espera este toque.
  SELECT * INTO v_aberto FROM totem_chamado c WHERE c.totem_id = v_totem AND c.fim_em IS NULL FOR UPDATE;
  IF v_aberto.id IS NOT NULL AND v_aberto.criado_em > now() - interval '5 minutes' THEN
    RETURN QUERY SELECT 'ja_chamado'::text, v_aberto.id, v_aberto.criado_em;
    RETURN;
  END IF;
  SELECT max(c.criado_em) INTO v_ultimo FROM totem_chamado c WHERE c.totem_id = v_totem;
  IF v_ultimo IS NOT NULL AND v_ultimo > now() - interval '1 minute' THEN
    -- O último foi atendido há pouco: dentro do minuto, nada novo (H223).
    RETURN QUERY SELECT 'ja_chamado'::text, c.id, c.criado_em FROM totem_chamado c WHERE c.totem_id = v_totem ORDER BY c.id DESC LIMIT 1;
    RETURN;
  END IF;
  IF v_aberto.id IS NOT NULL THEN
    -- Aberto há 5 minutos sem "atendido": fecha como sem resposta (o sistema) e abre outro, com um aviso novo (H222).
    UPDATE totem_chamado c SET fim = 'sem_resposta' WHERE c.id = v_aberto.id AND c.fim_em IS NULL;
    IF NOT FOUND THEN
      -- Atendido no meio do caminho: nada novo.
      RETURN QUERY SELECT 'ja_chamado'::text, v_aberto.id, v_aberto.criado_em;
      RETURN;
    END IF;
  END IF;
  INSERT INTO totem_chamado (totem_id, unidade_id, tela) VALUES (v_totem, v_unid, v_tela) RETURNING id, criado_em INTO v_id, v_em;
  v_onde := CASE v_tela
    WHEN 'inicio' THEN 'no começo do pedido'
    WHEN 'mesa' THEN 'na escolha da mesa'
    WHEN 'confirmarMesa' THEN 'na escolha da mesa'
    WHEN 'cardapio' THEN 'no cardápio'
    WHEN 'produto' THEN 'vendo um produto'
    WHEN 'observacao' THEN 'vendo um produto'
    WHEN 'pedido' THEN 'no resumo do pedido'
    WHEN 'nome' THEN 'no resumo do pedido'
    WHEN 'pagamento' THEN 'no pagamento'
    WHEN 'pix' THEN 'no pagamento'
    WHEN 'pronto' THEN 'depois de pagar'
    WHEN 'vencido' THEN 'com problema no pagamento'
    WHEN 'devolucao' THEN 'com problema no pagamento'
    WHEN 'cancelado' THEN 'com o pedido cancelado'
    WHEN 'semrede' THEN 'com o totem sem internet'
  END;
  -- O horário no fuso da unidade do totem.
  SELECT u.fuso_horario INTO v_fuso FROM unidade u WHERE u.id = v_unid;
  INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados)
  VALUES (
    v_unid, ARRAY['atendente', 'supervisor']::text[], 'totem.chamado',
    left(v_nome || ': um cliente chamou o atendente às ' || to_char(v_em AT TIME ZONE coalesce(v_fuso, 'America/Sao_Paulo'), 'HH24"h"MI')
      || coalesce(' (' || v_onde || ')', '') || '.', 500),
    'urgente', 'operacional', fim_do_aviso(v_unid, now()),
    jsonb_build_object('chamado', v_id::text, 'totemId', v_totem) || CASE WHEN v_tela IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('tela', v_tela) END
  );
  RETURN QUERY SELECT 'chamado'::text, v_id, v_em;
END $$;

-- 3. Permissões (as mesmas listas do papeis-regras.ts, que o papeis.ts aplica a cada implantação). Nenhuma função nova para
--    PUBLIC. Chamar é só do erp_totem. A gestão lê os chamados (sem a tabela inteira para o worker) e só marca o "atendido"
--    (fim e quem; a hora é do banco). O worker e o totem: nenhuma linha da tabela.
REVOKE ALL ON FUNCTION totem_chamado_abrir(text, text), totem_chamado_so_encerra() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON totem_chamado FROM erp_app;
    GRANT SELECT, UPDATE (fim, atendido_por) ON totem_chamado TO erp_app;
    REVOKE EXECUTE ON FUNCTION totem_chamado_abrir(text, text) FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON totem_chamado FROM erp_worker;
    REVOKE EXECUTE ON FUNCTION totem_chamado_abrir(text, text) FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON totem_chamado FROM erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE ALL ON totem_chamado FROM erp_totem;
    GRANT EXECUTE ON FUNCTION totem_chamado_abrir(text, text) TO erp_totem;
  END IF;
END $$;
