/**
 * Clube E-MOTION, parte 3: os PONTOS (S12, RC-21; decisão 0072; migração 0094). Contra PostgreSQL real, com os papéis da
 * implantação: o "Pagar" e a conta pela loja pública (`erp_loja`), a confirmação do pagamento, o cancelamento e o
 * vencimento pela gestão (`erp_app`), duas conexões nas disputas, só dados fictícios (CPF de teste).
 * Cobre: pontos desligados até os sócios definirem (H13 a H15); o número no resumo e no pedido (reais inteiros, depois do
 * desconto, sem a taxa nem a parte da empresa); o ganho uma vez só na confirmação (aviso repetido, dois avisos ao mesmo
 * tempo, a conferência do worker); o banco recusando o forjado; o cancelamento tirando o que o pedido deu; o vencimento
 * por lote (os mais antigos primeiro); o saldo negativo (H17 "A"); sair do Clube (parados) e apagar a conta (zerados); o
 * extrato só de inserção; os papéis.
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  apagarContaDoCliente,
  cancelarPedidoOnlinePago,
  clubeDaConta,
  conferirEstoque,
  conferirPagamentosOnline,
  contaDaSessao,
  cpfFicticio,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  regrasDosPontos,
  registrarEntrada,
  revisarPedidoOnline,
  sairDoClube,
  salvarBairroDaLojaOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  TEXTO_DA_MUDANCA_DOS_PONTOS,
  TEXTO_DO_SALDO_NEGATIVO,
  TEXTO_DOS_PONTOS_AO_SAIR,
  TEXTO_DOS_PONTOS_CANCELADO,
  TEXTO_DOS_PONTOS_COMO_GANHA,
  TEXTO_DOS_PONTOS_ONDE_TROCA,
  TEXTO_DOS_PONTOS_DESLIGADOS,
  TEXTO_DOS_PONTOS_NAO_SAO_DINHEIRO,
  TEXTO_DOS_PONTOS_QUANDO_ENTRAM,
  TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM,
  TEXTO_DOS_PONTOS_VALIDADE,
  TEXTOS_DOS_PONTOS_PROVISORIOS,
  tratarAvisoPix,
  vencerPontosDoClube,
  VERSAO_DAS_REGRAS_DOS_PONTOS,
  COMANDAS_COM_PONTOS_POR_DIA,
  TEXTO_DO_CODIGO_COM_O_ATENDENTE,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, complementoDeTeste, chaveDe, encerrarOsAbertos, prepararDados, versaoDoClubeDaquiA, telefoneDeTeste } from "./apoio";

let db: Banco;
let outroDb: Banco;
let loja: Banco;
let app: Banco;
let outroApp: Banco;
let worker: Banco;
let socio: Ator;
let gerente: Ator;
let pix: ProvedorPixSimulado;
let prato: number;
let suco: number;
let centro: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
// Telefone e complemento únicos: a entrada no Clube compara com as outras contas do Clube (H44).
const telefone = telefoneDeTeste;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
/** As regras destes testes: Clube ligado, 5% em tudo, sem teto, 2 pontos por real, valendo 12 meses. */
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 2, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua das Flores", numero: "123", complemento: "Apto 4", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const negado = /permission denied|permissão negada/;

async function erroDoBanco(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p;
  } catch (e) {
    return e as { code?: string; message: string };
  }
  throw new Error("era esperado um erro do banco");
}

/** A gestão (`erp_app`) ou o worker, com as permissões da implantação (sem GRANT ao usuário dos testes: ele entra no papel direto). */
function bancoDoApp(papel: "erp_app" | "erp_worker" = "erp_app"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, 3);
}

beforeAll(async () => {
  db = bancoDeTeste();
  outroDb = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoApp();
  outroApp = bancoDoApp();
  worker = bancoDoApp("erp_worker");
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  loja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  const almoco = (await salvarCategoria(db, socio, { nome: `Almoço Pontos ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa Pontos ${s}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne Pontos"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "5000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato Pontos"), categoriaId: almoco, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  suco = (await salvarProduto(db, socio, { nome: nome("Suco Pontos"), categoriaId: almoco, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 2 })).id;
  for (const p of [prato, suco]) await salvarFicha(db, socio, { tipo: "produto", produtoId: p, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  centro = (await salvarBairroDaLojaOnline(db, socio, { nome: `Centro Pontos ${s}`, taxaCentavos: 500, minutosEntrega: 15 })).bairros.find((b) => b.nome === `Centro Pontos ${s}`)!.id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarRegrasDoClube(db, socio, REGRAS);
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `pontos-${s}`);
  // Os pontos desligados para os outros arquivos.
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  for (const b of [loja, app, outroApp, worker, outroDb]) await b.destroy();
  await db.destroy();
});

async function novaConta() {
  const email = `pontos.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Pontos ${s}`, telefone: telefone(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { email, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
type Conta = Awaited<ReturnType<typeof novaConta>>;
const ip = () => `198.51.100.${++n % 250}`;
const cadastro = () => ({ cpf: cpfFicticio(), nascimento: "1990-05-10", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } });
async function membro() {
  const c = await novaConta();
  await entrarNoClube(loja, c.segredo, cadastro(), { ip: ip() });
  return c;
}
const DOIS_PRATOS_E_SUCO = () => [
  { produtoId: prato, quantidade: 2 },
  { produtoId: suco, quantidade: 1 },
];
const revisar = (c: Conta | null, itens: { produtoId: number; quantidade: number }[], extra: Record<string, unknown> = {}) =>
  revisarPedidoOnline(loja, { chave: chaveDe(`pontos-${s}`), receber: "retirada", itens, ...extra }, { contaId: c?.contaId ?? null, pagamentoNoAmbiente: true });

/** Revisa e paga (o "Pagar" pela loja); devolve a chave, o pedido e a cobrança. Não confirma o pagamento. */
async function pagar(c: Conta | null, itens = DOIS_PRATOS_E_SUCO(), extra: Record<string, unknown> = {}) {
  const rev = await revisar(c, itens, extra);
  const chave = chaveDe(`pontos-${s}`);
  const corpo = { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos, ...extra, ...(c ? {} : { cliente: { nome: "Convidado Pontos", telefone: telefone() } }) };
  await pagarPedidoOnline(loja, corpo, { contaId: c?.contaId ?? null }, pix, null);
  const o = (
    await sql<{ id: number; pedido_id: number; clube_pontos: number; clube_pontos_versao_id: number | null; txid: string; pagamento_id: number }>`
      SELECT o.id, o.pedido_id, o.clube_pontos, o.clube_pontos_versao_id, lp.txid, lp.id AS pagamento_id FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  return { rev, chave, ...o };
}
/** O aviso do Pix pago pelo banco simulado (o mesmo aviso pode ser mandado de novo). */
const avisoDoPago = async (txid: string) => (await pix.pagar(txid)).aviso;
/** Paga e confirma (o aviso tratado pela gestão). */
async function pagarEConfirmar(c: Conta, itens = DOIS_PRATOS_E_SUCO(), extra: Record<string, unknown> = {}) {
  const p = await pagar(c, itens, extra);
  const aviso = await avisoDoPago(p.txid);
  expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["pago"]);
  return { ...p, aviso };
}
type Movimento = { id: number; tipo: string; pontos: number; lote_id: number | null; loja_pedido_id: number | null; por: number; venceu: boolean | null };
const extrato = async (contaId: number) =>
  (
    await sql<Movimento>`SELECT id::int, tipo, pontos, lote_id::int, loja_pedido_id, por, CASE WHEN tipo = 'ganho' THEN expira_em <= clock_timestamp() END AS venceu
      FROM clube_ponto_movimento WHERE conta_id = ${contaId} ORDER BY id`.execute(db)
  ).rows;
const saldo = async (contaId: number) => (await sql<{ s: number }>`SELECT clube_pontos_saldo(${contaId}) AS s`.execute(db)).rows[0]!.s;
const vigente = async () => (await sql<{ id: number }>`SELECT clube_versao_vigente() AS id`.execute(db)).rows[0]!.id;
const autorTecnico = async () => (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
const cancelar = (pedidoId: number, chave = `cancelar-${randomUUID()}`, banco: Banco = app) =>
  cancelarPedidoOnlinePago(banco, gerente, { pedidoId, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave }, { pix, cartao: null });
/**
 * Só no banco de teste, pelo usuário dos testes (superusuário), com os gatilhos desligados nesta transação: o lote passa a
 * ter vencido AGORA, depois dos usos já gravados (a validade mínima é 1 mês; o teste não espera). Nada assim existe fora
 * dos testes.
 */
async function envelhecerLote(loteId: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE clube_ponto_movimento SET expira_em = clock_timestamp() WHERE id = ${loteId} AND tipo = 'ganho'`.execute(trx);
  });
}
/**
 * Um uso sem lote (a troca por prêmio da parte 4, aqui montada à parte, pelo superusuário com os gatilhos desligados, no
 * último pedido da conta): só para conferir o saldo negativo e a ordem dos lotes sem depender do caminho da troca (testado
 * em clube-premios.teste.ts).
 */
async function usoDaParte4(contaId: number, pontos: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, por)
      VALUES (${contaId}, 'resgate', ${-pontos}, (SELECT max(id) FROM loja_pedido WHERE conta_id = ${contaId}), ${await autorTecnico()})`.execute(trx);
  });
}

describe("as regras dos pontos para o cliente", () => {
  it("cada texto está preso à versão (mudou o texto, mude a versão) e a lista diz o que acontece na devolução", () => {
    const resumo = (t: string) => createHash("sha256").update(t).digest("hex").slice(0, 16);
    const todos = [
      TEXTO_DOS_PONTOS_DESLIGADOS,
      TEXTO_DOS_PONTOS_COMO_GANHA,
      TEXTO_DOS_PONTOS_ONDE_TROCA,
      TEXTO_DOS_PONTOS_QUANDO_ENTRAM,
      TEXTO_DOS_PONTOS_VALIDADE,
      TEXTO_DOS_PONTOS_CANCELADO,
      TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM,
      TEXTO_DO_SALDO_NEGATIVO,
      TEXTO_DOS_PONTOS_AO_SAIR,
      TEXTO_DOS_PONTOS_NAO_SAO_DINHEIRO,
      TEXTO_DA_MUDANCA_DOS_PONTOS,
      TEXTOS_DOS_PONTOS_PROVISORIOS,
      TEXTO_DO_CODIGO_COM_O_ATENDENTE,
    ].join("\n");
    expect({ v: VERSAO_DAS_REGRAS_DOS_PONTOS, r: resumo(todos) }).toEqual({ v: "2026-12-25b", r: resumo(todos) });
    expect(resumo(todos)).toBe("85bf4802ad202674");
    // Responsável, 25/12/2026 (H109 com teto 2): na loja, até 2 comandas por dia ganham pontos; nas outras o código continua.
    expect(TEXTO_DOS_PONTOS_ONDE_TROCA).toContain(`até ${COMANDAS_COM_PONTOS_POR_DIA} comandas por dia ganham pontos`);
    // Responsável, 25/12/2026 ("Plano da mesa ok"): pontos e troca pelo app (inclusive pelo QR Code da mesa); com o
    // atendente, o código serve para o aviso de alergia e a cortesia.
    expect(TEXTO_DOS_PONTOS_ONDE_TROCA).toMatch(/pelo app no QR Code da mesa.*Com o atendente \(sem o app\), o seu código do Clube serve para o aviso de alergia .*e para a cortesia de aniversário: esse pedido não dá pontos nem troca pontos por prêmios/);
    expect(TEXTO_DO_CODIGO_COM_O_ATENDENTE).toMatch(/aviso de alergia e lançar a cortesia de aniversário\. Pontos, troca de prêmios e o desconto do Clube são só nos pedidos pelo app da Emotion, inclusive pelo QR Code da mesa/);
    // Responsável, 24/12/2026: "ganha pontos no delivery, troca só na loja".
    expect(TEXTO_DOS_PONTOS_ONDE_TROCA).toMatch(/pedidos de entrega e nos de retirada.*só para consumir ou retirar na loja: nunca na entrega/);
    // Na loja (parte 5b; revisão do PR 408, BAIXO 13): quantos pontos por real, com o mesmo número do app.
    // H40 (aprovada em 22/12/2026): no cancelamento saem só os pontos que ainda não venceram (versão 2026-12-22b; a P2 do
    // jurídico segue aberta). E a ordem dos lotes da parte 4: os que vencem primeiro.
    expect(TEXTO_DOS_PONTOS_CANCELADO).toBe("Se um pedido for cancelado ou devolvido, os pontos que ele deu e que ainda não venceram saem do seu saldo.");
    expect(TEXTO_DOS_PONTOS_VALIDADE).toContain("os que vencem primeiro vão primeiro");
    expect(regrasDosPontos(null)).toEqual([TEXTO_DOS_PONTOS_DESLIGADOS]);
    const r = regrasDosPontos({ pontosPorReal: 2, validadeMeses: 12 });
    expect(r[0]).toContain("Você ganha 2 pontos a cada R$ 1,00");
    expect(r[1]).toBe(TEXTO_DOS_PONTOS_ONDE_TROCA.replace("{pontos}", "2 pontos"));
    expect(r[1]).toContain("e também na loja, no pedido pelo app no QR Code da mesa: 2 pontos a cada R$ 1,00 pago em produtos");
    expect(r[3]).toContain("valem por 12 meses");
    // H17 (responsável, 22/12/2026): os pontos usados num pedido devolvido não voltam, e o saldo pode ficar negativo.
    expect(r).toContain(TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM);
    expect(r).toContain(TEXTO_DO_SALDO_NEGATIVO);
    expect(regrasDosPontos({ pontosPorReal: 1, validadeMeses: 1 })[0]).toContain("Você ganha 1 ponto a cada");
    expect(regrasDosPontos({ pontosPorReal: 1, validadeMeses: 1 })[3]).toContain("valem por 1 mês,");
  });
});

describe("pontos desligados até os sócios definirem (H13 a H15)", () => {
  it("0 ponto por real, Clube desligado, quem não é membro e o convidado: nada no resumo, nada no pedido, nada no extrato", async () => {
    const m = await membro();
    const comum = await novaConta();
    try {
      await salvarRegrasDoClube(db, socio, { ...REGRAS, pontosPorReal: 0 });
      expect((await revisar(m, DOIS_PRATOS_E_SUCO())).pontosDoClube).toBeNull();
      const a = await pagarEConfirmar(m);
      expect([a.clube_pontos, a.clube_pontos_versao_id]).toEqual([0, null]);
      await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false });
      expect((await revisar(m, DOIS_PRATOS_E_SUCO())).pontosDoClube).toBeNull();
      const b = await pagarEConfirmar(m);
      expect(b.clube_pontos).toBe(0);
      await salvarRegrasDoClube(db, socio, REGRAS);
      expect((await revisar(comum, DOIS_PRATOS_E_SUCO())).pontosDoClube).toBeNull();
      expect((await revisar(null, DOIS_PRATOS_E_SUCO(), { cliente: { nome: "Convidado", telefone: telefone() } })).pontosDoClube).toBeNull();
      const c = await pagarEConfirmar(comum);
      const d = await pagar(null);
      expect([c.clube_pontos, d.clube_pontos]).toEqual([0, 0]);
      expect([...(await extrato(m.contaId)), ...(await extrato(comum.contaId))]).toEqual([]);
      // As regras na conta: os pontos ainda não começaram (com 0 por real).
      await salvarRegrasDoClube(db, socio, { ...REGRAS, pontosPorReal: 0 });
      const cl = await clubeDaConta(loja, m.contaId);
      expect(cl.pontos).toMatchObject({ ligados: false, saldo: 0, extrato: [], regras: [TEXTO_DOS_PONTOS_DESLIGADOS] });
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
  });

  it("uma versão antiga com pontos e sem validade (de antes da 0094) não dá pontos: o banco também confere", async () => {
    const m = await membro();
    // Simula a versão de antes da validade: os gatilhos desligados nesta inserção (só no banco de teste) e a restrição só
    // vale para versões novas, por isso a inserção é feita sem ela.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`ALTER TABLE clube_regras_versao DROP CONSTRAINT clube_regras_versao_pontos_validade`.execute(trx);
      await sql`INSERT INTO clube_regras_versao (ligado, desconto_pb, todas_as_categorias, pontos_por_real, horarios) VALUES (true, 500, true, 3, ${JSON.stringify(TODO_DIA)}::jsonb)`.execute(trx);
      await sql`ALTER TABLE clube_regras_versao ADD CONSTRAINT clube_regras_versao_pontos_validade CHECK (pontos_por_real = 0 OR pontos_validade_meses IS NOT NULL) NOT VALID`.execute(trx);
    });
    try {
      expect((await revisar(m, DOIS_PRATOS_E_SUCO())).pontosDoClube).toBeNull();
      const p = await pagar(m);
      expect(p.clube_pontos).toBe(0);
    } finally {
      await salvarRegrasDoClube(db, socio, REGRAS);
    }
  });
});

describe("o ganho, uma vez só, na confirmação do pagamento", () => {
  it("o resumo mostra os pontos; o pedido grava o número e a versão; o ganho entra só com o pagamento confirmado", async () => {
    const m = await membro();
    // 2 pratos (R$ 50,00) e um suco (R$ 10,00), 5% do Clube = R$ 3,00: paga R$ 57,00, ou seja 57 reais x 2 = 114 pontos.
    const p = await pagar(m);
    expect(p.rev).toMatchObject({ totalCentavos: 5700, pontosDoClube: 114, desconto: { tipo: "clube" } });
    expect([p.clube_pontos, p.clube_pontos_versao_id]).toEqual([114, await vigente()]);
    expect(await extrato(m.contaId)).toEqual([]);
    expect((await tratarAvisoPix(app, pix, await avisoDoPago(p.txid))).resultados).toEqual(["pago"]);
    const e = await extrato(m.contaId);
    expect(e).toEqual([{ id: e[0]!.id, tipo: "ganho", pontos: 114, lote_id: null, loja_pedido_id: p.id, por: await autorTecnico(), venceu: false }]);
    // A validade: 12 meses contados do ganho (pela versão do pedido).
    const v = (await sql<{ ok: boolean; versao: number }>`SELECT expira_em = em + interval '12 months' AS ok, versao_id AS versao FROM clube_ponto_movimento WHERE id = ${e[0]!.id}`.execute(db)).rows[0]!;
    expect(v).toEqual({ ok: true, versao: p.clube_pontos_versao_id });
    const cl = await clubeDaConta(loja, m.contaId);
    expect(cl.pontos).toMatchObject({ ligados: true, saldo: 114, proximoVencimento: { pontos: 114 }, extrato: [{ tipo: "ganho", pontos: 114, pedidoId: p.pedido_id }] });
    expect(cl.pontos!.extrato[0]!.venceEm).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(cl.regrasDosPontos[0]).toContain("Você ganha 2 pontos a cada R$ 1,00");
  });

  it("reais inteiros, sem a taxa de entrega: R$ 9,50 do suco com desconto + R$ 5,00 de entrega = 9 reais = 18 pontos", async () => {
    const m = await membro();
    const p = await pagar(m, [{ produtoId: suco, quantidade: 1 }], { receber: "entrega", bairroId: centro, endereco: { rua: "Rua A", numero: "1" } });
    expect(p.rev).toMatchObject({ totalCentavos: 1450, taxaEntregaCentavos: 500, pontosDoClube: 18 });
    expect(p.clube_pontos).toBe(18);
  });

  it("aviso repetido, dois avisos ao mesmo tempo e a conferência do worker: um ganho só", async () => {
    const m = await membro();
    const p = await pagar(m);
    const aviso = await avisoDoPago(p.txid);
    const juntos = await Promise.all([tratarAvisoPix(app, pix, aviso), tratarAvisoPix(outroApp, pix, aviso)]);
    expect(juntos.flatMap((r) => r.resultados).sort()).toEqual(["pago", "repetido"].sort());
    expect((await tratarAvisoPix(app, pix, aviso)).resultados).toEqual(["repetido"]);
    await conferirPagamentosOnline(app, pix);
    expect((await extrato(m.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([["ganho", 114]]);
    expect(await saldo(m.contaId)).toBe(114);
  });

  it("a troca de regra no meio do 'Pagar': o pedido usa a versão que vale quando é gravado (o banco confere)", async () => {
    const m = await membro();
    const rev = await revisar(m, DOIS_PRATOS_E_SUCO());
    expect(rev.pontosDoClube).toBe(114);
    let versaoNova = 0;
    // A gestão segura a trava das regras e põe uma versão de 3 pontos por real a valer agora; o "Pagar" espera a trava.
    const segura = outroDb.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext('clube_regras'))`.execute(trx);
      await new Promise((ok) => setTimeout(ok, 400));
      versaoNova = await versaoDoClubeDaquiA(db, 0, { ligado: true, descontoPb: 500, horarios: TODO_DIA, pontosPorReal: 3, pontosValidadeMeses: 6 });
    });
    await new Promise((ok) => setTimeout(ok, 100));
    const chave = chaveDe(`pontos-${s}`);
    const pagando = pagarPedidoOnline(loja, { chave, receber: "retirada", itens: DOIS_PRATOS_E_SUCO(), forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: m.contaId }, pix, null);
    await segura;
    await pagando;
    const o = (await sql<{ p: number; v: number }>`SELECT clube_pontos AS p, clube_pontos_versao_id AS v FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!;
    expect(o).toEqual({ p: 171, v: versaoNova });
    await salvarRegrasDoClube(db, socio, REGRAS);
  });
});

describe("o banco recusa o forjado", () => {
  /** Um pedido online gravado direto no banco (sem o domínio), para o gatilho dos pontos conferir. */
  async function forjar(contaId: number | null, pontos: number, versao: number | null, total = 5700) {
    return db.transaction().execute(async (trx) => {
      const u = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(trx)).rows[0]!.id;
      const pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${u}, 'retirada', 'delivery', 'Forjado', ${await autorTecnico()}) RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, fatura_centavos, clube_pontos, clube_pontos_versao_id)
        VALUES (${pedido}, ${`forjado-${s}-${randomUUID()}`}, ${contaId}, 'retirada', ${total}, 0, 0, ${total}, 0, ${pontos}, ${versao})`.execute(trx);
    });
  }

  it("pontos no pedido: o convidado, quem não é membro, um a mais, sem a versão ou com versão velha são recusados; o certo passa e não muda", async () => {
    const m = await membro();
    const comum = await novaConta();
    const v = await vigente();
    const velha = (await sql<{ id: number }>`SELECT min(id)::int AS id FROM clube_regras_versao`.execute(db)).rows[0]!.id;
    for (const [conta, pontos, versao] of [
      [null, 114, v],
      [comum.contaId, 114, v],
      [m.contaId, 115, v],
      [m.contaId, 113, v],
      [m.contaId, 114, velha],
      [m.contaId, 0, null],
    ] as const)
      expect((await erroDoBanco(forjar(conta, pontos, versao))).message, JSON.stringify([conta, pontos, versao])).toMatch(/Pontos do Clube que não conferem/);
    await forjar(m.contaId, 114, v);
    await forjar(comum.contaId, 0, null);
    const o = (await sql<{ id: number }>`SELECT id FROM loja_pedido WHERE conta_id = ${m.contaId} AND clube_pontos = 114`.execute(db)).rows[0]!;
    expect((await erroDoBanco(sql`UPDATE loja_pedido SET clube_pontos = 200 WHERE id = ${o.id}`.execute(db))).message).toMatch(/loja_pedido não pode ser/);
    // Sem pagamento confirmado: nenhum ganho entra, nem gravado direto (mesmo pelo superusuário).
    const e = await erroDoBanco(
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por) VALUES (${m.contaId}, 'ganho', 114, ${o.id}, ${v}, now(), ${await autorTecnico()})`.execute(db),
    );
    expect(e.message).toMatch(/não confere com o pedido pago/);
  });

  it("o ganho gravado direto: de outra conta, outro número, repetido; a troca sem prêmio; a loja, a gestão e o worker não gravam no extrato", async () => {
    const m = await membro();
    const outra = await membro();
    const p = await pagarEConfirmar(m);
    const v = p.clube_pontos_versao_id;
    const por = await autorTecnico();
    const ganho = (conta: number, pontos: number) =>
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por) VALUES (${conta}, 'ganho', ${pontos}, ${p.id}, ${v}, now(), ${por})`;
    expect((await erroDoBanco(ganho(outra.contaId, 114).execute(db))).message).toMatch(/não confere com o pedido pago/);
    expect((await erroDoBanco(ganho(m.contaId, 115).execute(db))).message).toMatch(/não confere com o pedido pago/);
    expect((await erroDoBanco(ganho(m.contaId, 114).execute(db))).code).toBe("23505");
    // A troca por prêmio (parte 4) gravada direto: sem o pedido ou com um pedido sem prêmio, o banco recusa.
    expect((await erroDoBanco(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, por) VALUES (${m.contaId}, 'resgate', -10, ${por})`.execute(db))).message).toMatch(/Troca de pontos do Clube que não confere/);
    expect((await erroDoBanco(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, por) VALUES (${m.contaId}, 'resgate', -10, ${p.id}, ${por})`.execute(db))).message).toMatch(/Troca de pontos do Clube que não confere/);
    for (const b of [loja, app, worker]) {
      expect((await erroDoBanco(ganho(m.contaId, 114).execute(b))).message).toMatch(negado);
      expect((await erroDoBanco(sql`UPDATE clube_ponto_movimento SET pontos = 1000 WHERE conta_id = ${m.contaId}`.execute(b))).message).toMatch(negado);
    }
    // A loja, a gestão e o worker leem (só números).
    for (const b of [loja, app, worker])
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ponto_movimento WHERE conta_id = ${m.contaId}`.execute(b)).rows[0]!.n).toBe(1);
    // Só de inserção (RC-17), mesmo para o superusuário.
    expect((await erroDoBanco(sql`UPDATE clube_ponto_movimento SET pontos = 1 WHERE conta_id = ${m.contaId}`.execute(db))).message).toMatch(/não pode|recus|imut|alter/i);
    expect((await erroDoBanco(sql`DELETE FROM clube_ponto_movimento WHERE conta_id = ${m.contaId}`.execute(db))).message).toMatch(/não pode|recus|imut|alter/i);
    expect(await saldo(m.contaId)).toBe(114);
  });
});

describe("só o pagamento confirmado de verdade dá pontos (revisão do PR 381, item 2)", () => {
  it("a cobrança mudada para 'pago' sem o Pago do pedido e sem liberar o pedido (pela gestão ou pela loja): nenhum ponto", async () => {
    const m = await membro();
    for (const b of [app, loja]) {
      const p = await pagar(m);
      expect(p.clube_pontos).toBe(114);
      const forjar = sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', id_pagamento = ${`FORJADO${p.pagamento_id}`}, valor_pago_centavos = valor_centavos,
        pago_em = clock_timestamp(), encerrado_em = clock_timestamp() WHERE id = ${p.pagamento_id}`.execute(b);
      // A loja pública nem consegue marcar "pago" (Portão 3, M2, migração 0132); a gestão consegue, mas sem pontos.
      if (b === loja) expect((await erroDoBanco(forjar)).message).toMatch(/A loja pública não grava o pagamento do provedor/);
      else await forjar;
      expect((await sql<{ e: string }>`SELECT estado AS e FROM loja_pagamento WHERE id = ${p.pagamento_id}`.execute(db)).rows[0]!.e).toBe(b === loja ? "aguardando" : "pago");
      // Nem gravado direto (pelo superusuário): o banco confere o Pago do pedido e o pedido liberado.
      const e = await erroDoBanco(
        sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por)
          VALUES (${m.contaId}, 'ganho', 114, ${p.id}, ${p.clube_pontos_versao_id}, now(), ${await autorTecnico()})`.execute(db),
      );
      expect(e.message).toMatch(/não confere com o pedido pago/);
    }
    expect(await extrato(m.contaId)).toEqual([]);
    // A confirmação de verdade (o Pago e o pedido na cozinha) dá os pontos.
    await pagarEConfirmar(m);
    expect(await saldo(m.contaId)).toBe(114);
  });

  /** A cobrança passa a "pago" com os gatilhos ligados (o gatilho do fim da transação roda). */
  const marcarPago = (pagamentoId: number) =>
    sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', id_pagamento = ${`FORJADO${pagamentoId}`}, valor_pago_centavos = valor_centavos,
      pago_em = clock_timestamp(), encerrado_em = clock_timestamp() WHERE id = ${pagamentoId}`.execute(db);
  const ganhoDireto = async (contaId: number, p: Awaited<ReturnType<typeof pagar>>) =>
    erroDoBanco(
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por)
        VALUES (${contaId}, 'ganho', 114, ${p.id}, ${p.clube_pontos_versao_id}, now(), ${await autorTecnico()})`.execute(db),
    );
  const liberada = async (pedidoId: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada'`.execute(db)).rows[0]!.n > 0;

  it("caso A (revisão 2): cobrança 'pago' COM o Pago do pedido gravado, mas o pedido NÃO liberado: nenhum ponto", async () => {
    const m = await membro();
    const p = await pagar(m);
    // Montagem, só no banco de teste e pelo superusuário, com os gatilhos desligados só aqui: o Pago do pedido gravado.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id)
        SELECT ${p.pedido_id}, NULL, 'pix', valor_centavos, ${`forjado-a-${p.pagamento_id}`}, NULL, id FROM loja_pagamento WHERE id = ${p.pagamento_id}`.execute(trx);
    });
    await marcarPago(p.pagamento_id);
    expect(await liberada(p.pedido_id)).toBe(false);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE loja_pagamento_id = ${p.pagamento_id}`.execute(db)).rows[0]!.n).toBe(1);
    expect((await ganhoDireto(m.contaId, p)).message).toMatch(/não confere com o pedido pago/);
    expect(await extrato(m.contaId)).toEqual([]);
  });

  it("caso B (revisão 2): pedido liberado e cobrança 'pago' SEM o Pago do pedido: nenhum ponto", async () => {
    const m = await membro();
    const p = await pagar(m);
    // Montagem, só no banco de teste e pelo superusuário, com os gatilhos desligados só aqui: o pedido marcado como
    // liberado para a cozinha sem o Pago (o banco não deixa liberar assim pelo caminho de sempre: gatilho da 0078).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${await autorTecnico()}, enviada_em = clock_timestamp() WHERE pedido_id = ${p.pedido_id}`.execute(trx);
    });
    // Com os gatilhos ligados: a cobrança passa a "pago" (o gatilho do fim da transação roda).
    await marcarPago(p.pagamento_id);
    expect(await liberada(p.pedido_id)).toBe(true);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE loja_pagamento_id = ${p.pagamento_id}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await ganhoDireto(m.contaId, p)).message).toMatch(/não confere com o pedido pago/);
    expect(await extrato(m.contaId)).toEqual([]);
  });
});

describe("cancelamento e devolução (H16, H17)", () => {
  it("o pedido cancelado tira os pontos que deu, por quem cancelou; dois toques e outra chave não tiram de novo", async () => {
    const m = await membro();
    const p = await pagarEConfirmar(m);
    const chave = `cancelar-${randomUUID()}`;
    await cancelar(p.pedido_id, chave);
    await cancelar(p.pedido_id, chave);
    await expect(cancelar(p.pedido_id)).rejects.toThrow(/já foi cancelado|encerrado/);
    const e = await extrato(m.contaId);
    expect(e.map((x) => [x.tipo, x.pontos, x.lote_id, x.loja_pedido_id, x.por])).toEqual([
      ["ganho", 114, null, p.id, await autorTecnico()],
      ["estorno", -114, e[0]!.id, p.id, gerente.usuarioId],
    ]);
    expect(await saldo(m.contaId)).toBe(0);
    expect((await clubeDaConta(loja, m.contaId)).pontos?.extrato.map((x) => x.tipo)).toEqual(["estorno", "ganho"]);
  });

  it("H17 'A': os pontos já usados quando o pedido é devolvido deixam o saldo negativo; os próximos cobrem a diferença primeiro", async () => {
    const m = await membro();
    const a = await pagarEConfirmar(m);
    await usoDaParte4(m.contaId, 100);
    expect(await saldo(m.contaId)).toBe(14);
    await cancelar(a.pedido_id);
    // Sai tudo o que o pedido deu (114), mesmo com 100 já usados: o saldo fica -100.
    expect(await saldo(m.contaId)).toBe(-100);
    expect((await clubeDaConta(loja, m.contaId)).pontos).toMatchObject({ saldo: -100, proximoVencimento: null });
    const b = await pagarEConfirmar(m);
    expect(await saldo(m.contaId)).toBe(14);
    // O lote novo cobre a diferença primeiro: dele só sobram 14 para vencer.
    const lotes = (await sql<{ lote_id: number; restante: number }>`SELECT lote_id::int, restante FROM clube_pontos_lotes(${m.contaId}) ORDER BY em`.execute(db)).rows;
    expect(lotes.map((l) => l.restante)).toEqual([0, 14]);
    const loteB = (await extrato(m.contaId)).find((x) => x.tipo === "ganho" && x.loja_pedido_id === b.id)!.id;
    await envelhecerLote(loteB);
    expect((await clubeDaConta(loja, m.contaId)).pontos).toMatchObject({ saldo: 0 });
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "vencimento").map((x) => [x.pontos, x.lote_id])).toEqual([[-14, loteB]]);
  });
});

describe("validade por lote (H15, H38)", () => {
  it("o worker não fica preso em conta sem nada a vencer: com o limite de 1, a conta zerada (menor) é pulada e a outra vence", async () => {
    // Antes: tudo o que já estava para vencer, vencido (o teste só conta com as duas contas abaixo).
    await vencerPontosDoClube(app);
    const zerada = await membro();
    const comPontos = await membro();
    expect(zerada.contaId).toBeLessThan(comPontos.contaId);
    await pagarEConfirmar(zerada);
    await usoDaParte4(zerada.contaId, 114);
    await pagarEConfirmar(comPontos);
    for (const c of [zerada, comPontos]) await envelhecerLote((await extrato(c.contaId))[0]!.id);
    expect(await vencerPontosDoClube(app, 1)).toEqual({ contas: 1, pontos: 114 });
    expect((await extrato(comPontos.contaId)).map((x) => [x.tipo, x.pontos])).toEqual([
      ["ganho", 114],
      ["vencimento", -114],
    ]);
    expect((await extrato(zerada.contaId)).map((x) => x.tipo)).toEqual(["ganho", "resgate"]);
    expect(await vencerPontosDoClube(app, 1)).toEqual({ contas: 0, pontos: 0 });
  });

  /** Espera até `n` conexões estarem paradas na trava (consultiva) de alguma conta de pontos, no máximo 10 s. */
  async function esperarNaTrava(n: number) {
    for (let i = 0; i < 200; i++) {
      const r = (
        await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
          WHERE l.locktype = 'advisory' AND NOT l.granted AND a.wait_event_type = 'Lock' AND a.datname = current_database()`.execute(db)
      ).rows[0]!.n;
      if (r >= n) return;
      await new Promise((ok) => setTimeout(ok, 50));
    }
    throw new Error(`não vi ${n} conexões esperando a trava da conta`);
  }

  it("cancelar e vencer ao mesmo tempo na mesma conta: sai uma vez só, o saldo fica 0", async () => {
    const m = await membro();
    const p = await pagarEConfirmar(m);
    await envelhecerLote((await extrato(m.contaId))[0]!.id);
    // Uma terceira conexão segura a trava da conta; o vencimento chega primeiro e o cancelamento logo depois, os dois
    // esperando. Solta a trava: o vencimento leva os 114 e o cancelamento, que relê a conta depois da trava, não tira nada.
    let vencendo: Promise<unknown> | null = null;
    let cancelando: Promise<unknown> | null = null;
    await outroDb.transaction().execute(async (trx) => {
      await sql`SELECT pg_advisory_xact_lock(hashtext(${`clube_pontos:${m.contaId}`}))`.execute(trx);
      vencendo = sql`SELECT clube_pontos_vencer(${m.contaId})`.execute(outroApp);
      await esperarNaTrava(1);
      cancelando = cancelar(p.pedido_id);
      // A disputa de verdade (revisão 2 do PR 381): as duas conexões esperando a trava da conta, vistas no pg_locks.
      await esperarNaTrava(2);
    });
    await Promise.all([vencendo, cancelando]);
    const saem = (await extrato(m.contaId)).filter((x) => x.tipo !== "ganho");
    expect(saem.map((x) => [x.tipo, x.pontos])).toEqual([["vencimento", -114]]);
    expect(await saldo(m.contaId)).toBe(0);
    // O pedido ficou cancelado do mesmo jeito.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_cancelamento WHERE loja_pedido_id = ${p.id}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("o worker vence sozinho o lote que passou da data (sem a pessoa abrir a conta), uma vez só", async () => {
    const m = await membro();
    const p = await pagarEConfirmar(m);
    const lote = (await extrato(m.contaId))[0]!.id;
    await vencerPontosDoClube(app);
    // Só esta conta: os outros arquivos de teste rodam no mesmo banco ao mesmo tempo e podem ter um lote vencendo agora.
    expect((await extrato(m.contaId)).map((x) => x.tipo)).toEqual(["ganho"]);
    // O banco recusa o vencimento antes da data, mesmo gravado direto (pelo superusuário).
    const antes = await erroDoBanco(sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, lote_id, por) VALUES (${m.contaId}, 'vencimento', -114, ${lote}, ${await autorTecnico()})`.execute(db));
    expect(antes.message).toMatch(/Vencimento de pontos do Clube que não confere/);
    await envelhecerLote(lote);
    const r = await vencerPontosDoClube(app);
    expect(r.pontos).toBeGreaterThanOrEqual(114);
    expect(r.contas).toBeGreaterThanOrEqual(1);
    expect((await extrato(m.contaId)).map((x) => [x.tipo, x.pontos, x.lote_id])).toEqual([
      ["ganho", 114, null],
      ["vencimento", -114, lote],
    ]);
    await vencerPontosDoClube(app);
    expect(await saldo(m.contaId)).toBe(0);
    // O pedido cancelado depois de os pontos vencerem: nada a tirar (o gatilho não grava; gravado direto, o banco recusa).
    await cancelar(p.pedido_id);
    expect((await extrato(m.contaId)).map((x) => x.tipo)).toEqual(["ganho", "vencimento"]);
    const estorno = await erroDoBanco(
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, lote_id, por) VALUES (${m.contaId}, 'estorno', -114, ${p.id}, ${lote}, ${gerente.usuarioId})`.execute(db),
    );
    expect(estorno.message).toMatch(/Estorno de pontos do Clube com valor que não confere/);
  });

  it("o lote vencido sai pelo que sobrou; os mais antigos primeiro; vencer de novo, pelo worker ou ao mesmo tempo não tira de novo", async () => {
    const m = await membro();
    const a = await pagarEConfirmar(m);
    const b = await pagarEConfirmar(m, [{ produtoId: suco, quantidade: 1 }]);
    expect(b.clube_pontos).toBe(18);
    await usoDaParte4(m.contaId, 50);
    const [loteA, loteB] = (await extrato(m.contaId)).filter((x) => x.tipo === "ganho").map((x) => x.id);
    // O uso de 50 sai do lote mais antigo (A): dele sobram 64; do B, 18.
    expect((await sql<{ restante: number }>`SELECT restante FROM clube_pontos_lotes(${m.contaId}) ORDER BY em`.execute(db)).rows.map((r) => r.restante)).toEqual([64, 18]);
    await envelhecerLote(loteA!);
    const juntos = await Promise.all([
      sql<{ v: number }>`SELECT clube_pontos_vencer(${m.contaId}) AS v`.execute(app),
      sql<{ v: number }>`SELECT clube_pontos_vencer(${m.contaId}) AS v`.execute(loja),
    ]);
    expect(juntos.map((r) => r.rows[0]!.v).sort((x, y) => x - y)).toEqual([0, 64]);
    await vencerPontosDoClube(app);
    // Só esta conta: os outros arquivos de teste rodam no mesmo banco ao mesmo tempo e podem ter um lote vencendo agora.
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "vencimento").map((x) => [x.lote_id, x.pontos])).toEqual([[loteA, -64]]);
    expect((await clubeDaConta(loja, m.contaId)).pontos).toMatchObject({ saldo: 18, proximoVencimento: { pontos: 18 } });
    const venc = (await extrato(m.contaId)).filter((x) => x.tipo === "vencimento");
    expect(venc.map((x) => [x.pontos, x.lote_id, x.por])).toEqual([[-64, loteA, await autorTecnico()]]);
    // O pedido do lote vencido cancelado depois: sai só o que não venceu (114 - 64 = 50 que já tinham sido usados).
    await cancelar(a.pedido_id);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "estorno").map((x) => x.pontos)).toEqual([-50]);
    expect(await saldo(m.contaId)).toBe(-32);
    // Com o A estornado, o uso de 50 que ele segurava passa para o B (18): nada sobra do B para vencer. Na hora do B, o
    // worker não grava nada (o saldo já está negativo pelo uso).
    expect((await sql<{ restante: number }>`SELECT restante FROM clube_pontos_lotes(${m.contaId}) ORDER BY em`.execute(db)).rows.map((r) => r.restante)).toEqual([0, 0]);
    await envelhecerLote(loteB!);
    await vencerPontosDoClube(app);
    expect((await extrato(m.contaId)).filter((x) => x.tipo === "vencimento").map((x) => x.lote_id)).toEqual([loteA]);
    expect(await saldo(m.contaId)).toBe(-32);
  });
});

describe("sair do Clube e apagar a conta (H18)", () => {
  it("sair: os pontos ficam parados (sem ganhar novos); voltar ao Clube: o mesmo saldo", async () => {
    const m = await membro();
    await pagarEConfirmar(m);
    await sairDoClube(loja, m.segredo, { confirmar: true });
    const fora = await clubeDaConta(loja, m.contaId);
    expect(fora.membro).toBeNull();
    expect(fora.pontos).toMatchObject({ saldo: 114 });
    const p = await pagarEConfirmar(m);
    expect(p.clube_pontos).toBe(0);
    await entrarNoClube(loja, m.segredo, cadastro(), { ip: ip() });
    expect((await clubeDaConta(loja, m.contaId)).pontos).toMatchObject({ saldo: 114 });
  });

  it("apagar a conta zera os pontos por um movimento; depois, cancelar o pedido não grava nada; nada mais entra na conta", async () => {
    const m = await membro();
    const p = await pagarEConfirmar(m);
    const pendente = await pagar(m);
    await apagarContaDoCliente(loja, m.segredo, { confirmar: true });
    const e = await extrato(m.contaId);
    expect(e.map((x) => [x.tipo, x.pontos])).toEqual([
      ["ganho", 114],
      ["conta_apagada", -114],
    ]);
    expect(await saldo(m.contaId)).toBe(0);
    await cancelar(p.pedido_id);
    // O pedido pago depois de a conta ser apagada não dá pontos (seja qual for o desfecho do pagamento).
    await tratarAvisoPix(app, pix, await avisoDoPago(pendente.txid));
    expect((await extrato(m.contaId)).length).toBe(2);
    expect((await sql<{ v: number }>`SELECT clube_pontos_vencer(${m.contaId}) AS v`.execute(loja)).rows[0]!.v).toBe(0);
    // Nem gravado direto (o banco recusa qualquer movimento novo na conta apagada).
    const recusa = await erroDoBanco(
      sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por)
        VALUES (${m.contaId}, 'ganho', ${pendente.clube_pontos}, ${pendente.id}, ${pendente.clube_pontos_versao_id}, now(), ${await autorTecnico()})`.execute(db),
    );
    expect(recusa.message).toMatch(/conta apagada/);
  });

  it("a conta apagada ao mesmo tempo que o pagamento é confirmado: ou o ganho entra e é zerado, ou não entra", async () => {
    const m = await membro();
    const p = await pagar(m);
    const aviso = await avisoDoPago(p.txid);
    await Promise.all([tratarAvisoPix(app, pix, aviso), apagarContaDoCliente(loja, m.segredo, { confirmar: true })]);
    expect(await saldo(m.contaId)).toBe(0);
    const tipos = (await extrato(m.contaId)).map((x) => x.tipo);
    expect([JSON.stringify([]), JSON.stringify(["ganho", "conta_apagada"])]).toContain(JSON.stringify(tipos));
  });
});
