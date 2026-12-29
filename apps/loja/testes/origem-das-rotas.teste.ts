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

describe("guarda: toda rota POST da loja exige a origem", () => {
  const raiz = join(__dirname, "..");
  const rotas: string[] = [];
  const andar = (dir: string) => {
    for (const nome of readdirSync(dir)) {
      const caminho = join(dir, nome);
      if (statSync(caminho).isDirectory()) andar(caminho);
      else if (nome === "route.ts") rotas.push(caminho);
    }
  };
  andar(join(raiz, "app"));
  const servidor = readdirSync(join(raiz, "src/servidor"))
    .filter((f) => f.endsWith(".ts"))
    .map((f) => readFileSync(join(raiz, "src/servidor", f), "utf8"))
    .join("\n");

  it("cada conferirOrigem da loja passa { exigir: true }", () => {
    // Fora a própria definição (`conferirOrigem(req: Request, ...)` em http.ts).
    const chamadas = [...servidor.matchAll(/conferirOrigem\(([^)]*)\)/g)].map((m) => m[1]!).filter((c) => !c.startsWith("req: Request"));
    expect(chamadas.length).toBeGreaterThan(10);
    for (const c of chamadas) expect(c).toBe("req, { exigir: true }");
  });

  it("cada rota POST chega a uma função que confere a origem antes de tudo; nenhuma é webhook (webhook não pode ser barrado)", () => {
    const comPost = rotas.filter((r) => /export (const|async function) POST/.test(readFileSync(r, "utf8")));
    expect(comPost.length).toBeGreaterThan(15);
    for (const r of comPost) {
      const fonte = readFileSync(r, "utf8");
      expect(fonte.toLowerCase(), r).not.toContain("webhook");
      const nome = /export const POST = (\w+);/.exec(fonte)?.[1] ?? /return (\w+)\(req/.exec(fonte)?.[1];
      expect(nome, r).toBeTruthy();
      // A mesa: cada rota é `rota(...)` ou `agirNoClube(...)`, e o `rota` confere a origem de todo POST.
      const daMesa = new RegExp(`export const ${nome} = (rota|agirNoClube)\\(`).test(servidor);
      if (daMesa) continue;
      const corpo = servidor.split(new RegExp(`export async function ${nome}\\(`))[1]?.split(/\nexport /)[0];
      expect(corpo, `${r}: ${nome}`).toBeTruthy();
      // Antes do banco, do corpo e do limite.
      const origem = corpo!.indexOf("conferirOrigem(req, { exigir: true })");
      expect(origem, `${r}: ${nome}`).toBeGreaterThanOrEqual(0);
      for (const depois of ["obterBanco()", "corpoJson(", "limitar("]) {
        const i = corpo!.indexOf(depois);
        if (i >= 0) expect(origem, `${r}: ${nome} confere a origem depois de ${depois}`).toBeLessThan(i);
      }
    }
    expect(servidor).toMatch(/if \(req\.method !== "GET"\) conferirOrigem\(req, \{ exigir: true \}\);/);
  });
});
