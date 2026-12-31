/**
 * Taxas do cartão e valores a receber (E30 PR 11; decisão 0079, adendo do PR 11; H16 com a resposta R4; migração 0229), contra
 * PostgreSQL real, num banco só deste arquivo (o worker calcula os valores a receber de todas as vendas no cartão do banco), com a
 * gestão e o worker nos papéis de verdade (`erp_app` e `erp_worker`) e só dados fictícios. Regra crítica de DINHEIRO.
 *
 * As taxas usadas aqui são FICTÍCIAS (escolhidas para testar o arredondamento): o sistema não traz nenhum número de taxa.
 *
 * Cobre: o caminho de verdade do caixa (crédito, débito e vale na maquininha, a devolução, o funcionário pagando a conta no
 * cartão e o estorno disso; o fechamento conferido entra no financeiro e então vira valor a receber, uma vez só, com a soma igual
 * à do lançamento); sem taxa cadastrada, "taxa não cadastrada" (nada de zero); a taxa cadastrada depois e corrigida (o previsto
 * de novo, inteiro, com motivo); o arredondamento (o mesmo no TypeScript e no banco); a vigência e a virada do dia no fuso da
 * loja; a regra da bandeira antes da de todas; o totem e a loja online; dois workers e o cadastro ao mesmo tempo; o erro
 * passageiro, as 3 falhas, as 24 horas e os textos dos avisos (nenhum leva a lançar à mão); o cadastro (chave do envio, versão
 * vista, motivo); a leitura (os totais, o que está sem taxa, as faturas das empresas e a conta dos funcionários); quem vê e quem
 * cadastra.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  cadastrarTaxa,
  CARGOS_DO_AVISO_DO_RECEBIVEL,
  contasAReceberDosFuncionarios,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  enviarRodada,
  estornarPagamento,
  estornarQuitacao,
  fecharCaixa,
  lancarFechamentosConferidos,
  lancarItem,
  lancarPagamentosSemCaixa,
  lancarValoresAReceber,
  mudarTaxa,
  pode,
  quitacoesDoMeuCaixa,
  quitarContaDoFuncionario,
  receberPagamento,
  registrarEntrada,
  registrarFalhaDoRecebivel,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  taxaDoValor,
  TIPO_DO_AVISO_DO_RECEBIVEL,
  valoresAReceber,
  verTaxas,
  type Ator,
} from "../src/index";
import { RESOLVIDO_PELO_SISTEMA_EM } from "../src/avisos";
import { aparenciaDoAviso, comoSaiDoAviso, destinoDoAviso } from "../src/central-de-alertas-comum";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import { erroDe } from "./ajudas";
import { abrirBancoSoDoTeste, abrirSempre, atorDoCargo, bancoDeTeste, bancoDoPapel, recontarEnvelopesDoCaixa } from "./apoio";

let compartilhado: Banco;
let iso: Awaited<ReturnType<typeof abrirBancoSoDoTeste>>;
let db: Banco;
let worker: Banco;
let outroWorker: Banco;
let app: Banco;
let socio: Ator;
let financeiro: Ator;
let gerente: Ator;
let atendente: Ator;
let unidade: number;
let fuso: string;
let prato: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `receber-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const env = () => `R${Date.now().toString(36)}${++n}`.slice(-20);
const sup = { login: `rec.sup.${sufixo}`, senha: SENHA_DE_TESTE };
const ana = { login: `rec.ana.${sufixo}`, senha: SENHA_DE_TESTE };
let anaId: number;

beforeAll(async () => {
  compartilhado = bancoDeTeste();
  iso = await abrirBancoSoDoTeste(compartilhado, "receber");
  db = iso.isolado;
  await abrirSempre(db);
  worker = await bancoDoPapel(db, "erp_worker", iso.url);
  outroWorker = await bancoDoPapel(db, "erp_worker", iso.url);
  app = await bancoDoPapel(db, "erp_app", iso.url);
  socio = await atorDoCargo(db, "gerente_geral");
  financeiro = await atorDoCargo(db, "financeiro");
  gerente = await atorDoCargo(db, "gerente");
  atendente = await atorDoCargo(db, "atendente");
  unidade = socio.unidadeId!;
  fuso = (await sql<{ f: string }>`SELECT fuso_horario AS f FROM unidade WHERE id = ${unidade}`.execute(db)).rows[0]!.f;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup rec ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  anaId = (await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Ana rec ${sufixo}`, login: ana.login, senha: SENHA_DE_TESTE, cargo: "atendente" })).id;
  const cat = (await salvarCategoria(db, socio, { nome: `Receber ${sufixo}` })).id;
  const chapa = (await salvarTipoDeProducao(db, socio, { nome: `Chapa receber ${sufixo}`, area: "cozinha" })).id;
  const carne = (await salvarIngrediente(db, socio, { nome: `Carne receber ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, socio, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, socio, { nome: `Burger receber ${sufixo}`, categoriaId: cat, precoCentavos: 1000, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, socio, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
}, 120_000);
afterAll(async () => {
  await app?.destroy();
  await outroWorker?.destroy();
  await worker?.destroy();
  await iso?.fechar();
  await compartilhado?.destroy();
});

// ---------------------------------------------------------------- relógio e dias da loja

const naLoja = async (dia: string, hora: string) => (await sql<{ t: Date }>`SELECT (${dia}::date + ${hora}::time) AT TIME ZONE ${fuso} AS t`.execute(db)).rows[0]!.t;
const hoje = async () => (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE ${fuso})::date, 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
const maisDias = (dia: string, k: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
const depoisDoFim = async (dia: string) => new Date((await naLoja(maisDias(dia, 1), "00:00")).getTime() + 10 * 60_000);

// ---------------------------------------------------------------- o caminho de verdade do caixa

async function caixaAberto(): Promise<{ ator: Ator; sessaoId: number }> {
  const login = `rec.cx.${sufixo}.${++n}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa rec ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const ator = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Rec ${sufixo} ${n}` })).id;
  const s = await abrirCaixa(db, ator, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, ator)).checklist, chave: ch() });
  return { ator, sessaoId: s.sessao!.id };
}
async function pedidoEnviado(quantidade: number): Promise<number> {
  const pedidoId = (await abrirPedido(db, atendente, { tipo: "balcao" })).pedidoId;
  const r = await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade });
  await enviarRodada(db, atendente, { pedidoId, rodadaId: r.rodadaId });
  return pedidoId;
}
async function fecharEConferir(cx: { ator: Ator; sessaoId: number }) {
  await recontarEnvelopesDoCaixa(db, gerente, (await fecharCaixa(db, cx.ator, { contado: { "5000": 2 }, deixado: {}, envelope: env(), chave: ch() })).sessaoId);
  await lancarFechamentosConferidos(db);
}
const cartao = (pedidoId: number, forma: string, valorCentavos: number, bandeira: string) => ({ pedidoId, forma, valorCentavos, bandeira, comprovante: `${1000 + (++n % 9000)}`, chave: ch() });

// ---------------------------------------------------------------- fatos fictícios sem caixa (só neste banco, gatilhos desligados)

/** O cartão presencial do totem ou o cartão online, pago no instante `em` (para a virada do dia, com a hora fixa). */
async function semCaixaFicticio(o: { em: Date; valor: number; ponto: "online" | "totem" }): Promise<number> {
  return db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const pedido = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${unidade}, 'retirada', ${o.ponto === "online" ? "delivery" : "loja"}, ${socio.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const lojaPedido = (
      await sql<{ id: number }>`
        INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
        VALUES (${pedido}, ${`receber-${randomUUID()}`}, 'retirada', ${o.valor}, 0, 0, ${o.valor}, ${o.ponto}, ${o.ponto === "totem" ? 1 : null}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const lp = (
      await sql<{ id: number }>`
        INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo)
        VALUES (${lojaPedido}, ${o.ponto === "totem" ? "cartao_presencial" : "cartao"}, 'simulador', ${o.valor}, 'pago', ${`RC${lojaPedido}X${randomUUID().slice(0, 8)}`.replace(/-/g, "")},
          ${`RC${lojaPedido}P${randomUUID().slice(0, 8)}`.replace(/-/g, "")}, ${o.valor}, ${o.em}, ${o.em}, 'pago') RETURNING id`.execute(trx)
    ).rows[0]!.id;
    return (
      await sql<{ id: number }>`
        INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id, em)
        VALUES (${pedido}, NULL, 'credito', ${o.valor}, ${`loja-pagamento-receber-${lp}`}, NULL, ${lp}, ${o.em}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
  });
}
/** A devolução do cartão sem caixa confirmada pelo provedor no instante `em`. */
async function devolverSemCaixa(pagamentoId: number, em: Date) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const p = (await sql<{ lp: number; idp: string; valor: number }>`SELECT p.loja_pagamento_id AS lp, l.id_pagamento AS idp, p.valor_centavos AS valor FROM pedido_pagamento p JOIN loja_pagamento l ON l.id = p.loja_pagamento_id WHERE p.id = ${pagamentoId}`.execute(trx)).rows[0]!;
    await sql`UPDATE loja_pagamento SET estado = 'estornado' WHERE id = ${p.lp}`.execute(trx);
    await sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por, em) VALUES (${pagamentoId}, NULL, 'Cancelado no teste', ${socio.usuarioId}, ${socio.usuarioId}, ${em})`.execute(trx);
    await sql`INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos, estado, id_devolucao, estornado_em)
      SELECT ${p.lp}, 'simulador', forma, ${p.idp}, ${p.valor}, 'estornado', ${`DEV${pagamentoId}`}, ${em} FROM loja_pagamento WHERE id = ${p.lp}`.execute(trx);
  });
}

// ---------------------------------------------------------------- leituras

type Atual = { fato: string; fato_id: number; forma: string; bandeira: string | null; bruto: number; taxa: number | null; liquido: number | null; data: string | null; versao: number; motivo: string | null; dia_da_venda: string };
/** O previsto que vale de cada valor a receber dos fatos (`ids` de pedido_pagamento ou de quitação). */
const atuais = async (ids: number[]) =>
  (
    await sql<Atual>`
      SELECT r.fato, r.fato_id, r.forma, r.bandeira, r.bruto_centavos::int AS bruto, a.taxa_centavos::int AS taxa, a.liquido_centavos::int AS liquido,
        to_char(a.data_prevista, 'YYYY-MM-DD') AS data, a.versao, a.motivo, to_char(r.dia_da_venda, 'YYYY-MM-DD') AS dia_da_venda
      FROM fin_recebivel r CROSS JOIN LATERAL (SELECT * FROM fin_recebivel_previsto x WHERE x.recebivel_id = r.id ORDER BY x.versao DESC LIMIT 1) a
      WHERE r.fato_id = ANY(${ids}::int[]) ORDER BY r.fato, r.fato_id`.execute(db)
  ).rows;
const doSemCaixa = async (dia: string, canal: "online" | "totem") =>
  (await sql<{ id: string }>`SELECT id::text AS id FROM fin_lancamento WHERE origem_tipo = 'sem_caixa_dia' AND origem_id = ${`${unidade}-${dia}-${canal}`} AND versao = 1`.execute(db)).rows[0]?.id;
const doFechamento = async (sessaoId: number) =>
  (await sql<{ id: string }>`SELECT id::text AS id FROM fin_lancamento WHERE origem_tipo = 'caixa_fechamento' AND origem_id = ${String(sessaoId)} AND versao = 1`.execute(db)).rows[0]!.id;
const avisosDo = async (lancamento: string) =>
  (
    await sql<{ tipo: string; texto: string; para_cargos: string[]; resolvido: Date | null }>`
      SELECT a.tipo, a.texto, a.para_cargos, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido FROM aviso a
      WHERE a.tipo LIKE 'fin.recebivel.%' AND a.dados->>'lancamentoId' = ${lancamento} ORDER BY a.id`.execute(db)
  ).rows;
const tentativas = async (lancamento: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_automatico_tentativa WHERE origem = 'recebivel' AND alvo = ${lancamento}::bigint`.execute(db)).rows[0]!.n;
async function recuarTentativas(lancamento: string, minutos: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE fin_automatico_tentativa SET em = em - make_interval(mins => ${minutos}) WHERE origem = 'recebivel' AND alvo = ${lancamento}::bigint`.execute(trx);
  });
}
const pendentes = async () => (await sql<{ n: number }>`SELECT coalesce(sum(fin_recebivel_pendentes(id)), 0)::int AS n FROM fin_lancamento`.execute(db)).rows[0]!.n;

/** Uma taxa fictícia, cadastrada pela tela (o sócio), com a chave do envio. */
const taxa = (o: { maquininha: string; forma: string; bandeira?: string | null; taxaMilesimos: number; prazoDias: number; vigenteDesde: string; empresa?: string }) =>
  cadastrarTaxa(app, socio, { chave: ch(), empresa: "Maquininha fictícia", bandeira: null, ...o });

describe("o caminho de verdade do caixa: a venda no cartão vira valor a receber uma vez só", () => {
  it("sem taxa cadastrada, 'taxa não cadastrada' (nunca zero); a taxa cadastrada depois calcula de novo, com motivo; a soma bate com o lançamento", { timeout: 180_000 }, async () => {
    const dia = await hoje();
    const cx = await caixaAberto();
    const p1 = await pedidoEnviado(4);
    const visa = (await receberPagamento(db, cx.ator, cartao(p1, "credito", 4000, "Visa"))).pagamentos.at(-1)!.id;
    const p2 = await pedidoEnviado(3);
    const master = (await receberPagamento(db, cx.ator, cartao(p2, "credito", 2500, "Mastercard"))).pagamentos.at(-1)!.id;
    await receberPagamento(db, cx.ator, { pedidoId: p2, forma: "pix", valorCentavos: 500, chave: ch() });
    const p3 = await pedidoEnviado(2);
    const elo = (await receberPagamento(db, cx.ator, cartao(p3, "debito", 1500, "Elo"))).pagamentos.at(-1)!.id;
    await receberPagamento(db, cx.ator, { pedidoId: p3, forma: "pix", valorCentavos: 500, chave: ch() });
    const p4 = await pedidoEnviado(3);
    const vale = (await receberPagamento(db, cx.ator, cartao(p4, "vale_refeicao", 2990, "Alelo"))).pagamentos.at(-1)!.id;
    await receberPagamento(db, cx.ator, { pedidoId: p4, forma: "pix", valorCentavos: 10, chave: ch() });
    // O funcionário com a conta: paga no débito; outra quitação no crédito é estornada.
    const p5 = await pedidoEnviado(2);
    await receberPagamento(db, cx.ator, { pedidoId: p5, forma: "conta_funcionario", valorCentavos: 2000, funcionario: ana, chave: ch() });
    await quitarContaDoFuncionario(db, cx.ator, { funcionarioId: anaId, forma: "debito", valorCentavos: 700, bandeira: "Visa", comprovante: "7777", chave: ch() });
    await quitarContaDoFuncionario(db, cx.ator, { funcionarioId: anaId, forma: "credito", valorCentavos: 300, bandeira: "Visa", comprovante: "7878", chave: ch() });
    const quitacoes = await quitacoesDoMeuCaixa(db, cx.ator);
    const qDebito = quitacoes.find((q) => q.forma === "debito")!.id;
    const qCredito = quitacoes.find((q) => q.forma === "credito")!.id;
    await estornarQuitacao(db, cx.ator, { quitacaoId: qCredito, motivo: "Valor digitado errado", autorizacao: sup });
    // A venda no Mastercard é devolvida no caixa.
    await estornarPagamento(db, cx.ator, { pagamentoId: master, motivo: "Cliente quis pagar no Pix", autorizacao: sup });
    await receberPagamento(db, cx.ator, { pedidoId: p2, forma: "pix", valorCentavos: 2500, chave: ch() });

    // Antes do fechamento conferido, nada (o financeiro ainda não tem a venda).
    expect(await lancarValoresAReceber(worker)).toMatchObject({ criados: 0, falhas: 0 });
    await fecharEConferir(cx);
    const lancamento = await doFechamento(cx.sessaoId);
    // Entrou no financeiro e ainda não foi calculado: a leitura diz que o sistema está calculando (8), nada como zero.
    expect((await valoresAReceber(app, financeiro, {})).calculando).toBe(8);
    // Agora, uma vez: crédito Visa, crédito Mastercard e a devolução dele, débito Elo, vale Alelo, a quitação no débito, a no
    // crédito e o estorno dela (8). O Pix, o dinheiro e a conta do funcionário não são cartão.
    expect(await lancarValoresAReceber(worker)).toMatchObject({ criados: 8, recalculados: 0, falhas: 0 });
    expect(await lancarValoresAReceber(worker)).toMatchObject({ criados: 0, recalculados: 0 });
    // A soma do que vai cair (bruto) é a soma das linhas de cartão do lançamento do fechamento, por dia, forma e bandeira.
    const somas = (
      await sql<{ a: string; b: string }>`
        SELECT (SELECT json_agg(x ORDER BY x) FROM (SELECT concat_ws('|', to_char(dia_da_venda, 'YYYY-MM-DD'), forma, bandeira, sum(bruto_centavos)) AS x FROM fin_recebivel WHERE lancamento_id = ${lancamento}::bigint GROUP BY dia_da_venda, forma, bandeira) z)::text AS a,
          (SELECT json_agg(x ORDER BY x) FROM (SELECT concat_ws('|', to_char(competencia, 'YYYY-MM-DD'), forma, bandeira, sum(valor_centavos)) AS x FROM fin_lancamento_linha
             WHERE lancamento_id = ${lancamento}::bigint AND forma IN ('debito', 'credito', 'vale_refeicao', 'vale_alimentacao') GROUP BY competencia, forma, bandeira) z)::text AS b`.execute(db)
    ).rows[0]!;
    expect(somas.a).toBe(somas.b);
    // Sem taxa: a taxa, o líquido e a data ficam nulos (nunca zero).
    const ids = [visa, master, elo, vale, qDebito, qCredito];
    const antes = await atuais(ids);
    // Na ordem do fato e do número: a devolução, o estorno da quitação, as vendas e as quitações.
    expect(antes.map((x) => [x.fato, x.forma, x.bandeira, x.bruto, x.taxa, x.liquido, x.data, x.versao, x.dia_da_venda])).toEqual([
      ["devolucao", "credito", "Mastercard", -2500, null, null, null, 1, dia],
      ["estorno_quitacao", "credito", "Visa", -300, null, null, null, 1, dia],
      ["pagamento", "credito", "Visa", 4000, null, null, null, 1, dia],
      ["pagamento", "credito", "Mastercard", 2500, null, null, null, 1, dia],
      ["pagamento", "debito", "Elo", 1500, null, null, null, 1, dia],
      ["pagamento", "vale_refeicao", "Alelo", 2990, null, null, null, 1, dia],
      ["quitacao", "debito", "Visa", 700, null, null, null, 1, dia],
      ["quitacao", "credito", "Visa", 300, null, null, null, 1, dia],
    ]);
    const sem = await valoresAReceber(app, financeiro, { de: dia, ate: maisDias(dia, 60) });
    expect(sem.totais).toEqual({ quantidade: 0, brutoCentavos: 0, taxaCentavos: 0, liquidoCentavos: 0 });
    expect(sem.semTaxa).toMatchObject({ quantidade: 8, brutoCentavos: 4000 + 2500 - 2500 + 1500 + 2990 + 700 + 300 - 300 });
    expect(sem.semTaxa.itens.every((i) => i.taxa === null && i.taxaCentavos === null && i.liquidoCentavos === null && i.dataPrevista === null)).toBe(true);
    expect(sem.semTaxa.porForma.map((f) => [f.maquininha, f.forma, f.bandeira, f.quantidade, f.brutoCentavos])).toEqual([
      ["caixa", "debito", "Elo", 1, 1500],
      ["caixa", "debito", "Visa", 1, 700],
      ["caixa", "credito", "Mastercard", 2, 0],
      ["caixa", "credito", "Visa", 3, 4000],
      ["caixa", "vale_refeicao", "Alelo", 1, 2990],
    ]);
    expect(sem.calculando).toBe(0);

    // A taxa (fictícia) do crédito, de todas as bandeiras, e a do débito Elo (a da bandeira vale antes da de todas). O vale fica sem.
    await taxa({ maquininha: "caixa", forma: "credito", taxaMilesimos: 3190, prazoDias: 30, vigenteDesde: "2020-01-01" });
    await taxa({ maquininha: "caixa", forma: "debito", taxaMilesimos: 1990, prazoDias: 1, vigenteDesde: "2020-01-01" });
    await taxa({ maquininha: "caixa", forma: "debito", bandeira: "Elo", taxaMilesimos: 1375, prazoDias: 2, vigenteDesde: "2020-01-01" });
    expect(await lancarValoresAReceber(worker)).toMatchObject({ criados: 0, recalculados: 7, falhas: 0 });
    expect(await lancarValoresAReceber(worker)).toMatchObject({ recalculados: 0 });
    const depois = await atuais(ids);
    const de = (fato: string, forma: string, bandeira: string) => depois.find((x) => x.fato === fato && x.forma === forma && x.bandeira === bandeira)!;
    // 4000 × 3,19% = 127,6 → 128; 2500 × 3,19% = 79,75 → 80 (a devolução, −80: a venda deixa de cair inteira); 1500 × 1,375% =
    // 20,625 → 21 (a regra da Elo); 700 × 1,99% = 13,93 → 14; 300 × 3,19% = 9,57 → 10.
    expect([de("pagamento", "credito", "Visa"), de("pagamento", "credito", "Mastercard"), de("devolucao", "credito", "Mastercard"), de("pagamento", "debito", "Elo"), de("quitacao", "debito", "Visa"), de("quitacao", "credito", "Visa"), de("estorno_quitacao", "credito", "Visa")].map((x) => [x.bruto, x.taxa, x.liquido, x.data, x.versao])).toEqual([
      [4000, 128, 3872, maisDias(dia, 30), 2],
      [2500, 80, 2420, maisDias(dia, 30), 2],
      [-2500, -80, -2420, maisDias(dia, 30), 2],
      [1500, 21, 1479, maisDias(dia, 2), 2],
      [700, 14, 686, maisDias(dia, 1), 2],
      [300, 10, 290, maisDias(dia, 30), 2],
      [-300, -10, -290, maisDias(dia, 30), 2],
    ]);
    expect(depois.filter((x) => x.versao === 2).every((x) => /A taxa cadastrada mudou/.test(x.motivo!))).toBe(true);
    expect(de("pagamento", "vale_refeicao", "Alelo")).toMatchObject({ taxa: null, liquido: null, data: null, versao: 1 });
    // O histórico fica: a versão 1 (sem taxa) continua lá.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_recebivel_previsto p JOIN fin_recebivel r ON r.id = p.recebivel_id WHERE r.lancamento_id = ${lancamento}::bigint AND p.versao = 1 AND p.taxa_id IS NULL`.execute(db)).rows[0]!.n).toBe(8);

    // A leitura: o que cai em cada dia, por forma, e o vale sem taxa à parte.
    const v = await valoresAReceber(app, financeiro, { de: dia, ate: maisDias(dia, 60) });
    expect(v.totais).toEqual({ quantidade: 7, brutoCentavos: 4000 + 1500 + 700, taxaCentavos: 128 + 21 + 14, liquidoCentavos: 3872 + 1479 + 686 });
    expect(v.totais.brutoCentavos).toBe(v.totais.taxaCentavos + v.totais.liquidoCentavos);
    expect(v.porDia.map((d) => [d.dia, d.quantidade, d.brutoCentavos, d.taxaCentavos, d.liquidoCentavos])).toEqual([
      [maisDias(dia, 1), 1, 700, 14, 686],
      [maisDias(dia, 2), 1, 1500, 21, 1479],
      [maisDias(dia, 30), 5, 4000, 128, 3872],
    ]);
    expect(v.semTaxa).toMatchObject({ quantidade: 1, brutoCentavos: 2990, porForma: [{ maquininha: "caixa", forma: "vale_refeicao", bandeira: "Alelo", quantidade: 1, brutoCentavos: 2990, primeiraVenda: dia, ultimaVenda: dia }] });
    const item = v.itens.find((i) => i.fato === "pagamento" && i.bandeira === "Elo")!;
    expect(item).toMatchObject({ maquininha: "caixa", forma: "debito", pedidoId: p3, diaDaVenda: dia, brutoCentavos: 1500, taxaCentavos: 21, liquidoCentavos: 1479, dataPrevista: maisDias(dia, 2), versaoDoPrevisto: 2 });
    expect(item.taxa).toMatchObject({ empresa: "Maquininha fictícia", taxaMilesimos: 1375, prazoDias: 2, vigenteDesde: "2020-01-01", versao: 1 });
    // Fora do período (antes do dia em que cai): nada.
    expect((await valoresAReceber(app, financeiro, { de: maisDias(dia, 3), ate: maisDias(dia, 29) })).totais.quantidade).toBe(0);

    // A regra da bandeira cadastrada DEPOIS (o previsto já usava a de todas as bandeiras): ganha, e o worker calcula de novo só
    // as do Visa no crédito (a venda, a quitação e o estorno dela). 4000 × 2,9% = 116; 300 × 2,9% = 8,7 → 9.
    await taxa({ maquininha: "caixa", forma: "credito", bandeira: "Visa", taxaMilesimos: 2900, prazoDias: 28, vigenteDesde: "2020-01-01" });
    expect(await lancarValoresAReceber(worker)).toMatchObject({ recalculados: 3, falhas: 0 });
    const visa2 = (await atuais(ids)).filter((x) => x.bandeira === "Visa" && x.forma === "credito");
    expect(visa2.map((x) => [x.fato, x.bruto, x.taxa, x.data, x.versao])).toEqual([
      ["estorno_quitacao", -300, -9, maisDias(dia, 28), 3],
      ["pagamento", 4000, 116, maisDias(dia, 28), 3],
      ["quitacao", 300, 9, maisDias(dia, 28), 3],
    ]);
    expect((await atuais(ids)).find((x) => x.bandeira === "Mastercard" && x.fato === "pagamento")).toMatchObject({ taxa: 80, versao: 2 });
    // A versão nova da MESMA regra (a de todas as bandeiras do débito, que só tinha a 1): ganha, e só a quitação no débito Visa
    // (que usava essa regra) é calculada de novo. 700 × 2,05% = 14,35 → 14; cai em 3 dias.
    const debito = (await verTaxas(app, socio)).taxas.find((x) => x.maquininha === "caixa" && x.forma === "debito" && x.bandeira === null)!;
    expect(debito.versoes).toHaveLength(1);
    await mudarTaxa(app, socio, { chave: ch(), id: debito.id, versao: 1, motivo: "Contrato do débito corrigido", empresa: "Maquininha fictícia", taxaMilesimos: 2050, prazoDias: 3, vigenteDesde: "2020-01-01" });
    expect(await lancarValoresAReceber(worker)).toMatchObject({ recalculados: 1, falhas: 0 });
    expect((await atuais(ids)).find((x) => x.fato === "quitacao" && x.forma === "debito")).toMatchObject({ taxa: 14, data: maisDias(dia, 3), versao: 3 });
  });
});

describe("a conta da taxa e o cadastro", () => {
  it("o arredondamento: ao centavo mais próximo, o meio centavo para longe do zero; o mesmo no TypeScript e no banco", async () => {
    // Casos escolhidos à mão (o resultado exato e o esperado).
    for (const [bruto, milesimos, esperado] of [
      [50, 1000, 1], // 0,5 → 1
      [49, 1000, 0], // 0,49 → 0
      [150, 1000, 2], // 1,5 → 2
      [-50, 1000, -1], // −0,5 → −1
      [-49, 1000, 0],
      [2500, 1990, 50], // 49,75 → 50
      [1000, 1990, 20], // 19,9 → 20
      [12345, 2345, 289], // 289,49 → 289
      [1, 100000, 1], // 100%
      [999_999_999, 0, 0], // 0% é taxa cadastrada (zero de verdade), não "sem taxa"
      [100_000_000_000, 100000, 100_000_000_000],
    ] as const)
      expect([bruto, milesimos, taxaDoValor(bruto, milesimos)]).toEqual([bruto, milesimos, esperado]);
    // O banco faz a mesma conta (uma grade com meios centavos e negativos).
    const casos: [number, number][] = [];
    for (const b of [-100_001, -2500, -150, -50, -1, 1, 49, 50, 51, 150, 999, 2500, 4000, 12_345, 99_999, 1_000_000_007])
      for (const m of [0, 1, 499, 500, 1000, 1375, 1990, 2345, 3190, 4999, 50_000, 99_999, 100_000]) casos.push([b, m]);
    const banco = (
      await sql<{ t: string }>`SELECT fin_taxa_centavos((e->>'b')::bigint, (e->>'m')::integer)::text AS t FROM jsonb_array_elements(${JSON.stringify(casos.map(([b, m]) => ({ b, m })))}::jsonb) WITH ORDINALITY AS x(e, o) ORDER BY x.o`.execute(db)
    ).rows.map((r) => Number(r.t));
    expect(banco).toEqual(casos.map(([b, m]) => taxaDoValor(b, m)));
    expect(() => taxaDoValor(100, -1)).toThrow();
    expect(() => taxaDoValor(100, 100_001)).toThrow();
    expect(() => taxaDoValor(1.5, 100)).toThrow();
  });

  it("o cadastro: a chave do envio, a versão vista, o motivo, a regra repetida e as recusas", { timeout: 60_000 }, async () => {
    const dia = await hoje();
    const chave = ch();
    const corpo = { chave, maquininha: "caixa", forma: "vale_alimentacao", bandeira: "Ticket", empresa: "Vale fictício", taxaMilesimos: 6500, prazoDias: 30, vigenteDesde: dia };
    const t = await cadastrarTaxa(app, socio, corpo);
    expect(t).toMatchObject({ maquininha: "caixa", forma: "vale_alimentacao", bandeira: "Ticket", ultima: { versao: 1, taxaMilesimos: 6500, motivo: null }, valeHoje: { versao: 1 } });
    // O mesmo envio de novo (resposta perdida): o mesmo, sem gravar outra; com outros dados: 409 ja_gravado.
    expect((await cadastrarTaxa(app, socio, corpo)).id).toBe(t.id);
    expect(await erroDe(cadastrarTaxa(app, socio, { ...corpo, taxaMilesimos: 6000 }))).toMatchObject({ codigo: "conflito", dados: { codigo: "ja_gravado" } });
    // Dois cadastros da mesma regra ao mesmo tempo (chaves diferentes): um entra, o outro é 409 ja_cadastrada (a trava da regra).
    const juntos = await Promise.allSettled([0, 1, 2].map(() => cadastrarTaxa(app, socio, { ...corpo, chave: ch(), forma: "vale_alimentacao", bandeira: "VR" })));
    expect(juntos.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    for (const x of juntos.filter((y) => y.status === "rejected")) expect((x as PromiseRejectedResult).reason).toMatchObject({ codigo: "conflito", dados: { codigo: "ja_cadastrada" } });
    // A mesma regra com outra chave: 409 ja_cadastrada (muda-se a que existe).
    expect(await erroDe(cadastrarTaxa(app, socio, { ...corpo, chave: ch() }))).toMatchObject({ codigo: "conflito", dados: { codigo: "ja_cadastrada", id: t.id } });
    // Mudar: com motivo e a versão vista; o mesmo conteúdo não grava; versão velha: 409 versao_mudou.
    const mudar = { chave: ch(), id: t.id, versao: 1, motivo: "Contrato novo do vale", empresa: "Vale fictício", taxaMilesimos: 5900, prazoDias: 28, vigenteDesde: maisDias(dia, 10) };
    const m = await mudarTaxa(app, financeiro, mudar);
    expect(m.ultima).toMatchObject({ versao: 2, taxaMilesimos: 5900, prazoDias: 28, motivo: "Contrato novo do vale", vigenteDesde: maisDias(dia, 10) });
    // A que vale hoje continua a 1 (a 2 começa daqui a 10 dias).
    expect(m.valeHoje).toMatchObject({ versao: 1, taxaMilesimos: 6500 });
    expect((await mudarTaxa(app, financeiro, mudar)).ultima.versao).toBe(2);
    expect(await erroDe(mudarTaxa(app, financeiro, { ...mudar, taxaMilesimos: 5000 }))).toMatchObject({ dados: { codigo: "ja_gravado" } });
    expect(await erroDe(mudarTaxa(app, financeiro, { ...mudar, chave: ch(), taxaMilesimos: 5000 }))).toMatchObject({ codigo: "conflito", dados: { codigo: "versao_mudou" } });
    expect((await mudarTaxa(app, financeiro, { ...mudar, chave: ch(), versao: 2, motivo: "Sem mudança" })).ultima.versao).toBe(2);
    expect((await erroDe(mudarTaxa(app, financeiro, { ...mudar, chave: ch(), versao: 2, motivo: "x" }))).codigo).toBe("dados_invalidos");
    // As recusas: online e totem só no crédito sem bandeira; bandeira fora da lista; taxa e prazo fora; a data longe demais.
    for (const [extra, erro] of [
      [{ maquininha: "totem", forma: "debito", bandeira: null }, /crédito, sem bandeira/],
      [{ maquininha: "online", forma: "credito", bandeira: "Visa" }, /crédito, sem bandeira/],
      [{ bandeira: "Bandeira inventada" }, /Bandeira inválida/],
      [{ taxaMilesimos: 100_001 }, /não passa de 100%/],
      [{ taxaMilesimos: 1.5 }, /milésimos/],
      [{ prazoDias: 366 }, /365 dias/],
      [{ vigenteDesde: maisDias(dia, 367) }, /até um ano à frente/],
      [{ vigenteDesde: "2019-12-31" }, /2020 em diante/],
      [{ vigenteDesde: "2026-02-30" }, /inválido/],
      [{ forma: "pix" }, /Forma inválida/],
    ] as const)
      expect((await erroDe(cadastrarTaxa(app, socio, { ...corpo, chave: ch(), forma: "debito", bandeira: null, ...extra }))).message, JSON.stringify(extra)).toMatch(erro);
    // A auditoria (alvo fin_taxa: quem não vê o financeiro não vê os detalhes) com o antes e o depois.
    const aud = (await sql<{ detalhes: Record<string, unknown> }>`SELECT detalhes FROM auditoria WHERE alvo_tipo = 'fin_taxa' AND alvo_id = ${String(t.id)} ORDER BY id`.execute(db)).rows.map((r) => r.detalhes);
    expect(aud.map((d) => d.operacao)).toEqual(["cadastrar_taxa", "mudar_taxa"]);
    expect(aud[1]).toMatchObject({ antes: { taxaMilesimos: 6500 }, depois: { taxaMilesimos: 5900 }, motivo: "Contrato novo do vale" });
  });
});

describe("a vigência, a virada do dia no fuso da loja, o totem e a loja online", () => {
  it("a taxa vale a partir do dia da loja: 23:59:59,999 é do dia anterior; a correção no mesmo dia vale no lugar; a devolução tira a venda inteira", { timeout: 120_000 }, async () => {
    const d = maisDias(await hoje(), -20);
    const antes = maisDias(d, -1);
    const fim = await semCaixaFicticio({ em: await naLoja(antes, "23:59:59.999"), valor: 1990, ponto: "totem" });
    const virada = await semCaixaFicticio({ em: await naLoja(d, "00:00:00"), valor: 1010, ponto: "totem" });
    const online = await semCaixaFicticio({ em: await naLoja(d, "12:00:00"), valor: 3333, ponto: "online" });
    await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(d) });
    expect(await doSemCaixa(antes, "totem")).toBeDefined();
    // A taxa do totem começa no dia d (fictícia: 2%, cai no dia seguinte).
    const t = await taxa({ maquininha: "totem", forma: "credito", empresa: "Maquininha do totem fictícia", taxaMilesimos: 2000, prazoDias: 1, vigenteDesde: d });
    expect(await lancarValoresAReceber(worker)).toMatchObject({ falhas: 0 });
    expect((await atuais([fim, virada, online])).map((x) => [x.fato_id, x.dia_da_venda, x.taxa, x.liquido, x.data])).toEqual([
      [fim, antes, null, null, null],
      [virada, d, 20, 990, maisDias(d, 1)],
      [online, d, null, null, null],
    ]);
    // A correção para o dia anterior (versão 2, vale desde antes): a venda das 23:59 passa a ter taxa; a das 00:00 continua com a
    // versão 1 (o "vale a partir de" mais recente que não passa do dia dela é o d).
    const v2 = await mudarTaxa(app, socio, { chave: ch(), id: t.id, versao: 1, motivo: "Começou um dia antes", empresa: "Maquininha do totem fictícia", taxaMilesimos: 2500, prazoDias: 1, vigenteDesde: antes });
    expect(v2.ultima.versao).toBe(2);
    expect(await lancarValoresAReceber(worker)).toMatchObject({ recalculados: 1, falhas: 0 });
    expect((await atuais([fim, virada])).map((x) => [x.fato_id, x.taxa, x.data, x.versao])).toEqual([
      [fim, 50, d, 2], // 1990 × 2,5% = 49,75 → 50; cai no dia seguinte ao da venda (d)
      [virada, 20, maisDias(d, 1), 1],
    ]);
    // A correção da versão do dia d (versão 3, mesmo "vale a partir de"): vale no lugar da 1.
    await mudarTaxa(app, socio, { chave: ch(), id: t.id, versao: 2, motivo: "A taxa do contrato era outra", empresa: "Maquininha do totem fictícia", taxaMilesimos: 1800, prazoDias: 2, vigenteDesde: d });
    expect(await lancarValoresAReceber(worker)).toMatchObject({ recalculados: 1 });
    expect((await atuais([virada]))[0]).toMatchObject({ taxa: 18, liquido: 992, data: maisDias(d, 2), versao: 2 });
    // A devolução da venda das 00:00, confirmada dias depois, no dia dela: tira exatamente o que a venda ia dar, na mesma data.
    const depois = maisDias(d, 3);
    await devolverSemCaixa(virada, await naLoja(depois, "09:00"));
    await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(depois) });
    expect(await lancarValoresAReceber(worker)).toMatchObject({ criados: 1, falhas: 0 });
    const dev = (await atuais([virada])).find((x) => x.fato === "devolucao")!;
    expect(dev).toMatchObject({ bruto: -1010, taxa: -18, liquido: -992, data: maisDias(d, 2), dia_da_venda: d, versao: 1 });
    expect((await sql<{ d: string }>`SELECT to_char(dia_do_fato, 'YYYY-MM-DD') AS d FROM fin_recebivel WHERE fato = 'devolucao' AND fato_id = ${virada}`.execute(db)).rows[0]!.d).toBe(depois);
    // A loja online sem taxa: aparece sem taxa, com a maquininha certa.
    const v = await valoresAReceber(app, socio, { de: maisDias(d, -2), ate: maisDias(d, 5) });
    expect(v.semTaxa.porForma).toEqual(expect.arrayContaining([expect.objectContaining({ maquininha: "online", forma: "credito", bandeira: null, brutoCentavos: 3333 })]));
    expect(v.porDia.find((x) => x.dia === maisDias(d, 2))).toMatchObject({ brutoCentavos: 0, taxaCentavos: 0, liquidoCentavos: 0, quantidade: 2 });
    expect(await pendentes()).toBe(0);
  });
});

describe("dois workers, o cadastro ao mesmo tempo e o que falha", () => {
  it("dois workers ao mesmo tempo (quatro voltas): cada venda uma vez; com a taxa cadastrada no meio, todas terminam com a taxa que vale", { timeout: 120_000 }, async () => {
    const d = maisDias(await hoje(), -30);
    const ids: number[] = [];
    for (let i = 0; i < 16; i++) ids.push(await semCaixaFicticio({ em: await naLoja(d, `1${i % 10}:0${i % 6}`), valor: 101 + i * 37, ponto: i % 2 ? "totem" : "online" }));
    await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(d) });
    const voltas = await Promise.all([lancarValoresAReceber(worker), lancarValoresAReceber(outroWorker), lancarValoresAReceber(worker), lancarValoresAReceber(outroWorker)]);
    expect(voltas.reduce((a, v) => a + v.criados, 0)).toBe(16);
    expect(voltas.reduce((a, v) => a + v.falhas, 0)).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_recebivel WHERE fato_id = ANY(${ids}::int[])`.execute(db)).rows[0]!.n).toBe(16);
    // O cadastro da taxa da loja online e as voltas dos dois workers ao mesmo tempo: no fim, todas com a taxa que vale, uma
    // versão a mais no máximo, e nada pendente.
    const [, ...r] = await Promise.all([
      taxa({ maquininha: "online", forma: "credito", taxaMilesimos: 4990, prazoDias: 14, vigenteDesde: "2020-01-01" }),
      lancarValoresAReceber(worker),
      lancarValoresAReceber(outroWorker),
    ]);
    expect(r.reduce((a, v) => a + v.falhas, 0)).toBe(0);
    await lancarValoresAReceber(worker);
    expect(await pendentes()).toBe(0);
    const doOnline = (await atuais(ids)).filter((x) => x.taxa !== null);
    expect(doOnline).toHaveLength(8);
    expect(doOnline.every((x) => x.taxa === taxaDoValor(x.bruto, 4990) && x.versao <= 2)).toBe(true);
  });

  it("a taxa gravada numa transação aberta: o worker espera a trava e calcula com ela (nunca com a de antes)", { timeout: 60_000 }, async () => {
    const d = maisDias(await hoje(), -40);
    const id = await semCaixaFicticio({ em: await naLoja(d, "15:00"), valor: 10_000, ponto: "totem" });
    await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(d) });
    const existente = (await verTaxas(app, socio)).taxas.find((x) => x.maquininha === "totem") ?? (await taxa({ maquininha: "totem", forma: "credito", taxaMilesimos: 2000, prazoDias: 1, vigenteDesde: maisDias(d, 10) }));
    let volta: Promise<unknown> | null = null;
    await app.transaction().execute(async (trx) => {
      // A versão nova (fictícia, 1,23%, a partir do dia d − 1) ainda não terminou de gravar quando o worker começa.
      await sql`INSERT INTO fin_taxa_versao (taxa_id, versao, empresa, taxa_milesimos, prazo_dias, vigente_desde, motivo, chave, por)
        VALUES (${existente.id}, ${existente.ultima.versao + 1}, 'Maquininha do totem fictícia', 1230, 3, ${maisDias(d, -1)}::date, 'Gravada ao mesmo tempo', ${ch()}, ${socio.usuarioId})`.execute(trx);
      volta = lancarValoresAReceber(worker);
      await new Promise((r) => setTimeout(r, 600));
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_recebivel WHERE fato_id = ${id}`.execute(db)).rows[0]!.n).toBe(0);
    });
    expect(await volta).toMatchObject({ falhas: 0 });
    expect((await atuais([id]))[0]).toMatchObject({ taxa: 123, liquido: 9877, data: maisDias(d, 3), versao: 1 });
    // As vendas de antes que a versão nova também atinge (se houver) a volta seguinte calcula de novo; depois, nada falta.
    expect(await lancarValoresAReceber(worker)).toMatchObject({ criados: 0, falhas: 0 });
    expect(await pendentes()).toBe(0);
  });

  it("o erro passageiro não conta; o de verdade conta, espera 30 minutos e 2 horas, avisa na 3ª e o lançamento continua na fila; o aviso sai sozinho", { timeout: 120_000 }, async () => {
    const d = maisDias(await hoje(), -50);
    await semCaixaFicticio({ em: await naLoja(d, "13:00"), valor: 4250, ponto: "online" });
    await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(d) });
    const lancamento = (await doSemCaixa(d, "online"))!;
    // Passageiro: a trava do lançamento ocupada por outra conexão e o worker com lock_timeout curto (55P03): não conta.
    const u = new URL(iso.url);
    u.searchParams.set("options", "-c role=erp_worker -c lock_timeout=300");
    const apressado = criarBanco(u.href, 2);
    try {
      await db.transaction().execute(async (trx) => {
        await sql`SELECT pg_advisory_xact_lock(hashtext(${`fin_recebivel:${lancamento}`}))`.execute(trx);
        expect(await lancarValoresAReceber(apressado)).toMatchObject({ passageiras: 1, falhas: 0, criados: 0 });
      });
    } finally {
      await apressado.destroy();
    }
    expect(await tentativas(lancamento)).toBe(0);
    // De verdade: sem a permissão de gravar o previsto (42501), a volta falha e conta; uma por volta (a espera).
    await sql`REVOKE INSERT ON fin_recebivel_previsto FROM erp_worker`.execute(db);
    try {
      expect(await lancarValoresAReceber(worker)).toMatchObject({ falhas: 1, criados: 0 });
      expect(await tentativas(lancamento)).toBe(1);
      await lancarValoresAReceber(worker);
      expect(await tentativas(lancamento)).toBe(1);
      await recuarTentativas(lancamento, 29);
      await lancarValoresAReceber(worker);
      expect(await tentativas(lancamento)).toBe(1);
      await recuarTentativas(lancamento, 2);
      await lancarValoresAReceber(worker);
      expect(await tentativas(lancamento)).toBe(2);
      await recuarTentativas(lancamento, 119);
      await lancarValoresAReceber(worker);
      expect(await tentativas(lancamento)).toBe(2);
      expect(await avisosDo(lancamento)).toEqual([]);
      await recuarTentativas(lancamento, 2);
      await lancarValoresAReceber(worker);
      expect(await tentativas(lancamento)).toBe(3);
      const [aviso] = await avisosDo(lancamento);
      expect(aviso).toMatchObject({ tipo: TIPO_DO_AVISO_DO_RECEBIVEL.falhou, resolvido: null });
      expect([...aviso!.para_cargos].sort()).toEqual([...CARGOS_DO_AVISO_DO_RECEBIVEL].sort());
      expect(aviso!.texto).toMatch(new RegExp(`As vendas no cartão da loja online de ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} não entraram em Valores a receber .*1 venda ou devolução, R\\$ 42,50`));
      expect(aviso!.texto).toMatch(/não lance nada à mão/);
      expect(aviso!.texto).not.toMatch(/Lance à mão|lance à mão em|lance a venda|cadastre de novo/);
      // Continua na fila: 2 horas depois, tenta de novo (a 4ª conta, sem outro aviso).
      await recuarTentativas(lancamento, 121);
      await lancarValoresAReceber(worker);
      expect(await tentativas(lancamento)).toBe(4);
      expect(await avisosDo(lancamento)).toHaveLength(1);
    } finally {
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    }
    await recuarTentativas(lancamento, 121);
    expect(await lancarValoresAReceber(worker)).toMatchObject({ criados: 1, falhas: 0 });
    expect((await avisosDo(lancamento))[0]!.resolvido).not.toBeNull();
    // A falha registrada depois de tudo ter entrado (outro worker) não conta.
    await registrarFalhaDoRecebivel(worker, lancamento, new Error("atrasada"));
    expect(await tentativas(lancamento)).toBe(4);
  });

  it("o previsto que não recalcula (a taxa mudou e a gravação falha) também avisa, sem mandar cadastrar de novo", { timeout: 90_000 }, async () => {
    const d = maisDias(await hoje(), -55);
    const id = await semCaixaFicticio({ em: await naLoja(d, "11:00"), valor: 2000, ponto: "totem" });
    await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(d) });
    await lancarValoresAReceber(worker);
    const lancamento = (await doSemCaixa(d, "totem"))!;
    const t = (await verTaxas(app, socio)).taxas.find((x) => x.maquininha === "totem") ?? (await taxa({ maquininha: "totem", forma: "credito", taxaMilesimos: 2000, prazoDias: 1, vigenteDesde: maisDias(d, 10) }));
    await mudarTaxa(app, socio, { chave: ch(), id: t.id, versao: t.ultima.versao, motivo: "Taxa nova do totem", empresa: "Maquininha do totem fictícia", taxaMilesimos: 999, prazoDias: 5, vigenteDesde: "2020-01-01" });
    await sql`REVOKE INSERT ON fin_recebivel_previsto FROM erp_worker`.execute(db);
    try {
      for (let i = 0; i < 3; i++) {
        await lancarValoresAReceber(worker);
        await recuarTentativas(lancamento, 121);
      }
      const [aviso] = await avisosDo(lancamento);
      expect(aviso!.texto).toMatch(/ainda não foram calculadas com a taxa cadastrada por último .*1 venda\)\. O sistema continua tentando a cada 2 horas: não lance nada à mão nem cadastre a taxa de novo/);
    } finally {
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    }
    await lancarValoresAReceber(worker);
    expect((await atuais([id]))[0]).toMatchObject({ taxa: 20, data: maisDias(d, 5) });
    expect((await avisosDo(lancamento))[0]!.resolvido).not.toBeNull();
  });

  it("24 horas sem entrar: avisa uma vez que o sistema continua tentando; sai quando vem o das 3 falhas, e este quando tudo entra", { timeout: 60_000 }, async () => {
    const d = maisDias(await hoje(), -60);
    await semCaixaFicticio({ em: await naLoja(d, "20:00"), valor: 800, ponto: "online" });
    await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(d) });
    const lancamento = (await doSemCaixa(d, "online"))!;
    const criado = (await sql<{ t: Date }>`SELECT greatest(l.criado_em, i.desde) AS t FROM fin_lancamento l CROSS JOIN fin_recebivel_inicio i WHERE l.id = ${lancamento}::bigint`.execute(db)).rows[0]!.t;
    const horas = (h: number) => new Date(criado.getTime() + h * 3_600_000);
    await sql`REVOKE INSERT ON fin_recebivel_previsto FROM erp_worker`.execute(db);
    try {
      expect(await lancarValoresAReceber(worker, { agora: horas(23) })).toMatchObject({ atrasados: 0, falhas: 1 });
      expect(await lancarValoresAReceber(worker, { agora: horas(25) })).toMatchObject({ atrasados: 1, falhas: 1 });
      const [demora] = await avisosDo(lancamento);
      expect(demora).toMatchObject({ tipo: TIPO_DO_AVISO_DO_RECEBIVEL.demorando, resolvido: null });
      expect(demora!.texto).toMatch(/ainda não entraram em Valores a receber \(1 venda ou devolução, R\$ 8,00\)\. O sistema continua tentando e calcula cada venda uma vez só: não lance nada à mão/);
      expect(await lancarValoresAReceber(worker, { agora: horas(28) })).toMatchObject({ atrasados: 0, falhas: 1 });
      const [d2, falha] = await avisosDo(lancamento);
      expect(d2!.resolvido).not.toBeNull();
      expect(falha).toMatchObject({ tipo: TIPO_DO_AVISO_DO_RECEBIVEL.falhou, resolvido: null });
    } finally {
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    }
    expect(await lancarValoresAReceber(worker, { agora: horas(31) })).toMatchObject({ criados: 1 });
    expect((await avisosDo(lancamento)).map((a) => a.resolvido !== null)).toEqual([true, true]);
  });
});

describe("o desempenho: a conta cara só para o que o cadastro mudou (revisão do PR 785, B1)", () => {
  /**
   * Quantas vezes `fin_recebivel_calculo` rodou no banco enquanto `fazer` usou uma conexão própria (no papel `papel`, com a
   * contagem das funções ligada). A conexão termina no fim (o PostgreSQL grava a contagem ao fechar); uma chamada de controle
   * conhecida mostra que a contagem já chegou.
   */
  async function chamadasDoCalculo(papel: "erp_worker" | "erp_app", fazer: (b: Banco) => Promise<unknown>): Promise<number> {
    const contar = async () =>
      Number((await sql<{ n: string }>`SELECT coalesce(sum(calls), 0)::text AS n FROM pg_stat_user_functions WHERE funcname = 'fin_recebivel_calculo'`.execute(db)).rows[0]!.n);
    const antes = await contar();
    const u = new URL(iso.url);
    u.searchParams.set("options", `-c track_functions=all -c role=${papel}`);
    const b = criarBanco(u.href, 1);
    try {
      await fazer(b);
      // O controle: exatamente uma chamada.
      await sql`SELECT * FROM fin_recebivel_calculo((SELECT min(id) FROM fin_recebivel))`.execute(b);
    } finally {
      await b.destroy();
    }
    for (let i = 0; i < 50 && (await contar()) === antes; i++) await new Promise((r) => setTimeout(r, 100));
    return (await contar()) - antes - 1;
  }

  it("a volta sem nada a fazer, a leitura e o que falta de cada lançamento não calculam de novo venda por venda", { timeout: 60_000 }, async () => {
    // Tudo em dia antes de medir (a volta normal), e com vendas guardadas o bastante para a conta por venda aparecer.
    await lancarValoresAReceber(worker);
    expect(await pendentes()).toBe(0);
    const guardados = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_recebivel`.execute(db)).rows[0]!.n;
    expect(guardados).toBeGreaterThanOrEqual(30);
    expect(await chamadasDoCalculo("erp_worker", (b) => lancarValoresAReceber(b))).toBe(0);
    expect(await chamadasDoCalculo("erp_app", (b) => valoresAReceber(b, financeiro, { de: "2026-01-01", ate: "2026-12-31" }))).toBe(0);
    expect(await chamadasDoCalculo("erp_worker", (b) => sql`SELECT fin_recebivel_pendentes(id) FROM fin_lancamento`.execute(b))).toBe(0);
    // Uma taxa nova que muda poucas vendas: a conta cara só para elas (a volta, o cálculo de cada uma e o gatilho), não para todas.
    const d = maisDias(await hoje(), -80);
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push(await semCaixaFicticio({ em: await naLoja(d, `1${i}:00`), valor: 700 + i, ponto: "totem" }));
    await lancarPagamentosSemCaixa(worker, { agora: await depoisDoFim(d) });
    await lancarValoresAReceber(worker);
    const t = (await verTaxas(app, socio)).taxas.find((x) => x.maquininha === "totem") ?? (await taxa({ maquininha: "totem", forma: "credito", taxaMilesimos: 2000, prazoDias: 1, vigenteDesde: maisDias(d, 10) }));
    await mudarTaxa(app, socio, { chave: ch(), id: t.id, versao: t.ultima.versao, motivo: "Só o dia d", empresa: "Maquininha do totem fictícia", taxaMilesimos: 1111, prazoDias: 4, vigenteDesde: d });
    let volta = { recalculados: 0 };
    const chamadas = await chamadasDoCalculo("erp_worker", async (b) => {
      volta = await lancarValoresAReceber(b);
    });
    // As 3 vendas do dia d e as de depois que usavam uma versão mais antiga (a nova ganha delas): cada uma passa pela conta cara
    // no máximo 3 vezes (a volta que acha, o cálculo gravado e o gatilho que confere); as outras guardadas, nenhuma.
    expect(volta.recalculados).toBeGreaterThanOrEqual(3);
    expect(chamadas).toBeLessThanOrEqual(3 * volta.recalculados);
    expect(chamadas).toBeLessThan(guardados);
    expect((await atuais(ids)).map((x) => [x.taxa, x.data])).toEqual(ids.map((_, i) => [taxaDoValor(700 + i, 1111), maisDias(d, 4)]));
    expect(await pendentes()).toBe(0);
  });
});

describe("a leitura, quem vê, quem cadastra e o catálogo", () => {
  it("as faturas fechadas das empresas em aberto e o que os funcionários devem, lidos da fonte", { timeout: 60_000 }, async () => {
    const empresa = `Empresa fictícia ${sufixo}`;
    const fatura = await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const c = (await sql<{ id: number }>`INSERT INTO convenio (unidade_id, sal, por) VALUES (${unidade}, ${"a".repeat(32)}, ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO convenio_versao (convenio_id, versao, empresa, ativo, vigencia_inicio, desconto_tipo, desconto_porcento, dias, identificacao, quem_paga, canais, por)
        VALUES (${c}, 1, ${empresa}, true, '2026-01-01', 'porcento', 10, '{1,2,3,4,5}', 'lista', 'empresa', '{balcao}', ${socio.usuarioId})`.execute(trx);
      const f = (await sql<{ id: number }>`INSERT INTO convenio_fatura (convenio_id, mes, total_centavos, pedidos, por) VALUES (${c}, '2026-10', 50000, 7, ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO convenio_fatura_quitacao (fatura_id, forma, valor_centavos, recebido_em, chave, por) VALUES (${f}, 'pix', 20000, '2026-11-05', ${ch()}, ${socio.usuarioId})`.execute(trx);
      const q = (await sql<{ id: number }>`INSERT INTO convenio_fatura_quitacao (fatura_id, forma, valor_centavos, recebido_em, chave, por) VALUES (${f}, 'pix', 5000, '2026-11-06', ${ch()}, ${socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO convenio_fatura_quitacao_estorno (quitacao_id, motivo, por) VALUES (${q}, 'Lançada errada', ${socio.usuarioId})`.execute(trx);
      // Outra fatura já quitada inteira: não aparece.
      await sql`INSERT INTO convenio_fatura (convenio_id, mes, total_centavos, pedidos, por) VALUES (${c}, '2026-09', 0, 0, ${socio.usuarioId})`.execute(trx);
      return c;
    });
    const v = await valoresAReceber(app, financeiro, {});
    expect(v.faturasDasEmpresas.filter((f) => f.convenioId === fatura)).toEqual([{ convenioId: fatura, empresa, mes: "2026-10", totalCentavos: 50000, quitadoCentavos: 20000, emAbertoCentavos: 30000 }]);
    const fonte = await contasAReceberDosFuncionarios(app, financeiro, {});
    const devendo = fonte.contas.filter((c) => c.saldoCentavos > 0);
    expect(v.contasDosFuncionarios).toEqual({ quantidade: devendo.length, saldoCentavos: devendo.reduce((s, c) => s + c.saldoCentavos, 0) });
    expect(v.contasDosFuncionarios.quantidade).toBeGreaterThanOrEqual(1);
    // Sem período: de hoje até daqui a 45 dias; período ao contrário ou longo demais: recusado.
    const dia = await hoje();
    expect([v.de, v.ate]).toEqual([dia, maisDias(dia, 45)]);
    expect((await erroDe(valoresAReceber(app, financeiro, { de: dia, ate: maisDias(dia, -1) }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(valoresAReceber(app, financeiro, { de: dia, ate: maisDias(dia, 366) }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(valoresAReceber(app, financeiro, { de: dia, outro: 1 }))).codigo).toBe("dados_invalidos");
  });

  it("quem vê e quem cadastra: os sócios, o administrador, o financeiro e o programador; o gerente (não sócio), o caixa, o supervisor e o contador, não (com a recusa na auditoria)", { timeout: 60_000 }, async () => {
    for (const cargo of ["dono", "gerente_geral", "administrador", "financeiro", "programador"]) {
      const quem = await atorDoCargo(db, cargo);
      expect((await valoresAReceber(app, quem, {})).de, cargo).toBe(await hoje());
      expect((await verTaxas(app, quem)).podeGerenciar, cargo).toBe(true);
      // Corpo vazio: passa da permissão e para na validação (nada muda).
      expect((await erroDe(cadastrarTaxa(app, quem, {}))).codigo, cargo).toBe("dados_invalidos");
      expect((await erroDe(mudarTaxa(app, quem, {}))).codigo, cargo).toBe("dados_invalidos");
    }
    for (const cargo of ["gerente", "caixa", "supervisor", "atendente", "contador"]) {
      const quem = await atorDoCargo(db, cargo).catch(() => null);
      if (!quem) continue;
      expect((await erroDe(valoresAReceber(app, quem, {}))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(verTaxas(app, quem))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(cadastrarTaxa(app, quem, { chave: ch(), maquininha: "caixa", forma: "debito", bandeira: null, empresa: "X fictícia", taxaMilesimos: 1, prazoDias: 1, vigenteDesde: "2020-01-01" }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(mudarTaxa(app, quem, {}))).codigo, cargo).toBe("sem_permissao");
      const recusa = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${quem.usuarioId} AND resultado = 'recusado' AND alvo_tipo = 'fin_taxa'`.execute(db)).rows[0]!.n;
      expect(recusa, cargo).toBeGreaterThanOrEqual(4);
    }
    // O financeiro vê e cadastra (H16: "pelos sócios e pelo financeiro"); o gerente (não sócio) nunca (decisão 0041).
    expect(pode("financeiro", "financeiro.gerenciar")).toBe(true);
    expect(pode("gerente", "financeiro.ver")).toBe(false);
  });

  it("os avisos no catálogo, com o destino que quem recebe pode abrir; o gerente não vê", () => {
    for (const tipo of Object.values(TIPO_DO_AVISO_DO_RECEBIVEL)) {
      expect(comoSaiDoAviso(tipo, "alerta")).toBe("mao");
      expect(aparenciaDoAviso(tipo, "alerta").titulo).toMatch(/Valores a receber/);
      for (const cargo of CARGOS_DO_AVISO_DO_RECEBIVEL) {
        expect(pode(cargo, "financeiro.ver"), cargo).toBe(true);
        // Levam à tela de Valores a receber (E30 PR 12, D83).
        expect(destinoDoAviso(cargo, tipo, "alerta", {}), `${tipo} ${cargo}`).toMatchObject({ visivel: true, destino: { caminho: "/financeiro/valores-a-receber" } });
      }
      expect(destinoDoAviso("gerente", tipo, "alerta", {}).visivel).toBe(false);
    }
  });
});
