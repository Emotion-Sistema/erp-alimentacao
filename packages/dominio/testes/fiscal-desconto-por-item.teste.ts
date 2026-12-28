/**
 * O desconto na nota fiscal, item por item (decisão 0048, H10 revista em 25/12/2026 com a resposta do contador ao
 * responsável: "O desconto do Clube e o prêmio trocado por pontos aparecem na nota fiscal como desconto no item? Sim!").
 * Contra PostgreSQL real, com o worker fiscal no papel erp_worker (como no servidor) e o emissor SIMULADO (nada real):
 * - a regra (`descontoNosItens`): cada parte no item a que pertence, a da conta inteira repartida na proporção dos itens em
 *   centavos inteiros, o resto do arredondamento nos primeiros itens da conta, a soma sempre igual, nenhum item acima do valor;
 * - a nota de um pedido do caixa com desconto em porcentagem (com resto e taxa de serviço), cortesia, funcionário e convênio
 *   (só nos itens do convênio); a conta dividida coerente com a nota; a nota guardada antes do desconto por item;
 * - o simulador recusa a nota cujo desconto não fecha.
 * O Clube na mesa, o prêmio e o presente ficam nos arquivos deles (clube-mesa, clube-premios, clube-presentes), com a mesma
 * conferência (`notaEnviadaDoPedido`). Códigos fiscais FICTÍCIOS; nenhum dado real.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  EmissorFiscalSimulado,
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  aplicarConvenio,
  aplicarDesconto,
  aplicarDescontoFuncionario,
  calcularConta,
  calcularContas,
  cancelarItemEnviado,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  descontoDaContaNosItens,
  descontoDaNotaIncoerente,
  descontoNosItens,
  dividirConta,
  ErroDeRegra,
  estornarPagamento,
  enviarRodada,
  lancarItem,
  receberPagamento,
  salvarCategoria,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarTipoDeProducao,
  situacaoDoCaixa,
  tratarPedidosDeNota,
  vendaParaQuemVe,
  verConta,
  type Ator,
  type NotaParaEmitir,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, comNotaFiscal, descontoDaNotaFecha, notaEnviadaDoPedido, prepararDados } from "./apoio";

let db: Banco;
let worker: Banco;
let socio: Ator;
let atendente: Ator;
let caixa: Ator;
let cat: number;
let catConv: number;
let tipo: number;
const s = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `nota-desc-${s}-${++n}`;
const sup = { login: `notadesc.sup.${s}`, senha: SENHA_DE_TESTE };
const ana = { login: `notadesc.ana.${s}`, senha: SENHA_DE_TESTE };
const criados: number[] = [];

function bancoDoWorker(): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", "-c role=erp_worker");
  return criarBanco(u.href, 3);
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  worker = bancoDoWorker();
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Sup nota ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Ana nota ${s}`, login: ana.login, senha: SENHA_DE_TESTE, cargo: "atendente" });
  const login = `notadesc.cx.${s}`;
  await criarUsuario(db, socio, { cpf: cpfFicticio(), nome: `Caixa nota ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  cat = (await salvarCategoria(db, socio, { nome: `Nota desc ${s}` })).id;
  catConv = (await salvarCategoria(db, socio, { nome: `Nota conv ${s}` })).id;
  tipo = (await salvarTipoDeProducao(db, socio, { nome: `Chapa nota ${s}`, area: "cozinha" })).id;
  const t = (await criarTerminal(db, socio, { nome: `Nota desc ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
});
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${socio.usuarioId}
    ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-notadesc-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.operador_id = ${caixa.usuarioId}`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND operador_id = ${caixa.usuarioId}`.execute(db);
  await worker.destroy();
  await db.destroy();
});

const produto = async (preco: number, categoria = cat) =>
  (await salvarProduto(db, socio, { nome: `Nota desc ${s} ${++n}`, categoriaId: categoria, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;

/** Um pedido de balcão com os itens enviados à cozinha (e a taxa de serviço, se dada). Devolve os itens na ordem. */
async function pedidoEnviado(itens: { produtoId: number; quantidade: number }[], opcoes: { servico?: number; nome?: string } = {}) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", ...(opcoes.nome ? { nome: opcoes.nome } : {}) });
  criados.push(pedidoId);
  if (opcoes.servico !== undefined)
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE pedido SET servico_porcento = ${opcoes.servico} WHERE id = ${pedidoId}`.execute(trx);
    });
  let rodadaId = 0;
  const ids: number[] = [];
  for (const i of itens) {
    const r = await lancarItem(db, atendente, { pedidoId, produtoId: i.produtoId, quantidade: i.quantidade });
    rodadaId = r.rodadaId;
    ids.push(r.itemId);
  }
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, ids };
}
const pagar = async (pedidoId: number) => {
  const c = await calcularConta(db, pedidoId);
  const depois = await receberPagamento(db, caixa, { pedidoId, forma: "pix", valorCentavos: c.saldoCentavos, chave: ch() });
  return { ...c, pagamentoId: depois.pagamentos.filter((x) => !x.estorno).at(-1)!.id };
};
const nota = (pedidoId: number) => notaEnviadaDoPedido(db, worker, pedidoId, socio.usuarioId);
const descontos = (x: NotaParaEmitir) => x.itens.map((i) => i.descontoCentavos);

describe("a regra: o desconto item por item (descontoNosItens)", () => {
  const L = (...totais: number[]) => totais.map((t, i) => ({ itemId: i + 1, totalCentavos: t }));
  const lista = (r: { porItem: Map<number, number> }) => [...r.porItem.values()];

  it("a conta inteira na proporção dos itens; o resto do arredondamento um centavo por item, nos primeiros da conta", () => {
    expect(lista(descontoNosItens(L(1000, 1000, 1000), [{ centavos: 100, itens: null }]))).toEqual([34, 33, 33]);
    // 601 em 1001, 4006, 999: pisos 100, 400, 99 (599) e os 2 que sobram nos dois primeiros.
    expect(lista(descontoNosItens(L(1001, 4006, 999), [{ centavos: 601, itens: null }]))).toEqual([101, 401, 99]);
    // Determinístico: a mesma conta dá sempre o mesmo resultado.
    expect(lista(descontoNosItens(L(1001, 4006, 999), [{ centavos: 601, itens: null }]))).toEqual([101, 401, 99]);
    expect(descontoNosItens(L(500), [])).toEqual({ porItem: new Map([[1, 0]]), foraDosItensCentavos: 0 });
  });

  it("cada parte no item dela (prêmio, Clube, cortesia, presente), antes das da conta; o que não cabe vai aos outros e, depois, fica fora", () => {
    // Prêmio na linha 2 (1000) e Clube 455 na linha 1: nada nos outros itens.
    const r = descontoNosItens(L(4550, 1000, 700), [
      { centavos: 1000, itens: [{ itemId: 2, baseCentavos: 1000 }] },
      { centavos: 455, itens: [{ itemId: 1, baseCentavos: 455 }] },
    ]);
    expect(lista(r)).toEqual([455, 1000, 0]);
    // Uma parte de item e depois a conta inteira: a da conta reparte o que SOBROU de cada item.
    expect(lista(descontoNosItens(L(1000, 1000), [{ centavos: 1000, itens: [{ itemId: 1, baseCentavos: 1000 }] }, { centavos: 100, itens: null }]))).toEqual([1000, 100]);
    // O convênio em 2 itens de 3: só neles, na proporção.
    expect(lista(descontoNosItens(L(2000, 1000, 3000), [{ centavos: 300, itens: [{ itemId: 1, baseCentavos: 2000 }, { itemId: 3, baseCentavos: 1000 }] }]))).toEqual([200, 0, 100]);
    // Passou dos itens dela: o resto cai nos outros; passou da conta inteira: fica fora dos itens.
    expect(lista(descontoNosItens(L(500, 500), [{ centavos: 700, itens: [{ itemId: 1, baseCentavos: 500 }] }]))).toEqual([500, 200]);
    expect(descontoNosItens(L(500, 500), [{ centavos: 1100, itens: null }])).toEqual({ porItem: new Map([[1, 500], [2, 500]]), foraDosItensCentavos: 100 });
    // Duas partes no mesmo item: a segunda só cabe no que sobrou dele; o resto vai aos outros (nunca acima do valor do item).
    expect(lista(descontoNosItens(L(1000, 500), [{ centavos: 800, itens: [{ itemId: 1, baseCentavos: 1000 }] }, { centavos: 500, itens: [{ itemId: 1, baseCentavos: 1000 }] }]))).toEqual([1000, 300]);
    // Item que saiu da conta (cancelado depois) não recebe; o mesmo item duas vezes soma as bases.
    expect(lista(descontoNosItens(L(1000, 1000), [{ centavos: 300, itens: [{ itemId: 9, baseCentavos: 1000 }, { itemId: 2, baseCentavos: 100 }, { itemId: 2, baseCentavos: 200 }] }]))).toEqual([0, 300]);
  });

  it("sempre: a soma é o desconto, nenhum item acima do valor, só inteiros (2000 contas sorteadas, semente fixa)", () => {
    // mulberry32: sorteio de inteiros reprodutível (a mesma semente, as mesmas contas).
    let x = 12345;
    const sorteio = (max: number) => {
      x = (x + 0x6d2b79f5) | 0;
      let t = Math.imul(x ^ (x >>> 15), 1 | x);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (((t ^ (t >>> 14)) >>> 0) % max);
    };
    for (let k = 0; k < 2000; k++) {
      const linhas = L(...Array.from({ length: 1 + sorteio(6) }, () => sorteio(5000)));
      const partes = Array.from({ length: sorteio(4) }, () =>
        sorteio(2) === 0
          ? { centavos: sorteio(4000), itens: null }
          : { centavos: sorteio(4000), itens: Array.from({ length: 1 + sorteio(3) }, () => ({ itemId: 1 + sorteio(linhas.length + 1), baseCentavos: sorteio(5000) })) },
      );
      const r = descontoNosItens(linhas, partes);
      const soma = lista(r).reduce((a, b) => a + b, 0) + r.foraDosItensCentavos;
      expect(soma).toBe(partes.reduce((a, p) => a + p.centavos, 0));
      for (const l of linhas) {
        const d = r.porItem.get(l.itemId)!;
        expect(Number.isSafeInteger(d) && d >= 0 && d <= l.totalCentavos).toBe(true);
      }
      // Só sobra fora quando a conta inteira já ficou zerada.
      if (r.foraDosItensCentavos > 0) expect(lista(r).reduce((a, b) => a + b, 0)).toBe(linhas.reduce((a, l) => a + l.totalCentavos, 0));
    }
  });

  it("nunca float nem negativo: recusa centavos quebrados e itens repetidos", () => {
    expect(() => descontoNosItens(L(1000), [{ centavos: 10.5, itens: null }])).toThrow();
    expect(() => descontoNosItens(L(1000), [{ centavos: -1, itens: null }])).toThrow();
    expect(() => descontoNosItens([{ itemId: 1, totalCentavos: 99.9 }], [])).toThrow();
    expect(() => descontoNosItens([{ itemId: 1, totalCentavos: 1 }, { itemId: 1, totalCentavos: 1 }], [])).toThrow();
    expect(() => descontoNosItens(L(1000), [{ centavos: 1, itens: [{ itemId: 1, baseCentavos: 0.5 }] }])).toThrow();
  });

  it("a conferência do desconto da nota (o simulador recusa o que não fecha)", () => {
    const item = (total: number, desconto: number) => ({ descricao: "X", totalCentavos: total, descontoCentavos: desconto }) as NotaParaEmitir["itens"][number];
    expect(descontoDaNotaIncoerente({ itens: [item(1000, 100), item(500, 0)], descontoCentavos: 100, descontoForaDosItensCentavos: 0 })).toBeNull();
    expect(descontoDaNotaIncoerente({ itens: [item(1000, 100)], descontoCentavos: 150, descontoForaDosItensCentavos: 50 })).toBeNull();
    expect(descontoDaNotaIncoerente({ itens: [item(1000, 100)], descontoCentavos: 101, descontoForaDosItensCentavos: 0 })).toMatch(/soma/);
    expect(descontoDaNotaIncoerente({ itens: [item(1000, 1001)], descontoCentavos: 1001, descontoForaDosItensCentavos: 0 })).toMatch(/acima do valor/);
    expect(descontoDaNotaIncoerente({ itens: [item(1000, 0.5)], descontoCentavos: 0.5, descontoForaDosItensCentavos: 0 })).toMatch(/inválido/);
    expect(descontoDaNotaIncoerente({ itens: [{ descricao: "X", totalCentavos: 1000 } as NotaParaEmitir["itens"][number]], descontoCentavos: 0, descontoForaDosItensCentavos: 0 })).toMatch(/inválido/);
  });
});

describe("a nota de um pedido do caixa: o desconto no item", () => {
  it("10% do caixa com resto e taxa de serviço: repartido pelos itens em centavos, a soma é o desconto, o serviço à parte", async () => {
    const [a, b, c] = [await produto(1001), await produto(2003), await produto(999)];
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const p = await pedidoEnviado([{ produtoId: a, quantidade: 1 }, { produtoId: b, quantidade: 2 }, { produtoId: c, quantidade: 1 }], { servico: 10 });
      const conta = await aplicarDesconto(db, caixa, { pedidoId: p.pedidoId, tipo: "porcento", porcento: 10, motivo: "Cliente da casa", autorizacao: sup, chave: ch() });
      // Itens 6006; 10% = 601; serviço 10% de 5405 = 541; total 5946.
      expect(conta).toMatchObject({ itensCentavos: 6006, desconto: { centavos: 601 }, servicoCentavos: 541, totalCentavos: 5946 });
      await pagar(p.pedidoId);
      const r = await nota(p.pedidoId);
      expect(r.situacao).toBe("autorizada");
      expect(r.nota.itens.map((i) => i.totalCentavos)).toEqual([1001, 4006, 999]);
      expect(descontos(r.nota)).toEqual([101, 401, 99]);
      expect(r.nota).toMatchObject({ descontoCentavos: 601, descontoForaDosItensCentavos: 0, servicoCentavos: 541, totalCentavos: 5946, descontoTipo: "porcento" });
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
      // O mesmo desconto por item ficou guardado na venda do documento (o Pago).
      const venda = (await sql<{ v: { itens: { descontoCentavos: number }[] } }>`SELECT venda AS v FROM fiscal_documento WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.v;
      expect(venda.itens.map((i) => i.descontoCentavos)).toEqual([101, 401, 99]);
    });
  });

  it("cortesia: só nos itens da cortesia, pelo preço da unidade (1 de uma linha de 3 e uma linha inteira); nada no outro", async () => {
    const [a, b, c] = [await produto(1000), await produto(1000), await produto(800)];
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const p = await pedidoEnviado([{ produtoId: a, quantidade: 3 }, { produtoId: b, quantidade: 1 }, { produtoId: c, quantidade: 1 }]);
      const cortesia = [{ itemId: p.ids[0]!, quantidade: 1 }, { itemId: p.ids[1]!, quantidade: 1 }];
      await aplicarDesconto(db, caixa, { pedidoId: p.pedidoId, tipo: "cortesia", itens: cortesia, motivo: "Demorou", autorizacao: sup, chave: ch() });
      await pagar(p.pedidoId);
      const r = await nota(p.pedidoId);
      expect(r.situacao).toBe("autorizada");
      // A base é a unidade dada (R$ 10,00 da linha de R$ 30,00), não a linha inteira: [1000, 1000], nunca [1500, 500].
      expect(r.nota.itens.map((i) => i.totalCentavos)).toEqual([3000, 1000, 800]);
      expect(descontos(r.nota)).toEqual([1000, 1000, 0]);
      expect(r.nota).toMatchObject({ descontoCentavos: 2000, totalCentavos: 4800 - 2000 });
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
    });
  });

  it("desconto de funcionário (15% da conta inteira): repartido por todos os itens", async () => {
    const [a, b, c] = [await produto(3333), await produto(1111), await produto(555)];
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const p = await pedidoEnviado([{ produtoId: a, quantidade: 1 }, { produtoId: b, quantidade: 1 }, { produtoId: c, quantidade: 1 }]);
      const conta = await aplicarDescontoFuncionario(db, caixa, { pedidoId: p.pedidoId, identificacao: ana, chave: ch() });
      // 15% de 4999 = 750 (metade para cima): 3333 → 500,07 = 500; 1111 → 166,69 = 166; 555 → 83,27 = 83; sobra 1 no primeiro.
      expect(conta.desconto).toMatchObject({ tipo: "funcionario", centavos: 750 });
      await pagar(p.pedidoId);
      const r = await nota(p.pedidoId);
      expect(descontos(r.nota)).toEqual([501, 166, 83]);
      expect(r.nota).toMatchObject({ descontoCentavos: 750, descontoTipo: "funcionario", totalCentavos: 4249 });
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
    });
  });

  it("convênio: só nos itens do convênio (a categoria do acordo), nada no item de fora", async () => {
    const cpf = cpfFicticio();
    const pessoa = `Pessoa nota ${s}`;
    const convenio = await salvarConvenio(db, socio, {
      regras: {
        empresa: `Empresa nota ${s}`,
        cnpj: null,
        contato: null,
        ativo: true,
        vigenciaInicio: "2026-01-01",
        vigenciaFim: null,
        desconto: { tipo: "porcento", porcento: 10 },
        categorias: [catConv],
        dias: [0, 1, 2, 3, 4, 5, 6],
        horario: null,
        identificacao: "cpf",
        quemPaga: "pessoa",
        limite: null,
        canais: ["salao", "balcao", "retirada"],
      },
    });
    await salvarPessoaDoConvenio(db, socio, { convenioId: convenio.id, nome: pessoa, cpf });
    const [prato, doce, suco] = [await produto(2350, catConv), await produto(1000, catConv), await produto(1000)];
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const p = await pedidoEnviado([{ produtoId: suco, quantidade: 1 }, { produtoId: prato, quantidade: 2 }, { produtoId: doce, quantidade: 1 }], { nome: pessoa });
      // A pessoa: 1 dos 2 pratos e o doce (3350); 10% = 335, na proporção das UNIDADES dela (2350 e 1000): 235 e 100.
      const itens = [{ itemId: p.ids[1]!, quantidade: 1 }, { itemId: p.ids[2]!, quantidade: 1 }];
      const c = await aplicarConvenio(db, caixa, { pedidoId: p.pedidoId, convenioId: convenio.id, identificacao: { cpf }, itens, chave: ch() });
      expect(c.desconto).toMatchObject({ tipo: "convenio", centavos: 335 });
      await pagar(p.pedidoId);
      const r = await nota(p.pedidoId);
      expect(descontos(r.nota)).toEqual([0, 235, 100]);
      expect(r.nota).toMatchObject({ descontoCentavos: 335, descontoTipo: "convenio" });
      expect(r.nota.itens.map((i) => [i.produtoId, i.quantidade, i.unitarioCentavos, i.totalCentavos])).toEqual([[suco, 1, 1000, 1000], [prato, 2, 2350, 4700], [doce, 1, 1000, 1000]]);
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
    });
  });

  it("a nota inteira, campo a campo: o mesmo produto em duas linhas e em outra rodada, cancelado em parte e por inteiro, cortesia, taxa de serviço e duas formas", async () => {
    const [a, b, c] = [await produto(1999), await produto(700), await produto(1250)];
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const p = await pedidoEnviado([{ produtoId: a, quantidade: 2 }, { produtoId: b, quantidade: 3 }, { produtoId: a, quantidade: 1 }, { produtoId: c, quantidade: 1 }], { servico: 10 });
      // Segunda rodada, com o mesmo produto de novo; um item marcado e não enviado fica fora.
      const outra = await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: a, quantidade: 4 });
      await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId: outra.rodadaId });
      for (const [itemId, quantidade] of [[p.ids[1]!, 1], [p.ids[3]!, 1], [outra.itemId, 1], [outra.itemId, 1]] as const)
        await cancelarItemEnviado(db, socio, { pedidoId: p.pedidoId, pedidoItemId: itemId, quantidade, materialServe: false, motivoTipo: "outro", motivo: "Cliente desistiu", chave: ch() });
      await aplicarDesconto(db, caixa, { pedidoId: p.pedidoId, tipo: "cortesia", itens: [{ itemId: p.ids[2]!, quantidade: 1 }], motivo: "Demorou", autorizacao: sup, chave: ch() });
      await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "dinheiro", valorCentavos: 3000, recebidoCentavos: 5000, chave: ch() });
      await pagar(p.pedidoId);
      const nomes = new Map((await sql<{ id: number; nome: string }>`SELECT id, nome FROM produto WHERE id = ANY(${[a, b]}::int[])`.execute(db)).rows.map((x) => [x.id, x.nome]));
      const linha = (produtoId: number, quantidade: number, unitarioCentavos: number, descontoCentavos: number) => ({
        produtoId, produto: nomes.get(produtoId), quantidade, unitarioCentavos, totalCentavos: quantidade * unitarioCentavos, descontoCentavos,
      });
      const r = await nota(p.pedidoId);
      expect(r.situacao).toBe("autorizada");
      const itens = [linha(a, 2, 1999, 0), linha(b, 2, 700, 0), linha(a, 1, 1999, 1999), linha(a, 2, 1999, 0)];
      // Itens 11395, cortesia 1999, serviço 10% de 9396 = 940, total 10336 (3000 em dinheiro e 7336 no Pix).
      const valores = {
        itensCentavos: 11395, descontoCentavos: 1999, descontoTipo: "cortesia", descontoForaDosItensCentavos: 0, servicoCentavos: 940, entregaCentavos: 0,
        totalCentavos: 10336, pagamentos: [{ forma: "dinheiro", valorCentavos: 3000 }, { forma: "pix", valorCentavos: 7336 }],
      };
      const venda = (await sql<{ v: unknown }>`SELECT venda AS v FROM fiscal_documento WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.v;
      expect(venda).toEqual({ itens, ...valores });
      expect(r.nota).toMatchObject({ ...valores, itens: itens.map(({ produto: descricao, ...i }) => ({ ...i, descricao })) });
      expect(r.nota.itens).toHaveLength(4);
    });
  });

  it("a conta que vai para a tela do caixa não ganha campo: cada linha só com o que a tela já recebia (sem o número do produto)", async () => {
    const p = await pedidoEnviado([{ produtoId: await produto(1000), quantidade: 2 }]);
    const campos = ["categoriaId", "cliente", "itemId", "produto", "quantidade", "totalCentavos", "unitarioCentavos"];
    const [uma, tela, lote] = [await calcularConta(db, p.pedidoId), await verConta(db, caixa, { pedidoId: p.pedidoId }), (await calcularContas(db, [p.pedidoId])).get(p.pedidoId)!];
    for (const c of [uma, tela, lote]) {
      expect(c.linhas.map((l) => Object.keys(l).sort())).toEqual([campos]);
      expect(JSON.stringify(c)).not.toMatch(/produtoId|produto_id/);
    }
    expect(Object.keys(uma).sort()).toEqual([
      "clubeDaMesaCentavos", "contaPedidaEm", "desconto", "divisao", "divisaoParaRevisar", "entregaCentavos", "entregue", "fechado", "itensCentavos", "linhas", "naoEnviados", "pagadores",
      "pagamentos", "pagoCentavos", "pagoSemDonoCentavos", "pedidoId", "quitada", "rotulo", "saldoCentavos", "servicoCentavos", "servicoPorcento", "totalCentavos",
    ]);
    // A tela do caixa recebe também a senha do balcão (só para o botão "Imprimir senha", PR 9 do plano da senha): este pedido é de balcão e já foi à cozinha.
    expect(Object.keys(tela).sort()).toEqual([...Object.keys(uma), "notaFiscal", "senha"].sort());
    expect(tela.senha).toMatch(/^[0-9]{3,}$/);
  });

  it("conta dividida: a nota é uma só e fecha com as partes (a soma das partes é o total da nota, os descontos também)", async () => {
    const [a, b, c] = [await produto(1999), await produto(2501), await produto(777)];
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const p = await pedidoEnviado([{ produtoId: a, quantidade: 1 }, { produtoId: b, quantidade: 1 }, { produtoId: c, quantidade: 3 }], { servico: 10 });
      await aplicarDesconto(db, caixa, { pedidoId: p.pedidoId, tipo: "valor", valorCentavos: 1001, motivo: "Aniversário", autorizacao: sup, chave: ch() });
      await dividirConta(db, caixa, {
        pedidoId: p.pedidoId,
        regras: [
          { itemId: p.ids[0]!, modo: "iguais", pagadores: ["Ana", "Bia"], pesos: null },
          { itemId: p.ids[2]!, modo: "valor", pagadores: ["Bia", "Caio"], pesos: [1000, 1331] },
          { itemId: null, modo: "iguais", pagadores: ["Ana", "Bia", "Caio"], pesos: null },
        ],
        chave: ch(),
      });
      const conta = await calcularConta(db, p.pedidoId);
      for (const pg of conta.pagadores) await receberPagamento(db, caixa, { pedidoId: p.pedidoId, forma: "pix", valorCentavos: pg.saldoCentavos, pagador: pg.pagador, chave: ch() });
      const r = await nota(p.pedidoId);
      expect(r.situacao).toBe("autorizada");
      // 1001 em 1999, 2501, 2331 (6831): 292,9 / 366,5 / 341,6 = 292, 366, 341 (999) e os 2 de sobra nos dois primeiros.
      expect(descontos(r.nota)).toEqual([293, 367, 341]);
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
      expect(conta.pagadores.reduce((t, x) => t + x.totalCentavos, 0)).toBe(r.nota.totalCentavos);
      expect(conta.pagadores.reduce((t, x) => t + x.descontoCentavos, 0)).toBe(r.nota.descontoCentavos);
      expect(conta.pagadores.reduce((t, x) => t + x.servicoCentavos, 0)).toBe(r.nota.servicoCentavos);
      expect(r.nota.itensCentavos - r.nota.descontoCentavos + r.nota.servicoCentavos).toBe(r.nota.totalCentavos);
    });
  });

  it("a nota guardada antes do desconto por item: na emissão, o desconto dela é repartido pela conta inteira, e fecha", async () => {
    const [a, c] = [await produto(1000), await produto(999)];
    await comNotaFiscal(db, socio.usuarioId, async () => {
      const p = await pedidoEnviado([{ produtoId: c, quantidade: 1 }, { produtoId: a, quantidade: 2 }]);
      await aplicarDesconto(db, caixa, { pedidoId: p.pedidoId, tipo: "valor", valorCentavos: 300, motivo: "Antiga", autorizacao: sup, chave: ch() });
      await pagar(p.pedidoId);
      // Só cria o documento (sem enviar) e tira o desconto por item da venda guardada, como numa nota de antes (só neste banco
      // de teste, por cima do gatilho que não deixa o documento mudar).
      await tratarPedidosDeNota(worker);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE fiscal_documento SET venda = (venda - 'descontoForaDosItensCentavos') || jsonb_build_object('itens',
          (SELECT jsonb_agg(x.i - 'descontoCentavos' ORDER BY x.k) FROM jsonb_array_elements(venda -> 'itens') WITH ORDINALITY x(i, k))) WHERE pedido_id = ${p.pedidoId}`.execute(trx);
      });
      const guardada = (await sql<{ v: { itens: Record<string, unknown>[] } }>`SELECT venda AS v FROM fiscal_documento WHERE pedido_id = ${p.pedidoId}`.execute(db)).rows[0]!.v;
      expect(guardada.itens.every((i) => !("descontoCentavos" in i))).toBe(true);
      const r = await nota(p.pedidoId);
      expect(r.situacao).toBe("autorizada");
      // 300 em 999 e 2000: 99,96 e 200,1 = 99 e 200 (299); o 1 que sobra no primeiro.
      expect(descontos(r.nota)).toEqual([100, 200]);
      expect(r.nota.descontoForaDosItensCentavos).toBe(0);
      expect(descontoDaNotaFecha(r.nota)).toBe(true);
    });
  });
});

describe("um novo Pago com a nota autorizada: a mesma venda? (o desconto por item; revisão do PR 428, MÉDIO 2)", () => {
  const conta_mudou = async (pedidoId: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'fiscal.conta_mudou' AND dados ->> 'pedidoId' = ${String(pedidoId)}`.execute(db)).rows[0]!.n;
  /** Pago, nota autorizada, a venda guardada mudada por `mudar` (só no banco de teste), estorno e o mesmo Pago de novo. */
  async function pagoDeNovo(mudar: (venda: ReturnType<typeof sql>) => ReturnType<typeof sql>) {
    const [a, b] = [await produto(1000), await produto(2000)];
    return comNotaFiscal(db, socio.usuarioId, async () => {
      const p = await pedidoEnviado([{ produtoId: a, quantidade: 1 }, { produtoId: b, quantidade: 1 }]);
      await aplicarDesconto(db, caixa, { pedidoId: p.pedidoId, tipo: "valor", valorCentavos: 100, motivo: "De novo", autorizacao: sup, chave: ch() });
      const pg = await pagar(p.pedidoId);
      const r = await nota(p.pedidoId);
      expect(r.situacao).toBe("autorizada");
      // 100 em 1000 e 2000: 33 e 66 (99) e o 1 que sobra no primeiro.
      expect(descontos(r.nota)).toEqual([34, 66]);
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE fiscal_documento SET venda = ${mudar(sql`venda`)} WHERE pedido_id = ${p.pedidoId}`.execute(trx);
      });
      await estornarPagamento(db, caixa, { pagamentoId: pg.pagamentoId, motivo: "Errou a forma", autorizacao: sup });
      await pagar(p.pedidoId);
      await tratarPedidosDeNota(worker);
      return p.pedidoId;
    });
  }

  it("(i) a nota guardada no formato antigo (sem o desconto por item) e a mesma venda: nenhum falso 'paga de novo com outra venda'", async () => {
    const pedidoId = await pagoDeNovo(
      (v) => sql`(${v} - 'descontoForaDosItensCentavos') || jsonb_build_object('itens',
        (SELECT jsonb_agg(x.i - 'descontoCentavos' ORDER BY x.k) FROM jsonb_array_elements(${v} -> 'itens') WITH ORDINALITY x(i, k)))`,
    );
    expect(await conta_mudou(pedidoId)).toBe(0);
  });

  it("(ii) a nota guardada no formato novo com o mesmo total e outra divisão por item: é outra venda (o alerta sai)", async () => {
    const pedidoId = await pagoDeNovo(
      (v) => sql`jsonb_set(jsonb_set(${v}, '{itens,0,descontoCentavos}', '33'::jsonb), '{itens,1,descontoCentavos}', '67'::jsonb)`,
    );
    expect(await conta_mudou(pedidoId)).toBe(1);
  });

  it("sem mudar nada (o formato novo, a mesma divisão): nenhum alerta", async () => {
    const pedidoId = await pagoDeNovo((v) => sql`${v}`);
    expect(await conta_mudou(pedidoId)).toBe(0);
  });
});

describe("as partes que não fecham e o prêmio de preço zero (revisão do PR 428, BAIXO 6)", () => {
  it("um prêmio de preço zero não tira o desconto do caixa da nota (ele não é desconto); partes que não fecham: erro de regra com a mensagem", async () => {
    const a = await produto(1000);
    const p = await pedidoEnviado([{ produtoId: a, quantidade: 1 }]);
    const base = await calcularConta(db, p.pedidoId);
    const linha = base.linhas[0]!;
    const conta = (mudar: Partial<typeof base>) => ({ ...base, ...mudar });
    // Caso teórico (o caixa e o banco recusam desconto junto de prêmio): a linha do prêmio de preço zero e o desconto do caixa.
    const premioZero = { ...linha, itemId: linha.itemId + 100000, totalCentavos: 0, unitarioCentavos: 0, premioDoClube: true };
    const r = await descontoDaContaNosItens(db, p.pedidoId, conta({ linhas: [premioZero, linha], desconto: { tipo: "valor", centavos: 100, motivo: "X", autorizadoPor: "Y" } }));
    expect([...r.porItem.values()]).toEqual([0, 100]);
    // O Clube da mesa de 50 dentro de um desconto de 80: não fecha; a nota não é montada, com a mensagem (nunca um erro do sistema).
    const e = await descontoDaContaNosItens(db, p.pedidoId, conta({ linhas: [{ ...linha, clubeDescontoCentavos: 50 }], desconto: { tipo: "valor", centavos: 80, motivo: "X", autorizadoPor: "Clube E-MOTION" } })).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ErroDeRegra);
    expect(e).toMatchObject({ codigo: "conflito", message: expect.stringMatching(/não fecha com o desconto dos itens/) });
  });

  it("quem não vê o funcionário não recebe a parte do desconto fora dos itens (ela só existe com o desconto de funcionário online)", () => {
    const venda = {
      itens: [{ produtoId: 1, produto: "Pão", quantidade: 1, unitarioCentavos: 100, totalCentavos: 100, descontoCentavos: 100 }],
      itensCentavos: 100,
      descontoCentavos: 150,
      descontoTipo: "valor",
      descontoForaDosItensCentavos: 50,
      servicoCentavos: 0,
      entregaCentavos: 1000,
      totalCentavos: 950,
      pagamentos: [{ forma: "pix", valorCentavos: 950 }],
    };
    expect(vendaParaQuemVe(venda, { funcionario: false, convenio: true })).not.toHaveProperty("descontoForaDosItensCentavos");
    expect(vendaParaQuemVe(venda, { funcionario: false, convenio: true })).toMatchObject({ descontoCentavos: 150 });
    expect(vendaParaQuemVe(venda, { funcionario: true, convenio: false })).toMatchObject({ descontoForaDosItensCentavos: 50 });
    // Nem o desconto de cada item (o total menos a soma dos itens daria a parte escondida): só o desconto total.
    const sem = vendaParaQuemVe(venda, { funcionario: false, convenio: true });
    expect(sem.itens.some((i) => "descontoCentavos" in i)).toBe(false);
    expect(vendaParaQuemVe(venda, { funcionario: true, convenio: false }).itens[0]).toMatchObject({ descontoCentavos: 100 });
  });

  it("o tipo escondido (funcionário ou convênio) esconde também o desconto de cada item; o tipo visível, sem parte fora, mantém", () => {
    const venda = (descontoTipo: string) => ({
      itens: [
        { produtoId: 1, produto: "Prato", quantidade: 1, unitarioCentavos: 2000, totalCentavos: 2000, descontoCentavos: 200 },
        { produtoId: 2, produto: "Suco", quantidade: 1, unitarioCentavos: 1000, totalCentavos: 1000, descontoCentavos: 0 },
      ],
      itensCentavos: 3000,
      descontoCentavos: 200,
      descontoTipo,
      descontoForaDosItensCentavos: 0,
      servicoCentavos: 0,
      entregaCentavos: 0,
      totalCentavos: 2800,
      pagamentos: [{ forma: "pix", valorCentavos: 2800 }],
    });
    const temPorItem = (v: ReturnType<typeof vendaParaQuemVe>) => v.itens.every((i) => "descontoCentavos" in i);
    expect(temPorItem(vendaParaQuemVe(venda("convenio"), { funcionario: true, convenio: false }))).toBe(false);
    expect(temPorItem(vendaParaQuemVe(venda("funcionario"), { funcionario: false, convenio: true }))).toBe(false);
    expect(vendaParaQuemVe(venda("funcionario"), { funcionario: false, convenio: true })).toMatchObject({ descontoCentavos: 200, descontoTipo: "outro" });
    expect(temPorItem(vendaParaQuemVe(venda("convenio"), { funcionario: false, convenio: true }))).toBe(true);
    expect(temPorItem(vendaParaQuemVe(venda("porcento"), { funcionario: false, convenio: false }))).toBe(true);
  });
});

describe("o simulador recusa a nota cujo desconto não fecha", () => {
  it("soma dos itens diferente do desconto da nota, ou item com desconto acima do valor: rejeitada, com código e motivo", async () => {
    const emissor = new EmissorFiscalSimulado(db, { env: { NODE_ENV: "test" } });
    const base: NotaParaEmitir = {
      referencia: `ERPTESTE${s}D${++n}`.replace(/[^A-Za-z0-9]/g, ""),
      ambiente: "homologacao",
      regime: "a_definir",
      numeracao: null,
      itens: [
        { produtoId: 1, descricao: "Prato", quantidade: 1, unitarioCentavos: 1000, totalCentavos: 1000, descontoCentavos: 100, ncm: "12345678", cfop: "1234", cst: "123", origem: "9" },
        { produtoId: 2, descricao: "Suco", quantidade: 1, unitarioCentavos: 500, totalCentavos: 500, descontoCentavos: 0, ncm: "12345678", cfop: "1234", cst: "123", origem: "9" },
      ],
      itensCentavos: 1500,
      descontoCentavos: 100,
      descontoTipo: "valor",
      descontoForaDosItensCentavos: 0,
      servicoCentavos: 0,
      entregaCentavos: 0,
      totalCentavos: 1400,
      pagamentos: [{ forma: "pix", valorCentavos: 1400 }],
    };
    expect(await emissor.emitir({ ...base, referencia: `${base.referencia}A`, descontoCentavos: 150 })).toMatchObject({ situacao: "rejeitada", codigo: "SIMULADO-DESCONTO", motivo: expect.stringMatching(/soma/) });
    const acima = { ...base, referencia: `${base.referencia}B`, itens: [{ ...base.itens[0]!, descontoCentavos: 1001 }, base.itens[1]!], descontoCentavos: 1001 };
    expect(await emissor.emitir(acima)).toMatchObject({ situacao: "rejeitada", codigo: "SIMULADO-DESCONTO", motivo: expect.stringMatching(/acima do valor/) });
    expect(await emissor.emitir({ ...base, referencia: `${base.referencia}C` })).toMatchObject({ situacao: "autorizada" });
  });
});
