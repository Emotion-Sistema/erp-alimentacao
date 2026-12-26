/**
 * O cardápio da loja online na memória (faxina, item 38): quando a memória vence, quem chega junto espera o MESMO cálculo
 * (antes cada um calculava o seu). Contra PostgreSQL real, no papel da loja (erp_loja), só dados fictícios. A resposta é a
 * mesma de sempre; conta as consultas do cálculo (fora as do limite de requisições, que são de cada pessoa).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type Banco } from "@erp/banco";
import { cardapioOnline, salvarCategoria, salvarProduto, salvarTipoDeProducao } from "@erp/dominio";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "../../../packages/dominio/testes/apoio";
import * as api from "../src/servidor/loja-online";

type Plugin = Parameters<Banco["withPlugin"]>[0];
let db: Banco;
let lojaDb: Banco;
let consultas = 0;
let quebrado = false;
const contador: Plugin = {
  transformQuery: (a) => {
    if (JSON.stringify(a.node).includes("limite_publico")) return a.node;
    consultas++;
    if (quebrado) throw new Error("cálculo com defeito (teste)");
    return a.node;
  },
  transformResult: async (a) => a.result,
};
const PESSOAS = 20;
const prato = `Prato uma vez ${randomUUID().slice(0, 6)}`;
const ver = () => api.verCardapio(new Request("http://localhost:3001/api/loja/cardapio", { headers: { host: "localhost:3001" } }));
/** Esquece tudo o que a loja guardou (como quando a memória vence) e conta do zero. */
const esquecer = () => {
  api.usarBanco(() => lojaDb.withPlugin(contador) as Banco);
  api.usarPix(() => null);
  api.usarCartao(() => null);
  consultas = 0;
};

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  lojaDb = await bancoDaLoja(db);
  const gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Uma vez ${prato}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa ${prato}`, area: "cozinha" })).id;
  await salvarProduto(db, gerente, { nome: prato, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 10 });
});
beforeEach(() => {
  quebrado = false;
  // Longe do prazo de verdade (5 s): o teste não depende do relógio.
  vi.stubEnv("LOJA_CACHE_SEGUNDOS", "60");
  esquecer();
});
afterEach(() => vi.unstubAllEnvs());
afterAll(async () => {
  await lojaDb.destroy();
  await db.destroy();
});

describe("o cardápio na memória", () => {
  it("sozinho: calcula uma vez e a segunda leitura sai da memória; a resposta é a conta do domínio", async () => {
    const r = await ver();
    expect([r.status, r.headers.get("cache-control")]).toEqual([200, "no-store"]);
    const corpo = await r.json();
    expect(JSON.stringify(corpo)).toContain(prato);
    expect(corpo).toEqual(JSON.parse(JSON.stringify(await cardapioOnline(lojaDb, { pagamentoNoAmbiente: false, simulacao: false, formas: [], cartaoPedeCodigo: false }))));
    const deUma = consultas;
    expect(deUma).toBeGreaterThan(0);
    expect(await (await ver()).json()).toEqual(corpo);
    expect(consultas).toBe(deUma);
  });

  it("sem memória (LOJA_CACHE_SEGUNDOS=0): cada leitura calcula", async () => {
    vi.stubEnv("LOJA_CACHE_SEGUNDOS", "0");
    await ver();
    const deUma = consultas;
    await ver();
    expect(consultas).toBe(2 * deUma);
  });

  it("vinte pessoas quando a memória venceu: um cálculo só, e todas recebem o mesmo", async () => {
    const corpo = await (await ver()).json();
    const deUma = consultas;
    esquecer();
    const juntas = await Promise.all(Array.from({ length: PESSOAS }, ver));
    for (const r of juntas) {
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual(corpo);
    }
    expect(consultas).toBe(deUma);
  });

  it("o cálculo que falhou não fica guardado: quem espera recebe o erro sem detalhe, e a leitura seguinte calcula de novo", async () => {
    quebrado = true;
    for (const r of await Promise.all([ver(), ver(), ver()])) {
      expect(r.status).toBe(500);
      expect(JSON.stringify(await r.json())).not.toContain("defeito");
    }
    quebrado = false;
    const r = await ver();
    expect(r.status).toBe(200);
    expect(JSON.stringify(await r.json())).toContain(prato);
  });
});
