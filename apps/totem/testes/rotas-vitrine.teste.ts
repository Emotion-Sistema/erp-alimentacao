/**
 * A rota da foto do totem (PR A3, H215 a H217; skill pagina-publica), contra o PostgreSQL de verdade e no papel de verdade do
 * totem (`erp_totem`): começa por exigirTotem (sem cookie, inventado e revogado: 401); só a foto ativa do próprio produto que
 * vende no totem (a de outro produto, a trocada, a tirada e a de produto fora do totem nunca saem); a versão no endereço (308,
 * 304, cache privado e imutável); o tipo do conteúdo conferido nos bytes; os limites da rota (por aparelho, sem cookie por IP
 * antes do banco, e o fusível geral). Só dados fictícios.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { cadastrarTotem, parearTotem, removerFotoDoProduto, revogarTotem, salvarCategoria, salvarFotoDoProduto, salvarProduto, type Ator } from "@erp/dominio";
import { atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import { cardapio, LIMITES, usarBanco } from "../servidor/rotas";
import { foto, LIMITES_DA_VITRINE, usarBancoDaVitrine } from "../servidor/rotas-vitrine";

let db: Banco;
let totemDb: Banco;
let gerente: Ator;
let cat: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
let ips = 0;
const LIMITES_ANTES = structuredClone(LIMITES_DA_VITRINE);
const SEM_TOTEM_ANTES = { ...LIMITES.semTotem };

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

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  totemDb = await bancoDoTotem(db);
  usarBancoDaVitrine(() => totemDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  cat = (await salvarCategoria(db, gerente, { nome: `Vitrine do totem ${sufixo}` })).id;
  process.env.CONFIAR_PROXY = "1";
});
afterEach(() => {
  Object.assign(LIMITES_DA_VITRINE.foto, LIMITES_ANTES.foto);
  Object.assign(LIMITES.semTotem, SEM_TOTEM_ANTES);
  usarBanco(() => totemDb);
  usarBancoDaVitrine(() => totemDb);
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await totemDb.destroy();
  await db.destroy();
});

async function novoTotem(): Promise<{ token: string; id: number }> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem vitrine ${sufixo} ${++n}` });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: `10.55.0.${(ips++ % 250) + 1}` });
  return { token: r.token, id: r.totem.id };
}

async function produtoComFoto(cor: [number, number, number], extra: Record<string, unknown> = {}): Promise<{ id: number; versao: string }> {
  const id = (await salvarProduto(db, gerente, { nome: `Prato vitrine ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: 2000, ...extra })).id;
  await salvarFotoDoProduto(db, gerente, { produtoId: id, arquivo: png(400, 300, cor).toString("base64") });
  return { id, versao: await versaoAtiva(id) };
}
const versaoAtiva = async (id: number) => (await sql<{ v: string }>`SELECT left(sha256, 16) AS v FROM produto_foto WHERE produto_id = ${id} AND ativa`.execute(db)).rows[0]!.v;
const arquivoAtivo = async (id: number) => (await sql<{ c: Buffer }>`SELECT conteudo AS c FROM produto_foto WHERE produto_id = ${id} AND ativa`.execute(db)).rows[0]!.c;

function pedir(caminho: string, o: { token?: string | null; ip?: string; cabecalhos?: Record<string, string> } = {}): Request {
  const h: Record<string, string> = { host: "totem.local", "x-forwarded-for": o.ip ?? `10.56.0.${(ips++ % 250) + 1}`, ...o.cabecalhos };
  if (o.token) h.cookie = `__Host-erp_totem=${o.token}`;
  return new Request(`http://totem.local/api/totem/foto/${caminho}`, { headers: h });
}
const chamar = (produto: string, versao: string | null, o: Parameters<typeof pedir>[1] = {}) => foto(pedir(`${produto}${versao === null ? "" : `?v=${versao}`}`, o), produto);

describe("a foto do totem: começa por exigirTotem", () => {
  it("sem cookie, com token inventado e com o totem revogado: 401, sem foto", async () => {
    const p = await produtoComFoto([200, 20, 20]);
    const t = await novoTotem();
    expect((await chamar(String(p.id), p.versao, { token: t.token })).status).toBe(200);
    for (const token of [null, "token-inventado-que-nao-e-de-ninguem"]) {
      const r = await chamar(String(p.id), p.versao, { token });
      expect(r.status).toBe(401);
      expect(r.headers.get("content-type")).toMatch(/^application\/json/);
    }
    await revogarTotem(db, gerente, t.id);
    expect((await chamar(String(p.id), p.versao, { token: t.token })).status).toBe(401);
  });
});

describe("só a foto que o totem pode mostrar", () => {
  it("a do próprio produto, WebP conferido, com cache privado e imutável pela versão; 308 sem a versão; 304 quem já tem", async () => {
    const p = await produtoComFoto([20, 200, 20]);
    const { token } = await novoTotem();
    const sem = await chamar(String(p.id), null, { token });
    expect(sem.status).toBe(308);
    expect(sem.headers.get("location")).toBe(`/api/totem/foto/${p.id}?v=${p.versao}`);
    expect(sem.headers.get("cache-control")).toBe("no-store");
    const r = await chamar(String(p.id), p.versao, { token });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/webp");
    expect(r.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect(r.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(r.headers.get("etag")).toBe(`"${p.versao}"`);
    const corpo = Buffer.from(await r.arrayBuffer());
    expect(Buffer.compare(corpo, await arquivoAtivo(p.id))).toBe(0);
    expect(r.headers.get("content-length")).toBe(String(corpo.length));
    // Nada de quem enviou, do id da foto ou do sha inteiro nos cabeçalhos.
    expect([...r.headers.entries()].join(" ")).not.toMatch(/enviad|usuario|gerente|produto_foto|[0-9a-f]{64}/i);
    const ja = await chamar(String(p.id), p.versao, { token, cabecalhos: { "if-none-match": `"${p.versao}"` } });
    expect(ja.status).toBe(304);
    expect(await ja.arrayBuffer()).toHaveProperty("byteLength", 0);
  });

  it("a de outro produto, a trocada (inativa), a tirada e a de produto fora do totem nunca saem", async () => {
    const [a, b] = [await produtoComFoto([1, 1, 200]), await produtoComFoto([200, 200, 1])];
    const fora = await produtoComFoto([50, 50, 50], { vendeNoTotem: false });
    const tirada = await produtoComFoto([70, 10, 70]);
    await removerFotoDoProduto(db, gerente, { produtoId: tirada.id });
    const trocada = await produtoComFoto([5, 5, 5]);
    await salvarFotoDoProduto(db, gerente, { produtoId: trocada.id, arquivo: png(400, 300, [6, 6, 6]).toString("base64") });
    const nova = await versaoAtiva(trocada.id);
    usarBancoDaVitrine(() => totemDb);
    const { token } = await novoTotem();
    // A versão de B no endereço de A: vai para a de A, nunca o arquivo de B.
    const cruzada = await chamar(String(a.id), b.versao, { token });
    expect(cruzada.status).toBe(308);
    expect(cruzada.headers.get("location")).toBe(`/api/totem/foto/${a.id}?v=${a.versao}`);
    // A trocada: a versão antiga (inativa) leva à nova; o arquivo é o da nova.
    const velha = await chamar(String(trocada.id), trocada.versao, { token });
    expect(velha.status).toBe(308);
    expect(velha.headers.get("location")).toBe(`/api/totem/foto/${trocada.id}?v=${nova}`);
    const r = await chamar(String(trocada.id), nova, { token });
    expect(Buffer.compare(Buffer.from(await r.arrayBuffer()), await arquivoAtivo(trocada.id))).toBe(0);
    // A tirada, a de produto fora do totem e um produto que não existe: 404, sem arquivo.
    for (const [id, v] of [[tirada.id, tirada.versao], [fora.id, fora.versao], [2_000_000_000, a.versao]] as const) {
      const x = await chamar(String(id), v, { token });
      expect(x.status, String(id)).toBe(404);
      expect(await x.json()).toEqual({ erro: "nao_encontrado", mensagem: "Foto não encontrada." });
    }
    // O produto que sai do totem some (a lista das versões vale alguns segundos; aqui, de novo do banco).
    await sql`UPDATE produto SET vende_no_totem = false WHERE id = ${b.id}`.execute(db);
    usarBancoDaVitrine(() => totemDb);
    expect((await chamar(String(b.id), b.versao, { token })).status).toBe(404);
  });

  it("id torto: primeiro o aparelho (sem ele, 401); com ele, 404 sem ler as fotos", async () => {
    const { token } = await novoTotem();
    const tortos = ["0", "-1", "01", "1e3", "0x1", " 1", "abc", "99999999999", "2147483648", "1.webp", "1;DROP"];
    for (const torto of tortos) expect((await chamar(torto, null, { token: "token-inventado-que-nao-e-de-ninguem" })).status, torto).toBe(401);
    for (const torto of tortos) {
      const r = await chamar(torto, null, { token });
      expect(r.status, torto).toBe(404);
      expect(await r.json()).toEqual({ erro: "nao_encontrado", mensagem: "Foto não encontrada." });
    }
  });

  it("H216: arquivo que não é WebP de verdade não sai como imagem (404 e o registro no log, sem detalhe para o aparelho)", async () => {
    const id = (await salvarProduto(db, gerente, { nome: `Prato torto ${sufixo} ${++n}`, categoriaId: cat, precoCentavos: 2000 })).id;
    const sha = randomBytes(32).toString("hex");
    // Gravado direto (o envio pela gestão sempre refaz em WebP): um PNG com o tipo "image/webp".
    await sql`INSERT INTO produto_foto (produto_id, conteudo, largura, altura, sha256, enviada_por) VALUES (${id}, ${png(10, 10, [1, 2, 3])}, 10, 10, ${sha}, ${gerente.usuarioId})`.execute(db);
    usarBancoDaVitrine(() => totemDb);
    const { token } = await novoTotem();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await chamar(String(id), sha.slice(0, 16), { token });
      expect(r.status).toBe(404);
      expect(r.headers.get("content-type")).toMatch(/^application\/json/);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("fora do formato WebP"));
    } finally {
      log.mockRestore();
    }
  });
});

describe("os limites da rota da foto (em memória)", () => {
  it("por aparelho: passou, 429 com retry-after; o outro totem segue", async () => {
    LIMITES_DA_VITRINE.foto.porChave = 3;
    const p = await produtoComFoto([9, 99, 199]);
    const [t1, t2] = [await novoTotem(), await novoTotem()];
    for (let i = 0; i < 3; i++) expect((await chamar(String(p.id), p.versao, { token: t1.token })).status).toBe(200);
    const r = await chamar(String(p.id), p.versao, { token: t1.token });
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("60");
    expect(await r.json()).toEqual({ erro: "bloqueado", mensagem: "Muitos toques seguidos. Espere um minuto e tente de novo." });
    expect((await chamar(String(p.id), p.versao, { token: t2.token })).status).toBe(200);
  });

  it("o fusível geral: todos os totens somados", async () => {
    LIMITES_DA_VITRINE.foto.todos = 4;
    const p = await produtoComFoto([19, 29, 39]);
    const [t1, t2] = [await novoTotem(), await novoTotem()];
    for (const t of [t1, t2, t1, t2]) expect((await chamar(String(p.id), p.versao, { token: t.token })).status).toBe(200);
    expect((await chamar(String(p.id), p.versao, { token: t1.token })).status).toBe(429);
    expect((await chamar(String(p.id), p.versao, { token: t2.token })).status).toBe(429);
  });

  it("sem cookie, por IP, ANTES do banco, no MESMO limite das outras rotas do aparelho (rotas.ts, semTotem)", async () => {
    LIMITES.semTotem.porChave = 3;
    usarBanco(() => totemDb);
    const ip = "10.57.0.9";
    // O cardápio (rotas.ts) e a foto somam no mesmo limite: 2 + 1 = 3; a 4ª, de qualquer rota, é 429.
    for (let i = 0; i < 2; i++) expect((await cardapio(new Request("http://totem.local/api/totem/cardapio", { headers: { host: "totem.local", "x-forwarded-for": ip } }))).status).toBe(401);
    expect((await chamar("1", null, { ip })).status).toBe(401);
    // Daqui em diante, sem banco nenhum: o 429 vem antes de ler (sem o limite, o banco que falha daria 500).
    usarBancoDaVitrine(() => {
      throw new Error("leu o banco");
    });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await chamar("1", null, { ip });
      expect(r.status).toBe(429);
      expect(await r.json()).toEqual({ erro: "bloqueado", mensagem: "Muitos toques seguidos. Espere um minuto e tente de novo." });
      // Outro IP ainda passa pelo limite (e só então tentaria o banco).
      expect((await chamar("1", null, { ip: "10.57.0.10" })).status).toBe(500);
    } finally {
      log.mockRestore();
    }
  });
});
