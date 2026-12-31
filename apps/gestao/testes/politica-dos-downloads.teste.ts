/**
 * A política dos arquivos que alguém enviou (anexos, comprovantes, fotos), nos quatro aplicativos: uma regra própria no
 * next.config.ts, DEPOIS da geral, com `default-src 'none'; sandbox; frame-ancestors 'none'` (revisão do PR 787: a regra geral
 * `/:caminho*` trocava a política que a rota manda pela das páginas; conferido com next start e curl em 31/12/2026). O teste de
 * tela downloads-sandbox.spec.ts confere a resposta de verdade. Este trava a configuração e acha rota de arquivo esquecida.
 * Sem banco.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { NextConfig } from "next";
import gestao from "../next.config";
import loja from "../../loja/next.config";
import totem from "../../totem/next.config";
import site from "../../site/next.config";

const APPS = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const POLITICA_DO_DOWNLOAD = "default-src 'none'; sandbox; frame-ancestors 'none'";
type Regra = { source: string; headers: { key: string; value: string }[] };
const csp = (r: Regra) => r.headers.find((h) => h.key.toLowerCase() === "content-security-policy")?.value;

/** As regras do next.config de um aplicativo e as rotas com a política do download, na ordem. */
async function regras(config: NextConfig) {
  const todas = (await config.headers!()) as Regra[];
  const geral = todas.findIndex((r) => r.source === "/:caminho*");
  const downloads = todas.filter((r) => csp(r) === POLITICA_DO_DOWNLOAD);
  return { todas, geral, downloads };
}
/** O arquivo route.ts de uma regra (`/api/x/:id` -> app/api/x/[id]/route.ts). */
const arquivoDaRota = (app: string, source: string) => join(APPS, app, "app", ...source.split("/").filter(Boolean).map((p) => (p.startsWith(":") ? `[${p.slice(1)}]` : p)), "route.ts");
/** O caminho de uma rota pelo arquivo (app/api/x/[id]/route.ts -> /api/x/:id). */
const caminhoDoArquivo = (app: string, arquivo: string) =>
  "/" + relative(join(APPS, app, "app"), dirname(arquivo)).split(sep).map((p) => (p.startsWith("[") ? `:${p.slice(1, -1)}` : p)).join("/");
function rotasDe(pasta: string): string[] {
  const saida: string[] = [];
  for (const n of readdirSync(pasta)) {
    const p = join(pasta, n);
    if (statSync(p).isDirectory()) saida.push(...rotasDe(p));
    else if (n === "route.ts") saida.push(p);
  }
  return saida;
}

describe("a política dos arquivos enviados, no next.config.ts de cada aplicativo", () => {
  for (const [app, config, esperadas] of [
    ["gestao", gestao, 8],
    ["loja", loja, 1],
    ["totem", totem, 1],
    ["site", site, 4],
  ] as const) {
    it(`${app}: as rotas de arquivo têm a política do download, numa regra depois da geral; a geral continua a das páginas`, async () => {
      const { todas, geral, downloads } = await regras(config);
      expect(geral).toBe(0);
      expect(csp(todas[0]!)).toMatch(/^default-src 'self'; /);
      expect(downloads).toHaveLength(esperadas);
      for (const r of downloads) {
        expect(todas.indexOf(r), r.source).toBeGreaterThan(geral);
        // Só a política (os outros cabeçalhos de segurança vêm da geral) e numa rota de verdade, não num caminho largo.
        expect(r.headers, r.source).toHaveLength(1);
        expect(r.source, r.source).not.toMatch(/\*/);
        expect(existsSync(arquivoDaRota(app, r.source)), r.source).toBe(true);
      }
    });
  }

  it("gestão: toda rota que devolve um arquivo (respostaDeFoto, respostaDeArquivo ou o sandbox à mão) está na lista", async () => {
    const rotas = join(APPS, "gestao", "src", "servidor", "rotas");
    // As funções das rotas que devolvem arquivo: o bloco de cada `export const X =` que chama uma das duas respostas.
    const deArquivo = new Set<string>();
    for (const n of readdirSync(rotas)) {
      const texto = readFileSync(join(rotas, n), "utf8");
      for (const bloco of texto.split(/\nexport const /).slice(1)) {
        const nome = /^([A-Za-z0-9_]+)\s*=/.exec(bloco)?.[1];
        // As duas respostas de arquivo, ou uma resposta montada à mão com o sandbox (como a do extrato do banco).
        if (nome && (/respostaDe(Foto|Arquivo)\(/.test(bloco) || /"content-security-policy": "default-src 'none'; sandbox"/.test(bloco))) deArquivo.add(nome);
      }
    }
    expect(deArquivo.size).toBeGreaterThanOrEqual(8);
    const achadas = rotasDe(join(APPS, "gestao", "app", "api"))
      .filter((f) => [...deArquivo].some((nome) => new RegExp(`\\b${nome}\\b`).test(readFileSync(f, "utf8"))))
      .map((f) => caminhoDoArquivo("gestao", f))
      .sort();
    const listadas = (await regras(gestao)).downloads.map((r) => r.source).sort();
    expect(achadas).toEqual(listadas);
  });

  it("site: toda rota que devolve uma foto (image/webp) está na lista", async () => {
    const achadas = rotasDe(join(APPS, "site", "app"))
      .filter((f) => /image\/webp/.test(readFileSync(f, "utf8")))
      .map((f) => caminhoDoArquivo("site", f))
      .sort();
    expect(achadas).toEqual((await regras(site)).downloads.map((r) => r.source).sort());
  });
});
