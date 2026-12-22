/**
 * Banco fora (E25.2): a vitrine devolve a última leitura boa e o cardápio continua de pé; sem nenhuma
 * leitura, o cardápio mostra o aviso e a foto responde 503. Contra PostgreSQL real e uma porta morta.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { Banco } from "@erp/banco";
import { URL_MORTA, prepararSite, fecharConexoesDoSite } from "./apoio-site";

// Fora do Next não há pedido: connection() só marca a página como feita a cada visita.
vi.mock("next/server", () => ({ connection: async () => undefined }));

let db: Banco;
let produto: Awaited<ReturnType<typeof prepararSite>>["produto"];
let urlDoSite: string;

type Pagina = (p: { searchParams: Promise<Record<string, string>> }) => Promise<Parameters<typeof renderToStaticMarkup>[0]>;
async function carregar() {
  await fecharConexoesDoSite();
  vi.resetModules();
  delete (globalThis as { __vitrine?: unknown }).__vitrine;
  const vitrine = await import("../app/_partes/vitrine");
  const pagina = (await import("../app/cardapio/page")).default as unknown as Pagina;
  const categoria = (await import("../app/cardapio/[categoria]/page")).default as unknown as (p: { params: Promise<{ categoria: string }> }) => ReturnType<Pagina>;
  const { GET } = await import("../app/cardapio-foto/[produto]/route");
  return {
    lerVitrine: vitrine.lerVitrine,
    cardapio: async (busca = "") => renderToStaticMarkup(await pagina({ searchParams: Promise.resolve<Record<string, string>>(busca ? { busca } : {}) })),
    categoria: async (c: string) => renderToStaticMarkup(await categoria({ params: Promise.resolve({ categoria: c }) })),
    foto: (slug: string, v: string) => GET(new Request(`http://site.teste/cardapio-foto/${slug}?v=${v}`), { params: Promise.resolve({ produto: slug }) }),
  };
}

beforeAll(async () => {
  ({ db, urlDoSite, produto } = await prepararSite());
  process.env.VITRINE_CACHE_SEGUNDOS = "0";
});
afterAll(async () => {
  await fecharConexoesDoSite();
  await db.destroy();
});

describe("site com o banco fora", () => {
  it("depois de uma leitura boa: a vitrine e o cardápio continuam com a última versão", async () => {
    process.env.DATABASE_URL_SITE = urlDoSite;
    const s = await carregar();
    expect(await s.categoria(produto.categoria)).toContain(produto.nome);
    const boa = await s.lerVitrine();
    expect(boa?.produtos.some((p) => p.slug === produto.slug)).toBe(true);

    process.env.DATABASE_URL_SITE = URL_MORTA;
    expect(await s.lerVitrine()).toBe(boa);
    expect(await s.categoria(produto.categoria)).toContain(produto.nome);
    const busca = await s.cardapio(produto.nome);
    expect(busca).toContain(produto.nome);
    expect(busca).not.toContain("O cardápio está sendo atualizado");
  });

  it("sem nenhuma leitura boa: vitrine nula, aviso no cardápio e 503 na foto", async () => {
    process.env.DATABASE_URL_SITE = URL_MORTA;
    const s = await carregar();
    expect(await s.lerVitrine()).toBeNull();
    expect(await s.cardapio()).toContain("O cardápio está sendo atualizado");
    expect(await s.categoria(produto.categoria)).toContain("O cardápio está sendo atualizado");
    expect((await s.foto(produto.slug, produto.versao)).status).toBe(503);
  });

  it("sem endereço do banco (como no build): vitrine nula", async () => {
    delete process.env.DATABASE_URL_SITE;
    const s = await carregar();
    expect(await s.lerVitrine()).toBeNull();
  });
});
