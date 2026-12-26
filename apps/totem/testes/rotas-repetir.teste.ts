/**
 * A rota "repetir o último pedido" do totem (PR T3b parte 2c; `servidor/rotas-repetir.ts`), contra o PostgreSQL de verdade e no
 * papel de verdade do totem (`erp_totem`). Cobre: sem cookie, token inventado, totem revogado e de outra unidade (recusado),
 * sem origem, de outra origem e corpo grande (recusado), sem a conta confirmada (409 com a frase do que fazer), a resposta sem
 * valor nem dado pessoal, o limite por aparelho (o 21º no minuto: 429; outro totem segue) e, sem cookie, o mesmo limite por IP
 * das outras rotas (o cardápio e o repetir somam). Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  conectarContaAoTotem,
  confirmarContaNoTotem,
  contaDaSessao,
  enviadorSimulado,
  entrarComCodigo,
  pedirCodigoDeEntrada,
  qrDaContaNoTotem,
  REPETIR_SEM_CONTA,
  revogarTotem,
  VERSAO_DO_ACEITE,
  type Ator,
} from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, prepararDados, telefoneDeTeste, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import * as api from "../servidor/rotas";
import { contaRepetir, LIMITES_DO_REPETIR, usarBancoDoRepetir, zerarLimitesDoRepetir } from "../servidor/rotas-repetir";

let db: Banco;
let totemDb: Banco;
let loja: Banco;
let gerente: Ator;
const BASE = "http://totem.local";
const sufixo = randomUUID().slice(0, 6);
let ips = 0;
const ambiente = { ...process.env };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  totemDb = await bancoDoTotem(db);
  loja = await bancoDaLoja(db);
  api.usarBanco(() => totemDb);
  usarBancoDoRepetir(() => totemDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  process.env.CONFIAR_PROXY = "1";
});
afterEach(() => {
  delete process.env.ERP_TOTEM_UNIDADE;
  zerarLimitesDoRepetir();
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%' OR chave LIKE 'totem_conta:%'`.execute(db);
  process.env = ambiente;
  await loja.destroy();
  await totemDb.destroy();
  await db.destroy();
});

type Opcoes = { corpo?: unknown; token?: string | null; origem?: string | null; ip?: string };
function req(o: Opcoes = {}): Request {
  const h: Record<string, string> = { host: "totem.local", "x-forwarded-for": o.ip ?? `10.89.0.${(ips++ % 250) + 1}`, "content-type": "application/json" };
  if (o.token) h.cookie = `__Host-erp_totem=${o.token}`;
  if (o.origem !== null) h.origin = o.origem ?? BASE;
  const corpo = o.corpo === undefined ? {} : o.corpo;
  return new Request(`${BASE}/api/totem/conta/repetir`, { method: "POST", headers: h, body: typeof corpo === "string" ? corpo : JSON.stringify(corpo) });
}
const dados = async (r: Response) => (await r.json()) as Record<string, unknown>;

async function parearPelaRota(): Promise<{ token: string; id: number; ref: string }> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem repetir ${sufixo} ${ips}` });
  const r = await api.parear(new Request(`${BASE}/api/totem/parear`, { method: "POST", headers: { host: "totem.local", origin: BASE, "x-forwarded-for": `10.89.1.${(ips++ % 250) + 1}`, "content-type": "application/json" }, body: JSON.stringify({ codigo: c.codigo }) }));
  expect(r.status).toBe(200);
  const token = /^__Host-erp_totem=([^;]+)/.exec(r.headers.get("set-cookie")!)![1]!;
  const id = (await dados(r)).id as number;
  const ref = (await sql<{ ref: string }>`SELECT ref FROM totem WHERE id = ${id}`.execute(db)).rows[0]!.ref;
  return { token, id, ref };
}
async function conectarConta(t: { token: string; ref: string }) {
  const email = `rotas.repetir.${sufixo}.${++ips}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const e = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Carla Fictícia ${sufixo}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!e.entrou) throw new Error("não entrou");
  await contaDaSessao(loja, e.segredo);
  const qr = await qrDaContaNoTotem(totemDb, t.token);
  await conectarContaAoTotem(loja, e.segredo, { codigo: qr.codigo, totemRef: t.ref }, { ip: `203.0.113.${(ips % 250) + 1}` });
  await confirmarContaNoTotem(totemDb, t.token);
}

describe("POST /api/totem/conta/repetir", () => {
  it("sem cookie, token inventado, revogado e de outra unidade: recusado", async () => {
    expect((await contaRepetir(req())).status).toBe(401);
    expect((await contaRepetir(req({ token: "x".repeat(43) }))).status).toBe(401);
    const t = await parearPelaRota();
    process.env.ERP_TOTEM_UNIDADE = String(gerente.unidadeId! + 999_999);
    expect((await contaRepetir(req({ token: t.token }))).status).toBe(403);
    delete process.env.ERP_TOTEM_UNIDADE;
    await revogarTotem(db, gerente, t.id);
    expect((await contaRepetir(req({ token: t.token }))).status).toBe(401);
  });

  it("sem origem, de outra origem e corpo grande: recusado; sem a conta confirmada: 409 com a frase", async () => {
    const t = await parearPelaRota();
    expect((await contaRepetir(req({ token: t.token, origem: null }))).status).toBe(403);
    expect((await contaRepetir(req({ token: t.token, origem: "https://outro.exemplo" }))).status).toBe(403);
    expect((await contaRepetir(req({ token: t.token, corpo: { x: "y".repeat(400) } }))).status).toBe(400);
    const r = await contaRepetir(req({ token: t.token }));
    expect(r.status).toBe(409);
    expect(await dados(r)).toEqual({ erro: "conflito", mensagem: REPETIR_SEM_CONTA });
    expect(r.headers.get("cache-control")).toBe("no-store");
  });

  it("com a conta confirmada: a lista (vazia, sem pedido pago), sem valor nem dado da pessoa", async () => {
    const t = await parearPelaRota();
    await conectarConta(t);
    const r = await contaRepetir(req({ token: t.token }));
    expect(r.status).toBe(200);
    const corpo = await dados(r);
    expect(corpo).toEqual({ itens: [] });
    expect(JSON.stringify(corpo)).not.toMatch(/Carla|centavos|conta/i);
  });

  it("sem cookie, o repetir e o cardápio somam no MESMO limite por IP das outras rotas (limitarSemTotem)", async () => {
    api.usarBanco(() => totemDb);
    const ip = "10.89.9.9";
    const cardapio = () => api.cardapio(new Request(`${BASE}/api/totem/cardapio`, { headers: { host: "totem.local", "x-forwarded-for": ip } }));
    const metade = Math.floor(api.LIMITES.semTotem.porChave / 2);
    for (let i = 0; i < metade; i++) expect((await cardapio()).status).toBe(401);
    for (let i = metade; i < api.LIMITES.semTotem.porChave; i++) expect((await contaRepetir(req({ ip }))).status).toBe(401);
    // Passou da cota somada: as duas rotas recusam com 429, sem tocar no banco.
    expect((await contaRepetir(req({ ip }))).status).toBe(429);
    expect((await cardapio()).status).toBe(429);
    // Outro IP segue.
    expect((await contaRepetir(req({ ip: "10.89.9.10" }))).status).toBe(401);
    api.usarBanco(() => totemDb);
  });

  it("limite por aparelho: o 21º no minuto é 429; outro totem segue", async () => {
    const t = await parearPelaRota();
    const outro = await parearPelaRota();
    for (let i = 0; i < LIMITES_DO_REPETIR.repetir.porChave; i++) expect((await contaRepetir(req({ token: t.token }))).status).toBe(409);
    expect((await contaRepetir(req({ token: t.token }))).status).toBe(429);
    expect((await contaRepetir(req({ token: outro.token }))).status).toBe(409);
  });
});
