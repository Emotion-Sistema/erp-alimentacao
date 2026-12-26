/**
 * A rota do "Chamar atendente" (POST /api/totem/chamar; H25, migração 0163), contra o PostgreSQL de verdade e no papel de
 * verdade do totem (`erp_totem`): começa por exigirTotem (sem cookie, token inventado, totem revogado e de outra unidade são
 * recusados), confere a origem e o tamanho do corpo, responde "chamado" e depois "já chamamos" (um aviso só), o limite por
 * aparelho por minuto (outro totem segue) e o limite por IP de quem não é totem, e o erro sem detalhe interno. Só dados
 * fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { cadastrarTotem, revogarTotem, zerarRecusasDoTotem, type Ator } from "@erp/dominio";
import { atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import * as api from "../servidor/rotas";
import * as chamado from "../servidor/rotas-chamado";

let db: Banco;
let totemDb: Banco;
let gerente: Ator;
const BASE = "http://totem.local";
const sufixo = randomUUID().slice(0, 6);
let ips = 0;
const ambiente = { ...process.env };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  totemDb = await bancoDoTotem(db);
  api.usarBanco(() => totemDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  process.env.CONFIAR_PROXY = "1";
});
beforeEach(() => {
  api.usarBanco(() => totemDb); // recomeça também o limite por IP de quem não é totem (o mesmo das outras rotas)
  chamado.usarBancoDoChamado(() => totemDb);
  zerarRecusasDoTotem();
});
afterEach(() => {
  delete process.env.ERP_TOTEM_UNIDADE;
  zerarRecusasDoTotem();
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  process.env = ambiente;
  await totemDb.destroy();
  await db.destroy();
});

type Opcoes = { corpo?: unknown; token?: string | null; origem?: string | null; ip?: string };
function req(o: Opcoes = {}): Request {
  const h: Record<string, string> = { host: "totem.local", "x-forwarded-for": o.ip ?? `10.86.0.${(ips++ % 250) + 1}`, "content-type": "application/json" };
  if (o.token) h.cookie = `__Host-erp_totem=${o.token}`;
  if (o.origem !== null) h.origin = o.origem ?? BASE;
  const corpo = o.corpo === undefined ? { tela: "cardapio" } : o.corpo;
  return new Request(`${BASE}/api/totem/chamar`, { method: "POST", headers: h, body: typeof corpo === "string" ? corpo : JSON.stringify(corpo) });
}
const dados = async (r: Response) => (await r.json()) as Record<string, unknown>;

async function pareado(): Promise<{ token: string; id: number; unidadeId: number }> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem rota chamado ${sufixo} ${ips}` });
  const r = await api.parear(new Request(`${BASE}/api/totem/parear`, { method: "POST", headers: { host: "totem.local", origin: BASE, "content-type": "application/json", "x-forwarded-for": `10.85.0.${(ips++ % 250) + 1}` }, body: JSON.stringify({ codigo: c.codigo }) }));
  expect(r.status).toBe(200);
  return { token: /^__Host-erp_totem=([^;]+)/.exec(r.headers.get("set-cookie")!)![1]!, id: ((await dados(r)) as { id: number }).id, unidadeId: gerente.unidadeId! };
}
const avisosDo = async (totemId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'totem.chamado' AND dados->>'totemId' = ${String(totemId)}`.execute(db)).rows[0]!.n;

describe("POST /api/totem/chamar", () => {
  it("chamado e, de novo, 'já chamamos' (um aviso só); resposta sem cache e só com a situação e a hora", async () => {
    const t = await pareado();
    const r1 = await chamado.chamar(req({ token: t.token, corpo: { tela: "pix" } }));
    expect(r1.status).toBe(200);
    expect(r1.headers.get("cache-control")).toMatch(/no-store/);
    const d1 = await dados(r1);
    expect(Object.keys(d1).sort()).toEqual(["agora", "chamadoEm", "situacao"]);
    expect(d1.situacao).toBe("chamado");
    const d2 = await dados(await chamado.chamar(req({ token: t.token })));
    expect(d2).toMatchObject({ situacao: "ja_chamado", chamadoEm: d1.chamadoEm });
    expect(await avisosDo(t.id)).toBe(1);
  });

  it("começa por exigirTotem: sem cookie e token inventado 401; de outra unidade 403; revogado 401; nada é chamado", async () => {
    for (const token of [null, "token-inventado-que-nao-e-de-ninguem"]) {
      const r = await chamado.chamar(req({ token }));
      expect(r.status).toBe(401);
      expect(await dados(r)).toEqual({ erro: "nao_autenticado", mensagem: "Este aparelho não está pareado como totem." });
    }
    const t = await pareado();
    process.env.ERP_TOTEM_UNIDADE = String(t.unidadeId + 100_000);
    expect((await chamado.chamar(req({ token: t.token }))).status).toBe(403);
    delete process.env.ERP_TOTEM_UNIDADE;
    await revogarTotem(db, gerente, t.id);
    expect((await chamado.chamar(req({ token: t.token }))).status).toBe(401);
    expect(await avisosDo(t.id)).toBe(0);
  });

  it("origem de fora ou sem origem: 403; corpo grande, que não é JSON ou com outra chave: recusado; nada é chamado", async () => {
    const t = await pareado();
    expect((await chamado.chamar(req({ token: t.token, origem: null }))).status).toBe(403);
    expect((await chamado.chamar(req({ token: t.token, origem: "https://outro.site" }))).status).toBe(403);
    const grande = await chamado.chamar(req({ token: t.token, corpo: { tela: "x".repeat(400) } }));
    expect(grande.status).toBe(400);
    expect((await dados(grande)).mensagem).toBe("Pedido grande demais.");
    expect((await chamado.chamar(req({ token: t.token, corpo: "{nao é json" }))).status).toBe(400);
    const r = await chamado.chamar(req({ token: t.token, corpo: { tela: "pix", nome: "Ana" } }));
    expect(r.status).toBe(400);
    expect(JSON.stringify(await dados(r))).not.toMatch(/totem_chamado|sql|stack/i);
    expect(await avisosDo(t.id)).toBe(0);
  });

  it("limite por aparelho por minuto (429); outro totem segue", async () => {
    const t = await pareado();
    const outro = await pareado();
    const status: number[] = [];
    for (let i = 0; i < chamado.LIMITES_DO_CHAMADO.chamar.porChave + 3; i++) status.push((await chamado.chamar(req({ token: t.token }))).status);
    expect(status).toEqual([...Array(chamado.LIMITES_DO_CHAMADO.chamar.porChave).fill(200), 429, 429, 429]);
    expect((await chamado.chamar(req({ token: outro.token }))).status).toBe(200);
    expect(await avisosDo(t.id)).toBe(1);
  });

  it("quem não é totem, do mesmo IP: o MESMO limite das outras rotas (somadas); passou dele, 429 antes do banco", async () => {
    const limite = api.LIMITES.semTotem.porChave;
    // Metade gasta no cardápio, o resto no chamar: a cota é uma só por IP.
    for (let i = 0; i < limite / 2; i++) expect((await api.cardapio(new Request(`${BASE}/api/totem/cardapio`, { headers: { host: "totem.local", "x-forwarded-for": "10.84.0.9" } }))).status).toBe(401);
    const status: number[] = [];
    for (let i = 0; i < limite / 2 + 5; i++) status.push((await chamado.chamar(req({ ip: "10.84.0.9" }))).status);
    expect(status.filter((s) => s === 401)).toHaveLength(limite / 2);
    expect(status.filter((s) => s === 429)).toHaveLength(5);
  });

  it("sem banco (fora do ar): 409 com a frase para pedir no caixa", async () => {
    chamado.usarBancoDoChamado(() => null);
    const r = await chamado.chamar(req({ token: "qualquer" }));
    expect(r.status).toBe(409);
    expect((await dados(r)).mensagem).toBe("O totem está fora do ar agora. Peça no caixa, por favor.");
  });
});
