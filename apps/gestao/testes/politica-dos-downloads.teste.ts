/**
 * A política dos arquivos que alguém enviou (anexos, comprovantes, fotos), nos quatro aplicativos: uma regra própria no
 * next.config.ts, DEPOIS da geral, com `default-src 'none'; sandbox; frame-ancestors 'none'` (revisão do PR 787: a regra geral
 * `/:caminho*` trocava a política que a rota manda pela das páginas; conferido com next start e curl em 31/12/2026). O teste de
 * tela downloads-sandbox.spec.ts confere a resposta de verdade. Este trava a configuração e acha rota de arquivo esquecida: toda
 * resposta binária (no servidor e nas rotas de cada aplicativo) precisa estar na lista ou numa exceção curta (revisão do PR 801).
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

/** Os arquivos .ts de uma pasta (sem os testes). */
function fontes(pasta: string): string[] {
  if (!existsSync(pasta)) return [];
  const saida: string[] = [];
  for (const n of readdirSync(pasta)) {
    const p = join(pasta, n);
    if (statSync(p).isDirectory()) {
      if (!/^testes/.test(n)) saida.push(...fontes(p));
    } else if (/\.tsx?$/.test(n)) saida.push(p);
  }
  return saida;
}
/** O corpo que não é arquivo: JSON, texto fixo ou nenhum. Qualquer outro (bytes, Buffer, texto montado) conta como arquivo. */
const CORPO_QUE_NAO_E_ARQUIVO = /^(JSON\.stringify\(|null\b|["'`])/;
/** As declarações de primeiro nível do arquivo (o nome e o trecho de cada uma). */
function declaracoes(texto: string): { nome: string; trecho: string }[] {
  const inicio = /^(?:export )?(?:const|let|(?:async )?function) ([A-Za-z0-9_]+)/gm;
  const marcas = [...texto.matchAll(inicio)].map((m) => ({ nome: m[1]!, em: m.index! }));
  return marcas.map((m, i) => ({ nome: m.nome, trecho: texto.slice(m.em, marcas[i + 1]?.em ?? texto.length) }));
}
const temRespostaBinaria = (trecho: string) =>
  [...trecho.matchAll(/new Response\(\s*/g)].some((m) => !CORPO_QUE_NAO_E_ARQUIVO.test(trecho.slice(m.index! + m[0].length)));
/**
 * As rotas (route.ts) de um aplicativo que devolvem um arquivo: as que montam a resposta binária direto, e as que importam uma
 * função do servidor que a monta (ou que chama outra que monta, até não achar mais nenhuma).
 */
function rotasComRespostaBinaria(app: string, servidor: readonly string[]): string[] {
  const doServidor = servidor.flatMap((p) => fontes(join(APPS, app, p))).flatMap((f) => declaracoes(readFileSync(f, "utf8")));
  const produtoras = new Set(doServidor.filter((d) => temRespostaBinaria(d.trecho)).map((d) => d.nome));
  for (let antes = -1; antes !== produtoras.size; ) {
    antes = produtoras.size;
    for (const d of doServidor) if ([...produtoras].some((p) => new RegExp(`\\b${p}\\(`).test(d.trecho))) produtoras.add(d.nome);
  }
  return rotasDe(join(APPS, app, "app"))
    .filter((f) => {
      const texto = readFileSync(f, "utf8");
      const importadas = [...texto.matchAll(/import\s*\{([^}]*)\}\s*from/g)].flatMap((m) => m[1]!.split(",").map((x) => x.trim().split(/\s+as\s+/)[0]!));
      return temRespostaBinaria(texto) || importadas.some((n) => produtoras.has(n));
    })
    .map((f) => caminhoDoArquivo(app, f))
    .sort();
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

  for (const [app, config, servidor, excecoes] of [
    // As exceções, curtas: o que o próprio sistema gera (nunca um arquivo que alguém enviou) e por isso fica com a política geral.
    ["gestao", gestao, ["src"], { "/api/cadastros/importar/modelo": "o modelo de planilha, gerado pelo sistema", "/aplicativo/:codigo/icone.svg": "o ícone do aplicativo, gerado pelo sistema" }],
    ["loja", loja, ["src/servidor"], { "/sw.js": "o script do service worker do próprio aplicativo" }],
    ["totem", totem, ["servidor"], {}],
    ["site", site, [], { "/para-empresas/kit.pdf": "o kit para empresas, gerado pelo sistema" }],
  ] as const) {
    it(`${app}: toda rota com resposta binária está na lista (ou numa exceção curta, com o motivo)`, async () => {
      const achadas = rotasComRespostaBinaria(app, servidor);
      const listadas = (await regras(config)).downloads.map((r) => r.source);
      const semPolitica = achadas.filter((r) => !listadas.includes(r) && !(r in excecoes));
      expect(semPolitica, "rota que devolve arquivo sem a política do download (ou ponha nas exceções, com o motivo)").toEqual([]);
      // Nada sobra: cada rota da lista e cada exceção devolve mesmo um arquivo.
      expect(listadas.filter((r) => !achadas.includes(r)), "rota da lista que não devolve arquivo").toEqual([]);
      expect(Object.keys(excecoes).filter((r) => !achadas.includes(r)), "exceção que não devolve arquivo").toEqual([]);
    });
  }
});
