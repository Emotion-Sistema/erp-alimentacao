-- 0087: avisos no celular do pedido online (Web Push; E28 parte 3, decisão 0071; RC-08 "Avisos por notificação a cada
-- mudança de etapa").
--
-- Três tabelas novas, nada muda nas que existem:
--   1. loja_aviso_inscricao: o aparelho que pediu os avisos de UM pedido online (o toque em "Avisar no celular"). Guarda o
--      endereço do servidor de push do navegador e as duas chaves públicas dele (RFC 8030 e 8291). Nada disso é segredo
--      nosso, mas é dado do aparelho do cliente: quando a inscrição termina, o worker APAGA o endereço e as chaves (ficam
--      só a hora e o motivo). No pedido de uma conta, a inscrição leva a sessão da conta que pediu: quando a sessão termina
--      ("Sair", "Sair de todos", "Apagar a conta", sessão vencida), os avisos param (a "geração do aparelho", PR 353).
--   2. loja_aviso_inscricao_fim: quando e por que a inscrição terminou (o cliente parou, saiu da conta, o link venceu, o
--      pedido terminou, o servidor de push disse que a inscrição não existe mais ou recusou a chave do servidor). Uma
--      linha por inscrição, nunca muda.
--   3. loja_aviso_envio: cada aviso, UM por etapa e por inscrição (chave única): é isso que impede o aviso repetido quando
--      o worker reinicia ou tenta de novo. Guarda a situação (pendente, enviado, superado por uma etapa mais nova ou
--      porque o pedido voltou, sem inscrição, desistiu depois das tentativas), as tentativas e a próxima tentativa.
--      A chave única não conta o aviso "superado": se a cozinha desfez o "pronto" antes de o aviso sair, quando o pedido
--      fica pronto de novo nasce outro aviso dessa etapa (revisão do PR 363, item 2). Nenhum texto do aviso, nome ou
--      endereço é gravado aqui: o texto é montado na hora do envio, do que o link do pedido já mostra.
--
-- RC-01: nada aqui mexe em pedido, estoque, ticket, pagamento ou entrega. Os avisos só LEEM a etapa (a mesma conta da
-- página do link, decisão 0068) e só gravam nestas três tabelas (e, quando a chave do servidor é recusada sem a prova de
-- que funciona, o alerta da operação na tabela aviso, que já existe).
--
-- Gatilhos (todos com o caminho de busca fixo, como a 0083 pede para o que a loja alcança; nenhum SECURITY DEFINER):
--   - a inscrição nasce coerente com o pedido: pedido de convidado sem sessão; pedido de conta só com uma sessão ATIVA
--     DESSA conta (uma loja comprometida não liga avisos de um pedido da conta a outra pessoa);
--   - a inscrição só muda para APAGAR os dados do aparelho, uma vez, e só depois de terminada;
--   - o fim nunca muda;
--   - o envio só anda para a frente (de pendente para uma situação final), sem trocar de inscrição nem de etapa.
--
-- Quem pode o quê (papeis-regras.ts, aplicado a cada implantação): a loja (erp_loja) só INSERE inscrição e fim e lê
-- poucas colunas (nunca o endereço nem as chaves do aparelho; nunca os envios); o worker lê, insere e muda (apaga os dados
-- do aparelho); a gestão (erp_app) só lê o número e a sessão da inscrição e INSERE o fim (encerra os avisos na exclusão
-- da conta a pedido, LGPD): nunca lê o endereço, as chaves nem os envios, e nunca muda a inscrição.
--
-- Reverter: o .down.sql apaga as três tabelas e as funções dos gatilhos. Só perde as inscrições (os avisos param; o
-- link do pedido continua atualizando sozinho).

CREATE TABLE loja_aviso_inscricao (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- O número público da inscrição: vai dentro do aviso (cifrado para o aparelho) e o aparelho acha por ele o link que
  -- abre ao tocar. Sozinho, não abre nada.
  ref             uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  loja_pedido_id  integer NOT NULL REFERENCES loja_pedido (id),
  sessao_id       bigint REFERENCES cliente_sessao (id),
  endpoint        text CHECK (endpoint ~ '^https://[^/?#@\s]+/' AND length(endpoint) <= 1024),
  p256dh          text CHECK (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth            text CHECK (auth ~ '^[A-Za-z0-9_-]{22}$'),
  -- Resumo (SHA-256) do endereço: acha a mesma inscrição do mesmo aparelho sem a loja ler o endereço.
  endpoint_resumo bytea NOT NULL CHECK (octet_length(endpoint_resumo) = 32),
  -- A etapa que a página mostrava no toque: o aparelho não recebe aviso do que a pessoa já viu.
  etapa_inicial   text NOT NULL CHECK (etapa_inicial IN ('aguardando', 'pago', 'em_preparo', 'pronto', 'pronto_para_retirada', 'saiu_para_entrega')),
  criada_em       timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- Quando o worker apagou o endereço e as chaves (depois do fim).
  limpa_em        timestamptz,
  CONSTRAINT loja_aviso_inscricao_dados CHECK (
    (limpa_em IS NULL AND endpoint IS NOT NULL AND p256dh IS NOT NULL AND auth IS NOT NULL)
    OR (limpa_em IS NOT NULL AND endpoint IS NULL AND p256dh IS NULL AND auth IS NULL))
);
CREATE INDEX loja_aviso_inscricao_pedido ON loja_aviso_inscricao (loja_pedido_id);
CREATE INDEX loja_aviso_inscricao_sessao ON loja_aviso_inscricao (sessao_id) WHERE sessao_id IS NOT NULL;
CREATE INDEX loja_aviso_inscricao_com_dados ON loja_aviso_inscricao (id) WHERE limpa_em IS NULL;

CREATE TABLE loja_aviso_inscricao_fim (
  inscricao_id bigint PRIMARY KEY REFERENCES loja_aviso_inscricao (id),
  -- servidor_recusou: 404/410 (a inscrição não existe mais no servidor de push); chave_recusada: 401/403 (o servidor de
  -- push não aceita a chave deste servidor: o par de chaves foi trocado, ex.: servidor restaurado sem o kit).
  motivo       text NOT NULL CHECK (motivo IN ('cliente', 'saiu_da_conta', 'link_vencido', 'pedido_terminou', 'servidor_recusou', 'chave_recusada')),
  em           timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE loja_aviso_envio (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  inscricao_id bigint NOT NULL REFERENCES loja_aviso_inscricao (id),
  etapa        text NOT NULL CHECK (etapa IN ('pago', 'em_preparo', 'pronto', 'pronto_para_retirada', 'saiu_para_entrega')),
  criado_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  situacao     text NOT NULL DEFAULT 'pendente' CHECK (situacao IN ('pendente', 'enviado', 'superado', 'sem_inscricao', 'desistiu')),
  tentativas   smallint NOT NULL DEFAULT 0 CHECK (tentativas BETWEEN 0 AND 20),
  proxima_em   timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- O código HTTP da última resposta do servidor de push (0: não respondeu). Nada do corpo da resposta.
  resposta     smallint CHECK (resposta BETWEEN 0 AND 999),
  -- Quando chegou essa resposta. A recusa da chave (401/403) só encerra a inscrição se OUTRA inscrição recebeu um aviso
  -- (2xx) DEPOIS da recusa anterior deste aviso (revisão do PR 363, rodada 3, item 1; decisão 0071).
  resposta_em  timestamptz,
  -- O serviço de push do aparelho (pelo endereço; revisão do PR 363, rodada 4, item 6): a prova de que a chave funciona
  -- tem de ser do MESMO serviço (uma versão que assine errado só para a Apple não encerra os iPhones pela prova do Google).
  -- Gravado com a resposta; nada do endereço.
  servico      text CHECK (servico IN ('google', 'mozilla', 'apple', 'microsoft')),
  terminado_em timestamptz,
  CONSTRAINT loja_aviso_envio_fim CHECK ((situacao = 'pendente') = (terminado_em IS NULL))
);
-- Um aviso por etapa e por inscrição, sem contar os superados (ver o item 3 do cabeçalho).
CREATE UNIQUE INDEX loja_aviso_envio_uma_vez ON loja_aviso_envio (inscricao_id, etapa) WHERE situacao <> 'superado';
CREATE INDEX loja_aviso_envio_pendente ON loja_aviso_envio (proxima_em) WHERE situacao = 'pendente';
-- O último aviso que saiu por serviço de push (a prova de que a chave deste servidor funciona, para a recusa da chave).
CREATE INDEX loja_aviso_envio_enviado ON loja_aviso_envio (servico, terminado_em) WHERE situacao = 'enviado';

-- A inscrição nasce coerente com o pedido.
CREATE FUNCTION loja_aviso_inscricao_confere() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  dono integer;
BEGIN
  SELECT o.conta_id INTO dono FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id;
  IF dono IS NULL THEN
    IF NEW.sessao_id IS NOT NULL THEN
      RAISE EXCEPTION 'Pedido de convidado: a inscrição dos avisos não leva sessão de conta.' USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NOT EXISTS (SELECT 1 FROM cliente_sessao s WHERE s.id = NEW.sessao_id AND s.conta_id = dono
                      AND s.encerrada_em IS NULL AND s.expira_em > now()) THEN
    RAISE EXCEPTION 'Pedido da conta: os avisos só com uma sessão ativa da conta dona do pedido.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.limpa_em IS NOT NULL THEN
    RAISE EXCEPTION 'A inscrição nasce com os dados do aparelho.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_aviso_inscricao_confere BEFORE INSERT ON loja_aviso_inscricao
  FOR EACH ROW EXECUTE FUNCTION loja_aviso_inscricao_confere();

-- A inscrição só muda para apagar os dados do aparelho, uma vez, depois de terminada.
CREATE FUNCTION loja_aviso_inscricao_so_limpa() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.ref <> OLD.ref OR NEW.loja_pedido_id <> OLD.loja_pedido_id
     OR NEW.sessao_id IS DISTINCT FROM OLD.sessao_id OR NEW.endpoint_resumo <> OLD.endpoint_resumo
     OR NEW.etapa_inicial <> OLD.etapa_inicial OR NEW.criada_em <> OLD.criada_em
     OR OLD.limpa_em IS NOT NULL OR NEW.limpa_em IS NULL
     OR NEW.endpoint IS NOT NULL OR NEW.p256dh IS NOT NULL OR NEW.auth IS NOT NULL THEN
    RAISE EXCEPTION 'A inscrição dos avisos não muda; só os dados do aparelho são apagados, uma vez.' USING ERRCODE = 'check_violation';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM loja_aviso_inscricao_fim f WHERE f.inscricao_id = OLD.id) THEN
    RAISE EXCEPTION 'Os dados do aparelho só são apagados depois do fim da inscrição.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_aviso_inscricao_so_limpa BEFORE UPDATE ON loja_aviso_inscricao
  FOR EACH ROW EXECUTE FUNCTION loja_aviso_inscricao_so_limpa();

-- O fim nunca muda.
CREATE FUNCTION loja_aviso_inscricao_fim_fixo() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'O fim da inscrição dos avisos não muda.' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER loja_aviso_inscricao_fim_fixo BEFORE UPDATE ON loja_aviso_inscricao_fim
  FOR EACH ROW EXECUTE FUNCTION loja_aviso_inscricao_fim_fixo();

-- O envio só anda para a frente: de pendente (com mais tentativas) para uma situação final, sem trocar de inscrição nem
-- de etapa. Depois de final, não muda mais.
CREATE FUNCTION loja_aviso_envio_so_avanca() RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.inscricao_id <> OLD.inscricao_id OR NEW.etapa <> OLD.etapa OR NEW.criado_em <> OLD.criado_em
     OR OLD.situacao <> 'pendente' OR NEW.tentativas < OLD.tentativas THEN
    RAISE EXCEPTION 'O aviso só anda para a frente (de pendente para enviado, superado, sem inscrição ou desistiu).' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER loja_aviso_envio_so_avanca BEFORE UPDATE ON loja_aviso_envio
  FOR EACH ROW EXECUTE FUNCTION loja_aviso_envio_so_avanca();
