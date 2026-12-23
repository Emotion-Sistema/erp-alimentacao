/**
 * Fotos dos produtos no cardápio da loja online (ideia 27 do cliente, 23/12/2026; decisão 0051 H13 revista; decisão 0022).
 * Contra PostgreSQL real, no papel restrito da loja (erp_loja, com as permissões da implantação), só dados e imagens
 * fictícios (gerados aqui):
 * - o produto com foto aparece com a versão e o tamanho, e a rota entrega o WebP refeito pelo servidor;
 * - o produto sem foto aparece sem ela, e a rota responde 404;
 * - a foto tirada, a trocada (a antiga), a recusada no envio, a de produto desativado e a de categoria desativada não
 *   aparecem, e a rota responde 404 (ou manda para a foto que vale agora, nunca a antiga);
 * - a loja mostra exatamente as fotos que o site pode mostrar (a mesma visão do banco);
 * - nada interno na resposta (id da foto, quem enviou, quando, o sha256 inteiro) e o papel da loja não lê o arquivo, quem
 *   enviou nem as fotos antigas direto na tabela;
 * - id torto, limite de requisições por IP e o teto geral.
 */
import { randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { removerFotoDoProduto, salvarCategoria, salvarFotoDoProduto, salvarProduto, salvarTipoDeProducao, type Ator } from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, naMesmaJanela, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as api from "../src/servidor/loja-online";

let db: Banco;
let lojaDb: Banco;
let gerente: Ator;
const BASE = "http://localhost:3001";
const sufixo = randomUUID().slice(0, 6);
const ids: Record<"comFoto" | "semFoto" | "trocada" | "tirada" | "recusada" | "desativado" | "deCategoriaFora", number> = {
  comFoto: 0,
  semFoto: 0,
  trocada: 0,
  tirada: 0,
  recusada: 0,
  desativado: 0,
  deCategoriaFora: 0,
};
/** O id da foto (produto_foto.id) de cada produto que teve foto: nunca pode aparecer para o público. */
const idsDasFotos: number[] = [];
let shaAntigoDaTrocada = "";

/** PNG de uma cor só, montado à mão (nunca foto de verdade). */
function png(largura: number, altura: number, cor: [number, number, number]): Buffer {
  const bloco = (tipo: string, dados: Buffer) => {
    const t = Buffer.from(tipo, "ascii");
    const tam = Buffer.alloc(4);
    tam.writeUInt32BE(dados.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, dados])));
    return Buffer.concat([tam, t, dados, crc]);
  };
  const cab = Buffer.alloc(13);
  cab.writeUInt32BE(largura, 0);
  cab.writeUInt32BE(altura, 4);
  cab[8] = 8;
  cab[9] = 2;
  const linha = Buffer.alloc(1 + largura * 3);
  for (let x = 0; x < largura; x++) linha.set(cor, 1 + x * 3);
  const bruto = Buffer.concat(Array.from({ length: altura }, () => linha));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco("IHDR", cab), bloco("IDAT", deflateSync(bruto)), bloco("IEND", Buffer.alloc(0))]);
}
const enviar = async (produtoId: number, cor: [number, number, number], largura = 400, altura = 300) => {
  const f = await salvarFotoDoProduto(db, gerente, { produtoId, arquivo: png(largura, altura, cor).toString("base64") });
  idsDasFotos.push(f.id);
  return f;
};

function chamar(caminho: string, opcoes: { ip?: string; cabecalhos?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { host: "localhost:3001", ...opcoes.cabecalhos };
  if (opcoes.ip) headers["x-forwarded-for"] = opcoes.ip;
  const url = new URL(`${BASE}${caminho}`);
  const produto = decodeURIComponent(url.pathname.split("/").at(-1)!);
  return api.verFoto(new Request(url, { headers }), produto);
}
const cardapio = async () => (await api.verCardapio(new Request(`${BASE}/api/loja/cardapio`, { headers: { host: "localhost:3001" } }))).json();
const fotoNoCardapio = async (produtoId: number) => {
  const c = await cardapio();
  return c.itens.find((i: { id: number }) => i.id === produtoId);
};
/** O endereço que a tela monta (a versão que o cardápio mandou). */
const endereco = (produtoId: number, versao: string) => `/api/loja/foto/${produtoId}?v=${versao}`;

/** Todas as chaves de um JSON, em qualquer nível. */
function chavesDe(x: unknown, saida = new Set<string>()): Set<string> {
  if (Array.isArray(x)) x.forEach((y) => chavesDe(y, saida));
  else if (x && typeof x === "object")
    for (const [k, y] of Object.entries(x)) {
      saida.add(k);
      chavesDe(y, saida);
    }
  return saida;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  // A loja roda no papel restrito dela (erp_loja, decisão 0059), com as permissões da implantação.
  lojaDb = await bancoDaLoja(db);
  api.usarBanco(() => lojaDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Fotos da loja ${sufixo}` })).id;
  const fora = (await salvarCategoria(db, gerente, { nome: `Fotos fora ${sufixo}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa fotos ${sufixo}`, area: "cozinha" })).id;
  const produto = async (nome: string, categoriaId = cat) =>
    (await salvarProduto(db, gerente, { nome: `${nome} ${sufixo}`, categoriaId, precoCentavos: 2000, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
  for (const k of Object.keys(ids) as (keyof typeof ids)[]) ids[k] = await produto(k, k === "deCategoriaFora" ? fora : cat);
  await enviar(ids.comFoto, [200, 120, 40]);
  shaAntigoDaTrocada = (await enviar(ids.trocada, [10, 120, 200])).sha256;
  await enviar(ids.trocada, [10, 200, 120], 640, 640);
  await enviar(ids.tirada, [90, 90, 90]);
  await removerFotoDoProduto(db, gerente, { produtoId: ids.tirada });
  await enviar(ids.desativado, [120, 40, 160]);
  await salvarProduto(db, gerente, { id: ids.desativado, ativo: false });
  await enviar(ids.deCategoriaFora, [160, 160, 40]);
  await salvarCategoria(db, gerente, { id: fora, nome: `Fotos fora ${sufixo}`, ativo: false });
  // Recusada no envio (pequena demais): o servidor não grava nada.
  await expect(salvarFotoDoProduto(db, gerente, { produtoId: ids.recusada, arquivo: png(150, 150, [1, 2, 3]).toString("base64") })).rejects.toThrow(/pequena demais/);
});
afterAll(async () => {
  await lojaDb.destroy();
  await db.destroy();
});

describe("fotos no cardápio da loja online (ideia 27)", () => {
  it("o produto com foto aparece com a imagem: o cardápio manda a versão e o tamanho, a rota entrega o WebP", async () => {
    const item = await fotoNoCardapio(ids.comFoto);
    const banco = (await sql<{ sha256: string; largura: number; altura: number; conteudo: Buffer }>`
      SELECT sha256, largura, altura, conteudo FROM produto_foto WHERE produto_id = ${ids.comFoto} AND ativa`.execute(db)).rows[0]!;
    expect(item.foto).toEqual({ versao: banco.sha256.slice(0, 16), largura: banco.largura, altura: banco.altura });
    const r = await chamar(endereco(ids.comFoto, item.foto.versao));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/webp");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(r.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const bytes = Buffer.from(await r.arrayBuffer());
    expect(bytes.equals(banco.conteudo)).toBe(true);
    expect(bytes.subarray(8, 12).toString("ascii")).toBe("WEBP");
    // O aparelho que já tem a foto pergunta pela etiqueta: 304, sem o arquivo.
    const de2 = await chamar(endereco(ids.comFoto, item.foto.versao), { cabecalhos: { "if-none-match": r.headers.get("etag")! } });
    expect(de2.status).toBe(304);
    expect((await de2.arrayBuffer()).byteLength).toBe(0);
    // Sem a versão (ou com outra): manda para o endereço certo, sem guardar o desvio.
    for (const caminho of [`/api/loja/foto/${ids.comFoto}`, endereco(ids.comFoto, "0000000000000000")]) {
      const desvio = await chamar(caminho);
      expect(desvio.status).toBe(308);
      expect(desvio.headers.get("location")).toBe(endereco(ids.comFoto, item.foto.versao));
      expect(desvio.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("o produto sem foto aparece sem ela, e a rota da foto dele responde 404", async () => {
    const item = await fotoNoCardapio(ids.semFoto);
    expect(item).toBeDefined();
    expect(item.foto).toBeNull();
    const r = await chamar(`/api/loja/foto/${ids.semFoto}?v=0000000000000000`);
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ erro: "nao_encontrado", mensagem: "Foto não encontrada." });
  });

  it("foto tirada, recusada no envio, de produto desativado e de categoria desativada: não aparece e a rota responde 404", async () => {
    const c = await cardapio();
    const porId = new Map(c.itens.map((i: { id: number }) => [i.id, i]));
    // Tirada e recusada: o produto continua no cardápio, sem foto.
    expect((porId.get(ids.tirada) as { foto: unknown }).foto).toBeNull();
    expect((porId.get(ids.recusada) as { foto: unknown }).foto).toBeNull();
    // Desativado e de categoria desativada: nem o produto aparece.
    expect(porId.has(ids.desativado)).toBe(false);
    expect(porId.has(ids.deCategoriaFora)).toBe(false);
    const versoes = (await sql<{ produto_id: number; v: string }>`SELECT produto_id, left(sha256, 16) AS v FROM produto_foto WHERE produto_id = ANY(${[ids.tirada, ids.desativado, ids.deCategoriaFora]}::integer[])`.execute(db)).rows;
    expect(versoes.length).toBe(3);
    for (const x of versoes) {
      for (const caminho of [endereco(x.produto_id, x.v), `/api/loja/foto/${x.produto_id}`]) expect((await chamar(caminho)).status, caminho).toBe(404);
    }
    for (const caminho of [endereco(ids.recusada, "0000000000000000"), `/api/loja/foto/${ids.recusada}`]) expect((await chamar(caminho)).status).toBe(404);
  });

  it("foto trocada: o cardápio manda a nova; o endereço da antiga leva à nova, e o arquivo antigo nunca sai", async () => {
    const item = await fotoNoCardapio(ids.trocada);
    const antiga = shaAntigoDaTrocada.slice(0, 16);
    expect(item.foto.versao).not.toBe(antiga);
    expect(item.foto).toMatchObject({ largura: 640, altura: 640 });
    const r = await chamar(endereco(ids.trocada, antiga));
    expect(r.status).toBe(308);
    expect(r.headers.get("location")).toBe(endereco(ids.trocada, item.foto.versao));
    const nova = await chamar(endereco(ids.trocada, item.foto.versao));
    const conteudoAntigo = (await sql<{ conteudo: Buffer }>`SELECT conteudo FROM produto_foto WHERE sha256 = ${shaAntigoDaTrocada}`.execute(db)).rows[0]!.conteudo;
    expect(Buffer.from(await nova.arrayBuffer()).equals(conteudoAntigo)).toBe(false);
  });

  it("a loja mostra exatamente as fotos que o site pode mostrar (a mesma regra do banco: a vitrine_foto)", async () => {
    const c = await cardapio();
    const daLoja = new Map<number, string>(c.itens.filter((i: { foto: unknown }) => i.foto).map((i: { id: number; foto: { versao: string } }) => [i.id, i.foto.versao]));
    const doSite = new Map(
      (await sql<{ id: number; v: string }>`SELECT p.id, left(v.sha256, 16) AS v FROM vitrine_foto v JOIN site_produto_publico p ON p.slug = v.produto`.execute(db)).rows.map((x) => [x.id, x.v]),
    );
    // Todo produto do cardápio online com foto tem a mesma foto no site; e todo produto do cardápio com foto no site tem a
    // foto na loja.
    for (const [id, v] of daLoja) expect(doSite.get(id), `produto ${id}`).toBe(v);
    for (const i of c.itens as { id: number; foto: unknown }[]) if (doSite.has(i.id)) expect(daLoja.has(i.id), `produto ${i.id}`).toBe(true);
    expect(daLoja.get(ids.comFoto)).toBeDefined();
  });

  it("nada interno: só versão, largura e altura no cardápio; nada de id da foto, quem enviou, quando ou o sha256 inteiro", async () => {
    const c = await cardapio();
    const comFoto = c.itens.filter((i: { foto: unknown }) => i.foto);
    expect(comFoto.length).toBeGreaterThan(0);
    for (const i of comFoto) expect(Object.keys(i.foto).sort()).toEqual(["altura", "largura", "versao"]);
    for (const k of chavesDe(c)) expect(k).not.toMatch(/fotoId|enviad|usuario|login|^por$|criado|atualizado|sha|caminho|arquivo|conteudo|ativa/i);
    const texto = JSON.stringify(c);
    const shas = (await sql<{ sha256: string }>`SELECT sha256 FROM produto_foto WHERE produto_id = ANY(${Object.values(ids)}::integer[])`.execute(db)).rows;
    for (const s of shas) expect(texto).not.toContain(s.sha256);
    // O id de cada foto não aparece como foto de nada (o cardápio não tem "fotoId" nem endereço por id da foto).
    expect(texto).not.toMatch(/foto\/\d/);
    // Na rota: só os cabeçalhos da imagem, nada do banco.
    const item = comFoto.find((i: { id: number }) => i.id === ids.comFoto);
    const r = await chamar(endereco(ids.comFoto, item.foto.versao));
    const cab = [...r.headers.entries()].map(([k, v]) => `${k}: ${v}`).join("\n");
    expect(cab).not.toMatch(/enviad|usuario|gerente|sha256|\/home|\/tmp|produto_foto/i);
    const nome = (await sql<{ nome: string }>`SELECT u.nome FROM usuario u JOIN produto_foto f ON f.enviada_por = u.id WHERE f.produto_id = ${ids.comFoto} AND f.ativa`.execute(db)).rows[0]!.nome;
    expect(texto).not.toContain(nome);
    expect(idsDasFotos.length).toBeGreaterThan(0);
  });

  it("o papel da loja só lê a visão das fotos: nem o arquivo, nem quem enviou, nem as fotos antigas na tabela", async () => {
    const negado = /permission denied|permissão negada/;
    await expect(sql`SELECT conteudo FROM produto_foto LIMIT 1`.execute(lojaDb)).rejects.toThrow(negado);
    await expect(sql`SELECT enviada_por FROM produto_foto LIMIT 1`.execute(lojaDb)).rejects.toThrow(negado);
    await expect(sql`SELECT sha256 FROM produto_foto LIMIT 1`.execute(lojaDb)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM vitrine_foto LIMIT 1`.execute(lojaDb)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM site_produto_publico LIMIT 1`.execute(lojaDb)).rejects.toThrow(negado);
    // O que o cardápio da unidade confere (qual é a foto ativa), sim.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM produto_foto WHERE produto_id = ${ids.comFoto} AND ativa`.execute(lojaDb)).rows[0]!.n).toBe(1);
    // Não muda nem grava nada nas fotos.
    await expect(sql`UPDATE produto_foto SET ativa = false WHERE produto_id = ${ids.comFoto}`.execute(lojaDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO produto_foto (produto_id, conteudo, largura, altura, sha256, enviada_por) VALUES (1, '\\x00', 1, 1, ${"0".repeat(64)}, 1)`.execute(lojaDb)).rejects.toThrow(negado);
    // A visão: só as colunas de mostrar, e só a ativa de produto à venda.
    const colunas = (await sql<{ c: string }>`SELECT column_name::text AS c FROM information_schema.columns WHERE table_name = 'loja_foto' ORDER BY ordinal_position`.execute(db)).rows.map((x) => x.c);
    expect(colunas).toEqual(["produto_id", "versao", "largura", "altura", "conteudo"]);
    const daVisao = (await sql<{ produto_id: number }>`SELECT produto_id FROM loja_foto WHERE produto_id = ANY(${Object.values(ids)}::integer[]) ORDER BY produto_id`.execute(lojaDb)).rows.map((x) => x.produto_id);
    expect(daVisao).toEqual([ids.comFoto, ids.trocada].sort((a, b) => a - b));
  });

  it("id torto responde 404 igual, sem ler foto nenhuma", async () => {
    for (const torto of ["0", "-1", "01", "1e3", "0x1", " 1", "abc", "99999999999", "2147483648", `${ids.comFoto}.webp`, "1;DROP"])
      expect((await chamar(`/api/loja/foto/${encodeURIComponent(torto)}?v=x`)).status, torto).toBe(404);
  });

  it("limite de requisições por IP (atrás do nosso proxy) e o teto geral da rota", async () => {
    const antes = process.env.CONFIAR_PROXY;
    process.env.CONFIAR_PROXY = "1";
    const original = { ...api.LIMITES.foto };
    const versao = (await fotoNoCardapio(ids.comFoto)).foto.versao;
    try {
      const [s, outroIp, geral] = await naMesmaJanela(db, ["minuto"], async () => {
        const ip = `10.96.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
        Object.assign(api.LIMITES.foto, original, { ip: 3 });
        const st: number[] = [];
        for (let i = 0; i < 4; i++) st.push((await chamar(endereco(ids.comFoto, versao), { ip })).status);
        const outro = (await chamar(endereco(ids.comFoto, versao), { ip: `10.97.${Math.floor(Math.random() * 250)}.1` })).status;
        api.LIMITES.foto.ip = original.ip;
        api.LIMITES.foto.todos = 1;
        return [st, outro, (await chamar(endereco(ids.comFoto, versao))).status] as const;
      });
      expect(s).toEqual([200, 200, 200, 429]);
      expect(outroIp).toBe(200);
      expect(geral).toBe(429);
    } finally {
      Object.assign(api.LIMITES.foto, original);
      if (antes === undefined) delete process.env.CONFIAR_PROXY;
      else process.env.CONFIAR_PROXY = antes;
    }
  });
});
