/**
 * O "Acompanhe" público sem conta pela API da loja (decisão 0076). Contra PostgreSQL real, só dados fictícios, com a loja no
 * papel restrito dela (`erp_loja`). Cobre: a MESMA resposta (status, corpo e cabeçalhos) para o segredo errado, fora do
 * formato, vencido e de pedido inexistente; o certo só com a lista fechada de campos, sem cache e fora da busca; o limite por
 * IP (quem tenta adivinhar) e por segredo (um link vazado não vira martelo no banco); o segredo nunca na tabela dos limites;
 * e o tamanho dos limites contra a leitura periódica da página.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ACOMPANHE_A_CADA_S,
  ACOMPANHE_NAO_ENCONTRADO,
  ACOMPANHE_PRONTO_A_CADA_S,
  abrirPedido,
  CAMPOS_DO_ACOMPANHE,
  chaveDoAcompanhe,
  enviarRodada,
  lancarItem,
  linkDoAcompanhe,
  resumoDoAcompanhe,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  segredoDoAcompanhe,
  type Ator,
} from "@erp/dominio";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, naMesmaJanela, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as api from "../src/servidor/loja-online";

let db: Banco;
let lojaDb: Banco;
let gerente: Ator;
let atendente: Ator;
let produtoId: number;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);
const NOME = `Cliente Acompanhe API ${s}`;
const ipNovo = () => `10.76.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
const criados: number[] = [];

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  api.usarBanco(() => lojaDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, gerente, { nome: `Acompanhe API ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa Acompanhe API ${s}`, area: "cozinha" })).id;
  produtoId = (await salvarProduto(db, gerente, { nome: `Café Acompanhe API ${s}`, categoriaId: cat, precoCentavos: 900, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
});
afterAll(async () => {
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id = ANY(${criados}::int[])
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await lojaDb.destroy();
  await db.destroy();
});

/** Um pedido de balcão na cozinha (a senha do dia nasce no 1º envio, pelo gatilho da 0155) e o link do Acompanhe. */
async function linkNovo(): Promise<string> {
  return (await pedidoComLink()).segredo;
}
async function pedidoComLink(): Promise<{ pedidoId: number; segredo: string }> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: NOME })).pedidoId;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  expect((await sql`SELECT 1 FROM pedido_senha WHERE pedido_id = ${pedidoId}`.execute(db)).rows).toHaveLength(1);
  return { pedidoId, segredo: (await linkDoAcompanhe(db, pedidoId))! };
}
/** Um link de um pedido de outro dia (vencido), gravado direto pelo dono do banco (o de verdade nem nasce vencido). */
async function linkVencido(): Promise<string> {
  const autor = gerente.usuarioId;
  const em = "2026-06-09T12:00:00-03:00";
  const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Loja vencida ${s} ${randomUUID().slice(0, 4)}`} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em) VALUES (${u}, 'balcao', ${NOME}, 'loja', ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)).rows[0]!.id;
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${p}, 1, ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)).rows[0]!.id;
  await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = ${em}::timestamptz WHERE id = ${r}`.execute(db);
  await sql`SELECT pedido_senha_dar(${p}, ${em}::timestamptz)`.execute(db);
  const sal = randomBytes(16);
  const segredo = segredoDoAcompanhe(chaveDoAcompanhe()!, p, sal);
  await sql`INSERT INTO pedido_acompanhe (pedido_id, sal, resumo) VALUES (${p}, ${sal}, ${resumoDoAcompanhe(segredo)})`.execute(db);
  return segredo;
}

const ver = (segredo: string, ip?: string) =>
  api.verAcompanhe(new Request(`${BASE}/api/loja/acompanhe/${encodeURIComponent(segredo)}`, { headers: { host: "localhost:3001", ...(ip ? { "x-forwarded-for": ip } : {}) } }), segredo);
/** Liga o atrás-do-proxy (o IP do cabeçalho vale) só durante `fn`. */
async function atrasDoProxy<T>(fn: () => Promise<T>): Promise<T> {
  const antes = process.env.CONFIAR_PROXY;
  process.env.CONFIAR_PROXY = "1";
  try {
    return await fn();
  } finally {
    if (antes === undefined) delete process.env.CONFIAR_PROXY;
    else process.env.CONFIAR_PROXY = antes;
  }
}
/** Com os limites trocados só durante `fn`. */
async function comLimites<T>(l: Partial<(typeof api.LIMITES)["acompanhe"]>, fn: () => Promise<T>): Promise<T> {
  const original = { ...api.LIMITES.acompanhe };
  Object.assign(api.LIMITES.acompanhe, l);
  try {
    return await fn();
  } finally {
    Object.assign(api.LIMITES.acompanhe, original);
  }
}

describe("o Acompanhe público pela API (decisão 0076)", () => {
  it("o certo: 200, sem cache, fora da busca, só a lista fechada; errado, fora do formato, vencido e inexistente: a MESMA resposta", async () => {
    const { segredo: certo } = await pedidoComLink();
    const r = await ver(certo);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    const j = (await r.json()) as Record<string, unknown>;
    expect(Object.keys(j).sort()).toEqual([...CAMPOS_DO_ACOMPANHE].sort());
    expect(j).toMatchObject({ situacao: "na_fila", senha: expect.stringMatching(/^\d{3,}$/) });
    expect(JSON.stringify(j)).not.toContain(NOME);
    // Cancelado (outro pedido): a mesma lista fechada (revisão do PR 627, L1: toda situação).
    const cancelado = await pedidoComLink();
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${cancelado.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    const jc = (await (await ver(cancelado.segredo)).json()) as Record<string, unknown>;
    expect(Object.keys(jc).sort()).toEqual([...CAMPOS_DO_ACOMPANHE].sort());
    expect(jc).toMatchObject({ situacao: "cancelado", aFrente: null, previsao: null });

    const vencido = await linkVencido();
    const respostas: { status: number; corpo: string; cabecalhos: string }[] = [];
    for (const errado of [vencido, randomBytes(32).toString("base64url"), certo.slice(0, -2) + (certo.endsWith("zz") ? "yy" : "zz"), "curto", "x".repeat(300), "%00", "../../pedido"]) {
      const e = await ver(errado);
      respostas.push({ status: e.status, corpo: await e.text(), cabecalhos: JSON.stringify([e.headers.get("cache-control"), e.headers.get("x-robots-tag"), e.headers.get("content-type")]) });
    }
    expect(new Set(respostas.map((x) => JSON.stringify(x))).size).toBe(1);
    expect(respostas[0]!.status).toBe(404);
    expect(respostas[0]!.corpo).toBe(JSON.stringify({ erro: "nao_encontrado", mensagem: ACOMPANHE_NAO_ENCONTRADO }));
  });

  it("limite por SEGREDO: o mesmo link passa do teto e recebe 429, mesmo de IPs diferentes; outro link continua; o segredo não vai para o banco", async () => {
    const usados: string[] = [];
    await naMesmaJanela(db, ["minuto"], async () => {
      const a = await linkNovo();
      const b = await linkNovo();
      usados.push(a, b);
      await atrasDoProxy(() =>
        comLimites({ link: 3 }, async () => {
          const s1: number[] = [];
          for (let i = 0; i < 4; i++) s1.push((await ver(a, ipNovo())).status);
          expect(s1).toEqual([200, 200, 200, 429]);
          expect(await (await ver(a, ipNovo())).json()).toEqual({ erro: "bloqueado", mensagem: expect.stringContaining("Espere um minuto") });
          expect((await ver(b, ipNovo())).status).toBe(200);
        }),
      );
    });
    for (const segredo of usados) expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_publico WHERE chave LIKE ${`%${segredo}%`}`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("limite por IP: quem tenta adivinhar segredos (todos errados) para no teto do IP; outro IP continua", async () => {
    const certo = await linkNovo();
    await naMesmaJanela(db, ["minuto"], () =>
      atrasDoProxy(() =>
        comLimites({ ip: 3 }, async () => {
          const ip = ipNovo();
          const s1: number[] = [];
          for (let i = 0; i < 5; i++) s1.push((await ver(randomBytes(32).toString("base64url"), ip)).status);
          expect(s1).toEqual([404, 404, 404, 429, 429]);
          // Barrado, nem o segredo certo passa por este IP neste minuto; de outro IP, sim.
          expect((await ver(certo, ip)).status).toBe(429);
          expect((await ver(certo, ipNovo())).status).toBe(200);
        }),
      ),
    );
  });

  it("o limite por segredo só conta o pedido achado: segredo inventado não cria contador; o certo, sim", async () => {
    const contadores = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_publico WHERE chave LIKE 'loja:acompanhe:link:%'`.execute(db)).rows[0]!.n;
    const certo = await linkNovo();
    await naMesmaJanela(db, ["minuto"], async () => {
      const antes = await contadores();
      for (let i = 0; i < 5; i++) expect((await ver(randomBytes(32).toString("base64url"))).status).toBe(404);
      expect(await contadores()).toBe(antes);
      expect((await ver(certo)).status).toBe(200);
      expect(await contadores()).toBe(antes + 1);
    });
  });

  it("limite por IP pela faixa larga do IPv6 (/56): duas faixas /64 da mesma casa contam juntas; outra /56, não", async () => {
    const r = randomBytes(2).toString("hex");
    await naMesmaJanela(db, ["minuto"], () =>
      atrasDoProxy(() =>
        comLimites({ ip: 2 }, async () => {
          const s1: number[] = [];
          for (const ip of [`2001:db8:${r}:1101::1`, `2001:db8:${r}:11ff::2`, `2001:db8:${r}:1150::3`]) s1.push((await ver(randomBytes(32).toString("base64url"), ip)).status);
          expect(s1).toEqual([404, 404, 429]);
          expect((await ver(randomBytes(32).toString("base64url"), `2001:db8:${r}:2201::1`)).status).toBe(404);
        }),
      ),
    );
  });

  it("os limites cabem na leitura periódica da página: o link em 5 aparelhos e uns 100 aparelhos no Wi-Fi da loja", () => {
    const porMinuto = 60 / Math.min(ACOMPANHE_A_CADA_S, ACOMPANHE_PRONTO_A_CADA_S);
    expect(api.LIMITES.acompanhe).toEqual({ ip: 600, carrinho: 0, link: 30, todos: 60_000 });
    expect(5 * porMinuto).toBeLessThanOrEqual(api.LIMITES.acompanhe.link);
    expect(100 * porMinuto).toBeLessThanOrEqual(api.LIMITES.acompanhe.ip);
  });
});

describe("o aviso da senha pela API (plano da senha, PR 10)", () => {
  const aparelho = () => ({
    endpoint: `https://fcm.googleapis.com/fcm/send/${randomUUID()}`,
    keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" },
  });
  const post = (caminho: string, corpo: unknown, o: { origem?: string | null; ip?: string } = {}) =>
    new Request(`${BASE}${caminho}`, {
      method: "POST",
      headers: { host: "localhost:3001", "content-type": "application/json", "x-forwarded-for": o.ip ?? ipNovo(), ...(o.origem === null ? {} : { origin: o.origem ?? BASE }) },
      body: JSON.stringify(corpo),
    });
  const ligar = (segredo: string, corpo: unknown, o: { origem?: string | null; ip?: string } = {}) => api.ligarAvisoDoAcompanhe(post(`/api/loja/acompanhe/${segredo}/avisos`, corpo, o), segredo);
  const parar = (segredo: string, corpo: unknown, o: { origem?: string | null; ip?: string } = {}) => api.pararAvisoDoAcompanhe(post(`/api/loja/acompanhe/${segredo}/avisos/parar`, corpo, o), segredo);
  const publica = () => "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM";

  it("ligar e parar: Origin obrigatório; o mesmo 404 do Acompanhe para todo 'não achei'; só a ref volta; sem chave, 409", async () => {
    api.usarChavePublica(publica);
    try {
      const certo = await linkNovo();
      expect((await ligar(certo, aparelho(), { origem: null })).status).toBe(403);
      expect((await ligar(certo, aparelho(), { origem: "https://outro.exemplo" })).status).toBe(403);
      const naoAchou = await Promise.all([randomBytes(32).toString("base64url"), "curto", await linkVencido()].map((x) => ligar(x, aparelho())));
      for (const r of naoAchou) {
        expect(r.status).toBe(404);
        expect(await r.json()).toEqual({ erro: "nao_encontrado", mensagem: ACOMPANHE_NAO_ENCONTRADO });
      }
      const a = aparelho();
      const r = await ligar(certo, a);
      expect(r.status).toBe(200);
      const j = (await r.json()) as Record<string, unknown>;
      expect(Object.keys(j)).toEqual(["ref"]);
      expect((await parar(certo, { endpoint: a.endpoint })).status).toBe(200);
      expect((await parar(randomBytes(32).toString("base64url"), { endpoint: a.endpoint })).status).toBe(404);
      api.usarChavePublica(() => null);
      expect((await ligar(certo, aparelho())).status).toBe(409);
    } finally {
      api.usarChavePublica(() => null);
    }
  });

  it("limite próprio: 20 por minuto por IP e 10 por código", () => {
    expect(api.LIMITES.acompanheAvisos).toEqual({ ip: 20, carrinho: 0, link: 10, todos: 3_000 });
  });
});
