/**
 * Dados do teste de tela dos totens (decisão 0066, PR T1a): o lado do aparelho, pelo caminho de verdade (o domínio, como o
 * app do totem fará; a tela do totem ainda usa a fonte fictícia), no papel do totem (`erp_totem`, com login). Modo:
 *   parear <codigo>          o totem digita o código e recebe o token (a saída é só o totem pareado, nunca o token).
 *   parear-e-bater <codigo>  o mesmo e, em seguida, a primeira batida do aparelho (PR T1b, registrarBatimentoDoTotem).
 * Uso: DATABASE_URL=<banco de teste, usuário erp_totem> pnpm exec tsx apps/gestao/testes-tela/totens-dados.ts parear ABCDE-FGHJK
 */
import { criarBanco } from "@erp/banco";
import { parearTotem, registrarBatimentoDoTotem } from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste(\?|$)/.test(url)) throw new Error("DATABASE_URL precisa apontar para um banco que termina em _teste.");
const [modo, codigo] = process.argv.slice(2);
if ((modo !== "parear" && modo !== "parear-e-bater") || !codigo) throw new Error("Uso: parear <codigo> | parear-e-bater <codigo>");
const db = criarBanco(url, 2);
try {
  // IP fictício (documentação, RFC 5737): sem IP o pareamento é recusado (H37).
  const r = await parearTotem(db, { codigo }, { ip: "198.51.100.77" });
  if (modo === "parear-e-bater") await registrarBatimentoDoTotem(db, r.token, { unidadeId: r.totem.unidadeId });
  console.log(JSON.stringify(r.totem));
} finally {
  await db.destroy();
}
