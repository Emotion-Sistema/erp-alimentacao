/**
 * Convênio no pedido online, teto geral e os gatilhos da parte 3 (E27 parte 3, decisão 0059; RC-01; decisões 0047, 0053,
 * 0057 e 0058). Contra PostgreSQL real, duas conexões nas disputas, só dados fictícios, com os provedores de SIMULAÇÃO.
 * Cobre: o desconto do convênio só com o vínculo aprovado; a parte da empresa na fatura (lançada no "Pagar", sem cobrar
 * no provedor); o resto zero confirmado sem provedor (uma baixa, um ticket, a fatura do valor inteiro); o limite da pessoa
 * disputado por dois "Pagar" ao mesmo tempo (em quantidade e em valor); a fatura desfeita por estorno quando o pagamento
 * falha, vence, fica incerto, fica para devolver ou a gerência cancela (nada se apaga, o limite volta); o teto geral
 * disputado; e os gatilhos recusando o UPDATE direto (a rodada do pedido online sem pagamento, a devolução sem a função do
 * sistema, o "devolvido" e o "resolvido à mão" falsos).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  ESTOQUE_OCUPADO_NO_PAGAR,
  abrirPedido,
  aplicarConvenio,
  entregarOutbox,
  enviarRodada,
  lancarItem,
  cancelarPedidoOnlinePago,
  CARTAO_NAO_CONFIRMADO,
  conferirEstoque,
  conferirPagamentosOnline,
  contaDaSessao,
  decidirPedidoDeVinculo,
  definirLinhas,
  encerrarSemPagamento,
  entrarComCodigo,
  enviadorSimulado,
  ErroDeRegra,
  estoqueDoItem,
  faturasDoMes,
  FATURA_DESFEITA,
  ligarContaAoConvenio,
  pagarPedidoOnline,
  processarDevolucoesOnline,
  pausarVenda,
  pedirCodigoDeEntrada,
  PIX_NAO_GERADO,
  ProvedorCartaoSimulado,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarConvenio,
  salvarFicha,
  salvarIngrediente,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarTipoDeProducao,
  SEM_ESTOQUE_PARA_O_CARRINHO,
  tratarAvisoPix,
  usadoNoPeriodo,
  VERSAO_DO_ACEITE,
  verPedidoOnline,
  type Ator,
  type ProvedorCartao,
  type ProvedorPix,
} from "../src/index";
import { cpfFicticio } from "../src/matricula-comum";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDoPapel, comNotaFiscal, conferenciaDoWorker, bancoDeTeste, mesaLivreDeTeste, notaEnviadaDoPedido, prepararDados, TODA_A_FILA, telefoneDeTeste } from "./apoio";
import { anotarConvenios } from "./apoio-convenios";

/** Desliga os convênios que o teste criou (apoio-convenios). */
let desligarConvenios: () => Promise<void>;
let db: Banco;
/** Outra conexão para as disputas em paralelo. */
let outroDb: Banco;
/**
 * A loja pública no papel restrito dela (erp_loja, decisão 0059), em duas conexões: o "Pagar", a confirmação sem
 * cobrança e o desfazer da fatura rodam com o que a loja de verdade pode fazer.
 */
let loja: Banco;
/** O worker (papel erp_worker): quem consulta o provedor na conferência pedida pelo cartão (Portão 3, M2). */
let conferente: Banco;
let outraLoja: Banco;
let socio: Ator;
let dono: Ator;
let gerente: Ator;
let almoco: number;
let bebidas: number;
let chapa: number;
let pix: ProvedorPixSimulado;
let cartao: ProvedorCartaoSimulado;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const token = (r: "A" | "R") => `SIMTOK${r}${randomBytes(12).toString("hex")}`;
/** CPF válido sorteado (o banco de teste é dividido com outros arquivos). */

beforeAll(async () => {
  db = bancoDeTeste();
  outroDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  desligarConvenios = await anotarConvenios(db, dono);
  gerente = await atorDoCargo(db, "gerente");
  almoco = (await salvarCategoria(db, socio, { nome: `Almoço Conv ${s}` })).id;
  bebidas = (await salvarCategoria(db, socio, { nome: `Bebidas Conv ${s}` })).id;
  chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Conv ${s}`, area: "cozinha" })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  cartao = new ProvedorCartaoSimulado(db);
  loja = await bancoDaLoja(db);
  conferente = await bancoDoPapel(db, "erp_worker");
  outraLoja = await bancoDaLoja(db);
});
afterEach(async () => {
  await desligarConvenios();
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // Os outros arquivos contam com o pagamento online desligado e a loja sem pausa.
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  await loja.destroy();
  await conferente.destroy();
  await outraLoja.destroy();
  await outroDb.destroy();
  await db.destroy();
});

/** Um prato de almoço (R$ 25,00, gasta 1 g de carne) e um suco (R$ 10,00, bebidas, sem ficha). */
async function cardapio(emUso = "100") {
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const prato = (await salvarProduto(db, socio, { nome: nome("Prato"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  const suco = (await salvarProduto(db, socio, { nome: nome("Suco"), categoriaId: bebidas, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  return { carne, prato, suco, item };
}
async function saldos(b: { carne: number; item: number }) {
  const f = Number((await estoqueDoItem(db, socio, { ingredienteId: b.carne })).total);
  const r = Number(await reservadoAtivo(db, b.item, "cozinha")) / 10_000;
  return { F: f, R: r, L: f - r };
}

/** Um convênio da empresa (20% no almoço, a empresa paga, delivery) e uma conta da loja ligada a ele, APROVADA. */
async function convenioComConta(mudar: Record<string, unknown> = {}) {
  const cpf = cpfFicticio();
  const regras = {
    empresa: nome("Empresa Conv"),
    cnpj: null,
    contato: null,
    ativo: true,
    vigenciaInicio: "2026-01-01",
    vigenciaFim: null,
    desconto: { tipo: "porcento", porcento: 20 },
    categorias: [almoco],
    dias: [0, 1, 2, 3, 4, 5, 6],
    horario: null,
    identificacao: "cpf",
    quemPaga: "empresa",
    // A empresa só paga pela loja com limite (H14 da 0059): um limite alto que não atrapalha os outros testes.
    limite: { periodo: "mes", tipo: "valor", valor: 10_000_000 },
    canais: ["salao", "balcao", "delivery"],
    // A compra da pessoa pela loja (H13 da 0059): até 5 unidades nestes testes (o padrão, 1, tem o teste dele).
    unidadesOnline: 5,
    ...mudar,
  };
  const convenioId = (await salvarConvenio(db, dono, { regras })).id;
  await salvarPessoaDoConvenio(db, dono, { convenioId, nome: nome("Pessoa Conv"), cpf });
  const pessoaId = (await sql<{ id: number }>`SELECT id FROM convenio_pessoa WHERE convenio_id = ${convenioId}`.execute(db)).rows[0]!.id;
  const email = `conv.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email }, enviadorSimulado);
  const r = await entrarComCodigo(db, { email, codigo: codigoDeTeste, cadastro: { nome: "Cliente Convênio", telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(db, r.segredo))!.contaId;
  segredoDe.set(contaId, r.segredo);
  await ligarContaAoConvenio(db, r.segredo, { cpf });
  const pedido = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${contaId} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
  return { convenioId, regras, cpf, pessoaId, contaId, segredo: r.segredo, aprovar: () => decidirPedidoDeVinculo(db, dono, { pedidoId: pedido.id, aprovar: true, codigo: pedido.codigo }) };
}

type Conta = Awaited<ReturnType<typeof convenioComConta>>;
/**
 * O segredo da sessão de cada conta do teste. A loja comprometida destes testes tem o segredo do cliente (Segurança S8g,
 * migração 0237: o pedido da conta só nasce com a sessão dela nesta transação); eles medem as outras conferências.
 */
const segredoDe = new Map<number, string>();
const comASessaoDe = async (trx: Banco, contaId: number | null) => {
  if (contaId !== null) await sql`SELECT set_config('erp.loja_sessao', ${segredoDe.get(contaId) ?? ""}, true)`.execute(trx);
};
const corpo = (itens: { produtoId: number; quantidade: number }[], total: number, aPagar: number, extra: Record<string, unknown> = {}) => ({
  chave: `conv-${randomUUID()}`,
  receber: "retirada",
  itens,
  forma: "pix",
  totalVistoCentavos: total,
  aPagarVistoCentavos: aPagar,
  ...extra,
});
const pagar = (c: Conta, b: Record<string, unknown>, provedor: ProvedorPix | null = pix, banco: Banco = loja, cartaoP: ProvedorCartao | null = null) =>
  pagarPedidoOnline(banco, b, { contaId: c.contaId, segredoDaConta: c.segredo, ...(cartaoP ? { conferencia: conferenciaDoWorker(conferente, { pix: provedor, cartao: cartaoP }) } : {}) }, provedor, cartaoP);
async function doCarrinho(chave: string) {
  return (
    await sql<{ loja: number; pedido: number; fatura: number; pagamento: number | null; estado: string | null; txid: string | null; valor: number | null }>`
      SELECT o.id AS loja, o.pedido_id AS pedido, o.fatura_centavos AS fatura, lp.id AS pagamento, lp.estado, lp.txid, lp.valor_centavos AS valor
      FROM loja_pedido o LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
}
/** O Pago na fatura do pedido online e o estorno dele (se houve). */
async function faturaDo(pedidoId: number) {
  return (
    await sql<{ valor: number; estornado: boolean; motivo: string | null; por: string | null }>`
      SELECT p.valor_centavos AS valor, e.pagamento_id IS NOT NULL AS estornado, e.motivo, u.login AS por
      FROM pedido_pagamento p LEFT JOIN pedido_pagamento_estorno e ON e.pagamento_id = p.id LEFT JOIN usuario u ON u.id = e.por
      WHERE p.pedido_id = ${pedidoId} AND p.forma = 'fatura_empresa'`.execute(db)
  ).rows;
}
async function efeitos(pedidoId: number) {
  return (
    await sql<Record<string, number | string | null>>`SELECT
      (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT string_agg(forma || ':' || valor_centavos, ',' ORDER BY forma) FROM pedido_pagamento WHERE pedido_id = ${pedidoId}) AS pagos,
      (SELECT tipo || ':' || total_centavos FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id DESC LIMIT 1) AS conta,
      (SELECT situacao FROM pedido_fim WHERE pedido_id = ${pedidoId}) AS fim`.execute(db)
  ).rows[0]!;
}
async function pagarNoBanco(chave: string) {
  const x = await doCarrinho(chave);
  const { aviso } = await pix.pagar(x.txid!);
  await tratarAvisoPix(db, pix, aviso);
}
async function consumoDaFatura(convenioId: number) {
  return (await faturasDoMes(db, dono, {})).faturas.find((f) => f.convenioId === convenioId)!.consumoCentavos;
}
const hoje = async () => (await sql<{ d: string }>`SELECT to_char(now() AT TIME ZONE u.fuso_horario, 'YYYY-MM-DD') AS d FROM site_unidade s JOIN unidade u ON u.id = s.id`.execute(db)).rows[0]!.d;

describe("convênio no pedido online (decisão 0047 no delivery; decisão 0059)", () => {
  it("pendente não dá desconto; aprovado, a empresa paga a parte do convênio na fatura e o cliente paga online só o resto", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    const itens = [
      { produtoId: b.prato, quantidade: 1 },
      { produtoId: b.suco, quantidade: 1 },
    ];
    // Pendente: nada de convênio (o vínculo nasce pendente, decisão 0053).
    const pendente = await revisarPedidoOnline(db, { chave: `rev-${randomUUID()}`, receber: "retirada", itens }, { contaId: c.contaId, pagamentoNoAmbiente: true });
    expect(pendente).toMatchObject({ descontoCentavos: 0, totalCentavos: 3500, faturaEmpresaCentavos: 0, aPagarCentavos: 3500 });
    await c.aprovar();
    // 20% do prato (5,00); a empresa paga o prato com o desconto (20,00); o suco (10,00) o cliente paga online.
    const rev = await revisarPedidoOnline(db, { chave: `rev-${randomUUID()}`, receber: "retirada", itens }, { contaId: c.contaId, pagamentoNoAmbiente: true });
    expect(rev).toMatchObject({ descontoCentavos: 500, totalCentavos: 3000, faturaEmpresaCentavos: 2000, aPagarCentavos: 1000, desconto: { tipo: "convenio" } });
    expect(JSON.stringify(rev)).not.toMatch(/convenioId|pessoaId|versaoId/);
    // A tela que viu o total errado do que paga não cobra.
    expect((await erroDe(pagar(c, corpo(itens, 3000, 3000)))).message).toMatch(/O que você paga mudou para R\$ 10,00 \(a empresa paga R\$ 20,00 na fatura\)/);
    expect((await erroDe(pagar(c, corpo(itens, 3000, undefined as unknown as number)))).message).toMatch(/O que você paga mudou/);
    const antes = await consumoDaFatura(c.convenioId);
    const pedir = corpo(itens, 3000, 1000);
    const r = await pagar(c, pedir);
    expect(r.pedido).toMatchObject({ situacao: "aguardando_pagamento", totalCentavos: 3000, faturaEmpresaCentavos: 2000, aPagarCentavos: 1000 });
    const x = await doCarrinho(pedir.chave);
    // A cobrança online é só do resto; a parte da empresa já está na fatura (lançada no "Pagar") e o pedido ainda não foi.
    expect(x).toMatchObject({ fatura: 2000, valor: 1000, estado: "aguardando" });
    expect(await faturaDo(x.pedido)).toEqual([{ valor: 2000, estornado: false, motivo: null, por: null }]);
    expect(await consumoDaFatura(c.convenioId)).toBe(antes + 2000);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, conta: null, fim: null });
    // O mesmo desconto de convênio do caixa: a versão, a pessoa, os itens dela e o que conta no limite.
    const d = (
      await sql<{ tipo: string; porcento: number; itens: { itemId: number; quantidade: number }[]; pessoa: number; valor: number; dia: string }>`
        SELECT tipo, porcento, itens, convenio_pessoa_id AS pessoa, convenio_valor_centavos AS valor, to_char(convenio_dia, 'YYYY-MM-DD') AS dia FROM pedido_desconto WHERE pedido_id = ${x.pedido}`.execute(db)
    ).rows;
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ tipo: "convenio", porcento: 20, pessoa: c.pessoaId, valor: 2000, dia: await hoje() });
    expect(d[0]!.itens).toHaveLength(1);
    // O banco paga o resto: uma baixa, um ticket, o Pago do Pix (10,00) mais a fatura (20,00) quitam a conta de 30,00.
    await pagarNoBanco(pedir.chave);
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: "fatura_empresa:2000,pix:1000", conta: "quitada:3000", fim: null });
    expect((await verPedidoOnline(db, r.acompanhar))!.situacao).toBe("pago");
  });

  it("resto zero: a empresa paga tudo; o pedido é confirmado no próprio Pagar, sem provedor (uma baixa, um ticket, a fatura do valor inteiro)", async () => {
    const b = await cardapio("10");
    const c = await convenioComConta();
    await c.aprovar();
    const pedir = corpo([{ produtoId: b.prato, quantidade: 2 }], 4000, 0);
    // Sem nenhum provedor chamado: um Pix que explode se for usado.
    const semUso = { ...pix, nome: pix.nome, simulacao: true, criarCobranca: () => Promise.reject(new Error("não devia cobrar")) } as unknown as ProvedorPix;
    const r = await pagar(c, pedir, semUso);
    expect(r.pedido).toMatchObject({ situacao: "na_fatura", forma: null, totalCentavos: 4000, faturaEmpresaCentavos: 4000, aPagarCentavos: 0, pix: null });
    const x = await doCarrinho(pedir.chave);
    expect(x).toMatchObject({ pagamento: null, fatura: 4000 });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: "fatura_empresa:4000", conta: "quitada:4000", fim: null });
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
    // A mesma chave de novo (clique duplo): o mesmo pedido, nada novo.
    const de2 = await pagar(c, pedir, semUso);
    expect(de2.pedido.situacao).toBe("na_fatura");
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: "fatura_empresa:4000" });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${pedir.chave})`.execute(db)).rows[0]!.n).toBe(1);
    // Migração 0175: a conta paga veio da função estreita (o sistema da loja, o total do pedido); a loja não grava outra por
    // cima, nem pela função (uma vez só) nem direto (sem permissão de inserir), nem reabre a conta.
    const sistema = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(db)).rows[0]!.id;
    expect((await sql<{ tipo: string; total: number; por: number }>`SELECT tipo, total_centavos AS total, por FROM pedido_conta_evento WHERE pedido_id = ${x.pedido}`.execute(db)).rows).toEqual([
      { tipo: "quitada", total: 4000, por: sistema },
    ]);
    await expect(sql`SELECT loja_conta_quitada_na_fatura(${x.pedido})`.execute(loja)).rejects.toThrow(/só marca a conta paga do pedido online pago inteiro na fatura da empresa/);
    for (const tipo of ["quitada", "reaberta"])
      await expect(sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${x.pedido}, ${tipo}, 4000, ${sistema})`.execute(loja)).rejects.toThrow(
        /permission denied|permissão negada/,
      );
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, conta: "quitada:4000" });
  });

  it("resto zero com a nota ligada: o Pago da fatura pede a nota (o evento fiscal nasce pelo dono, migração 0198) e a nota sai", async () => {
    const b = await cardapio("10");
    const c = await convenioComConta();
    await c.aprovar();
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0);
    const semUso = { ...pix, nome: pix.nome, simulacao: true, criarCobranca: () => Promise.reject(new Error("não devia cobrar")) } as unknown as ProvedorPix;
    // A emissão ligada do Pago até a nota sair (o worker só cria a nota com a emissão ligada).
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const r = await pagar(c, pedir, semUso);
      expect(r.pedido.situacao).toBe("na_fatura");
      const x = await doCarrinho(pedir.chave);
      expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: "fatura_empresa:2000", conta: "quitada:2000" });
      // Os eventos do envio (gravados pela loja, no papel dela) e o pedido de nota do Pago (pelo gatilho, como o dono).
      const eventos = (
        await sql<{ tipo: string }>`
          SELECT e.tipo FROM outbox_evento e WHERE (e.dados->>'pedidoId') = ${String(x.pedido)} ORDER BY e.tipo`.execute(db)
      ).rows.map((e) => e.tipo);
      expect(eventos).toEqual(["fiscal.emissao_pedida", "loja_online.na_fatura", "pedido.rodada_enviada", "producao.ticket_criado"]);
      expect((await notaEnviadaDoPedido(db, conferente, x.pedido, socio.usuarioId)).nota).toMatchObject({ totalCentavos: 2000 });
    });
  });

  it("a baixa feita pela loja (papel restrito) usa o guardado e cruza as linhas do estoque: os avisos nascem (RC-09)", async () => {
    const b = await cardapio("1");
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: b.carne, quantidade: "9", local: "guardado", valorCentavos: 1000 }] });
    await definirLinhas(db, socio, { ingredienteId: b.carne, saudavel: "9", emergencia: "8" });
    const c = await convenioComConta();
    await c.aprovar();
    const pedir = corpo([{ produtoId: b.prato, quantidade: 3 }], 6000, 0);
    expect((await pagar(c, pedir)).pedido.situacao).toBe("na_fatura");
    expect(await saldos(b)).toEqual({ F: 7, R: 0, L: 7 });
    const tipos = (await sql<{ tipo: string }>`SELECT a.tipo FROM aviso a WHERE (a.dados->>'itemId')::int = ${b.item} ORDER BY a.id`.execute(db)).rows.map((x) => x.tipo);
    expect(tipos).toEqual(expect.arrayContaining(["estoque.emergencia"]));
    expect(tipos.some((t) => /guardado/.test(t))).toBe(true);
  });

  it("a pessoa paga: só o desconto, nada na fatura; convênio de outro canal ou fora do horário não vale", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ quemPaga: "pessoa" });
    await c.aprovar();
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 2000);
    await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    expect(x).toMatchObject({ fatura: 0, valor: 2000 });
    expect(await faturaDo(x.pedido)).toEqual([]);
    // A empresa tira o delivery do acordo (versão nova): o vínculo continua aprovado, mas o convênio não vale na loja online.
    const soSalao = await convenioComConta();
    await soSalao.aprovar();
    await salvarConvenio(db, dono, { id: soSalao.convenioId, regras: { ...soSalao.regras, canais: ["salao"] }, motivo: "Só no salão (teste)" });
    const rev = await revisarPedidoOnline(db, { chave: `rev-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: b.prato, quantidade: 1 }] }, { contaId: soSalao.contaId, pagamentoNoAmbiente: true });
    expect(rev).toMatchObject({ descontoCentavos: 0, faturaEmpresaCentavos: 0 });
    expect(rev.avisos.join(" ")).toMatch(/não vale em delivery/);
  });
});

describe("migração 0175: a conta paga do resto zero só pela função estreita (revisão do PR 691)", () => {
  const QUITADA_SO_NA_FATURA = /só marca a conta paga do pedido online pago inteiro na fatura da empresa/;
  const SO_READ_COMMITTED = /só marca a conta paga do resto zero em READ COMMITTED/;
  const contas = async (pedidoId: number) =>
    (await sql<{ tipo: string }>`SELECT tipo FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} ORDER BY id`.execute(db)).rows.map((r) => r.tipo);
  const quitar = (banco: Banco, pedidoId: number) => sql`SELECT loja_conta_quitada_na_fatura(${pedidoId})`.execute(banco);
  let bairro: number | null = null;

  /**
   * O pedido do resto zero como a loja comprometida o deixaria: o "Pagar" de verdade (a fatura do valor inteiro, a baixa, o
   * ticket) e, só no banco de teste e sem os gatilhos (como pedidoPagoDeTeste), sem a conta paga, como se a loja tivesse
   * pulado a função. É o ponto de partida das sondas do revisor.
   */
  async function semContaPaga(receber: "retirada" | "entrega" = "retirada") {
    const b = await cardapio("10");
    const c = await convenioComConta();
    await c.aprovar();
    if (receber === "entrega" && bairro === null) {
      const nomeDoBairro = `Bairro 0175 ${s}`;
      bairro = (await salvarBairroDaLojaOnline(db, socio, { nome: nomeDoBairro, taxaCentavos: 0, minutosEntrega: 15 })).bairros.find((y) => y.nome === nomeDoBairro)!.id;
    }
    const extra = receber === "entrega" ? { receber: "entrega", bairroId: bairro, endereco: { rua: "Rua da Sonda", numero: "75" } } : {};
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0, extra);
    expect((await pagar(c, pedir)).pedido.situacao).toBe("na_fatura");
    const x = await doCarrinho(pedir.chave);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`DELETE FROM pedido_conta_evento WHERE pedido_id = ${x.pedido}`.execute(trx);
    });
    expect(await contas(x.pedido)).toEqual([]);
    return { ...x, c };
  }
  /** Duas transações da loja, cada uma na sua conexão, com a foto tirada antes de qualquer uma chamar a função. */
  async function emRepeatableRead<T>(banco: Banco, entre: Promise<unknown>, chamar: (trx: Banco) => Promise<T>) {
    return banco
      .transaction()
      .setIsolationLevel("repeatable read")
      .execute(async (trx) => {
        await sql`SELECT count(*) FROM pedido_conta_evento`.execute(trx);
        await entre;
        return chamar(trx);
      });
  }

  it("B1: em REPEATABLE READ a função recusa os 3 cenários do revisor (entrega dupla, cancelado com foto velha, retirada dupla)", async () => {
    // 1. Entrega com resto zero: duas transações com a foto antiga, uma depois da outra. As duas são recusadas (antes, as duas
    //    gravavam: "quitada,quitada").
    const ent = await semContaPaga("entrega");
    let soltar!: () => void;
    const solta = new Promise<void>((ok) => (soltar = ok));
    const a = emRepeatableRead(loja, solta, (trx) => quitar(trx, ent.pedido));
    const b = emRepeatableRead(outraLoja, solta, (trx) => quitar(trx, ent.pedido));
    a.catch(() => undefined);
    b.catch(() => undefined);
    await new Promise((ok) => setTimeout(ok, 200));
    soltar();
    await expect(a).rejects.toThrow(SO_READ_COMMITTED);
    await expect(b).rejects.toThrow(SO_READ_COMMITTED);
    expect(await contas(ent.pedido)).toEqual([]);
    // O mesmo pedido em READ COMMITTED: uma vez, e só uma.
    await quitar(loja, ent.pedido);
    await expect(quitar(loja, ent.pedido)).rejects.toThrow(QUITADA_SO_NA_FATURA);
    expect(await contas(ent.pedido)).toEqual(["quitada"]);

    // 2. Retirada cancelada pela gerência depois da foto da loja: recusada (antes: "cancelado" com a conta "quitada:2000").
    const canc = await semContaPaga();
    let cancelou!: () => void;
    const cancelado = new Promise<void>((ok) => (cancelou = ok));
    const velha = emRepeatableRead(loja, cancelado, (trx) => quitar(trx, canc.pedido));
    velha.catch(() => undefined);
    await new Promise((ok) => setTimeout(ok, 100));
    await cancelarPedidoOnlinePago(db, gerente, { pedidoId: canc.pedido, motivo: "Sonda 0175 (teste)", materialServe: true, chave: `canc-${randomUUID()}` }, null);
    cancelou();
    await expect(velha).rejects.toThrow(SO_READ_COMMITTED);
    // E em READ COMMITTED o cancelado também é recusado (L2).
    await expect(quitar(loja, canc.pedido)).rejects.toThrow(QUITADA_SO_NA_FATURA);
    expect(await contas(canc.pedido)).toEqual([]);
    expect(await efeitos(canc.pedido)).toMatchObject({ fim: "cancelado", conta: null });

    // 3. Retirada: duas transações com a foto antiga. As duas são recusadas pela regra, não por um erro de serialização.
    const ret = await semContaPaga();
    let vai!: () => void;
    const vamos = new Promise<void>((ok) => (vai = ok));
    const r1 = emRepeatableRead(loja, vamos, (trx) => quitar(trx, ret.pedido));
    const r2 = emRepeatableRead(outraLoja, vamos, (trx) => quitar(trx, ret.pedido));
    r1.catch(() => undefined);
    r2.catch(() => undefined);
    await new Promise((ok) => setTimeout(ok, 200));
    vai();
    await expect(r1).rejects.toThrow(SO_READ_COMMITTED);
    await expect(r2).rejects.toThrow(SO_READ_COMMITTED);
    // SERIALIZABLE também.
    await expect(loja.transaction().setIsolationLevel("serializable").execute((trx) => quitar(trx, ret.pedido))).rejects.toThrow(SO_READ_COMMITTED);
    expect(await contas(ret.pedido)).toEqual([]);
    await quitar(loja, ret.pedido);
    expect(await contas(ret.pedido)).toEqual(["quitada"]);
  });

  it("L1: duas chamadas sobrepostas em READ COMMITTED (duas conexões): a segunda espera a trava do pedido, vê a primeira e é recusada", async () => {
    const x = await semContaPaga();
    let soltar!: () => void;
    const solta = new Promise<void>((ok) => (soltar = ok));
    let gravou!: () => void;
    const gravada = new Promise<void>((ok) => (gravou = ok));
    const primeira = loja.transaction().execute(async (trx) => {
      await quitar(trx, x.pedido);
      gravou();
      await solta;
    });
    await gravada;
    let terminou = false;
    const segunda = outraLoja
      .transaction()
      .execute((trx) => quitar(trx, x.pedido))
      .finally(() => (terminou = true));
    segunda.catch(() => undefined);
    await new Promise((ok) => setTimeout(ok, 500));
    // A segunda está esperando a trava do pedido (sem ela, já teria gravado a segunda conta paga).
    expect(terminou).toBe(false);
    soltar();
    await primeira;
    await expect(segunda).rejects.toThrow(QUITADA_SO_NA_FATURA);
    expect(await contas(x.pedido)).toEqual(["quitada"]);
  });

  it("L2 e L3: recusa mesa, balcão, convênio parcial (esperando e pago), pedido de outra unidade, convênio de outra unidade e o totem", async () => {
    const atendente = await atorDoCargo(db, "atendente");
    const b = await cardapio();
    // A mesa e o balcão (o salão): não são pedido online.
    // A mesa pela ajuda comum (apoio.ts): com as 11 mesas ocupadas por comandas de outros arquivos (banco de teste único, ordem
    // sorteada), ela libera uma; antes, o find vazio derrubava o teste (CI do PR 716, seed 1798558601432).
    const livre = await mesaLivreDeTeste(db, { unidadeId: atendente.unidadeId ?? undefined });
    const daMesa = await abrirPedido(db, atendente, { tipo: "mesa", mesa: livre });
    const mesa = daMesa.pedidoId;
    const balcao = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: balcao, produtoId: b.prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: balcao, rodadaId });
    for (const p of [mesa, balcao]) await expect(quitar(loja, p)).rejects.toThrow(QUITADA_SO_NA_FATURA);
    // O convênio parcial: a empresa paga parte, o cliente paga o resto online (esperando o Pix e depois de pago).
    const c = await convenioComConta();
    await c.aprovar();
    const parcial = corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000);
    await pagar(c, parcial);
    const p = await doCarrinho(parcial.chave);
    await expect(quitar(loja, p.pedido)).rejects.toThrow(QUITADA_SO_NA_FATURA);
    expect(await contas(p.pedido)).toEqual([]);
    await pagarNoBanco(parcial.chave);
    expect(await contas(p.pedido)).toEqual(["quitada"]);
    await expect(quitar(loja, p.pedido)).rejects.toThrow(QUITADA_SO_NA_FATURA);
    expect(await contas(p.pedido)).toEqual(["quitada"]);
    for (const l of [mesa, balcao]) expect(await contas(l)).toEqual([]);
    // Os pedidos do salão deste teste ficam encerrados (cancelados), para não aparecerem nos outros arquivos (a mesa, só se
    // foi este teste que a abriu).
    for (const l of daMesa.jaAberto ? [balcao] : [mesa, balcao])
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${l}, 'cancelado', ${atendente.usuarioId})`.execute(db);

    // L3 e o totem: o mesmo pedido do resto zero, que seria aceito, com uma coisa trocada por vez numa transação desfeita no
    // fim (só no banco de teste, sem os gatilhos), e a chamada no papel da loja dentro dela.
    const x = await semContaPaga();
    const comTroca = (trocar: (trx: Banco) => Promise<void>) =>
      db
        .transaction()
        .execute(async (trx) => {
          await sql`SET LOCAL session_replication_role = replica`.execute(trx);
          await trocar(trx);
          await sql`SET LOCAL ROLE erp_loja`.execute(trx);
          await quitar(trx, x.pedido);
          throw new Error("aceita (e desfeita)");
        })
        .then(
          () => new Error("não chegou ao fim"),
          (e: Error) => e,
        );
    const outraUnidade = async (trx: Banco) =>
      (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Outra loja 0175")} FROM unidade WHERE id = (SELECT id FROM site_unidade) RETURNING id`.execute(trx))
        .rows[0]!.id;
    // O pedido de outra unidade (não a da loja online).
    expect((await comTroca(async (trx) => {
      await sql`UPDATE pedido SET unidade_id = ${await outraUnidade(trx)} WHERE id = ${x.pedido}`.execute(trx);
    })).message).toMatch(QUITADA_SO_NA_FATURA);
    // O convênio da fatura de outra unidade.
    expect((await comTroca(async (trx) => {
      await sql`UPDATE convenio SET unidade_id = ${await outraUnidade(trx)} WHERE id = ${x.c.convenioId}`.execute(trx);
    })).message).toMatch(QUITADA_SO_NA_FATURA);
    // A rodada ainda não enviada (sem a baixa, sem os tickets): a conta paga não vem antes da cozinha (revisão do PR 691, L2).
    expect((await comTroca(async (trx) => {
      await sql`UPDATE pedido_rodada SET estado = 'aberta', enviada_em = NULL, enviada_por = NULL, movimento_id = NULL WHERE pedido_id = ${x.pedido}`.execute(trx);
    })).message).toMatch(QUITADA_SO_NA_FATURA);
    // O pedido já encerrado (aqui, cancelado sem o estorno da fatura): nada de conta paga depois do fim.
    expect((await comTroca(async (trx) => {
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${x.pedido}, 'cancelado', ${atendente.usuarioId})`.execute(trx);
    })).message).toMatch(QUITADA_SO_NA_FATURA);
    // Com uma cobrança online aberta (o cliente paga uma parte pelo provedor: não é resto zero).
    expect((await comTroca(async (trx) => {
      await sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${x.loja}, 'pix', 'simulador', 100)`.execute(trx);
    })).message).toMatch(QUITADA_SO_NA_FATURA);
    // Para pagar na entrega (o Pago é do caixa, pelo que o motoboy trouxe).
    expect((await comTroca(async (trx) => {
      await sql`INSERT INTO loja_pedido_na_entrega (loja_pedido_id, forma, valor_centavos, config_id)
        VALUES (${x.loja}, 'pix', 2000, (SELECT max(id) FROM loja_online_config))`.execute(trx);
    })).message).toMatch(QUITADA_SO_NA_FATURA);
    // O pedido do totem: nem dá para montar o caso. O próprio banco recusa pedido do totem com fatura da empresa (regra
    // loja_pedido_do_totem, 0120; o totem paga só pelo provedor), e a função recusaria de novo (o ponto de venda e a fatura).
    expect((await comTroca(async (trx) => {
      const totem = (await sql<{ id: number }>`INSERT INTO totem (unidade_id, nome, criado_por) VALUES ((SELECT id FROM site_unidade), ${`Totem 0175 ${s}`}, ${atendente.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`UPDATE loja_pedido SET ponto_de_venda = 'totem', totem_id = ${totem} WHERE pedido_id = ${x.pedido}`.execute(trx);
    })).message).toMatch(/loja_pedido_do_totem/);
    // Sem troca nenhuma (a prova de que o pedido seria aceito): a função grava.
    expect((await comTroca(async () => undefined)).message).toBe("aceita (e desfeita)");
    expect(await contas(x.pedido)).toEqual([]);
    await quitar(loja, x.pedido);
    expect(await contas(x.pedido)).toEqual(["quitada"]);
  });
});

describe("a senha do dia no pedido pago inteiro pela empresa (decisão 0066, H133; migração 0147)", () => {
  /** O contador de hoje da unidade do pedido (no fuso dela). */
  const contadorDeHoje = async (pedidoId: number) =>
    (
      await sql<{ ultima: number | null }>`SELECT (SELECT c.ultima FROM pedido_senha_dia c WHERE c.unidade_id = u.id AND c.dia = (now() AT TIME ZONE u.fuso_horario)::date) AS ultima
        FROM pedido p JOIN unidade u ON u.id = p.unidade_id WHERE p.id = ${pedidoId}`.execute(db)
    ).rows[0]!.ultima ?? 0;
  const senhasDe = async (pedidoId: number) => (await sql<{ numero: number }>`SELECT numero FROM pedido_senha WHERE pedido_id = ${pedidoId}`.execute(db)).rows.map((x) => x.numero);
  const texto = (n: number) => (n < 1000 ? String(n).padStart(3, "0") : String(n));
  /** Sem nenhum provedor chamado: um Pix que explode se for usado. */
  const semUso = () => ({ ...pix, nome: pix.nome, simulacao: true, criarCobranca: () => Promise.reject(new Error("não devia cobrar")) }) as unknown as ProvedorPix;

  it("retirada: uma senha na liberação no próprio Pagar (a seguinte do contador); Pagar repetido, outro 'quitada' e a outbox não dão outra", async () => {
    const b = await cardapio("10");
    const c = await convenioComConta();
    await c.aprovar();
    // O número de antes, na unidade da loja online.
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade LIMIT 1`.execute(db)).rows[0]!.id;
    const antes = (
      await sql<{ ultima: number | null }>`SELECT (SELECT c.ultima FROM pedido_senha_dia c WHERE c.unidade_id = u.id AND c.dia = (now() AT TIME ZONE u.fuso_horario)::date) AS ultima
        FROM unidade u WHERE u.id = ${unidade}`.execute(db)
    ).rows[0]!.ultima ?? 0;
    const pedir = corpo([{ produtoId: b.prato, quantidade: 2 }], 4000, 0);
    const r = await pagar(c, pedir, semUso());
    const x = await doCarrinho(pedir.chave);
    expect(x).toMatchObject({ pagamento: null, fatura: 4000 });
    expect(await senhasDe(x.pedido)).toEqual([antes + 1]);
    expect(await contadorDeHoje(x.pedido)).toBe(antes + 1);
    // A resposta do Pagar e o Acompanhe (papel da loja) mostram a senha.
    expect(r.pedido).toMatchObject({ situacao: "na_fatura", senha: texto(antes + 1) });
    expect(await verPedidoOnline(loja, r.acompanhar)).toMatchObject({ situacao: "na_fatura", senha: texto(antes + 1) });
    // O Pagar repetido (clique duplo), a conta reaberta e quitada de novo (outro "quitada") e a outbox: a mesma senha.
    expect((await pagar(c, pedir, semUso())).pedido).toMatchObject({ senha: texto(antes + 1) });
    const autor = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${x.pedido}, 'reaberta', 4000, ${autor}), (${x.pedido}, 'quitada', 4000, ${autor})`.execute(db);
    await entregarOutbox(db);
    expect(await senhasDe(x.pedido)).toEqual([antes + 1]);
    expect(await contadorDeHoje(x.pedido)).toBe(antes + 1);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: "fatura_empresa:4000" });
  });

  it("revisão do PR 575 (L3): o pedido de antes da 0147 não ganha senha, nem reaberto e quitado de novo; pago e cancelado, o Acompanhe não mostra", async () => {
    const b = await cardapio("10");
    const c = await convenioComConta();
    await c.aprovar();
    // Um pedido "de antes da 0147": a hora em que a 0147 foi aplicada fica no futuro só durante o Pagar (volta no finally).
    const quando = (await sql<{ em: string }>`SELECT aplicada_em::text AS em FROM migracao_aplicada WHERE versao = '0147'`.execute(db)).rows[0]!.em;
    const pedir = corpo([{ produtoId: b.prato, quantidade: 2 }], 4000, 0);
    let x: Awaited<ReturnType<typeof doCarrinho>>;
    try {
      await sql`UPDATE migracao_aplicada SET aplicada_em = now() + interval '1 day' WHERE versao = '0147'`.execute(db);
      expect((await pagar(c, pedir, semUso())).pedido).toMatchObject({ situacao: "na_fatura", senha: null });
      x = await doCarrinho(pedir.chave);
    } finally {
      await sql`UPDATE migracao_aplicada SET aplicada_em = ${quando}::timestamptz WHERE versao = '0147'`.execute(db);
    }
    expect(await senhasDe(x.pedido)).toEqual([]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: "fatura_empresa:4000" });
    // Reaberto e quitado de novo, depois da 0147: não é a primeira quitação; nada de senha atrasada.
    const autor = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO pedido_conta_evento (pedido_id, tipo, total_centavos, por) VALUES (${x.pedido}, 'reaberta', 4000, ${autor}), (${x.pedido}, 'quitada', 4000, ${autor})`.execute(db);
    expect(await senhasDe(x.pedido)).toEqual([]);
    // Um pedido de agora, na fatura e depois cancelado pela gerência: a senha fica no banco, o Acompanhe não mostra mais (L1).
    const agora = corpo([{ produtoId: b.prato, quantidade: 2 }], 4000, 0);
    const r = await pagar(c, agora, semUso());
    const y = await doCarrinho(agora.chave);
    expect(await senhasDe(y.pedido)).toHaveLength(1);
    expect(r.pedido.senha).not.toBeNull();
    await cancelarPedidoOnlinePago(db, gerente, { pedidoId: y.pedido, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `canc-${randomUUID()}` }, { pix, cartao });
    expect(await verPedidoOnline(loja, r.acompanhar)).toMatchObject({ situacao: "cancelado", senha: null });
    expect(await senhasDe(y.pedido)).toHaveLength(1);
  });

  it("parte da empresa e o resto no Pix: a senha nasce só na confirmação do provedor, uma vez; a entrega paga inteira pela empresa: nenhuma", async () => {
    const b = await cardapio("10");
    const c = await convenioComConta();
    await c.aprovar();
    // O prato com 20% da empresa e o suco (fora das categorias do acordo) pago no Pix.
    const misto = corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000);
    const r = await pagar(c, misto);
    const x = await doCarrinho(misto.chave);
    expect(x.fatura).toBeGreaterThan(0);
    expect(x.estado).toBe("aguardando");
    expect(r.pedido.senha).toBeNull();
    expect(await senhasDe(x.pedido)).toEqual([]);
    await pagarNoBanco(misto.chave);
    await pagarNoBanco(misto.chave);
    expect(await senhasDe(x.pedido)).toHaveLength(1);
    expect(await verPedidoOnline(loja, r.acompanhar)).toMatchObject({ situacao: "pago", senha: texto((await senhasDe(x.pedido))[0]!) });
    // Entrega com frete grátis, paga inteira pela empresa: vai para a cozinha no Pagar, sem senha.
    const nomeDoBairro = nome("Bairro Conv");
    const bairro = (await salvarBairroDaLojaOnline(db, socio, { nome: nomeDoBairro, taxaCentavos: 0, minutosEntrega: 15 })).bairros.find((y) => y.nome === nomeDoBairro)!.id;
    const entrega = corpo([{ produtoId: b.prato, quantidade: 2 }], 4000, 0, { receber: "entrega", bairroId: bairro, endereco: { rua: "Rua do Convênio", numero: "5" } });
    const e = await pagar(c, entrega, semUso());
    const y = await doCarrinho(entrega.chave);
    expect(e.pedido).toMatchObject({ situacao: "na_fatura", receber: "entrega", senha: null });
    expect(await efeitos(y.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: "fatura_empresa:4000" });
    expect(await senhasDe(y.pedido)).toEqual([]);
  });
});

describe("revisão (15/12/2026): só a compra da pessoa (H13) e a empresa paga só com limite (H14)", () => {
  it("10 pratos no carrinho, acordo de 1 unidade por pedido online: o convênio cobre 1 prato; os outros 9 o cliente paga online", async () => {
    const b = await cardapio();
    // A prova do revisor: "empresa paga 20%, limite de 1 compra por dia", com 10 pratos. Antes: R$ 200 na fatura, sem
    // dinheiro online. Agora: 1 prato no convênio (20,00 na fatura), 9 pratos (225,00) pagos online.
    const c = await convenioComConta({ limite: { periodo: "dia", tipo: "quantidade", valor: 1 }, unidadesOnline: 1 });
    await c.aprovar();
    const rev = await revisarPedidoOnline(loja, { chave: `rev-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: b.prato, quantidade: 10 }] }, { contaId: c.contaId, pagamentoNoAmbiente: true });
    expect(rev).toMatchObject({ subtotalCentavos: 25000, descontoCentavos: 500, totalCentavos: 24500, faturaEmpresaCentavos: 2000, aPagarCentavos: 22500 });
    const pedir = corpo([{ produtoId: b.prato, quantidade: 10 }], 24500, 22500);
    expect((await pagar(c, pedir)).pedido.situacao).toBe("aguardando_pagamento");
    const x = await doCarrinho(pedir.chave);
    expect(x).toMatchObject({ fatura: 2000, valor: 22500 });
    const d = (await sql<{ itens: { quantidade: number }[]; valor: number }>`SELECT itens, convenio_valor_centavos AS valor FROM pedido_desconto WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!;
    expect(d.itens.map((i) => i.quantidade)).toEqual([1]);
    expect(d.valor).toBe(2000);
    expect((await usadoNoPeriodo(db, c.pessoaId, "dia", await hoje(), 0)).compras).toBe(1);
    // Nada vai para a cozinha sem o Pix dos 9 pratos.
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0 });
  });

  it("as unidades do convênio são as de maior preço (empate: a linha que vem antes); o resto vai com o preço normal", async () => {
    const b = await cardapio();
    // Todos os produtos valem (sem categoria): 3 sucos (10,00) e 2 pratos (25,00); 2 unidades por pedido: os 2 pratos.
    const c = await convenioComConta({ categorias: null, unidadesOnline: 2 });
    await c.aprovar();
    const itens = [
      { produtoId: b.suco, quantidade: 3 },
      { produtoId: b.prato, quantidade: 2 },
    ];
    const rev = await revisarPedidoOnline(loja, { chave: `rev-${randomUUID()}`, receber: "retirada", itens }, { contaId: c.contaId, pagamentoNoAmbiente: true });
    // 20% de 50,00 = 10,00; a fatura, 40,00; o cliente paga os sucos (30,00).
    expect(rev).toMatchObject({ descontoCentavos: 1000, totalCentavos: 7000, faturaEmpresaCentavos: 4000, aPagarCentavos: 3000 });
  });

  it("a empresa paga sem limite no acordo: a loja online não usa o convênio (no caixa continua) e avisa por quê", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: null });
    await c.aprovar();
    const rev = await revisarPedidoOnline(loja, { chave: `rev-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: b.prato, quantidade: 1 }] }, { contaId: c.contaId, pagamentoNoAmbiente: true });
    expect(rev).toMatchObject({ descontoCentavos: 0, faturaEmpresaCentavos: 0, aPagarCentavos: 2500 });
    expect(rev.avisos.join(" ")).toMatch(/não vale na loja online: o acordo da empresa não tem limite/);
  });

  it("pedido de total zero (o desconto cobre tudo): a revisão diz por quê, e o Pagar recusa sem erro interno", async () => {
    const b = await cardapio();
    // Desconto fixo de R$ 50,00 por compra, a pessoa paga: o prato de 25,00 sai de graça.
    const c = await convenioComConta({ quemPaga: "pessoa", desconto: { tipo: "valor", valorCentavos: 5000 }, unidadesOnline: 1 });
    await c.aprovar();
    const rev = await revisarPedidoOnline(loja, { chave: `rev-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: b.prato, quantidade: 1 }] }, { contaId: c.contaId, pagamentoNoAmbiente: true });
    expect(rev).toMatchObject({ totalCentavos: 0, podePagar: false });
    expect(rev.impedimentos.join(" ")).toMatch(/O desconto cobre o pedido inteiro/);
    const e = await erroDe(pagar(c, corpo([{ produtoId: b.prato, quantidade: 1 }], 0, 0)));
    expect(e.message).toMatch(/O desconto cobre o pedido inteiro/);
  });

  it("caixa e loja disputando o mesmo limite ao mesmo tempo (1 compra por dia, duas conexões): só um leva o convênio", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: { periodo: "dia", tipo: "quantidade", valor: 1 } });
    await c.aprovar();
    const atendente = await atorDoCargo(db, "atendente");
    const caixa = await atorDoCargo(db, "caixa");
    for (let i = 0; i < 3; i++) {
      // O almoço da mesma pessoa no balcão, já na cozinha, esperando o convênio no caixa.
      const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
      const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: b.prato, quantidade: 1 });
      await enviarRodada(db, atendente, { pedidoId, rodadaId });
      const [noCaixa, naLoja] = await Promise.allSettled([
        aplicarConvenio(outroDb, caixa, { pedidoId, convenioId: c.convenioId, identificacao: { cpf: c.cpf }, chave: `cx-${randomUUID()}` }),
        pagar(c, corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0), pix, loja),
      ]);
      const ganharam = [noCaixa, naLoja].filter((r) => r.status === "fulfilled").length;
      expect(ganharam, `rodada ${i}`).toBeLessThanOrEqual(1);
      const usado = (await usadoNoPeriodo(db, c.pessoaId, "dia", await hoje(), 0)).compras;
      expect(usado, `rodada ${i}`).toBe(1);
      for (const r of [noCaixa, naLoja]) if (r.status === "rejected") expect((r.reason as ErroDeRegra).message).toMatch(/já usou 1 de 1 compra|O total mudou/);
      // Volta o limite para a próxima rodada: cancela o que levou (pedido de balcão cancelado não conta; o online, pela gerência).
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${atendente.usuarioId}) ON CONFLICT DO NOTHING`.execute(db);
      const online = (await sql<{ pedido_id: number }>`SELECT o.pedido_id FROM loja_pedido o WHERE o.conta_id = ${c.contaId} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = o.pedido_id)`.execute(db)).rows;
      for (const o of online)
        await cancelarPedidoOnlinePago(db, gerente, { pedidoId: o.pedido_id, motivo: "Fim da rodada do teste", materialServe: true, chave: `canc-${randomUUID()}` }, null);
      expect((await usadoNoPeriodo(db, c.pessoaId, "dia", await hoje(), 0)).compras).toBe(0);
    }
  });

  it("o lançamento da fatura pega a trava do mês do convênio (a mesma do fechamento): espera quem está fechando", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    // Outra conexão "fechando a fatura": segura a trava do mês deste convênio.
    const fechando = await outroDb.connection().execute(async (cx) => {
      await sql`SELECT pg_advisory_lock(hashtext(${`convenio_fatura:${c.convenioId}`}))`.execute(cx);
      let terminou = false;
      const p = pagar(c, corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0)).then((r) => ((terminou = true), r));
      await new Promise((r) => setTimeout(r, 700));
      const antes = terminou;
      await sql`SELECT pg_advisory_unlock(hashtext(${`convenio_fatura:${c.convenioId}`}))`.execute(cx);
      return { antes, r: await p };
    });
    expect(fechando.antes).toBe(false);
    expect(fechando.r.pedido.situacao).toBe("na_fatura");
  });
});

describe("o limite do convênio sob trava no Pagar (duas conexões)", () => {
  it("limite de 1 compra por dia: dois Pagar da mesma pessoa ao mesmo tempo, só um leva o convênio; o outro é recusado sem cobrar", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: { periodo: "dia", tipo: "quantidade", valor: 1 } });
    await c.aprovar();
    const cs = Array.from({ length: 4 }, () => corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0));
    const r = await Promise.allSettled(cs.map((x, i) => pagar(c, x, pix, i % 2 ? outraLoja : loja)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    for (const x of r.filter((y): y is PromiseRejectedResult => y.status === "rejected")) expect((x.reason as ErroDeRegra).message).toMatch(/O total mudou para R\$ 25,00/);
    expect((await usadoNoPeriodo(db, c.pessoaId, "dia", await hoje(), 0)).compras).toBe(1);
    // Passou do limite: a revisão avisa e cobra o preço cheio, sem fatura (a pessoa pode pagar normal).
    const rev = await revisarPedidoOnline(db, { chave: `rev-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: b.prato, quantidade: 1 }] }, { contaId: c.contaId, pagamentoNoAmbiente: true });
    expect(rev).toMatchObject({ descontoCentavos: 0, faturaEmpresaCentavos: 0, aPagarCentavos: 2500 });
    expect(rev.avisos.join(" ")).toMatch(/limite do dia do convênio \(1 compra\) já foi usado/);
    expect((await pagar(c, corpo([{ produtoId: b.prato, quantidade: 1 }], 2500, 2500))).pedido.situacao).toBe("aguardando_pagamento");
  });

  it("limite em valor (R$ 30,00 por mês): a segunda compra que passaria do limite fica sem convênio; o pedido cancelado devolve o limite", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: { periodo: "mes", tipo: "valor", valor: 3000 } });
    await c.aprovar();
    // Duas compras de 20,00 no convênio (prato com desconto), ao mesmo tempo: 40,00 passaria de 30,00. Só uma leva.
    const cs = [corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0, { forma: "pix" }), corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000)];
    const r = await Promise.allSettled([pagar(c, cs[0]!, pix, loja), pagar(c, cs[1]!, pix, outraLoja)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const passou = r[0]!.status === "fulfilled" ? cs[0]! : cs[1]!;
    const x = await doCarrinho(passou.chave);
    expect((await usadoNoPeriodo(db, c.pessoaId, "mes", await hoje(), 0)).centavos).toBe(2000);
    // O que tem cobrança online vence sem pagar: o pedido é cancelado e o limite volta.
    if (x.pagamento) {
      expect(await encerrarSemPagamento(db, x.pagamento, "expirado")).toBe(true);
      expect((await usadoNoPeriodo(db, c.pessoaId, "mes", await hoje(), 0)).centavos).toBe(0);
    }
  });
});

describe("a fatura desfeita por movimento compensatório (nada se apaga)", () => {
  it("o provedor não gerou o Pix depois do lançamento na fatura: a parte da empresa sai da fatura, o limite volta, nada é baixado", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: { periodo: "dia", tipo: "quantidade", valor: 1 } });
    await c.aprovar();
    const antes = await consumoDaFatura(c.convenioId);
    const quebrado = { ...pix, nome: pix.nome, simulacao: true, criarCobranca: () => Promise.reject(new Error("fora do ar")) } as unknown as ProvedorPix;
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000);
    expect((await erroDe(pagar(c, pedir, quebrado))).message).toBe(PIX_NAO_GERADO);
    const x = await doCarrinho(pedir.chave);
    expect(x.estado).toBe("falhou");
    expect(await faturaDo(x.pedido)).toEqual([{ valor: 2000, estornado: true, motivo: FATURA_DESFEITA, por: "sistema.loja_online" }]);
    expect(await consumoDaFatura(c.convenioId)).toBe(antes);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, fim: "cancelado" });
    expect((await usadoNoPeriodo(db, c.pessoaId, "dia", await hoje(), 0)).compras).toBe(0);
    expect(await saldos(b)).toEqual({ F: 100, R: 0, L: 100 });
  });

  it("venceu sem pagar, e a loja pausou antes de o banco confirmar (pagou e não dá para fazer): a fatura é desfeita uma vez só", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    const vence = corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000);
    await pagar(c, vence);
    const v = await doCarrinho(vence.chave);
    expect(await encerrarSemPagamento(db, v.pagamento!, "expirado")).toBe(true);
    expect(await encerrarSemPagamento(db, v.pagamento!, "expirado")).toBe(false);
    expect(await faturaDo(v.pedido)).toEqual([{ valor: 2000, estornado: true, motivo: FATURA_DESFEITA, por: "sistema.loja_online" }]);
    // Pagou, mas a loja pausou: a devolver; a fatura sai; o aviso repetido não estorna de novo.
    const pausa = corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000);
    await pagar(c, pausa);
    const p = await doCarrinho(pausa.chave);
    await pausarVenda(db, socio, { canal: "delivery", minutos: 30, motivo: "Chuva forte (teste)" });
    try {
      const { aviso } = await pix.pagar(p.txid!);
      await tratarAvisoPix(db, pix, aviso);
      await tratarAvisoPix(db, pix, aviso);
    } finally {
      await abrirSempre(db);
    }
    expect((await doCarrinho(pausa.chave)).estado).toBe("estorno_pendente");
    expect(await faturaDo(p.pedido)).toEqual([{ valor: 2000, estornado: true, motivo: FATURA_DESFEITA, por: "sistema.loja_online" }]);
    expect(await efeitos(p.pedido)).toMatchObject({ baixas: 0, tickets: 0, fim: "cancelado" });
  });

  it("cartão incerto (a operadora não confirmou): a fatura é desfeita na hora; cobrado depois vira devolução sem mexer de novo na fatura", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    const pedir = { ...corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000, { forma: "cartao" }), cartaoToken: token("A") };
    const caiuDepois: ProvedorCartao = {
      nome: cartao.nome,
      simulacao: true,
      tokenValido: (t) => cartao.tokenValido(t),
      cobrarCartao: async (e) => (await cartao.cobrarCartao(e), Promise.reject(new Error("caiu"))),
      consultarCobranca: () => Promise.reject(new Error("fora")),
      conferirAviso: (a) => cartao.conferirAviso(a),
      devolver: (e) => cartao.devolver(e),
      consultarDevolucao: (k) => cartao.consultarDevolucao(k),
    };
    expect((await erroDe(pagar(c, pedir, pix, loja, caiuDepois))).message).toBe(CARTAO_NAO_CONFIRMADO);
    const x = await doCarrinho(pedir.chave);
    expect(x.estado).toBe("incerto");
    expect(await faturaDo(x.pedido)).toEqual([{ valor: 2000, estornado: true, motivo: FATURA_DESFEITA, por: "sistema.loja_online" }]);
    // O worker acha a cobrança (consulta de verdade): o dinheiro do cartão volta; a fatura não muda mais.
    await conferirPagamentosOnline(db, pix, { cartao, conferencia: { intervaloSegundos: -1, porVolta: TODA_A_FILA } });
    expect((await doCarrinho(pedir.chave)).estado).toBe("estorno_pendente");
    expect(await faturaDo(x.pedido)).toHaveLength(1);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, fim: "cancelado" });
  });

  it("a gerência cancela o pedido pago com convênio: a devolução do pago online e a fatura desfeita; sem cobrança online, só a fatura", async () => {
    const b = await cardapio("10");
    const c = await convenioComConta();
    await c.aprovar();
    // Com parte online paga.
    const parte = corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000);
    await pagar(c, parte);
    await pagarNoBanco(parte.chave);
    const p = await doCarrinho(parte.chave);
    expect(await saldos(b)).toEqual({ F: 9, R: 0, L: 9 });
    const r = await cancelarPedidoOnlinePago(db, gerente, { pedidoId: p.pedido, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `canc-${randomUUID()}` }, { pix, cartao });
    expect(r).toMatchObject({ faturaDesfeitaCentavos: 2000, estornoId: expect.any(Number) });
    expect(r.devolucao!.valorCentavos).toBe(1000);
    expect(await faturaDo(p.pedido)).toEqual([{ valor: 2000, estornado: true, motivo: "Cliente desistiu pelo telefone", por: "gerente" }]);
    expect(await efeitos(p.pedido)).toMatchObject({ conta: "reaberta:3000", fim: "cancelado" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    // Sem cobrança online (resto zero): confirmado no Pagar; a gerência cancela, a fatura sai, o material volta.
    const tudo = corpo([{ produtoId: b.prato, quantidade: 2 }], 4000, 0);
    const feito = await pagar(c, tudo);
    const t = await doCarrinho(tudo.chave);
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
    const chave = `canc-${randomUUID()}`;
    const r2 = await cancelarPedidoOnlinePago(db, gerente, { pedidoId: t.pedido, motivo: "Empresa pediu para cancelar", materialServe: true, chave }, { pix, cartao });
    expect(r2).toMatchObject({ estornoId: null, devolucao: null, faturaDesfeitaCentavos: 4000, repetido: false });
    // Dois toques: o mesmo cancelamento, nada novo.
    expect(await cancelarPedidoOnlinePago(db, gerente, { pedidoId: t.pedido, motivo: "Empresa pediu para cancelar", materialServe: true, chave }, { pix, cartao })).toMatchObject({ repetido: true, estornoId: null });
    expect(await faturaDo(t.pedido)).toEqual([{ valor: 4000, estornado: true, motivo: "Empresa pediu para cancelar", por: "gerente" }]);
    expect(await efeitos(t.pedido)).toMatchObject({ conta: "reaberta:4000", fim: "cancelado" });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect((await verPedidoOnline(db, feito.acompanhar))!.situacao).toBe("cancelado");
    // Cancelado pela gerência não conta no limite.
    expect((await usadoNoPeriodo(db, c.pessoaId, "dia", await hoje(), 0)).compras).toBe(0);
  });
});

describe("teto geral do que os pedidos online reservam juntos (sob a trava dos itens)", () => {
  afterEach(() => salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 }));
  const convidado = (prato: number, quantidade: number) => ({
    chave: `geral-${randomUUID()}`,
    receber: "retirada",
    itens: [{ produtoId: prato, quantidade }],
    cliente: { nome: "Cliente Teto Geral", telefone: telefoneDeTeste() },
    forma: "pix",
    totalVistoCentavos: 2500 * quantidade,
  });

  it("60% do livre: o primeiro reserva 4 de 10; o segundo não passa de 6 no total, nem por um ingrediente reservado no meio", async () => {
    const b = await cardapio("10");
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 60 });
    await pagarPedidoOnline(loja, convidado(b.prato, 4), { contaId: null }, pix);
    expect(await saldos(b)).toEqual({ F: 10, R: 4, L: 6 });
    // Sem o teto geral o segundo levaria 6 (100% do que sobrou); com ele, só mais 2.
    expect((await erroDe(pagarPedidoOnline(loja, convidado(b.prato, 3), { contaId: null }, pix))).message).toBe(SEM_ESTOQUE_PARA_O_CARRINHO);
    await pagarPedidoOnline(loja, convidado(b.prato, 2), { contaId: null }, pix);
    expect(await saldos(b)).toEqual({ F: 10, R: 6, L: 4 });
    expect((await erroDe(pagarPedidoOnline(loja, convidado(b.prato, 1), { contaId: null }, pix))).message).toBe(SEM_ESTOQUE_PARA_O_CARRINHO);
  });

  it("disputado: cinco Pagar de 4 ao mesmo tempo (duas conexões) com 60% de 10: só um reserva", async () => {
    const b = await cardapio("10");
    await salvarConfigDaLojaOnline(db, socio, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 60 });
    const r = await Promise.allSettled(Array.from({ length: 5 }, (_, i) => pagarPedidoOnline(i % 2 ? outraLoja : loja, convidado(b.prato, 4), { contaId: null }, pix)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    for (const x of r.filter((y): y is PromiseRejectedResult => y.status === "rejected")) expect((x.reason as ErroDeRegra).message).toBe(SEM_ESTOQUE_PARA_O_CARRINHO);
    expect(await saldos(b)).toEqual({ F: 10, R: 4, L: 6 });
  });
});

describe("gatilhos da parte 3: o banco recusa o atalho", () => {
  const URL = urlDoBancoDeTeste();
  let app: Banco;
  let worker: Banco;
  beforeAll(async () => {
    await sql`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
      END $$`.execute(db);
    await sql`GRANT erp_app TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
    // As mesmas permissões da implantação (as tabelas e as funções; antes este arquivo dava as funções por conta própria,
    // e o cliente-conta-papeis só passava no CI quando este rodava antes).
    await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    const u = new globalThis.URL(URL);
    u.searchParams.set("options", "-c role=erp_app");
    app = criarBanco(u.href, 2);
    // O worker (encerra o pedido que venceu sem pagar, com o autor técnico da loja): no papel dele.
    await sql`GRANT erp_worker TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
    const w = new globalThis.URL(URL);
    w.searchParams.set("options", "-c role=erp_worker");
    worker = criarBanco(w.href, 2);
  });
  afterAll(async () => {
    await app.destroy();
    await worker.destroy();
  });

  it("(a) a rodada do pedido online esperando o pagamento não vai para a cozinha por UPDATE direto (conferido no fim da transação)", async () => {
    const b = await cardapio();
    const pedir = {
      chave: `gat-${randomUUID()}`,
      receber: "retirada",
      itens: [{ produtoId: b.prato, quantidade: 1 }],
      cliente: { nome: "Cliente Gatilho", telefone: telefoneDeTeste() },
      forma: "pix",
      totalVistoCentavos: 2500,
    };
    await pagarPedidoOnline(loja, pedir, { contaId: null }, pix);
    const x = await doCarrinho(pedir.chave);
    const enviar = (banco: Banco) =>
      banco.transaction().execute(async (trx) => {
        await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = (SELECT t.id FROM loja_autor_tecnico() t), enviada_em = now()
          WHERE pedido_id = ${x.pedido}`.execute(trx);
      });
    await expect(enviar(app)).rejects.toThrow(/só vai para a cozinha com o pagamento online confirmado/);
    await expect(enviar(loja)).rejects.toThrow(/só vai para a cozinha com o pagamento online confirmado|permission denied/);
    await expect(enviar(db)).rejects.toThrow(/só vai para a cozinha com o pagamento online confirmado/);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0 });
    expect((await sql<{ estado: string }>`SELECT estado FROM pedido_rodada WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.estado).not.toBe("enviada");
    // A prova do revisor: marcar a cobrança como paga por UPDATE (sem o Pago online gravado nem a baixa) e enviar a rodada,
    // no papel da loja e no plano genérico: recusado no fim da transação.
    const pagaNaMao = (banco: Banco) =>
      banco.transaction().execute(async (trx) => {
        await sql`UPDATE loja_pagamento SET estado = 'pago', id_pagamento = 'FALSO1', valor_pago_centavos = valor_centavos, pago_em = now(), motivo = 'pago',
          encerrado_em = now() WHERE id = ${x.pagamento}`.execute(trx);
        await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = (SELECT t.id FROM loja_autor_tecnico() t), enviada_em = now()
          WHERE pedido_id = ${x.pedido}`.execute(trx);
      });
    // No papel da loja, desde a 0132 (Portão 3, M2), o "pago" já é recusado ao gravar.
    await expect(pagaNaMao(loja)).rejects.toThrow(/A loja pública não grava o pagamento do provedor/);
    await expect(pagaNaMao(db)).rejects.toThrow(/só vai para a cozinha com o pagamento online confirmado/);
    expect((await doCarrinho(pedir.chave)).estado).toBe("aguardando");
  });

  it("revisão: a loja não lança fatura de qualquer valor para qualquer empresa (pessoa de outro convênio, sem vínculo, sem desconto)", async () => {
    const outra = await convenioComConta();
    await outra.aprovar();
    const c = await convenioComConta();
    const sistema = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
    // A prova do revisor, no papel da loja: um pedido e uma fatura de R$ 49.999,99 para o convênio, com a pessoa de outro
    // convênio, sem itens, sem conta e sem desconto.
    const invasor = (pessoa: number, conta: number | null) =>
      loja.transaction().execute(async (trx) => {
        await comASessaoDe(trx, conta);
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Invasor', ${sistema}) RETURNING id`.execute(trx)).rows[0]!.id;
        const o = (
          await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos,
              convenio_id, convenio_pessoa_id, fatura_centavos)
            VALUES (${p}, ${`invasor-${randomUUID()}`}, ${conta}, 'retirada', 5000000, 0, 1, 'convenio', 4999999, ${c.convenioId}, ${pessoa}, 4999999) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pedido_id, convenio_id, convenio_pessoa_id)
          VALUES (${p}, NULL, 'fatura_empresa', 4999999, ${`invasor-fat-${randomUUID()}`}, NULL, ${o}, ${c.convenioId}, ${pessoa})`.execute(trx);
      });
    // A pessoa de outro convênio, e a pessoa certa sem a conta aprovada nem o desconto no pedido: recusado.
    await expect(invasor(outra.pessoaId, outra.contaId)).rejects.toThrow(/Fatura da empresa sem caixa só no "Pagar"/);
    await expect(invasor(c.pessoaId, null)).rejects.toThrow(/Fatura da empresa sem caixa só no "Pagar"/);
    await expect(invasor(c.pessoaId, c.contaId)).rejects.toThrow(/Fatura da empresa sem caixa só no "Pagar"/);
    expect((await sql`SELECT 1 FROM pedido_pagamento WHERE chave LIKE 'invasor-fat-%'`.execute(db)).rows).toEqual([]);
  });

  it("segunda revisão: com o vínculo aprovado, a fatura forjada (desconto gravado à mão, sem itens de verdade) é recusada", async () => {
    const c = await convenioComConta();
    await c.aprovar();
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(db)).rows[0]!.id;
    const versao = (await sql<{ id: number }>`SELECT id FROM convenio_versao WHERE convenio_id = ${c.convenioId} ORDER BY versao DESC LIMIT 1`.execute(db)).rows[0]!.id;
    // A prova do revisor: o papel da loja grava o pedido, o desconto de convênio "de R$ 49.999,99" e a fatura, sem itens.
    const forjar = (itemId: number | null) =>
      loja.transaction().execute(async (trx) => {
        await comASessaoDe(trx, c.contaId);
        const sistema = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(trx)).rows[0]!.id;
        const hoje = (await sql<{ d: string }>`SELECT hoje_na_loja()::text AS d`.execute(trx)).rows[0]!.d;
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Forjado', ${sistema}) RETURNING id`.execute(trx)).rows[0]!.id;
        const o = (
          await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos,
              convenio_id, convenio_pessoa_id, fatura_centavos)
            VALUES (${p}, ${`forjado-${randomUUID()}`}, ${c.contaId}, 'retirada', 5000000, 0, 1, 'convenio', 4999999, ${c.convenioId}, ${c.pessoaId}, 4999999) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, itens, motivo, autorizado_por, chave, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
          VALUES (${p}, 'convenio', 20, ${JSON.stringify([{ itemId: itemId ?? 2_000_000_000, quantidade: 1 }])}::jsonb, 'Convênio de empresa (loja online)', ${sistema},
            ${`forjado-d-${randomUUID()}`}, ${sistema}, ${versao}, ${c.pessoaId}, 4999999, ${hoje}::date)`.execute(trx);
        await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pedido_id, convenio_id, convenio_pessoa_id)
          VALUES (${p}, NULL, 'fatura_empresa', 4999999, ${`forjado-fat-${randomUUID()}`}, NULL, ${o}, ${c.convenioId}, ${c.pessoaId})`.execute(trx);
      });
    // Desde a segunda revisão da 0062 o banco já recusa o desconto forjado ao gravá-lo (o valor que conta no limite é refeito
    // pelos itens do pedido), antes de a fatura ser conferida.
    await expect(forjar(null)).rejects.toThrow(/só grava o desconto do convênio com os itens do pedido e o valor deles/);
    expect((await sql`SELECT 1 FROM pedido_pagamento WHERE chave LIKE 'forjado-fat-%'`.execute(db)).rows).toEqual([]);
  });

  it("segunda revisão: o banco confere o limite do período na fatura (a mesma conta de usadoNoPeriodo)", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: { periodo: "dia", tipo: "quantidade", valor: 1 } });
    await c.aprovar();
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0);
    await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    const confere = async () =>
      (await sql<{ ok: boolean }>`SELECT loja_fatura_online_confere(${x.pedido}, ${x.loja}, ${c.convenioId}, ${c.pessoaId}, 2000) AS ok`.execute(loja)).rows[0]!.ok;
    // Sozinho, o pedido cabe no limite (ele mesmo não conta).
    expect(await confere()).toBe(true);
    // Outra compra da mesma pessoa hoje (como o caixa gravaria), que o "Pagar" não viu: agora passaria do limite.
    const atendente = await atorDoCargo(db, "atendente");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: b.prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const versao = (await sql<{ id: number }>`SELECT id FROM convenio_versao WHERE convenio_id = ${c.convenioId} ORDER BY versao DESC LIMIT 1`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, itens, motivo, autorizado_por, chave, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
      VALUES (${pedidoId}, 'convenio', 20, ${JSON.stringify([{ itemId, quantidade: 1 }])}::jsonb, 'Convênio de empresa', ${atendente.usuarioId}, ${`lim-${randomUUID()}`},
        ${atendente.usuarioId}, ${versao}, ${c.pessoaId}, 2000, hoje_na_loja())`.execute(db);
    expect(await confere()).toBe(false);
    // O pedido do balcão cancelado não conta: volta a caber.
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${atendente.usuarioId})`.execute(db);
    expect(await confere()).toBe(true);
    // E o valor diferente do que os itens dão (preço gravado x quantidade x percentual): não.
    expect((await sql<{ ok: boolean }>`SELECT loja_fatura_online_confere(${x.pedido}, ${x.loja}, ${c.convenioId}, ${c.pessoaId}, 2001) AS ok`.execute(loja)).rows[0]!.ok).toBe(false);
  });

  it("revisão: a devolução só é confirmada com o identificador que o provedor deu ao pedido daquela rodada", async () => {
    const b = await cardapio();
    const pedir = {
      chave: `idd-${randomUUID()}`,
      receber: "retirada",
      itens: [{ produtoId: b.prato, quantidade: 1 }],
      cliente: { nome: "Cliente Identificador", telefone: telefoneDeTeste() },
      forma: "pix",
      totalVistoCentavos: 2500,
    };
    await pagarPedidoOnline(loja, pedir, { contaId: null }, pix);
    await pagarNoBanco(pedir.chave);
    const x = await doCarrinho(pedir.chave);
    await cancelarPedidoOnlinePago(db, gerente, { pedidoId: x.pedido, motivo: "Teste do identificador", materialServe: true, chave: `canc-${randomUUID()}` }, null);
    const e = (await sql<{ id: number }>`SELECT id FROM loja_estorno WHERE loja_pagamento_id = ${x.pagamento}`.execute(db)).rows[0]!;
    const sistema = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    // Sem identificador gravado e sem a devolução estar com o worker agora: nem o aviso nem o worker confirmam qualquer um.
    await expect(sql`SELECT loja_estorno_confirmar(${e.id}, 'QUALQUER1', 2500, 1, 'aviso', ${sistema})`.execute(app)).rejects.toThrow(/só a resposta direta do provedor/);
    await expect(sql`SELECT loja_estorno_confirmar(${e.id}, 'QUALQUER1', 2500, 1, 'worker', ${sistema})`.execute(app)).rejects.toThrow(/só a resposta direta do provedor/);
    // O provedor respondeu "em processamento" com o identificador dele (gravado nesta rodada): só ele confirma.
    await sql`UPDATE loja_estorno SET estado = 'enviado', id_devolucao = 'PROVEDOR123' WHERE id = ${e.id}`.execute(db);
    await sql`INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, id_devolucao, valor_centavos, por) VALUES (${e.id}, 'em_processamento', 'worker', 1, 'PROVEDOR123', 2500, ${sistema})`.execute(db);
    await expect(sql`SELECT loja_estorno_confirmar(${e.id}, 'OUTRO999', 2500, 1, 'aviso', ${sistema})`.execute(app)).rejects.toThrow(/não é da devolução pedida/);
    expect((await sql<{ ok: boolean }>`SELECT loja_estorno_confirmar(${e.id}, 'PROVEDOR123', 2500, 1, 'aviso', ${sistema}) AS ok`.execute(app)).rows[0]!.ok).toBe(true);
    expect((await sql<{ estado: string; id: string }>`SELECT estado, id_devolucao AS id FROM loja_estorno WHERE id = ${e.id}`.execute(db)).rows[0]).toEqual({ estado: "estornado", id: "PROVEDOR123" });
  });

  it("a fatura online só no Pagar, com o valor gravado; o estorno sem caixa só com o pedido cancelado", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000);
    await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    const pago = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${x.pedido} AND forma = 'fatura_empresa'`.execute(db)).rows[0]!.id;
    const sistema = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    // Estornar a fatura com o pedido ainda vivo: recusado (só com o pedido cancelado).
    await expect(sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por) VALUES (${pago}, NULL, 'atalho', ${sistema}, ${sistema})`.execute(app)).rejects.toThrow(
      /só com o pedido cancelado/,
    );
    // Uma segunda fatura, ou de outro valor: recusada.
    await expect(
      sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pedido_id, convenio_id, convenio_pessoa_id)
        VALUES (${x.pedido}, NULL, 'fatura_empresa', 9999, ${`atalho-${randomUUID()}`}, NULL, ${x.loja}, ${c.convenioId}, ${c.pessoaId})`.execute(app),
    ).rejects.toThrow(/só no "Pagar" do pedido online|pedido_pagamento_fatura_online/);
    // Depois de ir para a cozinha, nem com o valor certo.
    await pagarNoBanco(pedir.chave);
    await expect(
      sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pedido_id, convenio_id, convenio_pessoa_id)
        VALUES (${x.pedido}, NULL, 'fatura_empresa', 2000, ${`atalho-${randomUUID()}`}, NULL, ${x.loja}, ${c.convenioId}, ${c.pessoaId})`.execute(app),
    ).rejects.toThrow(/só no "Pagar" do pedido online|pedido_pagamento_fatura_online/);
  });

  it("(b) devolução: confirmada só pela função do sistema; o UPDATE direto, o passo 'devolvido' falso e o 'resolvido à mão' do sistema são recusados", async () => {
    const b = await cardapio();
    const pedir = {
      chave: `dev-${randomUUID()}`,
      receber: "retirada",
      itens: [{ produtoId: b.prato, quantidade: 1 }],
      cliente: { nome: "Cliente Devolução", telefone: telefoneDeTeste() },
      forma: "pix",
      totalVistoCentavos: 2500,
    };
    await pagarPedidoOnline(db, pedir, { contaId: null }, pix);
    await pagarNoBanco(pedir.chave);
    const x = await doCarrinho(pedir.chave);
    await cancelarPedidoOnlinePago(db, gerente, { pedidoId: x.pedido, motivo: "Teste do gatilho", materialServe: true, chave: `canc-${randomUUID()}` }, null);
    const e = (await sql<{ id: number; rodada: number }>`SELECT id, rodada FROM loja_estorno WHERE loja_pagamento_id = ${x.pagamento}`.execute(db)).rows[0]!;
    const sistema = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    // UPDATE direto, como o papel do aplicativo: recusado (com ou sem um passo "devolvido" junto).
    await expect(sql`UPDATE loja_estorno SET estado = 'estornado', id_devolucao = 'FALSO123', estornado_em = now() WHERE id = ${e.id}`.execute(app)).rejects.toThrow(/só fica confirmada pela função do sistema/);
    await expect(
      sql`INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, id_devolucao, valor_centavos, por) VALUES (${e.id}, 'devolvido', 'aviso', 1, 'FALSO123', 2500, ${sistema})`.execute(app),
    ).rejects.toThrow(/só nasce pela função do sistema/);
    await expect(sql`UPDATE loja_pagamento SET estado = 'estornado' WHERE id = ${x.pagamento}`.execute(app)).rejects.toThrow(/só fica devolvido com a devolução confirmada/);
    // "Resolvido à mão" é de uma pessoa da equipe, nunca do autor técnico.
    await expect(
      sql`INSERT INTO loja_estorno_evento (estorno_id, tipo, origem, rodada, motivo, por) VALUES (${e.id}, 'resolvido_a_mao', 'pessoa', 1, 'atalho do sistema', ${sistema})`.execute(app),
    ).rejects.toThrow(/só por uma pessoa da equipe/);
    // A função: só com a origem do provedor, o valor pago e uma rodada pedida.
    await expect(sql`SELECT loja_estorno_confirmar(${e.id}, 'SIMDEVX', 2500, 1, 'sistema', ${sistema})`.execute(app)).rejects.toThrow(/resposta do provedor/);
    await expect(sql`SELECT loja_estorno_confirmar(${e.id}, 'SIMDEVX', 999, 1, 'worker', ${sistema})`.execute(app)).rejects.toThrow(/valor pago/);
    await expect(sql`SELECT loja_estorno_confirmar(${e.id}, 'SIMDEVX', 2500, ${e.rodada + 1}, 'worker', ${sistema})`.execute(app)).rejects.toThrow(/rodada pedida/);
    expect((await sql<{ estado: string }>`SELECT estado FROM loja_estorno WHERE id = ${e.id}`.execute(db)).rows[0]!.estado).toBe("pendente");
    // O caminho de verdade (o worker, com a resposta do provedor), rodando como o papel do aplicativo: confirmado uma vez. O worker
    // pega as devoluções mais antigas primeiro, 20 por volta: com devoluções pendentes de outros arquivos da suíte (CI do PR 414,
    // 25/12/2026), esta podia ficar para a próxima volta. Uma volta com a fila toda (apoio.ts).
    expect((await processarDevolucoesOnline(app, { pix, cartao }, { porVolta: TODA_A_FILA })).devolvidas).toBeGreaterThanOrEqual(1);
    const fim = (await sql<{ estado: string; pagamento: string; passos: number }>`
      SELECT e.estado, lp.estado AS pagamento, (SELECT count(*)::int FROM loja_estorno_evento v WHERE v.estorno_id = e.id AND v.tipo = 'devolvido') AS passos
      FROM loja_estorno e JOIN loja_pagamento lp ON lp.id = e.loja_pagamento_id WHERE e.id = ${e.id}`.execute(db)).rows[0]!;
    expect(fim).toEqual({ estado: "estornado", pagamento: "estornado", passos: 1 });
  });

  // Migração 0083 (16/12/2026, achado do revisor): a loja só cancela o pedido que não foi para a cozinha, e só junto com
  // o estorno da fatura da empresa (decisão 0059, seção "A loja não cancela pedido enviado").
  const sistemaId = async () => (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
  /** O fim "cancelado" gravado direto (a prova do revisor); com `comEstorno`, o estorno da fatura junto, na ordem do código. */
  const cancelarComo = (banco: Banco, pedidoId: number, por: number, comEstorno: boolean) =>
    banco.transaction().execute(async (trx) => {
      await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${por})`.execute(trx);
      if (comEstorno)
        await sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por)
          SELECT p.id, NULL, 'atalho', ${por}::int, ${por}::int FROM pedido_pagamento p WHERE p.pedido_id = ${pedidoId} AND p.forma = 'fatura_empresa'`.execute(trx);
    });

  it("0083: a loja não cancela o pedido do convênio que já foi para a cozinha; o uso do mês não cai e repetir Pagar e cancelar não passa do limite", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: { periodo: "mes", tipo: "valor", valor: 3000 } });
    await c.aprovar();
    const sistema = await sistemaId();
    const usado = async () => (await usadoNoPeriodo(db, c.pessoaId, "mes", await hoje(), 0)).centavos;
    const antes = await consumoDaFatura(c.convenioId);
    // A empresa paga tudo (R$ 20,00 na fatura): o pedido vai para a cozinha no próprio Pagar.
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0);
    expect((await pagar(c, pedir)).pedido.situacao).toBe("na_fatura");
    const x = await doCarrinho(pedir.chave);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: "fatura_empresa:2000", fim: null });
    expect(await usado()).toBe(2000);
    for (let volta = 1; volta <= 3; volta++) {
      // A prova do revisor (p5-p8): o fim "cancelado" pelo papel da loja, sem estorno; com outra pessoa como autor; e com o
      // estorno junto (o atalho que também desfaria a fatura). Todos recusados no fim da transação.
      await expect(cancelarComo(loja, x.pedido, sistema, false), `volta ${volta}`).rejects.toThrow(/já foi para a cozinha/);
      await expect(cancelarComo(loja, x.pedido, gerente.usuarioId, false), `volta ${volta}`).rejects.toThrow(/já foi para a cozinha/);
      await expect(cancelarComo(loja, x.pedido, sistema, true), `volta ${volta}`).rejects.toThrow(/já foi para a cozinha/);
      // O autor técnico por outro papel (o aplicativo ou o worker): também não.
      await expect(cancelarComo(app, x.pedido, sistema, true), `volta ${volta}`).rejects.toThrow(/já foi para a cozinha/);
      expect(await usado()).toBe(2000);
      // O próximo Pagar com a empresa pagando R$ 20,00 passaria de R$ 30,00: sem convênio, e o Pagar que contava com ele
      // é recusado sem lançar nada.
      const rev = await revisarPedidoOnline(db, { chave: `rev-${randomUUID()}`, receber: "retirada", itens: [{ produtoId: b.prato, quantidade: 1 }] }, { contaId: c.contaId, pagamentoNoAmbiente: true });
      expect(rev.faturaEmpresaCentavos).toBe(0);
      await expect(pagar(c, corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0))).rejects.toThrow(ErroDeRegra);
    }
    expect(await consumoDaFatura(c.convenioId)).toBe(antes + 2000);
    expect(await faturaDo(x.pedido)).toEqual([{ valor: 2000, estornado: false, motivo: null, por: null }]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, fim: null });
    // A gerência (não a loja) continua cancelando o pedido enviado: a fatura sai e o limite volta.
    const r = await cancelarPedidoOnlinePago(app, gerente, { pedidoId: x.pedido, motivo: "Empresa pediu para cancelar", materialServe: true, chave: `canc-${randomUUID()}` }, { pix, cartao });
    expect(r).toMatchObject({ faturaDesfeitaCentavos: 2000 });
    expect(await efeitos(x.pedido)).toMatchObject({ fim: "cancelado" });
    expect(await usado()).toBe(0);
    expect(await consumoDaFatura(c.convenioId)).toBe(antes);
  });

  it("0083: o pedido que não foi para a cozinha: a loja só cancela junto com o estorno da fatura (na mesma transação, como o código faz)", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    const sistema = await sistemaId();
    const usado = async () => (await usadoNoPeriodo(db, c.pessoaId, "mes", await hoje(), 0)).centavos;
    const antes = await usado();
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000);
    const { acompanhar: link } = await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    expect(x.estado).toBe("aguardando");
    expect(await usado()).toBe(antes + 2000);
    // Sem o estorno: recusado (papel da loja com o autor técnico ou outra pessoa; autor técnico pelo aplicativo). No papel da
    // loja, com a cobrança ainda esperando, a recusa da 0215 vem antes (revisão do PR 773, B1: o fim só depois de encerrar a
    // cobrança); pelo aplicativo, a da 0083.
    await expect(cancelarComo(loja, x.pedido, sistema, false)).rejects.toThrow(/só encerra o pedido depois de encerrar a cobrança dele/);
    await expect(cancelarComo(loja, x.pedido, gerente.usuarioId, false)).rejects.toThrow(/só encerra o pedido depois de encerrar a cobrança dele/);
    await expect(cancelarComo(app, x.pedido, sistema, false)).rejects.toThrow(/só cancela o pedido junto com o estorno/);
    expect(await efeitos(x.pedido)).toMatchObject({ fim: null });
    expect(await usado()).toBe(antes + 2000);
    // O caminho de verdade, no papel da loja (venceu sem pagar): o fim e o estorno juntos; aceito, o limite volta.
    // Com o link do cliente nesta transação (migração 0215, Segurança S7a).
    expect(await encerrarSemPagamento(loja, x.pagamento!, "expirado", undefined, undefined, undefined, link)).toBe(true);
    expect(await faturaDo(x.pedido)).toEqual([{ valor: 2000, estornado: true, motivo: FATURA_DESFEITA, por: "sistema.loja_online" }]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, fim: "cancelado" });
    expect(await usado()).toBe(antes);
  });

  it("0083: a loja não grava o fim 'fechado' (quem fecha é o Pago com o Entregue, na gestão)", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    const sistema = await sistemaId();
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0);
    await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    const fechar = (banco: Banco, por: number) => sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${x.pedido}, 'fechado', ${por})`.execute(banco);
    await expect(fechar(loja, sistema)).rejects.toThrow(/loja online não fecha pedido/);
    await expect(fechar(loja, gerente.usuarioId)).rejects.toThrow(/loja online não fecha pedido/);
    await expect(fechar(app, sistema)).rejects.toThrow(/loja online não fecha pedido/);
    expect(await efeitos(x.pedido)).toMatchObject({ fim: null });
  });

  it("0080 + 0083 (prova A1 do revisor): a loja não zera o uso do mês gravando um desconto 'nenhum' no pedido já na cozinha", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: { periodo: "mes", tipo: "valor", valor: 3000 } });
    await c.aprovar();
    const sistema = await sistemaId();
    const usado = async () => (await usadoNoPeriodo(db, c.pessoaId, "mes", await hoje(), 0)).centavos;
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0);
    await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    expect(await usado()).toBe(2000);
    // O limite conta só o último desconto do pedido: um "nenhum" por cima tiraria o pedido da conta (sem a 0080, passava).
    await expect(
      sql`INSERT INTO pedido_desconto (pedido_id, tipo, motivo, autorizado_por, chave, por)
        VALUES (${x.pedido}, 'nenhum', 'atalho', ${sistema}, ${`a1-${randomUUID()}`}, ${sistema})`.execute(loja),
    ).rejects.toThrow(/só grava o desconto do convênio no pedido/);
    expect(await usado()).toBe(2000);
    expect(await faturaDo(x.pedido)).toEqual([{ valor: 2000, estornado: false, motivo: null, por: null }]);
  });

  it("0083: o worker (papel erp_worker) encerra o pedido que venceu sem pagar, com o estorno da fatura; o enviado, não", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    const sistema = await sistemaId();
    const usado = async () => (await usadoNoPeriodo(db, c.pessoaId, "mes", await hoje(), 0)).centavos;
    const antes = await usado();
    // Esperando o Pix do resto: não foi para a cozinha.
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }, { produtoId: b.suco, quantidade: 1 }], 3000, 1000);
    await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    expect(x.estado).toBe("aguardando");
    expect(await usado()).toBe(antes + 2000);
    expect(await encerrarSemPagamento(worker, x.pagamento!, "expirado")).toBe(true);
    expect(await faturaDo(x.pedido)).toEqual([{ valor: 2000, estornado: true, motivo: FATURA_DESFEITA, por: "sistema.loja_online" }]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, fim: "cancelado" });
    expect(await usado()).toBe(antes);
    // Repetir não faz nada (já encerrado).
    expect(await encerrarSemPagamento(worker, x.pagamento!, "expirado")).toBe(false);
    // O pedido que a empresa pagou inteiro já foi para a cozinha: o autor técnico pelo worker não o cancela.
    const tudo = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0);
    await pagar(c, tudo);
    const y = await doCarrinho(tudo.chave);
    await expect(cancelarComo(worker, y.pedido, sistema, true)).rejects.toThrow(/já foi para a cozinha/);
    expect(await efeitos(y.pedido)).toMatchObject({ baixas: 1, tickets: 1, fim: null });
    expect(await faturaDo(y.pedido)).toEqual([{ valor: 2000, estornado: false, motivo: null, por: null }]);
  });

  // 2ª rodada do revisor (16/12/2026): tabelas temporárias com o nome das do sistema enganavam os gatilhos (provas A2 e
  // A4). A loja não cria mais tabela temporária (loja-papel.teste.ts); aqui o TEMP é devolvido a ela de propósito, para
  // provar que, mesmo assim, os gatilhos não caem (o caminho de busca deles é fixo e deixa as temporárias por último).
  /** Os passos no papel da loja, numa transação dela, com o TEMP devolvido só durante o teste. */
  const comTempNaLoja = async (passos: (trx: Banco) => Promise<void>) => {
    const banco = (await sql<{ d: string }>`SELECT current_database() AS d`.execute(db)).rows[0]!.d;
    await sql.raw(`GRANT TEMPORARY ON DATABASE "${banco}" TO erp_loja`).execute(db);
    try {
      await loja.transaction().execute(async (trx) => {
        expect((await sql<{ v: boolean }>`SELECT has_database_privilege(current_database(), 'TEMP') AS v`.execute(trx)).rows[0]!.v).toBe(true);
        await passos(trx);
      });
    } finally {
      await sql.raw(`REVOKE TEMPORARY ON DATABASE "${banco}" FROM erp_loja`).execute(db);
    }
  };

  it("0083, 2ª rodada (prova A2): tabelas temporárias pedido_rodada e pedido_pagamento vazias não fazem o gatilho aceitar o cancelamento", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: { periodo: "mes", tipo: "valor", valor: 3000 } });
    await c.aprovar();
    const sistema = await sistemaId();
    const usado = async () => (await usadoNoPeriodo(db, c.pessoaId, "mes", await hoje(), 0)).centavos;
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0);
    await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, fim: null });
    expect(await usado()).toBe(2000);
    for (const comEstorno of [false, true])
      await expect(
        comTempNaLoja(async (trx) => {
          // As temporárias somem no fim da transação (a conferência adiada roda antes disso, como na prova do revisor).
          await sql`CREATE TEMP TABLE pedido_rodada (pedido_id int, estado text) ON COMMIT DROP`.execute(trx);
          await sql`CREATE TEMP TABLE pedido_pagamento (id int, pedido_id int) ON COMMIT DROP`.execute(trx);
          await sql`INSERT INTO public.pedido_fim (pedido_id, situacao, por) VALUES (${x.pedido}, 'cancelado', ${sistema})`.execute(trx);
          if (comEstorno)
            await sql`INSERT INTO public.pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por)
              SELECT p.id, NULL, 'atalho', ${sistema}::int, ${sistema}::int FROM public.pedido_pagamento p WHERE p.pedido_id = ${x.pedido}`.execute(trx);
        }),
        `com estorno: ${comEstorno}`,
      ).rejects.toThrow(/já foi para a cozinha/);
    expect(await efeitos(x.pedido)).toMatchObject({ fim: null });
    expect(await faturaDo(x.pedido)).toEqual([{ valor: 2000, estornado: false, motivo: null, por: null }]);
    expect(await usado()).toBe(2000);
  });

  it("0083, 2ª rodada (prova A4): tabelas temporárias com um pedido cancelado falso não fazem o estorno da fatura passar", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    const sistema = await sistemaId();
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0);
    await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    const pagamentoId = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${x.pedido} AND forma = 'fatura_empresa'`.execute(db)).rows[0]!.id;
    await expect(
      comTempNaLoja(async (trx) => {
        // O pedido "cancelado" só nas temporárias; o de verdade continua na cozinha, sem fim.
        await sql`CREATE TEMP TABLE pedido_pagamento (id int, loja_pedido_id int) ON COMMIT DROP`.execute(trx);
        await sql`INSERT INTO pedido_pagamento VALUES (${pagamentoId}, -1)`.execute(trx);
        await sql`CREATE TEMP TABLE loja_pedido (id int, pedido_id int) ON COMMIT DROP`.execute(trx);
        await sql`INSERT INTO loja_pedido VALUES (-1, ${x.pedido})`.execute(trx);
        await sql`CREATE TEMP TABLE pedido_fim (pedido_id int, situacao text) ON COMMIT DROP`.execute(trx);
        await sql`INSERT INTO pedido_fim VALUES (${x.pedido}, 'cancelado')`.execute(trx);
        await sql`INSERT INTO public.pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por)
          VALUES (${pagamentoId}, NULL, 'atalho', ${sistema}, ${sistema})`.execute(trx);
      }),
    ).rejects.toThrow(/Estorno sem caixa da fatura do pedido online só com o pedido cancelado/);
    expect(await faturaDo(x.pedido)).toEqual([{ valor: 2000, estornado: false, motivo: null, por: null }]);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, fim: null });
  });
});

describe("segunda revisão da 0062: a loja não repete nem forja a linha do convênio (papel erp_loja)", () => {
  const JA_TEM = /grava um desconto só por pedido online: este pedido já tem desconto/;
  const precoJson = (u: number) => JSON.stringify({ ok: true, canal: "delivery", unitarioCentavos: u, baseCentavos: u, tamanho: null, adicionais: [], combo: [] });
  type Linha = { pedido: number; versao: number; pessoa: number; itens: unknown; valor: number; dia: string; sis: number };
  /** Grava como a loja uma linha de convênio (20%) com o que vier em `l`. */
  const gravarLinha = (trx: Banco, l: Linha) =>
    sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, itens, motivo, autorizado_por, chave, por, convenio_versao_id, convenio_pessoa_id, convenio_valor_centavos, convenio_dia)
      VALUES (${l.pedido}, 'convenio', 20, ${JSON.stringify(l.itens)}::jsonb, 'Repetição (teste)', ${l.sis}, ${`rep-${randomUUID()}`}, ${l.sis}, ${l.versao}, ${l.pessoa},
        ${l.valor}, ${l.dia}::date)`.execute(trx);
  const versaoAtual = async (convenioId: number) =>
    (await sql<{ id: number }>`SELECT id FROM convenio_versao WHERE convenio_id = ${convenioId} ORDER BY versao DESC LIMIT 1`.execute(db)).rows[0]!.id;
  /**
   * O começo do "Pagar" feito à mão pela loja, ANTES do desconto: o pedido, a rodada, o prato (R$ 25,00) e o pedido online
   * com o convênio (20%: desconto de 5,00; 20,00 no limite e na fatura). Devolve a linha certa do convênio para ele.
   */
  async function semDesconto(trx: Banco, c: Conta, pratoId: number): Promise<Linha & { lojaPedido: number }> {
    await comASessaoDe(trx, c.contaId);
    const unidade = (await sql<{ id: number }>`SELECT id FROM site_unidade`.execute(trx)).rows[0]!.id;
    const sis = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(trx)).rows[0]!.id;
    const pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${unidade}, 'retirada', 'delivery', 'Repetição', ${sis}) RETURNING id`.execute(trx)).rows[0]!.id;
    const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedido}, 1, ${sis}) RETURNING id`.execute(trx)).rows[0]!.id;
    await sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por) VALUES (${r}, NULL, 'aberta', ${sis})`.execute(trx);
    const item = (
      await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, unitario_centavos, total_centavos, preco)
        VALUES (${r}, ${pratoId}, 1, '{}'::jsonb, ${sis}, 2500, 2500, ${precoJson(2500)}::jsonb) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const lojaPedido = (
      await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo,
          total_centavos, convenio_id, convenio_pessoa_id, fatura_centavos)
        VALUES (${pedido}, ${`rep-${randomUUID()}`}, ${c.contaId}, 'retirada', 2500, 0, 500, 'convenio', 2000, ${c.convenioId}, ${c.pessoaId}, 2000) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    return { pedido, lojaPedido, sis, versao: await versaoAtual(c.convenioId), pessoa: c.pessoaId, itens: [{ itemId: item, quantidade: 1 }], valor: 2000, dia: await hoje() };
  }
  /** Numa transação da loja desfeita no fim: o começo do "Pagar" e o que vier em `passos`. */
  const naLoja = (c: Conta, pratoId: number, passos: (trx: Banco, l: Linha & { lojaPedido: number }) => Promise<void>, banco: Banco = loja) =>
    banco.transaction().execute(async (trx) => {
      await passos(trx, await semDesconto(trx, c, pratoId));
      throw new Error("desfaz");
    });

  it("prova do revisor (P1 e P1b): no pedido pago e enviado, a 2ª linha (limite 0, dia de 2000), a cópia exata e 100 linhas são recusadas; o uso do mês da pessoa não muda", async () => {
    const b = await cardapio();
    const c = await convenioComConta({ limite: { periodo: "mes", tipo: "valor", valor: 10_000 } });
    await c.aprovar();
    // O fluxo normal do "Pagar" com convênio (resto zero): pago na fatura e enviado para a cozinha.
    const pedir = corpo([{ produtoId: b.prato, quantidade: 1 }], 2000, 0);
    await pagar(c, pedir);
    const x = await doCarrinho(pedir.chave);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, tickets: 1, pagos: "fatura_empresa:2000" });
    const usado = async () => (await usadoNoPeriodo(db, c.pessoaId, "mes", await hoje(), 0)).centavos;
    expect(await usado()).toBe(2000);
    const consumo = await consumoDaFatura(c.convenioId);
    const d = (
      await sql<{ versao: number; itens: unknown; valor: number; dia: string }>`SELECT convenio_versao_id AS versao, itens, convenio_valor_centavos AS valor, convenio_dia::text AS dia
        FROM pedido_desconto WHERE pedido_id = ${x.pedido}`.execute(db)
    ).rows;
    expect(d).toHaveLength(1);
    const sis = (await sql<{ id: number }>`SELECT id FROM loja_autor_tecnico()`.execute(loja)).rows[0]!.id;
    const base: Linha = { pedido: x.pedido, versao: d[0]!.versao, pessoa: c.pessoaId, itens: d[0]!.itens, valor: d[0]!.valor, dia: d[0]!.dia, sis };
    const repetir = (l: Partial<Linha>, vezes = 1) =>
      loja.transaction().execute(async (trx) => {
        for (let i = 0; i < vezes; i++) await gravarLinha(trx, { ...base, ...l });
      });
    // P1: a segunda linha com 0 no limite e o dia de 2000 (a que zerava o uso do mês).
    await expect(repetir({ valor: 0, dia: "2000-01-01" })).rejects.toThrow(JA_TEM);
    // A cópia exata da linha do "Pagar" (mesmo dia, mesmo valor), só com outra chave.
    await expect(repetir({})).rejects.toThrow(JA_TEM);
    // P1b: 100 linhas.
    await expect(repetir({}, 100)).rejects.toThrow(JA_TEM);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_desconto WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.n).toBe(1);
    expect(await usado()).toBe(2000);
    expect(await consumoDaFatura(c.convenioId)).toBe(consumo);
  });

  it("antes do Pago também: uma linha só, a versão atual, o dia de hoje e o valor dos itens; só em READ COMMITTED; nunca depois da cobrança", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    const antiga = await versaoAtual(c.convenioId);
    await salvarConvenio(db, dono, { id: c.convenioId, regras: { ...c.regras, unidadesOnline: 4 }, motivo: "Versão nova (teste)" });
    expect(await versaoAtual(c.convenioId)).not.toBe(antiga);
    // A linha certa passa (o teste não é vazio): a transação só é desfeita no fim.
    await expect(naLoja(c, b.prato, (trx, l) => gravarLinha(trx, l).then(() => undefined))).rejects.toThrow(/desfaz/);
    // Duas linhas no mesmo pedido, ainda sem Pago.
    await expect(naLoja(c, b.prato, async (trx, l) => { await gravarLinha(trx, l); await gravarLinha(trx, l); })).rejects.toThrow(JA_TEM);
    // A versão antiga do mesmo convênio (o mesmo percentual).
    await expect(naLoja(c, b.prato, (trx, l) => gravarLinha(trx, { ...l, versao: antiga }).then(() => undefined))).rejects.toThrow(/com a versão atual do acordo/);
    // O dia de 2000 e o dia de amanhã.
    await expect(naLoja(c, b.prato, (trx, l) => gravarLinha(trx, { ...l, dia: "2000-01-01" }).then(() => undefined))).rejects.toThrow(/com o dia de hoje na loja/);
    const amanha = (await sql<{ d: string }>`SELECT (${await hoje()}::date + 1)::text AS d`.execute(db)).rows[0]!.d;
    await expect(naLoja(c, b.prato, (trx, l) => gravarLinha(trx, { ...l, dia: amanha }).then(() => undefined))).rejects.toThrow(/com o dia de hoje na loja/);
    // O valor que conta no limite em 0 (ou a mais), e um item que não é do pedido.
    const VALOR = /com os itens do pedido e o valor deles/;
    for (const valor of [0, 1999, 2001])
      await expect(naLoja(c, b.prato, (trx, l) => gravarLinha(trx, { ...l, valor }).then(() => undefined)), String(valor)).rejects.toThrow(VALOR);
    await expect(naLoja(c, b.prato, (trx, l) => gravarLinha(trx, { ...l, itens: [{ itemId: 2_000_000_000, quantidade: 1 }] }).then(() => undefined))).rejects.toThrow(VALOR);
    // Fora de READ COMMITTED (a trava do pedido não bastaria para ver a outra gravação).
    await expect(
      loja.transaction().setIsolationLevel("repeatable read").execute(async (trx) => {
        await gravarLinha(trx, await semDesconto(trx, c, b.prato));
      }),
    ).rejects.toThrow(/em READ COMMITTED/);
    // Depois de criada a cobrança (o "Pagar" grava o desconto antes dela).
    await expect(
      naLoja(c, b.prato, async (trx, l) => {
        await sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${l.lojaPedido}, 'pix', 'simulador', 100)`.execute(trx);
        await gravarLinha(trx, l);
      }),
    ).rejects.toThrow(/antes do Pago, da cobrança e do envio para a cozinha/);
  });

  it("duas gravações ao mesmo tempo no mesmo pedido (duas conexões): a segunda espera a trava do pedido, vê a primeira e é recusada", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    // O pedido online sem desconto, gravado (as duas conexões o veem).
    const l = await loja.transaction().execute((trx) => semDesconto(trx, c, b.prato));
    let soltar!: () => void;
    const solta = new Promise<void>((ok) => (soltar = ok));
    let gravou!: () => void;
    const gravada = new Promise<void>((ok) => (gravou = ok));
    const primeira = loja.transaction().execute(async (trx) => {
      await gravarLinha(trx, l);
      gravou();
      await solta;
    });
    await gravada;
    let terminou = false;
    const segunda = outraLoja
      .transaction()
      .execute((trx) => gravarLinha(trx, l))
      .finally(() => (terminou = true));
    // A recusa pode chegar antes do "await expect" abaixo (enquanto a primeira termina): sem quem a trate desde já, o Node
    // a conta como não tratada e a suíte sai com erro mesmo com o teste passando (visto na semente 27145, 16/12/2026).
    segunda.catch(() => undefined);
    await new Promise((ok) => setTimeout(ok, 500));
    expect(terminou).toBe(false);
    soltar();
    await primeira;
    await expect(segunda).rejects.toThrow(JA_TEM);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_desconto WHERE pedido_id = ${l.pedido}`.execute(db)).rows[0]!.n).toBe(1);
    // O pedido de teste fica encerrado (cancelado), como um "Pagar" que não terminou.
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${l.pedido}, 'cancelado', ${l.sis})`.execute(loja);
  });

  /**
   * 3ª revisão (A3): a virada da meia-noite sem esperar por ela. Numa transação desfeita no fim, a unidade do site passa a
   * um fuso feito na hora (com segundos), em que o início da transação cai às 23:59:59 locais; a conexão vira a loja
   * (SET LOCAL ROLE erp_loja), faz o começo do "Pagar", espera passar da meia-noite local e roda `passos` com o dia do
   * início e o dia de agora. `antes` roda ainda como dono do banco (para trocar o prazo da folga no teste da transação velha).
   */
  const naVirada = (
    c: Conta,
    pratoId: number,
    passos: (trx: Banco, l: Linha, dias: { inicio: string; agora: string }) => Promise<void>,
    opcoes: { antes?: (trx: Banco) => Promise<void>; esperarAte?: string } = {},
  ) =>
    db.transaction().execute(async (trx) => {
      const { fuso } = (
        await sql<{ fuso: string }>`SELECT 'XYZ' || CASE WHEN o >= 0 THEN '-' ELSE '+' END || to_char(make_interval(secs => abs(o)), 'HH24:MI:SS') AS fuso
          FROM (SELECT CASE WHEN o > 43200 THEN o - 86400 ELSE o END AS o
                  FROM (SELECT ((86399 - floor(extract(epoch FROM (now() AT TIME ZONE 'UTC')::time)))::int % 86400 + 86400) % 86400 AS o) a) b`.execute(trx)
      ).rows[0]!;
      await sql`UPDATE unidade SET fuso_horario = ${fuso} WHERE id = (SELECT id FROM site_unidade)`.execute(trx);
      const inicio = (await sql<{ d: string; h: string }>`SELECT (now() AT TIME ZONE ${fuso})::date::text AS d, to_char(now() AT TIME ZONE ${fuso}, 'HH24:MI:SS') AS h`.execute(trx)).rows[0]!;
      expect(inicio.h).toBe("23:59:59");
      await opcoes.antes?.(trx);
      await sql`SET LOCAL ROLE erp_loja`.execute(trx);
      const l = await semDesconto(trx, c, pratoId);
      // Espera a meia-noite local (no máximo 1 segundo depois do início) ou o instante pedido, o que vier depois.
      await sql`SELECT pg_sleep(greatest(0, extract(epoch FROM greatest(
          (date_trunc('day', now() AT TIME ZONE ${fuso}) + interval '1 day') AT TIME ZONE ${fuso},
          now() + ${opcoes.esperarAte ?? "0 seconds"}::interval) - clock_timestamp()) + 0.05))`.execute(trx);
      const agora = (await sql<{ d: string }>`SELECT (clock_timestamp() AT TIME ZONE ${fuso})::date::text AS d`.execute(trx)).rows[0]!.d;
      expect(agora).not.toBe(inicio.d);
      await passos(trx, l, { inicio: inicio.d, agora });
      throw new Error("desfaz");
    });
  const HOJE = /com o dia de hoje na loja/;

  it("3ª revisão (A3): um \"Pagar\" que atravessa a meia-noite grava com o dia do início ou o de agora; o dia anterior ao início é recusado", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    // O dia do início (já é ontem na loja): aceito pela folga da meia-noite.
    await expect(naVirada(c, b.prato, (trx, l, d) => gravarLinha(trx, { ...l, dia: d.inicio }).then(() => undefined))).rejects.toThrow(/desfaz/);
    // O dia de agora: aceito.
    await expect(naVirada(c, b.prato, (trx, l, d) => gravarLinha(trx, { ...l, dia: d.agora }).then(() => undefined))).rejects.toThrow(/desfaz/);
    // O dia antes do início: recusado.
    await expect(
      naVirada(c, b.prato, async (trx, l, d) => {
        const ontem = (await sql<{ d: string }>`SELECT (${d.inicio}::date - 1)::text AS d`.execute(trx)).rows[0]!.d;
        await gravarLinha(trx, { ...l, dia: ontem });
      }),
    ).rejects.toThrow(HOJE);
  });

  it("3ª revisão (A3): a folga da meia-noite tem prazo de 5 minutos: a transação velha não grava o dia do início", async () => {
    const b = await cardapio();
    const c = await convenioComConta();
    await c.aprovar();
    // O prazo de verdade, no gatilho que a migração criou: 5 minutos, escrito uma vez só.
    const PRAZO = "clock_timestamp() - now() < interval '5 minutes'";
    const def = (await sql<{ def: string }>`SELECT pg_get_functiondef('pedido_desconto_confere_loja'::regproc) AS def`.execute(db)).rows[0]!.def;
    expect(def.split(PRAZO).length - 1).toBe(1);
    // Para não esperar 5 minutos, só nesta transação (desfeita no fim) o prazo vira 2 segundos e a loja espera 2,5.
    const prazoCurto = {
      antes: (trx: Banco) => sql.raw(def.replace(PRAZO, "clock_timestamp() - now() < interval '2 seconds'")).execute(trx).then(() => undefined),
      esperarAte: "2.5 seconds",
    };
    // A transação velha, já depois da meia-noite: o dia do início é recusado...
    await expect(naVirada(c, b.prato, (trx, l, d) => gravarLinha(trx, { ...l, dia: d.inicio }).then(() => undefined), prazoCurto)).rejects.toThrow(HOJE);
    // ...e o dia de agora continua aceito (o prazo só tira a folga).
    await expect(naVirada(c, b.prato, (trx, l, d) => gravarLinha(trx, { ...l, dia: d.agora }).then(() => undefined), prazoCurto)).rejects.toThrow(/desfaz/);
    // A troca do prazo foi só desta transação: o gatilho continua com 5 minutos.
    const depois = (await sql<{ def: string }>`SELECT pg_get_functiondef('pedido_desconto_confere_loja'::regproc) AS def`.execute(db)).rows[0]!.def;
    expect(depois).toBe(def);
  });
});

/** Outra conexão prende a linha do item do estoque até `soltar()` (como outro envio ou "Pagar" no meio da transação). */
async function prenderItem(itemId: number): Promise<{ soltar: () => Promise<void> }> {
  let liberar!: () => void;
  const solto = new Promise<void>((ok) => (liberar = ok));
  let pronto!: () => void;
  const presa = new Promise<void>((ok) => (pronto = ok));
  const fim = outroDb.transaction().execute(async (trx) => {
    await sql`SELECT id FROM estoque_item WHERE id = ${itemId} FOR UPDATE`.execute(trx);
    pronto();
    await solto;
  });
  await presa;
  return {
    soltar: async () => {
      liberar();
      await fim;
    },
  };
}
async function alguemNaFilaDaTrava(): Promise<void> {
  for (let k = 0; k < 500; k++) {
    const r = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
      AND query LIKE '%FROM estoque_item e %FOR UPDATE OF e%'`.execute(db);
    if (r.rows[0]!.n > 0) return;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  throw new Error("o Pagar não chegou à fila da trava do item");
}
/** Tudo o que o "Pagar" com convênio grava (pedido, desconto, fatura, reserva, baixa, tickets, outbox), no banco inteiro. */
async function oQueOPagarGrava() {
  return (
    await sql<Record<string, number>>`SELECT
      (SELECT count(*)::int FROM pedido) AS pedidos, (SELECT count(*)::int FROM loja_pedido) AS "lojaPedidos",
      (SELECT count(*)::int FROM pedido_desconto) AS descontos, (SELECT count(*)::int FROM pedido_pagamento) AS pagos,
      (SELECT count(*)::int FROM pedido_conta_evento) AS contas, (SELECT count(*)::int FROM estoque_reserva) AS reservas,
      (SELECT count(*)::int FROM estoque_movimento) AS movimentos, (SELECT count(*)::int FROM producao_ticket) AS tickets,
      (SELECT count(*)::int FROM outbox_evento) AS outbox, (SELECT count(*)::int FROM loja_pagamento) AS cobrancas`.execute(db)
  ).rows[0]!;
}

describe("espera máxima pela trava do estoque no Pagar (plano G3, PR 5): a empresa paga tudo (o pedido vai para a cozinha no próprio Pagar)", () => {
  it("trava presa MENOS que a espera: o Pagar espera e confirma; uma baixa, um ticket, a fatura do valor inteiro", async () => {
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "2000");
    try {
      const b = await cardapio("10");
      const c = await convenioComConta();
      await c.aprovar();
      const pedir = corpo([{ produtoId: b.prato, quantidade: 2 }], 4000, 0);
      const trava = await prenderItem(b.item);
      const pagando = pagar(c, pedir);
      try {
        await alguemNaFilaDaTrava();
      } finally {
        await trava.soltar();
      }
      expect((await pagando).pedido.situacao).toBe("na_fatura");
      const x = await doCarrinho(pedir.chave);
      expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: "fatura_empresa:4000", conta: "quitada:4000", fim: null });
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM outbox_evento WHERE tipo = 'producao.ticket_criado' AND dados ->> 'pedidoId' = ${String(x.pedido)}`.execute(db)).rows[0]!.n).toBe(1);
      expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("trava presa MAIS que a espera: \"Toque em Pagar de novo\" sem pedido, desconto, fatura, reserva, baixa, ticket nem outbox; o limite do convênio não muda; a mesma chave depois confirma uma vez", async () => {
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "300");
    try {
      const b = await cardapio("10");
      const c = await convenioComConta();
      await c.aprovar();
      const pedir = corpo([{ produtoId: b.prato, quantidade: 2 }], 4000, 0);
      const antes = await oQueOPagarGrava();
      const limiteAntes = await consumoDaFatura(c.convenioId);
      const trava = await prenderItem(b.item);
      try {
        const e = await erroDe(pagar(c, pedir));
        expect([e.codigo, e.message, e.dados]).toEqual(["conflito", ESTOQUE_OCUPADO_NO_PAGAR, { motivo: "estoque_ocupado" }]);
        expect(await oQueOPagarGrava()).toEqual(antes);
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${pedir.chave})`.execute(db)).rows[0]!.n).toBe(0);
        expect(await consumoDaFatura(c.convenioId)).toBe(limiteAntes);
      } finally {
        await trava.soltar();
      }
      expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
      expect((await pagar(c, pedir)).pedido.situacao).toBe("na_fatura");
      expect((await pagar(c, pedir)).pedido.situacao).toBe("na_fatura");
      const x = await doCarrinho(pedir.chave);
      expect(await efeitos(x.pedido)).toEqual({ baixas: 1, tickets: 1, pagos: "fatura_empresa:4000", conta: "quitada:4000", fim: null });
      expect(await consumoDaFatura(c.convenioId)).toBe(limiteAntes + 4000);
      expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
