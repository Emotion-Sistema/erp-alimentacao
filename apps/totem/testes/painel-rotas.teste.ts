/**
 * As rotas da TV de retirada no app do totem (decisão 0077; migração 0157), contra o PostgreSQL de verdade e no papel de
 * verdade (`erp_totem`). Cobre: o pareamento pela rota (o cookie `__Host-erp_tv`, HttpOnly, Secure, SameSite=Strict; a
 * resposta só com o nome; sem IP, sem origem ou de outra origem, recusado), a fila (sem cookie, com o cookie do totem, com
 * token inventado, com a TV revogada: 401; de outra unidade: 403), o limite por TV (30 por minuto) e sem cookie por IP (antes
 * do banco), a resposta sem cache e sem nada interno, e o erro sem detalhe. Só dados fictícios.
 *
 * Num banco só deste arquivo (`abrirBancoSoDoTeste`, a semente e nada mais). No banco da suíte, a fila da TV da primeira
 * unidade traz as contas de balcão do dia, com senha, que os outros arquivos deixam abertas, e a consulta da fila
 * (`painel_fila`) fica mais lenta quanto mais contas abertas houver (no PostgreSQL local: 267 abertas, 0,1 s por chamada;
 * 3.017, 5,5 s). O teste do limite chama a fila 35 vezes seguidas: no CI da main de 29/12/2026 (commit 19ec2ad3, parte 1)
 * passou dos 20 s e caiu por tempo, e as chamadas que sobraram bateram no banco já fechado ("driver has already been
 * destroyed"). Aqui o que se mede é a rota e o limite, que não dependem do que os outros arquivos deixaram.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { cadastrarTotem, cadastrarTv, revogarTv, TV_NAO_PAREADA, zerarRecusasDaTv, type Ator } from "@erp/dominio";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, bancoDoTotem, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import * as api from "../servidor/rotas";

/** O banco de teste da suíte: só para abrir e fechar o banco deste arquivo. */
let suite: Banco;
/** O banco só deste arquivo (já com a semente e a loja sempre aberta). */
let db: Banco;
let fecharDb: () => Promise<void>;
let totemDb: Banco;
let gerente: Ator;
const BASE = "http://totem.local";
const sufixo = randomUUID().slice(0, 6);
let ips = 0;
const ambiente = { ...process.env };

beforeAll(async () => {
  suite = bancoDeTeste();
  const proprio = await abrirBancoSoDoTeste(suite, "painelrotas");
  db = proprio.isolado;
  fecharDb = proprio.fechar;
  totemDb = await bancoDoTotem(db, proprio.url);
  api.usarBanco(() => totemDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  process.env.CONFIAR_PROXY = "1";
});
beforeEach(() => {
  delete process.env.ERP_TOTEM_UNIDADE;
  api.usarBanco(() => totemDb);
  zerarRecusasDaTv();
});
afterAll(async () => {
  process.env = ambiente;
  await totemDb?.destroy();
  // Fecha a conexão do banco deste arquivo e o apaga (esperando as conexões terminarem).
  await fecharDb?.();
  await suite.destroy();
});

type Opcoes = { metodo?: "GET" | "POST"; corpo?: unknown; cookie?: string | null; origem?: string | null; ip?: string };
function req(caminho: string, o: Opcoes = {}): Request {
  const h: Record<string, string> = { host: "totem.local", "x-forwarded-for": o.ip ?? `10.87.0.${(ips++ % 250) + 1}` };
  if (o.cookie) h.cookie = o.cookie;
  if (o.metodo === "POST" && o.origem !== null) h.origin = o.origem ?? BASE;
  if (o.corpo !== undefined) h["content-type"] = "application/json";
  return new Request(`${BASE}/api/painel/${caminho}`, { method: o.metodo ?? "GET", headers: h, body: o.corpo === undefined ? undefined : JSON.stringify(o.corpo) });
}
const dados = async (r: Response) => (await r.json()) as Record<string, unknown>;
const daTv = (token: string) => `__Host-erp_tv=${token}`;

/** As tentativas de pareamento da TV recomeçam (o limite por IP e o teto do banco), só no teste. */
async function zerarJanelaDaTv() {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE painel_tv_tentativa SET criada_em = criada_em - interval '16 minutes' WHERE criada_em > now() - interval '16 minutes'`.execute(trx);
    await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'painel_codigo:gerar:%'`.execute(trx);
  });
}

/** Cadastra pela gestão e pareia PELA ROTA: devolve o token tirado do cookie da resposta. */
async function parearPelaRota(): Promise<{ token: string; id: number }> {
  await zerarJanelaDaTv();
  const c = await cadastrarTv(db, gerente, { nome: `TV rotas ${sufixo} ${ips++}` });
  const r = await api.parearPainel(req("parear", { metodo: "POST", corpo: { codigo: c.codigo } }));
  expect(r.status).toBe(200);
  const cookie = r.headers.get("set-cookie")!;
  expect(cookie).toMatch(/^__Host-erp_tv=[^;]+; Path=\/; HttpOnly; Secure; SameSite=Strict; Max-Age=\d+$/);
  // Só o nome: nada do token, do número da TV nem da unidade.
  expect(await dados(r)).toEqual({ nome: c.nome });
  return { token: /^__Host-erp_tv=([^;]+)/.exec(cookie)![1]!, id: c.tvId };
}

describe("pareamento da TV pela rota", () => {
  it("sem IP, sem origem, de outra origem ou com código errado: recusado, sem cookie", async () => {
    await zerarJanelaDaTv();
    const c = await cadastrarTv(db, gerente, { nome: `TV sem ip ${sufixo}` });
    process.env.CONFIAR_PROXY = "0";
    try {
      const r = await api.parearPainel(req("parear", { metodo: "POST", corpo: { codigo: c.codigo } }));
      expect(r.status).toBe(403);
      expect(r.headers.get("set-cookie")).toBeNull();
    } finally {
      process.env.CONFIAR_PROXY = "1";
    }
    expect((await api.parearPainel(req("parear", { metodo: "POST", corpo: { codigo: c.codigo }, origem: null }))).status).toBe(403);
    expect((await api.parearPainel(req("parear", { metodo: "POST", corpo: { codigo: c.codigo }, origem: "https://outro.site" }))).status).toBe(403);
    const errado = await api.parearPainel(req("parear", { metodo: "POST", corpo: { codigo: "ABCDEFGHJK" } }));
    expect(errado.status).toBe(403);
    expect(errado.headers.get("set-cookie")).toBeNull();
    // O código certo, depois de tudo isso, ainda pareia (uma vez só).
    expect((await api.parearPainel(req("parear", { metodo: "POST", corpo: { codigo: c.codigo } }))).status).toBe(200);
    expect((await api.parearPainel(req("parear", { metodo: "POST", corpo: { codigo: c.codigo } }))).status).toBe(403);
  });
});

describe("a fila da TV pela rota", () => {
  it("a TV pareada lê a fila: só preparando, prontos, as mesas (0162) e a hora; sem cache e fora da busca", async () => {
    const t = await parearPelaRota();
    const r = await api.filaDoPainel(req("fila", { cookie: daTv(t.token) }));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(r.headers.get("x-robots-tag")).toBe("noindex");
    const f = await dados(r);
    expect(Object.keys(f).sort()).toEqual(["lidoEm", "mesas", "preparando", "prontos"]);
    for (const c of [...(f.preparando as Record<string, unknown>[]), ...(f.prontos as Record<string, unknown>[])]) expect(Object.keys(c).sort()).toEqual(["modo", "origem", "prontoEm", "senha"]);
    // A mesa pronta (PR 6): só o número e a hora (o conteúdo é testado em painel-fila.teste.ts).
    for (const m of f.mesas as Record<string, unknown>[]) expect(Object.keys(m).sort()).toEqual(["mesa", "prontoEm"]);
  });

  it("sem cookie, com o cookie do TOTEM, com token inventado e com a TV revogada: 401; de outra unidade: 403", async () => {
    await zerarJanelaDoTotem(db);
    const c = await cadastrarTotem(db, gerente, { nome: `Totem da TV ${sufixo}` });
    const totem = await api.parear(new Request(`${BASE}/api/totem/parear`, { method: "POST", headers: { host: "totem.local", origin: BASE, "content-type": "application/json", "x-forwarded-for": "10.87.9.9" }, body: JSON.stringify({ codigo: c.codigo }) }));
    expect(totem.status).toBe(200);
    const cookieDoTotem = totem.headers.get("set-cookie")!.split(";")[0]!;
    const t = await parearPelaRota();
    for (const cookie of [null, cookieDoTotem, daTv(`inventado-${randomUUID()}`), `${cookieDoTotem}; __Host-erp_tv=`]) {
      const r = await api.filaDoPainel(req("fila", { cookie }));
      expect(r.status, String(cookie)).toBe(401);
      expect(await dados(r)).toEqual({ erro: "nao_autenticado", mensagem: TV_NAO_PAREADA });
    }
    process.env.ERP_TOTEM_UNIDADE = String(gerente.unidadeId! + 100_000);
    expect((await api.filaDoPainel(req("fila", { cookie: daTv(t.token) }))).status).toBe(403);
    delete process.env.ERP_TOTEM_UNIDADE;
    expect((await api.filaDoPainel(req("fila", { cookie: daTv(t.token) }))).status).toBe(200);
    await revogarTv(db, gerente, t.id);
    expect((await api.filaDoPainel(req("fila", { cookie: daTv(t.token) }))).status).toBe(401);
    // O cookie da TV não abre nenhuma rota do totem.
    expect((await api.cardapio(new Request(`${BASE}/api/totem/cardapio`, { headers: { host: "totem.local", cookie: daTv(t.token), "x-forwarded-for": "10.87.9.8" } }))).status).toBe(401);
    await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  });

  it("limite: 30 por minuto por TV (a TV pergunta a cada 5 s); outra TV não é afetada", async () => {
    const a = await parearPelaRota();
    const b = await parearPelaRota();
    const status: number[] = [];
    for (let i = 0; i < api.LIMITES.painelFila.porChave + 5; i++) status.push((await api.filaDoPainel(req("fila", { cookie: daTv(a.token), ip: "10.87.1.1" }))).status);
    expect(api.LIMITES.painelFila.porChave).toBe(30);
    expect(status.filter((x) => x === 200)).toHaveLength(30);
    expect(status.filter((x) => x === 429)).toHaveLength(5);
    // A mesma loja (o mesmo IP): a outra TV continua lendo.
    expect((await api.filaDoPainel(req("fila", { cookie: daTv(b.token), ip: "10.87.1.1" }))).status).toBe(200);
  });

  it("sem cookie, do mesmo IP: passou de 60 por minuto, 429 antes do banco; a auditoria fica com as 20 primeiras", async () => {
    const linhas = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'painel.acesso' AND detalhes->>'motivo' = 'sem_token'`.execute(db)).rows[0]!.n;
    const antes = await linhas();
    const status: number[] = [];
    for (let i = 0; i < api.LIMITES.semTv.porChave + 10; i++) status.push((await api.filaDoPainel(req("fila", { ip: "10.87.2.2" }))).status);
    expect(status.filter((x) => x === 401)).toHaveLength(api.LIMITES.semTv.porChave);
    expect(status.filter((x) => x === 429)).toHaveLength(10);
    expect((await linhas()) - antes).toBe(20);
  });

  it("sem banco: fora do ar, sem detalhe interno", async () => {
    api.usarBanco(() => null);
    const r = await api.filaDoPainel(req("fila"));
    expect(r.status).toBe(409);
    expect(JSON.stringify(await dados(r))).not.toMatch(/postgres|erp_|stack|pilha/i);
    api.usarBanco(() => totemDb);
  });
});
