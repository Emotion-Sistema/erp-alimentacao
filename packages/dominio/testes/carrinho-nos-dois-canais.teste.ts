/**
 * A conferência dos itens do carrinho nos dois lugares em que o cliente pede sozinho: a loja online (preço e disponibilidade
 * do delivery, com a margem de segurança) e o totem (preço e disponibilidade da loja, só o que "vende no totem"). O MESMO
 * carrinho vai aos dois, linha por linha, com os papéis de verdade do banco (erp_loja e erp_totem). Fotografa o preço, a
 * mensagem de cada item, a ordem dos impedimentos e a mensagem que o "Pagar" mostra. PostgreSQL de verdade; só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  CONFIG_PADRAO_DA_LOJA_ONLINE,
  conferirEstoque,
  definirMargemOnline,
  ErroDeRegra,
  hashToken,
  marcarAcabou,
  pagarNoTotem,
  pagarPedidoOnline,
  parearTotem,
  pausarVenda,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarNoTotem,
  revisarPedidoOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarGrupoDeAdicionais,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, ninguemNosTablets, prepararDados, zerarJanelaDoTotem } from "./apoio";

type Linha = { produtoId: number; quantidade: number; escolha?: Record<string, unknown>; observacao?: string };
/** Uma linha da resposta, curta: [nome, detalhe, preço da unidade, total, problema]. */
type Curta = [string, string[], number | null, number, string | null];

let db: Banco;
let loja: Banco;
let totemDb: Banco;
let gerente: Ator;
let cozinheira: Ator;
let totem: TotemNoServidor;
let pixDaLoja: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let cat: number;
let chapa: number;
let fuso: string;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const CLIENTE = { nome: "Cliente de Teste", telefone: "32999990000" };
const FORA = "Este produto não está mais no cardápio.";
const SO_NO_CAIXA = "Este produto não está à venda no totem. Peça no caixa.";
const TIRE_DO_CARRINHO = "Tire do carrinho o que não está disponível (ou troque a escolha).";
const TIRE_DO_PEDIDO = "Tire do pedido o que não está disponível (ou troque a escolha).";
/** Fusos de verdade espalhados pelo dia (no máximo 5 h entre um e o seguinte): a qualquer hora, um deles marca entre 6h e 18h. */
const FUSOS_ESPALHADOS = ["Pacific/Kiritimati", "Asia/Tokyo", "Asia/Kolkata", "Europe/Berlin", "America/Sao_Paulo", "America/Chicago", "Pacific/Honolulu"];

const produto = (nome: string, extra: Record<string, unknown> = {}) =>
  salvarProduto(db, gerente, { nome: `${nome} ${sufixo}`, categoriaId: cat, precoCentavos: 2000, precoDeliveryCentavos: 2400, tipoProducaoId: chapa, tempoPreparoMin: 10, ...extra });
/** Um ingrediente com `emUso` g guardado para os testes (zero: nenhuma entrada). */
async function ingrediente(nome: string, emUso: string) {
  const id = (await salvarIngrediente(db, gerente, { nome: `${nome} ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  if (emUso !== "0") await registrarEntrada(db, gerente, { itens: [{ ingredienteId: id, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  return id;
}
const receita = (ingredienteId: number) => ({ rende: "1", itens: [{ ingredienteId, quantidade: "1" }] });

const noOnline = (itens: Linha[], extra: Record<string, unknown> = {}) =>
  revisarPedidoOnline(loja, { chave: `t-${randomUUID()}`, receber: "retirada", cliente: CLIENTE, itens, ...extra }, { pagamentoNoAmbiente: true });
const noTotem = (itens: Linha[]) => revisarNoTotem(totemDb, totem, { modo: "levar", itens }, { pix: pixDoTotem });
const curtas = (r: { itens: { nome: string; detalhe: string[]; unitarioCentavos: number | null; totalCentavos: number; problema: string | null }[] }): Curta[] =>
  r.itens.map((i) => [i.nome.replace(` ${sufixo}`, ""), i.detalhe, i.unitarioCentavos, i.totalCentavos, i.problema]);

async function erroDe(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e.message;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
/** O que o "Pagar" responde para um carrinho que não pode ser pago. */
const pagarOnline = (itens: Linha[], extra: Record<string, unknown> = {}) =>
  erroDe(pagarPedidoOnline(loja, { chave: `pix-${randomUUID()}`, receber: "retirada", cliente: CLIENTE, itens, forma: "pix", totalVistoCentavos: 100, ...extra }, { contaId: null }, pixDaLoja));
const pagarTotem = (itens: Linha[]) => erroDe(pagarNoTotem(totemDb, totem, { chave: `totem-${randomUUID()}`, modo: "levar", itens, totalVistoCentavos: 100 }, pixDoTotem));

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
  totemDb = await bancoDoTotem(db);
  pixDaLoja = new ProvedorPixSimulado(loja);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  gerente = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  fuso = (await sql<{ f: string }>`SELECT fuso_horario AS f FROM unidade WHERE id = ${gerente.unidadeId!}`.execute(db)).rows[0]!.f;
  cat = (await salvarCategoria(db, gerente, { nome: `Dois canais ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa dois ${sufixo}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true });
  await zerarJanelaDoTotem(db);
  const c = await cadastrarTotem(db, gerente, { nome: `Totem dois ${sufixo}` });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: "10.79.0.1" });
  totem = { ...r.totem, tokenResumo: hashToken(r.token) };
});
afterEach(async () => {
  await abrirSempre(db);
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await loja.destroy();
  await totemDb.destroy();
  await db.destroy();
});

describe("o mesmo carrinho na loja online e no totem", () => {
  it("preço de cada canal: produto simples, tamanho, adicional e combo", async () => {
    const prato = await produto("Prato");
    const extras = await salvarGrupoDeAdicionais(db, gerente, { nome: `Extras ${sufixo}`, maximo: 2, itens: [{ nome: "Bacon", precoCentavos: 300, precoDeliveryCentavos: 400, maximoPorItem: 2 }] });
    const lanche = await produto("Lanche", {
      precoCentavos: 1500,
      precoDeliveryCentavos: 1600,
      tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500, acrescimoDeliveryCentavos: 700 }],
      gruposAdicionais: [extras.id],
    });
    const combo = await produto("Combo", {
      precoCentavos: 3000,
      precoDeliveryCentavos: 3500,
      tipoProducaoId: null,
      tempoPreparoMin: null,
      combo: { partes: [{ nome: "Prato", opcoes: [{ produtoId: prato.id, tamanhoId: null, acrescimoCentavos: 100, acrescimoDeliveryCentavos: 200 }] }] },
    });
    const parte = combo.combo!.partes[0]!;
    const itens: Linha[] = [
      { produtoId: prato.id, quantidade: 2, observacao: "  sem   sal " },
      { produtoId: lanche.id, quantidade: 1, escolha: { tamanhoId: lanche.tamanhos[1]!.id, adicionais: [{ id: extras.itens[0]!.id, quantidade: 2 }] } },
      { produtoId: combo.id, quantidade: 3, escolha: { combo: [{ parteId: parte.id, opcaoId: parte.opcoes[0]!.id }] } },
    ];
    const online = await noOnline(itens);
    const nototem = await noTotem(itens);
    const doCombo = nototem.itens[2]!.detalhe;
    expect(doCombo.join(" ")).toContain(`Prato ${sufixo}`);
    expect(curtas(online)).toEqual([
      ["Prato", [], 2400, 4800, null],
      ["Lanche", ["G", "+ 2x Bacon"], 3100, 3100, null],
      ["Combo", doCombo, 3700, 11_100, null],
    ]);
    expect(curtas(nototem)).toEqual([
      ["Prato", [], 2000, 4000, null],
      ["Lanche", ["G", "+ 2x Bacon"], 2600, 2600, null],
      ["Combo", doCombo, 3100, 9300, null],
    ]);
    for (const r of [online, nototem]) expect(r.itens.map((i) => [i.indice, i.produtoId, i.quantidade, i.observacao])).toEqual([[0, prato.id, 2, "sem sal"], [1, lanche.id, 1, null], [2, combo.id, 3, null]]);
    expect(online).toMatchObject({ subtotalCentavos: 19_000, totalCentavos: 19_000, impedimentos: [], podePagar: true });
    expect(nototem).toMatchObject({ totalCentavos: 15_900, unidades: 6, impedimentos: [], podePagar: true });
  });

  it("o que impede cada item: a mesma mensagem nos dois, e o que é só de um canal", async () => {
    const vazio = await ingrediente("Vazio", "0");
    const pouco = await ingrediente("Pouco", "5");
    await definirMargemOnline(db, gerente, { ingredienteId: pouco, quantidade: "5" });
    const bom = await produto("Bom");
    const semEstoque = await produto("Sem estoque");
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: semEstoque.id, receita: receita(vazio) });
    // Só a margem de segurança do delivery segura as últimas porções: no totem (canal loja) ainda vende.
    const naMargem = await produto("Na margem");
    await salvarFicha(db, gerente, { tipo: "produto", produtoId: naMargem.id, receita: receita(pouco) });
    const acabou = await produto("Acabou");
    await marcarAcabou(db, cozinheira, { produtoId: acabou.id });
    const grupo = await salvarGrupoDeAdicionais(db, gerente, {
      nome: `Molhos ${sufixo}`,
      maximo: 4,
      itens: [{ nome: "Verde", precoCentavos: 100 }, { nome: "Rosa", precoCentavos: 100 }, { nome: "Branco", precoCentavos: 100 }, { nome: "Sumiu", precoCentavos: 100 }],
    });
    const [verde, rosa, branco, sumiu] = grupo.itens;
    for (const a of [verde!, branco!]) await salvarFicha(db, gerente, { tipo: "adicional", adicionalId: a.id, receita: receita(vazio) });
    const tamanhos = [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500 }, { nome: "Saiu", acrescimoCentavos: 900 }];
    const comTudo = await produto("Com tudo", { tamanhos, gruposAdicionais: [grupo.id] });
    const [p, g, saiu] = comTudo.tamanhos;
    await salvarFicha(db, gerente, { tipo: "tamanho", tamanhoId: g!.id, receita: receita(vazio) });
    // Tamanho e adicional que saíram do cadastro depois de o cliente montar o carrinho.
    await salvarProduto(db, gerente, { id: comTudo.id, tamanhos: [p!, g!].map((t) => ({ id: t.id, nome: t.nome, acrescimoCentavos: t.acrescimoCentavos })) });
    await salvarGrupoDeAdicionais(db, gerente, { id: grupo.id, itens: [verde!, rosa!, branco!].map((a) => ({ id: a.id, nome: a.nome, precoCentavos: a.precoCentavos })) });
    // Combo: a opção que acabou, a do tamanho sem estoque e a que está à venda.
    const combo = await produto("Combo misto", {
      tipoProducaoId: null,
      tempoPreparoMin: null,
      combo: { partes: [{ nome: "Principal", opcoes: [{ produtoId: acabou.id, tamanhoId: null, acrescimoCentavos: 0 }, { produtoId: comTudo.id, tamanhoId: g!.id, acrescimoCentavos: 0 }, { produtoId: bom.id, tamanhoId: null, acrescimoCentavos: 0 }] }] },
    });
    const parte = combo.combo!.partes[0]!;
    const opcao = (n: number) => ({ combo: [{ parteId: parte.id, opcaoId: parte.opcoes[n]!.id }] });
    // Fora do totem: sem escolher o tamanho, a mensagem do totem é a de não vender ali (vem antes do preço).
    const soCaixa = await produto("Só no caixa", { vendeNoTotem: false, tamanhos: [{ nome: "P", acrescimoCentavos: 0 }] });
    const soCaixaAcabou = await produto("Só no caixa que acabou", { vendeNoTotem: false });
    await marcarAcabou(db, cozinheira, { produtoId: soCaixaAcabou.id });
    const desativado = await produto("Desativado", { vendeNoTotem: false });
    await salvarProduto(db, gerente, { id: desativado.id, ativo: false });

    const itens: Linha[] = [
      { produtoId: bom.id, quantidade: 1 },
      { produtoId: semEstoque.id, quantidade: 1 },
      { produtoId: naMargem.id, quantidade: 1 },
      { produtoId: acabou.id, quantidade: 1 },
      { produtoId: comTudo.id, quantidade: 1 },
      { produtoId: comTudo.id, quantidade: 1, escolha: { tamanhoId: saiu!.id } },
      { produtoId: comTudo.id, quantidade: 1, escolha: { tamanhoId: p!.id, adicionais: [{ id: sumiu!.id, quantidade: 1 }] } },
      // O tamanho é dito antes do adicional.
      { produtoId: comTudo.id, quantidade: 1, escolha: { tamanhoId: g!.id, adicionais: [{ id: verde!.id, quantidade: 1 }] } },
      { produtoId: comTudo.id, quantidade: 1, escolha: { tamanhoId: p!.id, adicionais: [verde!, rosa!, branco!].map((a) => ({ id: a.id, quantidade: 1 })) } },
      { produtoId: comTudo.id, quantidade: 2, escolha: { tamanhoId: p!.id, adicionais: [{ id: rosa!.id, quantidade: 1 }] } },
      { produtoId: combo.id, quantidade: 1, escolha: opcao(0) },
      { produtoId: combo.id, quantidade: 1, escolha: opcao(1) },
      { produtoId: combo.id, quantidade: 1, escolha: opcao(2) },
      { produtoId: soCaixa.id, quantidade: 1 },
      { produtoId: soCaixa.id, quantidade: 1, escolha: { tamanhoId: soCaixa.tamanhos[0]!.id } },
      { produtoId: soCaixaAcabou.id, quantidade: 1 },
      { produtoId: desativado.id, quantidade: 1 },
      { produtoId: 2_000_000_000, quantidade: 1 },
    ];
    const online = await noOnline(itens);
    const nototem = await noTotem(itens);
    const mensagens = (r: typeof online | typeof nototem) => curtas(r).map(([nome, , unidade, , problema]) => [nome, problema ?? unidade]);
    const iguais: [string, string | number][] = [
      ["Com tudo", `Com tudo ${sufixo}: escolha o tamanho.`],
      ["Com tudo", `Com tudo ${sufixo}: tamanho não encontrado.`],
      ["Com tudo", `Com tudo ${sufixo}: adicional não disponível para este produto.`],
      ["Com tudo", "O tamanho G acabou por hoje."],
      ["Com tudo", "Acabou: Verde, Branco."],
    ];
    const doCombo: [string, string][] = [
      ["Combo misto", `Principal: Acabou ${sufixo} acabou. Escolha outra opção.`],
      ["Combo misto", `Principal: Com tudo ${sufixo} acabou. Escolha outra opção.`],
    ];
    expect(mensagens(online)).toEqual([
      ["Bom", 2400],
      ["Sem estoque", "Acabou por hoje."],
      ["Na margem", "Acabou por hoje."],
      ["Acabou", "Acabou por hoje."],
      ...iguais,
      ["Com tudo", 2500],
      ...doCombo,
      ["Combo misto", 2400],
      ["Só no caixa", `Só no caixa ${sufixo}: escolha o tamanho.`],
      ["Só no caixa", 2400],
      ["Só no caixa que acabou", "Acabou por hoje."],
      ["Produto fora do cardápio", FORA],
      ["Produto fora do cardápio", FORA],
    ]);
    expect(mensagens(nototem)).toEqual([
      ["Bom", 2000],
      ["Sem estoque", "Acabou por hoje."],
      ["Na margem", 2000],
      ["Acabou", "Acabou por hoje."],
      ...iguais,
      ["Com tudo", 2100],
      ...doCombo,
      ["Combo misto", 2000],
      ["Só no caixa", SO_NO_CAIXA],
      ["Só no caixa", SO_NO_CAIXA],
      ["Só no caixa que acabou", SO_NO_CAIXA],
      ["Produto fora do cardápio", FORA],
      ["Produto fora do cardápio", FORA],
    ]);
    // O detalhe da escolha continua no item com problema quando o preço foi calculado (tamanho e adicional esgotados, combo com
    // parte fora); sem preço (escolha inválida, fora do totem), vem vazio.
    for (const r of [online, nototem]) {
      const detalhes = curtas(r).map(([, detalhe]) => detalhe);
      expect(detalhes.slice(4, 9)).toEqual([[], [], [], ["G", "+ Verde"], ["P", "+ Verde", "+ Rosa", "+ Branco"]]);
      expect(detalhes[10]!.join(" ")).toContain(`Acabou ${sufixo}`);
      expect(detalhes[11]!.join(" ")).toContain(`Com tudo ${sufixo}`);
      expect(detalhes[13]).toEqual([]);
    }
    // Item com problema não tem preço nem entra no total, nos dois.
    for (const r of [online, nototem]) for (const i of r.itens) if (i.problema) expect([i.unitarioCentavos, i.totalCentavos]).toEqual([null, 0]);
    expect(online.subtotalCentavos).toBe(2400 + 2 * 2500 + 2400 + 2400);
    expect(nototem.totalCentavos).toBe(2000 + 2000 + 2 * 2100 + 2000);
  });

  it("fora do horário: cada canal pelo próprio horário, com a hora em que volta ou sem ela", async () => {
    // A pausa de 45 min só promete a hora em que volta se acabar antes do fim do dia da loja (regra da situacao_de_venda,
    // migração 0010: "se ainda abre hoje"). Com o fuso de verdade, das 23h15 às 24h da loja a pausa passava da meia-noite e
    // a hora sumia: a main ficou vermelha às 23h20 de 26/12/2026. O teste põe a unidade, só enquanto dura, num fuso de
    // verdade (o PostgreSQL e o Intl do Node conhecem) em que agora é entre 6h e 18h: longe da meia-noite, a qualquer hora.
    const agora = new Date();
    const horaEm = (f: string) => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: f }).format(agora));
    const fusoDoTeste = FUSOS_ESPALHADOS.find((f) => horaEm(f) >= 6 && horaEm(f) < 18)!;
    await sql`UPDATE unidade SET fuso_horario = ${fusoDoTeste} WHERE id = ${gerente.unidadeId!}`.execute(db);
    try {
      const categoria = async (nome: string) => (await salvarCategoria(db, gerente, { nome: `${nome} ${sufixo}` })).id;
      const [comHora, semHora, soDelivery, soLoja] = [await categoria("Com hora"), await categoria("Sem hora"), await categoria("Fechada no delivery"), await categoria("Fechada na loja")];
      const itens: Linha[] = [];
      for (const categoriaId of [comHora, semHora, soDelivery, soLoja]) itens.push({ produtoId: (await produto(`Item ${categoriaId}`, { categoriaId })).id, quantidade: 1 });
      await pausarVenda(db, gerente, { categoriaId: comHora, minutos: 45, motivo: "Pausa do teste" });
      await pausarVenda(db, gerente, { categoriaId: semHora, motivo: "Pausa do teste" });
      await pausarVenda(db, gerente, { canal: "delivery", categoriaId: soDelivery, motivo: "Pausa do teste" });
      await pausarVenda(db, gerente, { canal: "loja", categoriaId: soLoja, motivo: "Pausa do teste" });
      const ate = (await sql<{ ate: Date }>`SELECT ate FROM pausa_venda WHERE categoria_id = ${comHora} AND encerrada_em IS NULL`.execute(db)).rows[0]!.ate;
      const hora = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: fusoDoTeste }).format(new Date(ate));
      const problemas = (r: { itens: { problema: string | null }[] }) => r.itens.map((i) => i.problema);
      const volta = `Fora do horário agora. Volta às ${hora}.`;
      expect(problemas(await noOnline(itens))).toEqual([volta, "Fora do horário agora.", "Fora do horário agora.", null]);
      expect(problemas(await noTotem(itens))).toEqual([volta, "Fora do horário agora.", null, "Fora do horário agora."]);
    } finally {
      await sql`UPDATE unidade SET fuso_horario = ${fuso} WHERE id = ${gerente.unidadeId!}`.execute(db);
    }
  });

  it("a previsão conta só o que pode ser vendido, e o combo pelas partes", async () => {
    const rapido = await produto("Rápido", { tempoPreparoMin: 5 });
    const demorado = await produto("Demorado", { tempoPreparoMin: 180 });
    const demoradoAcabou = await produto("Demorado que acabou", { tempoPreparoMin: 180 });
    await marcarAcabou(db, cozinheira, { produtoId: demoradoAcabou.id });
    const combo = await produto("Combo lento", { tipoProducaoId: null, tempoPreparoMin: null, combo: { partes: [{ nome: "Lento", opcoes: [{ produtoId: demorado.id, tamanhoId: null, acrescimoCentavos: 0 }] }] } });
    const parte = combo.combo!.partes[0]!;
    const so = { produtoId: rapido.id, quantidade: 1 };
    const quando = { online: async (i: Linha[]) => (await noOnline(i)).estimativa, totem: async (i: Linha[]) => (await noTotem(i)).previsao };
    for (const ler of Object.values(quando)) {
      const minutos = async (i: Linha[]) => (new Date((await ler(i))!.previstoPara!).getTime() - Date.now()) / 60_000;
      const base = await minutos([so]);
      expect(Math.abs((await minutos([so, { produtoId: demoradoAcabou.id, quantidade: 1 }])) - base)).toBeLessThan(30);
      expect((await minutos([so, { produtoId: combo.id, quantidade: 1, escolha: { combo: [{ parteId: parte.id, opcaoId: parte.opcoes[0]!.id }] } }])) - base).toBeGreaterThan(60);
      expect(await ler([{ produtoId: demoradoAcabou.id, quantidade: 1 }])).toBeNull();
    }
  });

  it("a previsão conta a quantidade de cada linha, no item simples e em cada parte do combo", async () => {
    // Um lugar só na chapa e 20 minutos cada: 5 unidades levam 80 minutos a mais que 1. "Um lugar só" é a capacidade
    // cadastrada, que só vale sem ninguém nos tablets da loja (decisão 0065): outro arquivo, que roda antes numa ordem
    // sorteada, pode ter deixado gente entrada num tablet de tela "Tudo" (pedidos-historico e matricula-funcionario deixavam
    // 2: 40 minutos a mais; o acessos-e03 deixa 3: 20 minutos a mais; CI e suíte local de 26/12/2026).
    await ninguemNosTablets(db, gerente.unidadeId!);
    const umPorVez = (await salvarTipoDeProducao(db, gerente, { nome: `Um por vez ${sufixo}`, area: "cozinha", capacidade: 1 })).id;
    const item = await produto("Um por vez", { tipoProducaoId: umPorVez, tempoPreparoMin: 20 });
    const combo = await produto("Combo um por vez", { tipoProducaoId: null, tempoPreparoMin: null, combo: { partes: [{ nome: "Prato", opcoes: [{ produtoId: item.id, tamanhoId: null, acrescimoCentavos: 0 }] }] } });
    const parte = combo.combo!.partes[0]!;
    const escolha = { combo: [{ parteId: parte.id, opcaoId: parte.opcoes[0]!.id }] };
    const quando = { online: async (i: Linha[]) => (await noOnline(i)).estimativa, totem: async (i: Linha[]) => (await noTotem(i)).previsao };
    for (const [canal, ler] of Object.entries(quando))
      for (const linha of [{ produtoId: item.id }, { produtoId: combo.id, escolha }]) {
        const fim = async (quantidade: number) => new Date((await ler([{ ...linha, quantidade }]))!.previstoPara!).getTime() / 60_000;
        const [uma, cinco] = [await fim(1), await fim(5)];
        // A faixa da previsão anda de 5 em 5 minutos: menos que uma unidade (20) de folga.
        expect(Math.abs(cinco - uma - 80), `${canal}, ${linha.produtoId === item.id ? "item" : "combo"}: ${cinco - uma} min`).toBeLessThan(10);
      }
  });
});

describe("a ordem dos impedimentos decide a mensagem do Pagar", () => {
  it("loja fechada, depois o item, depois o número de unidades (e cada canal com as suas palavras)", async () => {
    const bom = await produto("Bom da ordem");
    const ruim = await produto("Ruim da ordem");
    await marcarAcabou(db, cozinheira, { produtoId: ruim.id });
    await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, unidadesPorPedido: 2 });
    try {
      const muitos: Linha[] = [{ produtoId: bom.id, quantidade: 3 }];
      const tudo: Linha[] = [...muitos, { produtoId: ruim.id, quantidade: 1 }];
      const unidadesOnline = "No máximo 2 unidades por pedido online. Para um pedido maior, fale com a loja.";
      const unidadesTotem = "No máximo 2 unidades por pedido no totem. Para um pedido maior, peça no caixa.";
      const semCliente = "Informe seu nome e telefone (ou entre na sua conta).";

      expect((await noOnline(tudo, { cliente: undefined })).impedimentos).toEqual([TIRE_DO_CARRINHO, unidadesOnline, semCliente]);
      expect((await noTotem(tudo)).impedimentos).toEqual([TIRE_DO_PEDIDO, unidadesTotem]);
      expect(await pagarOnline(tudo)).toBe(TIRE_DO_CARRINHO);
      expect(await pagarTotem(tudo)).toBe(TIRE_DO_PEDIDO);
      expect(await pagarOnline(muitos)).toBe(unidadesOnline);
      expect(await pagarTotem(muitos)).toBe(unidadesTotem);
      // Sem Pix, o totem diz por último.
      expect((await revisarNoTotem(totemDb, totem, { modo: "levar", itens: tudo }, { pix: null })).impedimentos).toEqual([TIRE_DO_PEDIDO, unidadesTotem, "O Pix não está disponível agora. Peça no caixa, por favor."]);

      await pausarVenda(db, gerente, { motivo: "Pausa do teste" });
      const online = await noOnline(tudo);
      const nototem = await noTotem(tudo);
      expect(online.impedimentos).toEqual([expect.stringMatching(/^A loja online não está recebendo pedidos agora \(pausado/), TIRE_DO_CARRINHO, unidadesOnline]);
      expect(nototem.impedimentos).toEqual([expect.stringMatching(/^O totem não está vendendo agora\. Peça no caixa, por favor\. \(pausad/), TIRE_DO_PEDIDO, unidadesTotem]);
      expect(await pagarOnline(tudo)).toBe(online.impedimentos[0]);
      expect(await pagarTotem(tudo)).toBe(nototem.impedimentos[0]);
    } finally {
      await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, unidadesPorPedido: CONFIG_PADRAO_DA_LOJA_ONLINE.unidadesPorPedido });
    }
  });
});
