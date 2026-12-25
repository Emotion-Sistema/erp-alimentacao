/**
 * O site com o painel completo (E25.5, decisão 0054), contra PostgreSQL real e com o papel erp_site: produto escondido
 * só no site some de tudo (cardápio, página, foto, mapa do site); destaque ganha o selo; "Hoje no almoço" e o cardápio
 * da semana vêm da escolha do dia; a agenda esconde o que passou; o aviso entra e sai na hora marcada; Quem somos vem do
 * painel com a nota de provisório só onde ainda tem o selo; a prévia do cardápio mostra o rascunho.
 * Cada teste devolve a página como estava (publica de novo o conteúdo de antes).
 */
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { cancelarDataEspecial, criarPreviaDoSite, CULTURA_OFICIAL, escolherAlmocoDoDia, publicarVersaoDoSite, salvarDataDaUnidade, salvarRascunhoDoSite, verPaginaDoSite, type Ator, type ConteudoDe, type Modelo } from "@erp/dominio";
import { atorDoCargo } from "../../../packages/dominio/testes/apoio";
import { prepararSite, fecharConexoesDoSite } from "./apoio-site";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NAO_ENCONTRADA");
  },
}));

let db: Banco;
let socio: Ator;
let gerente: Ator;
let produto: Awaited<ReturnType<typeof prepararSite>>["produto"];
let produtoId: number;
let hoje: string;

type Elemento = Parameters<typeof renderToStaticMarkup>[0];
const html = async (p: Promise<Elemento> | Elemento) => renderToStaticMarkup(await p);


async function carregar() {
  await fecharConexoesDoSite();
  vi.resetModules();
  delete (globalThis as { __vitrine?: unknown }).__vitrine;
  delete (globalThis as { __conteudoDoSite?: unknown }).__conteudoDoSite;
  const cardapio = (await import("../app/cardapio/page")).default;
  const categoria = (await import("../app/cardapio/[categoria]/page")).default;
  const pagProduto = (await import("../app/cardapio/[categoria]/[produto]/page")).default;
  const foto = (await import("../app/cardapio-foto/[produto]/route")).GET;
  const sitemap = (await import("../app/sitemap")).default;
  const agenda = (await import("../app/agenda/page")).default;
  const quemSomos = (await import("../app/quem-somos/page")).default;
  const visite = (await import("../app/visite/page")).default;
  const inicio = (await import("../app/page")).default;
  const previa = (await import("../app/previa/[token]/page")).default;
  const { PaginaDoServico } = await import("../app/_partes/PaginaDoServico");
  const { siteDaVisita } = await import("../app/_partes/site");
  const { lerVitrineDoSite } = await import("../app/_partes/vitrine-do-site");
  return {
    cardapio: () => html(cardapio({ searchParams: Promise.resolve({}) })),
    categoria: (c: string) => html(categoria({ params: Promise.resolve({ categoria: c }) })),
    produto: () => html(pagProduto({ params: Promise.resolve({ categoria: produto.categoria, produto: produto.slug }) })),
    foto: () => foto(new Request(`http://site.teste/cardapio-foto/${produto.slug}?v=${produto.versao}`), { params: Promise.resolve({ produto: produto.slug }) }),
    sitemap: async () => (await sitemap()).map((x) => x.url),
    agenda: () => html(agenda()),
    quemSomos: () => html(quemSomos()),
    visite: () => html(visite()),
    inicio: () => html(inicio()),
    previa: (token: string) => html(previa({ params: Promise.resolve({ token }) })),
    almocoCorporativo: () => html(PaginaDoServico({ caminho: "/para-empresas/almoco-corporativo" })),
    vitrine: async () => lerVitrineDoSite(await siteDaVisita()),
  };
}

const somarDias = (data: string, n: number) => {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Publica uma versão nova da página com a mudança; devolve como desfazer (publica de novo o conteúdo de antes). */
async function publicar<M extends Modelo>(chave: string, mudar: (c: ConteudoDe<M>) => ConteudoDe<M>, provisorios?: string[]): Promise<() => Promise<void>> {
  const antes = await verPaginaDoSite(db, socio, { chave });
  // Parte do que está NO AR (a versão mais nova pode ser um rascunho deixado por outro teste) e volta para ele.
  const noAr = (await sql<{ conteudo: ConteudoDe<M>; provisorios: string[] }>`SELECT conteudo, provisorios FROM site_versao_no_ar WHERE chave = ${chave}`.execute(db)).rows[0]!;
  const conteudo = noAr.conteudo;
  const v = await salvarRascunhoDoSite(db, socio, { chave, base: antes.atual.versao, conteudo: mudar(structuredClone(conteudo)), provisorios: provisorios ?? noAr.provisorios });
  await publicarVersaoDoSite(db, socio, { chave, versao: v.versao });
  return async () => {
    const agora = await verPaginaDoSite(db, socio, { chave });
    const w = await salvarRascunhoDoSite(db, socio, { chave, base: agora.atual.versao, conteudo, provisorios: noAr.provisorios });
    await publicarVersaoDoSite(db, socio, { chave, versao: w.versao });
  };
}

beforeAll(async () => {
  const r = await prepararSite();
  db = r.db;
  produto = r.produto;
  process.env.DATABASE_URL_SITE = r.urlDoSite;
  process.env.VITRINE_CACHE_SEGUNDOS = "0";
  socio = await atorDoCargo(db, "dono");
  gerente = await atorDoCargo(db, "gerente");
  produtoId = (await sql<{ id: number }>`SELECT id FROM site_produto_publico WHERE slug = ${produto.slug}`.execute(db)).rows[0]!.id;
  hoje = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE u.fuso_horario)::date, 'YYYY-MM-DD') AS d FROM site_unidade u`.execute(db)).rows[0]!.d;
});
afterAll(async () => {
  await fecharConexoesDoSite();
  await db.destroy();
});

describe("cardápio no site (painel)", () => {
  it("produto escondido só no site some do cardápio, da página dele, da foto e do mapa do site; continua no cadastro", async () => {
    let s = await carregar();
    expect(await s.cardapio()).toContain(produto.nome);
    expect((await s.foto()).status).toBe(200);
    const desfazer = await publicar<"cardapio">("cardapio", (c) => ({ ...c, escondidos: [produtoId] }));
    try {
      s = await carregar();
      expect(await s.cardapio()).not.toContain(produto.nome);
      await expect(s.produto()).rejects.toThrow("NAO_ENCONTRADA");
      // A categoria do teste só tinha esse produto: some também.
      await expect(s.categoria(produto.categoria)).rejects.toThrow("NAO_ENCONTRADA");
      expect((await s.foto()).status).toBe(404);
      const mapa = await s.sitemap();
      expect(mapa.some((u) => u.includes(produto.slug))).toBe(false);
      expect(mapa.some((u) => u.endsWith(`/cardapio/${produto.categoria}`))).toBe(false);
      expect(mapa.some((u) => u.endsWith("/agenda"))).toBe(true);
      // No cadastro (o banco) nada mudou: o produto segue ativo.
      expect((await sql<{ ativo: boolean }>`SELECT ativo FROM produto WHERE id = ${produtoId}`.execute(db)).rows[0]!.ativo).toBe(true);
    } finally {
      await desfazer();
    }
    s = await carregar();
    expect(await s.produto()).toContain(produto.nome);
  });

  it('destaque ganha o selo "Destaque" e aparece em "Destaques da casa"', async () => {
    const desfazer = await publicar<"cardapio">("cardapio", (c) => ({ ...c, destaques: [produtoId] }));
    try {
      const s = await carregar();
      expect(await s.produto()).toContain("site-selo--destaque");
      const cardapio = await s.cardapio();
      expect(cardapio).toContain('data-testid="destaques-da-casa"');
      const v = (await s.vitrine())!;
      expect(v.produtos.find((p) => p.slug === produto.slug)!.destaque).toBe(true);
    } finally {
      await desfazer();
    }
  });

  it("os textos do turno vêm do painel (o que estiver publicado)", async () => {
    const frase = "Texto de teste do turno no painel.";
    const desfazer = await publicar<"cardapio">("cardapio", (c) => {
      for (const t of Object.values(c.turnos)) t.texto = frase;
      return c;
    });
    try {
      const s = await carregar();
      expect(await s.cardapio()).toContain(frase);
    } finally {
      await desfazer();
    }
  });

  it("a prévia do cardápio mostra o rascunho; o site segue com o publicado", async () => {
    const frase = "Rascunho do turno só na prévia.";
    const pagina = await verPaginaDoSite(db, gerente, { chave: "cardapio" });
    const conteudo = structuredClone(pagina.atual.conteudo) as ConteudoDe<"cardapio">;
    for (const t of Object.values(conteudo.turnos)) t.texto = frase;
    const v = await salvarRascunhoDoSite(db, gerente, { chave: "cardapio", base: pagina.atual.versao, conteudo, provisorios: pagina.atual.provisorios });
    const { caminho } = await criarPreviaDoSite(db, gerente, { chave: "cardapio", versao: v.versao });
    const s = await carregar();
    expect(await s.previa(caminho.split("/").pop()!)).toContain(frase);
    expect(await s.cardapio()).not.toContain(frase);
  });
});

describe("escondido some do Início, do Hoje no almoço e dos destaques", () => {
  it("na hora do almoço, com o produto como prato do dia e destaque: escondido, some de tudo", async () => {
    // Hoje aberto o dia todo (data especial do teste) e o relógio do site às 12h30 da loja: turno do almoço.
    const h = await salvarDataDaUnidade(db, gerente, { data: hoje, aberta: true, abre: "08:00", ultimoPedido: "22:00", fecha: "23:00", motivo: "Teste do site" });
    const especial = h.datas.find((x) => x.data === hoje)!.id;
    const meioDia = (await sql<{ t: string }>`SELECT ((${hoje}::date + time '12:30') AT TIME ZONE u.fuso_horario)::text AS t FROM site_unidade u`.execute(db)).rows[0]!.t;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(meioDia));
    try {
      await escolherAlmocoDoDia(db, gerente, { data: hoje, produtos: [produtoId] });
      const desfazerDestaque = await publicar<"cardapio">("cardapio", (c) => ({ ...c, destaques: [produtoId], escondidos: [] }));
      try {
        const s = await carregar();
        // Controle: sem esconder, aparece no Início (Hoje no almoço), no cardápio e nos destaques.
        const inicio = await s.inicio();
        expect(inicio).toContain('data-testid="hoje-no-almoco"');
        expect(inicio).toContain(produto.nome);
        expect(await s.cardapio()).toContain('data-testid="destaques-da-casa"');
      } finally {
        await desfazerDestaque();
      }
      const desfazer = await publicar<"cardapio">("cardapio", (c) => ({ ...c, destaques: [produtoId], escondidos: [produtoId] }));
      try {
        const s = await carregar();
        const inicio = await s.inicio();
        expect(inicio).not.toContain(produto.nome);
        expect(inicio).not.toContain('data-testid="hoje-no-almoco"');
        const cardapio = await s.cardapio();
        expect(cardapio).not.toContain(produto.nome);
        expect(cardapio).not.toContain('data-testid="destaques-da-casa"');
        const v = (await s.vitrine())!;
        expect(v.hojeNoAlmoco).toEqual([]);
        expect(v.produtos.some((p) => p.slug === produto.slug)).toBe(false);
        const { destaquesDaCasa } = await import("../app/_partes/vitrine-do-site");
        expect(destaquesDaCasa(v)).toEqual([]);
      } finally {
        await desfazer();
      }
    } finally {
      vi.useRealTimers();
      await escolherAlmocoDoDia(db, gerente, { data: hoje, produtos: [] });
      await cancelarDataEspecial(db, gerente, { tipo: "unidade", id: especial });
    }
  });
});

describe("almoço do dia (S2 e P11)", () => {
  it('a escolha da gestão vale na hora: "Hoje no almoço" e o cardápio da semana do almoço corporativo (sem preço)', async () => {
    const amanha = somarDias(hoje, 1);
    await escolherAlmocoDoDia(db, gerente, { data: hoje, produtos: [produtoId] });
    await escolherAlmocoDoDia(db, gerente, { data: amanha, produtos: [produtoId] });
    const s = await carregar();
    const v = (await s.vitrine())!;
    expect(v.hojeNoAlmoco.map((p) => p.slug)).toEqual([produto.slug]);
    expect(v.semanaDoAlmoco.map((d) => d.data)).toEqual(expect.arrayContaining([hoje, amanha]));
    const empresas = await s.almocoCorporativo();
    expect(empresas).toContain('data-testid="cardapio-da-semana"');
    expect(empresas).toContain(produto.nome);
    expect(empresas).not.toMatch(/R\$/);
    // Escondido só no site: sai também do almoço do dia.
    const desfazer = await publicar<"cardapio">("cardapio", (c) => ({ ...c, escondidos: [produtoId] }));
    try {
      const w = (await (await carregar()).vitrine())!;
      expect(w.hojeNoAlmoco).toEqual([]);
    } finally {
      await desfazer();
    }
    await escolherAlmocoDoDia(db, gerente, { data: hoje, produtos: [] });
    await escolherAlmocoDoDia(db, gerente, { data: amanha, produtos: [] });
    // Sem o prato nos dois dias, ele sai do cardápio da semana (outros testes podem ter deixado pratos em outros dias).
    expect(await (await carregar()).almocoCorporativo()).not.toContain(produto.nome);
  });
});

describe("agenda, avisos e quem somos", () => {
  it("a agenda mostra de hoje em diante; o que passou sai sozinho", async () => {
    const evento = (titulo: string, data: string) => ({ titulo, data, hora: "a partir das 19h", texto: "Evento de teste.", foto: null, link: "" });
    const desfazer = await publicar<"agenda">("agenda", (c) => ({ ...c, eventos: [evento("Evento que passou", somarDias(hoje, -1)), evento("Evento que vem", somarDias(hoje, 3))] }));
    try {
      const s = await carregar();
      const agenda = await s.agenda();
      expect(agenda).toContain("Evento que vem");
      expect(agenda).not.toContain("Evento que passou");
      // Nos próximos 7 dias: aparece também no Início.
      expect(await s.inicio()).toContain("Evento que vem");
    } finally {
      await desfazer();
    }
    expect(await (await carregar()).agenda()).toContain('data-testid="agenda-vazia"');
  });

  it('o aviso aparece só entre "entra" e "sai" (na hora da loja); "só no Início" não aparece nas outras páginas', async () => {
    const agoraLocal = (await sql<{ d: string }>`SELECT to_char(now() AT TIME ZONE u.fuso_horario, 'YYYY-MM-DD"T"HH24:MI') AS d FROM site_unidade u`.execute(db)).rows[0]!.d;
    // Hora da loja daqui a N minutos (o fuso é o da unidade, o mesmo do almoço; nunca o UTC do servidor).
    const daquiA = async (minutos: number) =>
      (await sql<{ d: string }>`SELECT to_char(now() AT TIME ZONE u.fuso_horario + make_interval(mins => ${minutos}), 'YYYY-MM-DD"T"HH24:MI') AS d FROM site_unidade u`.execute(db)).rows[0]!.d;
    const ontem = `${somarDias(agoraLocal.slice(0, 10), -1)}T00:00`;
    const amanha = `${somarDias(agoraLocal.slice(0, 10), 1)}T23:00`;
    const depois = `${somarDias(agoraLocal.slice(0, 10), 2)}T10:00`;
    const aviso = (texto: string, onde: "todas" | "inicio", entra: string, sai: string) => ({ texto, onde, entra, sai, link: "/cardapio", textoDoLink: "Ver o cardápio" });
    const [mais60, mais90, mais300, menos60, menos300] = [await daquiA(60), await daquiA(90), await daquiA(300), await daquiA(-60), await daquiA(-300)];
    const desfazer = await publicar<"avisos">("avisos", () => ({
      avisos: [
        aviso("Aviso em todas", "todas", ontem, amanha),
        aviso("Aviso do Início", "inicio", ontem, amanha),
        aviso("Aviso que ainda vai entrar", "todas", amanha, depois),
        // Pelo fuso: com o UTC (3 h à frente da loja) estes dois apareceriam/sumiriam errado.
        aviso("Aviso que entra daqui a 1h30", "todas", mais90, mais300),
        aviso("Aviso que saiu há 1 hora", "todas", menos300, menos60),
        aviso("Aviso da última hora", "todas", menos60, mais60),
      ],
    }));
    try {
      const s = await carregar();
      const visite = await s.visite();
      expect(visite).toContain("Aviso em todas");
      expect(visite).not.toContain("Aviso do Início");
      expect(visite).not.toContain("Aviso que ainda vai entrar");
      expect(visite).not.toContain("Aviso que entra daqui a 1h30");
      expect(visite).not.toContain("Aviso que saiu há 1 hora");
      expect(visite).toContain("Aviso da última hora");
      const inicio = await s.inicio();
      expect(inicio).toContain("Aviso em todas");
      expect(inicio).toContain("Aviso do Início");
    } finally {
      await desfazer();
    }
    expect(await (await carregar()).visite()).not.toContain('data-testid="avisos-da-casa"');
  });

  it('Quem somos vem do painel; "Texto provisório." só nas partes que ainda têm o selo', async () => {
    let s = await carregar();
    const v1 = await s.quemSomos();
    expect(v1).toContain("Nossa história");
    // Missão, visão e valores oficiais (0119): sem o selo; a nota fica só na abertura e na história.
    expect(v1.match(/data-testid="nota-provisoria"/g)?.length).toBe(2);
    expect(v1).toContain(CULTURA_OFICIAL.visao);
    // Cada valor "Título: texto" sai com o título em negrito e o resto normal.
    expect(v1).toContain("<li><strong>Respeito:</strong> valorizar todas as pessoas, respeitando as diferenças, as normas e os procedimentos.</li>");
    expect(v1.match(/<li><strong>[^<]+:<\/strong> /g)?.length).toBe(CULTURA_OFICIAL.valores.length);
    const desfazer = await publicar<"quem-somos">("quem-somos", (c) => ({ ...c, historia: { ...c.historia, marcos: [{ ano: "2026", texto: "Marco de teste da casa." }] } }), ["google", "missao", "visao", "valores"]);
    try {
      s = await carregar();
      const html = await s.quemSomos();
      expect(html).toContain("Marco de teste da casa.");
      // Abertura e história sem selo: a nota fica só em missão, visão e valores.
      expect(html.match(/data-testid="nota-provisoria"/g)?.length).toBe(1);
    } finally {
      await desfazer();
    }
  });
});
