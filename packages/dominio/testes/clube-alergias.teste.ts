/**
 * Clube E-MOTION, parte 5a (S12, RC-21 §5a; decisão 0072, H11, H24, H32 a H34 e H90 a H95; migração 0102). Contra
 * PostgreSQL real, com os papéis da implantação: o "Pagar", a conta e a cópia pela loja (`erp_loja`), a confirmação do
 * pagamento e as telas da produção pela gestão (`erp_app`), o worker (`erp_worker`). Só dados fictícios (CPF de teste).
 * Cobre: o "para quem" gravado no item (com a hora do banco, só de inserção, só antes da cozinha, só com alergia); o alerta
 * no ticket que já existe (só nos itens do titular, só os nomes; "outra" vira "perguntar ao cliente"; some ao tirar as
 * alergias, ao sair do Clube e com o pedido encerrado); RC-01 (um ticket por tipo, uma baixa, aviso repetido não gera nada);
 * o aviso do cardápio (os códigos da ficha; a conta do aviso); o carrinho guardado sem o "para quem"; a cópia dos dados
 * (CPF completo só para a própria conta, os pontos, os pedidos, o registro, os limites); os papéis.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  avisoDeAlergiaNoCardapio,
  cancelarPedidoOnlinePago,
  cardapioOnline,
  conferirEstoque,
  contaDaSessao,
  copiaDosDadosDaConta,
  COPIA_BLOQUEADA,
  cpfFicticio,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  guardarNaContaDoCliente,
  LIMITES_DA_COPIA,
  mudarAlergiasDoClube,
  pagarPedidoOnline,
  ALERTAS_INDISPONIVEIS,
  apagarContaDoCliente,
  AVISO_PODE_VARIAR,
  painelDaProducao,
  tarefasDoClubeNoWorker,
  DIAS_DA_ESCOLHA_PARA_QUEM,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  sairDoClube,
  salvarAlergenicosDoIngrediente,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  SESSAO_TERMINOU,
  textoDoAlertaDeAlergia,
  tratarAvisoPix,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DAS_ALERGIAS,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import type { CartaoNaTela } from "../src/producao-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, chaveDe, encerrarOsAbertos, naMesmaJanela, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let app: Banco;
let worker: Banco;
let socio: Ator;
let gerente: Ator;
let supervisor: Ator;
let pix: ProvedorPixSimulado;
let prato: number;
let suco: number;
let bolo: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS = { ligado: true, descontoPb: 0, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 1, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua das Flores", numero: "123", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const negado = /permission denied|permissão negada/;

async function erroDe(p: Promise<unknown>): Promise<{ codigo?: string; code?: string; message: string; hint?: string }> {
  try {
    await p;
  } catch (e) {
    return e as { codigo?: string; code?: string; message: string };
  }
  throw new Error("era esperado um erro");
}

function bancoDoApp(papel: "erp_app" | "erp_worker" = "erp_app"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, 3);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoApp();
  worker = bancoDoApp("erp_worker");
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  loja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  const almoco = (await salvarCategoria(db, socio, { nome: `Almoço Alergias ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Alergias ${s}`, area: "cozinha" })).id;
  const forno = (await salvarTipoDeProducao(db, socio, { nome: `Forno Alergias ${s}`, area: "cozinha" })).id;
  // A farinha tem glúten; o ovo, ovos (conferidos, como a tela faria).
  const farinha = (await salvarIngrediente(db, socio, { nome: nome("Farinha Alergias"), unidadeBase: "g", area: "cozinha" })).id;
  const ovo = (await salvarIngrediente(db, socio, { nome: nome("Ovo Alergias"), unidadeBase: "g", area: "cozinha" })).id;
  const catalogo = (await sql<{ codigo: string }>`SELECT codigo FROM alergenico WHERE ativo`.execute(db)).rows.map((x) => x.codigo);
  for (const [i, contem] of [
    [farinha, ["gluten"]],
    [ovo, ["ovos"]],
  ] as const)
    await salvarAlergenicosDoIngrediente(db, socio, { ingredienteId: i, contem: [...contem], tracos: [], conferidoEmVisto: null, catalogoVisto: catalogo });
  for (const i of [farinha, ovo]) await registrarEntrada(db, socio, { itens: [{ ingredienteId: i, quantidade: "50000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Alergias"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Alergias"), categoriaId: almoco, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  bolo = (await salvarProduto(db, socio, { nome: nome("Bolo Alergias"), categoriaId: almoco, precoCentavos: 1500, tipoProducaoId: forno, tempoPreparoMin: 5 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: farinha, quantidade: "100" }] } });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: suco, receita: { rende: "1", itens: [{ ingredienteId: ovo, quantidade: "1" }] } });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: bolo, receita: { rende: "1", itens: [{ ingredienteId: farinha, quantidade: "50" }, { ingredienteId: ovo, quantidade: "20" }] } });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarRegrasDoClube(db, socio, REGRAS);
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `alergias-${s}`);
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  for (const b of [loja, app, worker]) await b.destroy();
  await db.destroy();
});

async function novaConta() {
  const email = `alergias.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Alergias ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
const ip = () => `198.51.100.${++n % 250}`;
async function membro(alergias: { alergenicos: string[]; outra: boolean } | null, cpf = cpfFicticio()) {
  const c = await novaConta();
  await entrarNoClube(
    loja,
    c.segredo,
    {
      cpf,
      nascimento: "1990-05-10",
      cep: "36010-010",
      endereco: { ...ENDERECO, complemento: complementoDeTeste() },
      ...(alergias ? { alergias } : {}),
      aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, ...(alergias ? { alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } : {}) },
    },
    { ip: ip() },
  );
  return { ...c, cpf };
}
type Item = { produtoId: number; quantidade: number; para?: "titular" | "outra" };

/** Revisa, paga e confirma (o aviso tratado pela gestão). Devolve o pedido e o aviso (para mandar de novo). */
async function pedirEConfirmar(c: Conta | null, itens: Item[]) {
  const semPara = itens.map(({ para: _p, ...i }) => i);
  const rev = await revisarPedidoOnline(loja, { chave: chaveDe(`alergias-${s}`), receber: "retirada", itens: semPara }, { contaId: c?.contaId ?? null, pagamentoNoAmbiente: true });
  const chave = chaveDe(`alergias-${s}`);
  const corpo = { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos, ...(c ? {} : { cliente: { nome: "Convidado Alergias", telefone: telefoneDeTeste() } }) };
  await pagarPedidoOnline(loja, corpo, { contaId: c?.contaId ?? null, segredoDaConta: c?.segredo ?? null }, pix, null);
  const o = (
    await sql<{ pedido_id: number; txid: string }>`
      SELECT o.pedido_id, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  const aviso = (await pix.pagar(o.txid)).aviso;
  expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["pago"]);
  return { pedidoId: o.pedido_id, aviso };
}
const itensDoPedido = async (pedidoId: number) =>
  (
    await sql<{ id: number; produto_id: number }>`SELECT i.id, i.produto_id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows;
const paraQuem = async (pedidoId: number) =>
  (
    await sql<{ produto_id: number; para: string; depois_do_item: boolean }>`
      SELECT i.produto_id, q.para, q.em >= i.lancado_em AS depois_do_item FROM pedido_item_para_quem q JOIN pedido_item i ON i.id = q.pedido_item_id
      JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} ORDER BY i.id`.execute(db)
  ).rows;
/** Os cartões do pedido na visão da gestão (a mesma montagem dos tablets), pelo papel do aplicativo. */
const cartoesDoPedido = async (pedidoId: number): Promise<CartaoNaTela[]> => (await painelDaProducao(app, supervisor)).cartoes.filter((c) => c.pedidoId === pedidoId);
/** O alerta de cada produto do pedido, como a cozinha vê (nulo: sem alerta). */
async function alertas(pedidoId: number): Promise<Record<number, (string | null)[]>> {
  const r: Record<number, (string | null)[]> = {};
  const ids = new Map((await itensDoPedido(pedidoId)).map((i) => [i.id, i.produto_id]));
  for (const c of await cartoesDoPedido(pedidoId)) for (const i of c.itens) (r[ids.get(i.pedidoItemId)!] ??= []).push(i.alerta);
  return r;
}
const ticketsDoPedido = async (pedidoId: number) =>
  (
    await sql<{ n: number; itens: number }>`
      SELECT count(DISTINCT t.id)::int AS n, count(ti.id)::int AS itens FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id
      JOIN producao_ticket_item ti ON ti.ticket_id = t.id WHERE r.pedido_id = ${pedidoId}`.execute(db)
  ).rows[0]!;
/** Revisa e paga pelo Pix, sem pagar ainda: a rodada espera (o pedido e o txid). */
async function pedirSemPagar(c: Conta | null, itens: Item[]) {
  const semPara = itens.map(({ para: _p, ...i }) => i);
  const rev = await revisarPedidoOnline(loja, { chave: chaveDe(`alergias-${s}`), receber: "retirada", itens: semPara }, { contaId: c?.contaId ?? null, pagamentoNoAmbiente: true });
  const chave = chaveDe(`alergias-${s}`);
  const corpo = { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos, ...(c ? {} : { cliente: { nome: "Convidado Alergias", telefone: telefoneDeTeste() } }) };
  await pagarPedidoOnline(loja, corpo, { contaId: c?.contaId ?? null, segredoDaConta: c?.segredo ?? null }, pix, null);
  return (
    await sql<{ pedidoId: number; txid: string }>`
      SELECT o.pedido_id AS "pedidoId", lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
}
const baixasDoPedido = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}`.execute(db)).rows[0]!.n;

describe("revisão do PR 470, BAIXO 2: a sessão acaba no meio do \"Pagar\"", () => {
  it("a conferência da alergia sem sessão válida recusa o \"Pagar\" (sem pedido, sem cobrança); a função devolve nulo, não falso", async () => {
    const m = await membro({ alergenicos: ["ovos"], outra: false });
    expect((await sql<{ x: boolean | null }>`SELECT loja_clube_tem_alergia(${m.segredo}) AS x`.execute(loja)).rows[0]!.x).toBe(true);
    const semAlergia = await novaConta();
    expect((await sql<{ x: boolean | null }>`SELECT loja_clube_tem_alergia(${semAlergia.segredo}) AS x`.execute(loja)).rows[0]!.x).toBe(false);
    expect((await sql<{ x: boolean | null }>`SELECT loja_clube_tem_alergia(${randomUUID().replace(/-/g, "").padEnd(43, "a")}) AS x`.execute(loja)).rows[0]!.x).toBeNull();
    // O "Pagar" parado logo depois de ler o contato da conta (na trava da conta, passo 4b), a sessão termina e ele segue até a
    // conferência da alergia.
    const itens = [{ produtoId: suco, quantidade: 1, para: "titular" as const }];
    const rev = await revisarPedidoOnline(loja, { chave: `alergias-${s}-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: suco, quantidade: 1 }] }, { contaId: m.contaId, pagamentoNoAmbiente: true });
    const chave = `alergias-${s}-${randomUUID()}`;
    const trava = `loja_cliente:conta:${m.contaId}`;
    let soltar!: () => void;
    const solto = new Promise<void>((ok) => (soltar = ok));
    let pegou!: () => void;
    const pegouTrava = new Promise<void>((ok) => (pegou = ok));
    const segurando = db.connection().execute(async (c) => {
      await sql`SELECT pg_advisory_lock(hashtext(${trava}))`.execute(c);
      pegou();
      await solto;
      await sql`SELECT pg_advisory_unlock(hashtext(${trava}))`.execute(c);
    });
    await pegouTrava;
    let pagando: Promise<unknown> | undefined;
    try {
      pagando = pagarPedidoOnline(loja, { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: m.contaId, segredoDaConta: m.segredo }, pix, null);
      pagando.catch(() => undefined);
      // Espera o "Pagar" chegar na trava (ele já leu o contato pela sessão).
      for (let i = 0; i < 200; i++) {
        const esperando = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`.execute(db)).rows[0]!.n;
        if (esperando > 0) break;
        await new Promise((ok) => setTimeout(ok, 25));
      }
      await sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id = ${m.contaId} AND encerrada_em IS NULL`.execute(db);
    } finally {
      soltar();
      await segurando;
    }
    await expect(pagando!).rejects.toMatchObject({ codigo: "nao_autenticado", message: SESSAO_TERMINOU });
    // Nada ficou: nem o pedido online, nem a cobrança.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = ${chave}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.conta_id = ${m.contaId}`.execute(db)).rows[0]!.n).toBe(0);
  });
});

describe("o texto do alerta e o aviso do cardápio", () => {
  it("só os nomes das alergias; 'outra' vira 'perguntar ao cliente'", () => {
    expect(textoDoAlertaDeAlergia(["Glúten", "Ovos"], false)).toBe("ALERGIA: glúten, ovos");
    expect(textoDoAlertaDeAlergia([], true)).toBe("ALERGIA: perguntar ao cliente");
    expect(textoDoAlertaDeAlergia(["Castanhas e nozes"], true)).toBe("ALERGIA: castanhas e nozes; outra: perguntar ao cliente");
  });
  it("o aviso do cardápio cruza a ficha com o que a pessoa marcou (contém, traços, se pedir) e nunca diz 'não contém'", () => {
    const nomes = new Map([
      ["gluten", "Glúten"],
      ["ovos", "Ovos"],
      ["leite", "Leite"],
    ]);
    const conferido = { conferido: true, contem: ["gluten"], tracos: ["ovos"], opcionais: ["leite"] };
    expect(avisoDeAlergiaNoCardapio(conferido, ["gluten", "ovos", "leite"], nomes)).toBe(
      "Atenção, você marcou alergia: contém glúten; pode conter traços de ovos; pode ter leite conforme o que você escolher.",
    );
    expect(avisoDeAlergiaNoCardapio(conferido, ["soja"], nomes)).toBeNull();
    expect(avisoDeAlergiaNoCardapio(conferido, [], nomes)).toBeNull();
    // Ficha em conferência: sempre um aviso (nunca "não contém").
    expect(avisoDeAlergiaNoCardapio({ conferido: false, contem: [], tracos: [], opcionais: [] }, ["soja"], nomes)).toMatch(/em conferência/);
    // Revisão do PR 404, item 4: com tamanho, adicional ou combo, o aviso diz que pode variar (mesmo sem nada em comum).
    expect(avisoDeAlergiaNoCardapio(conferido, ["soja"], nomes, true)).toBe(AVISO_PODE_VARIAR);
    expect(avisoDeAlergiaNoCardapio(conferido, ["gluten"], nomes, true)).toBe(`Atenção, você marcou alergia: contém glúten. ${AVISO_PODE_VARIAR}`);
    expect(avisoDeAlergiaNoCardapio(conferido, [], nomes, true)).toBeNull();
  });
  it("o cardápio online traz só os códigos da ficha e se está conferida (sem ids, ingredientes nem pendências)", async () => {
    const c = await cardapioOnline(loja, { pagamentoNoAmbiente: true });
    const p = c.itens.find((i) => i.id === bolo)!;
    expect(p.alergenicos).toEqual({ conferido: true, contem: ["gluten", "ovos"], tracos: [], opcionais: [] });
    expect(c.itens.find((i) => i.id === prato)!.alergenicos).toEqual({ conferido: true, contem: ["gluten"], tracos: [], opcionais: [] });
    expect(JSON.stringify(p.alergenicos)).not.toMatch(/Farinha|Ovo Alergias|ingrediente/i);
  });
});

describe("o 'para quem' no pedido (H32, H34) e o alerta na cozinha (H33)", () => {
  it("membro com glúten e ovos: o titular tem o alerta, o 'para outra pessoa' não; um ticket por tipo e uma baixa (RC-01)", async () => {
    const m = await membro({ alergenicos: ["ovos", "gluten"], outra: false });
    const { pedidoId, aviso } = await pedirEConfirmar(m, [
      { produtoId: prato, quantidade: 1, para: "titular" },
      { produtoId: suco, quantidade: 2, para: "outra" },
      { produtoId: bolo, quantidade: 1 },
    ]);
    // A escolha gravada no item, com a hora do banco; sem a escolha, o titular.
    expect(await paraQuem(pedidoId)).toEqual([
      { produto_id: prato, para: "titular", depois_do_item: true },
      { produto_id: suco, para: "outra", depois_do_item: true },
      { produto_id: bolo, para: "titular", depois_do_item: true },
    ]);
    // Na ordem do catálogo (glúten antes de ovos), só os nomes.
    expect(await alertas(pedidoId)).toEqual({ [prato]: ["ALERGIA: glúten, ovos"], [suco]: [null], [bolo]: ["ALERGIA: glúten, ovos"] });
    const cartoes = await cartoesDoPedido(pedidoId);
    // O alerta tem só os nomes das alergias (o rótulo do cartão é o de sempre: o nome do pedido).
    for (const c of cartoes) for (const i of c.itens) expect(i.alerta ?? "").not.toContain("Cliente");
    // RC-01: os tickets de sempre (2 tipos: chapa e forno), uma baixa só; o aviso repetido não gera nada.
    expect(await ticketsDoPedido(pedidoId)).toEqual({ n: 2, itens: 3 });
    expect(await baixasDoPedido(pedidoId)).toBe(1);
    expect((await tratarAvisoPix(app, pix, aviso)).resultados).not.toEqual(["pago"]);
    expect(await ticketsDoPedido(pedidoId)).toEqual({ n: 2, itens: 3 });
    expect(await baixasDoPedido(pedidoId)).toBe(1);
  });

  it("'outra alergia' vira 'perguntar ao cliente'; com a lista, as duas coisas", async () => {
    const so = await membro({ alergenicos: [], outra: true });
    expect(await alertas((await pedirEConfirmar(so, [{ produtoId: prato, quantidade: 1 }])).pedidoId)).toEqual({ [prato]: ["ALERGIA: perguntar ao cliente"] });
    const ambas = await membro({ alergenicos: ["leite"], outra: true });
    expect(await alertas((await pedirEConfirmar(ambas, [{ produtoId: prato, quantidade: 1 }])).pedidoId)).toEqual({ [prato]: ["ALERGIA: leite; outra: perguntar ao cliente"] });
  });

  it("sem alergia, sem Clube ou convidado: nada gravado e nenhum alerta ('para outra' do navegador é ignorado)", async () => {
    const semAlergia = await membro(null);
    const naoMembro = await novaConta();
    for (const c of [semAlergia, naoMembro, null]) {
      const { pedidoId } = await pedirEConfirmar(c, [{ produtoId: prato, quantidade: 1, para: "outra" }]);
      expect(await paraQuem(pedidoId)).toEqual([]);
      expect(await alertas(pedidoId)).toEqual({ [prato]: [null] });
    }
  });

  it("o alerta é lido na hora: some ao tirar as alergias, ao sair do Clube e com o pedido encerrado; nada muda no ticket", async () => {
    const a = await membro({ alergenicos: ["gluten"], outra: false });
    const p1 = (await pedirEConfirmar(a, [{ produtoId: prato, quantidade: 1 }])).pedidoId;
    expect(await alertas(p1)).toEqual({ [prato]: ["ALERGIA: glúten"] });
    await mudarAlergiasDoClube(loja, a.segredo, { alergias: { alergenicos: ["gluten", "soja"], outra: false }, versao: VERSAO_DO_ACEITE_DAS_ALERGIAS });
    expect(await alertas(p1)).toEqual({ [prato]: ["ALERGIA: glúten, soja"] });
    await mudarAlergiasDoClube(loja, a.segredo, { alergias: null });
    expect(await alertas(p1)).toEqual({ [prato]: [null] });

    const b = await membro({ alergenicos: ["ovos"], outra: false });
    const p2 = (await pedirEConfirmar(b, [{ produtoId: suco, quantidade: 1 }])).pedidoId;
    expect(await alertas(p2)).toEqual({ [suco]: ["ALERGIA: ovos"] });
    await sairDoClube(loja, b.segredo, { confirmar: true });
    expect(await alertas(p2)).toEqual({ [suco]: [null] });
    // Segunda camada: mesmo com uma alergia que sobrasse de quem saiu (forjada aqui, com os gatilhos desligados, só no banco
    // de teste), a conta que não é membro ativo não tem alerta.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO clube_membro_alergia (conta_id, alergenicos) VALUES (${b.contaId}, ARRAY['ovos'])`.execute(trx);
    });
    expect(await alertas(p2)).toEqual({ [suco]: [null] });
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`DELETE FROM clube_membro_alergia WHERE conta_id = ${b.contaId}`.execute(trx);
    });

    const c = await membro({ alergenicos: ["ovos"], outra: false });
    const p3 = (await pedirEConfirmar(c, [{ produtoId: suco, quantidade: 1 }])).pedidoId;
    const ids = (await sql<{ id: string }>`SELECT ti.id::text FROM producao_ticket_item ti JOIN producao_ticket t ON t.id = ti.ticket_id JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${p3}`.execute(db)).rows.map((x) => x.id);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_alertas_de_alergia(${ids}::bigint[])`.execute(app)).rows[0]!.n).toBe(1);
    await cancelarPedidoOnlinePago(app, gerente, { pedidoId: p3, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `cancelar-${randomUUID()}` }, { pix, cartao: null });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_alertas_de_alergia(${ids}::bigint[])`.execute(app)).rows[0]!.n).toBe(0);
    // O ticket não guarda alergia nenhuma (a descrição é a de sempre).
    expect((await sql<{ d: string }>`SELECT string_agg(descricao, ' ') AS d FROM producao_ticket_item WHERE id = ANY(${ids}::bigint[])`.execute(db)).rows[0]!.d).not.toMatch(/ALERGIA:/);
  });

  it("ticket de mais de 12 horas não tem alerta (a janela das telas)", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    const { pedidoId } = await pedirEConfirmar(m, [{ produtoId: prato, quantidade: 1 }]);
    const ids = (await sql<{ id: string }>`SELECT ti.id::text FROM producao_ticket_item ti JOIN producao_ticket t ON t.id = ti.ticket_id JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`.execute(db)).rows.map((x) => x.id);
    const conta = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM producao_alertas_de_alergia(${ids}::bigint[])`.execute(app)).rows[0]!.n;
    expect(await conta()).toBe(1);
    // Só no banco de teste, pelo superusuário com os gatilhos desligados: o ticket "nasceu" há 13 horas.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE producao_ticket SET criado_em = clock_timestamp() - interval '13 hours' WHERE id IN (SELECT ticket_id FROM producao_ticket_item WHERE id = ANY(${ids}::bigint[]))`.execute(trx);
    });
    expect(await conta()).toBe(0);
  });

  it("H34: a escolha não muda nem nasce depois de ir para a cozinha; só de inserção; a hora é a do banco", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    const { pedidoId } = await pedirEConfirmar(m, [{ produtoId: prato, quantidade: 1, para: "outra" }]);
    const [item] = await itensDoPedido(pedidoId);
    expect((await erroDe(sql`UPDATE pedido_item_para_quem SET para = 'titular' WHERE pedido_item_id = ${item!.id}`.execute(db))).message).toMatch(/não pode|alter/i);
    // Apagar, só pela limpeza do banco: o gatilho recusa sem a marca das funções de limpeza. A marca é um parâmetro que quem tem
    // a tabela poderia ligar com SET; a proteção de verdade é nenhum papel do sistema ter DELETE na tabela (teste dos papéis).
    expect((await erroDe(sql`DELETE FROM pedido_item_para_quem WHERE pedido_item_id = ${item!.id}`.execute(db))).message).toMatch(/só sai pela limpeza/);
    // Um item de outra rodada já enviada, sem escolha: recusado (mesmo pela loja, que é quem grava).
    const outro = (await pedirEConfirmar(await membro(null), [{ produtoId: prato, quantidade: 1 }])).pedidoId;
    const [semEscolha] = await itensDoPedido(outro);
    const e = await erroDe(sql`INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (${semEscolha!.id}, 'outra')`.execute(loja));
    expect(e.message).toMatch(/antes de o item ir para a cozinha/);
    // A hora vem do banco, mesmo se quem grava mandar outra (o gatilho vale para todos; aqui pelo banco de teste, porque a loja
    // só grava direto a escolha de um pedido da loja online, com loja_pedido: H195 da 0072, revisão do PR 419).
    const pid = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES ((SELECT id FROM site_unidade), 'retirada', 'delivery', 'Hora Alergias', ${socio.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    const rid = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pid}, 1, ${socio.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    const iid = (await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por) VALUES (${rid}, ${prato}, 1, ${socio.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    expect((await erroDe(sql`INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (${iid}, 'titular')`.execute(loja))).message).toMatch(/fora da loja online/);
    await sql`INSERT INTO pedido_item_para_quem (pedido_item_id, para, em) VALUES (${iid}, 'titular', '2001-01-01')`.execute(db);
    expect((await sql<{ ok: boolean }>`SELECT em > now() - interval '1 minute' AS ok FROM pedido_item_para_quem WHERE pedido_item_id = ${iid}`.execute(db)).rows[0]!.ok).toBe(true);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pid}, 'cancelado', ${socio.usuarioId})`.execute(db);
  });

  it("o carrinho guardado na conta não guarda o 'para quem'", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    await guardarNaContaDoCliente(loja, m.segredo, { carrinho: [{ produtoId: prato, quantidade: 1, para: "outra" }] });
    expect((await sql<{ c: unknown }>`SELECT carrinho AS c FROM cliente_dados WHERE conta_id = ${m.contaId}`.execute(db)).rows[0]!.c).toEqual([{ produtoId: prato, quantidade: 1 }]);
  });
});

describe("Segurança S8a (migração 0221): a loja só marca 'para quem' nos itens do pedido que grava agora", () => {
  const SO_DO_PROPRIO = /só grava "para quem" nos itens do pedido que ela grava agora \(o do próprio cliente\)/;
  const marcarOutra = (...itens: number[]) =>
    sql`INSERT INTO pedido_item_para_quem (pedido_item_id, para) SELECT x, 'outra' FROM unnest(${itens}::int[]) x`.execute(loja);
  const recusado = async (p: Promise<unknown>) => {
    const e = await erroDe(p);
    expect(e.message).toMatch(SO_DO_PROPRIO);
    expect(e.code).toBe("42501");
  };

  it("o ataque: 'outra' no item de outro cliente esperando o Pix (sem a escolha gravada) é recusado; pago, a cozinha tem o alerta", async () => {
    // Um membro sem alergia no "Pagar" (os itens ficam sem a escolha) que registra a alergia antes de pagar: a cozinha tem de ver
    // o alerta no item dele. Antes da 0221 a loja gravava 'outra' nesse item e o alerta não ia.
    const m = await membro(null);
    const o = await pedirSemPagar(m, [{ produtoId: prato, quantidade: 1 }]);
    expect(await paraQuem(o.pedidoId)).toEqual([]);
    await mudarAlergiasDoClube(loja, m.segredo, { alergias: { alergenicos: ["gluten"], outra: false }, versao: VERSAO_DO_ACEITE_DAS_ALERGIAS });
    const [item] = await itensDoPedido(o.pedidoId);
    await recusado(marcarOutra(item!.id));
    expect(await paraQuem(o.pedidoId)).toEqual([]);
    const aviso = (await pix.pagar(o.txid)).aviso;
    expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["pago"]);
    expect(await alertas(o.pedidoId)).toEqual({ [prato]: ["ALERGIA: glúten"] });
  });

  it("vários itens de vários clientes num INSERT só (convidado e conta): recusado, nenhum marcado", async () => {
    const a = await pedirSemPagar(null, [{ produtoId: prato, quantidade: 1 }, { produtoId: suco, quantidade: 1 }]);
    const b = await pedirSemPagar(await novaConta(), [{ produtoId: bolo, quantidade: 1 }]);
    const itens = [...(await itensDoPedido(a.pedidoId)), ...(await itensDoPedido(b.pedidoId))].map((i) => i.id);
    expect(itens).toHaveLength(3);
    await recusado(marcarOutra(...itens));
    expect([...(await paraQuem(a.pedidoId)), ...(await paraQuem(b.pedidoId))]).toEqual([]);
    for (const o of [a, b]) {
      const aviso = (await pix.pagar(o.txid)).aviso;
      expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["pago"]);
    }
  });
});

describe("Segurança S8b (migração 0222), achado A1 da revisão do PR 777: o fim do Clube de outro cliente", () => {
  it("o pedido do membro com glúten já na cozinha: o fim de TODOS os membros num comando só é recusado; o alerta continua", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    const { pedidoId } = await pedirEConfirmar(m, [{ produtoId: prato, quantidade: 1 }]);
    expect((await ticketsDoPedido(pedidoId)).n).toBeGreaterThan(0);
    expect(await alertas(pedidoId)).toEqual({ [prato]: ["ALERGIA: glúten"] });
    const todos = sql`INSERT INTO clube_membro_fim (membro_id, motivo)
      SELECT x.id, 'cliente' FROM clube_membro x WHERE NOT EXISTS (SELECT 1 FROM clube_membro_fim f WHERE f.membro_id = x.id)`;
    const outra = await novaConta();
    for (const segredo of [null, outra.segredo]) {
      const e = await erroDe(
        loja.transaction().execute(async (trx) => {
          if (segredo) await sql`SELECT set_config('erp.loja_sessao', ${segredo}, true)`.execute(trx);
          await todos.execute(trx);
        }),
      );
      expect(e.message).toMatch(/só encerra vínculo do próprio cliente/);
      expect(e.code).toBe("42501");
    }
    expect(await alertas(pedidoId)).toEqual({ [prato]: ["ALERGIA: glúten"] });
  });
});

describe("a escolha só até a cozinha terminar (H96, revisão do PR 404, item 2)", () => {
  const escolhas = async (pedidoId: number) => (await paraQuem(pedidoId)).length;
  const limpezas = async () => (await sql<{ motivo: string; linhas: number }>`SELECT motivo, linhas FROM pedido_item_para_quem_limpeza ORDER BY id`.execute(db)).rows;
  it("sai ao tirar as alergias, ao sair do Clube e ao apagar a conta; a limpeza fica registrada só com o número", async () => {
    const a = await membro({ alergenicos: ["gluten"], outra: false });
    const pa = (await pedirEConfirmar(a, [{ produtoId: prato, quantidade: 1 }, { produtoId: suco, quantidade: 1, para: "outra" }])).pedidoId;
    const b = await membro({ alergenicos: ["ovos"], outra: false });
    const pb = (await pedirEConfirmar(b, [{ produtoId: suco, quantidade: 1, para: "outra" }])).pedidoId;
    const c = await membro({ alergenicos: ["ovos"], outra: false });
    const pc = (await pedirEConfirmar(c, [{ produtoId: suco, quantidade: 1 }])).pedidoId;
    const antes = (await limpezas()).length;
    await mudarAlergiasDoClube(loja, a.segredo, { alergias: null });
    expect(await escolhas(pa)).toBe(0);
    expect(await escolhas(pb)).toBe(1);
    await sairDoClube(loja, b.segredo, { confirmar: true });
    expect(await escolhas(pb)).toBe(0);
    await apagarContaDoCliente(loja, c.segredo, { confirmar: true });
    expect(await escolhas(pc)).toBe(0);
    // Tirado do Clube pelo gerente (clube_alteracao_tirar, da reconferência): as alergias saem e as escolhas também. A alteração
    // para conferir é montada no banco de teste (com os gatilhos desligados só na inserção); "Tirar do Clube" é o de verdade.
    const d = await membro({ alergenicos: ["leite"], outra: false });
    const pd = (await pedirEConfirmar(d, [{ produtoId: suco, quantidade: 1, para: "outra" }])).pedidoId;
    const alteracao = await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      return (await sql<{ id: string }>`INSERT INTO clube_alteracao_conferencia (conta_id, mudou) VALUES (${d.contaId}, 'telefone') RETURNING id::text`.execute(trx)).rows[0]!.id;
    });
    await sql`SELECT clube_alteracao_tirar(${alteracao}::bigint, ${gerente.usuarioId}, null)`.execute(app);
    expect(await escolhas(pd)).toBe(0);
    expect((await limpezas()).slice(antes)).toEqual([
      { motivo: "alergias_saiu", linhas: 2 },
      { motivo: "alergias_saiu", linhas: 1 },
      { motivo: "alergias_saiu", linhas: 1 },
      { motivo: "alergias_saiu", linhas: 1 },
    ]);
    // O registro não tem pedido, item nem conta.
    expect((await sql<{ c: string }>`SELECT string_agg(column_name::text, ',' ORDER BY ordinal_position) AS c FROM information_schema.columns WHERE table_name = 'pedido_item_para_quem_limpeza'`.execute(db)).rows[0]!.c).toBe("id,motivo,linhas,em");
  });

  it("o worker apaga as escolhas de pedido terminado há mais de 30 dias (não as de pedido aberto ou recente); só ele executa", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    const velho = (await pedirEConfirmar(m, [{ produtoId: prato, quantidade: 1 }])).pedidoId;
    const recente = (await pedirEConfirmar(m, [{ produtoId: prato, quantidade: 1 }])).pedidoId;
    const aberto = (await pedirEConfirmar(m, [{ produtoId: prato, quantidade: 1 }])).pedidoId;
    for (const p of [velho, recente]) await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p}, 'fechado', ${socio.usuarioId})`.execute(db);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE pedido_fim SET em = now() - make_interval(days => ${DIAS_DA_ESCOLHA_PARA_QUEM + 1}) WHERE pedido_id = ${velho}`.execute(trx);
    });
    expect((await erroDe(sql`SELECT pedido_item_para_quem_limpar(30)`.execute(app))).message).toMatch(negado);
    const tarefa = tarefasDoClubeNoWorker(worker).find((t) => /para quem/.test(t.nome))!;
    expect(await tarefa.fazer()).toEqual({ escolhas: expect.any(Number) });
    expect(await escolhas(velho)).toBe(0);
    expect(await escolhas(recente)).toBe(1);
    expect(await escolhas(aberto)).toBe(1);
    expect((await limpezas()).at(-1)!.motivo).toBe("prazo");
    // Prazo inválido: recusado.
    expect((await erroDe(sql`SELECT pedido_item_para_quem_limpar(0)`.execute(worker))).message).toMatch(/Prazo/);
  });
});

describe("a cozinha nunca cai pelo alerta (revisão do PR 404, item 5)", () => {
  it("sem a função do alerta, os cartões aparecem com \"Alertas de alergia indisponíveis: pergunte ao cliente\"", async () => {
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    const { pedidoId } = await pedirEConfirmar(m, [{ produtoId: prato, quantidade: 1 }]);
    // O worker não executa a função: a leitura falha e a tela continua.
    const cartoes = (await painelDaProducao(worker, supervisor)).cartoes.filter((c) => c.pedidoId === pedidoId);
    expect(cartoes.flatMap((c) => c.itens.map((i) => i.alerta))).toEqual([ALERTAS_INDISPONIVEIS]);
  });
});

describe("os papéis (quem lê o quê)", () => {
  it("a gestão e o worker não leem a escolha; o worker não lê o alerta; a gestão lê só pela função", async () => {
    for (const b of [app, worker]) {
      expect((await erroDe(sql`SELECT count(*) FROM pedido_item_para_quem`.execute(b))).message).toMatch(negado);
      expect((await erroDe(sql`INSERT INTO pedido_item_para_quem (pedido_item_id, para) VALUES (1, 'outra')`.execute(b))).message).toMatch(negado);
      expect((await erroDe(sql`SELECT count(*) FROM clube_membro_alergia`.execute(b))).message).toMatch(negado);
    }
    expect((await erroDe(sql`SELECT * FROM producao_alertas_de_alergia(ARRAY[9007199254740]::bigint[])`.execute(worker))).message).toMatch(negado);
    expect((await sql`SELECT * FROM producao_alertas_de_alergia(ARRAY[9007199254740]::bigint[])`.execute(app)).rows).toEqual([]);
    // A loja grava a escolha, mas não muda nem apaga; não executa a função da cozinha.
    expect((await erroDe(sql`UPDATE pedido_item_para_quem SET para = 'outra'`.execute(loja))).message).toMatch(negado);
    expect((await erroDe(sql`DELETE FROM pedido_item_para_quem`.execute(loja))).message).toMatch(negado);
    expect((await erroDe(sql`SELECT * FROM producao_alertas_de_alergia(ARRAY[9007199254740]::bigint[])`.execute(loja))).message).toMatch(negado);
  });
});

describe("a cópia dos dados (H24)", () => {
  it("a própria conta baixa tudo: a conta, os aceites, o Clube com o CPF completo, as alergias, os pontos e os pedidos; fica registrada", async () => {
    const m = await membro({ alergenicos: ["ovos", "gluten"], outra: true });
    const { pedidoId } = await pedirEConfirmar(m, [
      { produtoId: prato, quantidade: 1 },
      { produtoId: suco, quantidade: 1, para: "outra" },
    ]);
    const c = await copiaDosDadosDaConta(loja, m.segredo, {});
    expect(c.formato.versao).toBe("2026-12-29");
    expect(c.conta).toMatchObject({ nome: `Cliente Alergias ${s}`, email: m.email, funcionario: false });
    expect(c.aceites.map((a) => a.tipo).sort()).toEqual(["alergias", "clube", "conta"]);
    expect(c.clube.cadastro).toMatchObject({
      cpf: `${m.cpf.slice(0, 3)}.${m.cpf.slice(3, 6)}.${m.cpf.slice(6, 9)}-${m.cpf.slice(9)}`,
      nascimento: "1990-05-10",
      cep: "36010010",
      alergias: { nomes: ["Glúten", "Ovos"], outra: true },
    });
    expect(c.clube.participacoes).toHaveLength(1);
    expect(c.clube.pontos.saldo).toBe(35);
    expect(c.clube.pontos.extrato).toEqual([expect.objectContaining({ tipo: "ganho", pontos: 35, pedido: pedidoId })]);
    expect(c.pedidos).toHaveLength(1);
    expect(c.pedidos[0]).toMatchObject({ pedido: pedidoId, receber: "retirada", totalCentavos: 3500, pontosGanhos: 35, pagamento: "pago" });
    expect(c.pedidos[0]!.itens.map((i) => i.para)).toEqual(["titular", "outra"]);
    // Nada interno: nem o resumo nem o CPF cifrado, nem ids da equipe.
    const texto = JSON.stringify(c);
    const cifrado = (await sql<{ x: string; r: string }>`SELECT cpf_cifrado AS x, cpf_resumo::text AS r FROM clube_membro_dados WHERE conta_id = ${m.contaId}`.execute(db)).rows[0]!;
    expect(texto).not.toContain(cifrado.x);
    expect(texto).not.toContain(cifrado.r);
    expect(texto).not.toMatch(/"por"|ip_resumo|sistema\.loja/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento WHERE conta_id = ${m.contaId} AND tipo = 'copia_baixada'`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("quem não é membro recebe o Clube vazio; quem saiu, só a participação (o cadastro foi apagado)", async () => {
    const c = await novaConta();
    const x = await copiaDosDadosDaConta(loja, c.segredo, {});
    expect(x.clube).toEqual({ participacoes: [], entradaEmConferencia: [], cadastro: null, pontos: { saldo: 0, extrato: [] } });
    expect(x.vinculos).toEqual({ funcionario: [], convenios: [] });
    const m = await membro({ alergenicos: ["gluten"], outra: false });
    await sairDoClube(loja, m.segredo, { confirmar: true });
    const y = await copiaDosDadosDaConta(loja, m.segredo, {});
    expect(y.clube.cadastro).toBeNull();
    expect(y.clube.participacoes).toEqual([expect.objectContaining({ motivoDaSaida: "cliente" })]);
    expect(JSON.stringify(y)).not.toContain(m.cpf);
  });

  it("sem conta, com campo a mais ou passado o limite por conta: recusado, sem registro", async () => {
    expect((await erroDe(copiaDosDadosDaConta(loja, null, {}))).codigo).toBe("nao_autenticado");
    expect((await erroDe(copiaDosDadosDaConta(loja, "x".repeat(43), {}))).codigo).toBe("nao_autenticado");
    const c = await novaConta();
    expect((await erroDe(copiaDosDadosDaConta(loja, c.segredo, { contaId: 1 }))).codigo).toBe("dados_invalidos");
    // Janela fixa (a hora do relógio do banco): as cópias numa hora só, com uma conta nova a cada vez.
    const { e, contaId } = await naMesmaJanela(db, ["hora"], async () => {
      const outra = await novaConta();
      for (let i = 0; i < LIMITES_DA_COPIA.contaHora; i++) await copiaDosDadosDaConta(loja, outra.segredo, {});
      return { e: await erroDe(copiaDosDadosDaConta(loja, outra.segredo, {})), contaId: outra.contaId };
    });
    expect(e).toMatchObject({ codigo: "bloqueado", message: COPIA_BLOQUEADA });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_evento WHERE conta_id = ${contaId} AND tipo = 'copia_baixada'`.execute(db)).rows[0]!.n).toBe(LIMITES_DA_COPIA.contaHora);
  });

  it("o limite por dia: 10 cópias por conta (revisão do PR 404, item 6)", async () => {
    // As cópias das horas anteriores de hoje (montadas no contador do dia), no mesmo dia da cópia recusada (janela fixa).
    const recusa = await naMesmaJanela(db, ["dia"], async () => {
      const c = await novaConta();
      await sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${`copia:dia:conta:${c.contaId}`}, date_trunc('day', now()), ${LIMITES_DA_COPIA.contaDia})`.execute(db);
      return (await erroDe(copiaDosDadosDaConta(loja, c.segredo, {}))).codigo;
    });
    expect(recusa).toBe("bloqueado");
  });

  it("a cópia traz a entrada no Clube que espera a conferência (CPF completo, só para o titular) e os vínculos (revisão do PR 404, item 3)", async () => {
    const cpf = cpfFicticio();
    const dono = await membro(null, cpf);
    const outra = await novaConta();
    // O mesmo CPF numa segunda conta: a entrada fica para conferir.
    await entrarNoClube(
      loja,
      outra.segredo,
      { cpf, nascimento: "1991-03-03", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, alergias: { alergenicos: ["ovos"], outra: false }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE, alergias: VERSAO_DO_ACEITE_DAS_ALERGIAS } },
      { ip: ip() },
    ).catch(() => null);
    await sql`INSERT INTO cliente_convenio_pedido (conta_id, codigo) VALUES (${outra.contaId}, 'ABC-DEF')`.execute(db);
    const c = await copiaDosDadosDaConta(loja, outra.segredo, {});
    expect(c.clube.cadastro).toBeNull();
    expect(c.clube.entradaEmConferencia).toEqual([
      expect.objectContaining({ cpf: `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`, nascimento: "1991-03-03", alergias: { nomes: ["Ovos"], outra: false } }),
    ]);
    expect(c.vinculos).toEqual({ funcionario: [], convenios: [expect.objectContaining({ codigo: "ABC-DEF", situacao: "aguardando", empresa: null })] });
    // A outra conta (a que já estava no Clube) não vê nada desta entrada.
    expect(JSON.stringify(await copiaDosDadosDaConta(loja, dono.segredo, {}))).not.toContain("1991-03-03");
    // A função da loja recebe o segredo da sessão (revisão do PR 408, BAIXO 5): com o resumo da sessão no lugar (a loja lê os
    // resumos das sessões de todas as contas), nada.
    const resumo = (await sql<{ r: string }>`SELECT encode(resumo, 'hex') AS r FROM cliente_sessao WHERE conta_id = ${outra.contaId} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.r;
    expect((await sql`SELECT * FROM clube_entrada_da_sessao(${resumo})`.execute(loja)).rows).toEqual([]);
    expect((await sql`SELECT * FROM clube_entrada_da_sessao(${outra.segredo})`.execute(loja)).rows).toHaveLength(1);
  });

  it("a cópia de uma conta nunca traz o pedido de outra", async () => {
    const a = await membro({ alergenicos: ["gluten"], outra: false });
    const b = await membro(null);
    const pb = (await pedirEConfirmar(b, [{ produtoId: suco, quantidade: 1 }])).pedidoId;
    const ca = await copiaDosDadosDaConta(loja, a.segredo, {});
    expect(ca.pedidos.map((p) => p.pedido)).not.toContain(pb);
    expect(JSON.stringify(ca)).not.toContain(b.email);
  });
});
