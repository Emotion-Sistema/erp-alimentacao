/**
 * Resultado do mês (E30 PR 18; decisão 0079, adendo do PR 18; H2, H14, H15 e H19 do plano) contra PostgreSQL real, num banco só
 * deste arquivo (os workers do financeiro tratam tudo o que há no banco), com a gestão e o worker nos papéis de verdade
 * (`erp_app` e `erp_worker`) e só dados fictícios. Regra crítica de DINHEIRO (só leitura).
 *
 * As taxas do cartão daqui são FICTÍCIAS (o sistema não traz nenhuma taxa).
 *
 * Cobre: a regra do arredondamento entre as frentes (`repartirEntreFrentes`, por força bruta); a FORÇA BRUTA das somas (com
 * semente fixa, vendas no caixa pelo caminho de verdade espalhadas por três meses, devoluções, quitações, dias sem caixa, taxas,
 * perdas, compras recebidas, contas a pagar, pagamentos com juros, multa e desconto, estornos, despesas fixas com e sem rateio,
 * pró-labore, aportes e retiradas): cada linha do resultado, por competência e por caixa, é igual à soma das tabelas de origem
 * calculada à parte; a soma das frentes é o total; a origem de cada número soma o número; a virada do mês no fuso da loja; o mês
 * sem dados; a despesa fixa rateada, a comum e o motoboy no delivery; a venda devolvida em outro mês; a sorveteria à parte;
 * quem vê (cargo por cargo, com a recusa na auditoria) e o pró-labore só com o nome para os sócios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  aprovarContaAPagar,
  cancelarItemEnviado,
  aprovarDespesaFixa,
  cadastrarTaxa,
  cancelarContaAPagar,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  desfazerMovimento,
  enviarRodada,
  estornarMovimentoDoSocio,
  estornarPagamento,
  estornarPagamentoDaConta,
  FRENTES_DO_RESULTADO,
  fecharCaixa,
  lancarComprasRecebidas,
  lancarContaAPagar,
  lancarContaDoMesDaDespesaFixa,
  lancarDespesaFixa,
  lancarDiaDaSorveteria,
  lancarFechamentosConferidos,
  lancarItem,
  lancarMovimentoDoSocio,
  lancarPagamentosSemCaixa,
  lancarValoresAReceber,
  mudarContaAPagar,
  origemDoResultado,
  outroMes,
  pagarContaAPagar,
  quitarContaDoFuncionario,
  receberPagamento,
  registrarEntrada,
  registrarPerda,
  repartirEntreFrentes,
  resultadoDoMes,
  salvarCategoria,
  salvarContaFinanceira,
  salvarFicha,
  salvarFornecedor,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  totalDasFrentes,
  verContaAPagar,
  type Ator,
  type FrenteDoResultado,
  type RegimeDoResultado,
  type ResultadoDoMes,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, bancoDoPapel, emCedulas, recontarEnvelopesDoCaixa } from "./apoio";

const SEMENTE = 20261231;

let compartilhado: Banco;
let iso: Awaited<ReturnType<typeof abrirBancoSoDoTeste>>;
let db: Banco;
let app: Banco;
let worker: Banco;
let dono: Ator;
let socio: Ator;
let adm: Ator;
let financeiro: Ator;
let programador: Ator;
let gerente: Ator;
let atendente: Ator;
let unidade: number;
let fuso: string;
let banco: number;
let fornecedor: number;
let prato: number;
let cafe: number;
let refri: number;
let carne: number;
let grao: number;
let lata: number;
let hoje: string;
let mesAtual: string;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `resultado-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const env = () => `S${Date.now().toString(36)}${++n}`.slice(-20);
const sup = { login: `res.sup.${sufixo}`, senha: SENHA_DE_TESTE };
const ana = { login: `res.ana.${sufixo}`, senha: SENHA_DE_TESTE };
let anaId: number;

beforeAll(async () => {
  compartilhado = bancoDeTeste();
  iso = await abrirBancoSoDoTeste(compartilhado, "resultado");
  db = iso.isolado;
  app = await bancoDoPapel(db, "erp_app", iso.url);
  worker = await bancoDoPapel(db, "erp_worker", iso.url);
  dono = await atorDoCargo(db, "dono");
  socio = await atorDoCargo(db, "gerente_geral");
  adm = await atorDoCargo(db, "administrador");
  financeiro = await atorDoCargo(db, "financeiro");
  programador = await atorDoCargo(db, "programador");
  gerente = await atorDoCargo(db, "gerente");
  atendente = await atorDoCargo(db, "atendente");
  unidade = socio.unidadeId!;
  const u = (await sql<{ f: string; d: string }>`SELECT fuso_horario AS f, to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidade}`.execute(db)).rows[0]!;
  fuso = u.f;
  hoje = u.d;
  mesAtual = hoje.slice(0, 7);
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup res ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  anaId = (await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Ana res ${sufixo}`, login: ana.login, senha: SENHA_DE_TESTE, cargo: "atendente" })).id;
  const cat = (await salvarCategoria(db, socio, { nome: `Resultado ${sufixo}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa res ${sufixo}`, area: "cozinha" })).id;
  const barista = (await salvarTipoDeProducao(db, socio, { nome: `Barista res ${sufixo}`, area: "cafeteria" })).id;
  carne = (await salvarIngrediente(db, socio, { nome: `Carne res ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  grao = (await salvarIngrediente(db, socio, { nome: `Café res ${sufixo}`, unidadeBase: "g", area: "cafeteria" })).id;
  lata = (await salvarIngrediente(db, socio, { nome: `Lata res ${sufixo}`, unidadeBase: "un", area: "bebidas_salao" })).id;
  // Custos fictícios: a carne a 1 centavo o grama, o café a 5 centavos o grama, a lata a R$ 3,00.
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "1000000", local: "em_uso", valorCentavos: 1_000_000 }] });
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: grao, quantidade: "100000", local: "em_uso", area: "cafeteria", valorCentavos: 500_000 }] });
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: lata, quantidade: "1000", local: "em_uso", area: "bebidas_salao", valorCentavos: 300_000 }] });
  prato = (await salvarProduto(db, socio, { nome: `Prato res ${sufixo}`, categoriaId: cat, precoCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  cafe = (await salvarProduto(db, socio, { nome: `Café res ${sufixo}`, categoriaId: cat, precoCentavos: 700, tipoProducaoId: barista, tempoPreparoMin: 3 })).id;
  // Sem tipo de produção (a bebida da geladeira): segue o resto do pedido (D113).
  refri = (await salvarProduto(db, socio, { nome: `Refri res ${sufixo}`, categoriaId: cat, precoCentavos: 600 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: cafe, receita: { rende: "1", itens: [{ ingredienteId: grao, quantidade: "10" }] } });
  await salvarFicha(db, socio, { tipo: "produto", produtoId: refri, receita: { rende: "1", itens: [{ ingredienteId: lata, quantidade: "1" }] } });
  const b = `Banco res ${sufixo}`;
  banco = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: b })).contas.find((c) => c.nome === b)!.id;
  fornecedor = (await salvarFornecedor(db, socio, { nome: `Fornecedor res ${sufixo}` })).id;
  // Taxas fictícias: débito 1,99% em 1 dia e crédito 3,19% em 30 dias; o vale fica SEM taxa (a pendência).
  await cadastrarTaxa(app, socio, { chave: ch(), empresa: "Maquininha fictícia", maquininha: "caixa", forma: "debito", bandeira: null, taxaMilesimos: 1990, prazoDias: 1, vigenteDesde: "2020-01-01" });
  await cadastrarTaxa(app, socio, { chave: ch(), empresa: "Maquininha fictícia", maquininha: "caixa", forma: "credito", bandeira: null, taxaMilesimos: 3190, prazoDias: 30, vigenteDesde: "2020-01-01" });
  await cadastrarTaxa(app, socio, { chave: ch(), empresa: "Provedor fictício", maquininha: "totem", forma: "credito", bandeira: null, taxaMilesimos: 2500, prazoDias: 2, vigenteDesde: "2020-01-01" });
}, 180_000);
afterAll(async () => {
  await worker?.destroy();
  await app?.destroy();
  await iso?.fechar();
  await compartilhado?.destroy();
});

// ---------------------------------------------------------------- relógio, sorteio e banco

const naLoja = async (dia: string, hora: string) => (await sql<{ t: Date }>`SELECT (${dia}::date + ${hora}::time) AT TIME ZONE ${fuso} AS t`.execute(db)).rows[0]!.t;
const diaDaLoja = async (t: Date) => (await sql<{ d: string }>`SELECT to_char((${t.toISOString()}::timestamptz AT TIME ZONE ${fuso})::date, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
/** Só neste banco: grava por fora dos gatilhos (para pôr um fato num instante do passado). */
async function porFora(fn: (trx: Banco) => Promise<void>) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await fn(trx);
  });
}

/** Sorteio com semente fixa (mulberry32): a mesma sequência a cada execução. */
function sorteio(semente: number) {
  let a = semente >>> 0;
  const proximo = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const inteiro = (min: number, max: number) => min + Math.floor(proximo() * (max - min + 1));
  return { proximo, inteiro, um: <T>(xs: readonly T[]) => xs[inteiro(0, xs.length - 1)]!, chance: (p: number) => proximo() < p };
}

// ---------------------------------------------------------------- o que cada pedido levou (o registro À PARTE do teste)

/**
 * O que o teste pôs em cada pedido, anotado na hora em que fez (não lido do banco): o canal e, item por item, a área do produto
 * (o prato é da cozinha, o café da cafeteria, o refri não vai para a produção), o preço, a quantidade e o que foi cancelado. É a
 * conta independente da frente (B1 da revisão do PR 798): nada aqui repete a consulta do sistema.
 */
type ItemAnotado = { area: "cozinha" | "cafeteria" | null; unitario: number; quantidade: number; cancelado: number };
const anotados = new Map<number, { canal: "loja" | "delivery"; itens: ItemAnotado[] }>();
const AREA_E_PRECO = () =>
  new Map<number, { area: ItemAnotado["area"]; unitario: number }>([
    [prato, { area: "cozinha", unitario: 3000 }],
    [cafe, { area: "cafeteria", unitario: 700 }],
    [refri, { area: null, unitario: 600 }],
  ]);
const anotar = (pedidoId: number, canal: "loja" | "delivery", itens: readonly (readonly [number, number])[]) =>
  anotados.set(pedidoId, { canal, itens: itens.map(([produto, quantidade]) => ({ ...(AREA_E_PRECO().get(produto) ?? { area: null, unitario: 0 }), quantidade, cancelado: 0 })) });
/** A regra da frente, escrita de novo: delivery inteiro; na loja, o que não foi cancelado (todo cancelado: tudo), por área. */
function pesosAnotados(pedidoId: number): [FrenteDoResultado, number][] {
  const a = anotados.get(pedidoId);
  if (!a) throw new Error(`O pedido ${pedidoId} não foi anotado pelo teste.`);
  if (a.canal === "delivery") return [["delivery", 1]];
  const vivos = a.itens.filter((i) => i.quantidade > i.cancelado);
  const conta = (i: ItemAnotado) => i.unitario * (vivos.length ? i.quantidade - i.cancelado : i.quantidade);
  let coz = 0;
  let caf = 0;
  for (const i of vivos.length ? vivos : a.itens) {
    if (i.area === "cozinha") coz += conta(i);
    if (i.area === "cafeteria") caf += conta(i);
  }
  return coz + caf > 0 ? [["cozinha", coz], ["cafeteria", caf]] : [["cozinha", 1]];
}

// ---------------------------------------------------------------- o caminho de verdade do caixa

type Caixa = { ator: Ator; sessaoId: number; dinheiro: number };
async function caixaAberto(): Promise<Caixa> {
  const login = `res.cx.${sufixo}.${++n}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa res ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const ator = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Res ${sufixo} ${n}` })).id;
  const s = await abrirCaixa(db, ator, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
  return { ator, sessaoId: s.sessao!.id, dinheiro: 0 };
}
/** Um pedido de balcão com os itens, enviado à produção (a baixa por ficha técnica, com o custo gravado). Devolve o total. */
async function pedidoEnviado(lista: readonly (readonly [number, number])[]): Promise<{ pedidoId: number; total: number }> {
  // O mesmo produto duas vezes vira um item só (a quantidade somada): um item por produto, na ordem.
  const juntos = new Map<number, number>();
  for (const [produto, q] of lista) juntos.set(produto, (juntos.get(produto) ?? 0) + q);
  const itens = [...juntos.entries()];
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  let rodadaId = 0;
  for (const [produtoId, quantidade] of itens) rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId, quantidade })).rodadaId;
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  anotar(pedidoId, "loja", itens);
  const total = (
    await sql<{ t: string }>`SELECT coalesce(sum(i.total_centavos), 0)::text AS t FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} AND i.total_centavos IS NOT NULL`.execute(db)
  ).rows[0]!.t;
  return { pedidoId, total: Number(total) };
}
type Forma = "dinheiro" | "pix" | "debito" | "credito" | "vale_refeicao" | "conta_funcionario";
async function pagar(cx: Caixa, pedidoId: number, forma: Forma, valorCentavos: number): Promise<{ id: number; forma: Forma; valor: number }> {
  const base = { pedidoId, forma, valorCentavos, chave: ch() };
  const dados =
    forma === "dinheiro"
      ? { ...base, recebidoCentavos: valorCentavos }
      : forma === "conta_funcionario"
        ? { ...base, funcionario: ana }
        : forma === "pix"
          ? base
          : { ...base, bandeira: "Visa", comprovante: `${1000 + (++n % 9000)}` };
  const r = await receberPagamento(db, cx.ator, dados);
  if (forma === "dinheiro") cx.dinheiro += valorCentavos;
  return { id: r.pagamentos.at(-1)!.id, forma, valor: valorCentavos };
}
async function estornar(cx: Caixa, p: { id: number; forma: Forma; valor: number }) {
  await estornarPagamento(db, cx.ator, { pagamentoId: p.id, motivo: "Devolvido no teste", autorizacao: sup });
  if (p.forma === "dinheiro") cx.dinheiro -= p.valor;
}
/** Põe a venda do pedido (os pagamentos e a baixa do estoque) num instante do passado. */
async function venderEm(pedidoId: number, em: Date) {
  await porFora(async (trx) => {
    await sql`UPDATE pedido_pagamento SET em = ${em.toISOString()}::timestamptz WHERE pedido_id = ${pedidoId}`.execute(trx);
    await sql`UPDATE estoque_movimento SET criado_em = ${em.toISOString()}::timestamptz WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)} AND tipo = 'consumo'`.execute(trx);
  });
}
async function devolverEm(pagamentoId: number, em: Date) {
  await porFora(async (trx) => {
    await sql`UPDATE pedido_pagamento_estorno SET em = ${em.toISOString()}::timestamptz WHERE pagamento_id = ${pagamentoId}`.execute(trx);
  });
}
/** Fecha (o dinheiro contado com `diferenca` de sobra ou falta, dentro da tolerância), confere e lança no Faturamento (o worker). */
async function fecharELancar(cx: Caixa, o: { diferenca?: number; fechadaEm?: Date; antes?: () => Promise<void> } = {}) {
  const r = await fecharCaixa(db, cx.ator, { contado: emCedulas(10_000 + cx.dinheiro + (o.diferenca ?? 0)), deixado: {}, envelope: env(), chave: ch() });
  await recontarEnvelopesDoCaixa(db, gerente, r.sessaoId);
  if (o.fechadaEm)
    await porFora(async (trx) => {
      await sql`UPDATE caixa_sessao SET aberta_em = least(aberta_em, ${o.fechadaEm!.toISOString()}::timestamptz - interval '1 hour'), fechada_em = ${o.fechadaEm!.toISOString()}::timestamptz WHERE id = ${r.sessaoId}`.execute(trx);
    });
  await o.antes?.();
  await lancarFechamentosConferidos(worker);
  expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_lancamento WHERE origem_tipo = 'caixa_fechamento' AND origem_id = ${String(r.sessaoId)}`.execute(db)).rows[0]!.n).toBe(1);
}

/** O cartão do totem ou o Pix da loja online, pago no instante `em`, com (no totem) os itens do pedido. Por fora: só neste banco. */
async function semCaixa(o: { em: Date; ponto: "online" | "totem"; forma: "pix" | "credito"; itens: readonly (readonly [number, number])[] }): Promise<number> {
  let pagamentoId = 0;
  await porFora(async (trx) => {
    const pedido = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${unidade}, 'retirada', ${o.ponto === "online" ? "delivery" : "loja"}, ${socio.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const precos = new Map([
      [prato, 3000],
      [cafe, 700],
      [refri, 600],
    ]);
    let valor = 0;
    if (o.itens.length) {
      const rodada = (
        await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, enviada_por, enviada_em) VALUES (${pedido}, 1, 'enviada', ${socio.usuarioId}, ${socio.usuarioId}, ${o.em.toISOString()}::timestamptz) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      for (const [produto, q] of o.itens) {
        const p = precos.get(produto)!;
        valor += p * q;
        const item = (
          await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, origem, lancado_por, unitario_centavos, total_centavos, preco)
            VALUES (${rodada}, ${produto}, ${q}, 'atendente', ${socio.usuarioId}, ${p}, ${p * q}, '{}'::jsonb) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        // O ticket da produção, com o tipo do produto (como o envio faz); o refri não vai para a produção.
        await sql`WITH t AS (INSERT INTO producao_ticket (rodada_id, tipo_producao_id) SELECT ${rodada}, tipo_producao_id FROM produto WHERE id = ${produto} AND tipo_producao_id IS NOT NULL RETURNING id)
          INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao) SELECT t.id, ${item}, ${produto}, ${q}, 'Item' FROM t`.execute(trx);
      }
    } else valor = 2500;
    anotar(pedido, o.ponto === "online" ? "delivery" : "loja", o.itens);
    const lojaPedido = (
      await sql<{ id: number }>`
        INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
        VALUES (${pedido}, ${`res-${randomUUID()}`}, 'retirada', ${valor}, 0, 0, ${valor}, ${o.ponto}, ${o.ponto === "totem" ? 1 : null}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const lp = (
      await sql<{ id: number }>`
        INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo, copia_e_cola, expira_em)
        VALUES (${lojaPedido}, ${o.forma === "pix" ? "pix" : o.ponto === "totem" ? "cartao_presencial" : "cartao"}, 'simulador', ${valor}, 'pago', ${`RS${lojaPedido}X${randomUUID().slice(0, 8)}`.replace(/-/g, "")},
          ${`RS${lojaPedido}P${randomUUID().slice(0, 8)}`.replace(/-/g, "")}, ${valor}, ${o.em.toISOString()}::timestamptz, ${o.em.toISOString()}::timestamptz, 'pago',
          ${o.forma === "pix" ? "00020126-pix-ficticio" : null}, ${o.forma === "pix" ? new Date(o.em.getTime() + 1_800_000).toISOString() : null}::timestamptz) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    pagamentoId = (
      await sql<{ id: number }>`
        INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id, em)
        VALUES (${pedido}, NULL, ${o.forma}, ${valor}, ${`loja-pagamento-res-${lp}`}, NULL, ${lp}, ${o.em.toISOString()}::timestamptz) RETURNING id`.execute(trx)
    ).rows[0]!.id;
  });
  return pagamentoId;
}

// ---------------------------------------------------------------- a conta À PARTE (o que o teste confere)

type Esperado = Map<string, { total: number; porFrente: Record<FrenteDoResultado, number> }>;
const ORDEM: readonly FrenteDoResultado[] = ["cozinha", "cafeteria", "delivery", "comum"];

/**
 * A mesma regra do arredondamento, escrita de novo aqui (não chama o código do sistema): a parte inteira de cada frente e os
 * centavos que sobram para os maiores restos (empate na ordem), com o sinal trocado no valor negativo.
 */
function partesAParte(valor: number, pesos: readonly (readonly [FrenteDoResultado, number])[]): Record<FrenteDoResultado, number> {
  const soma = pesos.reduce((a, [, p]) => a + BigInt(p), 0n);
  const v = BigInt(Math.abs(valor));
  const conta = pesos.map(([f, p]) => ({ f, p: BigInt(p), inteira: (v * BigInt(p)) / soma, resto: (v * BigInt(p)) % soma }));
  let sobra = v - conta.reduce((a, x) => a + x.inteira, 0n);
  const fila = conta.filter((x) => x.p > 0n).sort((a, b) => (a.resto !== b.resto ? (a.resto > b.resto ? -1 : 1) : ORDEM.indexOf(a.f) - ORDEM.indexOf(b.f)));
  for (const x of fila) {
    if (sobra === 0n) break;
    x.inteira += 1n;
    sobra -= 1n;
  }
  const r: Record<FrenteDoResultado, number> = { cozinha: 0, cafeteria: 0, delivery: 0, comum: 0 };
  for (const x of conta) r[x.f] += (valor < 0 ? -1 : 1) * Number(x.inteira);
  for (const f of ORDEM) r[f] += 0;
  return r;
}

/** O resultado esperado de um mês, somado À PARTE das tabelas de origem (SQL e conta próprios do teste). */
async function esperado(mes: string, regime: RegimeDoResultado): Promise<Esperado> {
  const de = `${mes}-01`;
  const ate = (await sql<{ d: string }>`SELECT to_char((${de}::date + interval '1 month' - interval '1 day')::date, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
  const r: Esperado = new Map();
  const somar = (linha: string, valor: number, ps: readonly (readonly [FrenteDoResultado, number])[]) => {
    if (valor === 0) return;
    const a = r.get(linha) ?? { total: 0, porFrente: { cozinha: 0, cafeteria: 0, delivery: 0, comum: 0 } };
    const p = partesAParte(valor, ps);
    a.total += valor;
    for (const f of ORDEM) a.porFrente[f] += p[f];
    r.set(linha, a);
  };
  const doPedido = (id: number | null): [FrenteDoResultado, number][] => (id !== null ? pesosAnotados(id) : [["comum", 1]]);
  const COMUM: [FrenteDoResultado, number][] = [["comum", 1]];
  const lancadas = sql`(SELECT origem_id::int FROM fin_lancamento WHERE origem_tipo = 'caixa_fechamento' AND unidade_id = ${unidade})`;
  const dia = (col: string) => sql`(${sql.ref(col)} AT TIME ZONE ${fuso})::date BETWEEN ${de}::date AND ${ate}::date`;

  // Vendas e devoluções (os pagamentos dos fechamentos lançados e o que os dias sem caixa levaram).
  const vendas = (
    await sql<{ pedido: number; forma: string; v: string }>`
      SELECT p.pedido_id AS pedido, p.forma, p.valor_centavos::text AS v FROM pedido_pagamento p WHERE p.sessao_id IN ${lancadas} AND ${dia("p.em")}
      UNION ALL
      SELECT p.pedido_id, p.forma, (-p.valor_centavos)::text FROM pedido_pagamento_estorno e JOIN pedido_pagamento p ON p.id = e.pagamento_id WHERE e.sessao_id IN ${lancadas} AND ${dia("e.em")}
      UNION ALL
      SELECT f.pedido_id, k.forma, k.valor_centavos::text FROM fin_lancamento_sem_caixa k JOIN fin_sem_caixa_fato f ON f.tipo = k.tipo AND f.pagamento_id = k.pagamento_id
      WHERE f.dia BETWEEN ${de}::date AND ${ate}::date`.execute(db)
  ).rows;
  const ultimo = sql`(SELECT DISTINCT ON (recebivel_id) * FROM fin_recebivel_previsto ORDER BY recebivel_id, versao DESC)`;
  if (regime === "competencia") {
    for (const v of vendas) somar("vendas", Number(v.v), doPedido(v.pedido));
    // As taxas pelo dia do fato.
    const t = (
      await sql<{ fato: string; pedido: number | null; taxa: string | null }>`
        SELECT r.fato, p.pedido_id AS pedido, a.taxa_centavos::text AS taxa FROM fin_recebivel r JOIN ${ultimo} a ON a.recebivel_id = r.id
        LEFT JOIN pedido_pagamento p ON r.fato IN ('pagamento', 'devolucao') AND p.id = r.fato_id
        WHERE r.dia_do_fato BETWEEN ${de}::date AND ${ate}::date`.execute(db)
    ).rows;
    for (const x of t) if (x.taxa !== null) somar("taxas_cartao", -Number(x.taxa), doPedido(x.pedido));
    // O custo da baixa (por movimento) e as perdas.
    const est = (
      await sql<{ tipo: string; pedido: number | null; v: string; areas: string[] }>`
        SELECT m.tipo, CASE WHEN m.origem_tipo = 'pedido' THEN m.origem_id::int END AS pedido,
          (SELECT sum(mi.valor_centavos) FROM estoque_movimento_item mi WHERE mi.movimento_id = m.id)::text AS v,
          ARRAY(SELECT DISTINCT l.area FROM estoque_movimento_linha l WHERE l.movimento_id = m.id) AS areas
        FROM estoque_movimento m
        WHERE ${dia("m.criado_em")} AND m.estorno_de IS NULL AND m.id NOT IN (SELECT estorno_de FROM estoque_movimento WHERE estorno_de IS NOT NULL)
          AND ((m.origem_tipo = 'pedido' AND m.tipo IN ('consumo', 'devolucao')) OR m.tipo = 'perda')`.execute(db)
    ).rows;
    for (const x of est) {
      if (x.tipo === "perda") somar("perdas", Number(x.v), x.areas.length === 1 && (x.areas[0] === "cozinha" || x.areas[0] === "cafeteria") ? [[x.areas[0] as FrenteDoResultado, 1]] : COMUM);
      else somar("custo_baixa", Number(x.v), doPedido(x.pedido));
    }
  } else {
    for (const v of vendas) if (v.forma === "dinheiro" || v.forma === "pix") somar("vendas", Number(v.v), doPedido(v.pedido));
    const t = (
      await sql<{ fato: string; pedido: number | null; bruto: string; taxa: string | null }>`
        SELECT r.fato, p.pedido_id AS pedido, r.bruto_centavos::text AS bruto, a.taxa_centavos::text AS taxa FROM fin_recebivel r JOIN ${ultimo} a ON a.recebivel_id = r.id
        LEFT JOIN pedido_pagamento p ON r.fato IN ('pagamento', 'devolucao') AND p.id = r.fato_id
        WHERE a.data_prevista BETWEEN ${de}::date AND ${ate}::date`.execute(db)
    ).rows;
    for (const x of t) {
      const daVenda = x.fato === "pagamento" || x.fato === "devolucao";
      somar(daVenda ? "vendas" : "conta_funcionarios", Number(x.bruto), daVenda ? doPedido(x.pedido) : COMUM);
      if (x.taxa !== null) somar("taxas_cartao", -Number(x.taxa), daVenda ? doPedido(x.pedido) : COMUM);
    }
    const q = (
      await sql<{ v: string }>`
        SELECT q.valor_centavos::text AS v FROM funcionario_conta_quitacao q WHERE q.sessao_id IN ${lancadas} AND q.forma IN ('dinheiro', 'pix') AND ${dia("q.em")}
        UNION ALL
        SELECT (-q.valor_centavos)::text FROM funcionario_quitacao_estorno e JOIN funcionario_conta_quitacao q ON q.id = e.quitacao_id
        WHERE e.sessao_id IN ${lancadas} AND q.forma IN ('dinheiro', 'pix') AND ${dia("e.em")}`.execute(db)
    ).rows;
    for (const x of q) somar("conta_funcionarios", Number(x.v), COMUM);
  }
  // A sobra ou falta (da apuração do caixa, não das linhas do Faturamento).
  const dif = (
    await sql<{ v: string }>`
      SELECT a.diferenca_centavos::text AS v FROM caixa_apuracao a JOIN caixa_sessao s ON s.id = a.sessao_id
      WHERE s.id IN ${lancadas} AND ${dia("s.fechada_em")}`.execute(db)
  ).rows;
  for (const x of dif) somar("diferenca_caixa", Number(x.v), COMUM);

  // As contas a pagar.
  const comoReparte = (origem: string, rateio: { frente: FrenteDoResultado; centesimos: number }[] | null): [FrenteDoResultado, number][] =>
    origem === "motoboy" ? [["delivery", 1]] : rateio && rateio.length ? rateio.map((x) => [x.frente, x.centesimos]) : COMUM;
  const rateio = sql`(SELECT json_agg(json_build_object('frente', z.frente, 'centesimos', z.centesimos)) FROM fin_conta_pagar_despesa_fixa d JOIN fin_despesa_fixa_rateio z ON z.versao_id = d.despesa_versao_id WHERE d.conta_id = c.id)`;
  const juros = (await sql<{ j: number; m: number; d: number }>`SELECT (SELECT id FROM fin_categoria WHERE chave = 'financeiras.juros') AS j, (SELECT id FROM fin_categoria WHERE chave = 'financeiras.multas') AS m, (SELECT id FROM fin_categoria WHERE chave = 'financeiras.descontos') AS d`.execute(db)).rows[0]!;
  if (regime === "competencia") {
    const contas = (
      await sql<{ origem: string; cat: number; v: string; rateio: { frente: FrenteDoResultado; centesimos: number }[] | null }>`
        SELECT c.origem, v.categoria_id AS cat, v.valor_centavos::text AS v, ${rateio} AS rateio
        FROM fin_conta_pagar c JOIN (SELECT DISTINCT ON (conta_id) * FROM fin_conta_pagar_versao ORDER BY conta_id, versao DESC) v ON v.conta_id = c.id
        WHERE c.unidade_id = ${unidade} AND c.origem <> 'compra' AND to_char(v.competencia, 'YYYY-MM') = ${mes}
          AND c.id NOT IN (SELECT conta_id FROM fin_conta_pagar_cancelamento)`.execute(db)
    ).rows;
    for (const x of contas) somar(`cat.${x.cat}`, -Number(x.v), comoReparte(x.origem, x.rateio));
  }
  const baixas = (
    await sql<{ origem: string; cat: number; p: string; j: string; m: string; d: string; rateio: { frente: FrenteDoResultado; centesimos: number }[] | null }>`
      SELECT c.origem, v.categoria_id AS cat, b.principal_centavos::text AS p, b.juros_centavos::text AS j, b.multa_centavos::text AS m, b.desconto_centavos::text AS d, ${rateio} AS rateio
      FROM fin_conta_pagar_baixa b JOIN fin_conta_pagar c ON c.id = b.conta_id JOIN fin_conta_pagar_versao v ON v.conta_id = b.conta_id AND v.versao = b.versao
      WHERE c.unidade_id = ${unidade} AND b.dia BETWEEN ${de}::date AND ${ate}::date AND b.id NOT IN (SELECT baixa_id FROM fin_conta_pagar_baixa_estorno)
        -- O pagamento pelo sócio (E30 PR 6b) é contado à parte, pelo aporte (abaixo): a conta à parte prova que entra uma vez só.
        AND b.socio_movimento_id IS NULL`.execute(db)
  ).rows;
  for (const x of baixas) {
    const ps = comoReparte(x.origem, x.rateio);
    // A fatura do cartão não soma (as compras dela já entraram); só os juros, a multa e o desconto (E30 PR 6b).
    if (regime === "caixa" && x.origem !== "fatura") somar(`cat.${x.cat}`, -Number(x.p), ps);
    somar(`cat.${juros.j}`, -Number(x.j), ps);
    somar(`cat.${juros.m}`, -Number(x.m), ps);
    somar(`cat.${juros.d}`, Number(x.d), ps);
  }
  if (regime === "caixa") {
    const socio = (
      await sql<{ origem: string; cat: number; v: string; rateio: { frente: FrenteDoResultado; centesimos: number }[] | null }>`
        SELECT c.origem, v.categoria_id AS cat, m.valor_centavos::text AS v, ${rateio} AS rateio
        FROM fin_socio_movimento m JOIN fin_conta_pagar c ON c.id = m.conta_pagar_id
        JOIN (SELECT DISTINCT ON (conta_id) * FROM fin_conta_pagar_versao ORDER BY conta_id, versao DESC) v ON v.conta_id = c.id
        WHERE m.tipo = 'aporte' AND m.dia BETWEEN ${de}::date AND ${ate}::date AND m.id NOT IN (SELECT movimento_id FROM fin_socio_movimento_estorno)`.execute(db)
    ).rows;
    for (const x of socio) somar(`cat.${x.cat}`, -Number(x.v), comoReparte(x.origem, x.rateio));
  }
  // O pró-labore (os aportes e as retiradas ficam fora).
  const pl = (
    await sql<{ v: string }>`
      SELECT valor_centavos::text AS v FROM fin_socio_movimento WHERE tipo = 'pro_labore' AND dia BETWEEN ${de}::date AND ${ate}::date
        AND id NOT IN (SELECT movimento_id FROM fin_socio_movimento_estorno)`.execute(db)
  ).rows;
  for (const x of pl) somar("pro_labore", -Number(x.v), COMUM);
  return r;
}

/** O que o resultado disse, no mesmo formato (sem as linhas fixas zeradas, que o resultado mostra sempre). */
const obtido = (res: ResultadoDoMes) =>
  res.linhas
    .filter((l) => l.registros > 0)
    .map((l) => [l.chave, l.totalCentavos, ...ORDEM.map((f) => l.porFrente[f])] as const)
    .sort((a, b) => a[0].localeCompare(b[0]));
const comoLista = (e: Esperado) =>
  [...e.entries()]
    .filter(([, v]) => v.total !== 0 || ORDEM.some((f) => v.porFrente[f] !== 0))
    .map(([k, v]) => [k, v.total, ...ORDEM.map((f) => v.porFrente[f])] as const)
    .sort((a, b) => a[0].localeCompare(b[0]));

/**
 * As contas de soma que valem para todo resultado: frentes = total; seções, operação e resultado = soma das linhas. Sem
 * `financeiro.socios`, nada abaixo da operação vem (nem linha, nem total, nem o resultado do mês; B2 da revisão do PR 798).
 */
function conferirAsSomas(res: ResultadoDoMes) {
  for (const l of res.linhas) expect(totalDasFrentes(l.porFrente), l.chave).toBe(l.totalCentavos);
  for (const s of ["receitas", "custo", "despesas", "abaixo"] as const) {
    const ls = res.linhas.filter((l) => l.secao === s);
    const t = res.secoes[s];
    if (!t) {
      expect(res.veSocios).toBe(false);
      expect(ls).toEqual([]);
      continue;
    }
    expect(t.totalCentavos, s).toBe(ls.reduce((a, l) => a + l.totalCentavos, 0));
    for (const f of ORDEM) expect(t.porFrente[f], `${s} ${f}`).toBe(ls.reduce((a, l) => a + l.porFrente[f], 0));
  }
  expect(res.operacao.totalCentavos).toBe(res.secoes.receitas.totalCentavos + res.secoes.custo.totalCentavos + res.secoes.despesas.totalCentavos);
  if (!res.veSocios) {
    expect(res.resultado).toBeNull();
    expect(res.secoes.abaixo).toBeNull();
    return;
  }
  const r = res.resultado!;
  const abaixo = res.secoes.abaixo!;
  expect(r.totalCentavos).toBe(res.operacao.totalCentavos + abaixo.totalCentavos);
  for (const f of ORDEM) expect(r.porFrente[f]).toBe(res.operacao.porFrente[f] + abaixo.porFrente[f]);
  expect(totalDasFrentes(r.porFrente)).toBe(r.totalCentavos);
}

/** Todo número abre a origem: a lista soma o número (a linha inteira e cada frente). */
async function conferirAOrigem(res: ResultadoDoMes, quem: Ator) {
  for (const l of res.linhas) {
    const o = await origemDoResultado(app, quem, { mes: res.mes, regime: res.regime, linha: l.chave });
    expect(o.cortado, l.chave).toBe(false);
    expect(o.totalCentavos, l.chave).toBe(l.totalCentavos);
    expect(o.itens.reduce((a, i) => a + i.valorCentavos, 0), l.chave).toBe(l.totalCentavos);
    expect(o.registros, l.chave).toBe(l.registros);
    for (const i of o.itens) expect(totalDasFrentes(i.porFrente), `${l.chave} item`).toBe(i.valorCentavos);
    for (const f of ORDEM) {
      if (l.porFrente[f] === 0) continue;
      const of = await origemDoResultado(app, quem, { mes: res.mes, regime: res.regime, linha: l.chave, frente: f });
      expect(of.totalCentavos, `${l.chave} ${f}`).toBe(l.porFrente[f]);
      expect(of.itens.reduce((a, i) => a + i.porFrente[f], 0), `${l.chave} ${f}`).toBe(l.porFrente[f]);
      expect(of.itens.every((i) => i.porFrente[f] !== 0)).toBe(true);
    }
  }
}

// ---------------------------------------------------------------- os testes

describe("a regra do arredondamento entre as frentes (D112)", () => {
  it("os centavos que sobram vão para os maiores restos, empate na ordem; o negativo é o espelho; nunca sobra nem falta centavo", () => {
    // 100 em três terços: 33,33... cada; sobra 1 centavo, empate nos restos: vai para a cozinha (a primeira).
    expect(repartirEntreFrentes(100, { cozinha: 1, cafeteria: 1, delivery: 1 })).toEqual({ cozinha: 34, cafeteria: 33, delivery: 33, comum: 0 });
    expect(repartirEntreFrentes(-100, { cozinha: 1, cafeteria: 1, delivery: 1 })).toEqual({ cozinha: -34, cafeteria: -33, delivery: -33, comum: 0 });
    // O rateio em centésimos de ponto: 33,33% + 33,33% + 33,34% de R$ 100,01.
    expect(repartirEntreFrentes(10_001, { cozinha: 3333, cafeteria: 3333, delivery: 3334 })).toEqual({ cozinha: 3333, cafeteria: 3333, delivery: 3335, comum: 0 });
    // Maior resto ganha, mesmo depois na ordem: 10 × (1, 2) / 3 = 3,33 e 6,67 → 3 e 7.
    expect(repartirEntreFrentes(10, { cozinha: 1, cafeteria: 2 })).toEqual({ cozinha: 3, cafeteria: 7, delivery: 0, comum: 0 });
    expect(repartirEntreFrentes(0, { cozinha: 1 })).toEqual({ cozinha: 0, cafeteria: 0, delivery: 0, comum: 0 });
    expect(Object.is(repartirEntreFrentes(-1, { cozinha: 1, cafeteria: 1 }).cafeteria, 0)).toBe(true);
    // R$ 1 bilhão vezes um peso grande não perde precisão.
    expect(repartirEntreFrentes(100_000_000_000, { cozinha: 999_999_999, cafeteria: 1 })).toEqual({ cozinha: 99_999_999_900, cafeteria: 100, delivery: 0, comum: 0 });
    expect(() => repartirEntreFrentes(10, {})).toThrow();
    expect(() => repartirEntreFrentes(10, { cozinha: -1, cafeteria: 2 })).toThrow();
    expect(() => repartirEntreFrentes(1.5, { cozinha: 1 })).toThrow();
  });

  it("força bruta (semente fixa): soma exata, cada parte entre o piso e o teto da parte exata, espelho no negativo, igual à conta à parte", () => {
    const s = sorteio(SEMENTE);
    for (let k = 0; k < 20_000; k++) {
      const valor = s.inteiro(-5_000_000, 5_000_000);
      const pesos: Partial<Record<FrenteDoResultado, number>> = {};
      for (const f of ORDEM) if (s.chance(0.6)) pesos[f] = s.chance(0.5) ? s.inteiro(0, 10_000) : s.inteiro(1, 3);
      const soma = Object.values(pesos).reduce((a, b) => a + b, 0);
      if (soma === 0) continue;
      const r = repartirEntreFrentes(valor, pesos);
      expect(totalDasFrentes(r)).toBe(valor);
      for (const f of ORDEM) {
        const exato = (valor * (pesos[f] ?? 0)) / soma;
        expect(r[f]).toBeGreaterThanOrEqual(Math.floor(exato) - (valor < 0 ? 1 : 0));
        expect(r[f]).toBeLessThanOrEqual(Math.ceil(exato) + (valor < 0 ? 0 : 0));
        if (!pesos[f]) expect(r[f]).toBe(0);
      }
      const espelho = repartirEntreFrentes(-valor, pesos);
      for (const f of ORDEM) expect(espelho[f]).toBe(-r[f] + 0);
      expect(r).toEqual(partesAParte(valor, ORDEM.filter((f) => pesos[f] !== undefined).map((f) => [f, pesos[f]!] as const)));
    }
  });
});

describe("quem vê (decisão 0041; R6)", () => {
  it("os sócios, o administrador, o financeiro e o programador veem; o gerente, o caixa, o supervisor, o atendente, a cozinha, o motoboy e o contador são recusados, com a recusa na auditoria", { timeout: 120_000 }, async () => {
    for (const quem of [dono, socio, adm, financeiro, programador]) {
      const r = await resultadoDoMes(app, quem, {});
      expect(r.mes).toBe(mesAtual);
      expect(r.regime).toBe("competencia");
      expect(r.veSocios, String(quem.cargoAtivo)).toBe(quem === dono || quem === socio || quem === programador);
      expect(r.proLaborePorSocio === null, String(quem.cargoAtivo)).toBe(!r.veSocios);
    }
    for (const cargo of ["gerente", "caixa", "supervisor", "atendente", "cozinheira", "motoboy", "contador"]) {
      const quem = await atorDoCargo(db, cargo);
      const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${quem.usuarioId} AND resultado = 'recusado' AND acao = 'financeiro.ver'`.execute(db)).rows[0]!.n;
      expect((await erroDe(resultadoDoMes(app, quem, {}))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(origemDoResultado(app, quem, { mes: mesAtual, regime: "competencia", linha: "vendas" }))).codigo, cargo).toBe("sem_permissao");
      // A permissão vem antes do filtro: o pedido inválido também é 403 (e não diz nada do formato).
      expect((await erroDe(resultadoDoMes(app, quem, { mes: "x" }))).codigo, cargo).toBe("sem_permissao");
      const depois = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${quem.usuarioId} AND resultado = 'recusado' AND acao = 'financeiro.ver'`.execute(db)).rows[0]!.n;
      expect(depois - antes, cargo).toBe(3);
    }
    expect((await erroDe(resultadoDoMes(app, null, {}))).codigo).toBe("nao_autenticado");
    // O mês: no formato, de 2020 em diante, não no futuro.
    expect((await erroDe(resultadoDoMes(app, financeiro, { mes: "2026-13" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(resultadoDoMes(app, financeiro, { mes: "2019-12" }))).message).toContain("2020");
    expect((await erroDe(resultadoDoMes(app, financeiro, { mes: outroMes(mesAtual, 1) }))).message).toContain("ainda não começou");
    expect((await erroDe(resultadoDoMes(app, financeiro, { regime: "outro" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(resultadoDoMes(app, financeiro, { mes: mesAtual, extra: 1 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoResultado(app, financeiro, { mes: mesAtual, regime: "competencia", linha: "cat.x" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoResultado(app, financeiro, { mes: mesAtual, regime: "competencia", linha: "cat.999999" }))).codigo).toBe("nao_encontrado");
    // A linha que não existe no regime.
    expect((await erroDe(origemDoResultado(app, financeiro, { mes: mesAtual, regime: "competencia", linha: "faturas_empresas" }))).message).toContain("competência");
    expect((await erroDe(origemDoResultado(app, financeiro, { mes: mesAtual, regime: "caixa", linha: "custo_baixa" }))).message).toContain("caixa");
  });

  it("o pró-labore: os sócios veem o nome de cada um e abrem a origem; o estornado não conta; aportes e retiradas ficam fora", { timeout: 60_000 }, async () => {
    const d = `${mesAtual}-01`;
    await lancarMovimentoDoSocio(app, socio, { chave: ch(), socioId: dono.usuarioId, tipo: "pro_labore", valorCentavos: 300_000, dia: d, contaFinanceiraId: banco, descricao: "Pró-labore do mês" });
    await lancarMovimentoDoSocio(app, socio, { chave: ch(), socioId: socio.usuarioId, tipo: "pro_labore", valorCentavos: 250_000, dia: d, contaFinanceiraId: banco, descricao: "Pró-labore do mês" });
    // O pró-labore estornado não conta.
    const errado = await lancarMovimentoDoSocio(app, socio, { chave: ch(), socioId: dono.usuarioId, tipo: "pro_labore", valorCentavos: 999_999, dia: d, contaFinanceiraId: banco, descricao: "Pró-labore lançado errado" });
    await estornarMovimentoDoSocio(app, socio, { id: errado.id, motivo: "Lançado errado" });
    const deSocio = await resultadoDoMes(app, socio, { mes: mesAtual });
    expect(deSocio.proLaborePorSocio!.find((p) => p.socioId === dono.usuarioId)!.totalCentavos).toBe(-300_000);
    const linha = deSocio.linhas.find((l) => l.chave === "pro_labore")!;
    expect(linha.secao).toBe("abaixo");
    expect(linha.porFrente.comum).toBe(linha.totalCentavos);
    expect(deSocio.proLaborePorSocio!.map((p) => p.socioId).sort()).toEqual([dono.usuarioId, socio.usuarioId].sort());
    expect(deSocio.proLaborePorSocio!.reduce((a, p) => a + p.totalCentavos, 0)).toBe(linha.totalCentavos);
    const o = await origemDoResultado(app, socio, { mes: mesAtual, regime: "competencia", linha: "pro_labore" });
    expect(o.itens.some((i) => i.descricao.includes(dono.nome))).toBe(true);
    // Os aportes e as retiradas ficam fora do resultado (H19).
    const antes = await resultadoDoMes(app, socio, { mes: mesAtual });
    await lancarMovimentoDoSocio(app, socio, { chave: ch(), socioId: dono.usuarioId, tipo: "aporte", valorCentavos: 1_000_000, dia: d, contaFinanceiraId: banco, descricao: "Aporte de giro" });
    await lancarMovimentoDoSocio(app, socio, { chave: ch(), socioId: dono.usuarioId, tipo: "retirada", valorCentavos: 700_000, dia: d, contaFinanceiraId: banco, descricao: "Retirada" });
    for (const regime of ["competencia", "caixa"] as const) {
      const a = regime === "competencia" ? antes : await resultadoDoMes(app, socio, { mes: mesAtual, regime });
      await lancarMovimentoDoSocio(app, socio, { chave: ch(), socioId: socio.usuarioId, tipo: "aporte", valorCentavos: 5, dia: d, contaFinanceiraId: banco, descricao: "Aporte" });
      const b = await resultadoDoMes(app, socio, { mes: mesAtual, regime });
      expect(b.resultado).toEqual(a.resultado);
    }
  });

  it("R6 (B2 da revisão do PR 798): para o financeiro e o administrador, a resposta para no resultado da operação; nenhum número permite calcular o pró-labore (nem os investimentos)", { timeout: 90_000 }, async () => {
    const equipamentos = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'investimentos.equipamentos'`.execute(db)).rows[0]!.id;
    for (const regime of ["competencia", "caixa"] as const) {
      const antes = { fin: await resultadoDoMes(app, financeiro, { mes: mesAtual, regime }), adm: await resultadoDoMes(app, adm, { mes: mesAtual, regime }) };
      // Um pró-labore e um investimento novos no mês: o que o financeiro e o administrador recebem NÃO muda em nada.
      await lancarMovimentoDoSocio(app, socio, { chave: ch(), socioId: dono.usuarioId, tipo: "pro_labore", valorCentavos: 123_457, dia: hoje, contaFinanceiraId: banco, descricao: "Pró-labore a mais" });
      const forno = await lancarContaAPagar(app, financeiro, { chave: ch(), categoriaId: equipamentos, descricao: `Forno ${regime} ${sufixo}`, competencia: mesAtual, parcelas: [{ vencimento: hoje, valorCentavos: 88_888 }] });
      await aprovarContaAPagar(app, socio, { id: forno.id, versao: 1 });
      await pagarContaAPagar(app, financeiro, { chave: ch(), id: forno.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 88_888 });
      for (const [quem, a] of [
        [financeiro, antes.fin],
        [adm, antes.adm],
      ] as const) {
        const depois = await resultadoDoMes(app, quem, { mes: mesAtual, regime });
        expect(depois, `${quem.cargoAtivo} ${regime}`).toEqual(a);
        expect(depois.resultado).toBeNull();
        expect(depois.secoes.abaixo).toBeNull();
        expect(depois.proLaborePorSocio).toBeNull();
        expect(depois.linhas.some((l) => l.secao === "abaixo" || l.chave === "pro_labore" || l.chave === `cat.${equipamentos}`)).toBe(false);
        // Nenhum valor do pró-labore nem o nome dos sócios em lugar nenhum da resposta.
        const json = JSON.stringify(depois);
        for (const v of ["123457", "88888", dono.nome, socio.nome]) expect(json).not.toContain(v);
        // A origem das linhas de baixo é recusada (com a recusa na auditoria).
        for (const linha of ["pro_labore", `cat.${equipamentos}`]) expect((await erroDe(origemDoResultado(app, quem, { mes: mesAtual, regime, linha }))).codigo).toBe("sem_permissao");
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${quem.usuarioId} AND resultado = 'recusado' AND acao = 'financeiro.socios'`.execute(db)).rows[0]!.n).toBeGreaterThan(0);
        conferirAsSomas(depois);
      }
      // O sócio vê as duas linhas e o resultado do mês com elas.
      const doSocio = await resultadoDoMes(app, socio, { mes: mesAtual, regime });
      expect(doSocio.resultado!.totalCentavos).toBe(doSocio.operacao.totalCentavos + doSocio.secoes.abaixo!.totalCentavos);
      expect(doSocio.linhas.find((l) => l.chave === `cat.${equipamentos}`)!.totalCentavos).toBeLessThanOrEqual(-88_888);
      conferirAsSomas(doSocio);
    }
  });
});

describe("os casos de borda", () => {
  it("o mês sem dados: as linhas fixas zeradas, sem linha do plano, a sorveteria e as pendências zeradas; a origem vazia", { timeout: 60_000 }, async () => {
    for (const regime of ["competencia", "caixa"] as const) {
      const r = await resultadoDoMes(app, financeiro, { mes: "2021-03", regime });
      expect(r.de).toBe("2021-03-01");
      expect(r.ate).toBe("2021-03-31");
      expect(r.mesAberto).toBe(false);
      expect(r.linhas.every((l) => l.totalCentavos === 0 && l.registros === 0 && !l.chave.startsWith("cat."))).toBe(true);
      expect(r.linhas.map((l) => l.chave)).toEqual(regime === "competencia" ? ["vendas", "diferenca_caixa", "custo_baixa", "perdas", "taxas_cartao"] : ["vendas", "conta_funcionarios", "faturas_empresas", "diferenca_caixa", "taxas_cartao"]);
      expect(r.operacao).toEqual({ porFrente: { cozinha: 0, cafeteria: 0, delivery: 0, comum: 0 }, totalCentavos: 0 });
      expect(r.resultado).toBeNull();
      const s = await resultadoDoMes(app, socio, { mes: "2021-03", regime });
      expect(s.linhas.at(-1)!.chave).toBe("pro_labore");
      expect(s.resultado).toEqual({ porFrente: { cozinha: 0, cafeteria: 0, delivery: 0, comum: 0 }, totalCentavos: 0 });
      expect(r.sorveteria).toEqual({ totalCentavos: 0, dias: 0 });
      expect(r.pendencias).toEqual({ fechamentosEsperando: 0, cartaoSemTaxa: { quantidade: 0, brutoCentavos: 0 }, cartaoCalculando: 0 });
      expect(r.comprasDoEstoque).toEqual(regime === "competencia" ? { totalCentavos: 0, contas: 0 } : null);
      const o = await origemDoResultado(app, financeiro, { mes: "2021-03", regime, linha: "vendas" });
      expect(o).toMatchObject({ itens: [], totalCentavos: 0, registros: 0, cortado: false });
      conferirAsSomas(r);
    }
    // Fevereiro de ano bissexto.
    expect((await resultadoDoMes(app, financeiro, { mes: "2024-02" })).ate).toBe("2024-02-29");
  });

  it("a virada do mês no fuso da loja: 23:59:59,999 do último dia fica no mês; 00:00 do dia 1, no seguinte (venda e custo)", { timeout: 120_000 }, async () => {
    // Dois meses que já passaram (nada mais do arquivo cai neles).
    const mes = "2025-06";
    const seguinte = "2025-07";
    const cx = await caixaAberto();
    const a = await pedidoEnviado([[prato, 1]]);
    await pagar(cx, a.pedidoId, "pix", a.total);
    const b = await pedidoEnviado([[cafe, 2]]);
    await pagar(cx, b.pedidoId, "pix", b.total);
    const fimDoMes = new Date((await naLoja("2025-07-01", "00:00")).getTime() - 1);
    const comeco = await naLoja("2025-07-01", "00:00");
    await venderEm(a.pedidoId, fimDoMes);
    await venderEm(b.pedidoId, comeco);
    expect(await diaDaLoja(fimDoMes)).toBe("2025-06-30");
    await fecharELancar(cx, { fechadaEm: await naLoja("2025-07-01", "10:00") });
    // Um fechamento do mês que ainda não entrou no Faturamento (fechado, sem o lançamento): a venda dele não aparece; a pendência, sim.
    const outro = await caixaAberto();
    const c = await pedidoEnviado([[prato, 1]]);
    await pagar(outro, c.pedidoId, "pix", c.total);
    await venderEm(c.pedidoId, await naLoja("2025-06-15", "12:00"));
    const fechado = await fecharCaixa(db, outro.ator, { contado: emCedulas(10_000), deixado: {}, envelope: env(), chave: ch() });
    await porFora(async (trx) => void (await sql`UPDATE caixa_sessao SET aberta_em = ${(await naLoja("2025-06-15", "08:00")).toISOString()}::timestamptz, fechada_em = ${(await naLoja("2025-06-15", "18:00")).toISOString()}::timestamptz WHERE id = ${fechado.sessaoId}`.execute(trx)));
    const junho = await resultadoDoMes(app, financeiro, { mes });
    expect(junho.pendencias.fechamentosEsperando).toBe(1);
    const julho = await resultadoDoMes(app, financeiro, { mes: seguinte });
    const vendas = (r: ResultadoDoMes) => r.linhas.find((l) => l.chave === "vendas")!;
    const custo = (r: ResultadoDoMes) => r.linhas.find((l) => l.chave === "custo_baixa")!;
    expect(vendas(junho)).toMatchObject({ totalCentavos: 3000, porFrente: { cozinha: 3000, cafeteria: 0, delivery: 0, comum: 0 }, registros: 1 });
    expect(vendas(julho)).toMatchObject({ totalCentavos: 1400, porFrente: { cozinha: 0, cafeteria: 1400, delivery: 0, comum: 0 }, registros: 1 });
    // O custo gravado na baixa: 150 g de carne a 1 centavo; 2 × 10 g de café a 5 centavos.
    // O custo entra pela baixa do estoque, mesmo com o fechamento do caixa ainda fora do Faturamento (D125): a pendência avisa.
    expect(custo(junho)).toMatchObject({ totalCentavos: -300, porFrente: { cozinha: -300, cafeteria: 0, delivery: 0, comum: 0 }, registros: 2 });
    expect(custo(julho)).toMatchObject({ totalCentavos: -100, porFrente: { cozinha: 0, cafeteria: -100, delivery: 0, comum: 0 } });
    // O dia de cada registro é o dia da loja (no fuso dela), na lista da origem também.
    const dias = async (m: string, linha: string) => (await origemDoResultado(app, financeiro, { mes: m, regime: "competencia", linha })).itens.map((i) => i.dia);
    expect(await dias(mes, "vendas")).toEqual(["2025-06-30"]);
    expect(await dias(seguinte, "vendas")).toEqual(["2025-07-01"]);
    expect(await dias(mes, "custo_baixa")).toEqual(["2025-06-15", "2025-06-30"]);
    expect(await dias(seguinte, "custo_baixa")).toEqual(["2025-07-01"]);
    // No caixa (o Pix entra no dia), igual.
    expect(vendas(await resultadoDoMes(app, financeiro, { mes, regime: "caixa" })).totalCentavos).toBe(3000);
    expect(vendas(await resultadoDoMes(app, financeiro, { mes: seguinte, regime: "caixa" })).totalCentavos).toBe(1400);
    // A mesma conta do Faturamento: a soma das linhas lançadas do mês.
    const linhas = (await sql<{ v: string }>`SELECT coalesce(sum(valor_centavos), 0)::text AS v FROM fin_lancamento_linha WHERE tipo IN ('venda', 'estorno_venda') AND competencia BETWEEN '2025-06-01' AND '2025-06-30'`.execute(db)).rows[0]!.v;
    expect(Number(linhas)).toBe(3000);
    conferirAsSomas(junho);
    await conferirAOrigem(junho, financeiro);
  });

  it("a venda devolvida em outro mês: na competência, a venda num mês e a devolução no outro; no caixa, o dinheiro igual e o cartão no dia em que cai (a devolução cai junto)", { timeout: 120_000 }, async () => {
    const cx = await caixaAberto();
    const a = await pedidoEnviado([[prato, 1]]);
    const din = await pagar(cx, a.pedidoId, "dinheiro", a.total);
    const b = await pedidoEnviado([[prato, 1]]);
    const cred = await pagar(cx, b.pedidoId, "credito", b.total);
    await estornar(cx, din);
    await estornar(cx, cred);
    await venderEm(a.pedidoId, await naLoja("2025-03-20", "12:00"));
    await venderEm(b.pedidoId, await naLoja("2025-03-20", "12:00"));
    await devolverEm(din.id, await naLoja("2025-04-02", "12:00"));
    await devolverEm(cred.id, await naLoja("2025-04-02", "12:00"));
    await fecharELancar(cx, { fechadaEm: await naLoja("2025-04-02", "18:00") });
    await lancarValoresAReceber(worker);
    const linha = (r: ResultadoDoMes, k: string) => r.linhas.find((l) => l.chave === k)!;
    const marco = await resultadoDoMes(app, financeiro, { mes: "2025-03" });
    const abril = await resultadoDoMes(app, financeiro, { mes: "2025-04" });
    expect(linha(marco, "vendas").totalCentavos).toBe(6000);
    expect(linha(abril, "vendas").totalCentavos).toBe(-6000);
    // A taxa do crédito (3,19% de R$ 30,00 = 95,7 → 96) sai em março e volta em abril.
    expect(linha(marco, "taxas_cartao").totalCentavos).toBe(-96);
    expect(linha(abril, "taxas_cartao").totalCentavos).toBe(96);
    // No caixa: o dinheiro entra em março e sai em abril; o crédito cai em 30 dias (19/04) e a devolução cai junto: zero em abril.
    const marcoCaixa = await resultadoDoMes(app, financeiro, { mes: "2025-03", regime: "caixa" });
    const abrilCaixa = await resultadoDoMes(app, financeiro, { mes: "2025-04", regime: "caixa" });
    expect(linha(marcoCaixa, "vendas").totalCentavos).toBe(3000);
    expect(linha(abrilCaixa, "vendas").totalCentavos).toBe(-3000);
    const origemAbril = await origemDoResultado(app, financeiro, { mes: "2025-04", regime: "caixa", linha: "vendas" });
    expect(origemAbril.itens.filter((i) => i.descricao.includes("Crédito")).map((i) => [i.tipo, i.valorCentavos, i.dia])).toEqual([
      ["devolucao", -3000, "2025-04-19"],
      ["venda", 3000, "2025-04-19"],
    ]);
    expect(linha(abrilCaixa, "taxas_cartao").totalCentavos).toBe(0);
    for (const r of [marco, abril, marcoCaixa, abrilCaixa]) conferirAsSomas(r);
  });

  it("a despesa fixa rateada (centésimos de ponto), a sem rateio e a conta avulsa (comum) e o motoboy (delivery); a compra do estoque fora da competência e dentro do caixa", { timeout: 120_000 }, async () => {
    // Seis meses atrás (a conta do mês da despesa fixa vai até 12 meses para trás; a força bruta usa os três últimos).
    const mes = outroMes(mesAtual, -6);
    const seguinte = outroMes(mesAtual, -5);
    const energia = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'`.execute(db)).rows[0]!.id;
    const aluguel = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'ocupacao.aluguel'`.execute(db)).rows[0]!.id;
    const motoboys = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'taxas.motoboys'`.execute(db)).rows[0]!.id;
    const comRateio = await lancarDespesaFixa(app, adm, {
      chave: ch(),
      categoriaId: aluguel,
      fornecedorId: fornecedor,
      descricao: `Aluguel ${sufixo}`,
      valorCentavos: 1_000_001,
      diaVencimento: 10,
      repetir: false,
      rateio: [
        { frente: "cozinha", centesimos: 3333 },
        { frente: "cafeteria", centesimos: 3333 },
        { frente: "delivery", centesimos: 3334 },
      ],
    });
    const semRateio = await lancarDespesaFixa(app, adm, { chave: ch(), categoriaId: energia, fornecedorId: null, descricao: `Energia ${sufixo}`, valorCentavos: 50_000, diaVencimento: 5, repetir: false, rateio: [] });
    for (const d of [comRateio, semRateio]) {
      await aprovarDespesaFixa(app, socio, { id: d.id, versao: 1 });
      await lancarContaDoMesDaDespesaFixa(app, adm, { chave: ch(), id: d.id, versao: 1, mes });
    }
    const avulsa = await lancarContaAPagar(app, financeiro, { chave: ch(), categoriaId: energia, descricao: `Energia avulsa ${sufixo}`, competencia: mes, parcelas: [{ vencimento: `${mes}-20`, valorCentavos: 3_333 }] });
    // O motoboy: a conta da prestação (PR 8), gravada por fora só neste banco.
    await porFora(async (trx) => {
      const c = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (${unidade}, 'motoboy', ${financeiro.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      const v = (
        await sql<{ id: string }>`INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por)
          VALUES (${c}, 1, ${motoboys}, 'Prestação do motoboy', ${`${mes}-01`}::date, 4500, 1, ${ch()}, ${financeiro.usuarioId}) RETURNING id::text AS id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES (${v}::bigint, 1, ${`${mes}-15`}::date, 4500)`.execute(trx);
    });
    // O equipamento (investimento): abaixo do resultado da operação (D123).
    const equipamentos = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'investimentos.equipamentos'`.execute(db)).rows[0]!.id;
    await lancarContaAPagar(app, financeiro, { chave: ch(), categoriaId: equipamentos, descricao: `Forno ${sufixo}`, competencia: mes, parcelas: [{ vencimento: `${mes}-25`, valorCentavos: 50_000 }] });
    const r = await resultadoDoMes(app, socio, { mes });
    const da = (cat: number) => r.linhas.find((l) => l.chave === `cat.${cat}`)!;
    expect(da(equipamentos)).toMatchObject({ secao: "abaixo", totalCentavos: -50_000, porFrente: { cozinha: 0, cafeteria: 0, delivery: 0, comum: -50_000 } });
    expect(r.resultado!.totalCentavos).toBe(r.operacao.totalCentavos - 50_000);
    // 1.000.001 × 33,33% = 333.300,3333 → 333.300 (resto 0,3333); × 33,34% = 333.400,3334 → 333.400 (resto 0,3334); sobra 1
    // centavo, que vai para o maior resto: o delivery.
    expect(da(aluguel)).toMatchObject({ totalCentavos: -1_000_001, porFrente: { cozinha: -333_300, cafeteria: -333_300, delivery: -333_401, comum: 0 }, secao: "despesas", grupo: "Ocupação" });
    expect(da(energia)).toMatchObject({ totalCentavos: -53_333, porFrente: { cozinha: 0, cafeteria: 0, delivery: 0, comum: -53_333 }, registros: 2 });
    expect(da(motoboys)).toMatchObject({ totalCentavos: -4_500, porFrente: { cozinha: 0, cafeteria: 0, delivery: -4_500, comum: 0 }, grupo: "Taxas e tarifas" });
    const o = await origemDoResultado(app, financeiro, { mes, regime: "competencia", linha: `cat.${aluguel}` });
    expect(o.itens.map((i) => i.reparte)).toEqual(["rateio"]);
    conferirAsSomas(r);
    await conferirAOrigem(r, socio);

    // Pagamento com juros, multa e desconto, no caixa: o coberto na categoria da conta; juros, multa e desconto nas fixas.
    const aprovada = await aprovarContaAPagar(app, socio, { id: avulsa.id, versao: 1 });
    await pagarContaAPagar(app, financeiro, { chave: ch(), id: aprovada.id, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: `${seguinte}-03`, valorCentavos: 3_333, jurosCentavos: 50, multaCentavos: 70, descontoCentavos: 10 });
    const outubro = await resultadoDoMes(app, financeiro, { mes: seguinte, regime: "caixa" });
    const outubroComp = await resultadoDoMes(app, financeiro, { mes: seguinte });
    const chave = async (k: string) => (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = ${k}`.execute(db)).rows[0]!.id;
    const linha = (res: ResultadoDoMes, cat: number) => res.linhas.find((l) => l.chave === `cat.${cat}`)?.totalCentavos ?? 0;
    expect(linha(outubro, energia)).toBe(-3_333);
    expect(linha(outubroComp, energia)).toBe(0);
    for (const res of [outubro, outubroComp]) {
      expect(linha(res, await chave("financeiras.juros"))).toBe(-50);
      expect(linha(res, await chave("financeiras.multas"))).toBe(-70);
      expect(linha(res, await chave("financeiras.descontos"))).toBe(10);
    }

    // A compra recebida no estoque (PR 6): fora da competência (entra no custo pela baixa), dentro do caixa quando paga.
    const e = await registrarEntrada(app, gerente, { fornecedorId: fornecedor, notaNumero: `NF-${++n}`, notaData: `${mes}-12`, itens: [{ ingredienteId: carne, quantidade: "1000", local: "guardado", valorCentavos: 12_000 }] });
    await lancarComprasRecebidas(worker);
    const contaDaCompra = (await sql<{ id: number }>`SELECT conta_id AS id FROM fin_conta_pagar_compra WHERE movimento_id = ${e.movimentoId}::bigint`.execute(db)).rows[0]!.id;
    const setembro = await resultadoDoMes(app, socio, { mes });
    expect(setembro.comprasDoEstoque).toEqual({ totalCentavos: 12_000, contas: 1 });
    expect(setembro.resultado).toEqual(r.resultado);
    await aprovarContaAPagar(app, socio, { id: contaDaCompra, versao: 1 });
    await pagarContaAPagar(app, financeiro, { chave: ch(), id: contaDaCompra, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: `${seguinte}-05`, valorCentavos: 12_000 });
    const comida = await chave("custo.comida");
    const comCompra = await resultadoDoMes(app, financeiro, { mes: seguinte, regime: "caixa" });
    expect(comCompra.linhas.find((l) => l.chave === `cat.${comida}`)).toMatchObject({ totalCentavos: -12_000, secao: "custo" });
    conferirAsSomas(comCompra);
  });

  it("a sorveteria fica à parte: nunca entra nas linhas, nas seções nem no resultado; a origem abre os dias dela", { timeout: 60_000 }, async () => {
    const antes = await resultadoDoMes(app, financeiro, {});
    const sup1 = await atorDoCargo(db, "supervisor", sup.login);
    const formas = { dinheiro: 10_000, pix: 5_000, debito: 0, credito: 2_345, vale_refeicao: 0, vale_alimentacao: 0 };
    await lancarDiaDaSorveteria(db, sup1, { dia: hoje, totalCentavos: 17_345, atendimentos: 20, formas, pesoGramas: null, versaoVista: 0 });
    const depois = await resultadoDoMes(app, financeiro, {});
    expect(depois.sorveteria).toEqual({ totalCentavos: antes.sorveteria.totalCentavos + 17_345, dias: 1 });
    expect(depois.resultado).toEqual(antes.resultado);
    expect(depois.linhas).toEqual(antes.linhas);
    const o = await origemDoResultado(app, financeiro, { mes: mesAtual, regime: "competencia", linha: "sorveteria" });
    expect(o).toMatchObject({ totalCentavos: depois.sorveteria.totalCentavos, registros: 1 });
    expect(o.itens[0]).toMatchObject({ tipo: "sorveteria", dia: hoje, valorCentavos: 17_345 });
  });
});

describe("revisão do PR 798", () => {
  /** A venda num instante do passado, com a baixa E a volta ao estoque do cancelamento. */
  const tudoEm = async (pedidoId: number, em: Date) => {
    await venderEm(pedidoId, em);
    await porFora(async (trx) => void (await sql`UPDATE estoque_movimento SET criado_em = ${em.toISOString()}::timestamptz WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}`.execute(trx)));
  };
  const itemDo = async (pedidoId: number, produto: number) =>
    (await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoId} AND i.produto_id = ${produto}`.execute(db)).rows[0]!.id;
  const cancelarTudo = async (pedidoId: number, produto: number, quantidade?: number) =>
    cancelarItemEnviado(db, atendente, { pedidoId, pedidoItemId: await itemDo(pedidoId, produto), ...(quantidade ? { quantidade } : {}), materialServe: true, motivoTipo: "cliente_trocou", motivo: "Trocou no teste", chave: ch() });
  const doPedido = async (mes: string, regime: RegimeDoResultado, linha: string, pedidoId: number) =>
    (await origemDoResultado(app, socio, { mes, regime, linha })).itens.filter((i) => i.pedidoId === pedidoId).map((i) => [i.tipo, i.valorCentavos, i.porFrente]);

  it("B1: o item cancelado não pesa na frente (1 prato e 4 cafés cancelados: tudo da cozinha, a venda e o custo)", { timeout: 120_000 }, async () => {
    const cx = await caixaAberto();
    const p = await pedidoEnviado([
      [prato, 1],
      [cafe, 4],
    ]);
    await cancelarTudo(p.pedidoId, cafe, 4);
    await pagar(cx, p.pedidoId, "pix", 3000);
    await tudoEm(p.pedidoId, await naLoja("2025-01-15", "12:00"));
    await fecharELancar(cx, { fechadaEm: await naLoja("2025-01-15", "18:00") });
    const r = await resultadoDoMes(app, socio, { mes: "2025-01" });
    const l = (k: string) => r.linhas.find((x) => x.chave === k)!;
    expect(l("vendas")).toMatchObject({ totalCentavos: 3000, porFrente: { cozinha: 3000, cafeteria: 0, delivery: 0, comum: 0 } });
    // A baixa (o prato e os 4 cafés) e a volta dos 4 cafés ao estoque: o que sobra é o custo do prato, todo na cozinha.
    const custo = l("custo_baixa");
    expect(custo.totalCentavos).toBeLessThan(0);
    expect(custo.porFrente).toEqual({ cozinha: custo.totalCentavos, cafeteria: 0, delivery: 0, comum: 0 });
    for (const regime of ["competencia", "caixa"] as const) conferirAsSomas(await resultadoDoMes(app, socio, { mes: "2025-01", regime }));
  });

  it("L2: a frente é a do tipo de produção da época da venda (o ticket), mesmo que o produto mude de tipo depois", { timeout: 90_000 }, async () => {
    const t = (await sql<{ cat: number; chapa: number; barista: number }>`
      SELECT (SELECT categoria_id FROM produto WHERE id = ${prato}) AS cat, (SELECT tipo_producao_id FROM produto WHERE id = ${prato}) AS chapa,
        (SELECT tipo_producao_id FROM produto WHERE id = ${cafe}) AS barista`.execute(db)).rows[0]!;
    const lanche = (await salvarProduto(db, socio, { nome: `Lanche L2 ${sufixo}`, categoriaId: t.cat, precoCentavos: 2000, tipoProducaoId: t.chapa, tempoPreparoMin: 5 })).id;
    await salvarFicha(db, socio, { tipo: "produto", produtoId: lanche, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "10" }] } });
    const cx = await caixaAberto();
    const p = await pedidoEnviado([[lanche, 1]]);
    await pagar(cx, p.pedidoId, "pix", 2000);
    await tudoEm(p.pedidoId, await naLoja("2025-02-10", "12:00"));
    await fecharELancar(cx, { fechadaEm: await naLoja("2025-02-10", "18:00") });
    const vendas = async () => (await doPedido("2025-02", "competencia", "vendas", p.pedidoId))[0];
    expect(await vendas()).toEqual(["venda", 2000, { cozinha: 2000, cafeteria: 0, delivery: 0, comum: 0 }]);
    // Depois, o produto passa para o tipo da cafeteria: a venda de fevereiro continua da cozinha.
    await porFora(async (trx) => void (await sql`UPDATE produto SET tipo_producao_id = ${t.barista} WHERE id = ${lanche}`.execute(trx)));
    expect(await vendas()).toEqual(["venda", 2000, { cozinha: 2000, cafeteria: 0, delivery: 0, comum: 0 }]);
  });

  it("D113: o item com tickets de áreas diferentes (o combo) segue o resto do pedido", { timeout: 90_000 }, async () => {
    const cx = await caixaAberto();
    const p = await pedidoEnviado([[prato, 1]]);
    // O combo (gravado por fora, só neste banco): um item de R$ 20,00 que foi para a chapa e para a cafeteria.
    await porFora(async (trx) => {
      const r = (await sql<{ rodada: number; chapa: number; barista: number }>`
        SELECT i.rodada_id AS rodada, (SELECT tipo_producao_id FROM produto WHERE id = ${prato}) AS chapa, (SELECT tipo_producao_id FROM produto WHERE id = ${cafe}) AS barista
        FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${p.pedidoId} LIMIT 1`.execute(trx)).rows[0]!;
      const combo = (await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, origem, lancado_por, unitario_centavos, total_centavos, preco)
        VALUES (${r.rodada}, ${refri}, 1, 'atendente', ${atendente.usuarioId}, 2000, 2000, '{}'::jsonb) RETURNING id`.execute(trx)).rows[0]!.id;
      const chapa = (await sql<{ id: number }>`SELECT id FROM producao_ticket WHERE rodada_id = ${r.rodada} AND tipo_producao_id = ${r.chapa}`.execute(trx)).rows[0]!.id;
      const barista = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${r.rodada}, ${r.barista}) RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao) VALUES (${chapa}, ${combo}, ${refri}, 1, 'Combo'), (${barista}, ${combo}, ${refri}, 1, 'Combo')`.execute(trx);
    });
    await pagar(cx, p.pedidoId, "pix", 5000);
    await tudoEm(p.pedidoId, await naLoja("2025-10-15", "12:00"));
    await fecharELancar(cx, { fechadaEm: await naLoja("2025-10-15", "18:00") });
    // O combo não tem uma área só: segue o prato (cozinha), e a venda inteira é da cozinha.
    expect(await doPedido("2025-10", "competencia", "vendas", p.pedidoId)).toEqual([["venda", 5000, { cozinha: 5000, cafeteria: 0, delivery: 0, comum: 0 }]]);
  });

  it("B1: a venda paga e cancelada depois, com a devolução no mês seguinte: a devolução desfaz exatamente a venda, frente por frente, nos dois regimes", { timeout: 120_000 }, async () => {
    const cx = await caixaAberto();
    const p = await pedidoEnviado([
      [prato, 1],
      [cafe, 1],
    ]);
    const pago = await pagar(cx, p.pedidoId, "dinheiro", 3700);
    await estornar(cx, pago);
    await cancelarTudo(p.pedidoId, prato);
    await cancelarTudo(p.pedidoId, cafe);
    await tudoEm(p.pedidoId, await naLoja("2025-08-20", "12:00"));
    await devolverEm(pago.id, await naLoja("2025-09-05", "12:00"));
    await fecharELancar(cx, { fechadaEm: await naLoja("2025-09-05", "18:00") });
    for (const regime of ["competencia", "caixa"] as const) {
      const venda = await doPedido("2025-08", regime, "vendas", p.pedidoId);
      const devolucao = await doPedido("2025-09", regime, "vendas", p.pedidoId);
      // Todo cancelado: os pesos de todos os itens (3000 e 700).
      expect(venda).toEqual([["venda", 3700, { cozinha: 3000, cafeteria: 700, delivery: 0, comum: 0 }]]);
      expect(devolucao).toEqual([["devolucao", -3700, { cozinha: -3000, cafeteria: -700, delivery: 0, comum: 0 }]]);
    }
  });

  it("B3: a conta paga pelo sócio: o nome só para os sócios na origem; o aporte estornado sai do caixa", { timeout: 90_000 }, async () => {
    const energia = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'`.execute(db)).rows[0]!.id;
    const c = await lancarContaAPagar(app, financeiro, { chave: ch(), categoriaId: energia, descricao: `Energia paga pelo sócio ${sufixo}`, competencia: "2025-12", parcelas: [{ vencimento: "2025-12-10", valorCentavos: 7_777 }] });
    await aprovarContaAPagar(app, socio, { id: c.id, versao: 1 });
    const aporte = await lancarMovimentoDoSocio(app, dono, { chave: ch(), socioId: dono.usuarioId, tipo: "aporte", contaFinanceiraId: null, contaPagarId: c.id, valorCentavos: 7_777, dia: "2025-12-10", descricao: "Paguei a energia" });
    const linha = `cat.${energia}`;
    const daConta = async (quem: Ator) => (await origemDoResultado(app, quem, { mes: "2025-12", regime: "caixa", linha })).itens.filter((i) => i.contaPagarId === c.id);
    expect((await daConta(socio)).map((i) => [i.tipo, i.valorCentavos, i.descricao.includes(`paga pelo sócio ${dono.nome}`)])).toEqual([["pago_pelo_socio", -7_777, true]]);
    for (const quem of [financeiro, adm]) {
      const itens = await daConta(quem);
      expect(itens.map((i) => [i.tipo, i.valorCentavos])).toEqual([["pago_pelo_socio", -7_777]]);
      expect(itens[0]!.descricao).toContain("paga com o dinheiro de um sócio");
      expect(itens[0]!.descricao).not.toContain(dono.nome);
    }
    await estornarMovimentoDoSocio(app, dono, { id: aporte.id, motivo: "Lançado errado" });
    expect(await daConta(socio)).toEqual([]);
  });

  it("B3: o estorno do pagamento da fatura da empresa sai no caixa, com o valor, no dia do estorno", { timeout: 60_000 }, async () => {
    let quitacao = 0;
    await porFora(async (trx) => {
      const cv = (await sql<{ id: number }>`INSERT INTO convenio (unidade_id, sal, por) VALUES (${unidade}, ${randomUUID().replace(/-/g, "")}, ${adm.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      const f = (await sql<{ id: number }>`INSERT INTO convenio_fatura (convenio_id, mes, total_centavos, pedidos, por) VALUES (${cv}, '2025-09', 50000, 3, ${adm.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      quitacao = (await sql<{ id: number }>`INSERT INTO convenio_fatura_quitacao (fatura_id, forma, valor_centavos, recebido_em, chave, por) VALUES (${f}, 'pix', 50000, '2025-10-10', ${ch()}, ${financeiro.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
    });
    await porFora(async (trx) => {
      await sql`INSERT INTO convenio_fatura_quitacao_estorno (quitacao_id, motivo, por, em) VALUES (${quitacao}, 'Pix devolvido', ${financeiro.usuarioId}, ${(await naLoja("2025-11-03", "23:30")).toISOString()}::timestamptz)`.execute(trx);
    });
    const linha = async (mes: string) => (await resultadoDoMes(app, financeiro, { mes, regime: "caixa" })).linhas.find((l) => l.chave === "faturas_empresas")!;
    expect(await linha("2025-10")).toMatchObject({ totalCentavos: 50_000, porFrente: { cozinha: 0, cafeteria: 0, delivery: 0, comum: 50_000 }, registros: 1 });
    // 23:30 de 03/11 no fuso da loja: o estorno fica em novembro.
    expect(await linha("2025-11")).toMatchObject({ totalCentavos: -50_000, porFrente: { cozinha: 0, cafeteria: 0, delivery: 0, comum: -50_000 }, registros: 1 });
    const o = await origemDoResultado(app, financeiro, { mes: "2025-11", regime: "caixa", linha: "faturas_empresas" });
    expect(o.itens.map((i) => [i.tipo, i.dia, i.valorCentavos])).toEqual([["estorno_fatura", "2025-11-03", -50_000]]);
  });

  it("D114 (2ª revisão do PR 798): o detergente comprado, com a conta mudada para Limpeza e lançado como perda, entra uma vez só: -R$ 30,00 pela perda", { timeout: 90_000 }, async () => {
    const mes = "2024-11";
    const limpeza = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'manutencao.limpeza'`.execute(db)).rows[0]!.id;
    const detergente = (await salvarIngrediente(db, socio, { nome: `Detergente res ${sufixo}`, unidadeBase: "un", area: "cozinha" })).id;
    const e = await registrarEntrada(app, gerente, { fornecedorId: fornecedor, notaNumero: `NF-${++n}`, notaData: `${mes}-05`, itens: [{ ingredienteId: detergente, quantidade: "1", local: "em_uso", valorCentavos: 3_000 }] });
    await lancarComprasRecebidas(worker);
    const contaId = (await sql<{ id: number }>`SELECT conta_id AS id FROM fin_conta_pagar_compra WHERE movimento_id = ${e.movimentoId}::bigint`.execute(db)).rows[0]!.id;
    const antes = await resultadoDoMes(app, socio, { mes });
    // A conta da compra muda para Limpeza (o detergente não é comida): continua fora da soma.
    const c = await verContaAPagar(app, financeiro, { id: contaId });
    await mudarContaAPagar(app, financeiro, {
      chave: ch(),
      id: c.id,
      versao: c.atual.versao,
      motivo: "Era material de limpeza",
      fornecedorId: c.atual.fornecedorId,
      categoriaId: limpeza,
      descricao: c.atual.descricao,
      competencia: c.atual.competencia,
      parcelas: c.atual.parcelas.map((x) => ({ vencimento: x.vencimento, valorCentavos: x.valorCentavos })),
    });
    // O detergente sai do estoque como perda, no mesmo mês.
    const perda = await registrarPerda(db, socio, { ingredienteId: detergente, quantidade: "1", area: "cozinha", local: "em_uso", motivo: "estragou" });
    const quando = await naLoja(`${mes}-20`, "10:00");
    await porFora(async (trx) => void (await sql`UPDATE estoque_movimento SET criado_em = ${quando.toISOString()}::timestamptz WHERE id = ${perda.movimentoId}::bigint`.execute(trx)));
    const depois = await resultadoDoMes(app, socio, { mes });
    expect(depois.comprasDoEstoque).toEqual({ totalCentavos: (antes.comprasDoEstoque?.totalCentavos ?? 0), contas: antes.comprasDoEstoque?.contas ?? 0 });
    expect(depois.linhas.find((l) => l.chave === `cat.${limpeza}`)).toBeUndefined();
    const perdas = (r: ResultadoDoMes) => r.linhas.find((l) => l.chave === "perdas")!;
    expect(perdas(depois).totalCentavos - perdas(antes).totalCentavos).toBe(-3_000);
    expect(perdas(depois).porFrente.cozinha - perdas(antes).porFrente.cozinha).toBe(-3_000);
    expect(depois.operacao.totalCentavos - antes.operacao.totalCentavos).toBe(-3_000);
    expect(depois.resultado!.totalCentavos - antes.resultado!.totalCentavos).toBe(-3_000);
    conferirAsSomas(depois);
  });

  it("D114 (2ª revisão do PR 798): o queijo comprado e vendido no misto entra uma vez só, pelo custo da baixa; a conta da compra fica fora", { timeout: 90_000 }, async () => {
    const mes = "2024-12";
    const queijo = (await salvarIngrediente(db, socio, { nome: `Queijo res ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
    const e = await registrarEntrada(app, gerente, { fornecedorId: fornecedor, notaNumero: `NF-${++n}`, notaData: `${mes}-02`, itens: [{ ingredienteId: queijo, quantidade: "1000", local: "em_uso", valorCentavos: 5_000 }] });
    await lancarComprasRecebidas(worker);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta_pagar_compra WHERE movimento_id = ${e.movimentoId}::bigint`.execute(db)).rows[0]!.n).toBe(1);
    const t = (await sql<{ cat: number; chapa: number }>`SELECT categoria_id AS cat, tipo_producao_id AS chapa FROM produto WHERE id = ${prato}`.execute(db)).rows[0]!;
    const misto = (await salvarProduto(db, socio, { nome: `Misto res ${sufixo}`, categoriaId: t.cat, precoCentavos: 1500, tipoProducaoId: t.chapa, tempoPreparoMin: 5 })).id;
    await salvarFicha(db, socio, { tipo: "produto", produtoId: misto, receita: { rende: "1", itens: [{ ingredienteId: queijo, quantidade: "100" }] } });
    const cx = await caixaAberto();
    const p = await pedidoEnviado([[misto, 1]]);
    await pagar(cx, p.pedidoId, "pix", 1500);
    await venderEm(p.pedidoId, await naLoja(`${mes}-10`, "12:00"));
    await fecharELancar(cx, { fechadaEm: await naLoja(`${mes}-10`, "18:00") });
    const r = await resultadoDoMes(app, socio, { mes });
    // A compra (R$ 50,00) fica fora da soma; o queijo entra pelo custo da baixa: 100 g a 5 centavos o grama.
    expect(r.comprasDoEstoque).toEqual({ totalCentavos: 5_000, contas: 1 });
    expect(r.linhas.find((l) => l.chave === "vendas")).toMatchObject({ totalCentavos: 1_500, porFrente: { cozinha: 1_500, cafeteria: 0, delivery: 0, comum: 0 } });
    expect(r.linhas.find((l) => l.chave === "custo_baixa")).toMatchObject({ totalCentavos: -500, porFrente: { cozinha: -500, cafeteria: 0, delivery: 0, comum: 0 } });
    expect(r.linhas.some((l) => l.chave.startsWith("cat."))).toBe(false);
    expect(r.operacao.totalCentavos).toBe(1_000);
    conferirAsSomas(r);
  });

  it("L7: a conta lançada à mão em Taxas de cartão avisa que pode somar com a taxa calculada", { timeout: 60_000 }, async () => {
    const mes = "2025-05";
    const taxasCartao = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE chave = 'taxas.cartao'`.execute(db)).rows[0]!.id;
    expect((await resultadoDoMes(app, financeiro, { mes })).contaNaTaxaDeCartao).toBe(false);
    await lancarContaAPagar(app, financeiro, { chave: ch(), categoriaId: taxasCartao, descricao: `Aluguel da maquininha ${sufixo}`, competencia: mes, parcelas: [{ vencimento: `${mes}-20`, valorCentavos: 9_900 }] });
    expect((await resultadoDoMes(app, financeiro, { mes })).contaNaTaxaDeCartao).toBe(true);
    expect((await resultadoDoMes(app, financeiro, { mes: "2025-02" })).contaNaTaxaDeCartao).toBe(false);
  });
});

describe("força bruta das somas contra as tabelas de origem (semente fixa)", () => {
  it("três meses de dados sorteados: cada linha, por competência e por caixa, é a soma à parte das tabelas de origem; a origem soma o número", { timeout: 900_000 }, async () => {
    const s = sorteio(SEMENTE);
    const m0 = mesAtual;
    const meses = [outroMes(m0, -2), outroMes(m0, -1), m0];
    const inicio = (await naLoja(`${meses[0]}-01`, "00:00")).getTime();
    const agora = Date.now() - 3 * 3_600_000;
    const ontem = (await naLoja(hoje, "00:00")).getTime() - 3_600_000;
    const instante = (ate = agora) => new Date(inicio + Math.floor(s.proximo() * (ate - inicio)));
    const diaSorteado = async (ate = agora) => diaDaLoja(instante(ate));
    const ITENS = [prato, cafe, refri];
    let cancelamentos = 0;

    // As vendas no caixa: 4 caixas de 9 pedidos, pelo caminho de verdade, cada venda num instante sorteado dos três meses.
    for (let c = 0; c < 4; c++) {
      const cx = await caixaAberto();
      for (let k = 0; k < 9; k++) {
        const itens = Array.from({ length: s.inteiro(1, 3) }, () => [s.um(ITENS), s.inteiro(1, 3)] as const);
        const p = await pedidoEnviado(itens);
        const delivery = s.chance(0.2);
        // Às vezes uma unidade de um item é cancelada antes de pagar (B1): a conta e a frente contam só o que ficou.
        const nItens = anotados.get(p.pedidoId)!.itens.length;
        const k2 = s.inteiro(0, nItens - 1);
        if (s.chance(0.3) && p.total > anotados.get(p.pedidoId)!.itens[k2]!.unitario) {
          const itemId = (await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${p.pedidoId} ORDER BY i.id`.execute(db)).rows[k2]!.id;
          await cancelarItemEnviado(db, atendente, { pedidoId: p.pedidoId, pedidoItemId: itemId, quantidade: 1, materialServe: true, motivoTipo: "cliente_trocou", motivo: "Trocou no teste", chave: ch() });
          const a = anotados.get(p.pedidoId)!.itens[k2]!;
          a.cancelado += 1;
          p.total -= a.unitario;
          cancelamentos++;
        }
        if (delivery) anotados.get(p.pedidoId)!.canal = "delivery";
        const formas: Forma[] = ["dinheiro", "pix", "debito", "credito", "vale_refeicao", "conta_funcionario"];
        const primeira = s.um(formas);
        const partes = s.chance(0.3) && p.total > 200 ? [Math.floor(p.total / 2), p.total - Math.floor(p.total / 2)] : [p.total];
        const pagos = [];
        for (const [i, v] of partes.entries()) pagos.push(await pagar(cx, p.pedidoId, i === 0 ? primeira : s.um(["dinheiro", "pix", "debito"] as Forma[]), v));
        const quando = instante();
        await venderEm(p.pedidoId, quando);
        // O pedido do delivery (pago na entrega, pelo caixa): o canal é o do pedido, lido quando o fechamento é lançado.
        if (delivery) await porFora(async (trx) => void (await sql`UPDATE pedido SET canal = 'delivery' WHERE id = ${p.pedidoId}`.execute(trx)));
        if (s.chance(0.2)) {
          const devolvido = s.um(pagos);
          await estornar(cx, devolvido);
          const depois = new Date(quando.getTime() + Math.floor(s.proximo() * (agora - quando.getTime())));
          await devolverEm(devolvido.id, depois);
          // O cliente paga de novo no Pix (a conta não fica pela metade no fechamento), na hora da devolução.
          const denovo = await pagar(cx, p.pedidoId, "pix", devolvido.valor);
          await porFora(async (trx) => void (await sql`UPDATE pedido_pagamento SET em = ${depois.toISOString()}::timestamptz WHERE id = ${denovo.id}`.execute(trx)));
        }
      }
      // O funcionário paga parte da conta (em dinheiro ou no débito).
      if (c % 2 === 0) {
        const devendo = (await sql<{ v: string }>`SELECT coalesce(sum(valor_centavos), 0)::text AS v FROM pedido_pagamento WHERE funcionario_id = ${anaId}`.execute(db)).rows[0]!.v;
        if (Number(devendo) > 500) {
          const forma = c === 0 ? "dinheiro" : "debito";
          await quitarContaDoFuncionario(db, cx.ator, { funcionarioId: anaId, forma, valorCentavos: 500, ...(forma === "dinheiro" ? { recebidoCentavos: 500 } : { bandeira: "Visa", comprovante: "4321" }), chave: ch() });
          if (forma === "dinheiro") cx.dinheiro += 500;
          const q = instante();
          await porFora(async (trx) => void (await sql`UPDATE funcionario_conta_quitacao SET em = ${q.toISOString()}::timestamptz WHERE sessao_id = ${cx.sessaoId}`.execute(trx)));
        }
      }
      await fecharELancar(cx, { diferenca: s.um([0, -150, 120]), fechadaEm: instante() });
    }
    // Sem caixa: o totem (cartão, com itens da cafeteria e da cozinha) e a loja online (Pix, delivery), em dias que já terminaram.
    for (let k = 0; k < 6; k++)
      await semCaixa({ em: instante(ontem), ponto: k % 2 ? "online" : "totem", forma: k % 2 ? "pix" : "credito", itens: k % 2 ? [] : [[cafe, s.inteiro(1, 3)], [prato, 1]] });
    await lancarPagamentosSemCaixa(worker);
    await lancarValoresAReceber(worker);

    // Perdas do estoque, em dias sorteados.
    for (let k = 0; k < 5; k++) {
      const r = await registrarPerda(db, socio, k % 2 ? { ingredienteId: grao, quantidade: String(s.inteiro(5, 50)), area: "cafeteria", local: "em_uso", motivo: "venceu" } : { ingredienteId: carne, quantidade: String(s.inteiro(10, 300)), area: "cozinha", local: "em_uso", motivo: "estragou" });
      const q = instante();
      await porFora(async (trx) => void (await sql`UPDATE estoque_movimento SET criado_em = ${q.toISOString()}::timestamptz WHERE id = ${r.movimentoId}::bigint`.execute(trx)));
      // A perda desfeita não conta (o desfazer pode vir depois, em outro mês).
      if (k === 0) await desfazerMovimento(db, socio, { movimentoId: r.movimentoId, observacao: "Lançada errado" });
    }
    // Compras recebidas no estoque (a conta nasce sozinha) e uma paga.
    const entradas: string[] = [];
    for (let k = 0; k < 2; k++) {
      entradas.push((await registrarEntrada(app, gerente, { fornecedorId: fornecedor, notaNumero: `NF-${++n}`, notaData: await diaSorteado(), itens: [{ ingredienteId: carne, quantidade: "500", local: "guardado", valorCentavos: s.inteiro(1000, 9000) }] })).movimentoId);
    }
    await lancarComprasRecebidas(worker);

    // Contas a pagar avulsas: categorias sorteadas (custo, despesa, investimento), competência nos meses e no seguinte.
    // A categoria da fatura do cartão fica fora: só a conta que nasce da fatura a usa (revisão do PR 813, B2).
    const cats = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE pai_id IS NOT NULL AND ativa AND tipo IN ('custo', 'despesa', 'investimento') AND chave IS DISTINCT FROM 'financeiras.fatura_cartao' ORDER BY id`.execute(db)).rows.map((x) => x.id);
    const despesas = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE pai_id IS NOT NULL AND ativa AND tipo = 'despesa' AND chave IS DISTINCT FROM 'financeiras.fatura_cartao' ORDER BY id`.execute(db)).rows.map((x) => x.id);
    const contas: { id: number; versao: number; valor: number; parcelas: number[] }[] = [];
    for (let k = 0; k < 18; k++) {
      const parcelas = Array.from({ length: s.inteiro(1, 2) }, () => s.inteiro(100, 200_000));
      const competencia = s.um([...meses, outroMes(m0, 1)]);
      const c = await lancarContaAPagar(app, financeiro, {
        chave: ch(),
        categoriaId: s.um(cats),
        descricao: `Conta sorteada ${k}`,
        competencia,
        parcelas: parcelas.map((v) => ({ vencimento: `${competencia}-15`, valorCentavos: v })),
      });
      contas.push({ id: c.id, versao: 1, valor: parcelas.reduce((a, b) => a + b, 0), parcelas });
    }
    // Algumas mudam (versão nova: outra categoria e outro valor) e voltam a "a aprovar".
    for (const c of contas.slice(0, 3)) {
      const v = s.inteiro(100, 50_000);
      await mudarContaAPagar(app, financeiro, { chave: ch(), id: c.id, versao: 1, motivo: "Valor da nota", categoriaId: s.um(cats), descricao: `Conta mudada ${c.id}`, competencia: s.um(meses), parcelas: [{ vencimento: `${m0}-10`, valorCentavos: v }] });
      Object.assign(c, { versao: 2, valor: v, parcelas: [v] });
    }
    // Despesas fixas: com rateio sorteado, com duas frentes e sem rateio; a conta de cada mês, à mão.
    const fixas = [];
    for (const rateio of [
      [
        { frente: "cozinha", centesimos: 0 },
        { frente: "cafeteria", centesimos: 0 },
        { frente: "delivery", centesimos: 0 },
      ],
      [
        { frente: "cozinha", centesimos: 0 },
        { frente: "delivery", centesimos: 0 },
      ],
      [],
    ]) {
      let resto = 10_000;
      for (const [i, x] of rateio.entries()) {
        x.centesimos = i === rateio.length - 1 ? resto : s.inteiro(1, resto - (rateio.length - 1 - i));
        resto -= x.centesimos;
      }
      const d = await lancarDespesaFixa(app, adm, { chave: ch(), categoriaId: s.um(despesas), fornecedorId: null, descricao: `Fixa sorteada ${++n}`, valorCentavos: s.inteiro(1, 900_000), diaVencimento: s.inteiro(1, 28), repetir: false, rateio });
      await aprovarDespesaFixa(app, socio, { id: d.id, versao: 1 });
      for (const mes of meses) {
        const conta = await lancarContaDoMesDaDespesaFixa(app, adm, { chave: ch(), id: d.id, versao: 1, mes, valorCentavos: s.inteiro(1, 900_001) });
        fixas.push({ id: conta.id, versao: 1, valor: conta.atual.valorCentavos, parcelas: conta.atual.parcelas.map((p) => p.valorCentavos) });
      }
    }
    // As compras recebidas aqui também entram para aprovar e pagar.
    const compras = (await sql<{ id: number; v: string }>`SELECT c.id, v.valor_centavos::text AS v FROM fin_conta_pagar c JOIN fin_conta_pagar_versao v ON v.conta_id = c.id AND v.versao = 1
      JOIN fin_conta_pagar_compra pc ON pc.conta_id = c.id WHERE pc.movimento_id = ANY(${entradas}::bigint[])`.execute(db)).rows.map((x) => ({ id: x.id, versao: 1, valor: Number(x.v), parcelas: [Number(x.v)] }));
    // Aprovar (o sócio), pagar em partes com juros, multa e desconto, estornar e cancelar.
    for (const c of [...contas, ...fixas, ...compras]) {
      if (s.chance(0.15)) {
        await cancelarContaAPagar(app, financeiro, { id: c.id, motivo: "Lançada errado" });
        continue;
      }
      if (s.chance(0.15)) continue;
      await aprovarContaAPagar(app, socio, { id: c.id, versao: c.versao });
      if (s.chance(0.15)) {
        // A conta paga pelo sócio investidor (o aporte que pagou a conta, R9).
        await lancarMovimentoDoSocio(app, dono, { chave: ch(), socioId: dono.usuarioId, tipo: "aporte", contaFinanceiraId: null, contaPagarId: c.id, valorCentavos: c.valor, dia: await diaSorteado(), descricao: "Compra paga pelo sócio" });
        continue;
      }
      for (const [i, v] of c.parcelas.entries()) {
        if (s.chance(0.3)) continue;
        const parcial = s.chance(0.3) && v > 2 ? Math.floor(v / 2) : v;
        const pago = await pagarContaAPagar(app, financeiro, {
          chave: ch(),
          id: c.id,
          versao: c.versao,
          parcela: i + 1,
          contaFinanceiraId: banco,
          dia: await diaSorteado(),
          valorCentavos: parcial,
          jurosCentavos: s.chance(0.3) ? s.inteiro(1, 999) : 0,
          multaCentavos: s.chance(0.3) ? s.inteiro(1, 999) : 0,
          descontoCentavos: s.chance(0.3) ? s.inteiro(0, Math.min(parcial, 999)) : 0,
        });
        if (s.chance(0.2)) await estornarPagamentoDaConta(app, socio, { baixaId: pago.baixas.at(-1)!.id, motivo: "Registrado errado" });
      }
    }
    // Pró-labore (um estornado), aportes e retiradas (fora do resultado).
    for (let k = 0; k < 6; k++) {
      const m = await lancarMovimentoDoSocio(app, socio, {
        chave: ch(),
        socioId: s.um([dono.usuarioId, socio.usuarioId]),
        tipo: s.um(["pro_labore", "pro_labore", "aporte", "retirada"]),
        valorCentavos: s.inteiro(1, 1_000_000),
        dia: await diaSorteado(),
        contaFinanceiraId: banco,
        descricao: `Movimento sorteado ${k}`,
      });
      if (k === 0) await estornarMovimentoDoSocio(app, socio, { id: m.id, motivo: "Lançado errado" });
    }

    // A conferência: os três meses, os dois regimes.
    let linhasConferidas = 0;
    for (const mes of meses)
      for (const regime of ["competencia", "caixa"] as const) {
        const res = await resultadoDoMes(app, socio, { mes, regime });
        expect(obtido(res), `${mes} ${regime}`).toEqual(comoLista(await esperado(mes, regime)));
        conferirAsSomas(res);
        await conferirAOrigem(res, socio);
        linhasConferidas += res.linhas.filter((l) => l.registros > 0).length;
        if (regime === "competencia") {
          // A mesma soma do Faturamento: as linhas lançadas do mês, e o delivery é o canal delivery delas.
          const f = (
            await sql<{ total: string; delivery: string }>`
              SELECT coalesce(sum(li.valor_centavos), 0)::text AS total, coalesce(sum(li.valor_centavos) FILTER (WHERE li.canal = 'delivery'), 0)::text AS delivery
              FROM fin_lancamento_linha li JOIN fin_lancamento l ON l.id = li.lancamento_id
              WHERE l.origem_tipo <> 'sorveteria_dia' AND li.tipo IN ('venda', 'estorno_venda') AND to_char(li.competencia, 'YYYY-MM') = ${mes}`.execute(db)
          ).rows[0]!;
          const vendas = res.linhas.find((l) => l.chave === "vendas")!;
          expect(vendas.totalCentavos, `${mes} faturamento`).toBe(Number(f.total));
          expect(vendas.porFrente.delivery, `${mes} delivery`).toBe(Number(f.delivery));
          // As vendas no cartão sem taxa (o vale) são a pendência, com o bruto.
          const sem = (
            await sql<{ n: number; v: string }>`
              SELECT count(*)::int AS n, coalesce(sum(r.bruto_centavos), 0)::text AS v FROM fin_recebivel r
              WHERE to_char(r.dia_do_fato, 'YYYY-MM') = ${mes} AND (SELECT a.taxa_id FROM fin_recebivel_previsto a WHERE a.recebivel_id = r.id ORDER BY a.versao DESC LIMIT 1) IS NULL`.execute(db)
          ).rows[0]!;
          expect(res.pendencias.cartaoSemTaxa).toEqual({ quantidade: sem.n, brutoCentavos: Number(sem.v) });
          expect(res.pendencias.cartaoCalculando).toBe(0);
        }
      }
    // A força bruta conferiu de fato muitas linhas (não passou por ter tudo vazio).
    expect(linhasConferidas).toBeGreaterThan(40);
    expect(cancelamentos).toBeGreaterThan(3);
    // E um ano no passado, de antes de tudo, continua vazio.
    expect(obtido(await resultadoDoMes(app, socio, { mes: "2022-05" }))).toEqual([]);
    expect(FRENTES_DO_RESULTADO).toEqual(ORDEM);
  });
});
