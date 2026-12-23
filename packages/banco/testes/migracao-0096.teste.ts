/**
 * Migração 0096 (fotos dos produtos no cardápio da loja online; ideia 27, decisão 0051 H13 revista), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: ida (a visão loja_foto: só a foto ativa de produto ativo de categoria
 * ativa, ligada pelo ID do produto, sem quem enviou; dois nomes com o mesmo endereço no site não trocam de foto; a site_slug ganha o caminho de busca fixo, com o
 * mesmo resultado); volta (a visão some e a site_slug volta a ser como era); e ida de novo. O que a loja mostra e o papel dela estão em apps/loja/testes/fotos-api.teste.ts. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0096_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0096", ...[...depois].reverse()]);
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  expect(await reverterUltima(URL, calado)).toBe("0096");
};

beforeAll(async () => {
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0096"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0096").toBe(true);
    depois.push(v!);
  }
  c = new pg.Client({ connectionString: URL });
  await c.connect();
}, 120_000);

afterAll(async () => {
  await c?.end();
  const admin = new globalThis.URL(URL);
  const nome = decodeURIComponent(admin.pathname.slice(1));
  admin.pathname = "/postgres";
  const a = new pg.Client({ connectionString: admin.href });
  await a.connect();
  try {
    await a.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
  } finally {
    await a.end();
  }
});

const existe = async () => (await q<{ ok: boolean }>("SELECT to_regclass('public.loja_foto') IS NOT NULL AS ok"))[0]!.ok;
const colunas = async () =>
  (await q<{ c: string }>("SELECT column_name::text AS c FROM information_schema.columns WHERE table_name = 'loja_foto' ORDER BY ordinal_position")).map((r) => r.c);
/** O que a visão mostra: id do produto e a versão (sem o arquivo, para o teste ficar curto). */
const caminhoDoSlug = async () => (await q<{ c: string[] | null }>("SELECT proconfig AS c FROM pg_proc WHERE oid = 'site_slug(text)'::regprocedure"))[0]!.c;
const slug = async () => (await q<{ s: string }>("SELECT site_slug('Pão de Queijo Ç 2') AS s"))[0]!.s;
const linhas = async () => q<{ produto_id: number; versao: string }>("SELECT produto_id, versao FROM loja_foto ORDER BY produto_id");

describe("migração 0096: a visão das fotos da loja; ida, volta e ida", () => {
  it("a ida cria a visão com a regra do site; a volta tira só ela; a ida de novo a devolve", { timeout: 120_000 }, async () => {
    expect(await existe()).toBe(false);
    expect(await caminhoDoSlug()).toBeNull();
    expect(await slug()).toBe("pao-de-queijo-c-2");
    // Dados fictícios: um produto com foto ativa, um com a foto tirada (inativa), um desativado com foto e um de categoria
    // desativada com foto.
    const [u] = await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m96', 'Pessoa M96', 'x') RETURNING id");
    const [cat] = await q<{ id: number }>("INSERT INTO categoria (nome) VALUES ('Categoria M96') RETURNING id");
    const [fora] = await q<{ id: number }>("INSERT INTO categoria (nome, ativo) VALUES ('Fora M96', false) RETURNING id");
    const produto = async (nome: string, categoria: number, ativo = true) =>
      (await q<{ id: number }>("INSERT INTO produto (nome, categoria_id, preco_centavos, ativo) VALUES ($1, $2, 1000, $3) RETURNING id", [nome, categoria, ativo]))[0]!.id;
    const comFoto = await produto("Com foto M96", cat!.id);
    const tirada = await produto("Foto tirada M96", cat!.id);
    const desativado = await produto("Desativado M96", cat!.id, false);
    const deFora = await produto("De fora M96", fora!.id);
    const sha = (n: number) => String(n).repeat(64).slice(0, 64);
    const foto = (p: number, s: string, ativa = true) =>
      q("INSERT INTO produto_foto (produto_id, conteudo, largura, altura, sha256, ativa, enviada_por) VALUES ($1, '\\x52494646', 400, 300, $2, $3, $4)", [p, s, ativa, u!.id]);
    await foto(comFoto, sha(1));
    await foto(tirada, sha(2), false);
    await foto(desativado, sha(3));
    await foto(deFora, sha(4));
    // Revisão do PR 394: "Xås M96" e "Xas M96 2" dão o mesmo endereço no site ("xas-m96-2"); cada um fica com a sua foto.
    const xas = await produto("Xas M96", cat!.id);
    const xasAcento = await produto("Xås M96", cat!.id);
    const xas2 = await produto("Xas M96 2", cat!.id);
    await foto(xas, sha(5));
    await foto(xasAcento, sha(6));
    await foto(xas2, sha(7));
    const esperado = [
      { produto_id: comFoto, versao: sha(1).slice(0, 16) },
      { produto_id: xas, versao: sha(5).slice(0, 16) },
      { produto_id: xasAcento, versao: sha(6).slice(0, 16) },
      { produto_id: xas2, versao: sha(7).slice(0, 16) },
    ];

    await ida();
    expect(await existe()).toBe(true);
    const enderecos = await q<{ slug: string }>("SELECT slug FROM site_produto_publico WHERE id = ANY($1) ORDER BY id", [[xasAcento, xas2]]);
    expect(enderecos[0]!.slug).toBe(enderecos[1]!.slug);
    // Só o necessário: nada de quem enviou, de quando, do id da foto ou do sha256 inteiro.
    expect(await colunas()).toEqual(["produto_id", "versao", "largura", "altura", "conteudo"]);
    expect(await linhas()).toEqual(esperado);
    expect(await caminhoDoSlug()).toEqual(["search_path=pg_catalog, public, pg_temp"]);
    expect(await slug()).toBe("pao-de-queijo-c-2");

    await volta();
    expect(await existe()).toBe(false);
    expect(await caminhoDoSlug()).toBeNull();
    // A volta não mexe nas fotos.
    expect((await q<{ n: string }>("SELECT count(*) AS n FROM produto_foto"))[0]!.n).toBe("7");

    await ida();
    expect(await linhas()).toEqual(esperado);
  });
});
