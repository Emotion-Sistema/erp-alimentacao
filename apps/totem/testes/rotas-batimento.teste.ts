/**
 * A rota da batida do totem (`POST /api/totem/batimento`; decisão 0066, PR T1b e revisão do PR 440, B2), contra o PostgreSQL
 * de verdade e no papel de verdade do totem (`erp_totem`). Cobre: a recusa sem pareamento, com token inventado, com o totem
 * revogado (também depois de já ter batido) e de outra unidade; a origem e o corpo grande; a resposta sem nada interno; o
 * limite por IP antes do banco (quem o servidor não conhece não chega à auditoria) sem travar o totem de verdade no mesmo IP;
 * o limite por totem; a batida repetida (o banco grava uma a cada 20 s); a "Última conexão" da gestão andando e o "voltou"
 * depois de um "sem sinal". Só dados fictícios.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { cadastrarTotem, listarTotens, revogarTotem, TOTEM_NAO_PAREADO, vigiarSinalDosTotens, zerarRecusasDoTotem, type Ator } from "@erp/dominio";
import { atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import * as api from "../servidor/rotas";
import { batimento, CORPO_MAXIMO_DA_BATIDA, LIMITES_DA_BATIDA, totensConhecidos, usarBancoDaBatida } from "../servidor/rotas-batimento";

let db: Banco;
let totemDb: Banco;
let gerente: Ator;
const BASE = "http://totem.local";
const sufixo = randomUUID().slice(0, 6);
let ips = 0;
let n = 0;
const ambiente = { ...process.env };
const novoIp = () => `10.66.${(ips >> 8) & 255}.${ips++ & 255}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  totemDb = await bancoDoTotem(db);
  api.usarBanco(() => totemDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  process.env.CONFIAR_PROXY = "1";
});
/** O limite comum de quem não é totem (o `semTotem` de rotas.ts), que a batida usa para os desconhecidos. */
const SEM_TOTEM = api.LIMITES.semTotem;
beforeEach(() => {
  api.usarBanco(() => totemDb);
  usarBancoDaBatida(() => totemDb);
  zerarRecusasDoTotem();
  delete process.env.ERP_TOTEM_UNIDADE;
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  process.env = ambiente;
  await totemDb.destroy();
  await db.destroy();
});

type Opcoes = { token?: string | null; origem?: string | null; ip?: string; corpo?: string };
function bater(o: Opcoes = {}): Promise<Response> {
  const h: Record<string, string> = { host: "totem.local", "x-forwarded-for": o.ip ?? novoIp(), "content-type": "application/json" };
  if (o.token) h.cookie = `__Host-erp_totem=${o.token}`;
  if (o.origem !== null) h.origin = o.origem ?? BASE;
  return batimento(new Request(`${BASE}/api/totem/batimento`, { method: "POST", headers: h, body: o.corpo ?? "{}" }));
}
const dados = async (r: Response) => (await r.json()) as Record<string, unknown>;
/** Um token inventado no MESMO formato do token do aparelho (32 bytes em base64url). */
const comFormato = () => randomBytes(32).toString("base64url");

/** Cadastra pela gestão e pareia pela rota do aparelho: o token sai do cookie da resposta. */
async function parear(): Promise<{ token: string; id: number; nome: string }> {
  await zerarJanelaDoTotem(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem batida ${sufixo} ${++n}` });
  const r = await api.parear(new Request(`${BASE}/api/totem/parear`, { method: "POST", headers: { host: "totem.local", origin: BASE, "x-forwarded-for": novoIp(), "content-type": "application/json" }, body: JSON.stringify({ codigo: c.codigo }) }));
  expect(r.status).toBe(200);
  const corpo = await dados(r);
  return { token: /^__Host-erp_totem=([^;]+)/.exec(r.headers.get("set-cookie")!)![1]!, id: corpo.id as number, nome: corpo.nome as string };
}

const conexao = async (totemId: number) => (await sql<{ ultima_em: Date }>`SELECT ultima_em FROM totem_conexao WHERE totem_id = ${totemId}`.execute(db)).rows[0]?.ultima_em ?? null;
/** Só no banco de teste (gatilhos desligados nesta transação): põe a última conexão num instante. */
async function conexaoEm(totemId: number, quando: Date) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE totem_conexao SET ultima_em = ${quando} WHERE totem_id = ${totemId}`.execute(trx);
  });
}
const recusasNaAuditoria = async (ip: string) => Number((await sql<{ n: string }>`SELECT count(*) AS n FROM auditoria WHERE acao = 'totem.acesso' AND ip = ${ip}`.execute(db)).rows[0]!.n);

describe("a batida pela rota: quem pode", () => {
  it("totem pareado: 200, só quando bater de novo e a hora do servidor; a última conexão é gravada", async () => {
    const t = await parear();
    expect(await conexao(t.id)).toBeNull();
    const r = await bater({ token: t.token });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    const corpo = await dados(r);
    // Nada interno: nem o id do totem, nem se gravou, nem a hora da última conexão.
    expect(Object.keys(corpo).sort()).toEqual(["agora", "proximaEmSegundos"]);
    expect(corpo.proximaEmSegundos).toBe(30);
    expect(await conexao(t.id)).not.toBeNull();
  });

  it("sem pareamento (sem cookie), token inventado ou enorme: 401, recusa registrada, nada gravado", async () => {
    for (const token of [null, `inventado-${sufixo}`, "x".repeat(500)]) {
      const ip = novoIp();
      const r = await bater({ token, ip });
      expect(r.status).toBe(401);
      expect(await dados(r)).toEqual({ erro: "nao_autenticado", mensagem: TOTEM_NAO_PAREADO });
      expect(await recusasNaAuditoria(ip)).toBe(1);
    }
  });

  it("totem revogado, também depois de já ter batido (o servidor conhecia): 401 na hora, e a última conexão não anda", async () => {
    const t = await parear();
    expect((await bater({ token: t.token })).status).toBe(200);
    const antes = new Date((await conexao(t.id))!.getTime() - 60_000);
    await conexaoEm(t.id, antes);
    await revogarTotem(db, gerente, t.id);
    const ip = novoIp();
    const r = await bater({ token: t.token, ip });
    expect(r.status).toBe(401);
    expect(await dados(r)).toEqual({ erro: "nao_autenticado", mensagem: TOTEM_NAO_PAREADO });
    expect((await conexao(t.id))!.getTime()).toBe(antes.getTime());
    expect(await recusasNaAuditoria(ip)).toBe(1);
    // Deixou de ser conhecido: volta a contar no limite do IP (cada recusa ainda passa pelo banco, até o limite do IP; depois,
    // nem o token revogado nem outro desconhecido do mesmo IP chegam ao banco).
    expect(totensConhecidos()).toBe(0);
    for (let i = 0; i < SEM_TOTEM.porChave; i++) expect((await bater({ token: t.token, ip })).status).toBe(401);
    expect((await bater({ token: t.token, ip })).status).toBe(429);
    expect((await bater({ token: comFormato(), ip })).status).toBe(429);
  });

  it("o conhecido que passa a levar 403 (outra unidade) deixa de ser conhecido e volta a contar no IP", async () => {
    const t = await parear();
    const ip = novoIp();
    expect((await bater({ token: t.token, ip })).status).toBe(200);
    expect(totensConhecidos()).toBe(1);
    process.env.ERP_TOTEM_UNIDADE = String(gerente.unidadeId! + 100_000);
    expect((await bater({ token: t.token, ip })).status).toBe(403);
    expect(totensConhecidos()).toBe(0);
    delete process.env.ERP_TOTEM_UNIDADE;
    // Já não é conhecido: com a cota do IP gasta, ele também leva 429 naquele IP.
    for (let i = 0; i < SEM_TOTEM.porChave; i++) await bater({ token: comFormato(), ip });
    expect((await bater({ token: t.token, ip })).status).toBe(429);
    // De outro IP, volta a ser aceito (e conhecido).
    expect((await bater({ token: t.token })).status).toBe(200);
    expect(totensConhecidos()).toBe(1);
  });

  it("totem de outra unidade (ERP_TOTEM_UNIDADE do servidor): 403", async () => {
    const t = await parear();
    process.env.ERP_TOTEM_UNIDADE = String(gerente.unidadeId! + 100_000);
    const r = await bater({ token: t.token });
    expect(r.status).toBe(403);
    expect((await dados(r)).erro).toBe("sem_permissao");
    expect(await conexao(t.id)).toBeNull();
  });

  it("sem origem, de outra origem ou com corpo grande: recusado antes do banco, nada gravado", async () => {
    const t = await parear();
    expect((await bater({ token: t.token, origem: null })).status).toBe(403);
    expect((await bater({ token: t.token, origem: "https://outro.site" })).status).toBe(403);
    const grande = await bater({ token: t.token, corpo: JSON.stringify({ estado: { papel: "x".repeat(CORPO_MAXIMO_DA_BATIDA) } }) });
    expect(grande.status).toBe(400);
    expect((await bater({ token: t.token, corpo: "{quebrado" })).status).toBe(400);
    expect(await conexao(t.id)).toBeNull();
    // O estado do aparelho no tamanho certo é aceito (e ignorado, H53).
    expect((await bater({ token: t.token, corpo: JSON.stringify({ estado: { papel: "acabando", impressora: "parada", maquininha: "desligada" } }) })).status).toBe(200);
  });

  it("banco fora do ar: o totem não cai, recebe a frase de fora do ar (409), sem detalhe interno", async () => {
    usarBancoDaBatida(() => null);
    const r = await bater({ token: `qualquer-${sufixo}` });
    expect(r.status).toBe(409);
    expect(Object.keys(await dados(r)).sort()).toEqual(["erro", "mensagem"]);
  });
});

describe("a batida pela rota: limites", () => {
  it("por IP, quem o servidor não conhece: passado o limite, 429 ANTES do banco (não chega à auditoria)", async () => {
    const ip = novoIp();
    for (let i = 0; i < SEM_TOTEM.porChave; i++) expect((await bater({ token: `inventado-${sufixo}-${i}`, ip })).status).toBe(401);
    const depois = await recusasNaAuditoria(ip);
    const r = await bater({ token: `inventado-${sufixo}-mais`, ip });
    expect(r.status).toBe(429);
    expect((await bater({ ip })).status).toBe(429);
    // Nenhuma recusa a mais na auditoria: a enxurrada parou antes do banco.
    expect(await recusasNaAuditoria(ip)).toBe(depois);
    // Outro IP segue.
    expect((await bater({ token: `inventado-${sufixo}-outro` })).status).toBe(401);
  });

  it("o totem de verdade no mesmo IP da enxurrada continua batendo (o conhecido não conta no IP)", async () => {
    const ip = novoIp();
    const t = await parear();
    expect((await bater({ token: t.token, ip })).status).toBe(200);
    for (let i = 0; i <= SEM_TOTEM.porChave; i++) await bater({ token: `inventado-${sufixo}-${i}`, ip });
    expect((await bater({ token: `inventado-${sufixo}-x`, ip })).status).toBe(429);
    expect((await bater({ token: t.token, ip })).status).toBe(200);
  });

  it("revisão B1: uma enxurrada de muitos IPs gasta o fusível dos desconhecidos; o desconhecido leva 429 e o conhecido continua com 200", async () => {
    const t = await parear();
    expect((await bater({ token: t.token })).status).toBe(200);
    // Sem cookie (não toca no banco além da recusa, que tem teto na auditoria), de muitos IPs, até o fusível dos desconhecidos
    // (a primeira batida do totem, quando ainda não era conhecido, já gastou uma).
    let ip = novoIp();
    for (let i = 1; i < SEM_TOTEM.todos; i++) {
      if (i % SEM_TOTEM.porChave === 0) ip = novoIp();
      expect((await bater({ ip })).status).toBe(401);
    }
    expect((await bater({})).status).toBe(429);
    expect((await bater({ token: comFormato() })).status).toBe(429);
    // O totem conhecido não gasta nem é barrado pelo fusível dos desconhecidos.
    for (let i = 0; i < 3; i++) expect((await bater({ token: t.token })).status).toBe(200);
  });

  it("o limite dos desconhecidos é o MESMO das outras rotas (semTotem): gasto pelo cardápio sem cookie, a batida desconhecida leva 429; o conhecido, não", async () => {
    const t = await parear();
    const ip = novoIp();
    expect((await bater({ token: t.token, ip })).status).toBe(200);
    for (let i = 0; i < SEM_TOTEM.porChave; i++) await api.cardapio(new Request(`${BASE}/api/totem/cardapio`, { headers: { host: "totem.local", "x-forwarded-for": ip } }));
    expect((await bater({ ip })).status).toBe(429);
    expect((await bater({ token: comFormato(), ip })).status).toBe(429);
    expect((await bater({ token: t.token, ip })).status).toBe(200);
  });

  it("o teto de conhecidos: passado dele, o mais antigo é esquecido e volta a contar no IP; os outros seguem conhecidos", async () => {
    usarBancoDaBatida(() => totemDb, { teto: 2 });
    const [a, b, c] = [await parear(), await parear(), await parear()];
    for (const t of [a, b, c]) expect((await bater({ token: t.token })).status).toBe(200);
    expect(totensConhecidos()).toBe(2);
    const ip = novoIp();
    for (let i = 0; i < SEM_TOTEM.porChave; i++) await bater({ token: comFormato(), ip });
    // O "a" foi esquecido: conta no IP gasto. O "b" e o "c" continuam conhecidos: não contam no IP.
    expect((await bater({ token: a.token, ip })).status).toBe(429);
    expect((await bater({ token: b.token, ip })).status).toBe(200);
    expect((await bater({ token: c.token, ip })).status).toBe(200);
  });

  it("por totem: passado o limite do minuto, 429 só para ele; outro totem segue", async () => {
    const t = await parear();
    const outro = await parear();
    for (let i = 0; i < LIMITES_DA_BATIDA.porTotem; i++) expect((await bater({ token: t.token })).status).toBe(200);
    const r = await bater({ token: t.token });
    expect(r.status).toBe(429);
    expect(Object.keys(await dados(r)).sort()).toEqual(["erro", "mensagem"]);
    expect((await bater({ token: outro.token })).status).toBe(200);
  });
});

describe("a batida repetida e o sinal na gestão", () => {
  it("batida repetida: o banco grava uma a cada 20 s; as do meio respondem igual e não mexem na última conexão", async () => {
    const t = await parear();
    expect((await bater({ token: t.token })).status).toBe(200);
    const primeira = (await conexao(t.id))!.getTime();
    for (let i = 0; i < 4; i++) {
      const r = await bater({ token: t.token });
      expect(r.status).toBe(200);
      expect(Object.keys(await dados(r)).sort()).toEqual(["agora", "proximaEmSegundos"]);
    }
    expect((await conexao(t.id))!.getTime()).toBe(primeira);
    // Passados os 20 s (a última conexão recua 25 s), a próxima grava de novo.
    await conexaoEm(t.id, new Date(primeira - 25_000));
    usarBancoDaBatida(() => totemDb);
    expect((await bater({ token: t.token })).status).toBe(200);
    expect((await conexao(t.id))!.getTime()).toBeGreaterThan(primeira - 25_000);
  });

  it("a \"Última conexão\" da gestão anda com a batida; depois de um \"sem sinal\", a batida pela rota faz sair o \"voltou\"", async () => {
    const t = await parear();
    const naGestao = async () => (await listarTotens(db, gerente)).find((x) => x.id === t.id)!;
    expect(await naGestao()).toMatchObject({ sinal: "esperando", ultimaConexaoEm: null });
    expect((await bater({ token: t.token })).status).toBe(200);
    expect(await naGestao()).toMatchObject({ sinal: "conectado", ultimaConexaoHaMinutos: 0 });
    const primeira = (await naGestao()).ultimaConexaoEm!;

    // O "sem sinal" num instante fixo do passado, com a loja aberta (quarta, 23/12/2026, ao meio-dia de Brasília): o último
    // contato às 11:58, a vigia às 12:02.
    await conexaoEm(t.id, new Date("2026-12-23T11:58:00-03:00"));
    expect(await naGestao()).toMatchObject({ sinal: "sem_sinal" });
    await vigiarSinalDosTotens(db, { agora: new Date("2026-12-23T12:02:00-03:00") });
    const avisos = async () =>
      (await sql<{ tipo: string }>`SELECT tipo FROM aviso WHERE tipo IN ('totem.sem_sinal', 'totem.voltou') AND dados->>'totemId' = ${String(t.id)} ORDER BY id`.execute(db)).rows.map((a) => a.tipo);
    expect(await avisos()).toEqual(["totem.sem_sinal"]);

    // A batida pela rota: a última conexão anda (agora) e a vigia seguinte encerra o episódio com o "voltou", uma vez.
    usarBancoDaBatida(() => totemDb);
    expect((await bater({ token: t.token })).status).toBe(200);
    const depois = await naGestao();
    expect(depois).toMatchObject({ sinal: "conectado", ultimaConexaoHaMinutos: 0 });
    expect(Date.parse(depois.ultimaConexaoEm!)).toBeGreaterThanOrEqual(Date.parse(primeira));
    await vigiarSinalDosTotens(db, { agora: new Date(Date.now() + 1_000) });
    await vigiarSinalDosTotens(db, { agora: new Date(Date.now() + 2_000) });
    expect(await avisos()).toEqual(["totem.sem_sinal", "totem.voltou"]);
    const ep = (await sql<{ fim: string | null }>`SELECT fim FROM totem_sem_sinal WHERE totem_id = ${t.id} ORDER BY id`.execute(db)).rows;
    expect(ep.map((e) => e.fim)).toEqual(["voltou"]);
  });
});
