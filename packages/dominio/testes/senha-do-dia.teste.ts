/**
 * Senha do dia por unidade (decisão 0066, item 9; migração 0123; PR T2b; H60 a H64), contra PostgreSQL real, só dados
 * fictícios. O pedido do TOTEM ganha senha na confirmação do pagamento pelo provedor (H60); desde a 0147 (H130 a H137), também o
 * do app para RETIRAR, na mesma sequência (os testes dele estão em senha-do-app.teste.ts), e desde a 0155 (H154 a H160) o do
 * BALCÃO, no primeiro envio à cozinha (os testes dele estão em senha-do-balcao.teste.ts). Aqui, o "delivery" é o pedido online
 * para ENTREGAR, que continua sem senha:
 *  - 50 pedidos de 50 totens pagos ao mesmo tempo (o aviso autêntico do banco simulado, em 10 conexões): 50 senhas
 *    distintas, sem buraco; balcão e delivery enviados e pagos juntos: o balcão ganha na mesma sequência, o delivery não;
 *  - a ordem das travas (revisão do PR T2b e 0155): a senha é a última trava da confirmação, depois dos gatilhos do Clube, e
 *    a última do envio do balcão, depois dos adiados da rodada; com ela presa, o delivery da mesma unidade não espera (outro
 *    pagamento do totem e o envio do balcão esperam o COMMIT); nenhum gatilho adiado novo dispara depois dela;
 *  - pago que não foi à cozinha (a loja fechou antes da confirmação: devolução) e transação desfeita não gastam número;
 *  - meia-noite no fuso da loja, os horários de verão antigos e o fuso da sessão; duas unidades não dividem senhas; senha de
 *    pedido cancelado depois não volta;
 *  - o caminho inteiro perto da meia-noite: "Pagar" às 23h59 e o aviso do Pix depois da meia-noite da loja; o dia da senha é o
 *    do envio à cozinha, no fuso da unidade;
 *  - aviso repetido não muda a senha; passado o teto de 99.999 o pagamento segue, sem senha, e a tela do totem mostra o número
 *    do pedido;
 *  - onde aparece: a tela final do totem (só a do próprio pedido), a cozinha, o histórico (canal "Totem"), o relatório de
 *    vendas (linha "Totem") e a tela Hoje ("Por origem"; o salão sem o totem);
 *  - só o banco grava; a loja e o totem não leem a tabela.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirPedido,
  buscarPedidos,
  cadastrarTotem,
  enviarRodada,
  enviarRodadaNaTrx,
  lancarItem,
  linhaDoTempo,
  pagarNoTotem,
  pagarPedidoOnline,
  painelDaProducao,
  painelDeHoje,
  parearTotem,
  pausarVenda,
  ProvedorPixSimulado,
  registrarEntrada,
  relatorioDeVendas,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  senhaDoPedido,
  situacaoNoTotem,
  tratarAvisoPix,
  tratarPagamentoOnlineNaTrx,
  type Ator,
  hashToken,
  type TotemNoServidor,
} from "../src/index";
import { textoDaSenha } from "../src/pedidos-comum";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoTotem, comBancoSoDoTeste, prepararDados, zerarJanelaDoTotem, telefoneDeTeste } from "./apoio";

let db: Banco;
let bancos: Banco[] = [];
let totemDb: Banco;
let gerente: Ator;
let dono: Ator;
let supervisor: Ator;
let atendente: Ator;
let cat: number;
let chapa: number;
let semFicha: number;
let pix: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let totem: TotemNoServidor;
/** O bairro dos pedidos de delivery (taxa de R$ 5,00). */
let bairro: number;
/** O fuso de verdade da unidade do totem, guardado uma vez: volta no fim de cada teste do relógio e no afterAll (mesmo se um
 * teste estourar o tempo e o `finally` não rodar a tempo). */
let fusoOriginal: string | null = null;
const devolverOFuso = async () => {
  if (fusoOriginal !== null) await sql`UPDATE unidade SET fuso_horario = ${fusoOriginal} WHERE id = ${totem.unidadeId}`.execute(db);
};
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
let ips = 0;
const ip = () => `10.88.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
/** Pedidos de balcão deste arquivo que ficaram abertos (encerrados no fim: as telas leem os abertos da loja). */
const criados: number[] = [];

/** Cadastra e pareia um totem pelo caminho de verdade (um por pedido nas rajadas: cada totem tem um Pix aberto por vez). */
async function novoTotem(): Promise<TotemNoServidor> {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: nome("Totem T2b") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  return { ...r.totem, tokenResumo: hashToken(r.token) };
}

beforeAll(async () => {
  db = bancoDeTeste();
  bancos = Array.from({ length: 10 }, () => bancoDeTeste());
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  totemDb = await bancoDoTotem(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  supervisor = await atorDoCargo(db, "supervisor");
  atendente = await atorDoCargo(db, "atendente");
  cat = (await salvarCategoria(db, gerente, { nome: nome("Categoria T2b") })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa T2b"), area: "cozinha" })).id;
  // O do balcão: sem ficha (a loja física vende sem ficha; nada de estoque a travar).
  semFicha = (await salvarProduto(db, gerente, { nome: nome("Café T2b"), categoriaId: cat, precoCentavos: 800, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  const nomeDoBairro = nome("Bairro T2b");
  bairro = (await salvarBairroDaLojaOnline(db, gerente, { nome: nomeDoBairro, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((x) => x.nome === nomeDoBairro)!.id;
  pix = new ProvedorPixSimulado(db);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  totem = await novoTotem();
  const f = (await sql<{ f: string }>`SELECT fuso_horario AS f FROM unidade WHERE id = ${totem.unidadeId}`.execute(db)).rows[0]!.f;
  // Um fuso de teste que ficou de uma rodada interrompida não é o original: o da casa.
  fusoOriginal = f.startsWith("TBB") ? "America/Sao_Paulo" : f;
});
afterAll(async () => {
  await devolverOFuso();
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  if (criados.length)
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id = ANY(${criados}::int[])
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  for (const b of bancos) await b.destroy();
  await totemDb.destroy();
  await db.destroy();
});

/**
 * Um prato com ficha (o totem e o delivery são rígidos: só vendem com ficha e saldo) e um ingrediente só dele. Nas rajadas,
 * cada pedido tem o seu: a trava do saldo de um ingrediente comum enfileiraria os pagamentos antes da senha.
 */
async function pratoComFicha(): Promise<number> {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne T2b"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
  const id = (await salvarProduto(db, gerente, { nome: nome("Burger T2b"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  return id;
}

type Aviso = Awaited<ReturnType<ProvedorPixSimulado["pagar"]>>["aviso"];
type Cobrado = { pedidoId: number; cobrancaId: number; txid: string };

/** Um pedido do totem com o Pix aguardando (o "Pagar" de verdade, pelo papel do totem). */
async function pedidoDoTotem(t: TotemNoServidor = totem): Promise<Cobrado> {
  const prato = await pratoComFicha();
  const cob = await pagarNoTotem(totemDb, t, { chave: `t2b-${randomUUID()}`, modo: "aqui", itens: [{ produtoId: prato, quantidade: 1 }], nome: "Ana", totalVistoCentavos: 2500 }, pixDoTotem);
  const x = (
    await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cob.cobrancaId}`.execute(db)
  ).rows[0]!;
  return { pedidoId: x.pedido, cobrancaId: cob.cobrancaId, txid: x.txid };
}
/** O banco simulado paga e assina o aviso (o caminho de verdade da confirmação). */
const avisoDe = async (c: { txid: string }): Promise<Aviso> => (await pix.pagar(c.txid)).aviso;

/**
 * Um pedido online de DELIVERY (entregar no endereço) por Pix, com a cobrança aguardando. Desde a 0147 o pedido online para
 * retirar ganha senha (senha-do-app.teste.ts); o de entrega, não: é ele que fica de fora aqui.
 */
async function pedidoOnline(): Promise<{ pedidoId: number; aviso: Aviso }> {
  const tel = telefoneDeTeste();
  await pagarPedidoOnline(
    db,
    {
      chave: `t2b-on-${randomUUID()}`,
      receber: "entrega",
      bairroId: bairro,
      endereco: { rua: "Rua do Delivery", numero: "10" },
      itens: [{ produtoId: await pratoComFicha(), quantidade: 1 }],
      cliente: { nome: "Cliente T2b Teste", telefone: tel },
      forma: "pix",
      totalVistoCentavos: 3000,
    },
    { contaId: null },
    pix,
  );
  // Achado pelo telefone (um por pedido), e não pela chave do carrinho (que passa a ser guardada só pelo resumo).
  const x = (
    await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pedido o JOIN loja_pedido_contato k ON k.loja_pedido_id = o.id
      JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE k.telefone = ${tel} ORDER BY o.id DESC LIMIT 1`.execute(db)
  ).rows[0]!;
  return { pedidoId: x.pedido, aviso: await avisoDe(x) };
}

/** Um pedido de balcão com um item lançado (a rodada aberta). */
async function balcao(): Promise<{ pedidoId: number; rodadaId: number }> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Balcão" })).pedidoId;
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: semFicha, quantidade: 1 });
  return { pedidoId, rodadaId };
}

const senhas = async (pedidos: number[]) =>
  (
    await sql<{ pedido_id: number; unidade_id: number; dia: string; numero: number }>`
    SELECT pedido_id, unidade_id, to_char(dia, 'YYYY-MM-DD') AS dia, numero FROM pedido_senha WHERE pedido_id = ANY(${pedidos}::int[]) ORDER BY numero`.execute(db)
  ).rows;
const contador = async (unidadeId: number, dia: string) =>
  (await sql<{ ultima: number }>`SELECT ultima FROM pedido_senha_dia WHERE unidade_id = ${unidadeId} AND dia = ${dia}::date`.execute(db)).rows[0]?.ultima ?? 0;

/** Os números de um dia de uma unidade: sem repetição e sem buraco, de 1 até a última (o contador). */
async function semBuraco(unidadeId: number, dia: string) {
  const r = (await sql<{ numero: number }>`SELECT numero FROM pedido_senha WHERE unidade_id = ${unidadeId} AND dia = ${dia}::date ORDER BY numero`.execute(db)).rows.map((x) => x.numero);
  expect(r).toEqual(Array.from({ length: r.length }, (_, i) => i + 1));
  expect(await contador(unidadeId, dia)).toBe(r.length);
}

const erros = (r: PromiseSettledResult<unknown>[]) => r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason));

// ---------------------------------------------------------------- o miolo, com o instante escolhido

async function loja(): Promise<number> {
  return (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja T2b")} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!
    .id;
}
/**
 * Só no teste: um pedido enviado à cozinha num instante escolhido e a senha dada pelo MIOLO do gatilho (pedido_senha_dar, a
 * mesma função que o gatilho da confirmação do totem chama), para os casos de calendário (meia-noite, horário de verão),
 * de unidade e de transação desfeita. O caminho inteiro do totem tem os seus testes.
 */
async function comSenhaEm(u: number, em: string, banco: Banco = db): Promise<number> {
  const autor = gerente.usuarioId;
  const p = (
    await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em) VALUES (${u}, 'balcao', 'Cliente Teste', 'loja', ${autor}, ${em}::timestamptz) RETURNING id`.execute(banco)
  ).rows[0]!.id;
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${p}, 1, ${autor}, ${em}::timestamptz) RETURNING id`.execute(banco)).rows[0]!.id;
  await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = ${em}::timestamptz WHERE id = ${r}`.execute(banco);
  await sql`SELECT pedido_senha_dar(${p}, ${em}::timestamptz)`.execute(banco);
  return p;
}

describe("só o totem, única e à prova de corrida", () => {
  it("50 pedidos de 50 totens pagos ao mesmo tempo (10 conexões): 50 senhas distintas, sem repetição nem buraco", async () => {
    const pedidos: Cobrado[] = [];
    for (let i = 0; i < 50; i++) pedidos.push(await pedidoDoTotem(await novoTotem()));
    const avisos = await Promise.all(pedidos.map(avisoDe));
    const inicio = Date.now();
    const r = await Promise.allSettled(avisos.map((a, i) => tratarAvisoPix(bancos[i % bancos.length]!, pix, a)));
    const ms = Date.now() - inicio;
    expect(erros(r)).toEqual([]);
    expect(r.flatMap((x) => (x as PromiseFulfilledResult<{ resultados: string[] }>).value.resultados)).toEqual(Array(50).fill("pago"));
    const s = await senhas(pedidos.map((x) => x.pedidoId));
    expect(s).toHaveLength(50);
    expect(new Set(s.map((x) => x.numero)).size).toBe(50);
    expect(new Set(s.map((x) => `${x.unidade_id}|${x.dia}`)).size).toBe(1);
    await semBuraco(s[0]!.unidade_id, s[0]!.dia);
    // Quanto a trava enfileira: 50 confirmações em 10 conexões (folga para a máquina cheia de outras sessões).
    console.info(`50 confirmações do totem juntas: ${ms} ms`);
    expect(ms).toBeLessThan(30_000);
  }, 240_000);

  it("totem, balcão e delivery juntos na mesma unidade: o totem e o balcão ganham, na mesma sequência; o delivery não; nenhuma repetida", async () => {
    const totens: Cobrado[] = [];
    for (let i = 0; i < 10; i++) totens.push(await pedidoDoTotem(await novoTotem()));
    const online = [];
    for (let i = 0; i < 10; i++) online.push(await pedidoOnline());
    const noBalcao = [];
    for (let i = 0; i < 10; i++) noBalcao.push(await balcao());
    const avisos = await Promise.all(totens.map(avisoDe));
    const r = await Promise.allSettled([
      ...avisos.map((a, i) => tratarAvisoPix(bancos[i % bancos.length]!, pix, a)),
      ...online.map((x, i) => tratarAvisoPix(bancos[(i + 3) % bancos.length]!, pix, x.aviso)),
      ...noBalcao.map((x, i) => enviarRodada(bancos[(i + 6) % bancos.length]!, atendente, x)),
    ]);
    expect(erros(r)).toEqual([]);
    const s = await senhas([...totens, ...noBalcao].map((x) => x.pedidoId));
    expect(s).toHaveLength(20);
    expect(new Set(s.map((x) => x.numero)).size).toBe(20);
    expect(new Set(s.map((x) => `${x.unidade_id}|${x.dia}`)).size).toBe(1);
    await semBuraco(s[0]!.unidade_id, s[0]!.dia);
    // H130 e H155: o delivery (entregar no endereço) continua sem senha; o balcão ganha desde a 0155.
    expect(await senhas(online.map((x) => x.pedidoId))).toEqual([]);
  }, 240_000);
});

describe("a ordem das travas (revisão do PR T2b)", () => {
  /**
   * Tudo o que a confirmação grava do "pago" em diante (revisão do PR 575, L6): a cobrança, o Pago, o "quitada", a outbox, o
   * registro do aviso ou da conferência do worker (pix_aviso, gravado por tratarPagamentoPix depois da confirmação) e o alerta
   * (aviso, no caminho do "a devolver"). No pedido pago inteiro pelo convênio, depois do "quitada" só vem a outbox.
   */
  const DEPOIS_DA_CONFIRMACAO = ["loja_pagamento", "pedido_pagamento", "pedido_conta_evento", "outbox_evento", "pix_aviso", "aviso"];
  /**
   * O envio do balcão (0155, H158): a rodada vira 'enviada' e, depois do UPDATE, o envio só grava o histórico da rodada, o
   * alerta do Clube da mesa (aviso), a rodada seguinte ainda aberta (os adiados dela não entram na fila: WHEN estado =
   * 'enviada'), os itens dela e o "enviado" do celular da mesa.
   */
  const DEPOIS_DO_ENVIO = ["pedido_rodada", "pedido_rodada_evento", "pedido_item", "mesa_sessao_evento"];
  it("nenhum gatilho adiado dispara depois dos da senha: no mesmo evento eles são os últimos pelo nome; depois do UPDATE, nenhum", async () => {
    const r = await sql<{ tabela: string; nome: string; adiado: boolean }>`
      SELECT tgrelid::regclass::text AS tabela, tgname AS nome, tginitdeferred AS adiado FROM pg_trigger
      WHERE NOT tgisinternal AND (tgdeferrable OR tgconstraint <> 0)
        AND tgrelid IN (${sql.raw([...DEPOIS_DA_CONFIRMACAO, ...DEPOIS_DO_ENVIO].map((t) => `'${t}'::regclass`).join(", "))})
      ORDER BY 1, tgname::text COLLATE "C"`.execute(db);
    // Em ordem alfabética (a ordem em que o PostgreSQL dispara os gatilhos do mesmo evento, pelo nome em bytes): a senha por
    // último em cada evento. Todos adiados (um gatilho de restrição não adiado, ou que deixou de ser, também aparece aqui).
    expect(r.rows).toEqual([
      // A cobrança do cartão presencial precisa da maquininha (0161): só no INSERT da cobrança (no "Pagar"), nunca na
      // confirmação; e só lê a ordem da maquininha (nenhuma trava).
      { tabela: "loja_pagamento", nome: "loja_pagamento_cartao_com_terminal", adiado: true },
      { tabela: "loja_pagamento", nome: "loja_pagamento_ganha_pontos", adiado: true },
      { tabela: "loja_pagamento", nome: "loja_pagamento_presente_boas_vindas", adiado: true },
      { tabela: "loja_pagamento", nome: "loja_pagamento_senha_do_dia", adiado: true },
      // A própria senha do pedido do app pago inteiro pelo convênio (0147, H133): no "quitada", a penúltima instrução da
      // liberação. No pago pelo provedor ele sai sem travar nada (quem dá a senha é o gatilho da cobrança, logo acima).
      { tabela: "pedido_conta_evento", nome: "pedido_conta_evento_senha_do_dia", adiado: true },
      // O que a loja pública grava direto no item (0182, sondagem de 29/12/2026): só lê, e só entra na fila quando quem grava é
      // a loja (erp_loja); o item é gravado antes da rodada virar 'enviada'.
      { tabela: "pedido_item", nome: "loja_so_o_proprio", adiado: true },
      // A rodada que vira 'enviada': os cinco de antes só leem (os da 0182 e da 0211 só para a loja pública); a senha do balcão (0155) por
      // último.
      { tabela: "pedido_rodada", nome: "loja_rodada_presente_confere", adiado: true },
      { tabela: "pedido_rodada", nome: "loja_rodada_so_com_pagamento", adiado: true },
      { tabela: "pedido_rodada", nome: "loja_so_o_proprio", adiado: true },
      // A baixa do envio pela loja conferida pela ficha técnica (0211, Segurança S5): só lê, e só para a loja pública.
      { tabela: "pedido_rodada", nome: "loja_so_o_proprio_baixa_pela_ficha", adiado: true },
      { tabela: "pedido_rodada", nome: "totem_rodada_sem_falta", adiado: true },
      { tabela: "pedido_rodada", nome: "ultima_trava_senha_do_balcao", adiado: true },
    ]);
    // O da senha do balcão está no MESMO evento dos outros três (INSERT ou UPDATE da coluna estado, uma linha por vez).
    const eventos = (
      await sql<{ nome: string; tipo: number; colunas: string }>`SELECT tgname AS nome, tgtype::int AS tipo, tgattr::text AS colunas FROM pg_trigger
        WHERE tgrelid = 'pedido_rodada'::regclass AND tgdeferrable ORDER BY 1`.execute(db)
    ).rows;
    expect(new Set(eventos.map((x) => `${x.tipo}|${x.colunas}`)).size).toBe(1);
  });

  it("(a) com a senha de uma confirmação do totem presa: o delivery da mesma unidade não espera; outro totem e o balcão esperam só o COMMIT", async () => {
    const a = await pedidoDoTotem(await novoTotem());
    const outro = await pedidoDoTotem(await novoTotem());
    const b = await balcao();
    const online = await pedidoOnline();
    const avisoDoOutro = await avisoDe(outro);
    const pagoA = (await pix.pagar(a.txid)).pagamento;
    const tempos = { onlineMs: 0, outroFim: 0, balcaoFim: 0, commit: 0 };
    let doOutro: Promise<unknown> | null = null;
    let doBalcao: Promise<unknown> | null = null;
    await db.transaction().execute(async (trx) => {
      // A confirmação de verdade (a mesma função do aviso) e os gatilhos adiados disparados agora, na ordem do COMMIT: o Clube
      // e, por último, a senha. A trava do contador fica presa até o fim desta transação.
      expect((await tratarPagamentoOnlineNaTrx(trx, a.cobrancaId, pagoA)).desfecho).toBe("pago");
      await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
      const t = Date.now();
      expect((await tratarAvisoPix(bancos[1]!, pix, online.aviso)).resultados).toEqual(["pago"]);
      tempos.onlineMs = Date.now() - t;
      // Outro totem da mesma unidade espera a trava do contador (o COMMIT desta transação); desde a 0155, o balcão também,
      // no COMMIT do envio dele.
      doOutro = tratarAvisoPix(bancos[2]!, pix, avisoDoOutro).then((x) => {
        tempos.outroFim = Date.now();
        return x;
      });
      await esperar(300);
      doBalcao = enviarRodada(bancos[0]!, atendente, b).then((x) => {
        tempos.balcaoFim = Date.now();
        return x;
      });
      await esperar(800);
      expect([tempos.outroFim, tempos.balcaoFim]).toEqual([0, 0]);
      tempos.commit = Date.now();
    });
    expect(((await doOutro!) as { resultados: string[] }).resultados).toEqual(["pago"]);
    expect(((await doBalcao!) as { repetido: boolean }).repetido).toBe(false);
    console.info(
      `com a senha presa: delivery ${tempos.onlineMs} ms; o outro totem terminou ${tempos.outroFim - tempos.commit} ms e o balcão ${tempos.balcaoFim - tempos.commit} ms depois do COMMIT`,
    );
    expect(tempos.onlineMs).toBeLessThan(2000);
    expect(tempos.outroFim).toBeGreaterThanOrEqual(tempos.commit);
    expect(tempos.balcaoFim).toBeGreaterThanOrEqual(tempos.commit);
    // Os três em sequência: quem segurava primeiro; o outro totem e o balcão, que esperavam o mesmo COMMIT, com os dois
    // números seguintes (em qualquer ordem: os dois acordam juntos e disputam a linha do contador).
    const s = await senhas([a.pedidoId, outro.pedidoId, b.pedidoId]);
    expect(s[0]!.pedido_id).toBe(a.pedidoId);
    expect(s.map((x) => x.numero)).toEqual([s[0]!.numero, s[0]!.numero + 1, s[0]!.numero + 2]);
    expect(new Set(s.slice(1).map((x) => x.pedido_id))).toEqual(new Set([outro.pedidoId, b.pedidoId]));
  }, 120_000);

  it("(b) quem segura a trava do Clube de uma conta e envia uma rodada não entra em impasse com a confirmação do totem", async () => {
    const conta = 900_000 + Math.floor(Math.random() * 99_999);
    const a = await pedidoDoTotem(await novoTotem());
    const b = await balcao();
    const avisoA = await avisoDe(a);
    const r = await Promise.allSettled([
      bancos[3]!.transaction().execute(async (trx) => {
        // A mesma trava que os gatilhos do Clube pegam (0094), e depois o envio de verdade de uma rodada da loja.
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`clube_pontos:${conta}`}))`.execute(trx);
        await esperar(300);
        await enviarRodadaNaTrx(trx, { ...atendente, unidadeId: atendente.unidadeId! }, b, null);
        await esperar(300);
      }),
      tratarAvisoPix(bancos[4]!, pix, avisoA),
    ]);
    expect(erros(r)).toEqual([]);
    // Os dois com senha (o balcão desde a 0155), sem repetir.
    const s = await senhas([a.pedidoId, b.pedidoId]);
    expect(s).toHaveLength(2);
    expect(new Set(s.map((x) => x.numero)).size).toBe(2);
  });
});

describe("não pula número", () => {
  it("pago que não foi à cozinha (a loja fechou antes da confirmação: devolução) não gasta senha", async () => {
    const antes = await pedidoDoTotem();
    await tratarAvisoPix(db, pix, await avisoDe(antes));
    const s0 = (await senhas([antes.pedidoId]))[0]!;
    const fechada = await pedidoDoTotem();
    const aviso = await avisoDe(fechada);
    await pausarVenda(db, gerente, { canal: "loja", minutos: 30, motivo: "Fila grande" });
    try {
      expect((await tratarAvisoPix(db, pix, aviso)).resultados).toEqual(["loja_fechada"]);
    } finally {
      await abrirSempre(db);
    }
    expect(await senhas([fechada.pedidoId])).toEqual([]);
    expect(await situacaoNoTotem(totemDb, totem, fechada.cobrancaId)).toMatchObject({ estado: "devolvido" });
    expect(await contador(s0.unidade_id, s0.dia)).toBe(s0.numero);
    const depois = await pedidoDoTotem();
    await tratarAvisoPix(db, pix, await avisoDe(depois));
    // Ninguém mais pagou no totem desta unidade entre os dois (os arquivos rodam um de cada vez): o próximo, sem buraco.
    expect((await senhas([depois.pedidoId]))[0]!.numero).toBe(s0.numero + 1);
    await semBuraco(s0.unidade_id, s0.dia);
  });

  it("transação desfeita não gasta senha: ROLLBACK inteiro e o ponto de retorno (como o envio que falha)", async () => {
    const u = await loja();
    const em = "2026-12-20T15:00:00Z";
    await comSenhaEm(u, em);
    await db
      .transaction()
      .execute(async (trx) => {
        await comSenhaEm(u, em, trx);
        throw new Error("desfaz");
      })
      .catch((e: unknown) => expect(String(e)).toContain("desfaz"));
    await db.transaction().execute(async (trx) => {
      await sql`SAVEPOINT envio`.execute(trx);
      await comSenhaEm(u, em, trx);
      await sql`ROLLBACK TO SAVEPOINT envio`.execute(trx);
    });
    const depois = await comSenhaEm(u, em);
    expect((await senhas([depois]))[0]!.numero).toBe(2);
    await semBuraco(u, "2026-12-20");
  });

  it("senha de pedido cancelado depois do ticket não volta: o próximo pega o número seguinte", async () => {
    const u = await loja();
    const em = "2026-12-21T15:00:00Z";
    const p1 = await comSenhaEm(u, em);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p1}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    const p2 = await comSenhaEm(u, em);
    expect((await senhas([p1, p2])).map((x) => x.numero)).toEqual([1, 2]);
  });
});

describe("recomeça a cada dia, por unidade, no fuso da loja", () => {
  it("meia-noite em São Paulo recomeça a contagem", async () => {
    const u = await loja();
    // 23h58 e 23h59:59 de sexta, 18/12, em São Paulo = 02h58 e 02h59:59 UTC de 19/12; 00h00 e 00h01 de sábado = 03h00 e 03h01 UTC.
    const ps = [];
    for (const em of ["2026-12-19T02:58:00Z", "2026-12-19T02:59:59.999Z", "2026-12-19T03:00:00Z", "2026-12-19T03:01:00Z"]) ps.push(await comSenhaEm(u, em));
    const s = new Map((await senhas(ps)).map((x) => [x.pedido_id, x]));
    expect(ps.map((p) => `${s.get(p)!.dia} ${s.get(p)!.numero}`)).toEqual(["2026-12-18 1", "2026-12-18 2", "2026-12-19 1", "2026-12-19 2"]);
  });

  it("os horários de verão antigos (até 2019): o dia segue o relógio da loja", async () => {
    const u = await loja();
    // Começo (04/11/2018): à meia-noite o relógio pulou para 01h00 (UTC-2). 02h59 UTC = 23h59 de 03/11; 03h00 UTC = 01h00 de 04/11.
    // Fim (17/02/2019): à meia-noite de 17/02 o relógio voltou para 23h00 de 16/02 (UTC-3). 01h30 UTC = 23h30 de 16/02 (ainda de
    // verão); 02h30 UTC = 23h30 de 16/02 de novo; 03h00 UTC = 00h00 de 17/02.
    const casos = ["2018-11-04T02:59:00Z", "2018-11-04T03:00:00Z", "2019-02-17T01:30:00Z", "2019-02-17T02:30:00Z", "2019-02-17T03:00:00Z"];
    const ps = [];
    for (const em of casos) ps.push(await comSenhaEm(u, em));
    const s = new Map((await senhas(ps)).map((x) => [x.pedido_id, x]));
    expect(ps.map((p) => `${s.get(p)!.dia} ${s.get(p)!.numero}`)).toEqual(["2018-11-03 1", "2018-11-04 1", "2019-02-16 1", "2019-02-16 2", "2019-02-17 1"]);
  });

  it("o fuso da sessão não conta (uma sessão em Kiritimati, UTC+14)", async () => {
    const u = await loja();
    const p = await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL TIME ZONE 'Pacific/Kiritimati'`.execute(trx);
      // 23h30 de 22/12 em São Paulo = 02h30 UTC de 23/12 = 16h30 de 23/12 em Kiritimati.
      return comSenhaEm(u, "2026-12-23T02:30:00Z", trx);
    });
    expect((await senhas([p]))[0]!.dia).toBe("2026-12-22");
  });

  it("duas unidades no mesmo dia não dividem senhas, nem em paralelo (20 em 10 conexões): cada uma de 1 a 10", async () => {
    const u1 = await loja();
    const u2 = await loja();
    const em = "2026-12-22T16:00:00Z";
    const r = await Promise.all(Array.from({ length: 20 }, (_, i) => comSenhaEm(i % 2 ? u2 : u1, em, bancos[i % bancos.length]!)));
    expect(await senhas(r)).toHaveLength(20);
    await semBuraco(u1, "2026-12-22");
    await semBuraco(u2, "2026-12-22");
    expect(await contador(u1, "2026-12-22")).toBe(10);
    expect(await contador(u2, "2026-12-22")).toBe(10);
  });

  it("passado o teto de 99.999 num dia, o miolo não falha: o pedido fica sem senha e o contador não passa do teto", async () => {
    const u = await loja();
    await sql`INSERT INTO pedido_senha_dia (unidade_id, dia, ultima) VALUES (${u}, '2026-12-24', 99999)`.execute(db);
    const p = await comSenhaEm(u, "2026-12-24T16:00:00Z");
    expect(await senhas([p])).toEqual([]);
    expect(await contador(u, "2026-12-24")).toBe(99999);
    // A gerência recebe um alerta urgente, um só por unidade e dia (o segundo pedido no teto não repete).
    const p2 = await comSenhaEm(u, "2026-12-24T16:05:00Z");
    expect(await senhas([p2])).toEqual([]);
    const alertas = (await sql<{ para_cargos: string[]; prioridade: string; natureza: string; texto: string }>`
      SELECT para_cargos, prioridade, natureza, texto FROM aviso WHERE tipo = 'totem.senha_no_teto' AND unidade_id = ${u}`.execute(db)).rows;
    expect(alertas.map(({ texto: _, ...x }) => x)).toEqual([{ para_cargos: ["dono", "administrador", "gerente_geral", "gerente"], prioridade: "urgente", natureza: "alerta" }]);
    // O texto fala da senha do dia em geral (0155, H159): o totem, o app e o balcão.
    expect(alertas[0]!.texto).toMatch(/^A senha do dia passou de 99\.999 hoje\./);
    expect(alertas[0]!.texto).toMatch(/totem.*app.*balcão/);
  });
});

describe("uma vez por pedido", () => {
  it("aviso repetido do provedor (simultâneo e depois) não muda a senha nem gasta número", async () => {
    const x = await pedidoDoTotem();
    const aviso = await avisoDe(x);
    await tratarAvisoPix(db, pix, aviso);
    const antes = (await senhaDoPedido(db, x.pedidoId))!;
    const s0 = (await senhas([x.pedidoId]))[0]!;
    const ultima = await contador(s0.unidade_id, s0.dia);
    await Promise.all(Array.from({ length: 5 }, (_, i) => tratarAvisoPix(bancos[i]!, pix, aviso)));
    await tratarAvisoPix(db, pix, aviso);
    expect(await senhaDoPedido(db, x.pedidoId)).toEqual(antes);
    expect(await senhas([x.pedidoId])).toHaveLength(1);
    expect(await contador(s0.unidade_id, s0.dia)).toBe(ultima);
  });

  it("o miolo chamado de novo para o mesmo pedido devolve a mesma senha", async () => {
    const u = await loja();
    const p = await comSenhaEm(u, "2026-12-23T15:00:00Z");
    const de = async () => (await sql<{ n: number }>`SELECT pedido_senha_dar(${p}, '2026-12-23T18:00:00Z'::timestamptz) AS n`.execute(db)).rows[0]!.n;
    expect([await de(), await de()]).toEqual([1, 1]);
    expect(await contador(u, "2026-12-23")).toBe(1);
  });
});

describe("onde aparece", () => {
  it("tela final do totem, cozinha e histórico: a mesma senha; o totem só lê a do próprio pedido", async () => {
    const x = await pedidoDoTotem();
    await tratarAvisoPix(db, pix, await avisoDe(x));
    const s = (await senhaDoPedido(db, x.pedidoId))!;
    expect(s.texto).toMatch(/^\d{3,}$/);
    expect(await situacaoNoTotem(totemDb, totem, x.cobrancaId)).toMatchObject({ estado: "pago", pedidoId: x.pedidoId, senha: s.texto });
    // Outro totem não lê a senha deste pedido (nem pela função); o papel do totem não lê a tabela.
    const outro = await novoTotem();
    const daFuncao = async (token: string) => (await sql<{ n: number | null }>`SELECT totem_senha_do_pedido(${token}, ${x.cobrancaId}) AS n`.execute(totemDb)).rows[0]!.n;
    expect(await daFuncao(outro.tokenResumo)).toBeNull();
    expect(await daFuncao(hashToken("inventado"))).toBeNull();
    expect(textoDaSenha((await daFuncao(totem.tokenResumo))!)).toBe(s.texto);
    await expect(sql`SELECT count(*) FROM pedido_senha`.execute(totemDb)).rejects.toThrow(/permission denied|permissão negada/);
    // A cozinha (o painel da gestão) e o histórico.
    const cartoes = (await painelDaProducao(db, gerente)).cartoes.filter((c) => c.pedidoId === x.pedidoId);
    expect(cartoes.length).toBeGreaterThan(0);
    expect(cartoes.every((c) => c.senha === s.texto)).toBe(true);
    const busca = await buscarPedidos(db, gerente, { numero: x.pedidoId });
    expect(busca.pedidos[0]).toMatchObject({ id: x.pedidoId, senha: s.texto, canal: "totem", rotulo: "Totem: Ana" });
    const linha = await linhaDoTempo(db, gerente, x.pedidoId);
    expect(linha).toMatchObject({ senha: s.texto, canal: "totem" });
    expect(linha.eventos.filter((e) => e.texto === `Senha do dia: ${s.texto}`)).toHaveLength(1);
    // O balcão, desde a 0155, com a senha dele na cozinha (a seguinte do dia, depois da do totem).
    const b = await balcao();
    await enviarRodada(db, atendente, b);
    const sb = (await senhaDoPedido(db, b.pedidoId))!;
    expect(sb.numero).toBeGreaterThan(s.numero);
    expect((await painelDaProducao(db, gerente)).cartoes.filter((c) => c.pedidoId === b.pedidoId).every((c) => c.senha === sb.texto)).toBe(true);
  });

  it("histórico: o filtro Totem traz o pedido do totem e não o do balcão; o filtro Balcão, o contrário", async () => {
    const x = await pedidoDoTotem();
    await tratarAvisoPix(db, pix, await avisoDe(x));
    const b = await balcao();
    await enviarRodada(db, atendente, b);
    const ids = async (canal: string) => (await buscarPedidos(db, gerente, { canal })).pedidos.map((p) => p.id);
    const doTotem = await ids("totem");
    const doBalcao = await ids("balcao");
    expect(doTotem).toContain(x.pedidoId);
    expect(doTotem).not.toContain(b.pedidoId);
    expect(doBalcao).toContain(b.pedidoId);
    expect(doBalcao).not.toContain(x.pedidoId);
  });

  it("relatório de vendas e tela Hoje: o totem numa linha própria, separado do balcão e do delivery; o salão sem o totem", async () => {
    const doRelatorio = async () => {
      const r = await relatorioDeVendas(db, dono, {});
      const de = (c: string) => r.canais.find((x) => x.canal === c) ?? { pedidos: 0, valorCentavos: 0 };
      return { totem: de("totem"), balcao: de("balcao"), delivery: de("delivery") };
    };
    const daHoje = async (a: Ator) => {
      const h = await painelDeHoje(db, a, {});
      const de = (o: string) => h.origens?.find((x) => x.origem === o) ?? { pedidos: 0, valorCentavos: 0 };
      return { totem: de("totem"), loja: de("loja"), pedidos: h.pedidos, origens: h.origens?.map((x) => x.origem) ?? [] };
    };
    const r0 = await doRelatorio();
    const h0 = await daHoje(dono);
    const s0 = await daHoje(supervisor);
    const x = await pedidoDoTotem();
    await tratarAvisoPix(db, pix, await avisoDe(x));
    const b = await balcao();
    await enviarRodada(db, atendente, b);
    const r1 = await doRelatorio();
    const h1 = await daHoje(dono);
    const s1 = await daHoje(supervisor);
    expect([r1.totem.pedidos! - r0.totem.pedidos!, r1.totem.valorCentavos - r0.totem.valorCentavos]).toEqual([1, 2500]);
    expect([r1.balcao.pedidos! - r0.balcao.pedidos!, r1.balcao.valorCentavos - r0.balcao.valorCentavos]).toEqual([1, 800]);
    expect(r1.delivery.valorCentavos).toBe(r0.delivery.valorCentavos);
    expect([h1.totem.pedidos! - h0.totem.pedidos!, h1.totem.valorCentavos! - h0.totem.valorCentavos!]).toEqual([1, 2500]);
    expect([h1.loja.pedidos! - h0.loja.pedidos!, h1.loja.valorCentavos! - h0.loja.valorCentavos!]).toEqual([1, 800]);
    expect(h1.origens).toEqual(expect.arrayContaining(["loja", "totem"]));
    // O supervisor: "Pedidos do salão" sem o totem (o totem aparece à parte, em "Por origem") e sem o delivery.
    expect(s1.pedidos!.soSalao).toBe(true);
    expect(s1.pedidos!.atual - s0.pedidos!.atual).toBe(1);
    expect(s1.totem.pedidos! - s0.totem.pedidos!).toBe(1);
    expect(s1.origens).not.toContain("delivery");
  });

  it("o texto: três algarismos; de 1000 em diante, o número inteiro", () => {
    expect([1, 47, 999, 1000, 12345].map(textoDaSenha)).toEqual(["001", "047", "999", "1000", "12345"]);
  });
});

describe("só o banco grava; a loja não lê", () => {
  it("gravar, mudar ou apagar à mão é recusado; o contador só avança de um em um; os papéis certos", async () => {
    const u = await loja();
    const p = await comSenhaEm(u, "2026-12-23T16:00:00Z");
    const recusa = (q: Promise<unknown>) => expect(q).rejects.toThrow();
    await recusa(sql`UPDATE pedido_senha SET numero = 99 WHERE pedido_id = ${p}`.execute(db));
    await recusa(sql`DELETE FROM pedido_senha WHERE pedido_id = ${p}`.execute(db));
    await recusa(sql`UPDATE pedido_senha_dia SET ultima = ultima + 2 WHERE unidade_id = ${u}`.execute(db));
    await recusa(sql`UPDATE pedido_senha_dia SET ultima = ultima - 1 WHERE unidade_id = ${u}`.execute(db));
    await recusa(sql`DELETE FROM pedido_senha_dia WHERE unidade_id = ${u}`.execute(db));
    // Uma senha repetida à mão (outro pedido) bate na unicidade (unidade, dia, número).
    const q = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) VALUES (${u}, 'balcao', 'Cliente Teste', 'loja', ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!
      .id;
    const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${q}, 1, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO pedido_senha (pedido_id, unidade_id, dia, numero, rodada_id) VALUES (${q}, ${u}, '2026-12-23', 1, ${r})`.execute(db)).rejects.toThrow(/pedido_senha_unica/);
    // Sem envio à cozinha, sem senha.
    await expect(sql`SELECT pedido_senha_dar(${q}, now())`.execute(db)).rejects.toThrow(/ainda não foi para a cozinha/);
    // A loja (papel público) não lê nada da senha; a gestão e o worker não gravam nem chamam o miolo.
    const lojaDb = await bancoDaLoja(db);
    try {
      await expect(sql`SELECT count(*) FROM pedido_senha`.execute(lojaDb)).rejects.toThrow(/permission denied|permissão negada/);
      await expect(sql`SELECT count(*) FROM pedido_senha_dia`.execute(lojaDb)).rejects.toThrow(/permission denied|permissão negada/);
    } finally {
      await lojaDb.destroy();
    }
    const papeis = (
      await sql<Record<string, boolean>>`SELECT
        has_table_privilege('erp_app', 'pedido_senha', 'SELECT') AS app_le, has_table_privilege('erp_app', 'pedido_senha', 'INSERT') AS app_grava,
        has_table_privilege('erp_worker', 'pedido_senha_dia', 'UPDATE') AS worker_grava,
        has_function_privilege('erp_app', 'pedido_senha_dar(integer, timestamptz)', 'EXECUTE') AS app_da,
        has_function_privilege('erp_totem', 'pedido_senha_dar(integer, timestamptz)', 'EXECUTE') AS totem_da,
        has_function_privilege('erp_totem', 'totem_senha_do_pedido(text, integer)', 'EXECUTE') AS totem_le,
        has_function_privilege('erp_app', 'totem_senha_do_pedido(text, integer)', 'EXECUTE') AS app_le_do_totem`.execute(db)
    ).rows[0]!;
    expect(papeis).toEqual({ app_le: true, app_grava: false, worker_grava: false, app_da: false, totem_da: false, totem_le: true, app_le_do_totem: false });
  });
});

// ---------------------------------------------------------------- o caminho inteiro, com o relógio da loja escolhido

/**
 * Só no teste: a unidade do totem num fuso POSIX escolhido na hora (o PostgreSQL aceita "TBB+hh:mm:ss", oeste positivo), para
 * o relógio da loja marcar o instante que o teste quer, com o relógio de verdade do banco. Só o banco usa o fuso no caminho do
 * aviso; o fuso de verdade volta antes de qualquer tela (o Intl do Node não conhece fuso POSIX).
 */
async function fusoParaMarcar(segundosLocais: number, lado: "oeste"): Promise<string> {
  const s = Number((await sql<{ s: number }>`SELECT extract(epoch FROM clock_timestamp())::float8 AS s`.execute(db)).rows[0]!.s) % 86400;
  // Quanto somar ao UTC para o relógio da loja marcar `segundosLocais` agora, a oeste (negativo). O lado a leste ("o dia seguinte
  // ao do UTC") era só do teste do teto, que hoje roda numa loja só dele (o teto nunca fica na unidade compartilhada).
  let k = Math.round((((segundosLocais - s) % 86400) + 86400) % 86400);
  if (lado === "oeste") k -= 86400;
  const p = Math.abs(k);
  const dois = (x: number) => String(x).padStart(2, "0");
  return `TBB${k > 0 ? "-" : "+"}${dois(Math.floor(p / 3600))}:${dois(Math.floor((p % 3600) / 60))}:${dois(p % 60)}`;
}
async function comFusoDaUnidade<T>(fuso: string, fn: () => Promise<T>): Promise<T> {
  await sql`UPDATE unidade SET fuso_horario = ${fuso} WHERE id = ${totem.unidadeId}`.execute(db);
  try {
    return await fn();
  } finally {
    await devolverOFuso();
  }
}

describe("o caminho inteiro, perto da meia-noite e no teto", () => {
  it("\"Pagar\" às 23h59 e o aviso do Pix depois da meia-noite da loja: o dia da senha é o do envio à cozinha, no fuso da unidade", async () => {
    const x = await pedidoDoTotem();
    const aviso = await avisoDe(x);
    // A loja marca 23h59min58s agora (o "Pagar" acabou de acontecer, antes da meia-noite); o aviso chega depois da meia-noite.
    const fuso = await fusoParaMarcar(86398, "oeste");
    const r = await comFusoDaUnidade(fuso, async () => {
      const pagar = (await sql<{ dia: string; hora: string }>`SELECT to_char(p.aberto_em AT TIME ZONE ${fuso}, 'YYYY-MM-DD') AS dia, to_char(p.aberto_em AT TIME ZONE ${fuso}, 'HH24:MI') AS hora
        FROM pedido p WHERE p.id = ${x.pedidoId}`.execute(db)).rows[0]!;
      await esperar(2500);
      expect((await tratarAvisoPix(db, pix, aviso)).resultados).toEqual(["pago"]);
      const envio = (await sql<{ dia: string; hora: string }>`SELECT to_char(r.enviada_em AT TIME ZONE ${fuso}, 'YYYY-MM-DD') AS dia, to_char(r.enviada_em AT TIME ZONE ${fuso}, 'HH24:MI') AS hora
        FROM pedido_rodada r WHERE r.pedido_id = ${x.pedidoId} AND r.estado = 'enviada'`.execute(db)).rows[0]!;
      return { pagar, envio };
    });
    expect(r.pagar.hora).toBe("23:59");
    expect(r.envio.hora).toBe("00:00");
    expect(r.envio.dia > r.pagar.dia).toBe(true);
    const s = (await senhas([x.pedidoId]))[0]!;
    expect(s.dia).toBe(r.envio.dia);
  });

  it("passado o teto do dia, o aviso confirma o pagamento (vai à cozinha, sem senha) e a tela do totem mostra o número do pedido", async () => {
    // Numa loja só deste teste (um banco só dele, com a semente: a unidade, a equipe, o totem e o cardápio próprios). O contador
    // no teto NUNCA fica na unidade compartilhada: antes, o teto ia para "o dia seguinte ao do UTC" da unidade de todos e,
    // virada a meia-noite UTC no meio da rodada, esse dia passava a ser o de hoje dos outros arquivos (o CI do PR 775, às
    // 00h01 UTC de 31/12/2026: o pedido do balcão das 00h00 ficou sem senha, no teto).
    await comBancoSoDoTeste(db, "tetodasenha", async (iso, url) => {
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(iso);
      const totemIso = await bancoDoTotem(iso, url);
      try {
        const g = await atorDoCargo(iso, "gerente_geral");
        const pixIso = new ProvedorPixSimulado(iso);
        const pixDoTotemIso = new ProvedorPixSimulado(totemIso);
        await salvarConfigDaLojaOnline(iso, g, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
        const categoria = (await salvarCategoria(iso, g, { nome: nome("Categoria teto") })).id;
        const chapaIso = (await salvarTipoDeProducao(iso, g, { nome: nome("Chapa teto"), area: "cozinha" })).id;
        const carne = (await salvarIngrediente(iso, g, { nome: nome("Carne teto"), unidadeBase: "g", area: "cozinha" })).id;
        await registrarEntrada(iso, g, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "em_uso", valorCentavos: 1000 }] });
        const prato = (await salvarProduto(iso, g, { nome: nome("Burger teto"), categoriaId: categoria, precoCentavos: 2500, tipoProducaoId: chapaIso, tempoPreparoMin: 10 })).id;
        await salvarFicha(iso, g, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
        await zerarJanelaDoTotem(iso);
        const c = await cadastrarTotem(iso, g, { nome: nome("Totem teto") });
        const r = await parearTotem(totemIso, { codigo: c.codigo }, { ip: ip() });
        const t: TotemNoServidor = { ...r.totem, tokenResumo: hashToken(r.token) };
        const cob = await pagarNoTotem(totemIso, t, { chave: `t2b-teto-${randomUUID()}`, modo: "aqui", itens: [{ produtoId: prato, quantidade: 1 }], nome: "Ana", totalVistoCentavos: 2500 }, pixDoTotemIso);
        const x = (
          await sql<{ pedido: number; txid: string }>`SELECT o.pedido_id AS pedido, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cob.cobrancaId}`.execute(iso)
        ).rows[0]!;
        const aviso = (await pixIso.pagar(x.txid)).aviso;
        // O dia de hoje da loja (no fuso dela), com o contador já no teto.
        const dia = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE u.fuso_horario, 'YYYY-MM-DD') AS d FROM unidade u WHERE u.id = ${t.unidadeId}`.execute(iso)).rows[0]!.d;
        await sql`INSERT INTO pedido_senha_dia (unidade_id, dia, ultima) VALUES (${t.unidadeId}, ${dia}::date, 99999)`.execute(iso);
        expect((await tratarAvisoPix(iso, pixIso, aviso)).resultados).toEqual(["pago"]);
        const ultima = (await sql<{ ultima: number }>`SELECT ultima FROM pedido_senha_dia WHERE unidade_id = ${t.unidadeId} AND dia = ${dia}::date`.execute(iso)).rows[0]!.ultima;
        expect(ultima).toBe(99999);
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_senha WHERE pedido_id = ${x.pedido}`.execute(iso)).rows[0]!.n).toBe(0);
        const baixa = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${x.pedido} AND estado = 'enviada' AND movimento_id IS NOT NULL`.execute(iso)).rows[0]!.n;
        expect(baixa).toBe(1);
        // Pedido pago sem senha (o mesmo dos pagos antes da 0123): o número do pedido no lugar, sem erro.
        expect(await situacaoNoTotem(totemIso, t, cob.cobrancaId)).toMatchObject({ estado: "pago", pedidoId: x.pedido, senha: String(x.pedido) });
      } finally {
        await totemIso.destroy();
      }
    });
  }, 60_000);
});

// ---------------------------------------------------------------- o dia da senha é contado uma vez só

/**
 * Só no teste: um pedido do balcão de uma unidade só deste teste, enviado à cozinha AGORA (o relógio do banco, como o envio de
 * verdade, pedidos.ts) dentro de `trx`, sem chamar o miolo: quem dá a senha é o gatilho adiado do balcão (0155), no COMMIT.
 * Devolve o pedido e o dia e a hora do envio no fuso `fuso`.
 */
async function enviadoAgora(trx: Banco, u: number, fuso: string): Promise<{ pedidoId: number; dia: string; hora: string }> {
  const autor = gerente.usuarioId;
  const pedidoId = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) VALUES (${u}, 'balcao', 'Cliente Teste', 'loja', ${autor}) RETURNING id`.execute(trx))
    .rows[0]!.id;
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedidoId}, 1, ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
  const e = (
    await sql<{ dia: string; hora: string }>`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = clock_timestamp() WHERE id = ${r}
      RETURNING to_char(enviada_em AT TIME ZONE ${fuso}, 'YYYY-MM-DD') AS dia, to_char(enviada_em AT TIME ZONE ${fuso}, 'HH24:MI') AS hora`.execute(trx)
  ).rows[0]!;
  // O gatilho é adiado: dentro da transação, ainda sem senha e sem contador andando.
  expect((await sql`SELECT 1 FROM pedido_senha WHERE pedido_id = ${pedidoId}`.execute(trx)).rows).toEqual([]);
  return { pedidoId, ...e };
}
const diaDaSenha = async (pedidoId: number, fuso: string) =>
  (
    await sql<{ dia: string; numero: number; dada: string }>`SELECT to_char(dia, 'YYYY-MM-DD') AS dia, numero, to_char(em AT TIME ZONE ${fuso}, 'YYYY-MM-DD') AS dada
      FROM pedido_senha WHERE pedido_id = ${pedidoId}`.execute(db)
  ).rows;

describe("o dia da senha é contado uma vez só (a falha solta do 'sem buraco', 29/12/2026)", () => {
  // O miolo (pedido_senha_dar) lê o fuso da unidade UMA vez e conta o dia UMA vez, do instante do envio (enviada_em, gravado
  // pelo relógio do banco); o contador e a linha da senha usam esse mesmo dia, e a chave estrangeira (unidade, dia) da linha
  // para o contador recusa os dois em dias diferentes. Estes casos mexem só em unidades criadas aqui.
  it("envio às 23h59 e COMMIT depois da meia-noite da loja: a senha fica no dia do envio, o contador e a linha no mesmo dia", async () => {
    const u = await loja();
    // A loja marca 23h59min50s agora (a oeste); a transação do envio fica aberta até passar da meia-noite dela.
    const fuso = await fusoParaMarcar(86390, "oeste");
    await sql`UPDATE unidade SET fuso_horario = ${fuso} WHERE id = ${u}`.execute(db);
    const r = await db.transaction().execute(async (trx) => {
      const x = await enviadoAgora(trx, u, fuso);
      const falta = Number(
        (
          await sql<{ s: number }>`SELECT extract(epoch FROM date_trunc('day', clock_timestamp() AT TIME ZONE ${fuso}) + interval '1 day' - clock_timestamp() AT TIME ZONE ${fuso})::float8 AS s`.execute(
            trx,
          )
        ).rows[0]!.s,
      );
      await esperar(falta * 1000 + 1500);
      return x;
    });
    const seguinte = (await sql<{ d: string }>`SELECT to_char(${r.dia}::date + 1, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    expect(r.hora).toBe("23:59");
    // A senha foi dada no COMMIT, já no dia seguinte da loja (em), mas o dia dela é o do envio, e o número é o 1º desse dia.
    expect(await diaDaSenha(r.pedidoId, fuso)).toEqual([{ dia: r.dia, numero: 1, dada: seguinte }]);
    expect(await contador(u, r.dia)).toBe(1);
    expect(await contador(u, seguinte)).toBe(0);
    await semBuraco(u, r.dia);
  }, 60_000);

  it("o fuso da unidade trocado por outra conexão entre o envio e o COMMIT: lido uma vez, o contador e a linha no mesmo dia", async () => {
    const u = await loja();
    const r = await db.transaction().execute(async (trx) => {
      const x = await enviadoAgora(trx, u, "America/Sao_Paulo");
      // Um fuso em que o instante do envio cai ao meio-dia do dia ANTERIOR ao de São Paulo (a oeste; acima de 24 h, que o
      // PostgreSQL aceita no fuso POSIX).
      const k = Math.round(
        Number(
          (
            await sql<{ s: number }>`SELECT extract(epoch FROM r.enviada_em - (((${x.dia}::date - 1) + time '12:00') AT TIME ZONE 'UTC'))::float8 AS s
              FROM pedido_rodada r WHERE r.pedido_id = ${x.pedidoId}`.execute(trx)
          ).rows[0]!.s,
        ),
      );
      expect(k).toBeGreaterThan(0);
      const dois = (n: number) => String(n).padStart(2, "0");
      const fuso = `TBB+${dois(Math.floor(k / 3600))}:${dois(Math.floor((k % 3600) / 60))}:${dois(k % 60)}`;
      // A troca vem de outra conexão e é confirmada antes do COMMIT do envio (não espera por ele: o envio só trava o pedido).
      await bancos[0]!.transaction().execute(async (outra) => {
        await sql`SET LOCAL lock_timeout = '5s'`.execute(outra);
        await sql`UPDATE unidade SET fuso_horario = ${fuso} WHERE id = ${u}`.execute(outra);
      });
      return { ...x, fuso };
    });
    const anterior = (await sql<{ d: string }>`SELECT to_char(${r.dia}::date - 1, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
    // O fuso é lido quando a senha é dada (no COMMIT): o dia do envio no fuso novo, o mesmo no contador e na linha.
    const s = await diaDaSenha(r.pedidoId, r.fuso);
    expect(s.map(({ dia, numero }) => ({ dia, numero }))).toEqual([{ dia: anterior, numero: 1 }]);
    expect(await contador(u, anterior)).toBe(1);
    expect(await contador(u, r.dia)).toBe(0);
    await semBuraco(u, anterior);
  });
});
