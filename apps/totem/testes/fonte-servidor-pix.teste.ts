/**
 * A fonte REAL do totem contra as rotas de verdade, o papel `erp_totem` e o PostgreSQL (defeito 10 da faxina): o Pix vencido
 * ou trocado gera outro, e NUNCA há duas cobranças abertas do mesmo pedido, nem cobrança nova de pedido já pago. Só dados
 * fictícios; o banco do Pix é o simulado.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  autorizarNoCelular,
  cadastrarTotem,
  hashToken,
  revogarTotem,
  tratarPagamentoOnlineNaTrx,
  ultimaCobrancaDoTotem,
  confirmacaoDoTotemNoCelular,
  contaDaSessao,
  conectarContaAoTotem,
  conferirPagamentosOnline,
  encerrarSemPagamento,
  cpfFicticio,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarPremio,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
  type ProvedorPix,
} from "@erp/dominio";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, telefoneDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "../../../packages/dominio/testes/apoio";
import { criarFonteDoServidor, ErroDoServidor } from "../fonte/servidor";
import { EsperandoACobrancaDeAntes, FimDaCobrancaDeAntes, type Gaveta } from "../fonte/retomada";
import type { PedidoDoTotem } from "../fonte/tipos";
import * as api from "../servidor/rotas";
import { ultimaCobranca, usarBancoDaUltima } from "../servidor/rotas-ultima-cobranca";

let db: Banco;
let totemDb: Banco;
let worker: Banco;
let gerente: Ator;
let prato: number;
/** O prêmio do Clube: um café, por 100 pontos. */
let premio: number;
let cookie: string;
let totemId: number;
let fonte: ReturnType<typeof criarFonteDoServidor>;
/** O armazenamento do aparelho: sobrevive ao reinício do totem. */
let aparelho: Map<string, string>;
const gaveta: Gaveta = { getItem: (k) => aparelho.get(k) ?? null, setItem: (k, v) => void aparelho.set(k, v), removeItem: (k) => void aparelho.delete(k) };
/** O que o aparelho guardou da cobrança (sem a marca de que o armazenamento já foi usado, H277). */
const semMarca = () => new Map([...aparelho].filter(([k]) => k !== "erp_totem_aparelho"));
const guardados = () => semMarca().size;
/** O totem reinicia: uma fonte nova, com o que o aparelho guardou. */
const reiniciar = (agora?: () => number) => (fonte = criarFonteDoServidor({ buscar, gaveta, agora }));
const sufixo = randomUUID().slice(0, 6);
const ambiente = { ...process.env };
const BASE = "http://totem.local";
/** A rede do totem nos testes: "cai" antes de chegar ao servidor, ou depois de o servidor já ter feito (a resposta se perde). */
let rede: "boa" | "cai antes" | "resposta se perde" | "o pagar se perde" = "boa";
/** As próximas `falhas` perguntas falham (antes de chegar ao servidor, ou com a resposta perdida); as seguintes, não. */
let falhas = 0;
let comoFalha: "cai antes" | "resposta se perde" = "cai antes";
/** O gerador do Pix no banco simulado sem responder. */
let bancoMudo = false;
/** Segura a resposta do "Pagar" (já gravado no servidor) até soltar. */
let segurarOPagar: Promise<void> | null = null;
/** Segura a PRÓXIMA pergunta pela última cobrança ANTES de chegar ao servidor, até soltar. */
let segurarAUltima: Promise<void> | null = null;

/** O `fetch` da fonte, ligado direto nas rotas do servidor do totem. */
const buscar: typeof fetch = async (caminho, o) => {
  if (rede === "cai antes") throw new TypeError("Failed to fetch");
  const falhou = falhas > 0;
  if (falhou) falhas -= 1;
  if (falhou && comoFalha === "cai antes") throw new TypeError("Failed to fetch");
  const req = new Request(`${BASE}${String(caminho)}`, {
    method: o?.method,
    body: o?.body,
    headers: { ...(o?.headers as Record<string, string>), host: "totem.local", origin: BASE, cookie, "x-forwarded-for": "10.77.0.1" },
  });
  const [, rota, id, acao] = /^\/api\/totem\/(\w+)(?:\/(\w+))?(?:\/(\w+))?$/.exec(String(caminho).split("?")[0]!)!;
  if (rota === "ultima" && segurarAUltima) {
    const espera = segurarAUltima;
    segurarAUltima = null;
    await espera;
  }
  const daConta = { qr: api.contaQr, confirmar: api.contaConfirmar, sair: api.contaSair, confirmacao: acao ? (r: Request) => api.contaConfirmacaoSituacao(r, acao) : api.contaConfirmacao }[id ?? ""];
  const r = await (rota === "conta" ? (daConta ?? api.conta)(req) : rota === "pagar" ? api.pagar(req) : rota === "pagamento" && id === "procurar" ? api.procurar(req) : rota === "pagamento" && acao === "cancelar" ? api.cancelar(req, id!) : rota === "pagamento" ? api.pagamento(req, id!) : rota === "revisar" ? api.revisar(req) : rota === "ultima" ? ultimaCobranca(req) : api.cardapio(req));
  if (rota === "pagar") await segurarOPagar;
  if (falhou || rede === "resposta se perde" || (rede === "o pagar se perde" && rota === "pagar")) throw new TypeError("Failed to fetch");
  return r;
};

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  totemDb = await bancoDoTotem(db);
  worker = await bancoDoPapel(db, "erp_worker");
  api.usarBanco(() => totemDb);
  usarBancoDaUltima(() => totemDb);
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
  const cafe = (await salvarProduto(db, gerente, { nome: `Café do prêmio ${sufixo}`, categoriaId: cat, precoCentavos: 800, precoDeliveryCentavos: 900, tipoProducaoId: tipo, tempoPreparoMin: 2 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: cafe, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  premio = (await salvarPremio(db, gerente, { nome: `Café do Clube ${sufixo}`, pontos: 100, produtoId: cafe })).id;
  process.env.CONFIAR_PROXY = "1";
});
beforeEach(async () => {
  rede = "boa";
  falhas = 0;
  bancoMudo = false;
  segurarOPagar = null;
  segurarAUltima = null;
  api.usarBanco(() => totemDb);
  usarBancoDaUltima(() => totemDb);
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

/** A conferência do worker: confirma o que foi pago no banco simulado. */
const conferirNoWorker = () => conferirPagamentosOnline(worker, new ProvedorPixSimulado(worker), { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } });
/** O cliente paga, mas a reserva acabou e a loja fechou: o motor devolve. */
async function devolver(id: string) {
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) SELECT r.id, 'solta', ${gerente.usuarioId}::int FROM estoque_reserva r
      JOIN pedido_rodada d ON d.id = r.rodada_id JOIN loja_pedido o ON o.pedido_id = d.pedido_id JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE lp.id = ${Number(id)}`.execute(db);
    await sql`UPDATE horario_unidade SET aberta = false, abre = NULL, ultimo_pedido = NULL, fecha = NULL`.execute(db);
    await new ProvedorPixSimulado(db).pagar((await cobrancas()).at(-1)!.txid!);
    await conferirNoWorker();
    await abrirSempre(db);
}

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
  it("revisão do PR 744: o Pix que o banco disse pago e não confirmou no prazo: 'sem confirmação' (nunca 'vencido'); o pedido fica marcado e o totem livre", async () => {
    const p = novoPedido();
    const a = await fonte.pagarComPix(p, 2500);
    // O worker encerrou sem confirmação (o caminho da conferência; aqui, direto).
    await encerrarSemPagamento(db, Number(a.id), "falhou", "sem_confirmacao");
    expect(await fonte.situacaoDoPagamento(a.id)).toEqual({ estado: "sem_confirmacao", forma: "pix" });
    // A tela nunca diz "nada foi cobrado" depois disso (a marca do pedido, a mesma do cartão sem confirmação).
    expect(fonte.semConfirmacaoNoPedido()).toBe(true);
    // A vaga do Pix aberto voltou: outro pedido gera o Pix dele.
    const b = await fonte.pagarComPix(novoPedido(), 2500);
    expect(await fonte.situacaoDoPagamento(b.id)).toEqual({ estado: "aguardando" });
  });

  it("restos do PR 744, L6: a página reabre antes de saber do encerramento sem confirmação: o pedido seguinte fica marcado, como no cartão", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    // O QR apareceu na tela (a tela guarda a cobrança no aparelho, como faz ao mostrar o Pix).
    fonte.mostrada(a, "aqui");
    // A página reabre (outra fonte, o mesmo aparelho) e só depois o worker encerra o Pix sem confirmação.
    reiniciar();
    await encerrarSemPagamento(db, Number(a.id), "falhou", "sem_confirmacao");
    expect(fonte.semConfirmacaoNoPedido()).toBe(false);
    // O "Pagar" seguinte passa pela porta, acha o Pix guardado sem confirmação e marca o pedido (nunca "nada foi cobrado").
    const b = await fonte.pagarComPix(novoPedido(), 2500);
    expect(b.id).not.toBe(a.id);
    expect(fonte.semConfirmacaoNoPedido()).toBe(true);
  });

  it("paga e devolvida (a reserva acabou e a loja fechou): 'Fazer outro pedido' com o mesmo carrinho gera outra", async () => {
    const p = novoPedido();
    const a = await fonte.pagarComPix(p, 2500);
    await devolver(a.id);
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
  const conferir = conferirNoWorker;

  it("volta com a mesma cobrança e o mesmo QR; paga, volta com a senha; vista, esquece", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    expect([...semMarca().values()].map((v) => JSON.parse(v))).toEqual([{ cobrancaId: a.id, modo: "aqui", venceEm: expect.stringMatching(/Z$/) }]);
    const volta = await reiniciar().retomar();
    // O vencimento vem no relógio do aparelho: muda alguns milésimos de uma resposta para a outra.
    expect(volta).toEqual({ modo: "aqui", cobranca: { ...a, venceEm: expect.any(String) } });
    expect(Math.abs(Date.parse((volta as { cobranca: typeof a }).cobranca.venceEm) - Date.parse(a.venceEm))).toBeLessThan(2_000);
    await new ProvedorPixSimulado(db).pagar((await cobrancas())[0]!.txid!);
    await conferir();
    const fim = await reiniciar().retomar();
    expect(fim).toMatchObject({ modo: "aqui", fim: { estado: "pago", senha: expect.stringMatching(/\d/) } });
    // Reiniciou de novo com a senha na tela: continua; o cliente viu: esquece. A previsão em minutos é contada da hora de cada
    // resposta do servidor (arredondada): entre duas leituras o relógio pode virar o minuto e ela cair 1 (29 para 28; falha solta
    // do PR 798, 31/12/2026). Por isso a segunda leitura vem SEMPRE com o servidor 1 minuto à frente (a virada acontece em toda
    // rodada, nunca por sorte): tudo igual, menos a hora e os minutos, que caem no máximo 1.
    const semAHora = (r: typeof fim) => JSON.stringify(r).replace(/"agora":"[^"]*"/, "").replace(/"minutos":\d+/, '"minutos":"?"');
    const minutos = (r: typeof fim) => (r as { fim: { previsao: { minutos: number } } }).fim.previsao.minutos;
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
    try {
      const deNovo = await reiniciar().retomar();
      expect(semAHora(deNovo)).toBe(semAHora(fim));
      expect(minutos(fim)).toBeGreaterThan(1);
      expect(minutos(fim) - minutos(deNovo)).toBeGreaterThanOrEqual(0);
      expect(minutos(fim) - minutos(deNovo)).toBeLessThanOrEqual(1);
      fonte.fimVisto();
      expect(guardados()).toBe(0);
      expect(await reiniciar().retomar()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    expect(await estados()).toEqual(["pago"]);
  });

  it("sem resposta fica guardada; cancelada ou de outro totem, esquece", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "levar");
    rede = "cai antes";
    expect(await erroDe(reiniciar().retomar())).toMatchObject({ codigo: "sem_resposta" });
    expect(guardados()).toBe(1);
    expect(fonte.pendente()).toBe(true);
    rede = "boa";
    await fonte.cancelar(a.id);
    expect(guardados()).toBe(0);
    fonte.mostrada({ id: "2000000000", valorCentavos: 0, venceEm: new Date().toISOString(), qrImagem: null }, "levar");
    expect(await reiniciar().retomar()).toBeNull();
    expect(guardados()).toBe(0);
  });

  it("não conseguiu retomar e o próximo cliente paga: a de antes acaba primeiro; se já está paga sem confirmar, ele espera", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "levar");
    reiniciar();
    const b = await fonte.pagarComPix(novoPedido(), 2500);
    expect(await estados()).toEqual(["falhou", "aguardando"]);
    fonte.mostrada(b, "levar");
    reiniciar();
    await new ProvedorPixSimulado(db).pagar((await cobrancas()).at(-1)!.txid!);
    const p = novoPedido();
    const espera = await erroDe(fonte.pagarComPix(p, 2500));
    expect(espera).toBeInstanceOf(EsperandoACobrancaDeAntes);
    // Quem lê pode ser outro cliente: nada de "o seu Pix já foi pago".
    expect(espera!.message).toBe("O totem está conferindo o pagamento de um pedido anterior. Espere um instante ou peça no caixa.");
    expect(await estados()).toEqual(["falhou", "aguardando"]);
    await conferir();
    // Confirmada: o Pagar mostra a senha dela e NÃO gera outra; só depois de vista o pedido novo paga.
    for (let i = 0; i < 2; i++) expect(await erroDe(fonte.pagarComPix(p, 2500))).toMatchObject({ modo: "levar", fim: { estado: "pago", senha: expect.stringMatching(/\d/) } });
    expect(await estados()).toEqual(["falhou", "pago"]);
    fonte.fimVisto();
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
    fonte.mostrada(b, "levar");
    // A que está na tela não é cancelada ao voltar.
    expect(await fonte.retomar()).toMatchObject({ cobranca: { id: b.id } });
    expect((await estados()).at(-1)).toBe("aguardando");
  });

  it("no descanso, ou depois de reiniciar: cancela sozinho, sem esperar o próximo cliente", async () => {
    await perdido();
    expect(guardados()).toBe(1);
    expect(await reiniciar().retomar()).toBeNull();
    expect(await estados()).toEqual(["falhou"]);
    expect(guardados()).toBe(0);
  });

  it("o 'Pagar' nem chegou ao servidor: nada a cancelar, e o próximo paga", async () => {
    // O aparelho novo já perguntou pela última cobrança (H275); sem isso, o Pagar para antes, na pergunta.
    expect(await fonte.retomar()).toBeNull();
    rede = "cai antes";
    expect(await erroDe(fonte.pagarComPix(novoPedido(), 2500))).toMatchObject({ codigo: "sem_resposta" });
    expect(await erroDe(fonte.retomar())).toMatchObject({ codigo: "sem_resposta" });
    expect(guardados()).toBe(1);
    rede = "boa";
    await fonte.pagarComPix(novoPedido(), 2500);
    expect(await estados()).toEqual(["aguardando"]);
  });
});

/**
 * O totem recarrega em cada instante do pagamento, com a rede falhando 1, 2 ou 5 vezes, e alguém vai direto ao Pagar, tocando
 * até conseguir. Vale sempre: no máximo uma cobrança aberta, e nenhuma aberta enquanto há uma paga que ninguém viu.
 */
describe("recarregar em qualquer instante, com a rede falhando", () => {
  type Instante = { nome: string; ate: () => Promise<void>; final: string[]; fim: "pago" | "devolvido" | null };
  const abrirPix = async () => {
    const c = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(c, "levar");
    return c.id;
  };
  const pagarNoBanco = async () => new ProvedorPixSimulado(db).pagar((await cobrancas()).at(-1)!.txid!);
  const INSTANTES: Instante[] = [
    { nome: "gerando o Pix (sem resposta)", ate: async () => ((rede = "o pagar se perde"), void (await erroDe(fonte.pagarComPix(novoPedido(), 2500)))), final: ["falhou", "aguardando"], fim: null },
    { nome: "gerou, e a tela ainda não mostrou", ate: async () => void (await fonte.pagarComPix(novoPedido(), 2500)), final: ["falhou", "aguardando"], fim: null },
    { nome: "Pix na tela, sem pagar", ate: async () => void (await abrirPix()), final: ["falhou", "aguardando"], fim: null },
    { nome: "cancelando (sem resposta)", ate: async () => { const id = await abrirPix(); rede = "resposta se perde"; await erroDe(fonte.cancelar(id)); }, final: ["falhou", "aguardando"], fim: null },
    { nome: "pago no banco, sem confirmar", ate: async () => { await abrirPix(); await pagarNoBanco(); }, final: ["pago", "aguardando"], fim: "pago" },
    { nome: "pago e confirmado", ate: async () => { await abrirPix(); await pagarNoBanco(); await conferirNoWorker(); }, final: ["pago", "aguardando"], fim: "pago" },
    { nome: "pago e devolvido", ate: async () => devolver(await abrirPix()), final: [expect.stringMatching(/^estorn/) as unknown as string, "aguardando"], fim: "devolvido" },
  ];

  it.each(INSTANTES.flatMap((i) => (["cai antes", "resposta se perde"] as const).flatMap((como) => [1, 2, 5].map((n) => ({ ...i, como, n })))))("$nome; $n falhas ($como)", async ({ ate, final, fim, como, n }) => {
    await ate();
    rede = "boa";
    reiniciar();
    comoFalha = como;
    falhas = n;
    const p = novoPedido();
    let visto: string | null = null;
    let gerou = false;
    for (let toque = 0; toque < 25 && !gerou; toque++) {
      // A confirmação do pago só chega depois que o cliente já tentou bastante.
      if (toque === 12) await conferirNoWorker();
      const e = await erroDe(fonte.pagarComPix(p, 2500));
      if (e instanceof FimDaCobrancaDeAntes) {
        visto = e.fim.estado;
        fonte.fimVisto();
      } else if (!e) gerou = true;
      const agora = await estados();
      const abertas = agora.filter((x) => x === "aguardando" || x === "criando").length;
      expect(abertas, `toque ${toque}: ${agora.join(", ")}`).toBeLessThanOrEqual(1);
      if (fim && visto === null) expect(agora, "gerou outra com a de antes sem fim visto").toHaveLength(1);
    }
    expect(gerou).toBe(true);
    expect(visto).toBe(fim);
    expect(await estados()).toEqual(final);
  });
});

/** O relógio do aparelho errado não some com a senha, não gera outro Pix e não estraga a contagem (parecer 5c). */
describe("o relógio do aparelho está errado", () => {
  afterEach(() => void vi.useRealTimers());
  const HORA = 60 * 60_000;
  const RELOGIOS = [
    ["1 h adiantado", HORA],
    ["1 dia adiantado", 24 * HORA],
    ["1 h atrasado", -HORA],
    ["1 dia atrasado", -24 * HORA],
  ] as const;
  const ligar = (erro: number) => reiniciar(() => Date.now() + erro);
  const abrirPix = async () => {
    const c = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(c, "levar");
    return c;
  };
  const pagarEConfirmar = async () => {
    await new ProvedorPixSimulado(db).pagar((await cobrancas()).at(-1)!.txid!);
    await conferirNoWorker();
  };
  /** O servidor (e só ele) está `ms` à frente: o tempo passou de verdade, com o relógio do aparelho no erro dele. */
  const passarNoServidor = (ms: number) => vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + ms });

  it.each(RELOGIOS)("%s: pago agora, reinicia: a senha aparece, e o Pagar não gera outro", async (_nome, erro) => {
    ligar(erro);
    await abrirPix();
    await pagarEConfirmar();
    ligar(erro);
    expect(await erroDe(fonte.pagarComPix(novoPedido(), 2500))).toMatchObject({ antiga: false, fim: { estado: "pago" } });
    expect(await fonte.retomar()).toMatchObject({ fim: { estado: "pago", senha: expect.stringMatching(/\d/) } });
    expect(await estados()).toEqual(["pago"]);
  });

  it.each(RELOGIOS)("%s: devolvido agora, reinicia: a devolução aparece, e o Pagar não gera outro", async (_nome, erro) => {
    ligar(erro);
    await devolver((await abrirPix()).id);
    ligar(erro);
    expect(await erroDe(fonte.pagarComPix(novoPedido(), 2500))).toMatchObject({ antiga: false, fim: { estado: "devolvido" } });
    expect(await fonte.retomar()).toMatchObject({ fim: { estado: "devolvido" } });
    expect(await cobrancas()).toHaveLength(1);
  });

  it.each(RELOGIOS)("%s: o Pix mostra 15 minutos, também depois de reiniciar, e a previsão não muda", async (_nome, erro) => {
    ligar(erro);
    const falta = (venceEm: string) => (Date.parse(venceEm) - (Date.now() + erro)) / 60_000;
    const certa = (await reiniciar().revisar(novoPedido())).previsao.minutos;
    ligar(erro);
    expect(Math.abs((await fonte.revisar(novoPedido())).previsao.minutos - certa)).toBeLessThanOrEqual(1);
    const c = await abrirPix();
    expect(falta(c.venceEm)).toBeGreaterThan(14.8);
    expect(falta(c.venceEm)).toBeLessThanOrEqual(15.05);
    const volta = (await ligar(erro).retomar()) as { cobranca: typeof c };
    expect(falta(volta.cobranca.venceEm)).toBeGreaterThan(14.7);
    expect(falta(volta.cobranca.venceEm)).toBeLessThanOrEqual(15.05);
  });

  it.each([["certo", 0] as const, ...RELOGIOS])("relógio %s, e passou mesmo do prazo no servidor: não mostra no descanso, mas avisa antes de gerar outra", async (_nome, erro) => {
    ligar(erro);
    await abrirPix();
    await pagarEConfirmar();
    passarNoServidor(31 * 60_000);
    ligar(erro);
    expect(await fonte.retomar()).toBeNull();
    // Não some do aparelho, e não fica perguntando à toa.
    expect(guardados()).toBe(1);
    expect(fonte.pendente()).toBe(false);
    const p = novoPedido();
    for (let i = 0; i < 2; i++) expect(await erroDe(fonte.pagarComPix(p, 2500))).toMatchObject({ antiga: true, fim: { estado: "pago" } });
    expect(await estados()).toEqual(["pago"]);
    fonte.fimVisto();
    await fonte.pagarComPix(p, 2500);
    expect(await estados()).toEqual(["pago", "aguardando"]);
  });

  it("devolvido e passou do prazo (30 min depois de o Pix vencer): avisa antes de gerar outra", async () => {
    await devolver((await abrirPix()).id);
    passarNoServidor(40 * 60_000);
    expect(await erroDe(reiniciar().pagarComPix(novoPedido(), 2500))).toMatchObject({ antiga: false, fim: { estado: "devolvido" } });
    vi.useRealTimers();
    passarNoServidor(46 * 60_000);
    expect(await erroDe(reiniciar().pagarComPix(novoPedido(), 2500))).toMatchObject({ antiga: true, fim: { estado: "devolvido" } });
    expect(await cobrancas()).toHaveLength(1);
  });
});

/**
 * A conta do app e os pontos do Clube junto com a porta do Pagar (junção com o PR 538): os pontos entram uma vez só, no pedido
 * pago; a conta de um cliente nunca passa para o próximo. (No totem ainda não se GASTA ponto nem se usa desconto: parte 2b.)
 */
describe("a conta do app, os pontos e a porta do Pagar", () => {
  const REGRAS = {
    ligado: true,
    descontoPb: 500,
    todasAsCategorias: true,
    categorias: [] as number[],
    tetoDescontoCentavos: null,
    pontosPorReal: 1,
    pontosValidadeMeses: 12,
    horarios: [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null })),
  };
  let loja: Banco;
  let n = 0;
  beforeAll(async () => {
    loja = await bancoDaLoja(db);
    await salvarRegrasDoClube(db, gerente, REGRAS);
  });
  beforeEach(() => sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_conta:%'`.execute(db));
  afterAll(async () => {
    await salvarRegrasDoClube(db, gerente, { ...REGRAS, ligado: false, pontosPorReal: 0 });
    await loja.destroy();
  });

  /** Uma pessoa com conta e Clube, logada no celular (dados fictícios). */
  async function pessoa(nome: string) {
    const email = `fonte.totem.${sufixo}.${++n}@exemplo.com`;
    const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
    const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `${nome} Teste ${sufixo}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
    if (!r.entrou) throw new Error("não entrou");
    const endereco = { rua: "Rua do Totem", numero: "5", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG", complemento: complementoDeTeste() };
    await entrarNoClube(loja, r.segredo, { cpf: cpfFicticio(), nascimento: "1991-04-12", cep: "36010-010", endereco, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } }, { ip: `198.51.100.${n}` });
    return r.segredo;
  }
  /** "Tenho o app" no totem, conectar no celular e "Sou eu". */
  async function conectar(segredo: string, { souEu = true } = {}) {
    const q = await fonte.qrDaConta();
    const ref = (await sql<{ ref: string }>`SELECT ref FROM totem WHERE id = ${totemId}`.execute(db)).rows[0]!.ref;
    await conectarContaAoTotem(loja, segredo, { codigo: q.endereco.split("#")[1], totemRef: ref }, { ip: "203.0.113.9" });
    return souEu ? fonte.confirmarConta() : fonte.situacaoDaConta(null);
  }
  /** Os pedidos deste totem: estado da cobrança, se tem conta, os pontos gravados e os ganhos de verdade. */
  const pontos = async () =>
    (
      await sql<{ estado: string; com_conta: boolean; gravados: number; ganhos: number }>`
        SELECT lp.estado, o.conta_id IS NOT NULL AS com_conta, o.clube_pontos AS gravados,
          coalesce((SELECT sum(m.pontos) FROM clube_ponto_movimento m WHERE m.loja_pedido_id = o.id AND m.tipo IN ('ganho', 'estorno')), 0)::int AS ganhos
        FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.totem_id = ${totemId} ORDER BY lp.id`.execute(db)
    ).rows.map((x) => [x.estado, x.com_conta, x.gravados, x.ganhos]);
  const pagarNoBanco = async () => new ProvedorPixSimulado(db).pagar((await cobrancas()).at(-1)!.txid!);

  it("trocar a forma, cancelar e recarregar: os pontos entram uma vez só, no pedido pago", async () => {
    await conectar(await pessoa("Ana"));
    const p = novoPedido();
    expect((await fonte.revisar(p)).pontos).toBe(25);
    const a = await fonte.pagarComPix(p, 2500, true);
    fonte.mostrada(a, "aqui");
    await fonte.cancelar(a.id);
    const b = await fonte.pagarComPix(p, 2500, true);
    fonte.mostrada(b, "aqui");
    // Reinicia com o Pix aberto: a conta sai do totem, e o pedido continua sendo dela.
    reiniciar();
    await fonte.desconectarConta("reinicio");
    expect(await fonte.retomar()).toMatchObject({ cobranca: { id: b.id } });
    await pagarNoBanco();
    await Promise.all([conferirNoWorker(), conferirNoWorker()]);
    await conferirNoWorker();
    expect(await fonte.retomar()).toMatchObject({ fim: { estado: "pago" } });
    expect(await pontos()).toEqual([
      ["falhou", true, 25, 0],
      ["pago", true, 25, 25],
    ]);
  });

  it("paga sem ninguém ver, e a mesma conta tenta de novo: a porta vale igual com a conta, sem outro Pix nem outros pontos", async () => {
    const ana = await pessoa("Ana");
    await conectar(ana);
    fonte.mostrada(await fonte.pagarComPix(novoPedido(), 2500, true), "aqui");
    await pagarNoBanco();
    reiniciar();
    await fonte.desconectarConta("reinicio");
    await conectar(ana);
    const p = novoPedido();
    expect(await erroDe(fonte.pagarComPix(p, 2500, true))).toBeInstanceOf(EsperandoACobrancaDeAntes);
    await conferirNoWorker();
    expect(await erroDe(fonte.pagarComPix(p, 2500, true))).toBeInstanceOf(FimDaCobrancaDeAntes);
    expect(await pontos()).toEqual([["pago", true, 25, 25]]);
  });

  it("devolvida: os pontos não ficam", async () => {
    await conectar(await pessoa("Ana"));
    const c = await fonte.pagarComPix(novoPedido(), 2500, true);
    fonte.mostrada(c, "aqui");
    await devolver(c.id);
    expect((await pontos()).map((x) => x[3])).toEqual([0]);
  });

  it("a conta entra ou sai depois de um Pagar sem resposta: a cobrança de antes acaba, e o Pix que fica é o da conta que a tela mostra", async () => {
    const p = novoPedido();
    rede = "o pagar se perde";
    await erroDe(fonte.pagarComPix(p, 2500, false));
    rede = "boa";
    await conectar(await pessoa("Ana"));
    await fonte.pagarComPix(p, 2500, true);
    expect((await pontos()).map((x) => x.slice(0, 3))).toEqual([
      ["falhou", false, 0],
      ["aguardando", true, 25],
    ]);
    await fonte.desconectarConta("sair");
    await fonte.pagarComPix(p, 2500, false);
    expect((await pontos()).map((x) => x.slice(0, 3))).toEqual([
      ["falhou", false, 0],
      ["falhou", true, 25],
      ["aguardando", false, 0],
    ]);
  });

  it("o Pagar da Ana sem resposta, ela sai e outra conta entra com o MESMO carrinho: cada cobrança é de quem a tela mostra", async () => {
    const [ana, bia] = [await pessoa("Ana"), await pessoa("Bia")];
    /** De quem é cada cobrança deste totem. */
    const donos = async () =>
      (
        await sql<{ estado: string; nome: string | null; ganhos: number }>`
          SELECT lp.estado, (SELECT d.nome FROM cliente_dados d WHERE d.conta_id = o.conta_id LIMIT 1) AS nome,
            coalesce((SELECT sum(m.pontos) FROM clube_ponto_movimento m WHERE m.loja_pedido_id = o.id AND m.tipo IN ('ganho', 'estorno')), 0)::int AS ganhos
          FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.totem_id = ${totemId} ORDER BY lp.id`.execute(db)
      ).rows.map((x) => [x.estado, x.nome?.split(" ")[0] ?? null, x.ganhos]);
    const p = novoPedido();
    const pagarSemResposta = async (comConta: boolean) => {
      rede = "o pagar se perde";
      expect(await erroDe(fonte.pagarComPix(p, 2500, comConta))).toMatchObject({ codigo: "sem_resposta" });
      rede = "boa";
    };
    await conectar(ana);
    await pagarSemResposta(true);
    // A mesma Ana sai e volta: outra entrada, outra cobrança.
    await fonte.desconectarConta("sair");
    await conectar(ana);
    await pagarSemResposta(true);
    // Sai, e o próximo paga sem conta.
    await fonte.desconectarConta("sair");
    await pagarSemResposta(false);
    // A Bia entra e paga de verdade.
    await conectar(bia);
    await fonte.pagarComPix(p, 2500, true);
    await pagarNoBanco();
    await conferirNoWorker();
    expect(await donos()).toEqual([
      ["falhou", "Ana", 0],
      ["falhou", "Ana", 0],
      ["falhou", null, 0],
      ["pago", "Bia", 25],
    ]);
    // Nada de quem é no aparelho.
    expect(JSON.stringify([...aparelho])).not.toMatch(/Ana|Bia/);
  });

  /** Uma pessoa com 100 pontos (gravados direto, como presente: só dá para um prêmio), já conectada neste totem. */
  async function comCemPontos(nome: string) {
    const segredo = await pessoa(nome);
    const contaId = (await contaDaSessao(loja, segredo))!.contaId;
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
        VALUES (${contaId}, 'presente', 100, now() + interval '30 days', 'sentimos_falta', ${`membro:${contaId}${++n}`.slice(0, 17)}, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`.execute(trx);
    });
    await conectar(segredo);
    const saldo = async () => (await sql<{ s: number }>`SELECT coalesce(sum(pontos), 0)::int AS s FROM clube_ponto_movimento WHERE conta_id = ${contaId}`.execute(db)).rows[0]!.s;
    return { segredo, saldo };
  }
  const comPremio = (quantidade = 1): PedidoDoTotem => {
    const p = novoPedido();
    return { ...p, itens: [{ ...p.itens[0]!, quantidade }], premios: [premio] };
  };
  /** "Confirmar no celular": o totem mostra os 2 números, e a pessoa os digita no celular dela. */
  async function confirmado(segredo: string, p: PedidoDoTotem): Promise<PedidoDoTotem> {
    const c = await fonte.pedirConfirmacao(p);
    await autorizarNoCelular(loja, segredo, { ref: (await confirmacaoDoTotemNoCelular(loja, segredo))!.ref, digitos: c.digitos });
    return { ...p, autorizacaoId: c.autorizacaoId };
  }

  it("ponto gasto: o Pagar sem resposta repetido gasta uma vez; cancelado, vencido ou recarregado, o ponto volta uma vez", async () => {
    const ana = await comCemPontos("Ana");
    // Sem resposta, e repetido: a mesma cobrança, o ponto sai uma vez.
    const p = await confirmado(ana.segredo, comPremio());
    rede = "o pagar se perde";
    await erroDe(fonte.pagarComPix(p, 2375, true));
    rede = "boa";
    const a = await fonte.pagarComPix(p, 2375, true);
    expect(await estados()).toEqual(["aguardando"]);
    expect(await ana.saldo()).toBe(0);
    await fonte.cancelar(a.id);
    await fonte.cancelar(a.id);
    expect(await ana.saldo()).toBe(100);
    // A confirmação do celular é de uso único: o mesmo pedido não gera outra cobrança com ela.
    expect(await erroDe(fonte.pagarComPix(p, 2375, true))).toMatchObject({ status: 409, message: expect.stringContaining("Confirmar no celular") });
    expect(await estados()).toEqual(["falhou"]);
    // Confirmado de novo; o Pix vence (o worker passa duas vezes).
    const q = await confirmado(ana.segredo, comPremio());
    await fonte.pagarComPix(q, 2375, true);
    expect(await ana.saldo()).toBe(0);
    const VENCIDO = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: 10_000 } };
    for (let i = 0; i < 2; i++) await conferirPagamentosOnline(worker, new ProvedorPixSimulado(worker), VENCIDO);
    expect(await ana.saldo()).toBe(100);
    // Sem resposta, e o totem recarrega: a cobrança que ninguém viu é cancelada.
    const r = await confirmado(ana.segredo, comPremio());
    rede = "o pagar se perde";
    await erroDe(fonte.pagarComPix(r, 2375, true));
    rede = "boa";
    expect(await ana.saldo()).toBe(0);
    await reiniciar().retomar();
    expect(await ana.saldo()).toBe(100);
    // Pago: gasto uma vez, com o ganho do que pagou.
    const f = await confirmado(ana.segredo, comPremio());
    await fonte.pagarComPix(f, 2375, true);
    await pagarNoBanco();
    await Promise.all([conferirNoWorker(), conferirNoWorker()]);
    expect(await estados()).toEqual(["falhou", "expirado", "falhou", "pago"]);
    expect(await ana.saldo()).toBe(23);
  });

  it("ponto gasto num Pagar sem resposta, e a pessoa muda o pedido: a cobrança que ninguém viu acaba, e o ponto dá para o prêmio de novo", async () => {
    const ana = await comCemPontos("Ana");
    const p = await confirmado(ana.segredo, comPremio());
    rede = "o pagar se perde";
    await erroDe(fonte.pagarComPix(p, 2375, true));
    rede = "boa";
    // O MESMO pedido revisado de novo não mexe nela: o Pagar repetido devolve a mesma cobrança.
    await fonte.revisar(p);
    expect(await estados()).toEqual(["aguardando"]);
    const outro = comPremio(2);
    expect((await fonte.revisar(outro)).beneficios!.saldo).toBe(100);
    expect(await estados()).toEqual(["falhou"]);
    const q = await confirmado(ana.segredo, outro);
    await fonte.pagarComPix(q, 4750, true);
    expect(await estados()).toEqual(["falhou", "aguardando"]);
    expect(await ana.saldo()).toBe(0);
  });

  it("o Pagar SEM conta que ficou sem resposta não segura ponto: revisar outro pedido não gasta chamada com ele", async () => {
    rede = "o pagar se perde";
    await erroDe(fonte.pagarComPix(novoPedido(), 2500, false));
    rede = "boa";
    await fonte.revisar({ ...novoPedido(), modo: "levar" });
    expect(await estados()).toEqual(["aguardando"]);
  });

  it("com o Pagar ainda no caminho, revisar outro pedido não mexe na cobrança dele", async () => {
    const ana = await comCemPontos("Ana");
    const p = await confirmado(ana.segredo, comPremio());
    let soltar = () => {};
    segurarOPagar = new Promise<void>((ok) => (soltar = ok));
    const pagando = fonte.pagarComPix(p, 2375, true);
    await expect.poll(estados).toEqual(["aguardando"]);
    await fonte.revisar(comPremio(2));
    expect(await estados()).toEqual(["aguardando"]);
    soltar();
    segurarOPagar = null;
    await pagando;
    expect(await estados()).toEqual(["aguardando"]);
  });

  it("com a mesma conta, sem ninguém entrar nem sair, a chave não muda: o Pagar repetido devolve a mesma cobrança", async () => {
    await conectar(await pessoa("Ana"));
    const p = novoPedido();
    rede = "o pagar se perde";
    await erroDe(fonte.pagarComPix(p, 2500, true));
    rede = "boa";
    await fonte.situacaoDaConta(null);
    await fonte.revisar(p);
    const c = await fonte.pagarComPix(p, 2500, true);
    expect((await fonte.pagarComPix(p, 2500, true)).id).toBe(c.id);
    expect(await estados()).toEqual(["aguardando"]);
  });

  it.each([1, 2, 5])("o 'sair' da conta falha %i vez(es): o próximo cliente nunca vê nem paga com a conta do anterior", async (vezes) => {
    await conectar(await pessoa("Ana"));
    falhas = vezes;
    comoFalha = "cai antes";
    await erroDe(fonte.desconectarConta("inatividade"));
    const vistos: unknown[] = [];
    let pagou = false;
    for (let i = 0; i < 12 && !pagou; i++) {
      const s = await fonte.situacaoDaConta(null).catch(() => null);
      if (s) vistos.push(s);
      const r = await fonte.revisar(novoPedido()).catch(() => null);
      if (r) vistos.push(r.pontos);
      pagou = (await erroDe(fonte.pagarComPix(novoPedido(), 2500, false))) === null;
    }
    expect(pagou).toBe(true);
    expect(JSON.stringify(vistos)).not.toMatch(/Ana|conectado|confirmar|25/);
    expect((await pontos()).map((x) => x.slice(0, 3))).toEqual([["aguardando", false, 0]]);
  });

  it("reiniciou com 'Você é Ana?' na tela e a rede falhando: o próximo pede o QR dele e só a conta dele aparece", async () => {
    await conectar(await pessoa("Ana"), { souEu: false });
    reiniciar();
    falhas = 1;
    comoFalha = "cai antes";
    await erroDe(fonte.desconectarConta("reinicio"));
    expect(await conectar(await pessoa("Bia"), { souEu: false })).toEqual({ estado: "confirmar", primeiroNome: "Bia" });
    expect(await fonte.confirmarConta()).toMatchObject({ estado: "conectado", conta: { primeiroNome: "Bia" } });
  });

  it("'Não sou eu' e outro QR na mesma hora: o sair atrasado não derruba o QR novo", async () => {
    await conectar(await pessoa("Ana"), { souEu: false });
    const saindo = fonte.desconectarConta("nao_sou_eu");
    const q = await fonte.qrDaConta();
    await saindo;
    expect(await fonte.situacaoDaConta(q.codigoId)).toMatchObject({ estado: "aguardando" });
  });
});

/**
 * O modo quiosque apagou o armazenamento do navegador (lista "Para o T3a, da faxina", item 1; H275 a H279): o totem pergunta ao
 * servidor pela última cobrança DELE e retoma o Pix aberto ou a senha de quem pagou. Nunca gera Pix, nunca muda o valor, nada da
 * pessoa. O cookie do pareamento continua (apagado junto, o totem fica "fora do ar": H278, testes das rotas).
 */
describe("o armazenamento do aparelho foi apagado (a última cobrança vem do servidor)", () => {
  /** O quiosque reinicia e apaga tudo o que a página guardou (o cookie do pareamento fica). */
  const apagarEReiniciar = () => {
    aparelho = new Map();
    return reiniciar();
  };
  /** O que a rota responde, direto. */
  const ultimaNoServidor = async (comCookie: string | null = cookie) =>
    ultimaCobranca(new Request(`${BASE}/api/totem/ultima`, { headers: { host: "totem.local", ...(comCookie ? { cookie: comCookie } : {}), "x-forwarded-for": "10.77.0.9" } }));

  it("no meio do Pix: volta a mesma cobrança, com o mesmo valor e o mesmo QR, sem gerar outra", async () => {
    const pedido = novoPedido();
    const revisado = (await fonte.revisar(pedido)).totalCentavos;
    const a = await fonte.pagarComPix({ ...pedido, modo: "levar" }, revisado);
    fonte.mostrada(a, "levar");
    const f = apagarEReiniciar();
    expect(f.pendente()).toBe(true);
    const volta = await f.retomar();
    expect(volta).toEqual({ modo: "levar", cobranca: { ...a, venceEm: expect.any(String) } });
    expect((volta as { cobranca: typeof a }).cobranca.valorCentavos).toBe(revisado);
    expect(await estados()).toEqual(["aguardando"]);
    // Ficou guardada de novo: o próximo reinício (sem apagar) não precisa perguntar ao servidor.
    expect(guardados()).toBe(1);
    const chamadas: string[] = [];
    const contar: typeof fetch = (c, o) => (chamadas.push(String(c)), buscar(c, o));
    expect(await criarFonteDoServidor({ buscar: contar, gaveta }).retomar()).toMatchObject({ cobranca: { id: a.id } });
    expect(chamadas.some((c) => c.includes("/ultima"))).toBe(false);
  });

  it("apagado no meio do Pix e o próximo cliente vai ao Pagar: a de antes acaba primeiro (uma aberta só)", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    const f = apagarEReiniciar();
    const b = await f.pagarComPix(novoPedido(), 2500);
    expect(b.id).not.toBe(a.id);
    expect(await estados()).toEqual(["falhou", "aguardando"]);
  });

  it("depois do pagamento: volta com a senha; vista, não volta no reinício seguinte", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    await new ProvedorPixSimulado(db).pagar((await cobrancas())[0]!.txid!);
    await conferirNoWorker();
    const f = apagarEReiniciar();
    expect(await f.retomar()).toMatchObject({ modo: "aqui", fim: { estado: "pago", senha: expect.stringMatching(/\d/) } });
    f.fimVisto();
    expect(await reiniciar().retomar()).toBeNull();
    expect(fonte.pendente()).toBe(false);
    // Pago e sem a senha vista, o Pagar seguinte mostra o fim em vez de gerar outro Pix (a porta única de sempre).
    const g = apagarEReiniciar();
    expect(await erroDe(g.pagarComPix(novoPedido(), 2500))).toBeInstanceOf(FimDaCobrancaDeAntes);
    expect(await estados()).toEqual(["pago"]);
  });

  it("paga, mas devolvida (a reserva acabou): volta a devolução, não a senha", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    await devolver(a.id);
    expect(await apagarEReiniciar().retomar()).toMatchObject({ modo: "aqui", fim: { estado: "devolvido" } });
  });

  it("paga há mais de 30 minutos, cancelada, ou com outra cobrança depois: nada volta", async () => {
    await fonte.pagarComPix(novoPedido(), 2500);
    await new ProvedorPixSimulado(db).pagar((await cobrancas())[0]!.txid!);
    await conferirNoWorker();
    // A hora do servidor adiantada 31 minutos (a do banco, que grava o pagamento, não muda).
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 31 * 60_000 });
    try {
      // O servidor nem manda (senão o próximo Pagar avisaria "procure o caixa" por uma senha que já passou).
      expect(await (await ultimaNoServidor()).json()).toMatchObject({ cobrancaId: null });
      const f = apagarEReiniciar();
      expect(await f.retomar()).toBeNull();
      expect(f.pendente()).toBe(false);
      await f.pagarComPix(novoPedido(), 2500);
      expect(await estados()).toEqual(["pago", "aguardando"]);
      await f.cancelar((await cobrancas()).at(-1)!.id.toString());
    } finally {
      vi.useRealTimers();
    }
    // Outra cobrança depois (mesmo cancelada): o totem já seguiu para outro cliente; a senha de antes não volta (H276).
    expect(await apagarEReiniciar().retomar()).toBeNull();
    expect(await (await ultimaNoServidor()).json()).toMatchObject({ cobrancaId: null });
  });

  it("de outro totem não aparece; sem cookie ou com token inventado, recusa (401); a resposta não tem nada da pessoa", async () => {
    const a = await fonte.pagarComPix({ ...novoPedido(), nome: "Ana Teste" }, 2500);
    const r = await ultimaNoServidor();
    expect(r.status).toBe(200);
    const corpo = (await r.json()) as Record<string, unknown>;
    expect(Object.keys(corpo).sort()).toEqual(["agora", "bloqueio", "cobrancaId", "forma", "modo", "venceEm"]);
    expect(corpo).toMatchObject({ cobrancaId: Number(a.id), modo: "aqui" });
    expect(JSON.stringify(corpo)).not.toMatch(/Ana|2500|25,00/);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await ultimaNoServidor(null)).status).toBe(401);
    expect((await ultimaNoServidor("__Host-erp_totem=inventado-123")).status).toBe(401);
    // Outro totem, pareado agora, sem cobrança: a do primeiro não aparece para ele.
    const c = await cadastrarTotem(db, gerente, { nome: `Totem vizinho ${randomUUID().slice(0, 8)}` });
    const p = await api.parear(new Request(`${BASE}/api/totem/parear`, { method: "POST", body: JSON.stringify({ codigo: c.codigo }), headers: { host: "totem.local", origin: BASE, "x-forwarded-for": "10.77.0.2" } }));
    const outro = p.headers.get("set-cookie")!.split(";")[0]!;
    expect(await (await ultimaNoServidor(outro)).json()).toMatchObject({ cobrancaId: null, modo: null, venceEm: null });
  });

  it("B1: apagado, abriu SEM rede e recarregou sem apagar: pergunta de novo, e o Pagar não deixa duas abertas", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    rede = "cai antes";
    const f = apagarEReiniciar();
    expect(await erroDe(f.retomar())).toMatchObject({ codigo: "sem_resposta" });
    // A pergunta não teve resposta: a marca não foi gravada.
    expect(aparelho.has("erp_totem_aparelho")).toBe(false);
    const g = reiniciar();
    expect(g.pendente()).toBe(true);
    rede = "boa";
    await g.pagarComPix(novoPedido(), 2500);
    expect(await estados()).toEqual(["falhou", "aguardando"]);
    expect(aparelho.get("erp_totem_aparelho")).toBe("1");
  });

  it("B1: apagado, sem rede, recarregado sem apagar e a rede volta: o Pix de antes volta à tela", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "levar");
    rede = "cai antes";
    expect(await erroDe(apagarEReiniciar().retomar())).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
    expect(await reiniciar().retomar()).toMatchObject({ modo: "aqui", cobranca: { id: a.id } });
    expect(await estados()).toEqual(["aguardando"]);
  });

  it("L1: uma aberta mais antiga e uma encerrada mais nova: volta a aberta", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    // Outra cobrança do mesmo totem, direto pela rota (sem a porta da tela), cancelada logo depois: a mais nova, encerrada.
    const corpo = JSON.stringify({ modo: "levar", itens: [{ produtoId: prato, quantidade: 1 }], chave: `totem-${randomUUID()}`, totalVistoCentavos: 2500 });
    const b = (await (await api.pagar(new Request(`${BASE}/api/totem/pagar`, { method: "POST", body: corpo, headers: { host: "totem.local", origin: BASE, cookie, "x-forwarded-for": "10.77.0.1" } }))).json()) as { cobrancaId: number };
    await api.cancelar(new Request(`${BASE}/api/totem/pagamento/${b.cobrancaId}/cancelar`, { method: "POST", body: "{}", headers: { host: "totem.local", origin: BASE, cookie, "x-forwarded-for": "10.77.0.1" } }), String(b.cobrancaId));
    expect(await estados()).toEqual(["aguardando", "falhou"]);
    expect(await (await ultimaNoServidor()).json()).toMatchObject({ cobrancaId: Number(a.id) });
    expect(await apagarEReiniciar().retomar()).toMatchObject({ cobranca: { id: a.id } });
  });

  it("L2: a resposta da última chega depois de o Pagar começar: o Pagar vale, e a resposta não guarda outra cobrança", async () => {
    let soltar!: () => void;
    segurarAUltima = new Promise((ok) => (soltar = ok));
    const f = apagarEReiniciar();
    // A retomada de quem já está montando um pedido (só a tela: não mexe no Pagar sem resposta).
    const retomada = f.retomar({ soNaTela: true });
    // A pergunta da retomada está segura; o Pagar pergunta de novo (resposta: nenhuma) e gera o Pix, com a resposta perdida.
    rede = "o pagar se perde";
    expect(await erroDe(f.pagarComPix(novoPedido(), 2500))).toMatchObject({ codigo: "sem_resposta" });
    rede = "boa";
    expect(await estados()).toEqual(["aguardando"]);
    // Só a chave do Pagar sem resposta está guardada.
    expect([...semMarca().keys()]).toEqual(["erp_totem_pagando"]);
    soltar();
    // A resposta atrasada (que agora vê a cobrança aberta) não guardou cobrança nenhuma: o Pagar sem resposta vale mais.
    expect(await retomada).toBeNull();
    expect([...semMarca().keys()]).toEqual(["erp_totem_pagando"]);
  });

  it("L3: totem revogado: a última cobrança é recusada (401)", async () => {
    await fonte.pagarComPix(novoPedido(), 2500);
    await revogarTotem(db, gerente, totemId);
    expect((await ultimaNoServidor()).status).toBe(401);
    expect(await erroDe(apagarEReiniciar().retomar())).toMatchObject({ status: 401 });
  });

  it("L4: no domínio, o número de um totem com o token de outro: nada (o token vale também na busca)", async () => {
    await fonte.pagarComPix(novoPedido(), 2500);
    const meu = { id: totemId, unidadeId: gerente.unidadeId!, nome: "x", tokenResumo: hashToken(cookie.split("=")[1]!) };
    expect(await ultimaCobrancaDoTotem(totemDb, meu)).toMatchObject({ cobrancaId: expect.any(Number) });
    expect(await ultimaCobrancaDoTotem(totemDb, { ...meu, tokenResumo: hashToken("token-de-outro-totem-123456") })).toEqual({ cobrancaId: null, modo: null, venceEm: null, forma: null, bloqueio: null });
  });

  it("L5: o Pix pago depois de vencer (vira devolução) não volta à tela", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    // O worker encerra o Pix vencido; o aviso do provedor chega com o pagamento 16 minutos depois (o Pix vale 15): o motor devolve.
    // (O banco simulado recusa pagar depois de vencer; o aviso vai direto ao motor, como o provedor de verdade o mandaria.)
    await conferirPagamentosOnline(worker, new ProvedorPixSimulado(worker), { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: 10_000 } });
    expect(await estados()).toEqual(["expirado"]);
    const txid = (await cobrancas())[0]!.txid!;
    await db.transaction().execute((trx) =>
      tratarPagamentoOnlineNaTrx(trx, Number(a.id), { idPagamento: `PAGTARDE${randomUUID().replace(/-/g, "").slice(0, 20)}`, txid, valorCentavos: 2500, pagoEm: new Date(Date.now() + 16 * 60_000) }),
    );
    expect((await estados())[0]).toMatch(/^estorno/);
    expect(await (await ultimaNoServidor()).json()).toMatchObject({ cobrancaId: null });
    expect(await apagarEReiniciar().retomar()).toBeNull();
  });

  it("sem cookie, do mesmo IP: a cota é a mesma das outras rotas de quem não é totem (limitarSemTotem), e depois 429 sem o banco", async () => {
    const semCookie = (ip: string) => ultimaCobranca(new Request(`${BASE}/api/totem/ultima`, { headers: { host: "totem.local", "x-forwarded-for": ip } }));
    const status: number[] = [];
    for (let i = 0; i < api.LIMITES.semTotem.porChave + 3; i++) status.push((await semCookie("10.91.0.1")).status);
    expect(status.filter((x) => x === 401)).toHaveLength(api.LIMITES.semTotem.porChave);
    expect(status.slice(-3)).toEqual([429, 429, 429]);
    // A mesma cota: o cardápio sem cookie, do mesmo IP, também já passou do limite.
    expect((await api.cardapio(new Request(`${BASE}/api/totem/cardapio`, { headers: { host: "totem.local", "x-forwarded-for": "10.91.0.1" } }))).status).toBe(429);
    // Sem o banco: a recusa por limite vem antes (com o banco desligado, continua 429, não "fora do ar").
    usarBancoDaUltima(() => null);
    expect((await semCookie("10.91.0.1")).status).toBe(429);
  });

  it("sem resposta do servidor: o Pagar não gera Pix e a retomada tenta de novo", async () => {
    const a = await fonte.pagarComPix(novoPedido(), 2500);
    fonte.mostrada(a, "aqui");
    const f = apagarEReiniciar();
    rede = "cai antes";
    expect(await erroDe(f.pagarComPix(novoPedido(), 2500))).toMatchObject({ codigo: "sem_resposta" });
    expect(await erroDe(f.retomar())).toMatchObject({ codigo: "sem_resposta" });
    expect(f.pendente()).toBe(true);
    expect(await estados()).toEqual(["aguardando"]);
    rede = "boa";
    expect(await f.retomar()).toMatchObject({ cobranca: { id: a.id } });
  });
});
