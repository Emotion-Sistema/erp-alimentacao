/**
 * Endereço único no cardápio do site (migração 0171; pendência da revisão do PR 394), contra PostgreSQL real com o papel
 * erp_site: "Xås" (segundo "xas", "xas-2") e "Xas 2" (limpo "xas-2") tinham o mesmo endereço, e a foto e a página de um
 * mostravam o outro. Agora o mais antigo fica com o endereço e o mais novo ganha "--2": cada página e cada foto são do seu
 * produto. Só dados fictícios.
 */
import { createHash, randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { salvarCategoria, salvarProduto, salvarTipoDeProducao } from "@erp/dominio";
import { atorDoCargo } from "../../../packages/dominio/testes/apoio";
import { fecharConexoesDoSite, prepararSite } from "./apoio-site";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NAO_ENCONTRADA");
  },
}));

type Item = { id: number; nome: string; slug: string; bytes: Buffer; versao: string };
let db: Banco;
let categoria: string;
let itens: Item[];
let foto: (req: Request, ctx: { params: Promise<{ produto: string }> }) => Promise<Response>;
let pagina: (p: { params: Promise<{ categoria: string; produto: string }> }) => Promise<Parameters<typeof renderToStaticMarkup>[0]>;

beforeAll(async () => {
  const r = await prepararSite();
  db = r.db;
  const gerente = await atorDoCargo(db, "gerente_geral");
  const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
  const cat = await salvarCategoria(db, gerente, { nome: `Colisão ${s}` });
  const tipo = await salvarTipoDeProducao(db, gerente, { nome: `Chapa C ${s}`, area: "cozinha" });
  itens = [];
  // A ordem de cadastro decide quem fica com o endereço: o mais antigo.
  for (const nome of [`Xas ${s}`, `Xås ${s}`, `Xas ${s} 2`]) {
    const p = await salvarProduto(db, gerente, { nome, categoriaId: cat.id, precoCentavos: 1990, tipoProducaoId: tipo.id, tempoPreparoMin: 5 });
    const bytes = Buffer.from(`RIFF0000WEBPVP8 foto de ${nome}`);
    const sha = createHash("sha256").update(bytes).digest("hex");
    await sql`INSERT INTO produto_foto (produto_id, conteudo, largura, altura, sha256, enviada_por)
      VALUES (${p.id}, ${bytes}, 640, 800, ${sha}, ${gerente.usuarioId})`.execute(db);
    const slug = (await sql<{ slug: string }>`SELECT slug FROM site_produto_publico WHERE id = ${p.id}`.execute(db)).rows[0]!.slug;
    itens.push({ id: p.id, nome, slug, bytes, versao: sha.slice(0, 16) });
  }
  categoria = (await sql<{ slug: string }>`SELECT slug FROM site_categoria_publica WHERE id = ${cat.id}`.execute(db)).rows[0]!.slug;
  process.env.DATABASE_URL_SITE = r.urlDoSite;
  process.env.VITRINE_CACHE_SEGUNDOS = "0";
  await fecharConexoesDoSite();
  vi.resetModules();
  delete (globalThis as { __vitrine?: unknown }).__vitrine;
  ({ GET: foto } = await import("../app/cardapio-foto/[produto]/route"));
  pagina = (await import("../app/cardapio/[categoria]/[produto]/page")).default as typeof pagina;
});
afterAll(async () => {
  await fecharConexoesDoSite();
  await db.destroy();
});

describe("endereço único no cardápio do site (0171)", () => {
  it("o mais antigo fica com o endereço; o mais novo da colisão ganha --2", () => {
    const [xas, xasAcento, xas2] = itens;
    expect(xasAcento!.slug).toBe(`${xas!.slug}-2`);
    expect(xas2!.slug).toBe(`${xas!.slug}-2--2`);
  });

  it("cada endereço mostra a foto e a página do seu produto", async () => {
    for (const p of itens) {
      const r = await foto(new Request(`http://site.teste/cardapio-foto/${p.slug}?v=${p.versao}`), { params: Promise.resolve({ produto: p.slug }) });
      expect(r.status, p.nome).toBe(200);
      expect(Buffer.from(await r.arrayBuffer()).equals(p.bytes), p.nome).toBe(true);
      const html = renderToStaticMarkup(await pagina({ params: Promise.resolve({ categoria, produto: p.slug }) }));
      expect(html, p.nome).toContain(`<h1`);
      expect(html, p.nome).toContain(p.nome);
      for (const outro of itens.filter((x) => x.id !== p.id && x.nome.length > p.nome.length)) expect(html, p.nome).not.toContain(outro.nome);
    }
  });
});
