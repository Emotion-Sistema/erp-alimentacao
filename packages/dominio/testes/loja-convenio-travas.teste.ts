/**
 * A ordem das travas entre a fatura do convênio e a conta do Clube (revisão do PR 752, B1: o revisor mediu 12 impasses 40P01
 * em 25 rodadas), contra PostgreSQL real e só com dados fictícios. A ordem única de todos os caminhos é: a cobrança, o
 * pedido, o estoque, a fatura do convênio e, por último, a conta do Clube. Antes, três caminhos travavam a conta e depois a
 * fatura: o cancelamento do pedido online pago (o estorno dos pontos e depois a fatura desfeita), o "Pagar" com troca de
 * pontos e convênio (os pontos da troca e depois a fatura) e o pedido com troca e convênio que vence (a troca desfeita e
 * depois a fatura). Aqui, cada um ao mesmo tempo que um caminho que trava a fatura e depois a conta (o "Pagar" do resto zero,
 * que quita a conta e grava a marca das boas-vindas; ou o cancelamento já na ordem certa), com o material que serve e o que
 * não serve, com o mesmo ingrediente e com ingredientes diferentes: nenhum 40P01 e nada pela metade.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  cancelarPedidoOnlinePago,
  conferirEstoque,
  contaDaSessao,
  cpfFicticio,
  decidirPedidoDeVinculo,
  encerrarSemPagamento,
  entrarComCodigo,
  entrarNoClube,
  enviadorSimulado,
  ligarContaAoConvenio,
  pagarPedidoOnline,
  pedirCodigoDeEntrada,
  ProvedorPixSimulado,
  conferirPagamentosOnline,
  registrarEntrada,
  revisarPedidoOnline,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarConvenio,
  salvarFicha,
  salvarIngrediente,
  salvarPessoaDoConvenio,
  salvarPremio,
  salvarPresente,
  salvarProduto,
  salvarRegrasDoClube,
  salvarTipoDeProducao,
  tratarAvisoPix,
  VERSAO_DO_ACEITE,
  VERSAO_DO_ACEITE_DO_CLUBE,
  type Ator,
  type ProvedorPix,
  type SituacaoNoProvedor,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, chaveDe, complementoDeTeste, encerrarOsAbertos, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
let outraLoja: Banco;
let app: Banco;
let socio: Ator;
let dono: Ator;
let gerente: Ator;
let pix: ProvedorPixSimulado;
/** Do convênio (categoria A): com o ingrediente 1 e com o ingrediente 2. Fora do convênio (categoria B): ingrediente 3. */
let doConvenio1: number;
let doConvenio2: number;
let pago3: number;
let premio: number;
let categoriaDoConvenio: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${s} ${++n}`;
const REGRAS_DA_LOJA = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS = { ligado: true, descontoPb: 500, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, pontosPorReal: 2, pontosValidadeMeses: 12, horarios: TODO_DIA };
const ENDERECO = { rua: "Rua da Fatura", numero: "9", complemento: "Casa", bairro: "Centro", cidade: "Juiz de Fora", uf: "MG" };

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
  socio = await atorDoCargo(db, "gerente_geral");
  dono = await atorDoCargo(db, "dono");
  gerente = await atorDoCargo(db, "gerente");
  loja = await bancoDaLoja(db);
  outraLoja = await bancoDaLoja(db);
  pix = new ProvedorPixSimulado(db);
  categoriaDoConvenio = (await salvarCategoria(db, socio, { nome: nome("Almoço do convênio") })).id;
  const fora = (await salvarCategoria(db, socio, { nome: nome("Fora do convênio") })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: nome("Chapa fatura"), area: "cozinha" })).id;
  const ingrediente = async () => {
    const id = (await salvarIngrediente(db, socio, { nome: nome("Ingrediente fatura"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, socio, { itens: [{ ingredienteId: id, quantidade: "500000", local: "em_uso", valorCentavos: 1000 }] });
    return id;
  };
  const produto = async (categoriaId: number, ingredienteId: number, precoCentavos: number) => {
    const id = (await salvarProduto(db, socio, { nome: nome("Prato fatura"), categoriaId, precoCentavos, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
    await salvarFicha(db, socio, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId, quantidade: "100" }] } });
    return id;
  };
  const [i1, i2, i3] = [await ingrediente(), await ingrediente(), await ingrediente()];
  doConvenio1 = await produto(categoriaDoConvenio, i1, 2000);
  doConvenio2 = await produto(categoriaDoConvenio, i2, 2000);
  pago3 = await produto(fora, i3, 3000);
  premio = (await salvarPremio(db, socio, { nome: nome("Prêmio fatura"), pontos: 10, produtoId: pago3 })).id;
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: true, porcentoDoLivre: 100, porcentoGeralDoLivre: 100, abertosPorCliente: 5 });
  await salvarRegrasDoClube(db, socio, REGRAS);
  // As boas-vindas ligadas: a quitação do resto zero grava a marca do convênio (trava a conta depois da fatura).
  await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: true, beneficio: "pontos", valor: 5, validadeDias: 30 });
}, 180_000);
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  await encerrarOsAbertos(db, `fatura-${s}`);
  await salvarPresente(db, socio, { tipo: "boas_vindas", ligado: false, beneficio: "pontos", valor: 1, validadeDias: 30 });
  await salvarRegrasDoClube(db, socio, { ...REGRAS, ligado: false, pontosPorReal: 0 });
  await salvarConfigDaLojaOnline(db, socio, { ...REGRAS_DA_LOJA, pagamentoOnline: false, porcentoDoLivre: 50, porcentoGeralDoLivre: 80, abertosPorCliente: 2 });
  await abrirSempre(db);
  for (const b of [loja, outraLoja, app]) await b.destroy();
  await db.destroy();
});

/** Um membro do Clube ligado a um convênio novo (a empresa paga tudo da categoria A, com 20% de desconto). */
async function membroDoConvenio() {
  const email = `fatura.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Fatura ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(loja, r.segredo))!.contaId;
  await entrarNoClube(
    loja,
    r.segredo,
    { cpf: cpfFicticio(), nascimento: "1990-05-10", cep: "36010-010", endereco: { ...ENDERECO, complemento: complementoDeTeste() }, aceites: { clube: VERSAO_DO_ACEITE_DO_CLUBE } },
    { ip: `2001:db8:fa7::${++n}` },
  );
  const cpf = cpfFicticio();
  const regras = {
    empresa: nome("Empresa fatura"),
    cnpj: null,
    contato: null,
    ativo: true,
    vigenciaInicio: "2026-01-01",
    vigenciaFim: null,
    desconto: { tipo: "porcento", porcento: 20 },
    categorias: [categoriaDoConvenio],
    dias: [0, 1, 2, 3, 4, 5, 6],
    horario: null,
    identificacao: "cpf",
    quemPaga: "empresa",
    limite: { periodo: "mes", tipo: "valor", valor: 10_000_000 },
    canais: ["salao", "balcao", "delivery"],
    unidadesOnline: 5,
  };
  const convenioId = (await salvarConvenio(db, dono, { regras })).id;
  await salvarPessoaDoConvenio(db, dono, { convenioId, nome: nome("Pessoa fatura"), cpf });
  await ligarContaAoConvenio(loja, r.segredo, { cpf });
  const vinculo = (await sql<{ id: number; codigo: string }>`SELECT id, codigo FROM cliente_convenio_pedido WHERE conta_id = ${contaId} AND pessoa_id IS NOT NULL`.execute(db)).rows[0]!;
  await decidirPedidoDeVinculo(db, dono, { pedidoId: vinculo.id, aprovar: true, codigo: vinculo.codigo });
  return { segredo: r.segredo, contaId, convenioId };
}
type Conta = Awaited<ReturnType<typeof membroDoConvenio>>;

/** O "Pagar" pela loja: os itens e os prêmios; devolve o pedido e, se houver cobrança online, o aviso do Pix pago. */
async function pagar(c: Conta, itens: { produtoId: number; quantidade: number }[], premios: number[] = [], banco: Banco = loja, provedor: ProvedorPix = pix) {
  const chave = chaveDe(`fatura-${s}`);
  const extra = premios.length ? { premios: premios.map((premioId) => ({ premioId })) } : {};
  const rev = await revisarPedidoOnline(banco, { chave, receber: "retirada", itens, ...extra }, { contaId: c.contaId, pagamentoNoAmbiente: true });
  await pagarPedidoOnline(
    banco,
    { chave, receber: "retirada", itens, forma: "pix", totalVistoCentavos: rev.totalCentavos, aPagarVistoCentavos: rev.aPagarCentavos, ...extra, ...(premios.length ? { pontosVistos: rev.resgatePontos } : {}) },
    { contaId: c.contaId, segredoDaConta: c.segredo },
    provedor,
    null,
  );
  const o = (
    await sql<{ id: number; pedido_id: number; txid: string | null; pagamento_id: number | null }>`
      SELECT o.id, o.pedido_id, lp.txid, lp.id AS pagamento_id FROM loja_pedido o LEFT JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id
      WHERE o.chave = loja_chave_resumo(${chave})`.execute(db)
  ).rows[0]!;
  return { ...o, rev };
}
const confirmar = async (txid: string) => expect((await tratarAvisoPix(app, pix, (await pix.pagar(txid)).aviso)).resultados).toEqual(["pago"]);
/** Um pedido com a parte da empresa na fatura E com pontos (a parte da pessoa, paga online e confirmada). */
async function pagoComFaturaEPontos(c: Conta, doConvenio: number) {
  const p = await pagar(c, [
    { produtoId: doConvenio, quantidade: 1 },
    { produtoId: pago3, quantidade: 1 },
  ]);
  await confirmar(p.txid!);
  const fatura = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE pedido_id = ${p.pedido_id} AND forma = 'fatura_empresa'`.execute(db)).rows[0]!.n;
  const ganho = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ponto_movimento WHERE loja_pedido_id = ${p.id} AND tipo = 'ganho'`.execute(db)).rows[0]!.n;
  expect({ fatura, ganho }).toEqual({ fatura: 1, ganho: 1 });
  return p;
}
const cancelar = (pedidoId: number, materialServe: boolean) =>
  cancelarPedidoOnlinePago(app, gerente, { pedidoId, motivo: "Cliente desistiu pelo telefone", materialServe, chave: `cancelar-${randomUUID()}` }, { pix, cartao: null });
/** O que o cancelamento tem de deixar: o pedido cancelado, cada lote de pontos estornado e a fatura desfeita (uma vez cada). */
async function canceladoPorInteiro(p: { id: number; pedido_id: number }) {
  const r = (
    await sql<{ fim: string | null; estornos: number; lotes: number; faturas: number; faturasEstornadas: number }>`
      SELECT (SELECT situacao FROM pedido_fim WHERE pedido_id = ${p.pedido_id}) AS fim,
        (SELECT count(*)::int FROM clube_ponto_movimento WHERE loja_pedido_id = ${p.id} AND tipo = 'estorno') AS estornos,
        (SELECT count(*)::int FROM clube_ponto_movimento WHERE loja_pedido_id = ${p.id} AND (tipo = 'ganho' OR (tipo = 'presente' AND presente = 'boas_vindas'))) AS lotes,
        (SELECT count(*)::int FROM pedido_pagamento WHERE pedido_id = ${p.pedido_id} AND forma = 'fatura_empresa') AS faturas,
        (SELECT count(*)::int FROM pedido_pagamento g JOIN pedido_pagamento_estorno e ON e.pagamento_id = g.id WHERE g.pedido_id = ${p.pedido_id} AND g.forma = 'fatura_empresa') AS "faturasEstornadas"`.execute(db)
  ).rows[0]!;
  // Um estorno por lote do pedido (o ganho e, se foi o primeiro, o presente de boas-vindas), uma fatura desfeita.
  expect(r).toMatchObject({ fim: "cancelado", estornos: r.lotes, faturas: 1, faturasEstornadas: 1 });
  expect(r.lotes).toBeGreaterThanOrEqual(1);
}
/**
 * Uma pausa forçada no banco (só neste banco de teste): um gatilho AFTER INSERT na `tabela` que dorme meio segundo quando a
 * `condicao` (SQL sobre NEW) vale. Fica entre a trava da conta e a da fatura na ordem antiga: assim a disputa acontece sempre,
 * em vez de depender da sorte da hora. Devolve como esperar a pausa começar.
 */
async function comPausa<T>(tabela: string, condicao: string, fn: (pausado: () => Promise<void>) => Promise<T>): Promise<T> {
  await sql.raw(`CREATE OR REPLACE FUNCTION teste_pausa_das_travas() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF ${condicao} THEN PERFORM pg_sleep(0.5); END IF; RETURN NULL; END $$`).execute(db);
  await sql.raw(`CREATE TRIGGER a_teste_pausa_das_travas AFTER INSERT ON ${tabela} FOR EACH ROW EXECUTE FUNCTION teste_pausa_das_travas()`).execute(db);
  const pausado = async () => {
    for (let i = 0; i < 400; i++) {
      const n = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event = 'PgSleep' AND datname = current_database() AND pid <> pg_backend_pid()`.execute(db)).rows[0]!.n;
      if (n > 0) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error("a pausa não começou");
  };
  try {
    return await fn(pausado);
  } finally {
    await sql.raw(`DROP TRIGGER a_teste_pausa_das_travas ON ${tabela}`).execute(db);
    await sql`DROP FUNCTION teste_pausa_das_travas()`.execute(db);
  }
}
/** Começa a primeira operação, espera a pausa dela e começa a segunda; conta os impasses (40P01); outro erro sobe. */
async function emSeguida(primeira: () => Promise<unknown>, segunda: () => Promise<unknown>, pausado: () => Promise<void>) {
  const a = primeira();
  a.catch(() => undefined);
  await pausado();
  const res = await Promise.allSettled([a, segunda()]);
  const erros = res.flatMap((r) => (r.status === "rejected" ? [r.reason as { code?: string; message: string }] : []));
  for (const e of erros) if (e.code !== "40P01") throw e;
  return { impasse: erros.length > 0, res };
}
/** As variações: o material que serve e o que não serve; o mesmo ingrediente e ingredientes diferentes. */
const VARIACOES = [
  { materialServe: false, mesmo: true },
  { materialServe: false, mesmo: false },
  { materialServe: true, mesmo: true },
  { materialServe: true, mesmo: false },
] as const;
const RODADAS = 4;

describe("a fatura do convênio antes da conta do Clube, em todos os caminhos (revisão do PR 752, B1)", () => {
  it("o cancelamento de um pedido com fatura e pontos e o \"Pagar\" do resto zero da mesma conta, juntos: nenhum impasse", { timeout: 900_000 }, async () => {
    const impasses: string[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const v = VARIACOES[rodada % VARIACOES.length]!;
      const c = await membroDoConvenio();
      const x = await pagoComFaturaEPontos(c, doConvenio1);
      let y: Awaited<ReturnType<typeof pagar>> | null = null;
      // A pausa no cancelamento, no fim (a conta já travada pelo estorno dos pontos; a fatura ainda não, na ordem antiga).
      const r = await comPausa("pedido_fim", `NEW.pedido_id = ${x.pedido_id}`, (pausado) =>
        emSeguida(
          () => cancelar(x.pedido_id, v.materialServe),
          async () => (y = await pagar(c, [{ produtoId: v.mesmo ? doConvenio1 : doConvenio2, quantidade: 1 }])),
          pausado,
        ),
      );
      if (r.impasse) {
        impasses.push(`rodada ${rodada} (${JSON.stringify(v)})`);
        continue;
      }
      await canceladoPorInteiro(x);
      // O resto zero: pago inteiro na fatura, quitado, sem cobrança online, com a marca do convênio das boas-vindas.
      expect(y!.pagamento_id).toBeNull();
      expect((await sql<{ m: string }>`SELECT motivo AS m FROM clube_boas_vindas_adiada WHERE loja_pedido_id = ${y!.id}`.execute(db)).rows).toEqual([{ m: "convenio" }]);
    }
    expect(impasses).toEqual([]);
  });

  it("o \"Pagar\" com troca de pontos e convênio e o cancelamento de outro pedido com fatura e pontos da mesma conta, juntos: nenhum impasse", { timeout: 900_000 }, async () => {
    const impasses: string[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const v = VARIACOES[rodada % VARIACOES.length]!;
      const c = await membroDoConvenio();
      // Pontos para a troca (dois pedidos pagos) e o pedido que vai ser cancelado.
      await pagoComFaturaEPontos(c, doConvenio1);
      const x = await pagoComFaturaEPontos(c, doConvenio1);
      let z: Awaited<ReturnType<typeof pagar>> | null = null;
      // A pausa no "Pagar" com a troca, logo depois do pedido gravado (a conta travada pela troca; a fatura ainda não, na
      // ordem antiga). O cancelamento começa durante a pausa.
      const r = await comPausa("loja_pedido_contato", `EXISTS (SELECT 1 FROM loja_pedido o WHERE o.id = NEW.loja_pedido_id AND o.conta_id = ${c.contaId} AND o.resgate_pontos > 0)`, (pausado) =>
        emSeguida(
          async () =>
            (z = await pagar(
              c,
              [
                { produtoId: v.mesmo ? doConvenio1 : doConvenio2, quantidade: 1 },
                { produtoId: pago3, quantidade: 1 },
              ],
              [premio],
              outraLoja,
            )),
          () => cancelar(x.pedido_id, v.materialServe),
          pausado,
        ),
      );
      if (r.impasse) {
        impasses.push(`rodada ${rodada} (${JSON.stringify(v)})`);
        continue;
      }
      await canceladoPorInteiro(x);
      // A troca: os pontos saíram uma vez; a parte da empresa na fatura uma vez.
      const t = (
        await sql<{ resgates: number; faturas: number }>`SELECT (SELECT count(*)::int FROM clube_ponto_movimento WHERE loja_pedido_id = ${z!.id} AND tipo = 'resgate') AS resgates,
          (SELECT count(*)::int FROM pedido_pagamento WHERE pedido_id = ${z!.pedido_id} AND forma = 'fatura_empresa') AS faturas`.execute(db)
      ).rows[0]!;
      expect(t).toEqual({ resgates: 1, faturas: 1 });
      await encerrarSemPagamento(db, z!.pagamento_id!, "expirado");
    }
    expect(impasses).toEqual([]);
  });

  it("o pedido com troca e convênio que vence (a troca desfeita e a fatura desfeita) e o cancelamento de outro pedido da mesma conta, juntos: nenhum impasse", { timeout: 900_000 }, async () => {
    const impasses: string[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const v = VARIACOES[rodada % VARIACOES.length]!;
      const c = await membroDoConvenio();
      await pagoComFaturaEPontos(c, doConvenio1);
      const x = await pagoComFaturaEPontos(c, doConvenio1);
      const w = await pagar(
        c,
        [
          { produtoId: v.mesmo ? doConvenio1 : doConvenio2, quantidade: 1 },
          { produtoId: pago3, quantidade: 1 },
        ],
        [premio],
      );
      // A pausa no vencimento, ao soltar a reserva (a conta travada pela troca desfeita; a fatura ainda não, na ordem antiga).
      const r = await comPausa(
        "estoque_reserva_fim",
        `EXISTS (SELECT 1 FROM estoque_reserva er JOIN pedido_rodada d ON d.id = er.rodada_id WHERE er.id = NEW.reserva_id AND d.pedido_id = ${w.pedido_id})`,
        (pausado) => emSeguida(() => encerrarSemPagamento(app, w.pagamento_id!, "expirado"), () => cancelar(x.pedido_id, v.materialServe), pausado),
      );
      if (r.impasse) {
        impasses.push(`rodada ${rodada} (${JSON.stringify(v)})`);
        continue;
      }
      await canceladoPorInteiro(x);
      // O pedido vencido: a troca desfeita (os pontos voltam) e a fatura desfeita, uma vez cada.
      const t = (
        await sql<{ desfeitos: number; faturasEstornadas: number }>`SELECT (SELECT count(*)::int FROM clube_ponto_movimento WHERE loja_pedido_id = ${w.id} AND tipo = 'resgate_desfeito') AS desfeitos,
          (SELECT count(*)::int FROM pedido_pagamento g JOIN pedido_pagamento_estorno e ON e.pagamento_id = g.id WHERE g.pedido_id = ${w.pedido_id} AND g.forma = 'fatura_empresa') AS "faturasEstornadas"`.execute(db)
      ).rows[0]!;
      expect(t).toEqual({ desfeitos: 1, faturasEstornadas: 1 });
    }
    expect(impasses).toEqual([]);
  });

  // ---- L1 da revisão 2 do PR 752: as duas travas novas que estavam sem teste (a conferência que desiste e o "a devolver").

  /** Um Pix só deste caminho (outro nome: a conferência do worker só olha os pagamentos dele) que responde "paga" com dados inválidos. */
  let provedores = 0;
  function pixQueResponde(consultar: (txid: string) => Promise<SituacaoNoProvedor | null>): ProvedorPix {
    return {
      nome: `travas_${s}_${++provedores}`,
      simulacao: true,
      criarCobranca: (e) => pix.criarCobranca(e),
      consultarCobranca: consultar,
      conferirAviso: (a) => pix.conferirAviso(a),
      devolver: (e) => pix.devolver(e),
      consultarDevolucao: (c) => pix.consultarDevolucao(c),
    };
  }
  const pagaInvalida = (txid: string): SituacaoNoProvedor => ({ situacao: "paga", pagamento: { idPagamento: `RUIM${randomUUID().slice(0, 8)}`, txid, valorCentavos: 0, pagoEm: new Date() } });
  /** O pedido vencido ou desistido com troca e convênio: a troca desfeita e a fatura desfeita, uma vez cada. */
  async function trocaEFaturaDesfeitas(w: { id: number; pedido_id: number }) {
    const t = (
      await sql<{ desfeitos: number; faturasEstornadas: number }>`SELECT (SELECT count(*)::int FROM clube_ponto_movimento WHERE loja_pedido_id = ${w.id} AND tipo = 'resgate_desfeito') AS desfeitos,
        (SELECT count(*)::int FROM pedido_pagamento g JOIN pedido_pagamento_estorno e ON e.pagamento_id = g.id WHERE g.pedido_id = ${w.pedido_id} AND g.forma = 'fatura_empresa') AS "faturasEstornadas"`.execute(db)
    ).rows[0]!;
    expect(t).toEqual({ desfeitos: 1, faturasEstornadas: 1 });
  }

  it("L1: a conferência do worker que desiste de um pedido com troca e convênio e o cancelamento de outro pedido da mesma conta, juntos: nenhum impasse", { timeout: 900_000 }, async () => {
    const impasses: string[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const v = VARIACOES[rodada % VARIACOES.length]!;
      const c = await membroDoConvenio();
      await pagoComFaturaEPontos(c, doConvenio1);
      const x = await pagoComFaturaEPontos(c, doConvenio1);
      let ruim = "";
      const prov = pixQueResponde(async (txid) => (txid === ruim ? pagaInvalida(txid) : { situacao: "ativa" }));
      const w = await pagar(
        c,
        [
          { produtoId: v.mesmo ? doConvenio1 : doConvenio2, quantidade: 1 },
          { produtoId: pago3, quantidade: 1 },
        ],
        [premio],
        loja,
        prov,
      );
      ruim = w.txid!;
      // A pausa ao soltar a reserva do pedido desistido (a conta travada pela troca desfeita; a fatura ainda não, na ordem antiga).
      const e = vi.spyOn(console, "error").mockImplementation(() => undefined);
      let r: Awaited<ReturnType<typeof emSeguida>>;
      try {
        r = await comPausa(
          "estoque_reserva_fim",
          `EXISTS (SELECT 1 FROM estoque_reserva er JOIN pedido_rodada d ON d.id = er.rodada_id WHERE er.id = NEW.reserva_id AND d.pedido_id = ${w.pedido_id})`,
          (pausado) =>
            emSeguida(
              () => conferirPagamentosOnline(db, prov, { errosAteDesistir: 1, conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000, contagemMinimaSegundos: -1 } }),
              () => cancelar(x.pedido_id, v.materialServe),
              pausado,
            ),
        );
      } finally {
        e.mockRestore();
      }
      if (r.impasse) {
        impasses.push(`rodada ${rodada} (${JSON.stringify(v)})`);
        continue;
      }
      await canceladoPorInteiro(x);
      expect((await sql<{ e: string; m: string }>`SELECT estado AS e, motivo AS m FROM loja_pagamento WHERE id = ${w.pagamento_id}`.execute(db)).rows[0]).toEqual({ e: "falhou", m: "sem_confirmacao" });
      await trocaEFaturaDesfeitas(w);
    }
    expect(impasses).toEqual([]);
  });

  it("L1: o pagamento que chega depois do prazo (\"a devolver\") de um pedido com troca e convênio e o cancelamento de outro pedido da mesma conta, juntos: nenhum impasse", { timeout: 900_000 }, async () => {
    const impasses: string[] = [];
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const v = VARIACOES[rodada % VARIACOES.length]!;
      const c = await membroDoConvenio();
      await pagoComFaturaEPontos(c, doConvenio1);
      const x = await pagoComFaturaEPontos(c, doConvenio1);
      const w = await pagar(
        c,
        [
          { produtoId: v.mesmo ? doConvenio1 : doConvenio2, quantidade: 1 },
          { produtoId: pago3, quantidade: 1 },
        ],
        [premio],
      );
      // A cobrança venceu (só neste banco de teste, sem os gatilhos) e o Pix chega depois: o dinheiro vai para a devolução.
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE loja_pagamento SET expira_em = clock_timestamp() - interval '1 minute' WHERE id = ${w.pagamento_id}`.execute(trx);
      });
      const aviso = (await pix.pagar(w.txid!)).aviso;
      let resultado: string[] = [];
      const r = await comPausa(
        "estoque_reserva_fim",
        `EXISTS (SELECT 1 FROM estoque_reserva er JOIN pedido_rodada d ON d.id = er.rodada_id WHERE er.id = NEW.reserva_id AND d.pedido_id = ${w.pedido_id})`,
        (pausado) =>
          emSeguida(
            async () => (resultado = (await tratarAvisoPix(app, pix, aviso)).resultados),
            () => cancelar(x.pedido_id, v.materialServe),
            pausado,
          ),
      );
      if (r.impasse) {
        impasses.push(`rodada ${rodada} (${JSON.stringify(v)})`);
        continue;
      }
      expect(resultado).toEqual(["cobranca_expirada"]);
      await canceladoPorInteiro(x);
      expect((await sql<{ e: string }>`SELECT estado AS e FROM loja_pagamento WHERE id = ${w.pagamento_id}`.execute(db)).rows[0]).toEqual({ e: "estorno_pendente" });
      await trocaEFaturaDesfeitas(w);
    }
    expect(impasses).toEqual([]);
  });
});
