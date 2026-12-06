import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const RAIZ = join(import.meta.dirname, "..", "..", "..");
// publico.css: tema escuro dos apps do cliente (decisão 0019), também é arquivo de tema.
const PERMITIDOS = new Set([
  "packages/interface/src/tema.css",
  "packages/interface/src/publico.css",
  "packages/interface/src/cores.ts",
]);
// Faixas do site que ficam iguais no claro e no escuro (decisão 0040); contraste em cores-do-site.teste.ts.
// Aqui só vale cor como valor de uma variável --site-*; qualquer outra cor solta no arquivo reprova.
const SO_VARIAVEIS_DO_SITE = "apps/site/app/tema-do-site.css";
const DECLARACAO_DO_SITE = /^\s*--site-[a-z0-9-]+:\s*#[0-9a-fA-F]{3,8};\s*(\/\*(.*)\*\/)?\s*$/;
const COR = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;

function arquivos(pasta: string, saida: string[] = []): string[] {
  let nomes: string[];
  try {
    nomes = readdirSync(pasta);
  } catch {
    return saida;
  }
  for (const n of nomes) {
    if (n === "node_modules" || n === ".next") continue;
    const caminho = join(pasta, n);
    if (statSync(caminho).isDirectory()) arquivos(caminho, saida);
    else if (/\.(css|ts|tsx|js|mjs)$/.test(n)) saida.push(caminho);
  }
  return saida;
}

describe("nenhuma cor fixa fora do tema", () => {
  it("só os arquivos de tema têm cor escrita", () => {
    const pastas = [join(RAIZ, "packages/interface/src")];
    for (const app of readdirSync(join(RAIZ, "apps"))) {
      pastas.push(
        join(RAIZ, "apps", app, "app"),
        join(RAIZ, "apps", app, "src"),
      );
    }
    const achados: string[] = [];
    for (const f of pastas.flatMap((p) => arquivos(p))) {
      const rel = relative(RAIZ, f).split(sep).join("/");
      if (PERMITIDOS.has(rel)) continue;
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((linha, i) => {
          if (!COR.test(linha)) return;
          if (rel === SO_VARIAVEIS_DO_SITE) {
            const d = DECLARACAO_DO_SITE.exec(linha);
            // Declaração --site-*: #cor; e o comentário do fim da linha sem outra cor.
            if (d && !COR.test(d[2] ?? "")) return;
          }
          achados.push(`${rel}:${i + 1}: ${linha.trim()}`);
        });
    }
    expect(achados).toEqual([]);
  });
});
