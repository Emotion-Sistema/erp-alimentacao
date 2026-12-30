/**
 * A ordem das travas no cancelamento do pedido online pago (revisão do PR 737: impasse 40P01 medido pelo revisor, 4 em 12
 * rodadas com três operações ao mesmo tempo), contra PostgreSQL real e só com dados fictícios.
 * A ordem de todos os caminhos é: a cobrança online, o pedido, os itens do estoque, a fatura do convênio e, por último, a
 * conta do Clube (os pontos e os presentes; a fatura tem o próprio teste, loja-convenio-travas.teste.ts). A confirmação do pagamento já faz assim (a baixa no envio, os pontos no fim da transação); o
 * cancelamento travava a conta (o estorno dos pontos, no gatilho do cancelamento gravado) ANTES do estoque (a devolução do
 * material), e as duas se esperavam. Aqui: o cancelamento de um pedido pago de um membro e a confirmação de dois outros
 * pedidos da mesma conta, com o mesmo ingrediente, ao mesmo tempo, 12 rodadas: nenhum 40P01 e tudo uma vez só (o estorno dos
 * pontos do cancelado, um ganho e uma baixa de cada confirmado, o material de volta; a conferência do estoque fecha).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  cancelarPedidoOnlinePago,
  conferirEstoque,
  contaDaSessao,
  cpfFicticio,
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
let outroApp: Banco;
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
const ENDERECO = { rua: "Rua das Travas", numero: "7", complemento: "Casa", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };

/** A gestão (`erp_app`), com as permissões da implantação. */
function bancoDoApp(): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_app");
  return criarBanco(u.href, 4);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoApp();
  outroApp = bancoDoApp();
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  loja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  const cat = (await salvarCategoria(db, socio, { nome: nome("Travas") })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: nome("Chapa travas"), area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: nome("Carne travas"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "500000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: nome("Prato travas"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  await salvarRegrasDoClube(db, socio, REGRAS);
}, 120_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `travas-${s}`);
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80 });
  await abrirSempre(db);
  for (const b of [loja, app, outroApp]) await b.destroy();
  await db.destroy();
});

/** Uma conta nova no Clube (dados fictícios; um IP de documentação por conta: o limite de entradas por IP é do banco). */
async function membro() {
  const email = `travas.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Travas ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(loja, r.segredo))!.contaId;
  await entrarNoClube(
    loja,
    r.segredo,
    { cpf: cpfFicticio(), nascimento: "1990-05-10", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } },
    { ip: `2001:db8:7a5::${++n}` },
  );
  return { segredo: r.segredo, contaId };
}
type Conta = Awaited<ReturnType<typeof membro>>;
/** O "Pagar" pela loja (sem confirmar): o pedido, a cobrança e o aviso do Pix pago (ainda não tratado). */
async function pagar(c: Conta) {
  const itens = [{ produtoId: prato, quantidade: 2 }];
  const chave = chaveDe(`travas-${s}`);
  const rev = await revisarPedidoOnline(loja, { chave, receber: "retirada", itens }, { contaId: c.contaId, pagamentoNoAmbiente: true });
  await pagarPedidoOnline(loja, { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos }, { contaId: c.contaId, segredoDaConta: c.segredo }, pix, null);
  const o = (
    await sql<{ id: number; pedido_id: number; txid: string }>`SELECT o.id, o.pedido_id, lp.txid FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  return { ...o, aviso: (await pix.pagar(o.txid)).aviso };
}
const confirmar = (banco: Banco, aviso: Awaited<ReturnType<typeof pagar>>["aviso"]) => tratarAvisoPix(banco, pix, aviso);
const cancelar = (pedidoId: number) =>
  cancelarPedidoOnlinePago(app, gerente, { pedidoId, motivo: "Cliente desistiu pelo telefone", materialServe: true, chave: `cancelar-${randomUUID()}` }, { pix, cartao: null });
const movimentosDo = async (lojaPedidoId: number) =>
  (await sql<{ tipo: string; pontos: number }>`SELECT tipo, pontos FROM clube_ponto_movimento WHERE loja_pedido_id = ${lojaPedidoId} AND tipo IN ('ganho', 'estorno') ORDER BY id`.execute(db)).rows;
const baixasDo = async (pedidoId: number) =>
  (await sql<{ n: number }>`SELECT count(DISTINCT movimento_id)::int AS n FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND movimento_id IS NOT NULL`.execute(db)).rows[0]!.n;

describe("cancelamento do pedido online pago e confirmações da mesma conta ao mesmo tempo: a mesma ordem das travas", () => {
  it("12 rodadas: cancelar um pedido pago e confirmar outros dois, juntos: nenhum impasse (40P01) e tudo uma vez só", { timeout: 600_000 }, async () => {
    const impasses: string[] = [];
    for (let rodada = 0; rodada < 12; rodada++) {
      const c = await membro();
      // O pedido A, pago e confirmado (com o ganho dos pontos); B e C pagos no Pix, com o aviso ainda não tratado.
      const a = await pagar(c);
      expect((await confirmar(app, a.aviso)).resultados).toEqual(["pago"]);
      const b = await pagar(c);
      const d = await pagar(c);
      const res = await Promise.allSettled([cancelar(a.pedido_id), confirmar(app, b.aviso), confirmar(outroApp, d.aviso)]);
      const erros = res.flatMap((r) => (r.status === "rejected" ? [r.reason as { code?: string; message: string }] : []));
      for (const e of erros) if (e.code !== "40P01") throw e;
      if (erros.length) {
        // A ordem errada: o PostgreSQL desfaz uma das três (o impasse). Anota e segue para a próxima rodada.
        impasses.push(`rodada ${rodada}: ${erros.length} impasse(s)`);
        continue;
      }
      // A: o ganho e o estorno (uma vez cada); B e C: um ganho e uma baixa cada; A cancelado.
      const ganhoA = (await movimentosDo(a.id))[0]!.pontos;
      expect(await movimentosDo(a.id)).toEqual([
        { tipo: "ganho", pontos: ganhoA },
        { tipo: "estorno", pontos: -ganhoA },
      ]);
      for (const x of [b, d]) {
        expect(await movimentosDo(x.id)).toEqual([{ tipo: "ganho", pontos: ganhoA }]);
        expect(await baixasDo(x.pedido_id)).toBe(1);
      }
      expect((await sql<{ s: string }>`SELECT situacao AS s FROM pedido_fim WHERE pedido_id = ${a.pedido_id}`.execute(db)).rows).toEqual([{ s: "cancelado" }]);
    }
    expect(impasses).toEqual([]);
  });
});
