/**
 * A fila própria do envio na gestão (plano G3, PR 2; decisão 0027, "fila própria do envio"). Contra PostgreSQL real, no papel
 * da gestão (erp_app), só dados fictícios:
 * - o "Enviar para a cozinha" pela rota usa a fila do envio: cheia, responde 409 "Muitos pedidos ao mesmo tempo. Toque em
 *   Enviar de novo.", sem gravar nada; o mesmo toque depois envia, com uma baixa só;
 * - a trava do estoque presa além da espera máxima (ERP_ESPERA_ESTOQUE_MS; plano G3, PR 3): 409 "Muitos pedidos ao mesmo
 *   tempo com este item. Toque em Enviar de novo.", motivo `estoque_ocupado`, nada gravado; o mesmo toque depois envia;
 * - a confirmação do Pix (o aviso do provedor) NÃO passa pela fila do envio: com ela cheia, o aviso confirma e o pedido vai
 *   para a cozinha (uma recusa ali viraria devolução do dinheiro de um pedido já pago).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirPedido,
  ESTOQUE_OCUPADO,
  estoqueDoItem,
  FILA_DO_ENVIO_CHEIA,
  lancarItem,
  MOTIVO_ESTOQUE_OCUPADO,
  MOTIVO_FILA_DO_ENVIO,
  pagarPedidoOnline,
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
import * as r from "../src/servidor/rotas";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, prepararDados } from "../../../packages/dominio/testes/apoio";
import { BASE, entrarPelaApi, req } from "./ajudas-da-api";

let db: Banco;
let appDb: Banco;
let fila: Banco;
let provedor: ProvedorPixSimulado;
let gerente: Ator;
let atendente: Ator;
let cookie: string;
let carne: number;
let prato: number;
const s = randomUUID().slice(0, 6);
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const criados: number[] = [];

const entrarComo = async (login: string) => (await entrarPelaApi(db, login)).cookie;

/** Ocupa a única conexão da fila do envio até `soltar()`. */
async function ocuparAFila(): Promise<() => Promise<void>> {
  let soltar!: () => void;
  const solto = new Promise<void>((ok) => (soltar = ok));
  let pronto!: () => void;
  const ocupada = new Promise<void>((ok) => (pronto = ok));
  const fim = fila.connection().execute(async (c) => {
    await sql`SELECT 1`.execute(c);
    pronto();
    await solto;
  });
  await ocupada;
  return async () => {
    soltar();
    await fim;
  };
}

const total = async () => (await estoqueDoItem(db, gerente, { ingredienteId: carne })).total;
const movimentos = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}`.execute(db)).rows[0]!.n;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  appDb = await bancoDoPapel(db, "erp_app");
  r.usarBanco(() => appDb);
  // A fila do envio: 1 conexão no papel erp_app, espera de 800 ms.
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_app -c plan_cache_mode=force_generic_plan");
  fila = criarBanco(u.href, 1, { esperaPorConexaoMs: 800 });
  r.usarBancoDoEnvio(() => fila);
  provedor = new ProvedorPixSimulado(db, { segredo: "segredo-ficticio-do-teste-da-fila-do-envio", env: { NODE_ENV: "test" } });
  r.usarProvedorPix(() => provedor);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cookie = await entrarComo("atendente");
  const cat = (await salvarCategoria(db, gerente, { nome: `Fila do envio gestão ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa fila gestão ${s}`, area: "cozinha" })).id;
  carne = (await salvarIngrediente(db, gerente, { nome: `Carne fila gestão ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gerente, { nome: `Prato fila gestão ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "100" }] } });
});
afterAll(async () => {
  r.usarProvedorPix(() => null);
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  r.usarBanco(() => appDb);
  await fila.destroy();
  await appDb.destroy();
  await db.destroy();
});

describe("Enviar para a cozinha (POST /api/pedidos/enviar)", () => {
  it("fila do envio cheia: 409 \"Toque em Enviar de novo\", nada gravado; o mesmo toque depois envia, uma baixa só", async () => {
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    criados.push(pedidoId);
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade: 2 });
    const antes = await total();
    const soltar = await ocuparAFila();
    try {
      const resp = await r.enviarParaAProducao(req("/api/pedidos/enviar", "POST", cookie, { pedidoId, rodadaId }));
      expect(resp.status).toBe(409);
      expect(await resp.json()).toEqual({ erro: "conflito", mensagem: FILA_DO_ENVIO_CHEIA.enviar, dados: { motivo: MOTIVO_FILA_DO_ENVIO } });
      expect(await movimentos(pedidoId)).toBe(0);
      expect((await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE id = ${rodadaId}`.execute(db)).rows[0]!.estado).not.toBe("enviada");
    } finally {
      await soltar();
    }
    expect(await total()).toBe(antes);
    const ok = await r.enviarParaAProducao(req("/api/pedidos/enviar", "POST", cookie, { pedidoId, rodadaId }));
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { repetido: boolean }).repetido).toBe(false);
    const de_novo = await r.enviarParaAProducao(req("/api/pedidos/enviar", "POST", cookie, { pedidoId, rodadaId }));
    expect(((await de_novo.json()) as { repetido: boolean }).repetido).toBe(true);
    expect(await movimentos(pedidoId)).toBe(1);
    expect(Number(await total())).toBe(Number(antes) - 200);
  });
});

describe("Enviar para a cozinha com a trava do estoque presa além da espera máxima (plano G3, PR 3)", () => {
  it("409 \"Muitos pedidos ao mesmo tempo com este item\", motivo estoque_ocupado, nada gravado; o mesmo toque depois envia, uma baixa só", async () => {
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "300");
    try {
      const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
      criados.push(pedidoId);
      const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade: 1 });
      const antes = await total();
      const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
      // Outra conexão prende a linha do item (como outro envio no meio da transação) até a resposta chegar.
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
      try {
        const resp = await r.enviarParaAProducao(req("/api/pedidos/enviar", "POST", cookie, { pedidoId, rodadaId }));
        expect(resp.status).toBe(409);
        expect(await resp.json()).toEqual({ erro: "conflito", mensagem: ESTOQUE_OCUPADO, dados: { motivo: MOTIVO_ESTOQUE_OCUPADO } });
        expect(await movimentos(pedidoId)).toBe(0);
        expect((await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE id = ${rodadaId}`.execute(db)).rows[0]!.estado).not.toBe("enviada");
      } finally {
        soltar();
        await trava;
      }
      expect(await total()).toBe(antes);
      const ok = await r.enviarParaAProducao(req("/api/pedidos/enviar", "POST", cookie, { pedidoId, rodadaId }));
      expect(ok.status).toBe(200);
      expect(((await ok.json()) as { repetido: boolean }).repetido).toBe(false);
      expect(await movimentos(pedidoId)).toBe(1);
      expect(Number(await total())).toBe(Number(antes) - 100);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("ERP_ESPERA_ESTOQUE_MS ao ligar (instrumentation.ts da gestão)", () => {
  it("valor errado: o servidor não sobe, dizendo o que pôr; valor certo (ou sem ela): sobe", async () => {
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
      expect(String(erros.mock.calls[0]?.[0])).toMatch(/gestão: o servidor não sobe\. ERP_ESPERA_ESTOQUE_MS inválida .*de 100 a 10000/);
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

describe("a confirmação do Pix não passa pela fila do envio", () => {
  it("com a fila do envio cheia, o aviso do provedor confirma: o pedido sai pago e baixa uma vez", async () => {
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    const chave = `fila-gestao-${randomUUID()}`;
    await pagarPedidoOnline(
      db,
      { chave, receber: "retirada", itens: [{ produtoId: prato, quantidade: 1 }], cliente: { nome: "Cliente Fila Teste", telefone: `3294${String(Date.now()).slice(-7)}` }, forma: "pix", totalVistoCentavos: 2500 },
      { contaId: null },
      provedor,
    );
    const lp = (
      await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
    ).rows[0]!;
    criados.push(lp.pedido);
    const antes = await total();
    const { aviso } = await provedor.pagar(lp.txid);
    const soltar = await ocuparAFila();
    try {
      const resp = await r.receberAvisoPix(new Request(`${BASE}/api/pix/aviso/simulador`, { method: "POST", headers: aviso.cabecalhos, body: aviso.corpo }), { provedor: "simulador" });
      expect(resp.status).toBe(200);
    } finally {
      await soltar();
    }
    const estado = (await sql<{ estado: string }>`SELECT lp.estado FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.pedido_id = ${lp.pedido}`.execute(db)).rows[0]!.estado;
    expect(estado).toBe("pago");
    expect(await movimentos(lp.pedido)).toBe(1);
    expect(Number(await total())).toBe(Number(antes) - 100);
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
      expect(String(erros.mock.calls[0]?.[0])).toMatch(/gestão: o servidor não sobe\. /);
    } finally {
      process.env = antes;
      sair.mockRestore();
      erros.mockRestore();
    }
  });
});
