/**
 * A fonte REAL do totem contra as rotas de verdade, o papel `erp_totem` e o PostgreSQL (defeito 10 da faxina): o Pix vencido
 * ou trocado gera outro, e NUNCA há duas cobranças abertas do mesmo pedido, nem cobrança nova de pedido já pago. Só dados
 * fictícios; o banco do Pix é o simulado.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  conferirPagamentosOnline,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
  type ProvedorPix,
} from "@erp/dominio";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import { criarFonteDoServidor, ErroDoServidor } from "../fonte/servidor";
import type { Gaveta } from "../fonte/retomada";
import type { PedidoDoTotem } from "../fonte/tipos";
import * as api from "../servidor/rotas";

let db: Banco;
let totemDb: Banco;
let worker: Banco;
let gerente: Ator;
let prato: number;
let cookie: string;
let totemId: number;
let fonte: ReturnType<typeof criarFonteDoServidor>;
/** O armazenamento do aparelho: sobrevive ao reinício do totem. */
let aparelho: Map<string, string>;
const gaveta: Gaveta = { getItem: (k) => aparelho.get(k) ?? null, setItem: (k, v) => void aparelho.set(k, v), removeItem: (k) => void aparelho.delete(k) };
/** O totem reinicia: uma fonte nova, com o que o aparelho guardou. */
const reiniciar = (agora?: () => number) => (fonte = criarFonteDoServidor({ buscar, gaveta, agora }));
const sufixo = randomUUID().slice(0, 6);
const ambiente = { ...process.env };
const BASE = "http://totem.local";
/** A rede do totem nos testes: "cai" antes de chegar ao servidor, ou depois de o servidor já ter feito (a resposta se perde). */
let rede: "boa" | "cai antes" | "resposta se perde" | "o pagar se perde" = "boa";
/** O gerador do Pix no banco simulado sem responder. */
let bancoMudo = false;

/** O `fetch` da fonte, ligado direto nas rotas do servidor do totem. */
const buscar: typeof fetch = async (caminho, o) => {
  if (rede === "cai antes") throw new TypeError("Failed to fetch");
  const req = new Request(`${BASE}${String(caminho)}`, {
    method: o?.method,
    body: o?.body,
    headers: { ...(o?.headers as Record<string, string>), host: "totem.local", origin: BASE, cookie, "x-forwarded-for": "10.77.0.1" },
  });
  const [, rota, id, acao] = /^\/api\/totem\/(\w+)(?:\/(\w+))?(?:\/(\w+))?$/.exec(String(caminho).split("?")[0]!)!;
  const r = await (rota === "pagar" ? api.pagar(req) : rota === "pagamento" && id === "procurar" ? api.procurar(req) : rota === "pagamento" && acao === "cancelar" ? api.cancelar(req, id!) : rota === "pagamento" ? api.pagamento(req, id!) : rota === "revisar" ? api.revisar(req) : api.cardapio(req));
  if (rede === "resposta se perde" || (rede === "o pagar se perde" && rota === "pagar")) throw new TypeError("Failed to fetch");
  return r;
};

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  totemDb = await bancoDoTotem(db);
  worker = await bancoDoPapel(db, "erp_worker");
  api.usarBanco(() => totemDb);
  api.usarPix((b) => {
    const p = new ProvedorPixSimulado(b);
    if (bancoMudo) p.criarCobranca = () => Promise.reject(new Error("banco fora do ar"));
    return p as ProvedorPix;
  });
  gerente = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, gerente, { nome: `Fonte Pix ${sufixo}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa fonte Pix ${sufixo}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: `Carne fonte Pix ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "500", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gerente, { nome: `Prato fonte Pix ${sufixo}`, categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 2900, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  process.env.CONFIAR_PROXY = "1";
});
beforeEach(async () => {
  rede = "boa";
  bancoMudo = false;
  api.usarBanco(() => totemDb);
  // Um totem por teste, pareado pela rota (os limites por aparelho não passam de um teste para o outro).
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem Pix ${randomUUID().slice(0, 8)}` });
  const r = await api.parear(
    new Request(`${BASE}/api/totem/parear`, { method: "POST", body: JSON.stringify({ codigo: c.codigo }), headers: { host: "totem.local", origin: BASE, "x-forwarded-for": "10.77.0.1" } }),
  );
  cookie = r.headers.get("set-cookie")!.split(";")[0]!;
  totemId = c.totemId;
  aparelho = new Map();
  reiniciar();
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  process.env = ambiente;
  await abrirSempre(db);
  await totemDb.destroy();
  await worker.destroy();
  await db.destroy();
});

const novoPedido = (): PedidoDoTotem => ({ modo: "aqui", nome: "", talheres: false, mesa: null, itens: [{ produtoId: prato, quantidade: 1, opcoes: [], sem: [], observacao: "" }] });
/** As cobranças deste totem, na ordem em que nasceram. */
const cobrancas = async () =>
  (await sql<{ id: number; estado: string; txid: string | null }>`SELECT lp.id, lp.estado, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.totem_id = ${totemId} ORDER BY lp.id`.execute(db)).rows;
const estados = async () => (await cobrancas()).map((c) => c.estado);
const erroDe = async (p: Promise<unknown>) => p.then(() => null, (e) => e as ErroDoServidor);

describe("gerar outro Pix do mesmo pedido (DF1)", () => {
  it("trocar a forma de pagar e voltar ao Pix: cancela a primeira e gera outra; só uma fica aberta", async () => {
    const p = novoPedido();
    const a = await fonte.pagarComPix(p, 2500);
    await fonte.cancelar(a.id);
    expect(await fonte.situacaoDoPagamento(a.id)).toEqual({ estado: "vencido" });
    const b = await fonte.pagarComPix(p, 2500);
    expect(b.id).not.toBe(a.id);
    expect(await fonte.situacaoDoPagamento(b.id)).toEqual({ estado: "aguardando" });
    expect(await estados()).toEqual(["falhou", "aguardando"]);
  });

  it("o Pix venceu: 'Gerar novo Pix' gera outro", async () => {
    const p = novoPedido();
    const a = await fonte.pagarComPix(p, 2500);
    await conferirPagamentosOnline(worker, new ProvedorPixSimulado(worker), { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: 10_000 } });
    expect(await fonte.situacaoDoPagamento(a.id)).toEqual({ estado: "vencido" });
    const b = await fonte.pagarComPix(p, 2500);
    expect(b.id).not.toBe(a.id);
    expect(await estados()).toEqual(["expirado", "aguardando"]);
  });

  it("o banco não gerou o Pix: tentar de novo gera (nada tinha sido mostrado nem cobrado)", async () => {
    const p = novoPedido();
    bancoMudo = true;
    expect(await erroDe(fonte.pagarComPix(p, 2500))).toMatchObject({ status: 409 });
    bancoMudo = false;
    await fonte.pagarComPix(p, 2500);
    expect(await estados()).toEqual(["falhou", "aguardando"]);
  });
});

describe("nunca duas cobranças abertas do mesmo pedido", () => {
  it("toque duplo e 'Pagar' repetido com a cobrança aberta: a mesma", async () => {
    const p = novoPedido();
    const [a, b] = await Promise.all([fonte.pagarComPix(p, 2500), fonte.pagarComPix(p, 2500)]);
    expect(b!.id).toBe(a!.id);
    expect((await fonte.pagarComPix(p, 2500)).id).toBe(a!.id);
    expect(await estados()).toEqual(["aguardando"]);
  });

  it("a resposta do 'Pagar' se perdeu: tentar de novo devolve a mesma cobrança", async () => {
    const p = novoPedido();
    rede = "resposta se perde";
    expect(await erroDe(fonte.pagarComPix(p, 2500))).toMatchObject({ codigo: "sem_resposta", message: "Sem resposta agora. Tente de novo." });
    rede = "boa";
    const a = await fonte.pagarComPix(p, 2500);
    expect((await cobrancas()).map((c) => [String(c.id), c.estado])).toEqual([[a.id, "aguardando"]]);
  });

  it("o cancelar não chegou ao servidor: continua a mesma cobrança (a chave não muda sem o servidor confirmar)", async () => {
    const p = novoPedido();
    const a = await fonte.pagarComPix(p, 2500);
    rede = "cai antes";
    expect(await erroDe(fonte.cancelar(a.id))).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
    expect((await fonte.pagarComPix(p, 2500)).id).toBe(a.id);
    expect(await estados()).toEqual(["aguardando"]);
  });
});

describe("já paga: não cancela e não cobra de novo (DF3)", () => {
  it("paga no banco, antes e depois da confirmação: o cancelar é recusado, o 'Pagar' também, e a senha aparece", async () => {
    const p = novoPedido();
    const a = await fonte.pagarComPix(p, 2500);
    const pago = await new ProvedorPixSimulado(db).pagar((await cobrancas())[0]!.txid!);
    expect(pago.pagamento.valorCentavos).toBe(2500);
    // O banco já sabe; o nosso servidor ainda não confirmou.
    expect(await erroDe(fonte.cancelar(a.id))).toMatchObject({ status: 409, message: expect.stringContaining("já foi pago") });
    expect(await fonte.situacaoDoPagamento(a.id)).toEqual({ estado: "aguardando" });
    expect((await fonte.pagarComPix(p, 2500)).id).toBe(a.id);
    // Confirmado (a conferência do worker, como num aviso perdido).
    await conferirPagamentosOnline(worker, new ProvedorPixSimulado(worker), { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } });
    expect(await fonte.situacaoDoPagamento(a.id)).toMatchObject({ estado: "pago", senha: expect.stringMatching(/\d/) });
    expect(await erroDe(fonte.cancelar(a.id))).toMatchObject({ status: 409 });
    expect(await erroDe(fonte.pagarComPix(p, 2500))).toMatchObject({ status: 409 });
    expect(await erroDe(fonte.pagarComPix(p, 2500))).toMatchObject({ status: 409 });
    expect(await estados()).toEqual(["pago"]);
  });
});

describe("a cobrança acabou de outro jeito, e o mesmo pedido paga de novo", () => {
  const conferir = () => conferirPagamentosOnline(worker, new ProvedorPixSimulado(worker), { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } });

  it("paga e devolvida (a reserva acabou e a loja fechou): 'Fazer outro pedido' com o mesmo carrinho gera outra", async () => {
    const p = novoPedido();
    const a = await fonte.pagarComPix(p, 2500);
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) SELECT r.id, 'solta', ${gerente.usuarioId}::int FROM estoque_reserva r
      JOIN pedido_rodada d ON d.id = r.rodada_id JOIN loja_pedido o ON o.pedido_id = d.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE lp.id = ${Number(a.id)}`.execute(db);
    await sql`UPDATE horario_unidade SET aberta = false, abre = NULL, ultimo_pedido = NULL, fecha = NULL`.execute(db);
    await new ProvedorPixSimulado(db).pagar((await cobrancas())[0]!.txid!);
    await conferir();
    await abrirSempre(db);
    expect(await fonte.situacaoDoPagamento(a.id)).toMatchObject({ estado: "devolvido" });
    const b = await fonte.pagarComPix(p, 2500);
    expect(b.id).not.toBe(a.id);
    expect(await fonte.situacaoDoPagamento(b.id)).toEqual({ estado: "aguardando" });
    expect((await estados()).at(-1)).toBe("aguardando");
    expect((await estados())[0]).toMatch(/^estorn/);
  });

  it("cancelada no servidor, mas a resposta se perdeu: a tela pergunta e gera outra", async () => {
    const p = novoPedido();
    const a = await fonte.pagarComPix(p, 2500);
    rede = "resposta se perde";
    expect(await erroDe(fonte.cancelar(a.id))).toMatchObject({ codigo: "sem_resposta" });
    // Ainda sem saber como ficou, não gera outra.
    expect(await erroDe(fonte.pagarComPix(p, 2500))).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
    const b = await fonte.pagarComPix(p, 2500);
    expect(b.id).not.toBe(a.id);
    expect(await estados()).toEqual(["falhou", "aguardando"]);
  });
});

describe("o totem reinicia com o Pix aberto (retomar)", () => {
  const conferir = () => conferirPagamentosOnline(worker, new ProvedorPixSimulado(worker), { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } });

  it("volta com a mesma cobrança e o mesmo QR; paga, volta com a senha; vista, esquece", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a.id, "aqui");
    expect([...aparelho.values()]).toEqual([JSON.stringify({ cobrancaId: a.id, modo: "aqui" })]);
    expect(await reiniciar().retomar()).toEqual({ modo: "aqui", cobranca: a });
    await new ProvedorPixSimulado(db).pagar((await cobrancas())[0]!.txid!);
    await conferir();
    const fim = await reiniciar().retomar();
    expect(fim).toMatchObject({ modo: "aqui", fim: { estado: "pago", senha: expect.stringMatching(/\d/) } });
    // Reiniciou de novo com a senha na tela: continua; o cliente viu: esquece.
    expect(await reiniciar().retomar()).toEqual(fim);
    fonte.terminou();
    expect(aparelho.size).toBe(0);
    expect(await reiniciar().retomar()).toBeNull();
    expect(await estados()).toEqual(["pago"]);
  });

  it("sem resposta fica guardada; cancelada, vencida, paga há mais de 30 minutos ou de outro totem, esquece", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a.id, "levar");
    rede = "cai antes";
    expect(await erroDe(reiniciar().retomar())).toMatchObject({ codigo: "sem_resposta" });
    fonte.terminou();
    expect(aparelho.size).toBe(1);
    rede = "boa";
    await fonte.cancelar(a.id);
    expect(aparelho.size).toBe(0);
    const b = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(b.id, "levar");
    await new ProvedorPixSimulado(db).pagar((await cobrancas()).at(-1)!.txid!);
    await conferir();
    expect(await reiniciar(() => Date.now() + 31 * 60_000).retomar()).toBeNull();
    expect(aparelho.size).toBe(0);
    fonte.mostrada("2000000000", "levar");
    expect(await erroDe(reiniciar().retomar())).toMatchObject({ status: 404 });
    expect(aparelho.size).toBe(0);
  });

  it("não conseguiu retomar e o próximo cliente paga: a de antes acaba primeiro; se já está paga sem confirmar, ele espera", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a.id, "levar");
    reiniciar();
    const b = await fonte.pagarComPix(novoPedido(), 2500);
    expect(await estados()).toEqual(["falhou", "aguardando"]);
    fonte.mostrada(b.id, "levar");
    reiniciar();
    await new ProvedorPixSimulado(db).pagar((await cobrancas()).at(-1)!.txid!);
    const p = novoPedido();
    expect(await erroDe(fonte.pagarComPix(p, 2500))).toMatchObject({ status: 409, message: expect.stringContaining("já foi pago") });
    expect(await estados()).toEqual(["falhou", "aguardando"]);
    await conferir();
    await fonte.pagarComPix(p, 2500);
    expect(await estados()).toEqual(["falhou", "pago", "aguardando"]);
  });
});

describe("a resposta do 'Pagar' se perdeu e o cliente foi embora", () => {
  const perdido = async () => {
    rede = "o pagar se perde";
    expect(await erroDe(fonte.pagarComPix(novoPedido(), 2500))).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
  };

  it("três seguidos não prendem o totem: cada um é achado e cancelado antes do próximo; no fim, uma aberta só", async () => {
    await perdido();
    await perdido();
    await perdido();
    const b = await fonte.pagarComPix(novoPedido(), 2500);
    expect(await estados()).toEqual(["falhou", "falhou", "falhou", "aguardando"]);
    fonte.mostrada(b.id, "levar");
    // A que está na tela não é cancelada ao voltar.
    expect(await fonte.retomar()).toMatchObject({ cobranca: { id: b.id } });
    expect((await estados()).at(-1)).toBe("aguardando");
  });

  it("no descanso, ou depois de reiniciar: cancela sozinho, sem esperar o próximo cliente", async () => {
    await perdido();
    expect(aparelho.size).toBe(1);
    expect(await reiniciar().retomar()).toBeNull();
    expect(await estados()).toEqual(["falhou"]);
    expect(aparelho.size).toBe(0);
  });

  it("o 'Pagar' nem chegou ao servidor: nada a cancelar, e o próximo paga", async () => {
    rede = "cai antes";
    expect(await erroDe(fonte.pagarComPix(novoPedido(), 2500))).toMatchObject({ codigo: "sem_resposta" });
    expect(await erroDe(fonte.retomar())).toMatchObject({ codigo: "sem_resposta" });
    expect(aparelho.size).toBe(1);
    rede = "boa";
    await fonte.pagarComPix(novoPedido(), 2500);
    expect(await estados()).toEqual(["aguardando"]);
  });
});
