/**
 * Toda tela carrega o estilo do que ela usa (faxina, item 59). O Next só baixa o arquivo de estilo que a página (ou o
 * layout dela, ou um componente dela) importa, e não o tira ao mudar de tela. Quem usava uma classe sem importar o arquivo
 * dela ficava com uma cara ao abrir direto (favorito, F5) e outra ao chegar pelo menu. Aqui: cada classe que uma tela usa
 * e que algum arquivo da gestão define precisa estar em ao menos um arquivo que ela carrega.
 * O espaço de 12 px, igual pelos dois caminhos, é conferido no navegador (testes-tela/espaco-das-telas.spec.ts).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const APP = resolve(import.meta.dirname, "../app");

const arquivos = (pasta: string, forma: RegExp): string[] =>
  readdirSync(pasta).flatMap((n) => {
    const p = join(pasta, n);
    return statSync(p).isDirectory() ? arquivos(p, forma) : forma.test(n) ? [p] : [];
  });

const lidos = new Map<string, string>();
const ler = (f: string) => lidos.get(f) ?? lidos.set(f, readFileSync(f, "utf8")).get(f)!;

/** As classes que um arquivo de estilo define (só as de duas partes, "hor-tela": palavra solta, como "hoje", confunde). */
const classes = (css: string) =>
  new Set([...css.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\{[^{}]*\}/g, "{}").matchAll(/\.([a-z][a-z0-9]*-[\w-]*|[a-z][a-z0-9]*__[\w-]+)/g)].map((m) => m[1]!));

/** O arquivo de um import relativo (os de pacote ficam de fora). */
function achar(de: string, para: string): string | undefined {
  const base = resolve(dirname(de), para);
  return [base, `${base}.tsx`, `${base}.ts`, join(base, "index.ts"), join(base, "index.tsx")].find((f) => existsSync(f) && statSync(f).isFile());
}

/** Tudo que estes arquivos importam, até o fim. */
function fecho(inicio: string[]): Set<string> {
  const vistos = new Set<string>();
  const fila = [...inicio];
  while (fila.length > 0) {
    const f = fila.pop()!;
    if (vistos.has(f)) continue;
    vistos.add(f);
    if (f.endsWith(".css")) continue;
    for (const m of ler(f).matchAll(/(?:from|import)\s*\(?\s*["'](\.[^"']+)["']/g)) {
      const alvo = achar(f, m[1]!);
      if (alvo) fila.push(alvo);
    }
  }
  return vistos;
}

/** As classes escritas nos textos do código (inclusive as juntadas com espaço). */
const usadas = (codigo: string) => new Set([...codigo.matchAll(/["'`]([^"'`\n]*)["'`]/g)].flatMap((m) => m[1]!.split(/[^\w-]+/)));

const definidas = new Map<string, string[]>();
for (const f of arquivos(APP, /\.css$/)) for (const c of classes(ler(f))) definidas.set(c, [...(definidas.get(c) ?? []), f]);

/**
 * O teste olha o arquivo inteiro que a tela importa, não o pedaço usado. Categorias importa só `usarPendencia` de
 * configuracoes/contexto.tsx (a grade de horário, que também vive em Configurações); o `Bloco`, dono das classes cfg-, não aparece lá.
 */
const NAO_APARECE: Record<string, RegExp> = { "cadastros/categorias/page.tsx": /^cfg-/ };

function estiloQueFalta(pagina: string): string[] {
  const inicio = [pagina];
  for (let d = dirname(pagina); d.startsWith(APP); d = dirname(d)) {
    const layout = join(d, "layout.tsx");
    if (existsSync(layout)) inicio.push(layout);
  }
  const tudo = fecho(inicio);
  const falta: string[] = [];
  for (const f of tudo) {
    if (f.endsWith(".css")) continue;
    for (const c of usadas(ler(f))) {
      const onde = NAO_APARECE[relative(APP, pagina)]?.test(c) ? undefined : definidas.get(c);
      if (onde && !onde.some((o) => tudo.has(o))) falta.push(`${c} (usada em ${relative(APP, f)}, definida em ${onde.map((o) => relative(APP, o)).join(" e ")})`);
    }
  }
  return falta;
}

describe("cada tela carrega o estilo que usa", () => {
  const paginas = arquivos(APP, /^page\.tsx$/);

  it("acha as páginas e as classes", () => {
    expect(paginas.length).toBeGreaterThan(50);
    expect(definidas.get("hor-tela")).toEqual([join(APP, "base-das-telas.css")]);
  });

  it.each(paginas.map((p) => [relative(APP, p), p]))("%s", (_nome, pagina) => {
    expect(estiloQueFalta(pagina)).toEqual([]);
  });

  it("a base das telas é carregada no layout raiz, uma vez só", () => {
    expect(ler(join(APP, "layout.tsx"))).toContain('import "./base-das-telas.css";');
    const outros = arquivos(APP, /\.tsx?$/).filter((f) => f !== join(APP, "layout.tsx") && ler(f).includes("base-das-telas.css"));
    expect(outros).toEqual([]);
  });
});
