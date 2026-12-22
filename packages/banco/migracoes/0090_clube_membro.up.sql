-- 0090: Clube E-MOTION, parte 1 (S12, RC-21; decisão 0072). O membro do Clube (cadastro completo da conta do cliente),
-- as regras em versões (adendo da decisão 0024: cada troca vale daqui para frente) e o desconto do aplicativo gravado no
-- pedido online com a versão usada. Só adiciona: nenhuma tabela ou coluna existente perde dado. Reversível (0090 down).
--
-- Dados pessoais do membro (CPF, nascimento, CEP e endereço, alergias) ficam em tabelas próprias, apagadas quando a pessoa
-- sai do Clube ou apaga a conta (LGPD; a mesma exceção ao "nada se apaga" da decisão 0053). O resto é só de inserção.

-- 1. As regras do Clube em versões, só de inserção: o retrato completo do que vale a partir de `vale_desde`. O pedido
--    grava a versão que usou (o passado nunca é recalculado). A gestão grava uma versão nova a cada salvar das regras.
CREATE TABLE clube_regras_versao (
  id                     integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vale_desde             timestamptz NOT NULL DEFAULT clock_timestamp(),
  ligado                 boolean NOT NULL,
  -- Pontos-base: 1000 = 10,00%. Máximo 50% (como clube_regras).
  desconto_pb            integer NOT NULL CHECK (desconto_pb BETWEEN 0 AND 5000),
  todas_as_categorias    boolean NOT NULL,
  -- As categorias que participam (só quando todas_as_categorias = falso), ativas no momento da versão.
  categorias             integer[] NOT NULL DEFAULT '{}' CHECK (cardinality(categorias) <= 200 AND array_position(categorias, NULL) IS NULL),
  teto_desconto_centavos integer CHECK (teto_desconto_centavos BETWEEN 1 AND 999999),
  pontos_por_real        integer NOT NULL CHECK (pontos_por_real BETWEEN 0 AND 100),
  -- Os 7 dias: [{"dia": 1, "modo": "todo_horario", "inicio": null, "fim": null}, ...].
  horarios               jsonb NOT NULL CHECK (jsonb_typeof(horarios) = 'array' AND jsonb_array_length(horarios) = 7),
  -- Quem salvou (nulo só na versão 1, feita por esta migração).
  criada_por             integer REFERENCES usuario (id),
  criada_em              timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX clube_regras_versao_vale ON clube_regras_versao (vale_desde DESC, id DESC);
CREATE TRIGGER clube_regras_versao_so_insercao BEFORE UPDATE OR DELETE ON clube_regras_versao FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_regras_versao_sem_truncate BEFORE TRUNCATE ON clube_regras_versao FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- A versão 1: as regras de hoje (o Clube nasceu desligado na 0018; quem já mexeu na gestão fica com o que salvou).
INSERT INTO clube_regras_versao (vale_desde, ligado, desconto_pb, todas_as_categorias, categorias, teto_desconto_centavos, pontos_por_real, horarios)
SELECT timestamptz '2000-01-01 00:00:00+00', r.ligado, r.desconto_pb, r.todas_as_categorias,
  coalesce((SELECT array_agg(cc.categoria_id ORDER BY cc.categoria_id) FROM clube_categoria cc JOIN categoria c ON c.id = cc.categoria_id
            WHERE cc.ativo AND c.ativo), '{}'),
  r.teto_desconto_centavos, r.pontos_por_real,
  (SELECT jsonb_agg(jsonb_build_object('dia', h.dia, 'modo', h.modo, 'inicio', to_char(h.inicio, 'HH24:MI'), 'fim', to_char(h.fim, 'HH24:MI')) ORDER BY h.dia)
   FROM clube_horario_desconto h)
FROM clube_regras r WHERE r.id = 1;

-- A versão que vale agora (a mais nova já começada).
CREATE FUNCTION clube_versao_vigente() RETURNS integer LANGUAGE sql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT v.id FROM clube_regras_versao v WHERE v.vale_desde <= clock_timestamp() ORDER BY v.vale_desde DESC, v.id DESC LIMIT 1
$$;

-- 2. Quem é do Clube: quando a conta entrou e quando saiu. Sem dado pessoal; só inserção.
CREATE TABLE clube_membro (
  id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conta_id  integer NOT NULL REFERENCES cliente_conta (id),
  entrou_em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX clube_membro_conta ON clube_membro (conta_id, id);
CREATE TABLE clube_membro_fim (
  membro_id integer PRIMARY KEY REFERENCES clube_membro (id),
  -- 'cliente': a pessoa saiu do Clube; 'conta_apagada': apagou a conta (decisão 0053).
  motivo    text NOT NULL CHECK (motivo IN ('cliente', 'conta_apagada')),
  em        timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER clube_membro_so_insercao BEFORE UPDATE OR DELETE ON clube_membro FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_membro_sem_truncate BEFORE TRUNCATE ON clube_membro FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_membro_fim_so_insercao BEFORE UPDATE OR DELETE ON clube_membro_fim FOR EACH ROW EXECUTE FUNCTION recusar_alteracao();
CREATE TRIGGER clube_membro_fim_sem_truncate BEFORE TRUNCATE ON clube_membro_fim FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- Um membro ativo por conta, e nunca numa conta apagada. A trava da conta (a mesma do domínio) faz duas entradas ao mesmo
-- tempo passarem uma de cada vez: a segunda vê a primeira e é recusada.
CREATE FUNCTION clube_membro_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || NEW.conta_id));
  IF NOT EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = NEW.conta_id)
     OR EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = NEW.conta_id) THEN
    RAISE EXCEPTION 'Conta apagada ou inexistente: não entra no Clube.' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = NEW.conta_id
             AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id)) THEN
    RAISE EXCEPTION 'A conta já é do Clube.' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_membro_confere() FROM PUBLIC;
CREATE TRIGGER clube_membro_um_por_conta BEFORE INSERT ON clube_membro FOR EACH ROW EXECUTE FUNCTION clube_membro_confere();

-- 3. O cadastro do Clube (dado pessoal; apagado ao sair do Clube e na exclusão da conta).
--    CPF: só o resumo com a chave do Clube (HMAC, a chave fica no cofre e não no banco; um CPF por conta) e o cifrado
--    (AES-256-GCM com a mesma chave), nunca em claro. Nascimento: 18 anos ou mais pela data da loja (RC-21 §5a).
CREATE TABLE clube_membro_dados (
  conta_id      integer PRIMARY KEY REFERENCES cliente_conta (id),
  cpf_resumo    text NOT NULL CHECK (cpf_resumo ~ '^[0-9a-f]{64}$'),
  cpf_cifrado   text NOT NULL CHECK (length(cpf_cifrado) <= 200 AND cpf_cifrado ~ '^v1\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$'),
  nascimento    date NOT NULL CHECK (nascimento >= date '1900-01-01'),
  cep           text NOT NULL CHECK (cep ~ '^[0-9]{8}$'),
  -- rua, número, complemento, bairro, cidade e UF. Em bytes: o servidor limita a 1000 com uma resposta amigável; o banco
  -- aceita até 2000, acima do máximo que os campos permitem (revisão do PR 365: letras de 2 a 4 bytes).
  endereco      jsonb NOT NULL CHECK (jsonb_typeof(endereco) = 'object' AND octet_length(endereco::text) <= 2000),
  -- Aceitou receber ofertas por notificação do aplicativo (aceite próprio; as campanhas vêm na parte 6).
  ofertas       boolean NOT NULL DEFAULT false,
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX clube_membro_dados_cpf ON clube_membro_dados (cpf_resumo);

CREATE FUNCTION clube_membro_dados_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = NEW.conta_id
                 AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id)) THEN
    RAISE EXCEPTION 'O cadastro do Clube só existe com o membro ativo.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.conta_id <> OLD.conta_id OR NEW.cpf_resumo <> OLD.cpf_resumo OR NEW.cpf_cifrado <> OLD.cpf_cifrado
                           OR NEW.nascimento <> OLD.nascimento) THEN
    RAISE EXCEPTION 'O CPF e o nascimento do membro não mudam (para corrigir, saia do Clube e entre de novo).' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'INSERT' AND NEW.nascimento > (hoje_na_loja() - interval '18 years')::date THEN
    RAISE EXCEPTION 'O Clube é para quem tem 18 anos ou mais.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_membro_dados_confere() FROM PUBLIC;
CREATE TRIGGER clube_membro_dados_confere BEFORE INSERT OR UPDATE ON clube_membro_dados FOR EACH ROW EXECUTE FUNCTION clube_membro_dados_confere();
CREATE TRIGGER clube_membro_dados_sem_truncate BEFORE TRUNCATE ON clube_membro_dados FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- O membro ativo da conta (com o cadastro do Clube e a conta não apagada), ou nulo.
CREATE FUNCTION clube_membro_ativo(p_conta integer) RETURNS integer LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT m.id FROM clube_membro m
  WHERE m.conta_id = p_conta
    AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id)
    AND EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = m.conta_id)
    AND EXISTS (SELECT 1 FROM clube_membro_dados c WHERE c.conta_id = m.conta_id)
  ORDER BY m.id DESC LIMIT 1
$$;

-- 4. As alergias do membro (dado sensível, RC-21 §5a): só com o aceite próprio, depois da última retirada. Códigos do
--    catálogo de alergênicos da casa e "outra" (sem texto livre). Apagadas ao tirar, ao sair do Clube e na exclusão.
CREATE TABLE clube_membro_alergia (
  conta_id      integer PRIMARY KEY REFERENCES cliente_conta (id),
  alergenicos   text[] NOT NULL CHECK (cardinality(alergenicos) <= 30 AND array_position(alergenicos, NULL) IS NULL),
  outra         boolean NOT NULL DEFAULT false,
  atualizado_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  CONSTRAINT clube_membro_alergia_alguma CHECK (cardinality(alergenicos) > 0 OR outra)
);

CREATE FUNCTION clube_membro_alergia_confere() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_aceite timestamptz;
  v_retirada timestamptz;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM clube_membro m WHERE m.conta_id = NEW.conta_id
                 AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id)) THEN
    RAISE EXCEPTION 'Alergias só de membro ativo do Clube.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.conta_id <> OLD.conta_id THEN
    RAISE EXCEPTION 'As alergias não mudam de conta.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT max(a.em) INTO v_aceite FROM cliente_aceite a WHERE a.conta_id = NEW.conta_id AND a.tipo = 'alergias';
  SELECT max(e.em) INTO v_retirada FROM cliente_evento e WHERE e.conta_id = NEW.conta_id AND e.tipo IN ('alergias_retiradas', 'clube_saiu');
  IF v_aceite IS NULL OR (v_retirada IS NOT NULL AND v_aceite <= v_retirada) THEN
    RAISE EXCEPTION 'Alergias só com o aceite próprio (dado sensível).' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(NEW.alergenicos) c WHERE NOT EXISTS (SELECT 1 FROM alergenico x WHERE x.codigo = c AND x.ativo))
     OR cardinality(NEW.alergenicos) <> (SELECT count(DISTINCT c) FROM unnest(NEW.alergenicos) c) THEN
    RAISE EXCEPTION 'Alergia fora da lista de alergênicos da casa (ou repetida).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION clube_membro_alergia_confere() FROM PUBLIC;
CREATE TRIGGER clube_membro_alergia_confere BEFORE INSERT OR UPDATE ON clube_membro_alergia FOR EACH ROW EXECUTE FUNCTION clube_membro_alergia_confere();
CREATE TRIGGER clube_membro_alergia_sem_truncate BEFORE TRUNCATE ON clube_membro_alergia FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 4b. A exclusão a pedido (LGPD) apaga o cadastro do Clube e as alergias da conta JÁ apagada (o fim gravado e sem os dados
--     pessoais), e grava o fim do membro. Função estreita, como loja_conta_apagar_vinculos (0079): a gestão (erp_app) não
--     tem nenhum acesso às duas tabelas (revisão do PR 365, rodada 2), e nem a loja apaga por aqui o cadastro de quem só
--     saiu do Clube (isso é o "sair", com o evento).
CREATE FUNCTION loja_conta_apagar_clube(p_conta integer) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cliente_conta_fim f WHERE f.conta_id = p_conta)
     OR EXISTS (SELECT 1 FROM cliente_dados d WHERE d.conta_id = p_conta) THEN
    RAISE EXCEPTION 'O cadastro do Clube só se apaga por aqui com a conta apagada a pedido.' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('clube_membro:' || p_conta));
  DELETE FROM clube_membro_alergia WHERE conta_id = p_conta;
  DELETE FROM clube_membro_dados WHERE conta_id = p_conta;
  INSERT INTO clube_membro_fim (membro_id, motivo)
  SELECT m.id, 'conta_apagada' FROM clube_membro m
  WHERE m.conta_id = p_conta AND NOT EXISTS (SELECT 1 FROM clube_membro_fim x WHERE x.membro_id = m.id);
END $$;
REVOKE ALL ON FUNCTION loja_conta_apagar_clube(integer) FROM PUBLIC;

-- 5. Aceites e eventos da conta (sem o dado): os do Clube.
ALTER TABLE cliente_aceite DROP CONSTRAINT cliente_aceite_tipo_check;
ALTER TABLE cliente_aceite ADD CONSTRAINT cliente_aceite_tipo_check CHECK (tipo IN ('conta', 'clube', 'alergias', 'ofertas'));
ALTER TABLE cliente_evento DROP CONSTRAINT cliente_evento_tipo_check;
ALTER TABLE cliente_evento ADD CONSTRAINT cliente_evento_tipo_check CHECK (tipo IN ('criada', 'entrou', 'saiu', 'saiu_de_todos', 'dados_mudaram',
  'endereco_mudou', 'funcionario_ligado', 'funcionario_desligado', 'funcionario_errou', 'convenio_pedido', 'convenio_desligado',
  'apagada', 'clube_entrou', 'clube_saiu', 'clube_endereco_mudou', 'clube_ofertas_mudaram', 'alergias_mudaram',
  'alergias_retiradas', 'clube_recusado'));

-- 6. O desconto do Clube no pedido online: o tipo 'clube' e a versão das regras usada (obrigatória só nele).
ALTER TABLE loja_pedido ADD COLUMN clube_versao_id integer REFERENCES clube_regras_versao (id);
ALTER TABLE loja_pedido DROP CONSTRAINT loja_pedido_desconto_tipo_check;
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_desconto_tipo_check CHECK (desconto_tipo IN ('funcionario', 'convenio', 'clube'));
ALTER TABLE loja_pedido ADD CONSTRAINT loja_pedido_clube CHECK ((desconto_tipo IS NOT DISTINCT FROM 'clube') = (clube_versao_id IS NOT NULL));

-- O banco confere o desconto do Clube ao gravar o pedido online (dentro do "Pagar"), como o de funcionário (0080): só de
-- membro ativo, só com a versão que vale agora e ligada, e nunca acima do percentual nem do teto. A base é a soma dos itens
-- do próprio pedido (já gravados no "Pagar") que participam: categoria ATIVA e, se a versão não vale para todas, uma das
-- categorias dela (revisão do PR 365, item 7). O horário é do domínio (risco aceito na decisão 0072).
CREATE FUNCTION loja_pedido_confere_desconto_clube() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v record;
  v_base bigint;
BEGIN
  IF NEW.desconto_tipo IS DISTINCT FROM 'clube' THEN
    RETURN NEW;
  END IF;
  IF NEW.conta_id IS NULL OR clube_membro_ativo(NEW.conta_id) IS NULL THEN
    RAISE EXCEPTION 'Desconto do Clube sem membro ativo: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO v FROM clube_regras_versao x WHERE x.id = NEW.clube_versao_id;
  IF v.id IS DISTINCT FROM clube_versao_vigente() OR NOT v.ligado OR v.desconto_pb <= 0 THEN
    RAISE EXCEPTION 'Desconto do Clube com regra que não vale agora: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  SELECT coalesce(sum(i.total_centavos), 0) INTO v_base
  FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id JOIN produto p ON p.id = i.produto_id JOIN categoria c ON c.id = p.categoria_id
  WHERE r.pedido_id = NEW.pedido_id AND i.removido_em IS NULL AND c.ativo AND (v.todas_as_categorias OR c.id = ANY(v.categorias));
  v_base := least(v_base, NEW.subtotal_centavos::bigint);
  IF NEW.desconto_centavos > (v_base * v.desconto_pb) / 10000
     OR (v.teto_desconto_centavos IS NOT NULL AND NEW.desconto_centavos > v.teto_desconto_centavos) THEN
    RAISE EXCEPTION 'Desconto do Clube acima do percentual ou do teto: o pedido online não é gravado.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION loja_pedido_confere_desconto_clube() FROM PUBLIC;
CREATE TRIGGER loja_pedido_desconto_clube BEFORE INSERT ON loja_pedido FOR EACH ROW EXECUTE FUNCTION loja_pedido_confere_desconto_clube();

-- 7. Permissões (os papéis de sempre; o papeis.ts reaplica a cada implantação a partir de papeis-regras.ts).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    GRANT SELECT, INSERT, UPDATE ON clube_regras_versao, clube_membro, clube_membro_fim TO erp_app;
    -- O cadastro do Clube e as alergias: a gestão não tem NENHUM acesso (revisão do PR 365, rodadas 1 e 2; nem o número da
    -- conta, que cruzado com cliente_dados daria a lista de quem tem alergia). A exclusão a pedido apaga pela função
    -- loja_conta_apagar_clube.
    REVOKE ALL ON clube_membro_dados, clube_membro_alergia FROM erp_app;
    REVOKE SELECT (conta_id) ON clube_membro_dados, clube_membro_alergia FROM erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON clube_membro_dados, clube_membro_alergia FROM erp_worker;
  END IF;
END $$;
