/**
 * Dados do teste de tela das TVs de senhas (decisão 0077, PR 5a): o lado da TV, pelo caminho de verdade (o domínio, como a rota
 * POST /api/painel/parear do app do totem), no papel do totem (`erp_totem`, com login). A gestão não roda o app do totem nos
 * testes de tela. Modo:
 *   parear <codigo>   a TV digita o código e recebe o token (a saída é só a TV pareada, nunca o token).
 * Uso: DATABASE_URL=<banco de teste, usuário erp_totem> pnpm exec tsx apps/gestao/testes-tela/tvs-dados.ts parear ABCDE-FGHJK
 */
import { criarBanco } from "@erp/banco";
import { parearTv } from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste(\?|$)/.test(url)) throw new Error("DATABASE_URL precisa apontar para um banco que termina em _teste.");
const [modo, codigo] = process.argv.slice(2);
if (modo !== "parear" || !codigo) throw new Error("Uso: parear <codigo>");
const db = criarBanco(url, 2);
try {
  // IP fictício (documentação, RFC 5737): sem IP o pareamento é recusado.
  const r = await parearTv(db, { codigo }, { ip: "198.51.100.78" });
  console.log(JSON.stringify(r.tv));
} finally {
  await db.destroy();
}
