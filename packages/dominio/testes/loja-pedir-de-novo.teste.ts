/**
 * "Pedir de novo" (E28 parte 2, decisão 0070; RC-08 "Aplicativo do cliente"; RC-09: o servidor decide o que está à venda).
 * Contra PostgreSQL real, só dados fictícios, com a loja no papel restrito dela (`erp_loja`, decisão 0059) e o Pix de
 * SIMULAÇÃO. Cobre: os mesmos itens (escolha e observação) com o preço de AGORA; o que mudou de preço é avisado e o que não
 * está à venda não entra; o carrinho montado assim é recalculado no "Pagar" (o total antigo é recusado); o link errado ou
 * vencido não devolve nada; a conta só pede de novo os próprios pedidos; pelo link de um pedido da conta, a observação só
 * volta para a conta dona (a regra do endereço, decisão 0068); o pedido cancelado depois de pago volta inteiro (H9); e pedir
 * de novo só lê (RC-01: nada de pedido, reserva, ticket ou estoque).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  apagarContaDoCliente,
  cancelarPedidoOnlinePago,
  conferirEstoque,
  contaDaSessao,
  entrarComCodigo,
  enviadorSimulado,
  ErroDeRegra,
  FORA_DO_CARDAPIO,
  marcarAcabou,
  marcarVoltou,
  pagarPedidoOnline,
  pausarVenda,
  pedirCodigoDeEntrada,
  pedirDeNovoDaConta,
  pedirDeNovoNaConta,
  pedirDeNovoPeloLink,
  precoMudou,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarGrupoDeAdicionais,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  simularPagamentoOnline,
  VERSAO_DO_ACEITE,
  type Ator,
  type ItemParaPedirDeNovo,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDoPapel, conferenciaDoWorker, bancoDeTeste, chaveDe, encerrarOsAbertos, prepararDados } from "./apoio";

let db: Banco;
let loja: Banco;
/** O worker (papel erp_worker) na conferência pedida pelo "Simular pagamento" (Portão 3, M2). */
let conferente: Banco;
let gerente: Ator;
let cozinheira: Ator;
let lanche: { id: number; tamanhos: { id: number }[] };
let bacon: number;
let refri: number;
let batata: number;
let bairroId: number;
let pix: ProvedorPixSimulado;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const telefone = () => `329${String(10_000_000 + Math.floor(Math.random() * 89_999_999)).slice(0, 8)}`;
const DURANTE = { ERP_AMBIENTE: "desenvolvimento" } as const;
const ENDERECO = { rua: "Rua do Pedido Anterior", numero: "55", complemento: "Casa 2" };

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  conferente = await bancoDoPapel(db, "erp_worker");
  gerente = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  const cat = (await salvarCategoria(db, gerente, { nome: `Pedir de novo ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa de novo ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  const lata = (await salvarIngrediente(db, gerente, { nome: nome("Lata"), unidadeBase: "un", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, {
    itens: [
      { ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 },
      { ingredienteId: lata, quantidade: "1000", local: "em_uso", valorCentavos: 1000 },
    ],
  });
  const extras = await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Extras"), maximo: 2, itens: [{ nome: "Bacon", precoCentavos: 300, precoDeliveryCentavos: 400, maximoPorItem: 2 }] });
  bacon = extras.itens[0]!.id;
  // Delivery: lanche 1500; tamanho G +700; bacon 400 cada.
  lanche = await salvarProduto(db, gerente, {
    nome: nome("Lanche"),
    categoriaId: cat,
    precoCentavos: 1500,
    tipoProducaoId: chapa,
    tempoPreparoMin: 8,
    tamanhos: [
      { nome: "P", acrescimoCentavos: 0 },
      { nome: "G", acrescimoCentavos: 500, acrescimoDeliveryCentavos: 700 },
    ],
    gruposAdicionais: [extras.id],
  });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: lanche.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  refri = (await salvarProduto(db, gerente, { nome: nome("Refri"), categoriaId: cat, precoCentavos: 600, tipoProducaoId: null })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: refri, receita: { rende: "1", itens: [{ ingredienteId: lata, quantidade: "1" }] } });
  batata = (await salvarProduto(db, gerente, { nome: nome("Batata"), categoriaId: cat, precoCentavos: 1200, tipoProducaoId: chapa, tempoPreparoMin: 5 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: batata, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "10" }] } });
  const v = await salvarBairroDaLojaOnline(db, gerente, { nome: `Bairro de novo ${s}`, taxaCentavos: 500, minutosEntrega: 20 });
  bairroId = v.bairros.find((b) => b.nome === `Bairro de novo ${s}`)!.id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  pix = new ProvedorPixSimulado(loja);
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // Os pedidos deixados esperando o Pix (de propósito) são encerrados como o worker faria: um Pix aberto para sempre
  // ocuparia a volta da conferência de outro arquivo (ela trata no máximo 20 por vez, do mais antigo para o mais novo).
  await encerrarOsAbertos(db, "de-novo");
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await loja.destroy();
  await conferente.destroy();
  await db.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

type Itens = { produtoId: number; quantidade: number; escolha?: object; observacao?: string }[];
const itensDoPedido = (): Itens => [
  { produtoId: lanche.id, quantidade: 2, escolha: { tamanhoId: lanche.tamanhos[1]!.id, adicionais: [{ id: bacon, quantidade: 2 }] }, observacao: "sem cebola" },
  { produtoId: refri, quantidade: 1 },
  { produtoId: batata, quantidade: 3 },
];

/** O "Pagar" pela loja (papel erp_loja), como a tela faz; com `confirmar`, o banco (simulado) confirma. */
async function pagar(o: { receber?: "entrega" | "retirada"; itens?: Itens; contaId?: number | null; segredoDaConta?: string; confirmar?: boolean } = {}) {
  const receber = o.receber ?? "retirada";
  const corpo = {
    chave: chaveDe("de-novo"),
    receber,
    ...(receber === "entrega" ? { bairroId, endereco: ENDERECO } : {}),
    itens: o.itens ?? itensDoPedido(),
    ...(o.contaId ? {} : { cliente: { nome: "Paula Pedido Anterior", telefone: telefone() } }),
  };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: o.contaId ?? null, pagamentoNoAmbiente: true, simulacao: true });
  expect(rev.impedimentos).toEqual([]);
  const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: o.contaId ?? null, segredoDaConta: o.segredoDaConta ?? null }, pix);
  if (o.confirmar !== false) await simularPagamentoOnline(loja, r.acompanhar, pix, null, DURANTE, null, { conferencia: conferenciaDoWorker(conferente, { pix: new ProvedorPixSimulado(conferente) }) });
  const x = (await sql<{ id: number; pedido_id: number }>`SELECT id, pedido_id FROM loja_pedido WHERE chave = loja_chave_resumo(${corpo.chave})`.execute(db)).rows[0]!;
  return { segredo: r.acompanhar, ref: x.id, pedidoId: x.pedido_id, total: rev.totalCentavos };
}

async function novaConta() {
  const e = `de.novo.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email: e }, enviadorSimulado);
  const r = await entrarComCodigo(db, { email: e, codigo: codigoDeTeste, cadastro: { nome: "Rita Cliente", telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { segredo: r.segredo, contaId: (await contaDaSessao(db, r.segredo))!.contaId };
}

/** O que pedir de novo NÃO pode mexer (RC-01): pedidos, reservas, tickets, baixas, movimentos de estoque, links. */
const efeitos = async () =>
  (
    await sql<Record<string, number>>`
      SELECT (SELECT count(*)::int FROM pedido) AS pedidos, (SELECT count(*)::int FROM pedido_item) AS itens,
        (SELECT count(*)::int FROM loja_pedido) AS online, (SELECT count(*)::int FROM loja_pedido_link) AS links,
        (SELECT count(*)::int FROM estoque_reserva) AS reservas, (SELECT count(*)::int FROM producao_ticket) AS tickets,
        (SELECT count(*)::int FROM estoque_movimento) AS movimentos, (SELECT count(*)::int FROM outbox_evento) AS eventos`.execute(db)
  ).rows[0]!;

/** Todas as chaves de um JSON, em qualquer nível. */
function chavesDe(x: unknown, saida = new Set<string>()): Set<string> {
  if (Array.isArray(x)) x.forEach((y) => chavesDe(y, saida));
  else if (x && typeof x === "object")
    for (const [k, y] of Object.entries(x)) {
      saida.add(k);
      chavesDe(y, saida);
    }
  return saida;
}
/**
 * As únicas chaves da resposta (campo novo só de propósito): nada de endereço, nome, telefone, valores do pedido ou ids.
 * `observacao` só para quem pode vê-la (convidado pelo link, ou a conta dona); para quem tem só o link de um pedido da conta,
 * a lista sem ela.
 */
const CHAVES_SEM_OBSERVACAO = [
  "receber", "itens", "situacao", "produtoId", "nome", "quantidade", "escolha", "tamanhoId", "adicionais", "id", "combo", "parteId", "opcaoId",
  "detalhe", "unitarioCentavos", "aviso",
].sort();
const CHAVES_PERMITIDAS = [...CHAVES_SEM_OBSERVACAO, "observacao"].sort();
const foraDaLista = (x: unknown, lista: string[]) => [...chavesDe(x)].sort().filter((k) => !lista.includes(k));

const doCarrinho = (itens: ItemParaPedirDeNovo[]) =>
  itens.flatMap((i) => (i.situacao === "indisponivel" ? [] : [{ produtoId: i.produtoId, quantidade: i.quantidade, ...(i.escolha ? { escolha: i.escolha } : {}), ...(i.observacao ? { observacao: i.observacao } : {}) }]));

describe("pedir de novo pelo link (Meu pedido deste aparelho)", () => {
  it("devolve os mesmos itens (escolha e observação) com o preço de agora; só lê: nada de pedido, reserva, ticket ou estoque", async () => {
    const p = await pagar({ receber: "entrega" });
    const antes = await efeitos();
    const x = (await pedirDeNovoPeloLink(loja, p.segredo))!;
    expect(await efeitos()).toEqual(antes);
    expect(x.receber).toBe("entrega");
    expect(x.itens).toEqual([
      {
        situacao: "igual",
        produtoId: lanche.id,
        nome: expect.stringMatching(/^Lanche /),
        quantidade: 2,
        escolha: { tamanhoId: lanche.tamanhos[1]!.id, adicionais: [{ id: bacon, quantidade: 2 }] },
        observacao: "sem cebola",
        detalhe: expect.arrayContaining(["G"]),
        unitarioCentavos: 1500 + 700 + 2 * 400,
        aviso: null,
      },
      { situacao: "igual", produtoId: refri, nome: expect.stringMatching(/^Refri /), quantidade: 1, detalhe: [], unitarioCentavos: 600, aviso: null },
      { situacao: "igual", produtoId: batata, nome: expect.stringMatching(/^Batata /), quantidade: 3, detalhe: [], unitarioCentavos: 1200, aviso: null },
    ]);
    // Nada de endereço, nome, telefone, valores do pedido anterior, chave do carrinho ou ids internos.
    expect(foraDaLista(x, CHAVES_PERMITIDAS)).toEqual([]);
    const texto = JSON.stringify(x);
    // (O número do pedido não tem campo próprio: a lista de chaves acima já o deixa de fora.)
    for (const proibido of [ENDERECO.rua, ENDERECO.complemento, "Paula", "Pedido Anterior", `"${p.total}"`, `:${p.total}`]) expect(texto, proibido).not.toContain(proibido);
    // Pedir de novo 5 vezes também não mexe em nada.
    for (let i = 0; i < 5; i++) await pedirDeNovoPeloLink(loja, p.segredo);
    expect(await efeitos()).toEqual(antes);
  });

  it("pedido feito COM conta: pelo link, sem sessão ou com OUTRA conta, os itens voltam sem a observação; com a conta dona, com ela", async () => {
    const a = await novaConta();
    const b = await novaConta();
    const p = await pagar({ contaId: a.contaId, segredoDaConta: a.segredo, receber: "entrega" });
    const escolha = { tamanhoId: lanche.tamanhos[1]!.id, adicionais: [{ id: bacon, quantidade: 2 }] };
    // 1. Só o link (outro aparelho, o mesmo celular depois do "Sair"): sem a observação, o resto igual.
    // 2. Logado em OUTRA conta: o mesmo.
    for (const contaId of [undefined, null, b.contaId]) {
      const x = (await pedirDeNovoPeloLink(loja, p.segredo, { contaId }))!;
      expect(x.itens[0]).toEqual({ situacao: "igual", produtoId: lanche.id, nome: expect.stringMatching(/^Lanche /), quantidade: 2, escolha, detalhe: expect.arrayContaining(["G"]), unitarioCentavos: 1500 + 700 + 2 * 400, aviso: null });
      expect(x.itens.map((i) => i.situacao)).toEqual(["igual", "igual", "igual"]);
      // A lista fechada SEM a observação, e o texto dela em lugar nenhum.
      expect(foraDaLista(x, CHAVES_SEM_OBSERVACAO), String(contaId)).toEqual([]);
      expect(JSON.stringify(x)).not.toContain("sem cebola");
    }
    // 3. A conta dona (o cookie dela): com a observação.
    const dona = (await pedirDeNovoPeloLink(loja, p.segredo, { contaId: a.contaId }))!;
    expect(dona.itens[0]).toMatchObject({ produtoId: lanche.id, escolha, observacao: "sem cebola" });
    expect(foraDaLista(dona, CHAVES_PERMITIDAS)).toEqual([]);
    // Pela rota da conta (a dona), a observação continua.
    expect((await pedirDeNovoNaConta(loja, a.segredo, { ref: p.ref })).itens[0]).toMatchObject({ observacao: "sem cebola" });
    // Pedido de convidado: a observação volta para quem tem o link, logado em qualquer conta ou em nenhuma.
    const convidado = await pagar();
    for (const contaId of [null, a.contaId]) expect((await pedirDeNovoPeloLink(loja, convidado.segredo, { contaId }))!.itens[0]).toMatchObject({ observacao: "sem cebola" });
  });

  it("pedido cancelado depois de pago (a equipe cancela o pedido inteiro, por falta): os itens voltam inteiros, na quantidade pedida (H9)", async () => {
    const p = await pagar();
    const r = await cancelarPedidoOnlinePago(db, gerente, { pedidoId: p.pedidoId, motivo: "Acabou o pão do lanche", materialServe: true, chave: `canc-de-novo-${randomUUID()}` }, { pix, cartao: null });
    expect(r.pedidoId).toBe(p.pedidoId);
    // O cancelamento é outro registro: nenhum item ganhou `removido_em` (o filtro do "Pedir de novo" não o tira).
    const itens = (
      await sql<{ removido: boolean; cancelado: number; quantidade: number }>`
        SELECT i.removido_em IS NOT NULL AS removido, i.quantidade,
          (SELECT coalesce(sum(c.quantidade), 0)::int FROM pedido_item_cancelamento c WHERE c.pedido_item_id = i.id) AS cancelado
        FROM pedido_item i JOIN pedido_rodada x ON x.id = i.rodada_id WHERE x.pedido_id = ${p.pedidoId} ORDER BY i.id`.execute(db)
    ).rows;
    expect(itens).toEqual([
      { removido: false, quantidade: 2, cancelado: 2 },
      { removido: false, quantidade: 1, cancelado: 1 },
      { removido: false, quantidade: 3, cancelado: 3 },
    ]);
    const x = (await pedirDeNovoPeloLink(loja, p.segredo))!;
    expect(x.itens.map((i) => [i.situacao, i.quantidade])).toEqual([
      ["igual", 2],
      ["igual", 1],
      ["igual", 3],
    ]);
    expect(x.itens[0]).toMatchObject({ observacao: "sem cebola" });
  });

  it("preço mudou: entra com o preço de AGORA e avisa; o que acabou ou saiu do cardápio não entra; o 'Pagar' recalcula e recusa o total antigo", async () => {
    const p = await pagar();
    // A loja muda o preço do lanche no delivery, o refri acaba e a batata sai do cardápio.
    await salvarProduto(db, gerente, { id: lanche.id, precoDeliveryCentavos: 1800 });
    await marcarAcabou(db, cozinheira, { produtoId: refri });
    await salvarProduto(db, gerente, { id: batata, ativo: false });
    try {
      const x = (await pedirDeNovoPeloLink(loja, p.segredo))!;
      const antes = 1500 + 700 + 800;
      const agora = 1800 + 700 + 800;
      expect(x.itens[0]).toMatchObject({ situacao: "preco_mudou", produtoId: lanche.id, quantidade: 2, unitarioCentavos: agora, aviso: precoMudou(antes, agora) });
      expect(x.itens[0]!.aviso).toBe("O preço mudou: era R$ 30,00, agora é R$ 33,00.");
      expect(x.itens[1]).toEqual({ situacao: "indisponivel", nome: expect.stringMatching(/^Refri /), quantidade: 1, aviso: expect.stringMatching(/acabou/i) });
      // A batata saiu do cardápio: o nome do pedido (a pessoa já o viu), sem o produto nem a escolha.
      expect(x.itens[2]).toEqual({ situacao: "indisponivel", nome: expect.stringMatching(/^Batata /), quantidade: 3, aviso: FORA_DO_CARDAPIO });

      // O carrinho montado pelo "Pedir de novo" passa pela mesma revisão: o preço é o de agora, nunca o antigo.
      const corpo = { chave: chaveDe("de-novo"), receber: "retirada" as const, itens: doCarrinho(x.itens), cliente: { nome: "Paula Pedido Anterior", telefone: telefone() } };
      expect(corpo.itens).toEqual([{ produtoId: lanche.id, quantidade: 2, escolha: { tamanhoId: lanche.tamanhos[1]!.id, adicionais: [{ id: bacon, quantidade: 2 }] }, observacao: "sem cebola" }]);
      const rev = await revisarPedidoOnline(loja, corpo, { pagamentoNoAmbiente: true, simulacao: true });
      expect(rev.totalCentavos).toBe(2 * agora);
      // Quem tentar pagar com o total antigo (o do pedido anterior) é recusado sem gravar nada.
      const antesDoPagar = await efeitos();
      const e = await erroDe(pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: 2 * antes }, { contaId: null }, pix));
      expect(e.codigo).toBe("conflito");
      expect(e.message).toContain("R$ 66,00");
      expect(await efeitos()).toEqual(antesDoPagar);
      // Com o total de agora, o pedido sai com o preço de agora.
      const r = await pagarPedidoOnline(loja, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null }, pix);
      const unit = (
        await sql<{ u: number }>`SELECT i.unitario_centavos AS u FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id
          JOIN loja_pedido o ON o.pedido_id = r.pedido_id WHERE o.chave = loja_chave_resumo(${corpo.chave})`.execute(db)
      ).rows.map((y) => y.u);
      expect(unit).toEqual([agora]);
      expect(r.acompanhar).toMatch(/^[A-Za-z0-9_-]{43}$/);
    } finally {
      await salvarProduto(db, gerente, { id: lanche.id, precoDeliveryCentavos: null });
      await marcarVoltou(db, cozinheira, { produtoId: refri });
      await salvarProduto(db, gerente, { id: batata, ativo: true });
    }
  });

  it("o delivery pausado: o que está fora de venda agora não entra, cada item avisado (o servidor decide)", async () => {
    const p = await pagar({ itens: [{ produtoId: refri, quantidade: 2 }] });
    await pausarVenda(db, gerente, { canal: "delivery", minutos: 30, motivo: "Teste do pedir de novo" });
    try {
      const x = (await pedirDeNovoPeloLink(loja, p.segredo))!;
      expect(x.itens).toEqual([{ situacao: "indisponivel", nome: expect.stringMatching(/^Refri /), quantidade: 2, aviso: expect.any(String) }]);
    } finally {
      await abrirSempre(db);
    }
  });

  it("link errado, de outro formato, trocado numa letra ou vencido: nada (igual a inexistente); o pedido ainda não pago também volta", async () => {
    const p = await pagar({ confirmar: false });
    // Não pago (o Pix venceu, por exemplo): a pessoa pode montar o carrinho de novo.
    expect((await pedirDeNovoPeloLink(loja, p.segredo))!.itens).toHaveLength(3);
    const trocado = (p.segredo[0] === "A" ? "B" : "A") + p.segredo.slice(1);
    for (const errado of [trocado, "x", "", String(p.pedidoId), `${p.segredo}a`, null, 123, { segredo: p.segredo }]) expect(await pedirDeNovoPeloLink(loja, errado)).toBeNull();
    // 8 dias depois do "Pagar": o link venceu (decisão 0068, H6) e o "Pedir de novo" também.
    expect(await pedirDeNovoPeloLink(loja, p.segredo, { agora: new Date(Date.now() + 8 * 24 * 3600_000) })).toBeNull();
  });
});

describe("pedir de novo pela conta (Seus pedidos)", () => {
  it("a conta pede de novo os próprios pedidos; de outra conta, de convidado, ref errada ou sem sessão: recusa sem dizer de quem é", async () => {
    const a = await novaConta();
    const b = await novaConta();
    const daA = await pagar({ contaId: a.contaId, segredoDaConta: a.segredo, receber: "entrega" });
    const convidado = await pagar();
    const x = await pedirDeNovoNaConta(loja, a.segredo, { ref: daA.ref });
    expect(x.receber).toBe("entrega");
    expect(x.itens.map((i) => i.situacao)).toEqual(["igual", "igual", "igual"]);
    expect(await pedirDeNovoDaConta(loja, a.contaId, { ref: daA.ref })).toEqual(x);
    // B com a ref de A, A com a ref do convidado, ref que não existe: a mesma recusa.
    for (const [conta, ref] of [
      [b.segredo, daA.ref],
      [a.segredo, convidado.ref],
      [a.segredo, 2_000_000_000],
    ] as const) {
      const e = await erroDe(pedirDeNovoNaConta(loja, conta, { ref }));
      expect([e.codigo, e.message]).toEqual(["nao_encontrado", "Pedido não encontrado."]);
    }
    // Formato errado.
    for (const corpo of [{}, { ref: "1" }, { ref: daA.ref, outro: 1 }, { ref: -1 }]) expect((await erroDe(pedirDeNovoNaConta(loja, a.segredo, corpo))).codigo).toBe("dados_invalidos");
    // Sem sessão (cookie errado ou nenhum).
    for (const sessao of [null, "x".repeat(43), b.segredo.slice(1)]) expect((await erroDe(pedirDeNovoNaConta(loja, sessao, { ref: daA.ref }))).codigo).toBe("nao_autenticado");
    // Vencido (8 dias): igual a inexistente.
    expect((await erroDe(pedirDeNovoDaConta(loja, a.contaId, { ref: daA.ref }, { agora: new Date(Date.now() + 8 * 24 * 3600_000) }))).codigo).toBe("nao_encontrado");
  });

  it("apagar a conta a pedido (LGPD): o 'Pedir de novo' dos pedidos dela para na hora, pelo link e pela conta", async () => {
    const a = await novaConta();
    const p = await pagar({ contaId: a.contaId, segredoDaConta: a.segredo });
    expect(await pedirDeNovoPeloLink(loja, p.segredo)).not.toBeNull();
    await apagarContaDoCliente(db, a.segredo, { confirmar: true });
    expect(await pedirDeNovoPeloLink(loja, p.segredo)).toBeNull();
    expect((await erroDe(pedirDeNovoNaConta(loja, a.segredo, { ref: p.ref }))).codigo).toBe("nao_autenticado");
    expect((await erroDe(pedirDeNovoDaConta(loja, a.contaId, { ref: p.ref }))).codigo).toBe("nao_encontrado");
  });
});
