/**
 * As recusas dos três descontos da conta (comum, de funcionário e de convênio), contra PostgreSQL real: a mesma conta, a mesma
 * mensagem, na mesma ordem quando dois motivos valem juntos, e nada gravado. E a chave repetida nas seis gravações do caixa que
 * a conferem: a do próprio autor repete a resposta; a de outra pessoa ou de outra conta é recusada, na primeira leitura e na
 * segunda (a que roda depois da trava, quando dois envios entram juntos).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  aplicarConvenio,
  aplicarDesconto,
  aplicarDescontoFuncionario,
  calcularConta,
  criarTerminal,
  cpfFicticio,
  criarUsuario,
  dividirConta,
  enviarRodada,
  lancarItem,
  marcarRodadaEntregue,
  quitarContaDoFuncionario,
  receberPagamento,
  salvarCategoria,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  type Ator,
  type ContaNoCaixa,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";
import { anotarConvenios } from "./apoio-convenios";

let db: Banco;
let gerente: Ator;
let dono: Ator;
let atendente: Ator;
let caixa: Ator;
let caixa2: Ator;
let cat: number;
let tipo: number;
let daPessoa: number;
let daEmpresa: number;
let anaId: number;
let beaId: number;
let desligarConvenios: () => Promise<void>;
const s = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-rec-${s}-${++n}`;
const sup = { login: `rec.sup.${s}`, senha: SENHA_DE_TESTE };
const ana = { login: `rec.ana.${s}`, senha: SENHA_DE_TESTE };
const bea = { login: `rec.bea.${s}`, senha: SENHA_DE_TESTE };
const CPF_MARIA = "529.982.247-25";
const criados: number[] = [];

const CHAVE_USADA = "conflito: Chave já usada.";
/** "codigo: mensagem" da recusa, ou "aceito". */
const resposta = (p: Promise<unknown>) =>
  p.then(
    () => "aceito",
    (e: unknown) => {
      if (e instanceof ErroDeRegra) return `${e.codigo}: ${e.message}`;
      throw e;
    },
  );

async function pedido(precos: number[], servico = 0) {
  const pedidoId = (
    await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por, servico_porcento) VALUES (${atendente.unidadeId}, 'balcao', ${atendente.usuarioId}, ${servico}) RETURNING id`.execute(db)
  ).rows[0]!.id;
  criados.push(pedidoId);
  const itens: number[] = [];
  let rodadaId = 0;
  for (const preco of precos) {
    const p = await salvarProduto(db, gerente, { nome: `Rec ${s} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 });
    const r = await lancarItem(db, atendente, { pedidoId, produtoId: p.id, quantidade: 1 });
    rodadaId = r.rodadaId;
    itens.push(r.itemId);
  }
  if (precos.length) await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, rodadaId, itens };
}

type Quem = { ator?: Ator; chave?: string; itemId?: number };
const comum = (pedidoId: number, q: Quem = {}) =>
  aplicarDesconto(db, q.ator ?? caixa, { pedidoId, tipo: "porcento", porcento: 50, motivo: "Casa", autorizacao: sup, chave: q.chave ?? ch() });
const tirar = (pedidoId: number) => aplicarDesconto(db, caixa, { pedidoId, tipo: "nenhum", motivo: "Tirar", autorizacao: sup, chave: ch() });
const deFuncionario = (pedidoId: number, q: Quem = {}) => aplicarDescontoFuncionario(db, q.ator ?? caixa, { pedidoId, identificacao: ana, chave: q.chave ?? ch() });
const deConvenio = (pedidoId: number, q: Quem = {}) =>
  aplicarConvenio(db, q.ator ?? caixa, {
    pedidoId,
    convenioId: daPessoa,
    identificacao: { cpf: CPF_MARIA },
    ...(q.itemId ? { itens: [{ itemId: q.itemId, quantidade: 1 }] } : {}),
    chave: q.chave ?? ch(),
  });

/** A resposta dos três descontos (e do "tirar") na mesma conta, conferindo que nenhum gravou nada. */
async function osTres(pedidoId: number, itemId?: number) {
  const gravados = async () => (await sql`SELECT id FROM pedido_desconto WHERE pedido_id = ${pedidoId} ORDER BY id`.execute(db)).rows;
  const antes = await gravados();
  const r = {
    comum: await resposta(comum(pedidoId)),
    tirar: await resposta(tirar(pedidoId)),
    funcionario: await resposta(deFuncionario(pedidoId)),
    convenio: await resposta(deConvenio(pedidoId, { itemId })),
  };
  expect(await gravados()).toEqual(antes);
  return r;
}
const iguais = (m: string) => ({ comum: m, tirar: m, funcionario: m, convenio: m });

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente");
  dono = await atorDoCargo(db, "dono");
  atendente = await atorDoCargo(db, "atendente");
  desligarConvenios = await anotarConvenios(db, dono);
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup rec ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  anaId = (await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Ana rec ${s}`, login: ana.login, senha: SENHA_DE_TESTE, cargo: "atendente" })).id;
  beaId = (await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Bea rec ${s}`, login: bea.login, senha: SENHA_DE_TESTE, cargo: "atendente" })).id;
  cat = (await salvarCategoria(db, gerente, { nome: `Rec ${s}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa rec ${s}`, area: "cozinha" })).id;
  const caixas: Ator[] = [];
  for (const i of [1, 2]) {
    const login = `rec.cx.${s}.${i}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa rec ${s} ${i}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const a = await atorDoCargo(db, "caixa", login);
    const terminalId = (await criarTerminal(db, gerente, { nome: `Rec ${s} ${i}` })).id;
    await abrirCaixa(db, a, { terminalId, fundo: {}, checklist: (await situacaoDoCaixa(db, a)).checklist, chave: ch() });
    caixas.push(a);
  }
  [caixa, caixa2] = caixas as [Ator, Ator];
  const regras = (quemPaga: "pessoa" | "empresa") => ({
    empresa: `Empresa rec ${s} ${quemPaga}`,
    cnpj: null,
    contato: null,
    ativo: true,
    vigenciaInicio: "2026-01-01",
    vigenciaFim: null,
    desconto: { tipo: "porcento", porcento: 50 },
    categorias: null,
    dias: [0, 1, 2, 3, 4, 5, 6],
    horario: null,
    identificacao: "cpf",
    quemPaga,
    limite: null,
    canais: ["salao", "balcao", "retirada"],
    unidadesOnline: 1,
  });
  daPessoa = (await salvarConvenio(db, dono, { regras: regras("pessoa") })).id;
  daEmpresa = (await salvarConvenio(db, dono, { regras: regras("empresa") })).id;
  for (const convenioId of [daPessoa, daEmpresa]) await salvarPessoaDoConvenio(db, dono, { convenioId, nome: "Maria Souza", cpf: CPF_MARIA });
});

// Os pedidos daqui são encerrados: o banco de teste é o mesmo dos outros arquivos.
afterEach(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId} ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
});
afterAll(async () => {
  await desligarConvenios();
  const meus = [caixa.usuarioId, caixa2.usuarioId];
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT id, 0, '{}', 0, '{}', 'fim-rec-' || id, operador_id FROM caixa_sessao WHERE fechada_em IS NULL AND operador_id = ANY(${meus}::int[])`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ANY(${meus}::int[])`.execute(db);
  await db.destroy();
});

describe("os três descontos recusam pelo mesmo motivo, com a mesma frase", () => {
  it("nada foi para a cozinha", async () => {
    const { pedidoId } = await pedido([]);
    expect(await osTres(pedidoId)).toEqual(iguais("conflito: Nada deste pedido foi para a cozinha ainda."));
  });

  it("paga; e paga e fechada: 'fechado' vem antes de 'paga'", async () => {
    const { pedidoId, rodadaId } = await pedido([1000]);
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 1000, chave: ch() });
    expect(await osTres(pedidoId)).toEqual(iguais("conflito: A conta deste pedido já foi paga: para dar desconto, estorne o pagamento antes."));
    await marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
    expect(await osTres(pedidoId)).toEqual(iguais("conflito: Este pedido já foi fechado."));
  });

  it("cancelada sem nada enviado: 'fechado' vem antes de 'nada foi para a cozinha'", async () => {
    const { pedidoId } = await pedido([]);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    expect(await osTres(pedidoId)).toEqual(iguais("conflito: Este pedido já foi fechado."));
  });

  it("com pagamento na fatura da empresa: esse motivo vem antes do valor e do já pago", async () => {
    const { pedidoId, itens } = await pedido([2000, 1000]);
    await aplicarConvenio(db, caixa, { pedidoId, convenioId: daEmpresa, identificacao: { cpf: CPF_MARIA }, itens: [{ itemId: itens[0]!, quantidade: 1 }], chave: ch() });
    await receberPagamento(db, caixa, { pedidoId, forma: "fatura_empresa", valorCentavos: 1000, chave: ch() });
    expect(await osTres(pedidoId, itens[0])).toEqual(iguais("conflito: Já há pagamento na fatura da empresa: para mudar o desconto, estorne esse pagamento antes."));
  });

  it("o total com a taxa de serviço não fica abaixo do já pago: no centavo certo entra, um centavo a mais recusa", async () => {
    // R$ 10,10 com 10% de serviço. O comum (50%) e o convênio (50%) deixam 505 + 51 = 556; o de funcionário (15%), 858 + 86 = 944.
    const limite = { comum: 556, convenio: 556, funcionario: 944 };
    const dar = { comum, convenio: deConvenio, funcionario: deFuncionario };
    for (const qual of ["comum", "convenio", "funcionario"] as const) {
      const justo = await pedido([1010], 10);
      await receberPagamento(db, caixa, { pedidoId: justo.pedidoId, forma: "pix", valorCentavos: limite[qual], chave: ch() });
      expect([qual, await resposta(dar[qual](justo.pedidoId))]).toEqual([qual, "aceito"]);
      expect((await calcularConta(db, justo.pedidoId)).totalCentavos).toBe(limite[qual]);
      const passou = await pedido([1010], 10);
      await receberPagamento(db, caixa, { pedidoId: passou.pedidoId, forma: "pix", valorCentavos: limite[qual] + 1, chave: ch() });
      const pago = `R$ ${Math.floor((limite[qual] + 1) / 100)},${String((limite[qual] + 1) % 100).padStart(2, "0")}`;
      expect([qual, await resposta(dar[qual](passou.pedidoId))]).toEqual([qual, `conflito: Já foram pagos ${pago}: o total não pode ficar abaixo disso. Estorne um pagamento antes.`]);
      expect((await calcularConta(db, passou.pedidoId)).desconto).toBeNull();
    }
  });

  it("conta dividida: quem já pagou não fica com parte menor (o convênio recusa antes, por estar dividida)", async () => {
    const { pedidoId, itens } = await pedido([5000, 5000]);
    const regras = itens.map((itemId, i) => ({ itemId, modo: "iguais", pagadores: [["Ana", "Beto"][i]!], pesos: null }));
    await dividirConta(db, caixa, { pedidoId, regras, chave: ch() });
    await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: 5000, pagador: "Ana", chave: ch() });
    const r = await osTresSemTirar(pedidoId, itens[0]);
    const menor = "conflito: Ana já pagou R$ 50,00: com este desconto a parte dele ficaria menor. Estorne antes.";
    expect(r).toEqual({ comum: menor, funcionario: menor, convenio: "conflito: A conta está dividida: o convênio vale para a compra de uma pessoa. Receba as partes sem o convênio ou abra um pedido para ela." });
  });
});

/** Sem o "tirar", que numa conta sem desconto é aceito. */
async function osTresSemTirar(pedidoId: number, itemId?: number) {
  const r = {
    comum: await resposta(comum(pedidoId)),
    funcionario: await resposta(deFuncionario(pedidoId)),
    convenio: await resposta(deConvenio(pedidoId, { itemId })),
  };
  expect((await sql`SELECT 1 FROM pedido_desconto WHERE pedido_id = ${pedidoId}`.execute(db)).rows).toHaveLength(0);
  return r;
}

describe("chave repetida (toque duplo)", () => {
  type Gravacao = {
    nome: string;
    /** Grava para o alvo (pedido ou funcionário), com o autor e a chave. */
    gravar: (alvo: number, q: { ator?: Ator; chave: string }) => Promise<unknown>;
    alvos: () => Promise<[number, number]>;
    linhas: (alvo: number) => Promise<number>;
    /** Segura a trava que a gravação pega (na mesma ordem dela), para dois envios passarem juntos pela primeira leitura. */
    travar: (trx: Banco, alvo: number) => Promise<unknown>;
  };
  const doisPedidos = async (): Promise<[number, number]> => [(await pedido([2000])).pedidoId, (await pedido([2000])).pedidoId];
  const contar = (tabela: string, coluna: string) => async (alvo: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(tabela)} WHERE ${sql.ref(coluna)} = ${alvo}`.execute(db)).rows[0]!.n;
  const travarPedido = (trx: Banco, id: number) => sql`SELECT 1 FROM pedido WHERE id = ${id} FOR UPDATE`.execute(trx);
  const emPedido = { alvos: doisPedidos, travar: travarPedido };
  const gravacoes: Gravacao[] = [
    { nome: "receber", ...emPedido, linhas: contar("pedido_pagamento", "pedido_id"), gravar: (pedidoId, q) => receberPagamento(db, q.ator ?? caixa, { pedidoId, forma: "pix", valorCentavos: 500, chave: q.chave }) },
    { nome: "desconto", ...emPedido, linhas: contar("pedido_desconto", "pedido_id"), gravar: comum },
    { nome: "desconto de funcionário", ...emPedido, linhas: contar("pedido_desconto", "pedido_id"), gravar: deFuncionario },
    { nome: "convênio", ...emPedido, linhas: contar("pedido_desconto", "pedido_id"), gravar: deConvenio },
    { nome: "dividir", ...emPedido, linhas: contar("pedido_divisao", "pedido_id"), gravar: (pedidoId, q) => dividirConta(db, q.ator ?? caixa, { pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: q.chave }) },
    {
      nome: "quitar a conta do funcionário",
      alvos: async () => {
        for (const identificacao of [ana, bea]) {
          const { pedidoId } = await pedido([2000]);
          await receberPagamento(db, caixa, { pedidoId, forma: "conta_funcionario", valorCentavos: 2000, funcionario: identificacao, chave: ch() });
        }
        return [anaId, beaId];
      },
      linhas: contar("funcionario_conta_quitacao", "funcionario_id"),
      travar: (trx, id) => sql`SELECT pg_advisory_xact_lock(hashtext(${`conta_funcionario:${id}`}))`.execute(trx),
      gravar: (funcionarioId, q) => quitarContaDoFuncionario(db, q.ator ?? caixa, { funcionarioId, forma: "pix", valorCentavos: 100, chave: q.chave }),
    },
  ];

  /** Segura a trava do alvo, espera `quantos` envios chegarem a ela (já depois da primeira leitura) e roda `durante`. */
  async function comTrava(g: Gravacao, alvo: number, envios: (() => Promise<string>)[], durante: () => Promise<unknown> = async () => {}) {
    let esperando: Promise<string>[] = [];
    await db.transaction().execute(async (trx) => {
      await g.travar(trx, alvo);
      const pid = (await sql<{ pid: number }>`SELECT pg_backend_pid() AS pid`.execute(trx)).rows[0]!.pid;
      esperando = envios.map((f) => f());
      for (let i = 0; ; i++) {
        const presos = (
          await sql<{ n: number }>`WITH RECURSIVE presos(pid) AS (SELECT ${pid}::int UNION SELECT a.pid FROM pg_stat_activity a JOIN presos p ON p.pid = ANY(pg_blocking_pids(a.pid)))
            SELECT count(*)::int - 1 AS n FROM presos`.execute(db)
        ).rows[0]!.n;
        if (presos >= envios.length) break;
        if (i > 600) throw new Error(`${g.nome}: só ${presos} envio(s) chegaram à trava`);
        await new Promise((ok) => setTimeout(ok, 25));
      }
      await durante();
    });
    return Promise.all(esperando);
  }

  for (const g of gravacoes) {
    it(`${g.nome}: a chave do próprio autor repete a resposta e grava uma vez; de outra pessoa ou de outro alvo, recusa`, async () => {
      const [a, b] = await g.alvos();
      const [antesA, antesB] = [await g.linhas(a), await g.linhas(b)];
      const chave = ch();
      const primeira = await g.gravar(a, { chave });
      const segunda = await g.gravar(a, { chave });
      if (g.nome !== "quitar a conta do funcionário") expect((segunda as ContaNoCaixa).totalCentavos).toBe((primeira as ContaNoCaixa).totalCentavos);
      expect(await resposta(g.gravar(a, { chave, ator: caixa2 }))).toBe(CHAVE_USADA);
      expect(await resposta(g.gravar(b, { chave }))).toBe(CHAVE_USADA);
      expect([(await g.linhas(a)) - antesA, (await g.linhas(b)) - antesB]).toEqual([1, 0]);
    });

    it(`${g.nome}: dois envios juntos, os dois depois da primeira leitura: grava um e o outro repete a resposta`, async () => {
      const [a] = await g.alvos();
      const antes = await g.linhas(a);
      const chave = ch();
      const envio = () => resposta(g.gravar(a, { chave }));
      expect(await comTrava(g, a, [envio, envio])).toEqual(["aceito", "aceito"]);
      expect((await g.linhas(a)) - antes).toBe(1);
    });

    it(`${g.nome}: dois envios juntos com a mesma chave, de pessoas ou de alvos diferentes: só um grava, o outro é recusado`, async () => {
      const [a] = await g.alvos();
      const antesA = await g.linhas(a);
      const pessoas = ch();
      const r = await comTrava(g, a, [() => resposta(g.gravar(a, { chave: pessoas })), () => resposta(g.gravar(a, { chave: pessoas, ator: caixa2 }))]);
      expect(r.sort()).toEqual(["aceito", CHAVE_USADA]);
      expect((await g.linhas(a)) - antesA).toBe(1);
      // Com o alvo D preso depois da primeira leitura, o alvo C grava com a mesma chave.
      const [c, d] = await g.alvos();
      const [antesC, antesD] = [await g.linhas(c), await g.linhas(d)];
      const alvos = ch();
      const gravarC = async () => expect(await resposta(g.gravar(c, { chave: alvos }))).toBe("aceito");
      expect(await comTrava(g, d, [() => resposta(g.gravar(d, { chave: alvos }))], gravarC)).toEqual([CHAVE_USADA]);
      expect([(await g.linhas(c)) - antesC, (await g.linhas(d)) - antesD]).toEqual([1, 0]);
    });
  }
});
