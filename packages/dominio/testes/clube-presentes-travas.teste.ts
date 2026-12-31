/**
 * Os presentes do worker, uma conta por transação (migração 0210; revisão do PR 752, L2), contra PostgreSQL real e só com
 * dados fictícios. Antes, a função `clube_presentes_dar` dava o "sentimos sua falta" a até 500 contas NUMA transação, e cada
 * conta ficava travada até o fim da volta: o cancelamento de um pedido de uma dessas contas, que trava primeiro os itens do
 * estoque (a ordem única: a cobrança, o pedido, o estoque, a fatura do convênio e, por último, a conta do Clube), esperava a
 * volta inteira com o ingrediente preso. Aqui: a mesma disputa com a rotina antiga e com a nova (o worker, uma conta por
 * transação), com uma pausa forçada no banco em cada presente (para a volta durar o bastante para medir): nenhum 40P01, tudo
 * uma vez só, e o tempo que o cancelamento (com o ingrediente travado) espera, antes e depois.
 *   ERP_MEDIR_PRESENTES_ARQUIVO=/caminho/medida.jsonl: grava as duas medidas (uma linha JSON).
 */
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  cancelarPedidoOnlinePago,
  conferirEstoque,
  contaDaSessao,
  cpfFicticio,
  darPresentesDoClube,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  registrarEntrada,
  revisarPedidoOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarIngrediente,
  salvarPresente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  tratarAvisoPix,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, chaveDe, complementoDeTeste, encerrarOsAbertos, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let app: Banco;
let worker: Banco;
let socio: Ator;
let gerente: Ator;
let pix: ProvedorPixSimulado;
let prato: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 2, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua dos Presentes", numero: "3", complemento: "Casa", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };
const PRESENTE = { tipo: "sentimos_falta", ligado: true, beneficio: "pontos", valor: 7, validadeDias: 10, diasSemPedir: 20 };
/** Contas que podem receber o presente em cada volta medida (a do cancelamento é a primeira). */
const CONTAS = 8;
/** A pausa forçada em cada presente gravado (só neste banco de teste). */
const PAUSA_S = 0.2;

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, 4);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  loja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  const cat = (await salvarCategoria(db, socio, { nome: nome("Presentes") })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: nome("Chapa presentes"), area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne presentes"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "500000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato presentes"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarRegrasDoClube(db, socio, REGRAS);
  await salvarPresente(db, socio, PRESENTE);
}, 180_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `presentes-${s}`);
  await salvarPresente(db, socio, { ...PRESENTE, ligado: false, valor: 1, validadeDias: 30, diasSemPedir: 30 });
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  for (const b of [loja, app, worker]) await b.destroy();
  await db.destroy();
});

async function membro() {
  const email = `presentes.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Presentes ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(loja, r.segredo))!.contaId;
  await entrarNoClube(
    loja,
    r.segredo,
    { cpf: cpfFicticio(), nascimento: "1990-05-10", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } },
    { ip: `2001:db8:9e5::${++n}` },
  );
  return { segredo: r.segredo, contaId };
}
/** O pedido pago e confirmado (com o ganho dos pontos). */
async function pagoEConfirmado(c: { segredo: string; contaId: number }) {
  const itens = [{ produtoId: prato, quantidade: 1 }];
  const chave = chaveDe(`presentes-${s}`);
  const rev = await revisarPedidoOnline(loja, { chave, receber: "retirada", itens }, { contaId: c.contaId, pagamentoNoAmbiente: true });
  await pagarPedidoOnline(loja, { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: c.contaId, segredoDaConta: c.segredo }, pix, null);
  const o = (await sql<{ id: number; pedido_id: number; txid: string }>`SELECT o.id, o.pedido_id, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
    WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!;
  expect((await tratarAvisoPix(app, pix, (await pix.pagar(o.txid)).aviso)).resultados).toEqual(["pago"]);
  return o;
}
/** Só neste banco de teste, sem os gatilhos: a entrada no Clube e os pedidos da conta ficam 40 dias no passado. */
const envelhecer = (contas: number[]) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE clube_membro SET entrou_em = entrou_em - interval '40 days' WHERE conta_id = ANY(${contas}::int[])`.execute(trx);
    await sql`UPDATE loja_pedido SET criado_em = criado_em - interval '40 days' WHERE conta_id = ANY(${contas}::int[])`.execute(trx);
  });
const presentesDe = async (conta: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ponto_movimento WHERE conta_id = ${conta} AND tipo = 'presente' AND presente = 'sentimos_falta'`.execute(db)).rows[0]!.n;

/**
 * Uma volta medida: a conta do cancelamento (a primeira das contas deste teste, na ordem das contas) e outras `CONTAS - 1`,
 * todas sem pedido há 40 dias; a pausa só no presente destas contas (as que outros arquivos deixaram esperando o presente, de
 * número menor, passam antes e sem pausa); a volta começa, e quando o primeiro presente pausado (o da conta do cancelamento)
 * está gravado, o cancelamento começa. Devolve quanto tempo o cancelamento levou (com o ingrediente travado desde o começo).
 */
async function voltaMedida(dar: () => Promise<unknown>): Promise<number> {
  const primeira = await membro();
  const x = await pagoEConfirmado(primeira);
  const outras: number[] = [];
  for (let i = 1; i < CONTAS; i++) outras.push((await membro()).contaId);
  await envelhecer([primeira.contaId, ...outras]);
  await sql.raw(`CREATE OR REPLACE FUNCTION teste_pausa_dos_presentes() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.tipo = 'presente' AND NEW.presente = 'sentimos_falta' AND NEW.conta_id = ANY('{${[primeira.contaId, ...outras].join(",")}}'::int[]) THEN
      PERFORM pg_sleep(${PAUSA_S}); END IF; RETURN NULL; END $$`).execute(db);
  await sql`CREATE TRIGGER a_teste_pausa_dos_presentes AFTER INSERT ON clube_ponto_movimento FOR EACH ROW EXECUTE FUNCTION teste_pausa_dos_presentes()`.execute(db);
  try {
    const volta = dar();
    volta.catch(() => undefined);
    // O primeiro presente pausado (o da conta do cancelamento, a de número menor deste teste) e a trava dela tomada.
    for (let i = 0; i < 500; i++) {
      if ((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database() AND pid <> pg_backend_pid()`.execute(db)).rows[0]!.n > 0) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    const t0 = performance.now();
    await cancelarPedidoOnlinePago(app, gerente, { pedidoId: x.pedido_id, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `cancelar-${randomUUID()}` }, { pix, cartao: null });
    const espera = (performance.now() - t0) / 1000;
    await volta;
    // Tudo uma vez só: um presente por conta (também a do cancelamento) e o cancelamento por inteiro (o ganho estornado).
    for (const conta of [primeira.contaId, ...outras]) expect(await presentesDe(conta), `conta ${conta}`).toBe(1);
    expect((await sql<{ s: string }>`SELECT situacao AS s FROM pedido_fim WHERE pedido_id = ${x.pedido_id}`.execute(db)).rows).toEqual([{ s: "cancelado" }]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ponto_movimento WHERE loja_pedido_id = ${x.id} AND tipo = 'estorno'`.execute(db)).rows[0]!.n).toBe(1);
    return espera;
  } finally {
    await sql`DROP TRIGGER a_teste_pausa_dos_presentes ON clube_ponto_movimento`.execute(db);
    await sql`DROP FUNCTION teste_pausa_dos_presentes()`.execute(db);
  }
}

describe("os presentes do worker e um cancelamento da mesma conta ao mesmo tempo (revisão do PR 752, L2)", () => {
  it("sem impasse e tudo uma vez só; o cancelamento (com o ingrediente travado) espera um presente só, não a volta inteira", { timeout: 300_000 }, async () => {
    // Antes: a rotina antiga, todas as contas numa transação só. Pelo dono do banco: desde a Segurança S11 o worker não executa
    // mais a função antiga (ele só usa a de uma conta por vez); a trava que ela segura é a mesma.
    const antes = await voltaMedida(() => sql`SELECT clube_presentes_dar(500)`.execute(db));
    // Depois: o worker, uma conta por transação.
    const depois = await voltaMedida(() => darPresentesDoClube(worker));
    if (process.env.ERP_MEDIR_PRESENTES_ARQUIVO)
      appendFileSync(process.env.ERP_MEDIR_PRESENTES_ARQUIVO, `${JSON.stringify({ contas: CONTAS, pausaPorPresenteS: PAUSA_S, antesS: Number(antes.toFixed(3)), depoisS: Number(depois.toFixed(3)) })}\n`);
    // Antes, o cancelamento esperava quase a volta inteira (as contas seguintes, cada uma com a pausa); depois, no máximo o
    // presente da própria conta.
    expect(antes).toBeGreaterThan((CONTAS - 2) * PAUSA_S);
    expect(depois).toBeLessThan(antes / 2);
  });
});
