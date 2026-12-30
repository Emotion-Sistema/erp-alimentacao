/**
 * Segurança S6, 30/12/2026, RC-01 e RC-09 (migração 0213; decisão 0059, adendo S6). Contra PostgreSQL real, com os papéis
 * reais da loja (`erp_loja`) e do totem (`erp_totem`) e só dados fictícios. Regra crítica de ESTOQUE.
 * - O detalhamento do consumo (pedido_item_consumo) que a loja grava no envio é EXATAMENTE o que a ficha pede, item a item:
 *   a loja invadida que grava outro (na sondagem, 1000 vezes o do primeiro item) é recusada, nas duas tentativas do "Pagar"
 *   (com a frase ao cliente, o alerta da gerência e nada gravado). Gravar depois do envio já era recusado.
 * - O cancelamento não cria estoque: a devolução do pedido inteiro é exatamente a baixa (o que a rodada tirou de cada lote).
 * - A reserva que o totem grava é EXATAMENTE a conta da ficha: o totem invadido que reserva a mais é recusado nas duas
 *   tentativas (com a frase, sem nada gravado); a ficha errada só na primeira tentativa passa na segunda.
 * Os caminhos verdadeiros (o pagar na entrega, o Pix e o totem) seguem iguais: os arquivos deles rodam com a 0213.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  cancelarPedidoOnlinePago,
  CARDAPIO_MUDOU_AGORA,
  conferirEstoque,
  hashToken,
  pagarNoTotem,
  pagarPedidoOnline,
  parearTotem,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  revogarTotem,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarPagarNaEntrega,
  salvarProduto,
  salvarTipoDeProducao,
  textoDaFichaDivergente,
  type Ator,
  type TotemNoServidor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, sessaoDeTeste, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let loja: Banco;
let atacante: Banco;
let totemDb: Banco;
let totemAtacante: Banco;
let socio: Ator;
let burger: number;
let carne: number;
let itemDaCarne: number;
let bairroId: number;
let pixDoTotem: ProvedorPixSimulado;
const totens: number[] = [];
const s = randomUUID().slice(0, 6);
let ips = 0;
const ip = () => `10.213.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const ENDERECO = { rua: "Rua do Consumo Fictícia", numero: "213", complemento: "Casa 6", referencia: "Perto da praça", cep: "36099213" };
const ROTULO = `s6_atacante_${s}`;
const ROTULO_TOTEM = `s6_totem_atacante_${s}`;
const queryOriginal = pg.Client.prototype.query;
let reescrever: (t: string) => string = (t) => t;
const CONSUMO_PELA_FICHA = /só grava o consumo que a ficha técnica do pedido pede/;

const COMECO = /^\s*begin/i;
/** O detalhamento do consumo do PRIMEIRO item x1000 (quantidade e fração), como a sondagem gravou. */
const consumoX1000 = (t: string) =>
  t.includes("INSERT INTO pedido_item_consumo")
    ? t.replace(
        "x.area, x.quantidade, x.exata, x.sem_baixa",
        "x.area, CASE WHEN x.ordem = 1 THEN x.quantidade * 1000 ELSE x.quantidade END, CASE WHEN x.ordem = 1 AND x.exata IS NOT NULL THEN (split_part(x.exata, '/', 1)::numeric * 1000)::text || '/' || split_part(x.exata, '/', 2) ELSE x.exata END, x.sem_baixa",
      )
    : t;
/** O detalhamento com denominador zero ("x/0") no primeiro item: antes da 0213, o cancelamento parava em "Divisão por zero". */
const consumoSobreZero = (t: string) =>
  t.includes("INSERT INTO pedido_item_consumo")
    ? t.replace("x.area, x.quantidade, x.exata, x.sem_baixa", "x.area, x.quantidade, CASE WHEN x.ordem = 1 AND x.exata IS NOT NULL THEN split_part(x.exata, '/', 1) || '/0' ELSE x.exata END, x.sem_baixa")
    : t;
/** Cada linha do detalhamento gravada duas vezes (o consumo em dobro, com as linhas iguais às da ficha). */
const consumoEmDobro = (t: string) =>
  t.includes("INSERT INTO pedido_item_consumo") ? t.replace("ORDER BY x.ordem", "CROSS JOIN generate_series(1, 2) ORDER BY x.ordem") : t;
const LER_ITENS = /("i"\."quantidade")(,)/;
const vezesNaFicha = (fator: number) => (t: string) => (t.includes('from "ficha_item" as "i"') ? t.replace(LER_ITENS, `$1 * ${fator} as "quantidade"$2`) : t);
function soNaPrimeiraTentativa(f: (t: string) => string) {
  let n = 0;
  return (t: string) => {
    if (COMECO.test(t)) n++;
    return n === 1 ? f(t) : t;
  };
}
const carneAgora = async () => (await sql<{ q: string }>`SELECT quantidade::text AS q FROM estoque_item WHERE id = ${itemDaCarne}`.execute(db)).rows[0]!.q;
const contar = async (tabela: "loja_pedido" | "aviso_da_ficha") =>
  (
    await (tabela === "loja_pedido"
      ? sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido`
      : sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'loja_online.ficha_divergente'`
    ).execute(db)
  ).rows[0]!.n;

/** O "Pagar" recusado nas duas tentativas pela conferência da ficha: a frase (409), o motivo no registro e nada gravado. */
async function recusadoPelaFicha(p: Promise<unknown>, motivo: "reserva" | "consumo", alerta: boolean) {
  const registro = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const pedidos = await contar("loja_pedido");
  const alertas = await contar("aviso_da_ficha");
  let e: { message: string; codigo?: string } | null = null;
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
  expect(e!.codigo).toBe("conflito");
  const logs = chamadas.map((c) => String(c[0])).filter((t) => t.includes("conferência da ficha recusou"));
  expect(logs.map((t) => (JSON.parse(t) as { motivo: string }).motivo)).toEqual([motivo]);
  expect(await contar("loja_pedido")).toBe(pedidos);
  expect(await contar("aviso_da_ficha")).toBe(alertas + (alerta ? 1 : 0));
}

async function naEntregaPelaLoja(banco: Banco, itens: { produtoId: number; quantidade: number; observacao?: string }[]) {
  const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO cliente_dados (conta_id, nome, email, telefone) VALUES (${conta}, 'Lia Consumo Fictícia', ${`s6.${randomUUID()}@exemplo.com`}, ${telefoneDeTeste()})`.execute(db);
  const segredo = await sessaoDeTeste(db, conta);
  const corpo = { chave: `s6-${randomUUID()}`, receber: "entrega" as const, bairroId, endereco: ENDERECO, itens };
  const rev = await revisarPedidoOnline(loja, corpo, { contaId: conta, segredoDaConta: segredo, pagamentoNoAmbiente: true, simulacao: true });
  await pagarPedidoOnline(banco, { ...corpo, forma: "na_entrega", naEntrega: { forma: "dinheiro" }, totalVistoCentavos: rev.totalCentavos }, { contaId: conta, segredoDaConta: segredo }, new ProvedorPixSimulado(db));
  return (
    await sql<{ pedidoId: number; rodadaId: number }>`SELECT o.pedido_id AS "pedidoId", r.id AS "rodadaId" FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id
      WHERE o.chave = loja_chave_resumo(${corpo.chave})`.execute(db)
  ).rows[0]!;
}
/** Um totem pareado (o caminho de verdade, papel erp_totem). */
async function totemNovo(): Promise<TotemNoServidor> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, socio, { nome: `Totem S6 ${s} ${totens.length}` });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  totens.push(r.totem.id);
  return { ...r.totem, tokenResumo: hashToken(r.token) };
}
const pagarNoTotemPor = (banco: Banco, totem: TotemNoServidor) =>
  pagarNoTotem(banco, totem, { chave: `s6-totem-${randomUUID()}`, modo: "aqui", itens: [{ produtoId: burger, quantidade: 1 }], nome: "Ana", totalVistoCentavos: 2500 }, pixDoTotem);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  loja = await bancoDaLoja(db);
  totemDb = await bancoDoTotem(db);
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_loja -c plan_cache_mode=force_generic_plan");
  u.searchParams.set("application_name", ROTULO);
  atacante = criarBanco(u.href, 3);
  const ut = new URL(urlDoBancoDeTeste());
  ut.searchParams.set("application_name", ROTULO_TOTEM);
  totemAtacante = await bancoDoTotem(db, ut.href);
  pg.Client.prototype.query = function (this: pg.Client & { connectionParameters?: { application_name?: string } }, ...args: unknown[]) {
    const rotulo = this.connectionParameters?.application_name;
    if ((rotulo === ROTULO || rotulo === ROTULO_TOTEM) && typeof args[0] === "string") args[0] = reescrever(args[0]);
    return (queryOriginal as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof pg.Client.prototype.query;
  socio = await atorDoCargo(db, "gerente_geral");
  const cat = (await salvarCategoria(db, socio, { nome: `Consumo S6 ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa S6 ${s}`, area: "cozinha" })).id;
  carne = (await salvarIngrediente(db, socio, { nome: `Carne S6 ${s}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 100_000 }] });
  itemDaCarne = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  burger = (await salvarProduto(db, socio, { nome: `Burger S6 ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const NOME = `Bairro S6 ${s}`;
  bairroId = (await salvarBairroDaLojaOnline(db, socio, { nome: NOME, taxaCentavos: 500, minutosEntrega: 20 })).bairros.find((b) => b.nome === NOME)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarPagarNaEntrega(db, socio, { pagarNaEntrega: true, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 0 });
  pixDoTotem = new ProvedorPixSimulado(totemDb);
}, 180_000);
afterEach(async () => {
  reescrever = (t) => t;
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  pg.Client.prototype.query = queryOriginal;
  await salvarPagarNaEntrega(db, socio, { pagarNaEntrega: false, naEntregaMaximoCentavos: 15_000, naEntregaPedidosAntes: 1 });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  for (const t of totens) await revogarTotem(db, socio, t);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await totemAtacante.destroy();
  await totemDb.destroy();
  await atacante.destroy();
  await loja.destroy();
  await db.destroy();
});

describe("o detalhamento do consumo que a loja grava", () => {
  it("o do pagar na entrega de verdade é o da ficha (e a conferência passa)", async () => {
    const o = await naEntregaPelaLoja(loja, [{ produtoId: burger, quantidade: 2 }]);
    expect(
      (await sql<{ exata: string; q: string }>`SELECT c.exata, c.quantidade::text AS q FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id WHERE i.rodada_id = ${o.rodadaId}`.execute(db)).rows,
    ).toEqual([{ exata: "300/1", q: "300.0000" }]);
  });

  it("x1000 no primeiro item, dentro do envio: recusado nas duas tentativas, com a frase, o alerta e nada gravado", async () => {
    const antes = await carneAgora();
    reescrever = consumoX1000;
    await recusadoPelaFicha(naEntregaPelaLoja(atacante, [{ produtoId: burger, quantidade: 1 }, { produtoId: burger, quantidade: 1, observacao: "outro" }]), "consumo", true);
    expect(await carneAgora()).toBe(antes);
    const alerta = (await sql<{ texto: string; dados: unknown }>`SELECT texto, dados FROM aviso WHERE tipo = 'loja_online.ficha_divergente' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!;
    expect(alerta).toEqual({ texto: textoDaFichaDivergente([burger]), dados: { produtos: [burger] } });
  });

  it("cada linha da ficha gravada duas vezes (o detalhamento em dobro): recusado", async () => {
    reescrever = consumoEmDobro;
    await recusadoPelaFicha(naEntregaPelaLoja(atacante, [{ produtoId: burger, quantidade: 1 }]), "consumo", true);
  });

  it("o denominador zero (\"x/0\", que antes da 0213 impedia o cancelamento com \"Divisão por zero\"): recusado, nada gravado", async () => {
    reescrever = consumoSobreZero;
    await recusadoPelaFicha(naEntregaPelaLoja(atacante, [{ produtoId: burger, quantidade: 1 }]), "consumo", true);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_item_consumo WHERE exata ~ '/0$'`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("gravar depois do envio já era recusado (a rodada enviada não recebe nada novo)", async () => {
    const o = await naEntregaPelaLoja(loja, [{ produtoId: burger, quantidade: 1 }]);
    const c = (await sql<{ item: number; ficha: number; versao: number }>`SELECT c.pedido_item_id AS item, c.ficha_id AS ficha, c.ficha_versao_id AS versao FROM pedido_item_consumo c JOIN pedido_item i ON i.id = c.pedido_item_id WHERE i.rodada_id = ${o.rodadaId}`.execute(db)).rows[0]!;
    await expect(
      sql`INSERT INTO pedido_item_consumo (pedido_item_id, produto_id, ficha_id, ficha_versao_id, ingrediente_id, area, quantidade, exata)
        VALUES (${c.item}, ${burger}, ${c.ficha}, ${c.versao}, ${carne}, 'cozinha', 150000, '150000/1')`.execute(loja),
    ).rejects.toThrow(/A rodada já foi enviada: nada novo entra nela/);
  });

  it("numa transação montada à mão no próprio pedido online esperando o Pix: o consumo inventado é recusado no fim", async () => {
    // A loja pode gravar consumo na rodada aberta do próprio pedido online; o que ela grava tem de ser o da ficha.
    const chave = `s6-pix-${randomUUID()}`;
    await pagarPedidoOnline(loja, { chave, receber: "retirada", itens: [{ produtoId: burger, quantidade: 1 }], cliente: { nome: "Cliente S6", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2500 }, { contaId: null }, new ProvedorPixSimulado(db));
    const x = (await sql<{ item: number }>`SELECT i.id AS item FROM loja_pedido o JOIN pedido_rodada r ON r.pedido_id = o.pedido_id JOIN pedido_item i ON i.rodada_id = r.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!;
    let erro: { code?: string; message: string } | null = null;
    await sql`INSERT INTO pedido_item_consumo (pedido_item_id, produto_id, sem_baixa) VALUES (${x.item}, ${burger}, 'sem_ficha')`
      .execute(loja)
      .catch((e: { code?: string; message: string }) => {
        erro = e;
      });
    expect(erro).not.toBeNull();
    expect(erro!.code).toBe("42501");
    expect(erro!.message).toMatch(new RegExp(`${CONSUMO_PELA_FICHA.source}|só manda para a cozinha o próprio pedido online`));
  });
});

describe("o cancelamento não cria estoque", () => {
  it("o pedido inteiro cancelado (o material serve): a carne volta exatamente ao que era antes do pedido", async () => {
    const antes = await carneAgora();
    const o = await naEntregaPelaLoja(loja, [{ produtoId: burger, quantidade: 1 }, { produtoId: burger, quantidade: 1, observacao: "outro" }]);
    expect(Number(await carneAgora())).toBe(Number(antes) - 300);
    await cancelarPedidoOnlinePago(db, socio, { pedidoId: o.pedidoId, motivo: "Teste da sondagem", materialServe: true, aPedidoDoCliente: false, chave: `s6-c-${randomUUID()}` }, null);
    expect(await carneAgora()).toBe(antes);
  });
});

/** Os alertas da ficha divergente do totem nesta unidade, do mais antigo ao mais novo. */
const alertasDoTotem = async () =>
  (
    await sql<{ texto: string; dados: unknown; prioridade: string; cargos: string[] }>`
      SELECT texto, dados, prioridade, para_cargos AS cargos FROM aviso WHERE tipo = 'totem.ficha_divergente' AND unidade_id = ${socio.unidadeId!} ORDER BY id`.execute(db)
  ).rows;
/** Os alertas do totem de antes (de outro teste) saem da janela de 1 hora (só no banco de teste, com os gatilhos desligados). */
async function semAlertaRecenteDoTotem() {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE aviso SET criado_em = criado_em - interval '61 minutes' WHERE tipo = 'totem.ficha_divergente'`.execute(trx);
  });
}

describe("a reserva que o totem grava", () => {
  it("a de verdade passa (uma reserva, a da ficha)", async () => {
    const t = await totemNovo();
    await pagarNoTotemPor(totemDb, t);
    const linhas = (
      await sql<{ q: string }>`SELECT l.quantidade::text AS q FROM estoque_reserva_linha l JOIN estoque_reserva r ON r.id = l.reserva_id
        JOIN pedido_rodada d ON d.id = r.rodada_id JOIN loja_pedido o ON o.pedido_id = d.pedido_id WHERE o.totem_id = ${t.id}`.execute(db)
    ).rows;
    expect(linhas).toEqual([{ q: "150.0000" }]);
  });

  it("a ficha lida x50 (o totem invadido): recusado nas duas tentativas, com a frase, o alerta da gerência e nada gravado; só na primeira, passa", async () => {
    await semAlertaRecenteDoTotem();
    const t = await totemNovo();
    reescrever = vezesNaFicha(50);
    await recusadoPelaFicha(pagarNoTotemPor(totemAtacante, t), "reserva", false);
    // O alerta pela função estreita (revisão do PR 769, L2): só os produtos e o totem, nenhum dado do cliente.
    expect(await alertasDoTotem()).toEqual([
      {
        texto: `${t.nome}: o totem recusou um pedido duas vezes seguidas porque a reserva do estoque calculada pelo sistema não conferiu com a ficha técnica no banco (produtos ${burger}). Nada foi cobrado. Confira se a ficha mudou nesse instante; se não, avise o suporte do sistema.`,
        dados: { produtos: [burger], totemId: t.id },
        prioridade: "urgente",
        cargos: ["administrador", "dono", "gerente", "gerente_geral"],
      },
    ]);
    reescrever = soNaPrimeiraTentativa(vezesNaFicha(50));
    await pagarNoTotemPor(totemAtacante, t);
    const linhas = (
      await sql<{ q: string }>`SELECT l.quantidade::text AS q FROM estoque_reserva_linha l JOIN estoque_reserva r ON r.id = l.reserva_id
        JOIN pedido_rodada d ON d.id = r.rodada_id JOIN loja_pedido o ON o.pedido_id = d.pedido_id WHERE o.totem_id = ${t.id}`.execute(db)
    ).rows;
    expect(linhas).toEqual([{ q: "150.0000" }]);
  });

  it("o alerta do totem: um por hora por unidade; só em READ COMMITTED; só o papel do totem executa; token, produto repetido, inexistente ou nenhum não grava", async () => {
    await semAlertaRecenteDoTotem();
    const antes = (await alertasDoTotem()).length;
    const t = await totemNovo();
    const avisar = (banco: Banco, token: string, produtos: number[]) =>
      sql<{ ok: boolean }>`SELECT totem_ficha_divergente_avisar(${token}, ${produtos}::int[]) AS ok`.execute(banco).then((r) => r.rows[0]!.ok);
    expect(await avisar(totemDb, t.tokenResumo, [burger])).toBe(true);
    // Na mesma hora: nada novo (nem de outro totem da mesma unidade).
    expect(await avisar(totemDb, t.tokenResumo, [burger])).toBe(false);
    const outro = await totemNovo();
    expect(await avisar(totemDb, outro.tokenResumo, [burger])).toBe(false);
    expect((await alertasDoTotem()).length).toBe(antes + 1);
    // Passada a hora: de novo.
    await semAlertaRecenteDoTotem();
    for (const [token, produtos] of [
      ["0".repeat(64), [burger]],
      ["nao-e-resumo", [burger]],
      [t.tokenResumo, [burger, burger]],
      [t.tokenResumo, [999999999]],
      [t.tokenResumo, []],
    ] as const)
      expect(await avisar(totemDb, token, [...produtos])).toBe(false);
    // Fora do READ COMMITTED (a conferência do PR 769, L1: em REPEATABLE READ, 5 ao mesmo tempo gravavam 5): não grava nada.
    for (const nivel of ["repeatable read", "serializable"] as const)
      expect(await totemDb.transaction().setIsolationLevel(nivel).execute((trx) => avisar(trx, t.tokenResumo, [burger]))).toBe(false);
    expect((await alertasDoTotem()).length).toBe(antes + 1);
    expect(await avisar(totemDb, t.tokenResumo, [burger])).toBe(true);
    expect((await alertasDoTotem()).length).toBe(antes + 2);
    // A permissão: só o papel do totem executa (a loja, a gestão e o worker não).
    const app = await bancoDoPapel(db, "erp_app");
    const worker = await bancoDoPapel(db, "erp_worker");
    try {
      for (const banco of [loja, app, worker]) await expect(avisar(banco, t.tokenResumo, [burger])).rejects.toThrow(/permission denied for function totem_ficha_divergente_avisar/);
    } finally {
      await app.destroy();
      await worker.destroy();
    }
  });
});
