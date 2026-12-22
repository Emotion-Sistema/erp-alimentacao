/**
 * O site lendo o painel (E25.4, decisão 0052), contra PostgreSQL real e com o papel erp_site, como em produção:
 * as páginas mostram o que está publicado; o rascunho só aparece na prévia, com o link; a foto só sai quando está no
 * ar; nenhum dado interno (autor, nota, id) chega ao site; as rotas novas têm o limite de pedidos por endereço.
 */
import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { criarPaginaDoSite, criarPreviaDoSite, enviarFotoDoSite, FOTOS_DA_CASA, publicarVersaoDoSite, salvarRascunhoDoSite, secoesDoModelo, type Ator } from "@erp/dominio";
import { atorDoCargo } from "../../../packages/dominio/testes/apoio";
import { URL_MORTA, prepararSite, fecharConexoesDoSite } from "./apoio-site";

// Fora do Next não há pedido: connection() só marca a página como feita a cada visita.
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => undefined }));
// notFound() do Next lança um erro próprio; aqui basta saber que foi chamado.
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NAO_ENCONTRADA");
  },
}));

let db: Banco;
let urlDoSite: string;
let gerente: Ator;
let socio: Ator;
const sufixo = randomUUID().slice(0, 8).replace(/[0-9]/g, (c) => "abcdefghij"[Number(c)]!);

type Pagina = (p?: unknown) => Promise<Parameters<typeof renderToStaticMarkup>[0]>;
async function carregar() {
  await fecharConexoesDoSite();
  vi.resetModules();
  delete (globalThis as { __vitrine?: unknown }).__vitrine;
  delete (globalThis as { __conteudoDoSite?: unknown }).__conteudoDoSite;
  const html = async (p: Promise<Parameters<typeof renderToStaticMarkup>[0]>) => renderToStaticMarkup(await p);
  const visite = (await import("../app/visite/page")).default as unknown as Pagina;
  const livre = (await import("../app/[pagina]/page")).default as unknown as Pagina;
  const previa = (await import("../app/previa/[token]/page")).default as unknown as Pagina;
  const inicio = (await import("../app/page")).default as unknown as Pagina;
  const foto = (await import("../app/site-foto/[codigo]/route")).GET;
  const conteudo = await import("../app/_partes/conteudo-do-site");
  return {
    lerConteudoDoSite: conteudo.lerConteudoDoSite,
    visite: () => html(visite()),
    inicio: () => html(inicio()),
    livre: (pagina: string) => html(livre({ params: Promise.resolve({ pagina }) })),
    previa: (token: string) => html(previa({ params: Promise.resolve({ token }) })),
    foto: (codigo: string) => foto(new Request(`http://site.teste/site-foto/${codigo}`), { params: Promise.resolve({ codigo }) }),
  };
}

const livre = (texto: string, extra: Record<string, unknown>[] = []) => ({
  google: { titulo: "Festival do site de teste", descricao: "Página de teste do painel do site, com texto suficiente para a descrição do Google." },
  titulo: `Festival ${sufixo}`,
  blocos: [{ tipo: "texto", titulo: "Como vai ser", texto }, ...extra],
});

beforeAll(async () => {
  ({ db, urlDoSite } = await prepararSite());
  gerente = await atorDoCargo(db, "gerente");
  socio = await atorDoCargo(db, "dono");
  process.env.VITRINE_CACHE_SEGUNDOS = "0";
});
afterAll(async () => {
  await fecharConexoesDoSite();
  await db.destroy();
});

describe("o site mostra o que está publicado no painel", () => {
  it("as páginas fixas vêm do painel (a versão 1 da migração), sem nenhum dado interno", async () => {
    process.env.DATABASE_URL_SITE = urlDoSite;
    const s = await carregar();
    const lido = (await s.lerConteudoDoSite())!;
    expect([...lido.paginas.keys()]).toEqual(expect.arrayContaining(["geral", "inicio", "visite", "perguntas", "privacidade", "para-empresas", "coffee-break"]));
    // Nada de autor, hora da gravação ou id: só o conteúdo publicado. As partes provisórias vão só pelo nome da seção
    // do modelo (E25.5: a nota "Texto provisório." aparece só nela), nunca com texto livre.
    const texto = JSON.stringify({ paginas: [...lido.paginas.values()], fotos: [...lido.fotos.values()] });
    expect(texto).not.toMatch(/"(id|[a-z_]*_id|[a-z]*Id|por|feita_por|feitaPor|feita_em|usuario|login|senha|cpf|telefone)"\s*:/);
    for (const p of lido.paginas.values()) for (const x of p.provisorios) expect(secoesDoModelo(p.modelo).map((c) => c.chave), `${p.chave}: ${x}`).toContain(x);
    const visite = await s.visite();
    expect(visite).toContain("Venha nos visitar");
    expect(visite).toContain("Estacionamento");
    expect(visite).toContain("Av. Rui Barbosa, 1426");
    expect(visite).toContain("https://wa.me/5532985116507");
    // As marcas viram o valor: {nome} na descrição, {lugares} etc.
    const inicio = await s.inicio();
    expect(inicio).toContain("Café, almoço e brasa. Uma casa para o dia inteiro.");
    expect(inicio).not.toMatch(/\{(nome|cidade|lugares)\}/);
  });

  it("página livre: o rascunho não aparece; publicada aparece; a prévia mostra o rascunho só com o link", async () => {
    process.env.DATABASE_URL_SITE = urlDoSite;
    const endereco = `/festival-${sufixo}`;
    const { chave } = await criarPaginaDoSite(db, gerente, { titulo: `Festival ${sufixo}`, endereco });
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Primeira versão publicada."), provisorios: [] });
    let s = await carregar();
    await expect(s.livre(endereco.slice(1))).rejects.toThrow("NAO_ENCONTRADA");
    await publicarVersaoDoSite(db, socio, { chave, versao: 2 });
    s = await carregar();
    expect(await s.livre(endereco.slice(1))).toContain("Primeira versão publicada.");
    // Rascunho novo: o site continua com a publicada.
    await salvarRascunhoDoSite(db, gerente, { chave, base: 2, conteudo: livre("Rascunho que ninguém viu."), provisorios: [] });
    s = await carregar();
    const noAr = await s.livre(endereco.slice(1));
    expect(noAr).toContain("Primeira versão publicada.");
    expect(noAr).not.toContain("Rascunho que ninguém viu.");
    // Prévia com o link: o rascunho, com a faixa de prévia.
    const p = await criarPreviaDoSite(db, gerente, { chave, versao: 3 });
    const previa = await s.previa(p.token);
    expect(previa).toContain("Rascunho que ninguém viu.");
    expect(previa).toContain("Prévia: rascunho que ainda não está no site");
    // Link errado: nada do rascunho.
    const errada = await s.previa(p.token.slice(0, -2) + "zz");
    expect(errada).not.toContain("Rascunho que ninguém viu.");
    expect(errada).toContain("não vale mais");
    expect(await s.previa("../../etc")).toContain("não vale mais");
  });

  it("foto: só sai quando está numa página no ar; a que veio com o site vai para o arquivo fixo", async () => {
    process.env.DATABASE_URL_SITE = urlDoSite;
    // Uma foto da casa enviada de novo (o servidor refaz em WebP: vira outra foto da biblioteca).
    const arquivo = readFileSync(join(import.meta.dirname, "../public/fotos/limonada-suica.webp"));
    const f = await enviarFotoDoSite(db, gerente, { descricao: "Limonada enviada pelo teste do site", arquivo: arquivo.toString("base64") });
    let s = await carregar();
    expect((await s.foto(f.codigo)).status).toBe(404);
    const endereco = `/fotos-${sufixo}`;
    const { chave } = await criarPaginaDoSite(db, gerente, { titulo: "Com foto", endereco });
    await salvarRascunhoDoSite(db, gerente, { chave, base: 1, conteudo: livre("Com foto.", [{ tipo: "foto", foto: { codigo: f.codigo, alt: "Limonada na mesa" }, legenda: "" }]), provisorios: [] });
    s = await carregar();
    expect((await s.foto(f.codigo)).status).toBe(404); // só no rascunho
    await publicarVersaoDoSite(db, socio, { chave, versao: 2 });
    s = await carregar();
    const r = await s.foto(f.codigo);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/webp");
    // Guarda por 1 hora e confere de novo: foto que sai do site some dos aparelhos (decisão 0052).
    expect(r.headers.get("cache-control")).toBe("public, max-age=3600");
    const pagina = await s.livre(endereco.slice(1));
    expect(pagina).toContain(`src="/site-foto/${f.codigo}"`);
    expect(pagina).toContain('alt="Limonada na mesa"');
    // A que veio com o site (usada no Início): para o arquivo de public/fotos.
    const daCasa = FOTOS_DA_CASA.find((x) => x.arquivo === "cappuccino")!;
    const fixa = await s.foto(daCasa.codigo);
    expect(fixa.status).toBe(308);
    expect(fixa.headers.get("location")).toBe("/fotos/cappuccino.webp");
    expect((await s.foto("nao-e-codigo")).status).toBe(404);
  });

  it("banco fora desde que o site subiu: as páginas avisam e o rodapé usa os Dados da casa do conteúdo inicial", async () => {
    process.env.DATABASE_URL_SITE = URL_MORTA;
    const s = await carregar();
    expect(await s.lerConteudoDoSite()).toBeNull();
    const visite = await s.visite();
    expect(visite).toContain("Esta página está sendo atualizada");
    expect(visite).toContain("(32) 98511-6507");
    expect((await s.foto(FOTOS_DA_CASA[0]!.codigo)).status).toBe(503);
  });
});

describe("conexões do site (o papel erp_site tem limite de 10 para o PostgreSQL inteiro)", () => {
  it("recarregar o site várias vezes não deixa conexões do erp_site para trás: no máximo as 4 dos pools de agora", async () => {
    process.env.DATABASE_URL_SITE = urlDoSite;
    const conexoes = async () =>
      Number((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = 'erp_site' AND datname = current_database()`.execute(db)).rows[0]!.n);
    for (let i = 0; i < 6; i++) {
      const s = await carregar();
      expect(await s.lerConteudoDoSite()).not.toBeNull();
      // A foto da casa não abre o pool das fotos; a página livre e a prévia usam o dos dados.
      await s.visite();
    }
    expect(await conexoes()).toBeLessThanOrEqual(4);
  });
});

describe("limite de pedidos nas rotas públicas novas", () => {
  it("foto do painel, prévia e página livre passam pelo limite por endereço (429 depois do limite)", async () => {
    vi.resetModules();
    delete (globalThis as { __limiteDoSite?: unknown }).__limiteDoSite;
    process.env.SITE_LIMITE_POR_MINUTO = "3";
    const { proxy, config } = await import("../proxy");
    const casa = (caminho: string) => config.matcher.some((m) => new RegExp(`^${m}$`).test(caminho));
    for (const caminho of ["/site-foto/0123456789abcdef0123", "/equipe-foto/0123456789abcdef0123", "/previa/abc", "/previa/abc/foto/0123456789abcdef0123", "/festival-de-agosto"]) expect(casa(caminho), caminho).toBe(true);
    // Os arquivos fixos (fotos da casa, marca) ficam de fora: o navegador guarda.
    expect(casa("/fotos/cappuccino.webp")).toBe(false);
    const { NextRequest } = await import("next/server");
    const pedir = (caminho: string) => proxy(new NextRequest(`http://site.teste${caminho}`, { headers: { "x-forwarded-for": "198.51.100.77" } }));
    const status = ["/previa/x", "/site-foto/0123456789abcdef0123", "/festival", "/previa/y"].map((c) => pedir(c).status);
    expect(status).toEqual([200, 200, 200, 429]);
    delete process.env.SITE_LIMITE_POR_MINUTO;
    delete (globalThis as { __limiteDoSite?: unknown }).__limiteDoSite;
  });

  it("a prévia tem limite próprio e menor: passou dele, /previa recusa e o resto do site segue", async () => {
    vi.resetModules();
    delete (globalThis as { __limiteDoSite?: unknown }).__limiteDoSite;
    delete (globalThis as { __limiteDaPrevia?: unknown }).__limiteDaPrevia;
    process.env.SITE_LIMITE_DA_PREVIA_POR_MINUTO = "2";
    const { proxy } = await import("../proxy");
    const { NextRequest } = await import("next/server");
    const pedir = (caminho: string) => proxy(new NextRequest(`http://site.teste${caminho}`, { headers: { "x-forwarded-for": "198.51.100.88" } })).status;
    expect([pedir("/previa/a"), pedir("/previa/b"), pedir("/previa/c"), pedir("/visite"), pedir("/cardapio")]).toEqual([200, 200, 429, 200, 200]);
    // O padrão, sem a variável, é 30 por minuto.
    vi.resetModules();
    delete (globalThis as { __limiteDaPrevia?: unknown }).__limiteDaPrevia;
    delete process.env.SITE_LIMITE_DA_PREVIA_POR_MINUTO;
    const padrao = (await import("../proxy")).proxy;
    const vezes = Array.from({ length: 31 }, () => padrao(new NextRequest("http://site.teste/previa/x", { headers: { "x-forwarded-for": "198.51.100.99" } })).status);
    expect(vezes.filter((x) => x === 200)).toHaveLength(30);
    delete (globalThis as { __limiteDoSite?: unknown }).__limiteDoSite;
    delete (globalThis as { __limiteDaPrevia?: unknown }).__limiteDaPrevia;
  });
});
