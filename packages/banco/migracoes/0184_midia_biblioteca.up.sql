-- A biblioteca de mídia das TVs (E34, PR 1; decisão 0081; RC-02). Vídeos e imagens autorizados, guardados NO PostgreSQL em
-- pedaços de 1 MB (hipótese H1 do plano, aprovada em 29/12/2026: a decisão 0003 segue valendo; desvio pequeno do "armazenamento
-- próprio para mídia" do RC-02, registrado na 0081 e no adendo da 0003):
--   - tetos no banco: 50 MB por vídeo, 2 MB por imagem (já refeita em WebP pelo servidor) e 2 GB somando tudo o que está
--     guardado (enviando, pronto e inativo). O teto total é conferido com uma trava só da biblioteca, então dois envios ao
--     mesmo tempo não passam juntos do teto;
--   - o vídeo chega em pedaços, na ordem que for: cada pedaço tem o tamanho exato que o tamanho declarado pede (1 MB, menos o
--     último), só entra enquanto o envio está aberto (1 hora pelo relógio do banco) e nunca muda. Para ficar "pronto", o banco
--     confere de novo que todos os pedaços chegaram e que a impressão (sha256) do arquivo montado é a declarada;
--   - o vídeo NÃO é convertido (o RC-02 proíbe converter no servidor): fica como chegou. O servidor só lê do próprio arquivo a
--     duração, o tamanho em pixels, a codificação e se tem som (e a TV toca sempre sem som, resposta de 29/12/2026);
--   - "tenho autorização de uso" (H8): obrigatório, com quem marcou e quando;
--   - validade por dia (de, até; os dois inclusive, no fuso da unidade); sem validade, não vence;
--   - nada se apaga (RC-17): tirar da biblioteca deixa o arquivo inativo. A exceção são os BYTES de um envio que não terminou
--     (desistiu, venceu ou foi recusado na conferência): o registro fica, com quem, quando e a impressão; os pedaços saem, para
--     não ocupar o teto. O gatilho só deixa apagar pedaço de envio abandonado.
-- Quem pode: `midia.editar` (sócios, administrador, gerente e programador; H5), conferido no domínio. Só a gestão (erp_app)
-- lê e grava; o worker, a loja, o site e o totem não leem nada daqui (a TV de mídia recebe a programação pelo PR 2, por uma
-- função estreita).

-- Tabelas novas com chave estrangeira para usuario e unidade: com uma transação parada na frente, desiste em 5 segundos em
-- vez de segurar as vendas esperando a vez (como a 0157).
SET LOCAL lock_timeout = '5s';

-- 1. Os arquivos da biblioteca, por unidade.
CREATE TABLE midia_arquivo (
  id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  unidade_id         integer NOT NULL REFERENCES unidade (id),
  tipo               text NOT NULL CHECK (tipo IN ('imagem', 'video')),
  nome               text NOT NULL CHECK (nome = btrim(nome) AND char_length(nome) BETWEEN 2 AND 80),
  -- O tamanho guardado: o vídeo como chegou; a imagem já refeita em WebP.
  bytes              bigint NOT NULL CHECK (bytes >= 1),
  sha256             text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  situacao           text NOT NULL DEFAULT 'enviando' CHECK (situacao IN ('enviando', 'pronto', 'abandonado', 'inativo')),
  criado_em          timestamptz NOT NULL DEFAULT clock_timestamp(),
  criado_por         integer NOT NULL REFERENCES usuario (id),
  envio_expira_em    timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- "Tenho autorização de uso" (H8): quem marcou e quando (a hora do banco).
  uso_autorizado_por integer NOT NULL REFERENCES usuario (id),
  uso_autorizado_em  timestamptz NOT NULL DEFAULT clock_timestamp(),
  valido_de          date,
  valido_ate         date,
  -- Lido do arquivo na conferência (pronto).
  largura            integer CHECK (largura BETWEEN 1 AND 8192),
  altura             integer CHECK (altura BETWEEN 1 AND 8192),
  orientacao         text GENERATED ALWAYS AS (CASE WHEN largura IS NULL OR altura IS NULL THEN NULL WHEN altura > largura THEN 'em_pe' ELSE 'deitada' END) STORED,
  duracao_ms         integer CHECK (duracao_ms BETWEEN 1000 AND 1800000),
  codificacao        text CHECK (codificacao ~ '^[a-z0-9]{4}$'),
  tem_audio          boolean,
  miniatura          bytea CHECK (octet_length(miniatura) BETWEEN 1 AND 65536),
  pronto_em          timestamptz,
  abandonado_em      timestamptz,
  abandono           text CHECK (abandono IN ('desistiu', 'venceu', 'recusado')),
  inativado_em       timestamptz,
  inativado_por      integer REFERENCES usuario (id),
  CONSTRAINT midia_arquivo_teto CHECK ((tipo = 'video' AND bytes <= 52428800) OR (tipo = 'imagem' AND bytes <= 2097152)),
  CONSTRAINT midia_arquivo_validade CHECK (valido_ate IS NULL OR valido_de IS NULL OR valido_ate >= valido_de),
  CONSTRAINT midia_arquivo_prazo CHECK (envio_expira_em > criado_em AND envio_expira_em <= criado_em + interval '1 hour'),
  CONSTRAINT midia_arquivo_lido CHECK (
    (situacao IN ('pronto', 'inativo')) = (pronto_em IS NOT NULL)
    AND (pronto_em IS NULL) = (largura IS NULL) AND (largura IS NULL) = (altura IS NULL)
  ),
  CONSTRAINT midia_arquivo_do_video CHECK (
    CASE WHEN tipo = 'imagem' THEN duracao_ms IS NULL AND codificacao IS NULL AND tem_audio IS NULL AND (pronto_em IS NULL OR miniatura IS NOT NULL)
         ELSE (pronto_em IS NULL) = (duracao_ms IS NULL) AND (duracao_ms IS NULL) = (codificacao IS NULL) AND (codificacao IS NULL) = (tem_audio IS NULL)
    END
  ),
  CONSTRAINT midia_arquivo_abandonado CHECK ((situacao = 'abandonado') = (abandonado_em IS NOT NULL) AND (abandonado_em IS NULL) = (abandono IS NULL)),
  CONSTRAINT midia_arquivo_inativo CHECK ((situacao = 'inativo') = (inativado_em IS NOT NULL) AND (inativado_em IS NULL) = (inativado_por IS NULL))
);
-- O mesmo arquivo (a mesma impressão) não entra duas vezes na biblioteca da unidade enquanto vale (enviando ou pronto).
CREATE UNIQUE INDEX midia_arquivo_sem_repetir ON midia_arquivo (unidade_id, sha256) WHERE situacao IN ('enviando', 'pronto');
CREATE INDEX midia_arquivo_unidade ON midia_arquivo (unidade_id, situacao, criado_em);
CREATE INDEX midia_arquivo_envio_aberto ON midia_arquivo (envio_expira_em) WHERE situacao = 'enviando';

-- 2. Os pedaços do arquivo (1 MB cada, menos o último). Já vêm comprimidos (vídeo e WebP): guardados fora da linha e sem
--    tentar comprimir de novo.
CREATE TABLE midia_pedaco (
  arquivo_id  integer NOT NULL REFERENCES midia_arquivo (id),
  ordem       integer NOT NULL CHECK (ordem BETWEEN 0 AND 49),
  conteudo    bytea NOT NULL CHECK (octet_length(conteudo) BETWEEN 1 AND 1048576),
  recebido_em timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (arquivo_id, ordem)
);
ALTER TABLE midia_pedaco ALTER COLUMN conteudo SET STORAGE EXTERNAL;

-- 3. O arquivo novo: a hora e o prazo do envio são do banco, nasce "enviando" sem nada lido, e o teto de 2 GB é conferido
--    com a trava da biblioteca (dois envios ao mesmo tempo esperam a vez um do outro; cada comando do gatilho vê o que o
--    outro gravou ao terminar).
CREATE FUNCTION midia_arquivo_novo() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  guardado bigint;
BEGIN
  NEW.criado_em := clock_timestamp();
  NEW.envio_expira_em := NEW.criado_em + interval '1 hour';
  NEW.uso_autorizado_em := NEW.criado_em;
  NEW.situacao := 'enviando';
  NEW.largura := NULL; NEW.altura := NULL; NEW.duracao_ms := NULL; NEW.codificacao := NULL; NEW.tem_audio := NULL;
  NEW.miniatura := NULL; NEW.pronto_em := NULL; NEW.abandonado_em := NULL; NEW.abandono := NULL;
  NEW.inativado_em := NULL; NEW.inativado_por := NULL;
  IF NEW.uso_autorizado_por IS DISTINCT FROM NEW.criado_por THEN
    RAISE EXCEPTION 'Quem envia é quem marca "tenho autorização de uso".' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('midia_arquivo_teto_total'));
  SELECT coalesce(sum(bytes), 0) INTO guardado FROM midia_arquivo WHERE situacao <> 'abandonado';
  IF guardado + NEW.bytes > 2147483648 THEN
    RAISE EXCEPTION 'A biblioteca de mídia passou do teto de 2 GB.' USING ERRCODE = 'check_violation', CONSTRAINT = 'midia_teto_total';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER midia_arquivo_novo BEFORE INSERT ON midia_arquivo FOR EACH ROW EXECUTE FUNCTION midia_arquivo_novo();

-- 4. Só os passos permitidos (RC-17): enviando -> pronto (com todos os pedaços e a impressão certa) ou abandonado; pronto ->
--    inativo. No pronto, só o nome e a validade mudam. Abandonado e inativo não mudam mais. Nada se apaga.
CREATE FUNCTION midia_arquivo_so_avanca() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  esperados integer;
  chegaram  integer;
  total     bigint;
  impressao text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'tabela só de inserção: % em % recusado', TG_OP, TG_TABLE_NAME USING ERRCODE = 'check_violation';
  END IF;
  IF (NEW.id, NEW.unidade_id, NEW.tipo, NEW.bytes, NEW.sha256, NEW.criado_em, NEW.criado_por, NEW.envio_expira_em, NEW.uso_autorizado_por, NEW.uso_autorizado_em)
     IS DISTINCT FROM (OLD.id, OLD.unidade_id, OLD.tipo, OLD.bytes, OLD.sha256, OLD.criado_em, OLD.criado_por, OLD.envio_expira_em, OLD.uso_autorizado_por, OLD.uso_autorizado_em) THEN
    RAISE EXCEPTION 'O arquivo da biblioteca não muda (tire e envie outro).' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.situacao IN ('abandonado', 'inativo') THEN
    RAISE EXCEPTION 'Arquivo % não muda mais.', OLD.situacao USING ERRCODE = 'check_violation';
  END IF;
  -- O que foi lido do arquivo só entra na passagem para pronto.
  IF NOT (OLD.situacao = 'enviando' AND NEW.situacao = 'pronto')
     AND (NEW.largura, NEW.altura, NEW.duracao_ms, NEW.codificacao, NEW.tem_audio, NEW.miniatura, NEW.pronto_em)
         IS DISTINCT FROM (OLD.largura, OLD.altura, OLD.duracao_ms, OLD.codificacao, OLD.tem_audio, OLD.miniatura, OLD.pronto_em) THEN
    RAISE EXCEPTION 'O que foi lido do arquivo não muda.' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.situacao IS DISTINCT FROM OLD.situacao THEN
    IF OLD.situacao = 'enviando' AND NEW.situacao = 'pronto' THEN
      IF clock_timestamp() > OLD.envio_expira_em THEN
        RAISE EXCEPTION 'O envio passou do prazo.' USING ERRCODE = 'check_violation', CONSTRAINT = 'midia_envio_vencido';
      END IF;
      esperados := ((OLD.bytes + 1048575) / 1048576)::integer;
      SELECT count(*), coalesce(sum(octet_length(conteudo)), 0), encode(sha256(coalesce(string_agg(conteudo, ''::bytea ORDER BY ordem), ''::bytea)), 'hex')
        INTO chegaram, total, impressao FROM midia_pedaco WHERE arquivo_id = OLD.id;
      IF chegaram <> esperados OR total <> OLD.bytes OR impressao <> OLD.sha256 THEN
        RAISE EXCEPTION 'O arquivo não chegou inteiro (faltam pedaços ou a impressão não bate).' USING ERRCODE = 'check_violation', CONSTRAINT = 'midia_arquivo_inteiro';
      END IF;
      NEW.pronto_em := clock_timestamp();
    ELSIF OLD.situacao = 'enviando' AND NEW.situacao = 'abandonado' THEN
      NEW.abandonado_em := clock_timestamp();
      IF (NEW.nome, NEW.valido_de, NEW.valido_ate) IS DISTINCT FROM (OLD.nome, OLD.valido_de, OLD.valido_ate) THEN
        RAISE EXCEPTION 'Envio abandonado não muda de nome nem de validade.' USING ERRCODE = 'check_violation';
      END IF;
    ELSIF OLD.situacao = 'pronto' AND NEW.situacao = 'inativo' THEN
      NEW.inativado_em := clock_timestamp();
      IF (NEW.nome, NEW.valido_de, NEW.valido_ate) IS DISTINCT FROM (OLD.nome, OLD.valido_de, OLD.valido_ate) THEN
        RAISE EXCEPTION 'Ao tirar o arquivo, o nome e a validade ficam como estavam.' USING ERRCODE = 'check_violation';
      END IF;
    ELSE
      RAISE EXCEPTION 'Passo não permitido: % para %.', OLD.situacao, NEW.situacao USING ERRCODE = 'check_violation';
    END IF;
  ELSIF (NEW.abandonado_em, NEW.abandono, NEW.inativado_em, NEW.inativado_por) IS DISTINCT FROM (OLD.abandonado_em, OLD.abandono, OLD.inativado_em, OLD.inativado_por) THEN
    RAISE EXCEPTION 'O fim do arquivo só vem com a mudança de situação.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER midia_arquivo_so_avanca BEFORE UPDATE OR DELETE ON midia_arquivo FOR EACH ROW EXECUTE FUNCTION midia_arquivo_so_avanca();
CREATE TRIGGER midia_arquivo_sem_truncate BEFORE TRUNCATE ON midia_arquivo FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 5. O pedaço: só no envio aberto (trava o arquivo para não cruzar com a conclusão ou a desistência), na posição certa e com
--    o tamanho exato. Nunca muda. Sai só de envio abandonado (os bytes de quem não terminou).
CREATE FUNCTION midia_pedaco_confere() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a         record;
  esperados integer;
  tamanho   bigint;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'O pedaço do arquivo não muda.' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    IF NOT EXISTS (SELECT 1 FROM midia_arquivo WHERE id = OLD.arquivo_id AND situacao = 'abandonado') THEN
      RAISE EXCEPTION 'Só sai pedaço de envio abandonado.' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  SELECT situacao, bytes, envio_expira_em INTO a FROM midia_arquivo WHERE id = NEW.arquivo_id FOR SHARE;
  IF NOT FOUND OR a.situacao <> 'enviando' THEN
    RAISE EXCEPTION 'O envio deste arquivo não está aberto.' USING ERRCODE = 'check_violation', CONSTRAINT = 'midia_envio_fechado';
  END IF;
  IF clock_timestamp() > a.envio_expira_em THEN
    RAISE EXCEPTION 'O envio passou do prazo.' USING ERRCODE = 'check_violation', CONSTRAINT = 'midia_envio_vencido';
  END IF;
  esperados := ((a.bytes + 1048575) / 1048576)::integer;
  IF NEW.ordem >= esperados THEN
    RAISE EXCEPTION 'Pedaço fora do arquivo.' USING ERRCODE = 'check_violation', CONSTRAINT = 'midia_pedaco_tamanho';
  END IF;
  tamanho := CASE WHEN NEW.ordem < esperados - 1 THEN 1048576 ELSE a.bytes - (esperados - 1)::bigint * 1048576 END;
  IF octet_length(NEW.conteudo) <> tamanho THEN
    RAISE EXCEPTION 'Pedaço com tamanho errado.' USING ERRCODE = 'check_violation', CONSTRAINT = 'midia_pedaco_tamanho';
  END IF;
  NEW.recebido_em := clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER midia_pedaco_confere BEFORE INSERT OR UPDATE OR DELETE ON midia_pedaco FOR EACH ROW EXECUTE FUNCTION midia_pedaco_confere();
CREATE TRIGGER midia_pedaco_sem_truncate BEFORE TRUNCATE ON midia_pedaco FOR EACH STATEMENT EXECUTE FUNCTION recusar_alteracao();

-- 6. Permissões. Nenhuma função nova para PUBLIC (as três são só de gatilho). Só a gestão lê e grava, nas colunas dela; o
--    worker, a loja, o site e o totem, nada. Se os papéis já existem, aplica agora (a cada implantação o papeis.ts aplica de
--    novo, pelas listas do papeis-regras.ts).
REVOKE ALL ON FUNCTION midia_arquivo_novo(), midia_arquivo_so_avanca(), midia_pedaco_confere() FROM PUBLIC;
REVOKE ALL ON midia_arquivo, midia_pedaco FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN
    REVOKE ALL ON midia_arquivo, midia_pedaco FROM erp_app;
    GRANT SELECT,
      INSERT (unidade_id, tipo, nome, bytes, sha256, criado_por, uso_autorizado_por, valido_de, valido_ate),
      UPDATE (nome, valido_de, valido_ate, situacao, largura, altura, duracao_ms, codificacao, tem_audio, miniatura, abandono, inativado_por)
      ON midia_arquivo TO erp_app;
    GRANT SELECT, INSERT (arquivo_id, ordem, conteudo), DELETE ON midia_pedaco TO erp_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN
    REVOKE ALL ON midia_arquivo, midia_pedaco FROM erp_worker;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN
    REVOKE ALL ON midia_arquivo, midia_pedaco FROM erp_loja;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site') THEN
    REVOKE ALL ON midia_arquivo, midia_pedaco FROM erp_site;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    REVOKE ALL ON midia_arquivo, midia_pedaco FROM erp_totem;
  END IF;
END $$;
