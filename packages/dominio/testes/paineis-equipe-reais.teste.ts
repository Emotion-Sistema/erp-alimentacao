/**
 * Painéis, PR 2 (E33, decisão 0081): cancelamentos e descontos gravados pelas funções REAIS, contra PostgreSQL real (B1 e B2 da
 * revisão do PR 730). Na loja da semente e no relógio de verdade (as funções gravam a hora delas); cada conferência olha só os
 * pedidos deste arquivo.
 * - B1: o desconto de funcionário grava o nome do funcionário (e, ao trocar, um valor em R$) no motivo; o cancelamento tem
 *   texto livre. Quem não gerencia a equipe (o supervisor) não recebe nenhum texto livre, só o tipo; o gerente recebe.
 * - L2: o desconto de funcionário não tem "quem autorizou" (o banco grava o próprio beneficiado).
 * - B2: o pedido online pago cancelado pela gerência (`cancelarPedidoOnlinePago`) é UM cancelamento "Pedido inteiro
 *   cancelado", com o motivo escrito, e não um cancelamento "Outro motivo" por item.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  aplicarDesconto,
  aplicarDescontoFuncionario,
  cancelarItemEnviado,
  cancelarPedidoOnlinePago,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  enviarRodada,
  lancarItem,
  origemDoNumero,
  pagarPedidoOnline,
  paineisDeVendas,
  ProvedorCartaoSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  tratarAvisoPix,
  type Ator,
  type ListaDeOrigem,
  type PedidoDaOrigem,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let socio: Ator;
let gerente: Ator;
let supervisor: Ator;
let atendente: Ator;
let caixa: Ator;
let cat: number;
let tipo: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const ch = () => `teste-paineis-reais-${s}-${++n}`;
const sup = { login: `pr.sup.${s}`, senha: SENHA_DE_TESTE };
const ana = { login: `pr.ana.${s}`, senha: SENHA_DE_TESTE };
const NOME_DA_ANA = `Ana Painéis ${s}`;
const NOME_DO_SUP = `Sup Painéis ${s}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: NOME_DO_SUP, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: NOME_DA_ANA, login: ana.login, senha: SENHA_DE_TESTE, cargo: "atendente" });
  const login = `pr.cx.${s}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa Painéis ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const terminalId = (await criarTerminal(db, gerente, { nome: `Painéis ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  cat = (await salvarCategoria(db, socio, { nome: `Painéis reais ${s}` })).id;
  tipo = (await salvarTipoDeProducao(db, socio, { nome: `Chapa painéis ${s}`, area: "cozinha" })).id;
});
afterAll(async () => {
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await db.destroy();
});

/** Toda a lista de um número (todas as páginas), no relógio de verdade. */
async function listaInteira(a: Ator, pedido: Partial<PedidoDaOrigem> & Pick<PedidoDaOrigem, "alvo">): Promise<{ primeira: ListaDeOrigem; linhas: ListaDeOrigem["linhas"] }> {
  const primeira = await origemDoNumero(db, a, pedido);
  const linhas = [...primeira.linhas];
  for (let p = 2; p <= primeira.paginas; p++) linhas.push(...(await origemDoNumero(db, a, { ...pedido, pagina: p })).linhas);
  return { primeira, linhas };
}
const doPedido = (linhas: ListaDeOrigem["linhas"], pedidoId: number) => linhas.filter((l) => "pedidoId" in l && l.pedidoId === pedidoId);

describe("B1 e L2: o texto livre do motivo e quem autorizou", () => {
  let pedidoId: number;
  beforeAll(async () => {
    pedidoId = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (${atendente.unidadeId}, 'balcao', ${atendente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    let rodadaId = 0;
    const itens: number[] = [];
    for (const preco of [4000, 1000]) {
      const p = await salvarProduto(db, socio, { nome: `Prato reais ${s} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
      const r = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
      rodadaId = r.rodadaId;
      itens.push(r.itemId);
    }
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    // Texto livre que cita uma pessoa e um valor. Sem o símbolo "R$" aqui: o cancelamento vai para a auditoria com o motivo, e
    // a guarda da auditoria (guarda-auditoria.ts) não deixa o gerente ver "R$" num registro de pedido_item. O "R$" do B1 vem
    // do motivo que o desconto de funcionário grava (abaixo), que não vai para a auditoria com o texto.
    await cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: itens[1]!, materialServe: false, motivoTipo: "outro", motivo: "Cliente Joana Fictícia pediu, devolver 10 reais", chave: ch() });
    // Um desconto comum (autorizado pelo supervisor) e, depois, o de funcionário, maior: o motivo dele cita o nome da Ana e o
    // valor do anterior em R$.
    await aplicarDesconto(db, caixa, { pedidoId, tipo: "porcento", porcento: 5, motivo: "Casa", autorizacao: sup, chave: ch() });
    await aplicarDescontoFuncionario(db, caixa, { pedidoId, identificacao: ana, chave: ch() });
    // Outro pedido, com um "Desconto em R$": o nome do tipo tem "R$", mas não é valor (CI do PR 742: outro arquivo da rodada
    // lançou esse tipo e a conferência antiga, que proibia qualquer "R$", ficou vermelha).
    const outro = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por) VALUES (${atendente.unidadeId}, 'balcao', ${atendente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    const prato = await salvarProduto(db, socio, { nome: `Prato reais ${s} ${++n}`, categoriaId: cat, precoCentavos: 3000, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const r = await lancarItem(db, atendente, { pedidoId: outro, produtoId: prato.id, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: outro, rodadaId: r.rodadaId });
    await aplicarDesconto(db, caixa, { pedidoId: outro, tipo: "valor", valorCentavos: 300, motivo: "Demorou", autorizacao: sup, chave: ch() });
  });

  it("o motivo gravado pelo desconto de funcionário tem o nome e o valor (a razão do B1)", async () => {
    const m = (await sql<{ motivo: string }>`SELECT motivo FROM pedido_desconto WHERE pedido_id = ${pedidoId} AND tipo = 'funcionario'`.execute(db)).rows[0]!.motivo;
    expect(m).toContain(NOME_DA_ANA);
    expect(m).toMatch(/R\$ /);
  });

  it("supervisor: nenhum texto livre (nem de desconto, nem de cancelamento) e ninguém como quem autorizou", async () => {
    const p = await paineisDeVendas(db, supervisor, {});
    const d = await listaInteira(supervisor, { alvo: "descontos", instante: p.agora });
    const c = await listaInteira(supervisor, { alvo: "cancelamentos", instante: p.agora });
    const meus = [...doPedido(d.linhas, pedidoId), ...doPedido(c.linhas, pedidoId)];
    expect(meus.map((l) => (l.tipo === "desconto" ? [l.tipoDoDesconto, l.motivo, l.pessoa] : l.tipo === "cancelamento" ? [l.motivo, l.texto, l.pessoa] : null))).toEqual([
      ["Desconto em %", "Desconto em %", null],
      ["Desconto de funcionário", "Desconto de funcionário", null],
      ["Outro motivo", null, null],
    ]);
    const tudo = JSON.stringify([p, d, c]);
    for (const proibido of [NOME_DA_ANA, NOME_DO_SUP, "Joana", "10 reais", "maior que o desconto anterior"]) expect(tudo, proibido).not.toContain(proibido);
    // Nenhum valor em R$ (o do motivo do desconto de funcionário). O nome do tipo "Desconto em R$" pode aparecer: é o tipo
    // padronizado, sem valor (outros arquivos da mesma rodada lançam esse tipo).
    expect(tudo).not.toMatch(/R\$\s*\d/);
  });

  it("gerente (equipe): o texto e quem autorizou; o desconto de funcionário fica sem autorização de outra pessoa", async () => {
    const p = await paineisDeVendas(db, gerente, {});
    const d = await listaInteira(gerente, { alvo: "descontos", instante: p.agora });
    const c = await listaInteira(gerente, { alvo: "cancelamentos", instante: p.agora });
    expect(doPedido(d.linhas, pedidoId)).toEqual([
      expect.objectContaining({ tipoDoDesconto: "Desconto em %", motivo: "Casa", pessoa: NOME_DO_SUP }),
      expect.objectContaining({ tipoDoDesconto: "Desconto de funcionário", motivo: expect.stringContaining(NOME_DA_ANA), pessoa: "Sem autorização de outra pessoa" }),
    ]);
    expect(doPedido(c.linhas, pedidoId)).toEqual([expect.objectContaining({ motivo: "Outro motivo", texto: "Cliente Joana Fictícia pediu, devolver 10 reais" })]);
    // A Ana (a beneficiada) nunca aparece como quem autorizou.
    expect(p.descontos!.porPessoa!.some((g) => g.nome === NOME_DA_ANA)).toBe(false);
    expect(p.descontos!.porPessoa!.find((g) => g.nome === "Sem autorização de outra pessoa")).toMatchObject({ pessoaId: null });
  });
});

describe("B2: o pedido online pago cancelado pela gerência é um cancelamento do pedido inteiro", () => {
  it("cancelarPedidoOnlinePago com 2 produtos: 1 cancelamento \"Pedido inteiro cancelado\" (no painel e na lista), com as unidades, o valor e o motivo", async () => {
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100 });
    const pix = new ProvedorPixSimulado(db);
    const cartao = new ProvedorCartaoSimulado(db);
    const carne = (await salvarIngrediente(db, socio, { nome: `Carne painéis ${s}`, unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "10", local: "em_uso", valorCentavos: 1000 }] });
    const prato = await salvarProduto(db, socio, { nome: `Burger painéis ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 10 });
    await salvarFicha(db, socio, { tipo: "produto", produtoId: prato.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
    // Dois produtos (N2 da 2ª revisão do PR 730): o caminho real grava um cancelamento por item; o painel conta um só.
    const suco = await salvarProduto(db, socio, { nome: `Suco painéis ${s}`, categoriaId: cat, precoCentavos: 1200, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    await salvarFicha(db, socio, { tipo: "produto", produtoId: suco.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
    const chaveDoCarrinho = `pr-${randomUUID()}`;
    await pagarPedidoOnline(
      db,
      { chave: chaveDoCarrinho, receber: "retirada", itens: [{ produtoId: prato.id, quantidade: 3 }, { produtoId: suco.id, quantidade: 1 }], cliente: { nome: "Cliente Fictício Painéis", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 8700 },
      { contaId: null },
      pix,
    );
    const x = (
      await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chaveDoCarrinho})`.execute(db)
    ).rows[0]!;
    const { aviso } = await pix.pagar(x.txid);
    expect((await tratarAvisoPix(db, pix, aviso)).resultados).toEqual(["pago"]);
    const antes = await paineisDeVendas(db, gerente, {});
    await cancelarPedidoOnlinePago(db, gerente, { pedidoId: x.pedido, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `cancelar-${randomUUID()}` }, { pix, cartao });
    // O caminho real cancela item por item ("outro") e depois grava o fim: o painel junta os dois num cancelamento só.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item_cancelamento k JOIN pedido_item i ON i.id = k.pedido_item_id JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${x.pedido} AND k.motivo_tipo = 'outro'`.execute(db)).rows[0]!.n).toBe(2);

    const p = await paineisDeVendas(db, gerente, {});
    const todos = await listaInteira(gerente, { alvo: "cancelamentos", instante: p.agora });
    expect(doPedido(todos.linhas, x.pedido)).toEqual([
      expect.objectContaining({ tipo: "cancelamento", motivo: "Pedido inteiro cancelado", texto: "Cliente desistiu pelo telefone", quantidade: 4, valorCentavos: 8700 }),
    ]);
    // No painel: 1 evento a mais (no total e no motivo), com as 4 unidades e o valor; nada a mais em "Outro motivo".
    const doMotivoNo = (q: typeof p, chave: string) => q.cancelamentos!.porMotivo.find((g) => g.chave === chave) ?? { eventos: 0, unidades: 0, centavos: 0 };
    expect(p.cancelamentos!.eventos.atual - antes.cancelamentos!.eventos.atual).toBe(1);
    expect(p.cancelamentos!.unidades.atual - antes.cancelamentos!.unidades.atual).toBe(4);
    expect(p.cancelamentos!.centavos!.atual - antes.cancelamentos!.centavos!.atual).toBe(8700);
    expect(doMotivoNo(p, "pedido_cancelado").eventos - doMotivoNo(antes, "pedido_cancelado").eventos).toBe(1);
    expect(doMotivoNo(p, "outro").eventos - doMotivoNo(antes, "outro").eventos).toBe(0);
    expect(doPedido((await listaInteira(gerente, { alvo: "cancelamentos", motivo: "outro", instante: p.agora })).linhas, x.pedido)).toEqual([]);
    const doMotivo = await listaInteira(gerente, { alvo: "cancelamentos", motivo: "pedido_cancelado", instante: p.agora });
    expect(doPedido(doMotivo.linhas, x.pedido)).toHaveLength(1);
    expect(doMotivo.primeira.soma.eventos).toBe(p.cancelamentos!.porMotivo.find((g) => g.chave === "pedido_cancelado")!.eventos);
    // O supervisor só vê o salão: o pedido da loja online (canal delivery, mesmo para retirar) não aparece para ele.
    const sp = await paineisDeVendas(db, supervisor, {});
    const ds = await listaInteira(supervisor, { alvo: "cancelamentos", instante: sp.agora });
    expect(doPedido(ds.linhas, x.pedido)).toEqual([]);
  });
});
