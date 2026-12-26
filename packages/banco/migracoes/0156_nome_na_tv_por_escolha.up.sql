-- Nome na TV só por escolha (plano "senha para todo pedido", PR 3; decisão D7 do responsável, 26/12/2026; LGPD; adendo de
-- 26/12/2026 à H4 da decisão 0066).
--
-- A TV da retirada mostra a senha do dia. O primeiro nome só aparece junto quando a pessoa ESCOLHE (no totem, na tela do nome;
-- no app, no "Pagar" da loja online; no balcão, o atendente pergunta no novo pedido da gestão). Sem o sim, só a senha.
-- Nada novo é guardado além do sim ou não: o nome já era do pedido (pedido.nome); a TV nunca recebe o sobrenome.
--
-- Regras do banco:
--   - `pedido.nome_na_tv` nasce falso (o pedido de antes desta migração também fica falso: só a senha na TV);
--   - só vale com o nome (sem nome não há o que mostrar);
--   - gravado SÓ quando o pedido nasce: depois, ninguém liga nem desliga (RC-17; nem o dono do banco pela aplicação). O
--     gatilho pedido_imutavel (0137) já recusa mudar o pedido; este é a trava própria, com a mensagem certa;
--   - o papel do totem ganha só a INSERÇÃO da coluna (no pedido que ele cria; mudar ele não pode, nem por coluna).

ALTER TABLE pedido ADD COLUMN nome_na_tv boolean NOT NULL DEFAULT false;
ALTER TABLE pedido ADD CONSTRAINT pedido_nome_na_tv_com_nome CHECK (NOT nome_na_tv OR nome IS NOT NULL);
COMMENT ON COLUMN pedido.nome_na_tv IS
  'A pessoa escolheu mostrar o primeiro nome na TV da retirada (totem, app ou balcão). Falso: só a senha. Gravado só ao nascer.';

CREATE FUNCTION pedido_nome_na_tv_so_ao_nascer() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.nome_na_tv IS DISTINCT FROM OLD.nome_na_tv THEN
    RAISE EXCEPTION 'O nome na TV é escolhido só quando o pedido nasce: depois não muda (RC-17).' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION pedido_nome_na_tv_so_ao_nascer() FROM PUBLIC;
-- "a_" no nome: roda antes do pedido_imutavel (ordem alfabética), para a recusa dizer o motivo certo.
CREATE TRIGGER a_pedido_nome_na_tv_so_ao_nascer BEFORE UPDATE ON pedido FOR EACH ROW EXECUTE FUNCTION pedido_nome_na_tv_so_ao_nascer();

-- O totem marca o sim só no pedido que ele mesmo cria (INSERT por coluna; a lista de papeis-regras.ts, TABELAS_DO_TOTEM, é a
-- fonte e o papeis.ts reaplica a cada implantação; aqui vale já nesta migração).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_totem') THEN
    GRANT INSERT (nome_na_tv) ON pedido TO erp_totem;
  END IF;
END $$;
