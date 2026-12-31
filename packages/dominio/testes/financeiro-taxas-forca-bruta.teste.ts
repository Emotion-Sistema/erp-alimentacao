/**
 * As três cópias da regra "qual taxa vale para uma venda" conferidas por força bruta (revisão do PR 785, L1; E30 PR 12), contra
 * PostgreSQL real, num banco só deste arquivo, com a gestão e o worker nos papéis de verdade e só dados e taxas FICTÍCIOS.
 *
 * A regra mora em três lugares que precisam concordar:
 * - a conta completa, no banco: `fin_taxa_do_dia` (a taxa que vale no dia da venda);
 * - a conferência barata do worker e da leitura: `taxaNovaGanha` (financeiro-valores-a-receber.ts);
 * - a conferência barata do banco: `fin_recebivel_pendentes` (0229).
 * Com uma semente fixa, o teste sorteia 30 mudanças no cadastro (regra, "vale a partir de", taxa e prazo; cadastrar ou mudar) e,
 * depois de cada uma, compara venda por venda: a conferência barata diz "mudou" exatamente quando a conta completa dá outra
 * taxa do que a usada no previsto; e o banco conta o mesmo tanto de pendentes. Às vezes o worker roda no meio (as duas
 * situações: tudo em dia e mudanças acumuladas). No fim, tudo em dia e cada taxa igual à conta do TypeScript (`taxaDoValor`).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  cadastrarTaxa,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  enviarRodada,
  fecharCaixa,
  lancarFechamentosConferidos,
  lancarItem,
  lancarPagamentosSemCaixa,
  lancarValoresAReceber,
  milesimosDoTexto,
  mudarTaxa,
  receberPagamento,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  taxaDoValor,
  taxaNoCampo,
  taxaNovaGanha,
  valoresAReceber,
  verTaxas,
  type Ator,
  type TaxaCadastrada,
} from "../src/index";
import { abrirBancoSoDoTeste, abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, recontarEnvelopesDoCaixa } from "./apoio";

const SEMENTE = 20261231;
const RODADAS = 30;

let compartilhado: Banco;
let iso: Awaited<ReturnType<typeof abrirBancoSoDoTeste>>;
let db: Banco;
let worker: Banco;
let app: Banco;
let socio: Ator;
let gerente: Ator;
let atendente: Ator;
let unidade: number;
let fuso: string;
let prato: number;
let hoje: string;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `forca-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const maisDias = (dia: string, k: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);

/** Números sorteados sempre na mesma ordem (mulberry32 com a semente fixa): a falha se repete igual. */
function sorteador(semente: number) {
  let s = semente >>> 0;
  const proximo = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { proximo, inteiro: (min: number, max: number) => min + Math.floor(proximo() * (max - min + 1)), um: <T>(lista: readonly T[]) => lista[Math.floor(proximo() * lista.length)]! };
}

beforeAll(async () => {
  compartilhado = bancoDeTeste();
  iso = await abrirBancoSoDoTeste(compartilhado, "forcabruta");
  db = iso.isolado;
  await abrirSempre(db);
  worker = await bancoDoPapel(db, "erp_worker", iso.url);
  app = await bancoDoPapel(db, "erp_app", iso.url);
  socio = await atorDoCargo(db, "gerente_geral");
  gerente = await atorDoCargo(db, "gerente");
  atendente = await atorDoCargo(db, "atendente");
  unidade = socio.unidadeId!;
  fuso = (await sql<{ f: string }>`SELECT fuso_horario AS f FROM unidade WHERE id = ${unidade}`.execute(db)).rows[0]!.f;
  hoje = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE ${fuso})::date, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
  const cat = (await salvarCategoria(db, socio, { nome: `Força ${sufixo}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa força ${sufixo}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: `Carne força ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: `Burger força ${sufixo}`, categoriaId: cat, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
}, 120_000);
afterAll(async () => {
  await app?.destroy();
  await worker?.destroy();
  await iso?.fechar();
  await compartilhado?.destroy();
});

/** Vendas no cartão pelo caixa de verdade (hoje): crédito e débito em várias bandeiras; o fechamento conferido as leva ao financeiro. */
async function vendasNoCaixa() {
  const login = `forca.cx.${sufixo}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa força ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Força ${sufixo}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  const vendas: [string, string, number][] = [
    ["credito", "Visa", 3000],
    ["credito", "Mastercard", 1999],
    ["credito", "Elo", 4321],
    ["debito", "Visa", 1000],
    ["debito", "Elo", 2555],
  ];
  for (const [forma, bandeira, valor] of vendas) {
    const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
    const quantidade = Math.ceil(valor / 1000);
    const r = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade });
    await enviarRodada(db, atendente, { pedidoId, rodadaId: r.rodadaId });
    await receberPagamento(db, caixa, { pedidoId, forma, valorCentavos: valor, bandeira, comprovante: `${1000 + ++n}`, chave: ch() });
    if (quantidade * 1000 > valor) await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: quantidade * 1000 - valor, chave: ch() });
  }
  const env = `F${Date.now().toString(36)}${++n}`.slice(-20);
  await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, caixa, { contado: { "5000": 2 }, deixado: {}, envelope: env, chave: ch() })).sessaoId);
  await lancarFechamentosConferidos(db);
}

/** O cartão do totem ou da loja online, pago no dia `dia` da loja (só neste banco, com os gatilhos desligados, como no teste do PR 11). */
async function semCaixa(dia: string, valor: number, ponto: "online" | "totem") {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const em = (await sql<{ t: Date }>`SELECT (${dia}::date + time '12:00') AT TIME ZONE ${fuso} AS t`.execute(trx)).rows[0]!.t;
    const pedido = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${unidade}, 'retirada', ${ponto === "online" ? "delivery" : "loja"}, ${socio.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const lojaPedido = (
      await sql<{ id: number }>`
        INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
        VALUES (${pedido}, ${`forca-${randomUUID()}`}, 'retirada', ${valor}, 0, 0, ${valor}, ${ponto}, ${ponto === "totem" ? 1 : null}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const lp = (
      await sql<{ id: number }>`
        INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo)
        VALUES (${lojaPedido}, ${ponto === "totem" ? "cartao_presencial" : "cartao"}, 'simulador', ${valor}, 'pago', ${`FB${lojaPedido}X${randomUUID().slice(0, 8)}`.replace(/-/g, "")},
          ${`FB${lojaPedido}P${randomUUID().slice(0, 8)}`.replace(/-/g, "")}, ${valor}, ${em}, ${em}, 'pago') RETURNING id`.execute(trx)
    ).rows[0]!.id;
    await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id, em)
      VALUES (${pedido}, NULL, 'credito', ${valor}, ${`loja-pagamento-forca-${lp}`}, NULL, ${lp}, ${em})`.execute(trx);
  });
}

/** `ramo`: por onde a conta completa mudou: "sem_taxa" (o previsto estava sem taxa), "bandeira" (a regra da bandeira ganhou da de todas) ou "mesma" (outra versão da mesma regra). */
type Linha = { id: string; completa: boolean; barata: boolean; ramo: "sem_taxa" | "bandeira" | "mesma" | null };
/** Venda por venda: a conta completa (a taxa que vale ≠ a usada) e a conferência barata do worker e da leitura. */
const comparacao = async () =>
  (
    await sql<Linha>`
      SELECT r.id::text AS id, (t.taxa_id, t.versao) IS DISTINCT FROM (a.taxa_id, a.taxa_versao) AS completa, ${taxaNovaGanha} AS barata,
        CASE WHEN (t.taxa_id, t.versao) IS NOT DISTINCT FROM (a.taxa_id, a.taxa_versao) THEN NULL WHEN a.taxa_id IS NULL THEN 'sem_taxa'
          WHEN t.taxa_id = a.taxa_id THEN 'mesma' WHEN (SELECT u.bandeira FROM fin_taxa u WHERE u.id = t.taxa_id) IS NOT NULL THEN 'bandeira' END AS ramo
      FROM fin_recebivel r
      CROSS JOIN LATERAL (SELECT x.taxa_id, x.taxa_versao FROM fin_recebivel_previsto x WHERE x.recebivel_id = r.id ORDER BY x.versao DESC LIMIT 1) a
      LEFT JOIN LATERAL fin_taxa_do_dia(r.unidade_id, r.maquininha, r.forma, r.bandeira, r.dia_da_venda) t ON true
      WHERE r.unidade_id = ${unidade} ORDER BY r.id`.execute(db)
  ).rows;
/** A conferência barata do banco: os pendentes de todos os lançamentos com valor a receber. */
const pendentesDoBanco = async () =>
  (await sql<{ n: number }>`SELECT coalesce(sum(fin_recebivel_pendentes(x.l)), 0)::int AS n FROM (SELECT DISTINCT lancamento_id AS l FROM fin_recebivel WHERE unidade_id = ${unidade}) x`.execute(db)).rows[0]!.n;

describe("as três cópias da regra da taxa concordam (força bruta, semente fixa; revisão do PR 785, L1)", () => {
  it(`${RODADAS} mudanças sorteadas no cadastro: a conferência barata do worker e a do banco dão o mesmo que a conta completa`, { timeout: 300_000 }, async () => {
    await vendasNoCaixa();
    for (const k of [-10, -6, -3, -1]) {
      await semCaixa(maisDias(hoje, k), 1000 + k * -37, "totem");
      await semCaixa(maisDias(hoje, k), 777 + k * -11, "online");
    }
    const depoisDeOntem = (await sql<{ t: Date }>`SELECT ((${hoje}::date)::timestamp + interval '10 minutes') AT TIME ZONE ${fuso} AS t`.execute(db)).rows[0]!.t;
    await lancarPagamentosSemCaixa(worker, { agora: depoisDeOntem });
    expect(await lancarValoresAReceber(worker)).toMatchObject({ criados: 13, falhas: 0 });

    const regras = [
      { maquininha: "caixa", forma: "credito", bandeira: null },
      { maquininha: "caixa", forma: "credito", bandeira: "Visa" },
      { maquininha: "caixa", forma: "credito", bandeira: "Mastercard" },
      { maquininha: "caixa", forma: "debito", bandeira: null },
      { maquininha: "caixa", forma: "debito", bandeira: "Elo" },
      { maquininha: "totem", forma: "credito", bandeira: null },
      { maquininha: "online", forma: "credito", bandeira: null },
    ] as const;
    const s = sorteador(SEMENTE);
    const cadastradas = new Map<string, TaxaCadastrada>();
    // Antes do sorteio, a taxa de todas as bandeiras do crédito e do débito do caixa, de muito antes (o worker as aplica): assim a
    // regra da bandeira, quando aparece, precisa ganhar da de todas (o ramo da bandeira da conferência).
    for (const regra of [regras[0], regras[3]]) {
      const r = await cadastrarTaxa(app, socio, { chave: ch(), ...regra, empresa: "Empresa fictícia 0", taxaMilesimos: 4444, prazoDias: 5, vigenteDesde: maisDias(hoje, -60) });
      cadastradas.set(`${regra.maquininha}:${regra.forma}:todas`, r);
    }
    await lancarValoresAReceber(worker);
    expect(await pendentesDoBanco()).toBe(0);
    let mudaram = 0;
    const ramos = { sem_taxa: 0, bandeira: 0, mesma: 0 };
    for (let i = 1; i <= RODADAS; i++) {
      const regra = s.um(regras);
      const chaveDaRegra = `${regra.maquininha}:${regra.forma}:${regra.bandeira ?? "todas"}`;
      // Taxa e prazo fictícios; o "vale a partir de" de 12 dias atrás a 2 dias à frente (antes, no dia e depois das vendas).
      const campos = { empresa: `Empresa fictícia ${s.inteiro(1, 3)}`, taxaMilesimos: s.inteiro(0, 9999), prazoDias: s.inteiro(0, 30), vigenteDesde: maisDias(hoje, s.inteiro(-12, 2)) };
      const antes = cadastradas.get(chaveDaRegra);
      const r = antes
        ? await mudarTaxa(app, socio, { chave: ch(), id: antes.id, versao: antes.ultima.versao, motivo: `Sorteio ${i}`, ...campos })
        : await cadastrarTaxa(app, socio, { chave: ch(), ...regra, ...campos });
      cadastradas.set(chaveDaRegra, r);
      const linhas = await comparacao();
      const completa = linhas.filter((l) => l.completa).map((l) => l.id);
      const barata = linhas.filter((l) => l.barata).map((l) => l.id);
      expect(barata, `rodada ${i} (${chaveDaRegra}, desde ${campos.vigenteDesde}): a conferência do worker`).toEqual(completa);
      expect(await pendentesDoBanco(), `rodada ${i} (${chaveDaRegra}): fin_recebivel_pendentes`).toBe(completa.length);
      mudaram += completa.length;
      for (const l of linhas) if (l.ramo) ramos[l.ramo]++;
      // Metade das vezes o worker põe tudo em dia; na outra, as mudanças se acumulam para a rodada seguinte.
      if (s.proximo() < 0.5) expect((await lancarValoresAReceber(worker)).falhas).toBe(0);
    }
    // O sorteio exercitou a regra: muitas vendas mudaram, pelos três caminhos (sem taxa, a bandeira e a mesma regra).
    expect(mudaram).toBeGreaterThanOrEqual(20);
    expect(ramos.sem_taxa, "ramo sem taxa").toBeGreaterThanOrEqual(1);
    expect(ramos.bandeira, "ramo da bandeira").toBeGreaterThanOrEqual(1);
    expect(ramos.mesma, "ramo da mesma regra").toBeGreaterThanOrEqual(1);
    // No fim, tudo em dia e cada taxa igual à conta do TypeScript.
    await lancarValoresAReceber(worker);
    expect(await pendentesDoBanco()).toBe(0);
    const finais = (
      await sql<{ bruto: number; taxa: number | null; milesimos: number | null }>`
        SELECT r.bruto_centavos::int AS bruto, a.taxa_centavos::int AS taxa, v.taxa_milesimos AS milesimos FROM fin_recebivel r
        CROSS JOIN LATERAL (SELECT * FROM fin_recebivel_previsto x WHERE x.recebivel_id = r.id ORDER BY x.versao DESC LIMIT 1) a
        LEFT JOIN fin_taxa_versao v ON v.taxa_id = a.taxa_id AND v.versao = a.taxa_versao WHERE r.unidade_id = ${unidade}`.execute(db)
    ).rows;
    for (const f of finais) expect(f.taxa).toBe(f.milesimos === null ? null : taxaDoValor(f.bruto, f.milesimos));
    // A leitura soma o período uma vez (L2 do PR 12): o total, por dia e por forma batem entre si.
    const v = await valoresAReceber(app, socio, { de: maisDias(hoje, -15), ate: maisDias(hoje, 45) });
    const soma = (l: { brutoCentavos: number; taxaCentavos: number; liquidoCentavos: number; quantidade: number }[]) =>
      l.reduce((t, x) => ({ q: t.q + x.quantidade, b: t.b + x.brutoCentavos, t: t.t + x.taxaCentavos, l: t.l + x.liquidoCentavos }), { q: 0, b: 0, t: 0, l: 0 });
    const total = { q: v.totais.quantidade, b: v.totais.brutoCentavos, t: v.totais.taxaCentavos, l: v.totais.liquidoCentavos };
    expect(total.q).toBeGreaterThan(0);
    expect(soma(v.porDia)).toEqual(total);
    expect(soma(v.porForma)).toEqual(total);
    expect((await verTaxas(app, socio)).taxas).toHaveLength(cadastradas.size);
  });
});

describe("a taxa digitada na tela (E30 PR 12), sem número quebrado", () => {
  it("milesimosDoTexto e taxaNoCampo", () => {
    expect(milesimosDoTexto("2")).toBe(2000);
    expect(milesimosDoTexto("2,5")).toBe(2500);
    expect(milesimosDoTexto("0,001")).toBe(1);
    expect(milesimosDoTexto("12,345%")).toBe(12345);
    expect(milesimosDoTexto("100")).toBe(100_000);
    expect(milesimosDoTexto("0")).toBe(0);
    for (const ruim of ["", "100,001", "1,2345", "1.5", "-1", "abc", "1,", ",5", "1000"]) expect(milesimosDoTexto(ruim), ruim).toBeNull();
    expect(taxaNoCampo(12345)).toBe("12,345");
    expect(taxaNoCampo(2000)).toBe("2");
    expect(taxaNoCampo(0)).toBe("0");
    for (const m of [0, 1, 99, 1000, 2500, 12345, 100_000]) expect(milesimosDoTexto(taxaNoCampo(m))).toBe(m);
  });
});
