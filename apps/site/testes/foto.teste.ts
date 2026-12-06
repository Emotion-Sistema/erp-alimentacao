/**
 * Rota da foto do cardápio (E25.2), contra PostgreSQL real com o papel erp_site: endereço estranho,
 * tipo, guardar para sempre só com a versão certa, 304 com ETag e 503 com o banco fora.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Banco } from "@erp/banco";
import { URL_MORTA, prepararSite } from "./apoio-site";

let db: Banco;
let produto: Awaited<ReturnType<typeof prepararSite>>["produto"];
let GET: (req: Request, ctx: { params: Promise<{ produto: string }> }) => Promise<Response>;
const pedir = (slug: string, consulta = "", cabecalhos: Record<string, string> = {}) =>
  GET(new Request(`http://site.teste/cardapio-foto/${slug}${consulta}`, { headers: cabecalhos }), { params: Promise.resolve({ produto: slug }) });

beforeAll(async () => {
  const r = await prepararSite();
  db = r.db;
  produto = r.produto;
  process.env.DATABASE_URL_SITE = r.urlDoSite;
  process.env.VITRINE_CACHE_SEGUNDOS = "0";
  ({ GET } = await import("../app/cardapio-foto/[produto]/route"));
});
afterAll(() => db.destroy());

describe("foto do cardápio", () => {
  it("endereço estranho não chega ao banco: 404", async () => {
    for (const s of ["..", "%2e%2e", "..%2f..%2fetc", "X-Bacon", "a/b", "a b", "a".repeat(81), ""]) expect((await pedir(s)).status, s).toBe(404);
    expect((await pedir("produto-que-nao-existe")).status).toBe(404);
  });

  it("com a versão certa: WebP guardado para sempre; sem ela ou com outra, manda para a certa", async () => {
    const r = await pedir(produto.slug, `?v=${produto.versao}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/webp");
    expect(r.headers.get("cache-control")).toContain("immutable");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await r.arrayBuffer()).equals(produto.bytes)).toBe(true);
    for (const v of ["", "?v=qualquer", `?v=${produto.versao}x`]) {
      const outra = await pedir(produto.slug, v);
      expect(outra.status, v).toBe(308);
      expect(outra.headers.get("location")).toBe(`/cardapio-foto/${produto.slug}?v=${produto.versao}`);
      expect(outra.headers.get("cache-control") ?? "").not.toContain("immutable");
    }
  });

  it("ETag igual: 304 sem corpo", async () => {
    const r = await pedir(produto.slug, `?v=${produto.versao}`, { "if-none-match": `"${produto.versao}"` });
    expect(r.status).toBe(304);
    expect(await r.text()).toBe("");
  });

  it("banco fora: a foto já guardada continua; a que não está guardada dá 503", async () => {
    process.env.DATABASE_URL_SITE = URL_MORTA;
    expect((await pedir(produto.slug, `?v=${produto.versao}`)).status).toBe(200); // da memória
    // Outra versão (foto trocada): não está na memória e o banco não responde.
    const g = globalThis as unknown as { __vitrine: { ultima: { produtos: { slug: string; foto: { versao: string } | null }[] } } };
    const p = g.__vitrine.ultima.produtos.find((x) => x.slug === produto.slug)!;
    p.foto = { ...p.foto!, versao: "0000000000000000" };
    const r = await pedir(produto.slug, "?v=0000000000000000");
    expect(r.status).toBe(503);
    expect(r.headers.get("retry-after")).toBe("60");
  });
});
