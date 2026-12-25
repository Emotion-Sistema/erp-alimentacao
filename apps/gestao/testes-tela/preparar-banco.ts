// Recria o banco de teste de TELA (erp_tela_teste), aplica migrações e dados fictícios.
// Roda antes de subir o app (veja playwright.config.ts). Nunca mexe em outro banco.
import { criarBanco, ligarPapelDoSite, sql } from "../../../packages/banco/src/index";
import { recriarBancoDeTeste } from "../../../packages/banco/src/migrar";
import { semear, turnosDoDiaTodo } from "../../../packages/dominio/src/semente";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste(\?|$)/.test(url)) throw new Error("DATABASE_URL precisa apontar para um banco que termina em _teste.");
await recriarBancoDeTeste(url);
const db = criarBanco();
// Turnos do dia todo: a tela é testada a qualquer hora.
await turnosDoDiaTodo(db, (await semear(db)).unidadeId);
// Só neste banco de tela: quem entra fica "no turno" por um dia. Sem isso, um teste que entrava pouco antes das 12:00
// ou da meia-noite (a troca de turno da semente) via, no meio do caminho, o aviso "Seu turno acabou" com o campo de
// senha, e o teste mudava de resultado conforme a hora. O teste do próprio aviso força o fim do turno na sessão dele.
// "Continuo no turno" grava o próprio fim (não fica nulo) e não é trocado.
await sql`
  CREATE FUNCTION teste_sessao_no_turno() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    NEW.turno_ate := coalesce(NEW.turno_ate, now() + interval '1 day');
    RETURN NEW;
  END $$`.execute(db);
await sql`CREATE TRIGGER teste_sessao_no_turno BEFORE INSERT ON sessao FOR EACH ROW EXECUTE FUNCTION teste_sessao_no_turno()`.execute(db);
// Só neste banco de tela: os testes enviam muitos pedidos de orçamento do mesmo endereço e contam um aviso por pedido. O teto
// por hora e o aviso agrupado (migração 0132) são testados em packages/dominio/testes/empresas.teste.ts.
await sql`UPDATE empresa_orcamento_teto SET por_origem_hora = 100000, geral_hora = 1000000, janela_aviso_min = 0`.execute(db);
await db.destroy();
// Login do papel do site (só lê as visões vitrine_*), com a senha sorteada pelo playwright.config.ts.
await ligarPapelDoSite(url, process.env.ERP_SENHA_SITE ?? "");
// Login do papel do formulário Para empresas (só executa registrar_orcamento, migração 0053).
await ligarPapelDoSite(url, process.env.ERP_SENHA_SITE_ORCAMENTO ?? "", "erp_site_orcamento");
// Login e permissões do papel da loja pública (só o que a loja online e a mesa usam; decisão 0059): a loja de teste roda nele.
await ligarPapelDoSite(url, process.env.ERP_SENHA_LOJA ?? "", "erp_loja");
// Login e permissões do papel do totem (só as funções do aparelho; decisão 0066): o teste dos totens pareia por ele.
await ligarPapelDoSite(url, process.env.ERP_SENHA_TOTEM ?? "", "erp_totem");
console.log("banco de tela pronto");
