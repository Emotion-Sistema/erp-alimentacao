/**
 * Guarda do financeiro (decisão 0044): as funções que LANÇAM no financeiro não conferem permissão (são do worker e,
 * depois, da parte da sorveteria). Nenhuma rota da API pode chamá-las: este teste lê o código das rotas e recusa.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = join(import.meta.dirname, "..");
const PROIBIDAS = [
  "lancarOrigem",
  "lancarOrigemNa",
  "lancarFechamento",
  "lancarFechamentosConferidos",
  "linhasDoFechamento",
  "avisarContasDosFuncionarios",
  // Os valores a receber do cartão (E30 PR 11): só o worker calcula (sem permissão).
  "lancarValoresAReceber",
  "registrarFalhaDoRecebivel",
];

function arquivos(pasta: string): string[] {
  const lista: string[] = [];
  for (const nome of readdirSync(pasta)) {
    const c = join(pasta, nome);
    if (statSync(c).isDirectory()) lista.push(...arquivos(c));
    else if (/\.(ts|tsx)$/.test(nome)) lista.push(c);
  }
  return lista;
}

describe("as funções que lançam no financeiro não têm rota", () => {
  it("nem as rotas (src/servidor) nem as páginas e rotas do app chamam as funções sem permissão", () => {
    const fontes = [...arquivos(join(RAIZ, "src")), ...arquivos(join(RAIZ, "app"))];
    expect(fontes.length).toBeGreaterThan(50);
    const achados = fontes.flatMap((f) => {
      const texto = readFileSync(f, "utf8");
      return PROIBIDAS.filter((nome) => new RegExp(`\\b${nome}\\b`).test(texto)).map((nome) => `${f.slice(RAIZ.length + 1)}: ${nome}`);
    });
    expect(achados).toEqual([]);
  });
});
