/**
 * A fila própria do envio na loja (plano G3, PR 2; decisão 0027, "fila própria do envio"). Contra PostgreSQL real, no papel
 * da loja (erp_loja), só dados fictícios:
 * - as filas da loja somadas (geral, fotos, envio) cabem no limite do papel erp_loja, ou a loja não sobe;
 * - o "Pagar" pela rota usa a fila do envio: cheia, responde 409 "Muitos pedidos ao mesmo tempo. Toque em Pagar de novo.",
 *   sem gravar nada; o mesmo carrinho depois faz o pedido;
 * - a trava do estoque presa além da espera máxima (ERP_ESPERA_ESTOQUE_MS; plano G3, PR 5): 409 "Muitos pedidos ao mesmo tempo
 *   com este item. Toque em Pagar de novo.", só o erro e a frase (nenhum motivo interno na resposta pública), nada gravado.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarBanco, LIMITE_DE_CONEXOES_DA_LOJA, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  ESTOQUE_OCUPADO_NO_PAGAR,
  FILA_DO_ENVIO_CHEIA,
  ProvedorCartaoSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
} from "@erp/dominio";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, conferenciaDoWorker, prepararDados } from "../../../packages/dominio/testes/apoio";
import { conexoesDaLoja } from "../src/servidor/banco";
import * as api from "../src/servidor/loja-online";

let db: Banco;
let lojaDb: Banco;
let workerDb: Banco;
let fila: Banco;
let gerente: Ator;
let produtoId: number;
const BASE = "http://localhost:3001";
const s = randomUUID().slice(0, 6);
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  lojaDb = await bancoDaLoja(db);
  api.usarBanco(() => lojaDb);
  workerDb = await bancoDoPapel(db, "erp_worker");
  api.usarConferencia(() => conferenciaDoWorker(workerDb, { pix: new ProvedorPixSimulado(workerDb), cartao: new ProvedorCartaoSimulado(workerDb) }));
  api.usarPix(() => new ProvedorPixSimulado(lojaDb));
  // A fila do envio da loja: 1 conexão no papel erp_loja, espera de 800 ms.
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_loja -c plan_cache_mode=force_generic_plan");
  fila = criarBanco(u.href, 1, { esperaPorConexaoMs: 800 });
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Fila do envio API ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa fila API ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: `Carne fila API ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "10000", local: "em_uso", valorCentavos: 1000 }] });
  produtoId = (await salvarProduto(db, gerente, { nome: `Prato fila API ${s}`, categoriaId: cat, precoCentavos: 3000, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }] } });
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
});
afterAll(async () => {
  const feitos = (await sql<{ id: number }>`SELECT o.pedido_id AS id FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id WHERE k.nome = ${`Fila ${s}`}`.execute(db)).rows;
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${feitos.map((x) => x.id)}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  api.usarConferencia(null);
  api.usarBanco(() => lojaDb);
  await fila.destroy();
  await workerDb.destroy();
  await lojaDb.destroy();
  await db.destroy();
});

/** Um telefone por carrinho (o "Pagar" repetido da mesma chave manda o MESMO corpo; Portão 3, M5). */
const telefones = new Map<string, string>();
function pedirPelaApi(chave: string) {
  if (!telefones.has(chave)) telefones.set(chave, `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`);
  const corpo = { chave, receber: "retirada", itens: [{ produtoId, quantidade: 1 }], cliente: { nome: `Fila ${s}`, telefone: telefones.get(chave)! }, forma: "pix", totalVistoCentavos: 3000 };
  return api.pedir(new Request(`${BASE}/api/loja/pedir`, { method: "POST", headers: { host: "localhost:3001", origin: BASE, "content-type": "application/json" }, body: JSON.stringify(corpo) }));
}
const doCarrinho = async (chave: string) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.n;

describe("as filas da loja cabem no limite do papel erp_loja", () => {
  it("padrão: geral 10, fotos 1, envio 4 (15 de 20)", () => {
    expect(LIMITE_DE_CONEXOES_DA_LOJA).toBe(20);
    expect(conexoesDaLoja({})).toEqual({ geral: 10, fotos: 1, envio: 4 });
  });

  it("até 20 somadas sobe; 21 não sobe, dizendo a soma e o que diminuir", () => {
    expect(conexoesDaLoja({ ERP_BANCO_CONEXOES: "15" })).toEqual({ geral: 15, fotos: 1, envio: 4 });
    expect(conexoesDaLoja({ ERP_BANCO_CONEXOES: "10", ERP_BANCO_CONEXOES_ENVIO: "9" })).toEqual({ geral: 10, fotos: 1, envio: 9 });
    expect(() => conexoesDaLoja({ ERP_BANCO_CONEXOES: "16" })).toThrow(
      "As conexões da loja somam 21 (ERP_BANCO_CONEXOES 16 + fotos 1 + ERP_BANCO_CONEXOES_ENVIO 4), acima das 20 do papel erp_loja. Diminua uma delas.",
    );
    expect(() => conexoesDaLoja({ ERP_BANCO_CONEXOES_ENVIO: "10" })).toThrow(/somam 21/);
    // O valor inválido para antes, com a frase da variável.
    expect(() => conexoesDaLoja({ ERP_BANCO_CONEXOES_ENVIO: "0" })).toThrow(/^ERP_BANCO_CONEXOES_ENVIO inválida/);
  });
});

describe("o \"Pagar\" pela rota usa a fila do envio", () => {
  it("fila cheia: 409 \"Toque em Pagar de novo\", nada gravado; o mesmo carrinho depois faz o pedido (um só)", async () => {
    api.usarBancoDoEnvio(() => fila);
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let pronto!: () => void;
    const ocupada = new Promise<void>((ok) => (pronto = ok));
    const ocupando = fila.connection().execute(async (c) => {
      await sql`SELECT 1`.execute(c);
      pronto();
      await solto;
    });
    await ocupada;
    const chave = `fila-api-${randomUUID()}`;
    try {
      const r = await pedirPelaApi(chave);
      expect(r.status).toBe(409);
      expect(await r.json()).toEqual({ erro: "conflito", mensagem: FILA_DO_ENVIO_CHEIA.pagar });
      expect(await doCarrinho(chave)).toBe(0);
    } finally {
      soltar();
      await ocupando;
    }
    const ok = await pedirPelaApi(chave);
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { pedido: { situacao: string } }).pedido.situacao).toBe("aguardando_pagamento");
    expect(await doCarrinho(chave)).toBe(1);
  });

  it("usarBanco troca a fila do envio junto (o mesmo banco): sem fila própria, o \"Pagar\" segue como antes", async () => {
    api.usarBanco(() => lojaDb);
    const chave = `fila-api-${randomUUID()}`;
    expect((await pedirPelaApi(chave)).status).toBe(200);
    expect(await doCarrinho(chave)).toBe(1);
  });
});

describe("o \"Pagar\" pela rota com a trava do estoque presa além da espera máxima (plano G3, PR 5)", () => {
  it("409 só com o erro e a frase \"Toque em Pagar de novo\" (sem motivo nem dados), nada gravado; o mesmo carrinho depois faz o pedido", async () => {
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "300");
    api.usarBanco(() => lojaDb);
    const item = (
      await sql<{ id: number }>`SELECT e.id FROM estoque_item e JOIN ingrediente i ON i.id = e.ingrediente_id WHERE i.nome = ${`Carne fila API ${s}`}`.execute(db)
    ).rows[0]!.id;
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let pronto!: () => void;
    const presa = new Promise<void>((ok) => (pronto = ok));
    const trava = db.transaction().execute(async (trx) => {
      await sql`SELECT id FROM estoque_item WHERE id = ${item} FOR UPDATE`.execute(trx);
      pronto();
      await solto;
    });
    await presa;
    const chave = `espera-api-${randomUUID()}`;
    try {
      const r = await pedirPelaApi(chave);
      expect(r.status).toBe(409);
      expect(await r.json()).toEqual({ erro: "conflito", mensagem: ESTOQUE_OCUPADO_NO_PAGAR });
      expect(await doCarrinho(chave)).toBe(0);
    } finally {
      soltar();
      await trava;
      vi.unstubAllEnvs();
    }
    const ok = await pedirPelaApi(chave);
    expect(ok.status).toBe(200);
    expect(await doCarrinho(chave)).toBe(1);
  });
});

describe("ERP_ESPERA_ESTOQUE_MS ao ligar (instrumentation.ts da loja; plano G3, PR 5)", () => {
  it("valor errado: a loja não sobe, dizendo o que pôr; valor certo (ou sem ela): sobe", async () => {
    const { register } = await import("../instrumentation");
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const antes = { ...process.env };
    try {
      Object.assign(process.env, { NEXT_RUNTIME: "nodejs", ERP_ESPERA_ESTOQUE_MS: "3s" });
      delete process.env.ERP_AMBIENTE;
      delete process.env.ERP_BANCO_CONEXOES;
      delete process.env.ERP_BANCO_CONEXOES_ENVIO;
      await register();
      expect(saidas).toEqual([1]);
      expect(String(erros.mock.calls[0]?.[0])).toMatch(/loja: o servidor não sobe\. ERP_ESPERA_ESTOQUE_MS inválida .*de 100 a 10000/);
      process.env.ERP_ESPERA_ESTOQUE_MS = "2500";
      await register();
      delete process.env.ERP_ESPERA_ESTOQUE_MS;
      await register();
      expect(saidas).toEqual([1]);
    } finally {
      process.env = antes;
      sair.mockRestore();
      erros.mockRestore();
    }
  });
});

describe("a conferência da partida só no Node (instrumentation-node.ts; o Edge não a lê)", () => {
  it("no Edge, com a mesma configuração errada, register não confere nem chama process.exit; no Node, não sobe", async () => {
    const { register } = await import("../instrumentation");
    const saidas: number[] = [];
    const sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
      saidas.push(codigo ?? 0);
      return undefined as never;
    }) as typeof process.exit);
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const antes = { ...process.env };
    try {
      Object.assign(process.env, { NEXT_RUNTIME: "edge", ERP_ESPERA_ESTOQUE_MS: "3s", ERP_BANCO_CONEXOES: "0" });
      await register();
      expect(saidas).toEqual([]);
      expect(erros).not.toHaveBeenCalled();
      // A mesma configuração no Node: falha fechada, como sempre.
      process.env.NEXT_RUNTIME = "nodejs";
      await register();
      expect(saidas).toEqual([1]);
      expect(String(erros.mock.calls[0]?.[0])).toMatch(/loja: o servidor não sobe\. /);
    } finally {
      process.env = antes;
      sair.mockRestore();
      erros.mockRestore();
    }
  });
});
