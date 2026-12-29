/**
 * E25.7 (decisão 0056), contra PostgreSQL real e com os papéis do site, como em produção: medição própria (só
 * contagens, nada de IP; robô, "não rastrear" e endereço inventado não contam), kit para empresas em PDF (os textos do
 * painel, sem preço) e os dados estruturados para o Google (o que a página mostra). Só dados fictícios.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ligarPapelDoSite, senhaLocalDoOrcamento, sql, type Banco } from "@erp/banco";
import { cancelarDataEspecial, PRIVACIDADE_AVISOS_NO_CELULAR, PRIVACIDADE_MEDICAO_DE_VISITAS, publicarVersaoDoSite, salvarDataDaUnidade, salvarRascunhoDoSite, verPaginaDoSite, type Ator, type ConteudoDe } from "@erp/dominio";
import { atorDoCargo } from "../../../packages/dominio/testes/apoio";
import { prepararSite, URL_TESTE, fecharConexoesDoSite } from "./apoio-site";

vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => undefined }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NAO_ENCONTRADA");
  },
}));

let db: Banco;
let socio: Ator;
let produto: Awaited<ReturnType<typeof prepararSite>>["produto"];

async function carregar() {
  await fecharConexoesDoSite();
  vi.resetModules();
  for (const k of ["__vitrine", "__conteudoDoSite", "__kit", "__medicao"]) delete (globalThis as Record<string, unknown>)[k];
  const html = async (p: Promise<Parameters<typeof renderToStaticMarkup>[0]>) => renderToStaticMarkup(await p);
  return {
    medir: (await import("../app/medir/route")).POST,
    medicao: await import("../app/_partes/medicao"),
    kit: (await import("../app/para-empresas/kit.pdf/route")).GET,
    inicio: async () => html((await import("../app/page")).default()),
    perguntas: async () => html((await import("../app/perguntas/page")).default()),
    produto: async () => html((await import("../app/cardapio/[categoria]/[produto]/page")).default({ params: Promise.resolve({ categoria: produto.categoria, produto: produto.slug }) })),
    servico: async () => html((await import("../app/_partes/PaginaDoServico")).PaginaDoServico({ caminho: "/para-empresas/coffee-break" })),
    privacidade: async () => html((await import("../app/privacidade/page")).default()),
  };
}

/** Conecta com o papel real de gravação do site (login próprio, como o site no ar). */
async function comoGravacao<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL_SITE_ORCAMENTO });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

let hojeNaLoja = "";

const pedir = (corpo: unknown, cabecalhos: Record<string, string> = {}) =>
  new Request("http://site.teste/medir", { method: "POST", body: typeof corpo === "string" ? corpo : JSON.stringify(corpo), headers: { "content-type": "text/plain;charset=UTF-8", "user-agent": "Mozilla/5.0 (Linux; Android 14) Chrome/131.0 Mobile", ...cabecalhos } });

const contagem = async (tipo: string, caminho: string, extra: string) =>
  (await sql<{ n: number }>`
    SELECT coalesce(sum(quantidade), 0)::int AS n FROM site_medicao_dia
    WHERE tipo = ${tipo} AND caminho = ${caminho} AND (origem = ${extra} OR alvo = ${extra})
      AND dia = (now() AT TIME ZONE (SELECT fuso_horario FROM site_unidade))::date`.execute(db)).rows[0]!.n;

/** Os blocos JSON-LD de um HTML (arrays viram vários blocos). */
function jsonLd(html: string): Record<string, unknown>[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((m) => {
    const d = JSON.parse(m[1]!) as unknown;
    return (Array.isArray(d) ? d : [d]) as Record<string, unknown>[];
  });
}

/** Os textos escritos no PDF (Tj com texto em hexadecimal, WinAnsi). */
async function textosDoPdf(bytes: Uint8Array): Promise<string> {
  const doc = await PDFDocument.load(bytes);
  let saida = "";
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.get(PDFName.of("Subtype"))?.toString() === "/Image") continue;
    const conteudo = Buffer.from(decodePDFRawStream(obj).decode()).toString("latin1");
    for (const m of conteudo.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) saida += `${Buffer.from(m[1]!, "hex").toString("latin1")}\n`;
  }
  return saida;
}

beforeAll(async () => {
  const r = await prepararSite();
  db = r.db;
  produto = r.produto;
  process.env.DATABASE_URL_SITE = r.urlDoSite;
  process.env.DATABASE_URL_SITE_ORCAMENTO = await ligarPapelDoSite(URL_TESTE, senhaLocalDoOrcamento(), "erp_site_orcamento");
  process.env.VITRINE_CACHE_SEGUNDOS = "0";
  socio = await atorDoCargo(db, "dono");
  hojeNaLoja = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
});
afterAll(async () => {
  await fecharConexoesDoSite();
  await db.destroy();
});

describe("medição própria (sem cookies, só contagens)", () => {
  it("visita e clique somam na memória e o minuto grava só as somas do dia, pelo papel de gravação do site", async () => {
    const s = await carregar();
    const antesVisita = await contagem("visita", "/cardapio", "busca");
    const antesClique = await contagem("clique", "/visite", "whatsapp");
    for (let i = 0; i < 3; i++) expect((await s.medir(pedir({ t: "v", c: "/cardapio", o: "busca" }))).status).toBe(204);
    expect((await s.medir(pedir({ t: "c", c: "/visite", a: "whatsapp" }))).status).toBe(204);
    expect(s.medicao.contagensNaMemoria()).toBe(2);
    expect(await s.medicao.descarregar()).toBe(2);
    expect(s.medicao.contagensNaMemoria()).toBe(0);
    expect(await contagem("visita", "/cardapio", "busca")).toBe(antesVisita + 3);
    expect(await contagem("clique", "/visite", "whatsapp")).toBe(antesClique + 1);
    // Página de produto que existe conta; endereço inventado (também no formato de produto) nem entra na memória.
    await s.medir(pedir({ t: "v", c: `/cardapio/${produto.categoria}/${produto.slug}`, o: "direto" }));
    await s.medir(pedir({ t: "v", c: "/pagina-que-nao-existe", o: "direto" }));
    await s.medir(pedir({ t: "v", c: `/cardapio/${produto.categoria}/produto-inventado`, o: "direto" }));
    expect(s.medicao.contagensNaMemoria()).toBe(1);
    expect(await s.medicao.descarregar()).toBe(1);
    expect(await contagem("visita", "/pagina-que-nao-existe", "direto")).toBe(0);
  });

  it("não conta: robô, quem pede para não ser acompanhado, prévia, corpo estranho ou grande; responde sempre 204", async () => {
    const s = await carregar();
    const casos: [unknown, Record<string, string>][] = [
      [{ t: "v", c: "/", o: "direto" }, { "user-agent": "Googlebot/2.1 (+http://www.google.com/bot.html)" }],
      [{ t: "v", c: "/", o: "direto" }, { "user-agent": "WhatsApp/2.23" }],
      [{ t: "v", c: "/", o: "direto" }, { dnt: "1" }],
      [{ t: "v", c: "/", o: "direto" }, { "sec-gpc": "1" }],
      [{ t: "v", c: "/previa/abc", o: "direto" }, {}],
      [{ t: "v", c: "/", o: "https://www.google.com/search?q=nome+da+pessoa" }, {}],
      [{ t: "v", c: "/Cardapio", o: "direto" }, {}],
      [{ t: "c", c: "/", a: "telegram" }, {}],
      // iFood não é tipo de toque: o site não mostra iFood (decisão 0040), não há link para medir.
      [{ t: "c", c: "/", a: "ifood" }, {}],
      [{ t: "x", c: "/" }, {}],
      ["não é JSON", {}],
      [JSON.stringify({ t: "v", c: "/", o: "direto", lixo: "x".repeat(600) }), {}],
    ];
    for (const [corpo, cab] of casos) {
      const r = await s.medir(pedir(corpo, cab));
      expect(r.status, JSON.stringify(cab)).toBe(204);
      expect(r.headers.get("set-cookie")).toBeNull();
    }
    expect(s.medicao.contagensNaMemoria()).toBe(0);
  });

  it("a memória do minuto tem teto; nada de IP ou identificador no banco", async () => {
    const s = await carregar();
    for (let i = 0; i < s.medicao.MAXIMO_DE_CONTAGENS + 50; i++) s.medicao.anotar({ tipo: "visita", caminho: `/inventado-${i}`, origem: "direto" }, hojeNaLoja);
    expect(s.medicao.contagensNaMemoria()).toBe(s.medicao.MAXIMO_DE_CONTAGENS);
    expect(await s.medicao.descarregar()).toBe(0);
    const colunas = await sql<{ column_name: string }>`SELECT column_name FROM information_schema.columns WHERE table_name = 'site_medicao_dia' ORDER BY ordinal_position`.execute(db);
    expect(colunas.rows.map((c) => c.column_name)).toEqual(["dia", "tipo", "caminho", "origem", "alvo", "quantidade"]);
  });

  it("papéis: o site (leitura) não lê a medição; o de gravação só chama a função; as contagens não se apagam", async () => {
    const como = (papel: string, consulta: string) =>
      db.transaction().execute(async (trx) => {
        await sql.raw(`SET LOCAL ROLE ${papel}`).execute(trx);
        return sql.raw(consulta).execute(trx);
      });
    await expect(como("erp_site", "SELECT * FROM site_medicao_dia")).rejects.toThrow(/permission denied/);
    await expect(como("erp_site", `SELECT site_contar('[]'::jsonb)`)).rejects.toThrow(/permission denied/);
    await expect(como("erp_site_orcamento", "SELECT * FROM site_medicao_dia")).rejects.toThrow(/permission denied/);
    await expect(como("erp_site_orcamento", "INSERT INTO site_medicao_dia VALUES (current_date, 'visita', '/', 'direto', '', 1)")).rejects.toThrow(/permission denied/);
    // Pela função: só o que tem regra; n fora do intervalo (comparado como número, até 1e30) é ignorado sem derrubar o lote.
    const r = await como(
      "erp_site_orcamento",
      `SELECT site_contar('[{"tipo":"visita","caminho":"/","origem":"direto","n":2},{"tipo":"visita","caminho":"/","origem":"direto","n":0},{"tipo":"visita","caminho":"/","origem":"direto","n":20000},{"tipo":"visita","caminho":"/","origem":"direto","n":1e30},{"tipo":"visita","caminho":"/","origem":"direto","n":-3},{"tipo":"visita","caminho":"/","origem":"direto","n":1.5},{"tipo":"visita","caminho":"/","origem":"direto","n":"5"},{"tipo":"clique","caminho":"/","alvo":"whatsapp","origem":"busca","n":1}]'::jsonb) AS n`,
    );
    expect((r.rows[0] as { n: number }).n).toBe(1);
    await expect(sql`DELETE FROM site_medicao_dia`.execute(db)).rejects.toThrow();
    await expect(sql`TRUNCATE site_medicao_dia`.execute(db)).rejects.toThrow();
  });
});

describe("política de privacidade", () => {
  it("a publicada explica a medição própria (sem cookie, sem IP, Não rastrear e GPC) e segue com o selo de provisório", async () => {
    const s = await carregar();
    const html = await s.privacidade();
    expect(html).not.toContain("Hoje o site não mede as visitas");
    for (const p of PRIVACIDADE_MEDICAO_DE_VISITAS.paragrafos) expect(html).toContain(p.replace(/"/g, "&quot;"));
    expect(html).toMatch(/sem cookies/);
    expect(html).toMatch(/Não rastrear/);
    expect(html).toMatch(/GPC/);
    // O site não mostra iFood (decisão 0040; lista de proibidos do site.spec.ts).
    expect(html).not.toMatch(/ifood/i);
    const noAr = (await sql<{ versao: number; provisorios: string[]; nota: string }>`
      SELECT n.numero AS versao, n.provisorios, v.nota FROM site_versao_no_ar n JOIN site_versao v ON v.id = n.versao_id WHERE n.chave = 'privacidade'`.execute(db)).rows[0]!;
    expect(noAr.versao).toBeGreaterThanOrEqual(2);
    expect(noAr.provisorios).toContain("secoes");
    // A última versão do arquivo: a da 0075 ou a da 0174 (os avisos no celular), que parte da que estava no ar.
    expect(noAr.nota).toMatch(/^(E25\.7|Plano da senha, PR 10):/);
  });

  it("explica os avisos no celular: o que guarda (sem nome), para quê, por quanto tempo e como parar (migração 0174)", async () => {
    const html = await (await carregar()).privacidade();
    expect(html).toContain(PRIVACIDADE_AVISOS_NO_CELULAR.titulo);
    for (const p of PRIVACIDADE_AVISOS_NO_CELULAR.paragrafos) expect(html).toContain(p.replace(/"/g, "&quot;"));
    // A medição continua lá (a 0174 parte da versão no ar).
    for (const p of PRIVACIDADE_MEDICAO_DE_VISITAS.paragrafos) expect(html).toContain(p.replace(/"/g, "&quot;"));
  });
});

describe("medição: dia da visita e lote grande no tempo-limite do papel real", () => {
  it("a soma leva o dia em que a visita aconteceu (hoje ou ontem, no fuso da loja); outro dia é ignorado", async () => {
    const ontem = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date - 1, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    const antes = (await sql<{ n: number }>`SELECT coalesce(sum(quantidade), 0)::int AS n FROM site_medicao_dia WHERE dia = ${ontem}::date AND caminho = '/agenda' AND origem = 'busca'`.execute(db)).rows[0]!.n;
    const r = await comoGravacao((c) =>
      c.query<{ n: number }>("SELECT site_contar($1::jsonb) AS n", [
        JSON.stringify([
          { tipo: "visita", caminho: "/agenda", origem: "busca", n: 4, dia: ontem },
          { tipo: "visita", caminho: "/agenda", origem: "busca", n: 9, dia: "2020-01-01" },
          { tipo: "visita", caminho: "/agenda", origem: "busca", n: 9, dia: "amanhã" },
        ]),
      ]),
    );
    expect(r.rows[0]!.n).toBe(1);
    const depois = (await sql<{ n: number }>`SELECT coalesce(sum(quantidade), 0)::int AS n FROM site_medicao_dia WHERE dia = ${ontem}::date AND caminho = '/agenda' AND origem = 'busca'`.execute(db)).rows[0]!.n;
    expect(depois).toBe(antes + 4);
    // No site: a contagem guarda o dia de quando a visita foi anotada, e é ele que vai ao banco.
    const s = await carregar();
    s.medicao.anotar({ tipo: "visita", caminho: "/agenda", origem: "instagram" }, ontem);
    expect(await s.medicao.descarregar()).toBe(1);
    expect((await sql<{ n: number }>`SELECT coalesce(sum(quantidade), 0)::int AS n FROM site_medicao_dia WHERE dia = ${ontem}::date AND caminho = '/agenda' AND origem = 'instagram'`.execute(db)).rows[0]!.n).toBeGreaterThan(0);
  });

  it("com o papel real (erp_site_orcamento) e o tempo-limite dele: 2 mil caminhos inventados de produto mais visitas reais, as reais são gravadas a tempo", async () => {
    const antes = await contagem("visita", "/visite", "outro_site");
    const inventados = Array.from({ length: 2000 }, (_, i) => ({ tipo: "visita", caminho: `/cardapio/${produto.categoria}/inventado-${i}`, origem: "direto", n: 1 }));
    const reais = Array.from({ length: 4 }, () => ({ tipo: "visita", caminho: "/visite", origem: "outro_site", n: 1 }));
    const lote = [...inventados, ...reais];
    let aceitos = 0;
    const comeco = Date.now();
    await comoGravacao(async (c) => {
      // O tempo-limite do papel no servidor (papeis.ts: 3 s); aqui fixado na sessão para valer igual no teste.
      await c.query("SET statement_timeout = '3s'");
      for (let i = 0; i < lote.length; i += 500) aceitos += (await c.query<{ n: number }>("SELECT site_contar($1::jsonb) AS n", [JSON.stringify(lote.slice(i, i + 500))])).rows[0]!.n;
    });
    expect(aceitos).toBe(4);
    expect(await contagem("visita", "/visite", "outro_site")).toBe(antes + 4);
    expect(Date.now() - comeco).toBeLessThan(5000);
  });
});

describe("kit para empresas em PDF", () => {
  it("falha na montagem fica guardada por 60 s (não refaz a cada pedido)", async () => {
    vi.resetModules();
    let tentativas = 0;
    vi.doMock("../app/_partes/kit-pdf", () => ({
      montarKit: async () => {
        tentativas++;
        throw new Error("falha de teste");
      },
    }));
    try {
      delete (globalThis as Record<string, unknown>).__kit;
      const { GET } = await import("../app/para-empresas/kit.pdf/route");
      expect((await GET(new Request("http://site.teste/para-empresas/kit.pdf"))).status).toBe(503);
      expect((await GET(new Request("http://site.teste/para-empresas/kit.pdf"))).status).toBe(503);
      expect(tentativas).toBe(1);
    } finally {
      vi.doUnmock("../app/_partes/kit-pdf");
      delete (globalThis as Record<string, unknown>).__kit;
    }
  });

  it("os textos do painel (Para empresas e Dados da casa), sem preço; guardado até a página mudar de versão", async () => {
    const s = await carregar();
    const r = await s.kit(new Request("http://site.teste/para-empresas/kit.pdf"));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/pdf");
    expect(r.headers.get("content-disposition")).toContain("kit-para-empresas.pdf");
    const bytes = new Uint8Array(await r.arrayBuffer());
    expect(Buffer.from(bytes.subarray(0, 5)).toString()).toBe("%PDF-");
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(5);
    expect(doc.getTitle()).toMatch(/Kit para empresas/);
    // As fotos da página entram (3 da capa e 3 de cada aba de pacotes).
    const imagens = [...doc.context.enumerateIndirectObjects()].filter(([, o]) => o instanceof PDFRawStream && o.dict.get(PDFName.of("Subtype"))?.toString() === "/Image");
    expect(imagens.length).toBeGreaterThanOrEqual(12);
    const pagina = (await verPaginaDoSite(db, socio, { chave: "para-empresas" })).atual.conteudo as ConteudoDe<"para-empresas">;
    const texto = await textosDoPdf(bytes);
    expect(texto).toContain(pagina.servicos[0]!.titulo);
    expect(texto).toContain(pagina.coffee.pacotes[0]!.nome);
    expect(texto).toContain("Texto provisório.");
    expect(texto).not.toMatch(/R\$\s?\d/);
    // A mesma versão: o mesmo arquivo e o 304 pelo ETag.
    const etag = r.headers.get("etag")!;
    expect((await s.kit(new Request("http://site.teste/para-empresas/kit.pdf", { headers: { "if-none-match": etag } }))).status).toBe(304);
    // Versão nova do Para empresas: kit novo, com o texto novo.
    const antes = await verPaginaDoSite(db, socio, { chave: "para-empresas" });
    const novo = { ...pagina, servicos: pagina.servicos.map((x, i) => (i === 0 ? { ...x, titulo: "Coffee break do kit" } : x)) };
    const v = await salvarRascunhoDoSite(db, socio, { chave: "para-empresas", base: antes.atual.versao, conteudo: novo, provisorios: antes.atual.provisorios });
    await publicarVersaoDoSite(db, socio, { chave: "para-empresas", versao: v.versao });
    try {
      const r2 = await s.kit(new Request("http://site.teste/para-empresas/kit.pdf"));
      expect(r2.headers.get("etag")).not.toBe(etag);
      expect(await textosDoPdf(new Uint8Array(await r2.arrayBuffer()))).toContain("Coffee break do kit");
    } finally {
      const agora = await verPaginaDoSite(db, socio, { chave: "para-empresas" });
      const w = await salvarRascunhoDoSite(db, socio, { chave: "para-empresas", base: agora.atual.versao, conteudo: pagina, provisorios: antes.atual.provisorios });
      await publicarVersaoDoSite(db, socio, { chave: "para-empresas", versao: w.versao });
    }
  });
});

describe("cores do kit", () => {
  it("são as mesmas variáveis --site-* do tema do site (nada de cor solta no gerador do PDF)", async () => {
    const { CORES_DO_KIT_EM_PDF } = await import("@erp/interface");
    const css = readFileSync(join(import.meta.dirname, "..", "app", "tema-do-site.css"), "utf8");
    const variavel = (nome: string) => new RegExp(`--site-${nome}:\\s*(#[0-9a-fA-F]{6})`).exec(css)?.[1]?.toLowerCase();
    expect(CORES_DO_KIT_EM_PDF).toEqual({
      escuro: variavel("escuro"),
      texto: variavel("creme-texto"),
      apoio: variavel("creme-apoio"),
      brasa: variavel("creme-link"),
      creme: variavel("creme"),
      ambar: variavel("ambar"),
      claro: variavel("escuro-titulo"),
    });
  });
});

describe("dados estruturados para o Google", () => {
  it("Início: restaurante com id, cardápio, endereço e horário; nada de nota ou avaliação; datas especiais do cadastro", async () => {
    const dia = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE 'America/Sao_Paulo')::date + 10, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    const gerente = await atorDoCargo(db, "gerente");
    const h = await salvarDataDaUnidade(db, gerente, { data: dia, aberta: false, motivo: "Feriado do teste" });
    const especial = h.datas.find((x) => x.data === dia)!.id;
    const s = await carregar();
    let blocos: Record<string, unknown>[];
    try {
      blocos = jsonLd(await s.inicio());
    } finally {
      await cancelarDataEspecial(db, gerente, { tipo: "unidade", id: especial });
    }
    const casa = blocos.find((b) => Array.isArray(b["@type"]) && (b["@type"] as string[]).includes("Restaurant"))!;
    expect(casa).toMatchObject({ "@context": "https://schema.org", "@id": "https://emotionjf.com.br/#casa", hasMenu: "https://emotionjf.com.br/cardapio" });
    expect(casa.address).toMatchObject({ "@type": "PostalAddress", addressCountry: "BR" });
    expect((casa.openingHoursSpecification as unknown[]).length).toBeGreaterThan(0);
    expect(casa.specialOpeningHoursSpecification).toEqual(expect.arrayContaining([{ "@type": "OpeningHoursSpecification", validFrom: dia, validThrough: dia, opens: "00:00", closes: "00:00" }]));
    expect(JSON.stringify(blocos)).not.toMatch(/aggregateRating|"review"|ratingValue/);
  });

  it("Perguntas: FAQPage com as mesmas perguntas da página; produto: item do cardápio com a trilha; serviço cita a casa pelo id", async () => {
    const s = await carregar();
    const perguntas = (await verPaginaDoSite(db, socio, { chave: "perguntas" })).atual.conteudo as ConteudoDe<"perguntas">;
    const faq = jsonLd(await s.perguntas()).find((b) => b["@type"] === "FAQPage")!;
    expect((faq.mainEntity as { name: string }[]).map((q) => q.name)).toEqual(perguntas.perguntas.map((p) => p.pergunta));
    const doProduto = jsonLd(await s.produto());
    expect(doProduto.find((b) => b["@type"] === "MenuItem")).toMatchObject({ name: produto.nome });
    const trilha = doProduto.find((b) => b["@type"] === "BreadcrumbList")!;
    expect((trilha.itemListElement as { position: number; name: string }[]).map((x) => x.position)).toEqual([1, 2, 3, 4]);
    expect((trilha.itemListElement as { name: string }[]).at(-1)!.name).toBe(produto.nome);
    const servico = jsonLd(await s.servico()).find((b) => b["@type"] === "Service")!;
    expect(servico.provider).toMatchObject({ "@id": "https://emotionjf.com.br/#casa" });
  });
});
