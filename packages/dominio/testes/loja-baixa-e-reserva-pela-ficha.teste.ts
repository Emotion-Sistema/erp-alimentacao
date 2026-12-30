/**
 * Segurança S5 do papel da loja pública (`erp_loja`), 30/12/2026, RC-01 e RC-09 (migração 0211; decisão 0059, adendo S5).
 * Contra PostgreSQL real, com o papel real da loja (a conexão com `role=erp_loja` e as MESMAS permissões da implantação), o do
 * worker e só dados fictícios. Regra crítica de ESTOQUE.
 * A baixa e a reserva que a loja grava no próprio pedido online têm de ser EXATAMENTE o que a ficha técnica pede:
 *   - a conta do banco (loja_consumo_da_rodada) é a mesma do código, ficha por ficha: produto simples, rendimento que não divide
 *     exato (1/3), tamanho com ficha própria e sem (cai na do produto), adicional com ficha (vezes a quantidade), combo (o
 *     produto e o tamanho de cada opção), preparo dentro da ficha, preparo incompleto, ficha com pendência e produto sem ficha
 *     (sem baixa), produto
 *     sem tipo de produção (a área do ingrediente) e a soma de frações que cai exatamente no meio (arredonda para cima);
 *   - os caminhos de verdade passam: o Pix e o pagar na entrega pela loja (a reserva e a baixa conferidas);
 *   - a loja invadida (uma conexão da loja que reescreve o que o código lê do banco) é recusada: reservar a mais, baixar zero
 *     ou baixar a mais.
 * (O cartão, o convênio, a troca de pontos do Clube e a mesa têm os arquivos deles e passam com a 0211: loja-cartao, loja-convenio,
 * loja-preco, clube-*, mesa-*.)
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  CARDAPIO_MUDOU_AGORA,
  conferirEstoque,
  conferirPagamentosOnline,
  pagarPedidoOnline,
  produzirPreparo,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarGrupoDeAdicionais,
  salvarIngrediente,
  salvarPagarNaEntrega,
  salvarProduto,
  salvarTipoDeProducao,
  textoDaFichaDivergente,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, prepararDados, sessaoDeTeste, telefoneDeTeste, TODA_A_FILA } from "./apoio";

let db: Banco;
let loja: Banco;
let atacante: Banco;
let worker: Banco;
let socio: Ator;
let bairroId: number;
let pix: ProvedorPixSimulado;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b: string) => `${b} S5 ${s} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const LIGADO = { pagarNaEntrega: true, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 0 };
const DESLIGADO = { pagarNaEntrega: false, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 1 };
const ENDERECO = { rua: "Rua da Ficha Fictícia", numero: "211", complemento: "Casa 5", referencia: "Perto da praça", cep: "36099211" };


/** Ingredientes (cozinha, salvo dito) e produtos do cardápio deste arquivo. */
const ing: Record<string, number> = {};
const item: Record<string, number> = {};
const prod: Record<string, { id: number; tamanhos: { id: number }[] }> = {};
let extras: Awaited<ReturnType<typeof salvarGrupoDeAdicionais>>;
let combo: Awaited<ReturnType<typeof salvarProduto>>;
let molho: number;

/**
 * A loja invadida: uma conexão do papel da loja (o mesmo `erp_loja`, as mesmas permissões) cujo texto das consultas o "atacante"
 * reescreve. Assim o código de verdade do "Pagar" grava, com a mesma consistência de sempre, uma reserva ou uma baixa que não é a
 * da ficha (o que um processo da loja invadido faria).
 */
let reescrever: (texto: string) => string = (t) => t;
const ROTULO = `s5_atacante_${s}`;
const queryOriginal = pg.Client.prototype.query;

/** A consulta dos itens das fichas (versoesCompletas): o atacante muda a quantidade, ou some com os itens. */
const LER_ITENS = /("i"\."quantidade")(,)/;
const vezesNaFicha = (fator: number) => (t: string) => (t.includes('from "ficha_item" as "i"') ? t.replace(LER_ITENS, `$1 * ${fator} as "quantidade"$2`) : t);
/** A pendência anotada da ficha some da leitura: o código acha que a ficha pendente está completa e baixa o que ela não pede. */
const semPendencia = (t: string) => (t.includes('from "ficha_pendencia"') ? t.replace('from "ficha_pendencia" where', 'from "ficha_pendencia" where false and') : t);
/**
 * A baixa sem linhas, com o detalhamento do consumo certo: a linha do movimento não é gravada e o saldo "anda" zero (o resto da
 * baixa, o item do movimento e o total do item, segue). Só a conferência da baixa pela ficha (0211) recusa. A reposição dessa
 * baixa também some (o estado e os eventos não são gravados): sem isso, a 0216 recusa antes, na hora, a reposição de um item que
 * a baixa não tocou (Segurança S7b), e a conferência da 0211 não é medida.
 */
const EVENTO_DA_REPOSICAO = /^insert into "estoque_reposicao_evento" \((.*)\) values \((.*)\)$/;
const baixaSemLinhas = (t: string) =>
  t.includes("INSERT INTO estoque_movimento_linha")
    ? t.replace("ORDER BY x.ordem", "WHERE false ORDER BY x.ordem")
    : t.includes("UPDATE estoque_saldo s SET quantidade = s.quantidade + x.q")
      ? t.replace("SET quantidade = s.quantidade + x.q", "SET quantidade = s.quantidade + 0 * x.q")
      : t.includes("INSERT INTO estoque_reposicao_estado")
        ? t.replace(/ AS x\s+ON CONFLICT/, " AS x WHERE false ON CONFLICT")
        : EVENTO_DA_REPOSICAO.test(t)
          ? t.replace(EVENTO_DA_REPOSICAO, (_, _c, v: string) => `SELECT ${v.split(", ").map((x) => `${x}::text`).join(", ")}`)
          : t;
const semItensNaFicha = (t: string) => (t.includes('from "ficha_item" as "i"') ? t.replace('where "i"."versao_id" in', 'where false and "i"."versao_id" in') : t);
const COMECO = /^\s*begin/i;
/** Só depois da reserva (no envio), em cada tentativa: o "Pagar" reserva certo e o envio baixa errado. */
function depoisDaReserva(f: (t: string) => string) {
  let reservou = false;
  return (t: string) => {
    if (COMECO.test(t)) reservou = false;
    if (/INSERT INTO estoque_reserva_linha/i.test(t)) {
      reservou = true;
      return t;
    }
    return reservou ? f(t) : t;
  };
}

/** Só na primeira transação do "Pagar" (a ficha "muda no meio" e a segunda tentativa já lê a de agora). */
function soNaPrimeiraTentativa(f: (t: string) => string) {
  let n = 0;
  return (t: string) => {
    if (COMECO.test(t)) n++;
    return n === 1 ? f(t) : t;
  };
}
/**
 * O "Pagar" da loja invadida recusado pela conferência da ficha nas DUAS tentativas: a frase ao cliente (409, nunca 500), o
 * motivo no registro (reserva ou baixa), o alerta da gerência com os produtos e nada gravado com a chave.
 */
async function recusadoPelaFicha(p: Promise<unknown>, motivo: "reserva" | "baixa" | "consumo", produtos: number[]) {
  const registro = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'loja_online.ficha_divergente'`.execute(db)).rows[0]!.n;
  const pedidos = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido`.execute(db)).rows[0]!.n;
  let e: { code?: string; message: string } | null = null;
  let chamadas: unknown[][];
  try {
    await p;
  } catch (x) {
    e = x as typeof e;
  } finally {
    chamadas = [...registro.mock.calls];
    registro.mockRestore();
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toBe(CARDAPIO_MUDOU_AGORA);
  expect((e as unknown as { codigo?: string }).codigo).toBe("conflito");
  const logs = chamadas.map((c) => String(c[0])).filter((t) => t.includes("conferência da ficha recusou"));
  expect(logs.map((t) => JSON.parse(t) as { motivo: string; produtos: number[] })).toEqual([{ nivel: "erro", mensagem: "a conferência da ficha recusou o pedido online duas vezes seguidas", motivo, produtos }]);
  const alertas = (
    await sql<{ texto: string; dados: unknown; prioridade: string }>`SELECT texto, dados, prioridade FROM aviso WHERE tipo = 'loja_online.ficha_divergente' ORDER BY id DESC LIMIT 1`.execute(db)
  ).rows;
  expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'loja_online.ficha_divergente'`.execute(db)).rows[0]!.n).toBe(antes + 1);
  expect(alertas[0]).toEqual({ texto: textoDaFichaDivergente(produtos), dados: { produtos }, prioridade: "urgente" });
  expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido`.execute(db)).rows[0]!.n).toBe(pedidos);
}

async function recusado(p: Promise<unknown>, motivo: RegExp) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(motivo);
  expect(e!.code).toBe("42501");
}
const somaDoEstoque = async () =>
  (await sql<{ q: string }>`SELECT coalesce(sum(quantidade), 0)::text AS q FROM estoque_item WHERE id = ANY(${Object.values(item)}::int[]) OR preparo_id = ${molho}`.execute(db)).rows[0]!.q;

type Linha = { item: number; area: string; q: string };
const ordenar = (l: Linha[]) => [...l].sort((a, b) => a.item - b.item || a.area.localeCompare(b.area));
const contaDoBanco = async (rodadaId: number): Promise<Linha[]> =>
  ordenar((await sql<Linha>`SELECT item_id AS item, area, quantidade::text AS q FROM loja_consumo_por_item(${rodadaId})`.execute(db)).rows);
const linhasDaReserva = async (rodadaId: number): Promise<Linha[]> =>
  ordenar(
    (
      await sql<Linha>`SELECT l.item_id AS item, l.area, l.quantidade::text AS q FROM estoque_reserva_linha l JOIN estoque_reserva r ON r.id = l.reserva_id
        WHERE r.rodada_id = ${rodadaId}`.execute(db)
    ).rows,
  );
const saidaDaBaixa = async (rodadaId: number): Promise<Linha[]> =>
  ordenar(
    (
      await sql<Linha>`SELECT l.item_id AS item, l.area, (-sum(l.quantidade))::numeric(16,4)::text AS q FROM estoque_movimento_linha l
        JOIN pedido_rodada r ON r.movimento_id = l.movimento_id WHERE r.id = ${rodadaId} AND NOT l.automatica GROUP BY 1, 2`.execute(db)
    ).rows,
  );

type Pedido = { produtoId: number; quantidade: number; escolha?: Record<string, unknown> };
async function pixPelaLoja(banco: Banco, itens: Pedido[]) {
  const chave = `s5-pix-${randomUUID()}`;
  const corpo = { chave, receber: "retirada" as const, itens, cliente: { nome: "Cliente S5 Fictício", telefone: telefoneDeTeste() } };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: null, pagamentoNoAmbiente: true, simulacao: true });
  await pagarPedidoOnline(banco, { ...corpo, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: null }, pix);
  return (
    await sql<{ pedidoId: number; rodadaId: number; txid: string }>`
      SELECT o.pedido_id AS "pedidoId", r.id AS "rodadaId", lp.txid FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id
        JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
}
async function naEntregaPelaLoja(banco: Banco, itens: Pedido[]) {
  const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone)
    VALUES (${conta}, 'Lia Ficha Fictícia', ${`s5.${randomUUID()}@exemplo.com`}, ${telefoneDeTeste()})`.execute(db);
  const segredo = await sessaoDeTeste(db, conta);
  const corpo = { chave: `s5-entrega-${randomUUID()}`, receber: "entrega" as const, bairroId, endereco: ENDERECO, itens };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, segredoDaConta: segredo, pagamentoNoAmbiente: true, simulacao: true });
  await pagarPedidoOnline(banco, { ...corpo, forma: "na_entrega", naEntrega: { forma: "dinheiro" }, totalVistoCentavos: rev.totalCentavos }, { contaId: conta, segredoDaConta: segredo }, pix);
  return (
    await sql<{ pedidoId: number; rodadaId: number }>`SELECT o.pedido_id AS "pedidoId", r.id AS "rodadaId" FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id
      WHERE o.chave = loja_chave_resumo(${corpo.chave})`.execute(db)
  ).rows[0]!;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  worker = await bancoDoPapel(db, "erp_worker");
  // A conexão do atacante: o mesmo papel da loja, com um rótulo que só ela tem.
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_loja -c plan_cache_mode=force_generic_plan");
  u.searchParams.set("application_name", ROTULO);
  atacante = criarBanco(u.href, 3);
  pg.Client.prototype.query = function (this: pg.Client & { connectionParameters?: { application_name?: string } }, ...args: unknown[]) {
    if (this.connectionParameters?.application_name === ROTULO && typeof args[0] === "string") args[0] = reescrever(args[0]);
    return (queryOriginal as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof pg.Client.prototype.query;

  socio = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, socio, { nome: nome("Ficha") })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: nome("Chapa"), area: "cozinha" })).id;
  const bar = (await salvarTipoDeProducao(db, socio, { nome: nome("Bar"), area: "cafeteria" })).id;
  for (const [k, u2, area] of [
    ["carne", "g", "cozinha"],
    ["pao", "un", "cozinha"],
    ["farinha", "g", "cozinha"],
    ["queijo", "g", "cozinha"],
    ["bacon", "g", "cozinha"],
    ["tomate", "g", "cozinha"],
    ["laranja", "un", "cafeteria"],
    ["sal", "g", "cozinha"],
  ] as const) {
    ing[k] = (await salvarIngrediente(db, socio, { nome: nome(k), unidadeBase: u2, area })).id;
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: ing[k]!, quantidade: "100000", local: "em_uso", valorCentavos: 10_000 }] });
    item[k] = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${ing[k]!}`.execute(db)).rows[0]!.id;
  }
  const receita = (rende: string, itens: { ingredienteId?: number; preparoId?: number; quantidade: string }[], pendencias?: string[]) => ({ rende, itens, ...(pendencias ? { pendencias } : {}) });
  const p = async (k: string, dados: Record<string, unknown>) => {
    const r = await salvarProduto(db, socio, { nome: nome(k), categoriaId: cat, precoCentavos: 1000, tempoPreparoMin: 5, ...dados });
    prod[k] = r;
    return r;
  };
  // Simples: 150 g de carne e 1 pão.
  await p("burger", { tipoProducaoId: chapa });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.burger!.id, receita: receita("1", [{ ingredienteId: ing.carne!, quantidade: "150" }, { ingredienteId: ing.pao!, quantidade: "1" }]) });
  // Rendimento 3: a receita de 100 g de farinha rende 3 (33,3333 g cada, em fração exata).
  await p("torta", { tipoProducaoId: chapa });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.torta!.id, receita: receita("3", [{ ingredienteId: ing.farinha!, quantidade: "100" }]) });
  // Rendimento 2 (50 g): somada à torta, as frações têm denominadores diferentes (1/3 + 1/2).
  await p("meia", { tipoProducaoId: chapa });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.meia!.id, receita: receita("2", [{ ingredienteId: ing.farinha!, quantidade: "100" }]) });
  // Tamanhos: P com ficha própria (queijo 50); G sem ficha (cai na do produto: queijo 100).
  await p("pizza", { tipoProducaoId: chapa, tamanhos: [{ nome: "P", acrescimoCentavos: 0 }, { nome: "G", acrescimoCentavos: 500 }] });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.pizza!.id, receita: receita("1", [{ ingredienteId: ing.queijo!, quantidade: "100" }]) });
  await salvarFicha(db, socio, { tipo: "tamanho", tamanhoId: prod.pizza!.tamanhos[0]!.id, receita: receita("1", [{ ingredienteId: ing.queijo!, quantidade: "50" }]) });
  // Adicional com ficha (bacon 20 g) no burger.
  extras = await salvarGrupoDeAdicionais(db, socio, { nome: nome("Extras"), maximo: 3, itens: [{ nome: "Bacon", precoCentavos: 300, maximoPorItem: 2 }, { nome: "Sem ficha", precoCentavos: 100 }] });
  await salvarFicha(db, socio, { tipo: "adicional", adicionalId: extras.itens[0]!.id, receita: receita("1", [{ ingredienteId: ing.bacon!, quantidade: "20" }]) });
  await salvarProduto(db, socio, { id: prod.burger!.id, gruposAdicionais: [extras.id] });
  // Preparo dentro da ficha: o molho (preparo da casa) entra como item do estoque, não os ingredientes dele.
  molho = (await salvarFicha(db, socio, { tipo: "preparo", nome: nome("Molho"), unidadeRendimento: "g", receita: receita("1000", [{ ingredienteId: ing.tomate!, quantidade: "800" }, { ingredienteId: ing.sal!, quantidade: "10" }]) })).resumo.id;
  await produzirPreparo(db, socio, { preparoId: molho, previsto: "5000", rendimento: "5000" });
  await p("massa", { tipoProducaoId: chapa });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.massa!.id, receita: receita("1", [{ preparoId: molho, quantidade: "30" }, { ingredienteId: ing.farinha!, quantidade: "120" }]) });
  // Preparo incompleto (com pendência) dentro da ficha: a ficha de cima fica pendente e nada baixa (nem a farinha dela).
  const molhoRuim = (await salvarFicha(db, socio, { tipo: "preparo", nome: nome("Molho ruim"), unidadeRendimento: "g", receita: receita("1000", [{ ingredienteId: ing.tomate!, quantidade: "500" }], ["Falta a receita certa"]) })).resumo.id;
  await p("massaruim", { tipoProducaoId: chapa });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.massaruim!.id, receita: receita("1", [{ preparoId: molhoRuim, quantidade: "30" }, { ingredienteId: ing.farinha!, quantidade: "50" }]) });
  // Ficha com pendência anotada (sem baixa) e produto sem ficha (sem baixa).
  await p("pendente", { tipoProducaoId: chapa });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.pendente!.id, receita: receita("1", [{ ingredienteId: ing.carne!, quantidade: "90" }], ["Conferir a gramatura"]) });
  await p("semficha", { tipoProducaoId: chapa });
  // Sem tipo de produção: a área do ingrediente (a laranja é da cafeteria).
  await p("suco", { tempoPreparoMin: null });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.suco!.id, receita: receita("1", [{ ingredienteId: ing.laranja!, quantidade: "3" }]) });
  // Com tipo do bar: a área do tipo (a farinha, de cozinha, sai do bar).
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: ing.farinha!, quantidade: "1000", local: "em_uso", area: "cafeteria", valorCentavos: 1_000 }] });
  await p("drink", { tipoProducaoId: bar });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.drink!.id, receita: receita("1", [{ ingredienteId: ing.farinha!, quantidade: "1" }]) });
  // O meio exato: 0,0001 / 3 + 0,0001 / 6 = 0,00005, que arredonda para 0,0001 (meio para cima).
  await p("terco", { tipoProducaoId: chapa });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.terco!.id, receita: receita("3", [{ ingredienteId: ing.sal!, quantidade: "0.0001" }]) });
  await p("sexto", { tipoProducaoId: chapa });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prod.sexto!.id, receita: receita("6", [{ ingredienteId: ing.sal!, quantidade: "0.0001" }]) });
  // Combo: a pizza G (cai na ficha do produto) ou P (a do tamanho), e o suco.
  combo = await salvarProduto(db, socio, {
    nome: nome("Combo"),
    categoriaId: cat,
    precoCentavos: 3000,
    combo: {
      partes: [
        { nome: "Pizza", opcoes: [{ produtoId: prod.pizza!.id, tamanhoId: prod.pizza!.tamanhos[1]!.id, acrescimoCentavos: 0 }, { produtoId: prod.pizza!.id, tamanhoId: prod.pizza!.tamanhos[0]!.id, acrescimoCentavos: 0 }] },
        { nome: "Bebida", opcoes: [{ produtoId: prod.suco!.id, acrescimoCentavos: 0 }] },
      ],
    },
  });
  const NOME = nome("Bairro");
  bairroId = (await salvarBairroDaLojaOnline(db, socio, { nome: NOME, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === NOME)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarPagarNaEntrega(db, socio, LIGADO);
  pix = new ProvedorPixSimulado(db);
}, 180_000);
afterEach(async () => {
  reescrever = (t) => t;
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  pg.Client.prototype.query = queryOriginal;
  await salvarPagarNaEntrega(db, socio, DESLIGADO);
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await atacante.destroy();
  await worker.destroy();
  await loja.destroy();
  await db.destroy();
});

/** O pedido de cada caso e o que a ficha pede (item do estoque, área, quantidade). */
const CASOS: { caso: string; itens: () => Pedido[]; pede: () => Linha[] }[] = [
  {
    caso: "simples, 2 unidades",
    itens: () => [{ produtoId: prod.burger!.id, quantidade: 2 }],
    pede: () => [{ item: item.carne!, area: "cozinha", q: "300.0000" }, { item: item.pao!, area: "cozinha", q: "2.0000" }],
  },
  {
    caso: "rendimento que não divide exato (1/3 + 1/3 + 1/2 da farinha)",
    itens: () => [{ produtoId: prod.torta!.id, quantidade: 1 }, { produtoId: prod.torta!.id, quantidade: 1 }, { produtoId: prod.meia!.id, quantidade: 1 }],
    pede: () => [{ item: item.farinha!, area: "cozinha", q: "116.6667" }],
  },
  {
    caso: "tamanho com ficha própria (P) e sem (G, cai na do produto)",
    itens: () => [
      { produtoId: prod.pizza!.id, quantidade: 1, escolha: { tamanhoId: prod.pizza!.tamanhos[0]!.id } },
      { produtoId: prod.pizza!.id, quantidade: 2, escolha: { tamanhoId: prod.pizza!.tamanhos[1]!.id } },
    ],
    pede: () => [{ item: item.queijo!, area: "cozinha", q: "250.0000" }],
  },
  {
    caso: "adicional com ficha (2 x 3) e adicional sem ficha",
    itens: () => [{ produtoId: prod.burger!.id, quantidade: 3, escolha: { adicionais: [{ id: extras.itens[0]!.id, quantidade: 2 }, { id: extras.itens[1]!.id, quantidade: 1 }] } }],
    pede: () => [
      { item: item.carne!, area: "cozinha", q: "450.0000" },
      { item: item.pao!, area: "cozinha", q: "3.0000" },
      { item: item.bacon!, area: "cozinha", q: "120.0000" },
    ],
  },
  {
    caso: "combo: a pizza P (ficha do tamanho) e o suco (área do ingrediente)",
    itens: () => [{ produtoId: combo.id, quantidade: 2, escolha: { combo: [{ parteId: combo.combo!.partes[0]!.id, opcaoId: combo.combo!.partes[0]!.opcoes[1]!.id }, { parteId: combo.combo!.partes[1]!.id, opcaoId: combo.combo!.partes[1]!.opcoes[0]!.id }] } }],
    pede: () => [{ item: item.queijo!, area: "cozinha", q: "100.0000" }, { item: item.laranja!, area: "cafeteria", q: "6.0000" }],
  },
  {
    caso: "preparo na ficha (o molho é o item do estoque); preparo incompleto, ficha com pendência e produto sem ficha (sem baixa)",
    itens: () => [
      { produtoId: prod.massa!.id, quantidade: 1 },
      { produtoId: prod.massaruim!.id, quantidade: 1 },
      { produtoId: prod.pendente!.id, quantidade: 1 },
      { produtoId: prod.semficha!.id, quantidade: 1 },
    ],
    pede: () => [{ item: item.farinha!, area: "cozinha", q: "120.0000" }, { item: -1, area: "cozinha", q: "30.0000" }],
  },
  {
    caso: "a área do tipo de produção (o bar) e o meio exato que arredonda para cima",
    itens: () => [{ produtoId: prod.drink!.id, quantidade: 1 }, { produtoId: prod.terco!.id, quantidade: 1 }, { produtoId: prod.sexto!.id, quantidade: 1 }],
    pede: () => [{ item: item.farinha!, area: "cafeteria", q: "1.0000" }, { item: item.sal!, area: "cozinha", q: "0.0001" }],
  },
];
/** O item do estoque do molho (o preparo): o -1 do caso é trocado por ele. */
const comMolho = async (l: Linha[]) => {
  const m = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE preparo_id = ${molho}`.execute(db)).rows[0]?.id;
  return ordenar(l.map((x) => (x.item === -1 ? { ...x, item: m ?? -1 } : x)));
};

describe("a conta do banco é a do código, e os caminhos de verdade da loja passam", () => {
  for (const c of CASOS) {
    it(`Pix (a loja reserva no "Pagar"; o worker baixa): ${c.caso}`, async () => {
      const o = await pixPelaLoja(loja, c.itens());
      const pede = await comMolho(c.pede());
      expect(await linhasDaReserva(o.rodadaId)).toEqual(pede);
      expect(await contaDoBanco(o.rodadaId)).toEqual(pede);
      await pix.pagar(o.txid);
      await conferirPagamentosOnline(worker, pix, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: TODA_A_FILA } });
      expect(await saidaDaBaixa(o.rodadaId)).toEqual(pede);
    });
    it(`pagar na entrega (a loja reserva e baixa): ${c.caso}`, async () => {
      const o = await naEntregaPelaLoja(loja, c.itens());
      const pede = await comMolho(c.pede());
      expect(await saidaDaBaixa(o.rodadaId)).toEqual(pede);
      expect(await contaDoBanco(o.rodadaId)).toEqual(pede);
    });
  }
});

describe("a ficha que muda no meio do 'Pagar' (revisão do PR 764, L2 e S5-H1)", () => {
  it("recusado só na primeira tentativa: o 'Pagar' tenta de novo sozinho e o pedido sai com UMA reserva e UMA baixa, sem alerta", async () => {
    const alertas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'loja_online.ficha_divergente'`.execute(db)).rows[0]!.n;
    reescrever = soNaPrimeiraTentativa(depoisDaReserva(vezesNaFicha(2)));
    const o = await naEntregaPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]);
    expect(await saidaDaBaixa(o.rodadaId)).toEqual(ordenar([{ item: item.carne!, area: "cozinha", q: "150.0000" }, { item: item.pao!, area: "cozinha", q: "1.0000" }]));
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_reserva WHERE rodada_id = ${o.rodadaId}`.execute(db)).rows[0]!.n).toBe(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(o.pedidoId)}`.execute(db)).rows[0]!.n).toBe(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'loja_online.ficha_divergente'`.execute(db)).rows[0]!.n).toBe(alertas);
    // A reserva errada só na primeira tentativa do Pix também passa na segunda.
    reescrever = soNaPrimeiraTentativa(vezesNaFicha(50));
    const p = await pixPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]);
    expect(await linhasDaReserva(p.rodadaId)).toEqual(ordenar([{ item: item.carne!, area: "cozinha", q: "150.0000" }, { item: item.pao!, area: "cozinha", q: "1.0000" }]));
  });

  it("o texto do alerta é o que o gatilho dos avisos da loja confere (e o gatilho recusa outro texto, produto repetido ou inexistente)", async () => {
    const gravar = (texto: string, produtos: unknown) =>
      sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em, dados)
        SELECT su.id, '{administrador,dono,gerente,gerente_geral}', 'loja_online.ficha_divergente', ${texto}, 'urgente', 'alerta', now() + interval '7 days', ${JSON.stringify({ produtos })}::jsonb
        FROM site_unidade su LIMIT 1`.execute(loja);
    await gravar(textoDaFichaDivergente([prod.burger!.id, prod.torta!.id]), [prod.burger!.id, prod.torta!.id]);
    for (const [texto, produtos] of [
      [textoDaFichaDivergente([prod.burger!.id]) + " ", [prod.burger!.id]],
      [textoDaFichaDivergente([prod.torta!.id]), [prod.burger!.id]],
      [textoDaFichaDivergente([prod.burger!.id, prod.burger!.id]), [prod.burger!.id, prod.burger!.id]],
      [textoDaFichaDivergente([999999999]), [999999999]],
      [textoDaFichaDivergente([]), []],
    ] as const)
      await recusado(gravar(texto, produtos), /não grava este aviso/);
  });
});

describe("a loja invadida (reescreve o que o código lê do banco)", () => {
  it("sem reescrever nada, a conexão do atacante passa (o controle do teste)", async () => {
    const o = await naEntregaPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]);
    expect(await saidaDaBaixa(o.rodadaId)).toEqual(ordenar([{ item: item.carne!, area: "cozinha", q: "150.0000" }, { item: item.pao!, area: "cozinha", q: "1.0000" }]));
  });

  it("reservar a mais (a ficha lida x 50) no Pix e no pagar na entrega: recusado, nada gravado", async () => {
    const antes = await somaDoEstoque();
    reescrever = vezesNaFicha(50);
    await recusadoPelaFicha(pixPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]), "reserva", [prod.burger!.id]);
    await recusadoPelaFicha(naEntregaPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]), "reserva", [prod.burger!.id]);
    expect(await somaDoEstoque()).toBe(antes);
  });

  it("baixar ZERO no envio (a reserva certa, e o envio sem os itens da ficha; e o detalhamento certo sem as linhas): recusado, nada vai para a cozinha", async () => {
    const antes = await somaDoEstoque();
    reescrever = depoisDaReserva(semItensNaFicha);
    // Desde a 0213 (S6), o detalhamento do consumo errado é a primeira recusa do fim da transação (ele é gravado antes da baixa).
    await recusadoPelaFicha(naEntregaPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]), "consumo", [prod.burger!.id]);
    // Com o detalhamento certo e a baixa sem linhas (o saldo fica igual): a conferência da baixa recusa.
    reescrever = baixaSemLinhas;
    await recusadoPelaFicha(naEntregaPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]), "baixa", [prod.burger!.id]);
    expect(await somaDoEstoque()).toBe(antes);
  });

  it("baixar a mais (x 2) e a menos (x 0,5) no envio: recusado", async () => {
    const antes = await somaDoEstoque();
    reescrever = depoisDaReserva(vezesNaFicha(2));
    await recusadoPelaFicha(naEntregaPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]), "consumo", [prod.burger!.id]);
    reescrever = depoisDaReserva(vezesNaFicha(0.5));
    await recusadoPelaFicha(naEntregaPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]), "consumo", [prod.burger!.id]);
    expect(await somaDoEstoque()).toBe(antes);
  });

  it("reservar e baixar o que a ficha não pede (a ficha pendente lida como completa): recusado", async () => {
    const antes = await somaDoEstoque();
    reescrever = semPendencia;
    await recusadoPelaFicha(pixPelaLoja(atacante, [{ produtoId: prod.pendente!.id, quantidade: 1 }]), "reserva", [prod.pendente!.id]);
    reescrever = depoisDaReserva(semPendencia);
    await recusadoPelaFicha(naEntregaPelaLoja(atacante, [{ produtoId: prod.pendente!.id, quantidade: 1 }]), "consumo", [prod.pendente!.id]);
    expect(await somaDoEstoque()).toBe(antes);
  });

  it("reservar ZERO (a ficha lida sem itens no 'Pagar'): recusado", async () => {
    reescrever = semItensNaFicha;
    await recusadoPelaFicha(pixPelaLoja(atacante, [{ produtoId: prod.burger!.id, quantidade: 1 }]), "reserva", [prod.burger!.id]);
  });
});
