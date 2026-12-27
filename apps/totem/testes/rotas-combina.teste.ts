/**
 * A rota do "Combina com" do totem (A4; decisão 0066, H280 a H285), contra PostgreSQL real, com o papel `erp_totem` de verdade:
 *  - sem cookie: recusada sem ler o banco, contando no MESMO limite por IP das outras rotas do aparelho (`limitarSemTotem`);
 *  - totem revogado: recusado;
 *  - o limite por aparelho fica na rota (429);
 *  - a resposta leva só os ids (nada de contagem nem dado de pedido), sem cache no caminho; id torto, nenhuma sugestão;
 *  - os mais pedidos juntos de verdade, só do que está à venda no totem, nunca sobremesa.
 * Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { abrirPedido, cadastrarTotem, enviarRodada, lancarItem, parearTotem, revogarTotem, salvarCategoria, salvarProduto, salvarTipoDeProducao, type Ator } from "@erp/dominio";
import { atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import * as api from "../servidor/rotas";
import * as combina from "../servidor/rotas-combina";

let db: Banco;
let totemDb: Banco;
let gerente: Ator;
let atendente: Ator;
let token: string;
const p: Record<string, number> = {};
const BASE = "http://totem.local";
const sufixo = randomUUID().slice(0, 6);
let ips = 0;
const ambiente = { ...process.env };
/** Os pedidos deste arquivo: cancelados no fim (as telas dos outros arquivos leem os abertos da loja). */
const criados: number[] = [];

function req(produto: string, o: { token?: string | null; ip?: string } = {}): Request {
  const h: Record<string, string> = { host: "totem.local", "x-forwarded-for": o.ip ?? `10.94.0.${(ips++ % 250) + 1}` };
  if (o.token) h.cookie = `__Host-erp_totem=${o.token}`;
  return new Request(`${BASE}/api/totem/combina/${produto}`, { headers: h });
}
const chamar = (produto: string | number, o: { token?: string | null; ip?: string } = {}) => combina.combina(req(String(produto), o), String(produto));

async function parear(nome: string): Promise<{ token: string; id: number }> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: `10.94.1.${(ips++ % 250) + 1}` });
  return { token: r.token, id: r.totem.id };
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  totemDb = await bancoDoTotem(db);
  api.usarBanco(() => totemDb);
  combina.usarBancoDoCombina(() => totemDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa combina rota ${sufixo}`, area: "cozinha" })).id;
  const lanches = (await salvarCategoria(db, gerente, { nome: `Lanches combina rota ${sufixo}` })).id;
  const porcoes = (await salvarCategoria(db, gerente, { nome: `Porções combina rota ${sufixo}` })).id;
  const doces = (await salvarCategoria(db, gerente, { nome: `Sobremesas combina rota ${sufixo}` })).id;
  const novo = async (chave: string, categoriaId: number) =>
    (p[chave] = (await salvarProduto(db, gerente, { nome: `${chave} combina rota ${sufixo}`, categoriaId, precoCentavos: 2000, tipoProducaoId: chapa, tempoPreparoMin: 5, vendeNoTotem: true })).id);
  await novo("lanche", lanches);
  await novo("porcao", porcoes);
  await novo("torta", doces);
  // A torta é a mais pedida junto (3), a porção vem depois (2): a torta nunca sai.
  for (const [outro, n] of [["torta", 3], ["porcao", 2]] as const)
    for (let i = 0; i < n; i++) {
      const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
      await lancarItem(db, atendente, { pedidoId, produtoId: p.lanche!, quantidade: 1 });
      const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: p[outro]!, quantidade: 1 });
      await enviarRodada(db, atendente, { pedidoId, rodadaId });
      criados.push(pedidoId);
    }
  token = (await parear(`Totem combina rota ${sufixo}`)).token;
  process.env.CONFIAR_PROXY = "1";
}, 180_000);
afterAll(async () => {
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT id, 'cancelado', ${gerente.usuarioId} FROM pedido WHERE id = ANY(${criados}::int[]) ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  process.env = ambiente;
  await totemDb.destroy();
  await db.destroy();
});

describe("GET /api/totem/combina/<produto>", () => {
  it("com o totem: a porção (mais pedida junto, à venda), nunca a torta; a resposta tem só os ids e a hora, sem cache", async () => {
    const r = await chamar(p.lanche!, { token });
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const corpo = (await r.json()) as { ids: number[]; agora: string };
    expect(Object.keys(corpo).sort()).toEqual(["agora", "ids"]);
    expect(corpo.ids[0]).toBe(p.porcao);
    expect(corpo.ids).not.toContain(p.torta);
    expect(corpo.ids.length).toBeLessThanOrEqual(3);
    for (const id of corpo.ids) expect(Number.isInteger(id)).toBe(true);
  });

  it("id torto ou de produto que não existe: nenhuma sugestão", async () => {
    for (const torto of ["abc", "0", "-1", "1.5", "99999999999", "2147483648"]) {
      const r = await chamar(torto, { token });
      expect(r.status, torto).toBe(200);
      expect(((await r.json()) as { ids: number[] }).ids, torto).toEqual([]);
    }
    expect(((await (await chamar(2_147_483_000, { token })).json()) as { ids: number[] }).ids).toEqual([]);
  });

  it("sem cookie: 401 sem ler o banco, no MESMO limite por IP das outras rotas do aparelho; passou, 429 também no cardápio", async () => {
    const ip = "10.94.9.9";
    const status: number[] = [];
    for (let i = 0; i < api.LIMITES.semTotem.porChave; i++) status.push((await chamar(p.lanche!, { ip })).status);
    expect(status.every((s) => s === 401)).toBe(true);
    expect((await chamar(p.lanche!, { ip })).status).toBe(429);
    // O limite é o mesmo: o cardápio (rotas.ts), do mesmo IP sem cookie, também já passou.
    const cardapio = await api.cardapio(new Request(`${BASE}/api/totem/cardapio`, { headers: { host: "totem.local", "x-forwarded-for": ip } }));
    expect(cardapio.status).toBe(429);
  });

  it("limite por aparelho na rota: passou, 429", async () => {
    const antes = combina.LIMITES_DO_COMBINA.combina.porChave;
    combina.LIMITES_DO_COMBINA.combina.porChave = 3;
    try {
      const outro = (await parear(`Totem combina limite ${sufixo}`)).token;
      const status = [];
      for (let i = 0; i < 4; i++) status.push((await chamar(p.lanche!, { token: outro })).status);
      expect(status).toEqual([200, 200, 200, 429]);
    } finally {
      combina.LIMITES_DO_COMBINA.combina.porChave = antes;
    }
  });

  it("totem revogado: recusado", async () => {
    const t = await parear(`Totem combina revogado ${sufixo}`);
    expect((await chamar(p.lanche!, { token: t.token })).status).toBe(200);
    await revogarTotem(db, gerente, t.id);
    expect((await chamar(p.lanche!, { token: t.token })).status).toBe(401);
  });
});
