// Recria o banco de teste de TELA (erp_tela_teste), aplica migrações e dados fictícios.
// Roda antes de subir o app (veja playwright.config.ts). Nunca mexe em outro banco.
import { criarBanco, ligarPapelDoSite } from "../../../packages/banco/src/index";
import { recriarBancoDeTeste } from "../../../packages/banco/src/migrar";
import { semear, turnosDoDiaTodo } from "../../../packages/dominio/src/semente";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste(\?|$)/.test(url)) throw new Error("DATABASE_URL precisa apontar para um banco que termina em _teste.");
await recriarBancoDeTeste(url);
const db = criarBanco();
// Turnos do dia todo: a tela é testada a qualquer hora.
await turnosDoDiaTodo(db, (await semear(db)).unidadeId);
await db.destroy();
// Login do papel do site (só lê as visões vitrine_*), com a senha sorteada pelo playwright.config.ts.
await ligarPapelDoSite(url, process.env.ERP_SENHA_SITE ?? "");
// Login do papel do formulário Para empresas (só executa registrar_orcamento, migração 0053).
await ligarPapelDoSite(url, process.env.ERP_SENHA_SITE_ORCAMENTO ?? "", "erp_site_orcamento");
console.log("banco de tela pronto");
