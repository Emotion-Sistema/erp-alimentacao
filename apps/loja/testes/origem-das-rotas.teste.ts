/**
 * G4, item 18: todo POST da loja exige a origem (antes a mesa e o "revisar" aceitavam o POST sem o cabeçalho Origin).
 * Sem banco: a conferência em si (`conferirOrigem`) e uma guarda que lê o código de cada rota POST da loja, para a próxima
 * rota não nascer sem a origem exigida.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { conferirOrigem } from "../src/servidor/http";

const BASE = "http://localhost:3001";
const pedido = (cabecalhos: Record<string, string>) => new Request(`${BASE}/api/x`, { method: "POST", headers: { host: "localhost:3001", ...cabecalhos }, body: "{}" });
const resultado = (cabecalhos: Record<string, string>) => {
  try {
    conferirOrigem(pedido(cabecalhos), { exigir: true });
    return "passa";
  } catch (e) {
    return (e as Error).message;
  }
};

describe("conferirOrigem com a origem exigida (todas as rotas POST da loja)", () => {
  it("o navegador da loja passa: com o Origin da loja (o fetch da página e o do service worker) ou só com Sec-Fetch-Site same-origin", () => {
    expect(resultado({ origin: BASE })).toBe("passa");
    expect(resultado({ origin: BASE, "sec-fetch-site": "same-origin" })).toBe("passa");
    expect(resultado({ "sec-fetch-site": "same-origin" })).toBe("passa");
  });

  it("sem Origin e sem Sec-Fetch-Site: recusado", () => {
    expect(resultado({})).toBe("Requisição sem origem recusada.");
  });

  it("Sec-Fetch-Site de fora (outro site, outro subdomínio, none): recusado com ou sem Origin", () => {
    for (const site of ["cross-site", "same-site", "none", "CROSS-SITE", "lixo"]) {
      expect(resultado({ "sec-fetch-site": site }), site).toBe("Requisição de outra origem recusada.");
      expect(resultado({ origin: BASE, "sec-fetch-site": site }), `${site} com Origin`).toBe("Requisição de outra origem recusada.");
    }
  });

  it("Origin de outro site, ou que não é endereço (null): recusado, mesmo com Sec-Fetch-Site same-origin", () => {
    for (const origin of ["https://outro-site.example", "null", "http://localhost:3002"]) {
      expect(resultado({ origin }), origin).toBe("Requisição de outra origem recusada.");
      expect(resultado({ origin, "sec-fetch-site": "same-origin" }), origin).toBe("Requisição de outra origem recusada.");
    }
  });
});

/** O código sem os comentários (de linha e de bloco), sem mexer nos textos entre aspas (onde "//" de um endereço é texto). */
function semComentarios(fonte: string): string {
  let saida = "";
  for (let i = 0; i < fonte.length; i++) {
    const c = fonte[i]!;
    if (c === '"' || c === "'" || c === "`") {
      const fim = c;
      saida += c;
      for (i++; i < fonte.length && fonte[i] !== fim; i++) {
        if (fonte[i] === "\\") saida += fonte[i++];
        saida += fonte[i];
      }
      saida += fim;
    } else if (c === "/" && fonte[i + 1] === "/") {
      while (i < fonte.length && fonte[i] !== "\n") i++;
      saida += "\n";
    } else if (c === "/" && fonte[i + 1] === "*") {
      i = fonte.indexOf("*/", i + 2);
      if (i < 0) break;
      i++;
    } else saida += c;
  }
  return saida;
}

const METODOS_QUE_MUDAM = /\b(POST|PUT|PATCH|DELETE)\b/g;
/** As duas formas de rota que a guarda reconhece; qualquer outra (reexportação, `export default`, outro nome) é problema. */
const FORMAS = [/export const (POST|PUT|PATCH|DELETE) = (\w+);/g, /export async function (POST|PUT|PATCH|DELETE)\([^)]*\)[^{]*\{\s*return (\w+)\(req[,)]/g];

/**
 * Os problemas de origem das rotas que mudam algo (POST, PUT, PATCH, DELETE): rota de forma desconhecida, webhook, função que
 * não existe no servidor, ou que não confere a origem exigida antes do banco, do corpo e do limite. Comentário não conta.
 */
function problemasDaOrigem(rotas: { caminho: string; fonte: string }[], servidorComComentarios: string): string[] {
  const servidor = semComentarios(servidorComComentarios);
  const problemas: string[] = [];
  // Fora a própria definição (`conferirOrigem(req: Request, ...)` em http.ts), toda chamada passa { exigir: true }.
  for (const m of servidor.matchAll(/conferirOrigem\(([^)]*)\)/g))
    if (!m[1]!.startsWith("req: Request") && m[1] !== "req, { exigir: true }") problemas.push(`conferirOrigem(${m[1]}) sem exigir`);
  for (const { caminho, fonte: bruta } of rotas) {
    const fonte = semComentarios(bruta);
    if (/webhook/i.test(bruta)) problemas.push(`${caminho}: webhook não pode ficar atrás da origem`);
    const metodos = [...fonte.matchAll(METODOS_QUE_MUDAM)].length;
    const nomes = FORMAS.flatMap((f) => [...fonte.matchAll(f)].map((m) => m[2]!));
    // Cada método que muda aparece uma vez na forma reconhecida (export const POST = x; e export async function POST(...) {
    // return x(req...): o nome do método aparece uma vez em cada).
    if (nomes.length !== metodos) problemas.push(`${caminho}: rota que muda algo numa forma que a guarda não reconhece`);
    for (const nome of nomes) {
      // A mesa: cada rota é `rota(...)` ou `agirNoClube(...)`, e o `rota` confere a origem de todo POST.
      if (new RegExp(`export const ${nome} = (rota|agirNoClube)\\(`).test(servidor)) {
        if (!/if \(req\.method !== "GET"\) conferirOrigem\(req, \{ exigir: true \}\);/.test(servidor)) problemas.push(`${caminho}: a rota da mesa sem a origem`);
        continue;
      }
      const corpo = servidor.split(new RegExp(`export async function ${nome}\\(`))[1]?.split(/\nexport /)[0];
      if (!corpo) {
        problemas.push(`${caminho}: ${nome} não está no servidor da loja`);
        continue;
      }
      const origem = corpo.indexOf("conferirOrigem(req, { exigir: true })");
      if (origem < 0) problemas.push(`${caminho}: ${nome} não confere a origem`);
      else
        for (const depois of ["obterBanco()", "corpoJson(", "limitar("]) {
          const i = corpo.indexOf(depois);
          if (i >= 0 && i < origem) problemas.push(`${caminho}: ${nome} confere a origem depois de ${depois}`);
        }
    }
  }
  return problemas;
}

describe("guarda: toda rota da loja que muda algo (POST, PUT, PATCH, DELETE) exige a origem", () => {
  const raiz = join(__dirname, "..");
  const rotas: { caminho: string; fonte: string }[] = [];
  const andar = (dir: string) => {
    for (const nome of readdirSync(dir)) {
      const caminho = join(dir, nome);
      if (statSync(caminho).isDirectory()) andar(caminho);
      else if (nome === "route.ts") rotas.push({ caminho, fonte: readFileSync(caminho, "utf8") });
    }
  };
  andar(join(raiz, "app"));
  const servidor = readdirSync(join(raiz, "src/servidor"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => readFileSync(join(raiz, "src/servidor", f), "utf8"))
    .join("\n");

  it("as rotas de verdade: nenhum problema (e a guarda viu as rotas e as chamadas)", () => {
    expect(rotas.filter((r) => new RegExp(METODOS_QUE_MUDAM.source).test(semComentarios(r.fonte))).length).toBeGreaterThan(15);
    expect([...semComentarios(servidor).matchAll(/conferirOrigem\(req, \{ exigir: true \}\)/g)].length).toBeGreaterThan(10);
    expect(problemasDaOrigem(rotas, servidor)).toEqual([]);
  });

  // Os buracos da 1ª guarda (revisão do PR 710, L2): cada um tem de dar problema.
  const servidorBom = `export async function bom(req: Request) {\n  conferirOrigem(req, { exigir: true });\n  const db = obterBanco();\n}\n`;
  const rota = (fonte: string) => [{ caminho: "app/api/x/route.ts", fonte }];
  it("forma boa: sem problema", () => {
    expect(problemasDaOrigem(rota("export const POST = bom;"), servidorBom)).toEqual([]);
    expect(problemasDaOrigem(rota("export async function DELETE(req: Request) {\n  return bom(req);\n}"), servidorBom)).toEqual([]);
  });
  it("reexportação (export { zz as POST }) e export default: problema", () => {
    expect(problemasDaOrigem(rota('import { zz } from "./zz";\nexport { zz as POST };'), servidorBom)).not.toEqual([]);
    expect(problemasDaOrigem(rota('export { bom as POST } from "./bom";'), servidorBom)).not.toEqual([]);
  });
  it("PUT, PATCH e DELETE contam como o POST", () => {
    const semOrigem = `export async function solto(req: Request) {\n  const db = obterBanco();\n}\n`;
    for (const metodo of ["PUT", "PATCH", "DELETE"]) {
      expect(problemasDaOrigem(rota(`export const ${metodo} = solto;`), semOrigem), metodo).not.toEqual([]);
      expect(problemasDaOrigem(rota(`export async function ${metodo}(req: Request) {\n  return solto(req);\n}`), semOrigem), metodo).not.toEqual([]);
    }
  });
  it("conferirOrigem só num comentário não vale", () => {
    const soComentario = `export async function quase(req: Request) {\n  // conferirOrigem(req, { exigir: true });\n  /* conferirOrigem(req, { exigir: true }) */\n  const db = obterBanco();\n}\n`;
    expect(problemasDaOrigem(rota("export const POST = quase;"), soComentario)).not.toEqual([]);
    // E "//" dentro de um texto não come o resto da linha.
    const comEndereco = `export async function comUrl(req: Request) {\n  const u = "https://x"; conferirOrigem(req, { exigir: true });\n}\n`;
    expect(problemasDaOrigem(rota("export const POST = comUrl;"), comEndereco)).toEqual([]);
  });
  it("webhook e conferirOrigem sem exigir: problema", () => {
    expect(problemasDaOrigem([{ caminho: "app/api/webhook/route.ts", fonte: "// webhook do provedor\nexport const POST = bom;" }], servidorBom)).not.toEqual([]);
    expect(problemasDaOrigem(rota("export const POST = bom;"), servidorBom.replace("req, { exigir: true }", "req"))).not.toEqual([]);
  });
});
