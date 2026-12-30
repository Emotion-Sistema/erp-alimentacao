/**
 * A regra das 3 (ideia aceita pelo responsável em 25/12/2026; decisão 0066, adendo de 26/12/2026; migração 0159): o produto de
 * categoria marcada some do app (a loja online) e do totem quando restam N porções ou menos; o balcão e a mesa vendem até acabar.
 * Contra o PostgreSQL de verdade, com o totem no papel dele (`erp_totem`) e a loja no dela (`erp_loja`). Cobre: o cardápio do totem e
 * o da loja online (esgotado com N ou menos), o carrinho que só aceita o que passa de N (somado no carrinho todo), o prêmio do Clube
 * somado aos itens (no totem e na loja online), a categoria sem a marca (nada muda), o balcão que lança até acabar e a gravação da
 * categoria (1 a 99 ou vazio); o próprio "Pagar" do totem e do app recusando o carrinho que passa de N, sem gravar nada; e a vitrine
 * do site seguindo a mesma regra do app (revisão do PR 622, L2 e L3). Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  aVendaNoTotem,
  atualizarVitrine,
  cadastrarTotem,
  cardapioDaUnidade,
  cardapioDoTotem,
  cardapioOnline,
  combinaComNoTotem,
  confirmarContaNoTotem,
  conectarContaAoTotem,
  contaDaSessao,
  cpfFicticio,
  enviadorSimulado,
  enviarRodada,
  entrarComCodigo,
  entrarNoClube,
  ErroDeRegra,
  fotosDoDescanso,
  hashToken,
  lancarItem,
  ligarMaquininhaAoTotem,
  listarCategorias,
  pagarComCartaoNoTotem,
  pagarNoTotem,
  pagarPedidoOnline,
  parearTotem,
  pedirCodigoDeEntrada,
  ProvedorCartaoPresencialSimulado,
  ProvedorPixSimulado,
  qrDaContaNoTotem,
  registrarEntrada,
  revisarNoTotem,
  revisarPedidoOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarPremio,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, complementoDeTeste, prepararDados, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let loja: Banco;
let totemDb: Banco;
let socio: Ator;
let atendente: Ator;
let pixDoTotem: ProvedorPixSimulado;
let catDoce: number;
let catComum: number;
let chapa: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
let ips = 0;
const ip = () => `10.83.${(ips >> 8) & 255}.${ips++ & 255}`;
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS_DO_CLUBE = { ligado: true, descontoPb: 0, todasAsCategorias: true, categorias: [] as number[], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const ENDERECO = { rua: "Rua da Regra", numero: "3", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const CLIENTE = { nome: "Cliente de Teste", telefone: "32999990000" };
const DOCE = 1200;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  totemDb = await bancoDoTotem(db);
  loja = await bancoDaLoja(db);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  await salvarRegrasDoClube(db, socio, REGRAS_DO_CLUBE);
  catDoce = (await salvarCategoria(db, socio, { nome: `Sobremesas 3 ${s}`, esconderOnlineCom: 3 })).id;
  catComum = (await salvarCategoria(db, socio, { nome: `Doces livres ${s}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa regra ${s}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pixDoTotem = new ProvedorPixSimulado(totemDb);
});
const zerarCodigos = () => sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%' OR chave LIKE 'totem_conta:%'`.execute(db);
beforeEach(async () => {
  await zerarJanelaDoTotem(db);
  await zerarCodigos();
});
afterAll(async () => {
  if (socio) {
    await salvarRegrasDoClube(db, socio, { ...REGRAS_DO_CLUBE, ligado: false, pontosPorReal: 0 });
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false });
  }
  for (const b of [loja, totemDb]) await b?.destroy();
  await db?.destroy();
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

type Totem = TotemNoServidor & { token: string; ref: string };
async function novoTotem(): Promise<Totem> {
  await zerarCodigos();
  const c = await cadastrarTotem(db, socio, { nome: nome("Totem") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  const ref = (await sql<{ ref: string }>`SELECT ref FROM totem WHERE id = ${r.totem.id}`.execute(db)).rows[0]!.ref;
  return { ...r.totem, token: r.token, tokenResumo: hashToken(r.token), ref };
}

/** O brownie (1 g de chocolate por porção) com `porcoes` gramas no estoque, na categoria dada. */
async function brownie(porcoes: string, categoriaId = catDoce) {
  const choco = (await salvarIngrediente(db, socio, { nome: nome("Chocolate"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: choco, quantidade: porcoes, local: "em_uso", valorCentavos: 1000 }] });
  const doce = (await salvarProduto(db, socio, { nome: nome("Brownie"), categoriaId, precoCentavos: DOCE, precoDeliveryCentavos: DOCE, tipoProducaoId: chapa, tempoPreparoMin: 3 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: doce, receita: { rende: "1", itens: [{ ingredienteId: choco, quantidade: "1" }] } });
  await sql`UPDATE produto SET vende_no_totem = true WHERE id = ${doce}`.execute(db);
  return doce;
}

/** Um membro do Clube logado no celular, com `pontos` para trocar (presente gravado direto). */
async function membroComPontos(pontos: number) {
  const email = `regra3.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Bia Rocha ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  await entrarNoClube(
    loja,
    r.segredo,
    { cpf: cpfFicticio(), nascimento: "1990-03-15", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } },
    { ip: `198.51.100.${++n % 250}` },
  );
  const contaId = (await contaDaSessao(loja, r.segredo))!.contaId;
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
      VALUES (${contaId}, 'presente', ${pontos}, now() + interval '30 days', 'sentimos_falta', ${`membro:${contaId}${++n}`.slice(0, 17)}, (SELECT id FROM usuario WHERE login = 'sistema.loja_online'))`.execute(trx);
  });
  return { segredo: r.segredo, contaId };
}

const doCardapioDoTotem = async (t: Totem, id: number) => (await cardapioDoTotem(totemDb, t, { pix: pixDoTotem })).itens.find((i) => i.id === id)!.situacao;
/** O cardápio do app como a loja online monta (no papel da loja). */
const naLojaOnline = async (id: number) => (await cardapioOnline(loja)).itens.find((i) => i.id === id)!.situacao;
const revisarNoApp = (itens: { produtoId: number; quantidade: number; escolha?: { combo: { parteId: number; opcaoId: number }[] } }[], extra: Record<string, unknown> = {}, contaId: number | null = null) =>
  revisarPedidoOnline(loja, { chave: `r3-${randomUUID()}`, receber: "retirada", cliente: CLIENTE, itens, ...extra }, { contaId });

describe("a regra das 3: some do app e do totem com 3 ou menos; o balcão vende até acabar", () => {
  it("com 4 porções: o totem e o app vendem 1 (não 2, somado no carrinho todo); reservado 1, esgotado nos dois; o balcão vê e lança as 3", async () => {
    const doce = await brownie("4");
    const t = await novoTotem();
    expect(await doCardapioDoTotem(t, doce)).toBe("ultimas");
    expect(await naLojaOnline(doce)).toBe("ultimas");
    // 2 de uma vez, ou 1 + 1 em duas linhas: passa do que sobra.
    const dois = await revisarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: doce, quantidade: 2 }] }, { pix: pixDoTotem });
    expect(dois.itens[0]!.problema).toBe("Restam poucas: peça no máximo 1.");
    expect(dois.podePagar).toBe(false);
    const linhas = await revisarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: doce, quantidade: 1 }, { produtoId: doce, quantidade: 1, observacao: "Sem calda" }] }, { pix: pixDoTotem });
    expect(linhas.itens.map((i) => i.problema)).toEqual(["Restam poucas: peça no máximo 1.", "Restam poucas: peça no máximo 1."]);
    expect((await revisarNoApp([{ produtoId: doce, quantidade: 2 }])).itens[0]!.problema).toBe("Restam poucas: peça no máximo 1.");
    expect((await revisarNoApp([{ produtoId: doce, quantidade: 1 }])).itens[0]!.problema).toBeNull();
    // O totem paga 1 (reserva 1): restam 3 livres, que ficam para o balcão e a mesa.
    const um = await pagarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: doce, quantidade: 1 }], chave: `totem-${randomUUID()}`, totalVistoCentavos: DOCE }, pixDoTotem);
    expect(um.valorCentavos).toBe(DOCE);
    expect(await doCardapioDoTotem(t, doce)).toBe("esgotado");
    expect(await naLojaOnline(doce)).toBe("esgotado");
    expect((await revisarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: doce, quantidade: 1 }] }, { pix: pixDoTotem })).itens[0]!.problema).toBe("Acabou por hoje.");
    expect((await revisarNoApp([{ produtoId: doce, quantidade: 1 }])).itens[0]!.problema).toBe("Acabou por hoje.");
    // O balcão (o atendente, a mesa) vê e lança até acabar.
    expect((await cardapioDaUnidade(db, t.unidadeId, "loja")).find((i) => i.id === doce)!.situacao).toBe("ultimas");
    const balcao = await abrirPedido(db, atendente, { tipo: "balcao" });
    expect((await lancarItem(db, atendente, { pedidoId: balcao.pedidoId, produtoId: doce, quantidade: 3 })).repetido).toBe(false);
  });

  it("combo de outra categoria com a coxinha guardada (3 porções, N = 3): a avulsa esgota no app; o combo vende, e o Pagar de 3 combos passa (H162)", async () => {
    // 3 coxinhas (a mesma conta do brownie: 1 g por porção) numa categoria que guarda 3 para o balcão.
    const coxinha = await brownie("3");
    const combo = await salvarProduto(db, socio, {
      nome: nome("Combo da coxinha"),
      categoriaId: catComum,
      precoCentavos: 2000,
      precoDeliveryCentavos: 2000,
      tipoProducaoId: null,
      tempoPreparoMin: null,
      combo: { partes: [{ nome: "Salgado", opcoes: [{ produtoId: coxinha, acrescimoCentavos: 0 }] }] },
    });
    await sql`UPDATE produto SET vende_no_totem = true WHERE id = ${combo.id}`.execute(db);
    const parte = combo.combo!.partes[0]!;
    const escolha = { combo: [{ parteId: parte.id, opcaoId: parte.opcoes[0]!.id }] };
    const t = await novoTotem();
    // A avulsa: guardada para o balcão (N = 3), esgotada no app e no totem.
    expect(await naLojaOnline(coxinha)).toBe("esgotado");
    expect(await doCardapioDoTotem(t, coxinha)).toBe("esgotado");
    // O combo não entra na soma da regra das 3 (H162): à venda, com a coxinha como opção à venda (vende abaixo de N).
    for (const situacao of [await naLojaOnline(combo.id), await doCardapioDoTotem(t, combo.id)]) expect(["disponivel", "ultimas"]).toContain(situacao);
    const opcaoNoApp = (await cardapioOnline(loja)).itens.find((i) => i.id === combo.id)!.escolhas!.combo![0]!.opcoes[0]!;
    expect(opcaoNoApp.vendavel).toBe(true);
    expect((await revisarNoApp([{ produtoId: combo.id, quantidade: 3, escolha }])).itens[0]!.problema).toBeNull();
    // O Pagar de 3 combos no totem é aceito: reserva as 3 coxinhas. Só para quando o estoque chega a zero.
    const tres = await pagarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: combo.id, quantidade: 3, escolha }], chave: `totem-${randomUUID()}`, totalVistoCentavos: 6000 }, pixDoTotem);
    expect(tres.valorCentavos).toBe(6000);
    expect(await doCardapioDoTotem(t, combo.id)).toBe("esgotado");
    expect((await revisarNoApp([{ produtoId: combo.id, quantidade: 1, escolha }])).itens[0]!.problema).not.toBeNull();
  });

  it("a categoria sem a marca: nada muda (o app e o totem vendem até acabar, como o balcão)", async () => {
    const doce = await brownie("2", catComum);
    const t = await novoTotem();
    expect(await doCardapioDoTotem(t, doce)).toBe("ultimas");
    expect((await revisarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: doce, quantidade: 2 }] }, { pix: pixDoTotem })).itens[0]!.problema).toBeNull();
    expect((await revisarNoApp([{ produtoId: doce, quantidade: 2 }])).itens[0]!.problema).toBeNull();
  });

  it("o prêmio do Clube entra na soma: no totem e no app, prêmio + 1 do mesmo produto passa do que sobra; só o prêmio, não", async () => {
    const doce = await brownie("4");
    const premio = (await salvarPremio(db, socio, { nome: nome("Brownie do Clube"), pontos: 100, produtoId: doce })).id;
    const membro = await membroComPontos(500);
    // No totem, com a conta conectada e confirmada.
    const t = await novoTotem();
    const qr = await qrDaContaNoTotem(totemDb, t.token);
    await conectarContaAoTotem(loja, membro.segredo, { codigo: qr.codigo, totemRef: t.ref }, { ip: ip() });
    await confirmarContaNoTotem(totemDb, t.token);
    const comItem = await revisarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: doce, quantidade: 1 }], premios: [{ premioId: premio }] }, { pix: pixDoTotem });
    expect(comItem.conta!.premios[0]).toMatchObject({ premioId: premio, disponivel: false });
    expect(comItem.impedimentos).toContain("Tire do pedido o prêmio que não está disponível.");
    // Com outro produto no carrinho, o prêmio (1 de 1 que sobra) vale.
    const outro = await brownie("10", catComum);
    const comOutro = await revisarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: outro, quantidade: 1 }], premios: [{ premioId: premio }] }, { pix: pixDoTotem });
    expect(comOutro.conta!.premios[0]).toMatchObject({ premioId: premio, disponivel: true });
    // No app (loja online, retirada), com a conta do membro.
    const app = await revisarNoApp([{ produtoId: doce, quantidade: 1 }], { premios: [{ premioId: premio }] }, membro.contaId);
    expect(app.impedimentos).toContain("Tire do carrinho o prêmio que não está disponível.");
    const appOutro = await revisarNoApp([{ produtoId: outro, quantidade: 1 }], { premios: [{ premioId: premio }] }, membro.contaId);
    expect(appOutro.impedimentos).not.toContain("Tire do carrinho o prêmio que não está disponível.");
  });

  it("a categoria grava de 1 a 99 ou vazio; a lista mostra o número", async () => {
    const c = await salvarCategoria(db, socio, { nome: `Regra gravada ${s}`, esconderOnlineCom: 5 });
    expect(c.esconderOnlineCom).toBe(5);
    for (const v of [0, 100, 2.5, "3"]) expect((await erroDe(salvarCategoria(db, socio, { id: c.id, nome: c.nome, esconderOnlineCom: v }))).codigo, String(v)).toBe("dados_invalidos");
    // Sem o campo, fica como está; nulo, deixa de esconder.
    expect((await salvarCategoria(db, socio, { id: c.id, nome: c.nome })).esconderOnlineCom).toBe(5);
    expect((await salvarCategoria(db, socio, { id: c.id, nome: c.nome, esconderOnlineCom: null })).esconderOnlineCom).toBeNull();
    expect((await listarCategorias(db, socio)).find((x) => x.id === catDoce)!.esconderOnlineCom).toBe(3);
  });
});

describe("revisão do PR 622: o Pagar recusa e a vitrine do site segue o app (L2 e L3)", () => {
  /** O que um "Pagar" recusado poderia ter gravado: itens do produto, reservas, pedidos e cobranças (o arquivo roda sozinho). */
  async function gravados(produtoId: number) {
    return (
      await sql<{ itens: number; reservas: number; pedidos_da_loja: number; pedidos: number; cobrancas: number }>`SELECT
        (SELECT count(*)::int FROM pedido_item WHERE produto_id = ${produtoId}) AS itens,
        (SELECT count(*)::int FROM estoque_reserva) AS reservas,
        (SELECT count(*)::int FROM pedido) AS pedidos_da_loja,
        (SELECT count(*)::int FROM loja_pedido) AS pedidos,
        (SELECT count(*)::int FROM loja_pagamento) AS cobrancas`.execute(db)
    ).rows[0]!;
  }

  it("o Pagar do totem com o carrinho além do que sobra: recusa e não grava pedido, reserva nem cobrança", async () => {
    const doce = await brownie("4");
    const t = await novoTotem();
    const antes = await gravados(doce);
    const e = await erroDe(pagarNoTotem(totemDb, t, { modo: "aqui", itens: [{ produtoId: doce, quantidade: 2 }], chave: `totem-${randomUUID()}`, totalVistoCentavos: 2 * DOCE }, pixDoTotem));
    expect(e.message).toBe("Tire do pedido o que não está disponível (ou troque a escolha).");
    expect(await gravados(doce)).toEqual(antes);
  });

  it("o Pagar do app (loja online) com o carrinho além do que sobra: recusa e não grava pedido, reserva nem cobrança", async () => {
    const doce = await brownie("4");
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    try {
      const pix = new ProvedorPixSimulado(db);
      const antes = await gravados(doce);
      const corpo = { chave: `r3-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: doce, quantidade: 2 }], cliente: { ...CLIENTE, telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2 * DOCE };
      const e = await erroDe(pagarPedidoOnline(loja, corpo, { contaId: null }, pix));
      expect(e.message).toMatch(/não está disponível/);
      expect(await gravados(doce)).toEqual(antes);
      // 1 passa (o que sobra além das 3): a regra não fecha o app para quem pede dentro do que há.
      const um = await pagarPedidoOnline(loja, { ...corpo, chave: `r3-${randomUUID()}`, itens: [{ produtoId: doce, quantidade: 1 }], totalVistoCentavos: DOCE }, { contaId: null }, pix);
      expect(um.acompanhar).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect((await gravados(doce)).itens).toBe(antes.itens + 1);
    } finally {
      await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    }
  });

  it("a vitrine do site diz \"sem estoque\" quando o app diz \"Acabou por hoje\" (a mesma conta), e não muda a categoria sem a marca", async () => {
    const tres = await brownie("3");
    const quatro = await brownie("4");
    const livre = await brownie("2", catComum);
    await atualizarVitrine(db);
    const semEstoque = async (id: number) => (await sql<{ s: boolean }>`SELECT sem_estoque AS s FROM site_vitrine_calculo WHERE produto_id = ${id}`.execute(db)).rows[0]!.s;
    expect(await naLojaOnline(tres)).toBe("esgotado");
    expect(await semEstoque(tres)).toBe(true);
    expect(await naLojaOnline(quatro)).toBe("ultimas");
    expect(await semEstoque(quatro)).toBe(false);
    expect(await semEstoque(livre)).toBe(false);
  });
});

describe("depois do PR 646: o cardápio, o \"Combina com\" e a vitrine do totem passam pela mesma regra (itensDoTotem)", () => {
  it("o \"Combina com\" e a vitrine do totem não sugerem o que a regra das 3 tirou; o que passa de N continua podendo", async () => {
    // Uma categoria que NÃO é de sobremesa (o "Combina com" já tira sobremesa pelo nome, PR 623): assim o que este teste vê é só a
    // regra das 3.
    const cat = (await salvarCategoria(db, socio, { nome: `Salgados contados ${s}`, esconderOnlineCom: 3 })).id;
    const tres = await brownie("3", cat);
    const quatro = await brownie("4", cat);
    const lanche = await brownie("10", catComum);
    const t = await novoTotem();
    const aVenda = (await aVendaNoTotem(totemDb, t.unidadeId)).map((p) => p.id);
    expect(aVenda).not.toContain(tres);
    expect(aVenda).toContain(quatro);
    // Os dois "mais pedidos juntos" com o lanche: só o que ainda está à venda no totem aparece.
    const sugere = await combinaComNoTotem(totemDb, t, lanche, { juntos: new Map([[lanche, [tres, quatro]]]) });
    expect(sugere).toContain(quatro);
    expect(sugere).not.toContain(tres);
    // A vitrine (as fotos do descanso) usa os mesmos itens do cardápio do totem: com foto nos dois, só o que está à venda.
    const itens = (await cardapioDoTotem(totemDb, t, { pix: pixDoTotem })).itens;
    const descanso = fotosDoDescanso(itens, new Set([tres, quatro]));
    expect(descanso).toContain(quatro);
    expect(descanso).not.toContain(tres);
  });
});

describe("revisão do PR 622 (L3): exatamente N porções livres e um pedido de 1 vindo de uma tela antiga", () => {
  /** O que um "Pagar" recusado poderia ter gravado (o arquivo roda sozinho no banco dele). */
  const tudo = async () =>
    (
      await sql<{ pedidos: number; online: number; cobrancas: number; reservas: number; movimentos: number }>`SELECT
        (SELECT count(*)::int FROM pedido) AS pedidos, (SELECT count(*)::int FROM loja_pedido) AS online,
        (SELECT count(*)::int FROM loja_pagamento) AS cobrancas, (SELECT count(*)::int FROM estoque_reserva) AS reservas,
        (SELECT count(*)::int FROM estoque_movimento) AS movimentos`.execute(db)
    ).rows[0]!;

  it("com 3 livres e N = 3: o Pagar do totem (Pix e maquininha) e o do app recusam 1 sem gravar nada; o balcão vende as 3", async () => {
    const doce = await brownie("3");
    const t = await novoTotem();
    // A tela de antes ainda mostrava o brownie; o cardápio de agora já diz que acabou.
    expect(await doCardapioDoTotem(t, doce)).toBe("esgotado");
    const maquininha = new ProvedorCartaoPresencialSimulado(totemDb);
    await ligarMaquininhaAoTotem(db, socio, maquininha.nome, { totemId: t.id, terminal: `PAX_A910__SNR3${s.toUpperCase()}${++n}` });
    const antes = await tudo();
    const umDoce = { modo: "aqui", itens: [{ produtoId: doce, quantidade: 1 }], totalVistoCentavos: DOCE };
    const recusa = "Tire do pedido o que não está disponível (ou troque a escolha).";
    expect((await erroDe(pagarNoTotem(totemDb, t, { ...umDoce, chave: `totem-${randomUUID()}` }, pixDoTotem))).message).toBe(recusa);
    expect((await erroDe(pagarComCartaoNoTotem(totemDb, t, { ...umDoce, chave: `totem-${randomUUID()}` }, maquininha))).message).toBe(recusa);
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    try {
      const corpo = { chave: `r3-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: doce, quantidade: 1 }], cliente: { ...CLIENTE, telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: DOCE };
      expect((await erroDe(pagarPedidoOnline(loja, corpo, { contaId: null }, new ProvedorPixSimulado(db)))).message).toMatch(/não está disponível/);
    } finally {
      await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
    }
    // Nada gravado: nenhum pedido, pedido online, cobrança, reserva ou movimento de estoque.
    expect(await tudo()).toEqual(antes);
    // O balcão vende as 3 (a regra é só do app e do totem) e o estoque baixa as 3, uma vez.
    const balcao = await abrirPedido(db, atendente, { tipo: "balcao" });
    const item = await lancarItem(db, atendente, { pedidoId: balcao.pedidoId, produtoId: doce, quantidade: 3 });
    const envio = await enviarRodada(db, atendente, { pedidoId: balcao.pedidoId, rodadaId: item.rodadaId });
    expect(envio.repetido).toBe(false);
    expect((await cardapioDaUnidade(db, t.unidadeId, "loja")).find((i) => i.id === doce)!.situacao).toBe("esgotado");
    expect((await tudo()).movimentos).toBe(antes.movimentos + 1);
  });
});

