/**
 * A conciliação do extrato (E30 PR 14; RC-15; decisão 0079, adendo do PR 14; H8 e H21; migração 0239), contra PostgreSQL real, num
 * banco só deste arquivo (o worker calcula os valores a receber de todas as vendas do banco), com a gestão e o worker nos papéis de
 * verdade (`erp_app` e `erp_worker`), as pessoas pelo login de verdade, e só dados fictícios. Regra crítica de DINHEIRO e de
 * CONCORRÊNCIA.
 *
 * Cobre: quem vê e quem concilia (com a recusa na auditoria); as sugestões (o pagamento, o valor a receber um a um e o repasse que
 * junta vários, a transferência; exata e confirmável, a ambígua não); conciliar (o clique repetido, a linha, o pagamento e o valor
 * a receber em uma só conciliação em vigor; o pagamento de outra conta; o valor diferente só com observação; o depósito do cofre);
 * "confirmar os exatos" (o que mudou é pulado); desfazer (motivo, uma vez, a linha livre de novo na geração seguinte); o estorno da
 * importação e o do pagamento conciliados, recusados; as divergências; a virada do dia no fuso da loja; e as corridas: duas pessoas
 * na mesma linha, a conciliação junto do estorno da importação e do estorno do pagamento, desfazer junto de conciliar.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  aprovarContaAPagar,
  cadastrarTaxa,
  conciliarExtrato,
  confirmarExatosDoExtrato,
  desfazerConciliacaoDoExtrato,
  diasUteisEntre,
  estornarImportacaoDoExtrato,
  estornarPagamentoDaConta,
  importarExtrato,
  estornarMovimentoDoSocio,
  lancarContaAPagar,
  lancarMovimentoDoSocio,
  lancarPagamentosSemCaixa,
  lancarValoresAReceber,
  pagarContaAPagar,
  salvarContaFinanceira,
  juntarPeriodos,
  LIMITES_DA_CONCILIACAO,
  ondeFicaNaCobertura,
  sugerirPares,
  verConciliacao,
  verPlanoDeContas,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, bancoDoPapel } from "./apoio";
import { ofxSgml } from "./extrato-ficticio";

let compartilhado: Banco;
let iso: Awaited<ReturnType<typeof abrirBancoSoDoTeste>>;
let db: Banco;
let app: Banco;
let worker: Banco;
let energia: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `conc-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const b64 = (t: string) => Buffer.from(t).toString("base64");
const maisDias = (dia: string, k: number) => new Date(Date.parse(`${dia}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
const semana = (dia: string) => new Date(`${dia}T12:00:00Z`).getUTCDay();

let daSemente: Record<"socio" | "dono" | "adm" | "financeiro" | "programador", Ator>;

beforeAll(async () => {
  compartilhado = bancoDeTeste();
  iso = await abrirBancoSoDoTeste(compartilhado, "conciliacao");
  db = iso.isolado;
  app = await bancoDoPapel(db, "erp_app", iso.url);
  worker = await bancoDoPapel(db, "erp_worker", iso.url);
  daSemente = {
    socio: await atorDoCargo(db, "gerente_geral"),
    dono: await atorDoCargo(db, "dono"),
    adm: await atorDoCargo(db, "administrador"),
    financeiro: await atorDoCargo(db, "financeiro"),
    programador: await atorDoCargo(db, "programador"),
  };
  energia = (await verPlanoDeContas(db, daSemente.socio)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
}, 120_000);
afterAll(async () => {
  await worker?.destroy();
  await app?.destroy();
  await iso?.fechar();
  await compartilhado?.destroy();
});

// ---------------------------------------------------------------- a loja de cada teste

type Loja = Awaited<ReturnType<typeof lojaNova>>;
/**
 * Cada teste numa loja nova (o limite é de 20 importações de extrato por dia na loja): as mesmas pessoas trabalhando nela, e os
 * sócios com o cargo nela também (o banco confere quem aprova a conta a pagar pela loja).
 */
async function lojaNova(fuso = "America/Sao_Paulo") {
  const id = (
    await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome, fuso_horario) SELECT empresa_id, ${`Loja da conciliação ${sufixo} ${++n}`}, ${fuso} FROM unidade WHERE id = ${daSemente.socio.unidadeId} RETURNING id`.execute(db)
  ).rows[0]!.id;
  for (const [a, cargo] of [[daSemente.socio, "gerente_geral"], [daSemente.dono, "dono"]] as const)
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${a.usuarioId}, ${cargo}, ${id}, ${a.usuarioId})`.execute(db);
  const na = (a: Ator): Ator => ({ ...a, unidadeId: id });
  const hoje = (await sql<{ d: string }>`SELECT to_char((clock_timestamp() AT TIME ZONE fuso_horario)::date, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${id}`.execute(db)).rows[0]!.d;
  return { id, fuso, hoje, socio: na(daSemente.socio), dono: na(daSemente.dono), adm: na(daSemente.adm), financeiro: na(daSemente.financeiro), programador: na(daSemente.programador) };
}
/** Uma quarta-feira de umas 3 semanas atrás, no dia da loja (os dias úteis ficam previsíveis). */
const quartaPassada = (loja: Loja) => {
  let d = maisDias(loja.hoje, -21);
  while (semana(d) !== 3) d = maisDias(d, -1);
  return d;
};
const contaNova = async (loja: Loja, nome = "Banco fictício") => {
  const nomeDaConta = `${nome} ${sufixo} ${++n}`;
  return (await salvarContaFinanceira(app, loja.adm, { tipo: "banco", nome: nomeDaConta })).contas.find((c) => c.nome === nomeDaConta)!.id;
};
/** Importa um OFX inventado na conta e devolve o id de cada linha, na ordem dos lançamentos. */
const contaNoBanco = new Map<number, string>();
async function extrato(loja: Loja, conta: number, lancamentos: { dia: string; centavos: number; memo?: string }[]) {
  // A mesma conta no banco para a mesma conta do financeiro (D93); inventada e única.
  if (!contaNoBanco.has(conta)) contaNoBanco.set(conta, `${++n}${Math.floor(Math.random() * 1_000_000)}`);
  const ofx = ofxSgml(
    lancamentos.map((l) => ({ dia: l.dia, valor: (l.centavos / 100).toFixed(2), fitid: `F${++n}${randomUUID().slice(0, 6)}`, memo: l.memo ?? "LANCAMENTO FICTICIO" })),
    { conta: contaNoBanco.get(conta)! },
  );
  const r = await importarExtrato(app, loja.financeiro, { contaId: conta, arquivo: b64(ofx), nome: "extrato.ofx" });
  const ids = (await sql<{ id: number }>`SELECT id::int AS id FROM fin_extrato_linha WHERE importacao_id = ${r.importacao.id} ORDER BY linha_no_arquivo`.execute(db)).rows.map((x) => x.id);
  return { importacaoId: r.importacao.id, linhas: ids };
}
/** Uma conta a pagar lançada (o financeiro), aprovada (o sócio) e paga desta conta, num dia; devolve o id do pagamento. */
async function pagamento(loja: Loja, conta: number, dia: string, centavos: number, extra: { juros?: number; desconto?: number } = {}) {
  const c = await lancarContaAPagar(app, loja.financeiro, { chave: ch(), categoriaId: energia, descricao: `Conta fictícia ${++n}`, competencia: dia.slice(0, 7), parcelas: [{ vencimento: dia, valorCentavos: centavos }] });
  await aprovarContaAPagar(app, loja.socio, { id: c.id, versao: 1 });
  await pagarContaAPagar(app, loja.financeiro, { chave: ch(), id: c.id, versao: 1, parcela: 1, contaFinanceiraId: conta, dia, valorCentavos: centavos, jurosCentavos: extra.juros ?? 0, descontoCentavos: extra.desconto ?? 0 });
  return (await sql<{ id: number }>`SELECT max(id)::int AS id FROM fin_conta_pagar_baixa WHERE conta_id = ${c.id}`.execute(db)).rows[0]!.id;
}
/** Vendas no cartão da loja online, pagas ao meio-dia do dia (no fuso da loja), que o worker leva ao financeiro e aos valores a receber. */
async function vendasOnline(loja: Loja, dia: string, valores: number[]): Promise<number[]> {
  const em = (await sql<{ t: Date }>`SELECT (${dia}::date + time '12:00') AT TIME ZONE ${loja.fuso} AS t`.execute(db)).rows[0]!.t;
  const pagamentos: number[] = [];
  for (const valor of valores)
    pagamentos.push(
      await db.transaction().execute(async (trx) => {
        // Só a venda fictícia (gatilhos desligados nesta transação, como no teste dos valores a receber): o resto é o caminho de verdade.
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        const pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${loja.id}, 'retirada', 'delivery', ${loja.socio.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const lp = (
          await sql<{ id: number }>`
            INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda)
            VALUES (${pedido}, ${`conc-${randomUUID()}`}, 'retirada', ${valor}, 0, 0, ${valor}, 'online') RETURNING id`.execute(trx)
        ).rows[0]!.id;
        const pg = (
          await sql<{ id: number }>`
            INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo)
            VALUES (${lp}, 'cartao', 'simulador', ${valor}, 'pago', ${`CC${lp}X${randomUUID().slice(0, 8)}`.replace(/-/g, "")}, ${`CC${lp}P${randomUUID().slice(0, 8)}`.replace(/-/g, "")},
              ${valor}, ${em}, ${em}, 'pago') RETURNING id`.execute(trx)
        ).rows[0]!.id;
        return (
          await sql<{ id: number }>`
            INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id, em)
            VALUES (${pedido}, NULL, 'credito', ${valor}, ${`loja-pagamento-conc-${pg}`}, NULL, ${pg}, ${em}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
      }),
    );
  const depois = (await sql<{ t: Date }>`SELECT ((${dia}::date + 1) + time '00:10') AT TIME ZONE ${loja.fuso} AS t`.execute(db)).rows[0]!.t;
  await lancarPagamentosSemCaixa(worker, { agora: depois });
  expect(await lancarValoresAReceber(worker)).toMatchObject({ falhas: 0 });
  return (await sql<{ id: number }>`SELECT id::int AS id FROM fin_recebivel WHERE fato = 'pagamento' AND fato_id = ANY(${pagamentos}::int[]) ORDER BY fato_id`.execute(db)).rows.map((x) => x.id);
}
/** A devolução da venda online confirmada pelo provedor ao meio-dia do dia (o worker leva ao financeiro e aos valores a receber). */
async function devolucaoOnline(loja: Loja, recebivelDaVenda: number, dia: string): Promise<number> {
  const pagamentoId = (await sql<{ f: number }>`SELECT fato_id AS f FROM fin_recebivel WHERE id = ${recebivelDaVenda}`.execute(db)).rows[0]!.f;
  const em = (await sql<{ t: Date }>`SELECT (${dia}::date + time '12:00') AT TIME ZONE ${loja.fuso} AS t`.execute(db)).rows[0]!.t;
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    const p = (await sql<{ lp: number; idp: string; valor: number }>`SELECT p.loja_pagamento_id AS lp, l.id_pagamento AS idp, p.valor_centavos AS valor FROM pedido_pagamento p JOIN loja_pagamento l ON l.id = p.loja_pagamento_id WHERE p.id = ${pagamentoId}`.execute(trx)).rows[0]!;
    await sql`UPDATE loja_pagamento SET estado = 'estornado' WHERE id = ${p.lp}`.execute(trx);
    await sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por, em) VALUES (${pagamentoId}, NULL, 'Devolvido no teste', ${loja.socio.usuarioId}, ${loja.socio.usuarioId}, ${em})`.execute(trx);
    await sql`INSERT INTO loja_estorno (loja_pagamento_id, provedor, forma, id_pagamento, valor_centavos, estado, id_devolucao, estornado_em)
      SELECT ${p.lp}, 'simulador', forma, ${p.idp}, ${p.valor}, 'estornado', ${`DEV${pagamentoId}`}, ${em} FROM loja_pagamento WHERE id = ${p.lp}`.execute(trx);
  });
  const depois = (await sql<{ t: Date }>`SELECT ((${dia}::date + 1) + time '00:10') AT TIME ZONE ${loja.fuso} AS t`.execute(db)).rows[0]!.t;
  await lancarPagamentosSemCaixa(worker, { agora: depois });
  expect(await lancarValoresAReceber(worker)).toMatchObject({ falhas: 0 });
  return (await sql<{ id: number }>`SELECT id::int AS id FROM fin_recebivel WHERE fato = 'devolucao' AND fato_id = ${pagamentoId}`.execute(db)).rows[0]!.id;
}
/** Um aporte do sócio investidor (lançado pelo sócio gerente) que entrou nesta conta, num dia. */
const aporte = async (loja: Loja, conta: number, dia: string, centavos: number) =>
  (await lancarMovimentoDoSocio(app, loja.socio, { chave: ch(), socioId: loja.dono.usuarioId, tipo: "aporte", valorCentavos: centavos, dia, contaFinanceiraId: conta, descricao: "Aporte fictício para o caixa" })).id;

/** A taxa FICTÍCIA da loja online (2%, cai no dia seguinte): o sistema não traz nenhum número de taxa. */
const taxaFicticia = (loja: Loja) =>
  cadastrarTaxa(app, loja.socio, { chave: ch(), empresa: "Maquininha fictícia", maquininha: "online", forma: "credito", bandeira: null, taxaMilesimos: 2000, prazoDias: 1, vigenteDesde: "2020-01-01" });

const vigentes = async (linhaId: number) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conciliacao_linha cl JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id WHERE cl.linha_id = ${linhaId}`.execute(db)).rows[0]!.n;

// ---------------------------------------------------------------- sem banco: os dias úteis e a sugestão

describe("os dias úteis e a sugestão (sem banco)", () => {
  it("dias úteis: segunda a sexta, sem feriado", () => {
    // 2026-12-04 é sexta; 2026-12-05, sábado; 2026-12-07, segunda.
    expect(diasUteisEntre("2026-12-04", "2026-12-04")).toBe(0);
    expect(diasUteisEntre("2026-12-04", "2026-12-07")).toBe(1);
    expect(diasUteisEntre("2026-12-07", "2026-12-04")).toBe(1);
    expect(diasUteisEntre("2026-12-05", "2026-12-07")).toBe(1);
    expect(diasUteisEntre("2026-12-05", "2026-12-06")).toBe(0);
    expect(diasUteisEntre("2026-12-02", "2026-12-09")).toBe(5);
    expect(diasUteisEntre("2026-12-01", "2026-12-31")).toBe(22);
    expect(diasUteisEntre("2025-12-31", "2026-01-02")).toBe(2);
  });

  it("a ambígua (dois pagamentos iguais no dia) não é confirmável; o grupo só com dois ou mais; nada com o item já conciliado", () => {
    const s = sugerirPares({
      linhas: [
        { id: 1, dia: "2026-12-02", valorCentavos: -1000, conciliacaoId: null },
        { id: 2, dia: "2026-12-02", valorCentavos: -2000, conciliacaoId: null },
        { id: 3, dia: "2026-12-02", valorCentavos: 500, conciliacaoId: 9 },
      ],
      pagamentos: [
        { baixaId: 10, dia: "2026-12-02", valorCentavos: -1000, conciliacaoId: null },
        { baixaId: 11, dia: "2026-12-02", valorCentavos: -1000, conciliacaoId: null },
        { baixaId: 12, dia: "2026-12-01", valorCentavos: -2000, conciliacaoId: 8 },
      ],
      recebiveis: [],
      outrasLinhas: [],
    });
    // A linha 1 tem duas sugestões (10 e 11): exatas, nenhuma confirmável. O grupo 10+11 soma -2000 e serve à linha 2.
    expect(s.sugestoes.filter((x) => x.linhaId === 1).map((x) => [x.baixaIds, x.exata, x.confirmavel])).toEqual([
      [[10], true, false],
      [[11], true, false],
    ]);
    expect(s.sugestoes.filter((x) => x.linhaId === 2).map((x) => x.baixaIds)).toEqual([[10, 11]]);
    expect(s.sugestoes.some((x) => x.linhaId === 3 || x.baixaIds.includes(12))).toBe(false);
  });
});

// ---------------------------------------------------------------- permissões

describe("permissões (RC-12, decisão 0041): ver com financeiro.ver; conciliar e desfazer com financeiro.gerenciar", () => {
  it("quem não vê o financeiro é recusado em tudo, com a recusa na auditoria; os sócios, o administrador, o financeiro e o programador veem e conciliam", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    for (const cargo of ["gerente", "caixa", "supervisor", "atendente", "contador", "cozinheira", "motoboy"]) {
      const a = { ...(await atorDoCargo(db, cargo)), unidadeId: loja.id };
      const contar = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${a.usuarioId} AND resultado = 'recusado' AND alvo_tipo = 'fin_conciliacao'`.execute(db)).rows[0]!.n;
      const antes = await contar();
      expect((await erroDe(verConciliacao(app, a, { contaId: String(conta) }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(conciliarExtrato(app, a, { linhaId: 1, tipo: "deposito_cofre", observacao: "Envelopes do cofre" }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(confirmarExatosDoExtrato(app, a, { pares: [{ linhaId: 1, tipo: "deposito_cofre", observacao: "Envelopes do cofre" }] }))).codigo, cargo).toBe("sem_permissao");
      expect((await erroDe(desfazerConciliacaoDoExtrato(app, a, { conciliacaoId: 1, motivo: "Intruso" }))).codigo, cargo).toBe("sem_permissao");
      expect(await contar(), cargo).toBe(antes + 4);
    }
    const d = quartaPassada(loja);
    for (const a of [loja.socio, loja.dono, loja.adm, loja.financeiro, loja.programador]) {
      const v = await verConciliacao(app, a, { contaId: String(conta) });
      expect(v.podeConciliar).toBe(true);
      expect(v.conta.id).toBe(conta);
      const { linhas } = await extrato(loja, await contaNova(loja), [{ dia: d, centavos: 10_000 + ++n }]);
      expect((await conciliarExtrato(app, a, { linhaId: linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" })).repetida).toBe(false);
    }
  });
});

// ---------------------------------------------------------------- o pagamento de uma conta a pagar

describe("o pagamento (baixa) de uma conta a pagar", () => {
  it("sugestão exata, conciliar, o clique repetido, uma conciliação em vigor por linha e por pagamento, a auditoria", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja, "Itaú fictício");
    const unicred = await contaNova(loja, "Unicred fictícia");
    const d = quartaPassada(loja);
    // R$ 150,00 + R$ 2,35 de juros - R$ 0,35 de desconto = R$ 152,00 que saíram do Itaú no dia d.
    const b1 = await pagamento(loja, itau, d, 15_000, { juros: 235, desconto: 35 });
    const daUnicred = await pagamento(loja, unicred, d, 7_000);
    const { linhas } = await extrato(loja, itau, [
      { dia: d, centavos: -15_200, memo: "PAGAMENTO BOLETO" },
      { dia: maisDias(d, 1), centavos: -15_200, memo: "OUTRO IGUAL" },
      { dia: d, centavos: -7_000, memo: "PIX ENVIADO" },
    ]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: maisDias(d, -3), ate: maisDias(d, 3) });
    expect(v.pagamentos.map((p) => [p.baixaId, p.valorCentavos, p.dia])).toEqual([[b1, -15_200, d]]);
    // Duas linhas disputam o pagamento: as duas sugestões aparecem, nenhuma é confirmável de uma vez.
    expect(v.sugestoes.map((s) => [s.linhaId, s.tipo, s.baixaIds, s.exata, s.confirmavel, s.distanciaDiasUteis])).toEqual([
      [linhas[0], "baixa", [b1], true, false, 0],
      [linhas[1], "baixa", [b1], false, false, 1],
    ]);
    // O pagamento da Unicred não serve à linha do Itaú.
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: linhas[2], tipo: "baixa", baixaIds: [daUnicred] }))).message).toBe(
      "O pagamento saiu de outra conta: concilie com o extrato da conta de onde ele saiu.",
    );
    const r = await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b1] });
    expect(r.repetida).toBe(false);
    expect(r.conciliacao).toMatchObject({ tipo: "baixa", origem: "uma", valorExtratoCentavos: -15_200, valorSistemaCentavos: -15_200, diferencaCentavos: 0, desfeita: null });
    expect(r.conciliacao.itens).toEqual([{ baixaId: b1, recebivelId: null, socioMovimentoId: null, previstoVersao: null, valorCentavos: -15_200 }]);
    // O clique repetido devolve a mesma.
    const de2 = await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b1] });
    expect([de2.repetida, de2.conciliacao.id]).toEqual([true, r.conciliacao.id]);
    // A linha já conciliada com outra coisa; o pagamento já conciliado noutra linha.
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" }))).codigo).toBe("conflito");
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: linhas[1], tipo: "baixa", baixaIds: [b1] }))).message).toBe("O pagamento já está conciliado: desfaça a conciliação dele antes.");
    expect(await vigentes(linhas[0]!)).toBe(1);
    const depois = await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: maisDias(d, -3), ate: maisDias(d, 3) });
    expect(depois.linhas.find((l) => l.id === linhas[0])!.conciliacaoId).toBe(r.conciliacao.id);
    expect(depois.pagamentos[0]!.conciliacaoId).toBe(r.conciliacao.id);
    expect(depois.sugestoes).toEqual([]);
    // A auditoria (alvo fin_, com os valores).
    const aud = (await sql<{ detalhes: unknown }>`SELECT detalhes FROM auditoria WHERE alvo_tipo = 'fin_conciliacao' AND alvo_id = ${String(r.conciliacao.id)} AND resultado = 'permitido'`.execute(db)).rows;
    expect(aud).toHaveLength(1);
    expect(aud[0]!.detalhes).toMatchObject({ operacao: "conciliar", tipo: "baixa", linhaId: linhas[0], baixaIds: [b1], valorExtratoCentavos: -15_200, diferencaCentavos: 0 });
  });

  it("dois pagamentos no mesmo dia que saem numa linha só (N para 1); o valor diferente só com observação e fica nas divergências", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja);
    const d = quartaPassada(loja);
    const b1 = await pagamento(loja, itau, d, 4_000);
    const b2 = await pagamento(loja, itau, d, 6_000);
    const b3 = await pagamento(loja, itau, maisDias(d, 1), 9_990);
    const { linhas } = await extrato(loja, itau, [
      { dia: d, centavos: -10_000 },
      { dia: maisDias(d, 1), centavos: -10_040, memo: "COM TARIFA" },
    ]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: d, ate: maisDias(d, 1) });
    expect(v.sugestoes.map((s) => [s.linhaId, s.baixaIds, s.confirmavel])).toEqual([[linhas[0], [b1, b2], true]]);
    expect((await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b1, b2] })).conciliacao.valorSistemaCentavos).toBe(-10_000);
    // R$ 100,40 no extrato e R$ 99,90 no sistema: só com observação.
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: linhas[1], tipo: "baixa", baixaIds: [b3] }))).message).toBe(
      "Os valores são diferentes (extrato -R$ 100,40, sistema -R$ 99,90): escreva na observação o porquê.",
    );
    const c = (await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[1], tipo: "baixa", baixaIds: [b3], observacao: "Tarifa do banco no boleto" })).conciliacao;
    expect([c.diferencaCentavos, c.observacao]).toEqual([-50, "Tarifa do banco no boleto"]);
    const de = await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: d, ate: maisDias(d, 1) });
    expect(de.divergencias.valorDiferente).toEqual([{ conciliacaoId: c.id, linhaId: linhas[1], valorExtratoCentavos: -10_040, valorSistemaCentavos: -9_990, diferencaCentavos: -50, observacao: "Tarifa do banco no boleto" }]);
  });

  it("o estorno do pagamento conciliado é recusado (o domínio e o banco); desfeita a conciliação, estorna; o estornado não se concilia", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja);
    const d = quartaPassada(loja);
    const b = await pagamento(loja, itau, d, 3_333);
    const { linhas } = await extrato(loja, itau, [{ dia: d, centavos: -3_333 }]);
    const c = (await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b] })).conciliacao;
    const e = await erroDe(estornarPagamentoDaConta(app, loja.financeiro, { baixaId: b, motivo: "Pagamento errado" }));
    expect([e.codigo, e.message]).toEqual(["conflito", "O pagamento está conciliado com o extrato: desfaça a conciliação antes de estornar."]);
    // Direto no banco, como a gestão: o gatilho recusa também.
    await expect(app.transaction().execute((trx) => sql`INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES (${b}, 'Por fora', ${loja.socio.usuarioId})`.execute(trx))).rejects.toThrow(
      /está conciliado com o extrato/,
    );
    expect((await erroDe(desfazerConciliacaoDoExtrato(app, loja.financeiro, { conciliacaoId: c.id, motivo: "x" }))).codigo).toBe("dados_invalidos");
    await desfazerConciliacaoDoExtrato(app, loja.financeiro, { conciliacaoId: c.id, motivo: "Pagamento errado" });
    await estornarPagamentoDaConta(app, loja.financeiro, { baixaId: b, motivo: "Pagamento errado" });
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b] }))).message).toBe("O pagamento foi estornado: não se concilia. Atualize a tela.");
  });
});

// ---------------------------------------------------------------- os valores a receber do cartão

describe("os valores a receber do cartão e do vale (o repasse)", () => {
  it("um a um e o repasse que junta as vendas do dia (N para 1); a folga de 2 dias úteis; o sem taxa só com observação", { timeout: 180_000 }, async () => {
    const loja = await lojaNova();
    const mp = await contaNova(loja, "Mercado Pago fictício");
    await taxaFicticia(loja);
    const d = quartaPassada(loja);
    // Dia d: R$ 10,00 e R$ 25,00 (líquido 9,80 e 24,50, caem em d+1). Dia d+1: R$ 5,00 (líquido 4,90, cai em d+2).
    const [r1, r2] = await vendasOnline(loja, d, [1_000, 2_500]);
    const [r3] = await vendasOnline(loja, maisDias(d, 1), [500]);
    const { linhas } = await extrato(loja, mp, [
      { dia: maisDias(d, 1), centavos: 980 + 2_450, memo: "REPASSE VENDAS" },
      // Cai um dia útil depois da data prevista (prevista na sexta, no banco na segunda): sugere, mas não é exata.
      { dia: maisDias(d, 5), centavos: 490, memo: "REPASSE VENDAS" },
      { dia: maisDias(d, 9), centavos: 490, memo: "MUITO DEPOIS" },
    ]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(mp), de: d, ate: maisDias(d, 10) });
    expect(v.recebiveis.map((r) => [r.recebivelId, r.liquidoCentavos, r.dataPrevista])).toEqual([
      [r1, 980, maisDias(d, 1)],
      [r2, 2_450, maisDias(d, 1)],
      [r3, 490, maisDias(d, 2)],
    ]);
    expect(v.sugestoes.map((s) => [s.linhaId, s.tipo, s.recebivelIds, s.exata, s.confirmavel, s.distanciaDiasUteis])).toEqual([
      [linhas[0], "recebivel", [r1, r2], true, true, 0],
      [linhas[1], "recebivel", [r3], false, false, 1],
    ]);
    const g = (await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "recebivel", recebivelIds: [r1, r2] })).conciliacao;
    expect([g.valorSistemaCentavos, g.itens.map((i) => [i.recebivelId, i.previstoVersao, i.valorCentavos])]).toEqual([
      3_430,
      [
        [r1, 1, 980],
        [r2, 1, 2_450],
      ],
    ]);
    // Um dos dois noutra linha: já conciliado.
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: linhas[2], tipo: "recebivel", recebivelIds: [r2], observacao: "Teste" }))).message).toBe(
      "O valor a receber já está conciliado: desfaça a conciliação dele antes.",
    );
    expect((await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[1], tipo: "recebivel", recebivelIds: [r3] })).conciliacao.diferencaCentavos).toBe(0);
    // Sem taxa cadastrada (outra loja, sem taxa): o valor do sistema é o bruto; a diferença pede observação.
    const semTaxa = await lojaNova();
    const outra = await contaNova(semTaxa);
    const [s1] = await vendasOnline(semTaxa, d, [2_000]);
    const { linhas: ls } = await extrato(semTaxa, outra, [{ dia: maisDias(d, 2), centavos: 1_950 }]);
    expect((await verConciliacao(app, semTaxa.financeiro, { contaId: String(outra), de: d, ate: maisDias(d, 3) })).sugestoes).toEqual([]);
    expect((await erroDe(conciliarExtrato(app, semTaxa.financeiro, { linhaId: ls[0], tipo: "recebivel", recebivelIds: [s1] }))).message).toContain("com valor a receber sem taxa cadastrada");
    const c = (await conciliarExtrato(app, semTaxa.financeiro, { linhaId: ls[0], tipo: "recebivel", recebivelIds: [s1], observacao: "Taxa ainda não cadastrada" })).conciliacao;
    expect([c.valorSistemaCentavos, c.diferencaCentavos, c.itens[0]!.previstoVersao]).toEqual([2_000, -50, 1]);
  });
});

// ---------------------------------------------------------------- o depósito do cofre e a transferência

describe("o depósito do cofre e a transferência entre contas (o repasse do Mercado Pago para o banco)", () => {
  it("o depósito do cofre é uma entrada; a transferência: duas contas, as duas pontas com o mesmo valor, as duas linhas ocupadas", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const mp = await contaNova(loja, "Mercado Pago fictício");
    const itau = await contaNova(loja, "Itaú fictício");
    const d = quartaPassada(loja);
    const { linhas: noMp } = await extrato(loja, mp, [{ dia: d, centavos: -50_000, memo: "TRANSFERENCIA ENVIADA" }]);
    const { linhas: noItau } = await extrato(loja, itau, [
      { dia: maisDias(d, 1), centavos: 50_000, memo: "TED RECEBIDA" },
      { dia: d, centavos: 80_000, memo: "DEPOSITO EM DINHEIRO" },
      { dia: d, centavos: -1_200, memo: "TARIFA" },
      { dia: d, centavos: 49_999, memo: "QUASE" },
    ]);
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: noItau[2], tipo: "deposito_cofre", observacao: "Envelopes do cofre" }))).message).toBe("O depósito do cofre é uma entrada na conta (esta linha é uma saída).");
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: noItau[1], tipo: "deposito_cofre", baixaIds: [1] }))).codigo).toBe("dados_invalidos");
    const dep = (await conciliarExtrato(app, loja.financeiro, { linhaId: noItau[1], tipo: "deposito_cofre", observacao: "Envelopes do cofre" })).conciliacao;
    expect([dep.valorExtratoCentavos, dep.valorSistemaCentavos, dep.diferencaCentavos]).toEqual([80_000, 80_000, 0]);
    // A sugestão da transferência aparece dos dois lados.
    const vItau = await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: d, ate: maisDias(d, 1) });
    expect(vItau.sugestoes.map((s) => [s.linhaId, s.tipo, s.parLinhaId, s.exata])).toEqual([[noItau[0], "transferencia", noMp[0], false]]);
    expect(vItau.outrasLinhas.map((o) => [o.id, o.contaId, o.valorCentavos])).toEqual([[noMp[0], mp, -50_000]]);
    expect((await verConciliacao(app, loja.financeiro, { contaId: String(mp), de: d, ate: maisDias(d, 1) })).sugestoes.map((s) => [s.linhaId, s.parLinhaId])).toEqual([[noMp[0], noItau[0]]]);
    // As duas pontas não batem; a mesma conta; a mesma linha.
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: noItau[3], tipo: "transferencia", parLinhaId: noMp[0] }))).message).toContain("As duas pontas da transferência não batem");
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: noItau[0], tipo: "transferencia", parLinhaId: noItau[2] }))).message).toContain("duas contas diferentes");
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: noItau[0], tipo: "transferencia", parLinhaId: noItau[0] }))).message).toContain("duas linhas diferentes");
    const t = (await conciliarExtrato(app, loja.financeiro, { linhaId: noItau[0], tipo: "transferencia", parLinhaId: noMp[0] })).conciliacao;
    expect(t.linhas.map((l) => [l.id, l.papel])).toEqual([
      [noItau[0], "extrato"],
      [noMp[0], "par"],
    ]);
    // A outra ponta também ficou ocupada: no Mercado Pago, a linha já está conciliada.
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: noMp[0], tipo: "transferencia", parLinhaId: noItau[0] }))).codigo).toBe("conflito");
    expect((await verConciliacao(app, loja.financeiro, { contaId: String(mp), de: d, ate: d })).linhas[0]!.conciliacaoId).toBe(t.id);
  });
});

// ---------------------------------------------------------------- confirmar os exatos

describe("confirmar os exatos", () => {
  it("os exatos entram de uma vez; o que não é exato, o que outra pessoa conciliou e o repetido são separados", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja);
    const d = quartaPassada(loja);
    const b = [await pagamento(loja, itau, d, 1_111), await pagamento(loja, itau, d, 2_222), await pagamento(loja, itau, d, 3_333), await pagamento(loja, itau, d, 4_444)];
    const { linhas } = await extrato(loja, itau, [
      { dia: d, centavos: -1_111 },
      { dia: d, centavos: -2_222 },
      { dia: d, centavos: -3_333 },
      { dia: maisDias(d, 1), centavos: -4_444 },
    ]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: d, ate: maisDias(d, 1) });
    expect(v.sugestoes.filter((s) => s.confirmavel).map((s) => s.linhaId)).toEqual([linhas[0], linhas[1], linhas[2]]);
    // Outra pessoa concilia a linha 3 antes do clique.
    const antes = (await conciliarExtrato(app, loja.socio, { linhaId: linhas[2], tipo: "baixa", baixaIds: [b[2]] })).conciliacao.id;
    const pares = [
      ...v.sugestoes.filter((s) => s.confirmavel).map((s) => ({ linhaId: s.linhaId, tipo: s.tipo, baixaIds: s.baixaIds })),
      { linhaId: linhas[3]!, tipo: "baixa" as const, baixaIds: [b[3]!] },
      { linhaId: linhas[2]!, tipo: "baixa" as const, baixaIds: [b[3]!] },
    ];
    const r = await confirmarExatosDoExtrato(app, loja.financeiro, { pares });
    expect(r.conciliadas.map((c) => [c.linhas[0]!.id, c.origem])).toEqual([
      [linhas[0], "exatos"],
      [linhas[1], "exatos"],
    ]);
    expect(r.jaConciliadas).toEqual([antes]);
    expect(r.puladas).toEqual([
      { linhaId: linhas[3], motivo: "Não é exato (valor e dia iguais): confirme este par sozinho." },
      { linhaId: linhas[2], motivo: "A linha do extrato já está conciliada: desfaça a conciliação dela antes." },
    ]);
    // De novo: nada novo.
    const r2 = await confirmarExatosDoExtrato(app, loja.financeiro, { pares: pares.slice(0, 2) });
    expect([r2.conciliadas.length, r2.jaConciliadas.length]).toEqual([0, 2]);
  });
});

// ---------------------------------------------------------------- desfazer e o estorno da importação

describe("desfazer e o estorno da importação", () => {
  it("desfazer pede motivo, uma vez; a linha fica livre na geração seguinte; o histórico fica", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja);
    const d = quartaPassada(loja);
    const { linhas } = await extrato(loja, itau, [{ dia: d, centavos: 5_000 }]);
    const c1 = (await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" })).conciliacao;
    const desfeita = await desfazerConciliacaoDoExtrato(app, loja.adm, { conciliacaoId: c1.id, motivo: "Era outra coisa" });
    expect(desfeita.desfeita).toMatchObject({ motivo: "Era outra coisa" });
    expect((await erroDe(desfazerConciliacaoDoExtrato(app, loja.adm, { conciliacaoId: c1.id, motivo: "De novo" }))).message).toBe("Esta conciliação já foi desfeita.");
    expect((await erroDe(desfazerConciliacaoDoExtrato(app, loja.adm, { conciliacaoId: 999_999_999, motivo: "Não existe" }))).codigo).toBe("nao_encontrado");
    // A linha fica livre: entra de novo, na geração seguinte.
    const c2 = (await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" })).conciliacao;
    expect(c2.id).not.toBe(c1.id);
    expect((await sql<{ g: number[] }>`SELECT array_agg(geracao ORDER BY conciliacao_id) AS g FROM fin_conciliacao_linha WHERE linha_id = ${linhas[0]}`.execute(db)).rows[0]!.g).toEqual([0, 1]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: d, ate: d });
    expect(v.conciliacoes.map((c) => [c.id, c.desfeita !== null])).toEqual([
      [c1.id, true],
      [c2.id, false],
    ]);
    // Na outra loja, a conciliação não existe.
    const outra = await lojaNova();
    expect((await erroDe(desfazerConciliacaoDoExtrato(app, outra.adm, { conciliacaoId: c2.id, motivo: "De fora" }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(conciliarExtrato(app, outra.financeiro, { linhaId: linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" }))).codigo).toBe("nao_encontrado");
  });

  it("estornar a importação com linha conciliada é recusado; desfeita a conciliação, estorna; o arquivo de novo traz outra linha (outro id) e a conciliação antiga fica com a de antes", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja);
    const d = quartaPassada(loja);
    const ofx = ofxSgml([{ dia: d, valor: "300.00", fitid: `E${++n}` }], { conta: `${++n}${Math.floor(Math.random() * 1_000_000)}` });
    const i1 = (await importarExtrato(app, loja.financeiro, { contaId: itau, arquivo: b64(ofx), nome: "a.ofx" })).importacao.id;
    const l1 = (await sql<{ id: number }>`SELECT id::int AS id FROM fin_extrato_linha WHERE importacao_id = ${i1}`.execute(db)).rows[0]!.id;
    const c = (await conciliarExtrato(app, loja.financeiro, { linhaId: l1, tipo: "deposito_cofre", observacao: "Envelopes do cofre" })).conciliacao;
    const e = await erroDe(estornarImportacaoDoExtrato(app, loja.financeiro, { importacaoId: i1, motivo: "Conta errada" }));
    expect([e.codigo, e.message]).toEqual(["conflito", "A importação tem 1 linha conciliada: desfaça a conciliação antes de estornar."]);
    await expect(app.transaction().execute((trx) => sql`INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES (${i1}, 'Por fora', ${loja.socio.usuarioId})`.execute(trx))).rejects.toThrow(/tem linhas conciliadas/);
    await desfazerConciliacaoDoExtrato(app, loja.financeiro, { conciliacaoId: c.id, motivo: "Importei na conta errada" });
    await estornarImportacaoDoExtrato(app, loja.financeiro, { importacaoId: i1, motivo: "Conta errada" });
    // A linha estornada não se concilia mais.
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: l1, tipo: "deposito_cofre", observacao: "Envelopes do cofre" }))).message).toBe("Linha do extrato não encontrada (ou a importação dela foi estornada).");
    const i2 = (await importarExtrato(app, loja.financeiro, { contaId: itau, arquivo: b64(ofx), nome: "a.ofx" })).importacao.id;
    const l2 = (await sql<{ id: number }>`SELECT id::int AS id FROM fin_extrato_linha WHERE importacao_id = ${i2}`.execute(db)).rows[0]!.id;
    expect(l2).not.toBe(l1);
    const c2 = (await conciliarExtrato(app, loja.financeiro, { linhaId: l2, tipo: "deposito_cofre", observacao: "Envelopes do cofre" })).conciliacao;
    expect((await sql<{ l: number }>`SELECT linha_id::int AS l FROM fin_conciliacao_linha WHERE conciliacao_id = ${c.id}`.execute(db)).rows[0]!.l).toBe(l1);
    expect(c2.linhas[0]!.id).toBe(l2);
  });
});

// ---------------------------------------------------------------- as divergências e a virada do dia

describe("as divergências e o dia da loja", () => {
  it("sem par no sistema (mais de 5 dias úteis até hoje), sem par no extrato (mais de 5 dias úteis antes do último dia de extrato)", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja);
    const d = quartaPassada(loja);
    const semPar = await pagamento(loja, itau, d, 7_777);
    const recente = await pagamento(loja, itau, maisDias(d, 7), 8_888);
    const { linhas } = await extrato(loja, itau, [
      { dia: d, centavos: -1_234, memo: "SEM PAR" },
      { dia: maisDias(d, 8), centavos: -9 },
    ]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: d, ate: maisDias(d, 8) });
    expect(v.extratoAte).toBe(maisDias(d, 8));
    // A linha de d: mais de 5 dias úteis até hoje (3 semanas). A de d+8 também, se hoje estiver longe o bastante.
    expect(v.divergencias.semParNoSistema.map((x) => x.linhaId)).toEqual(linhas.filter((_, i) => diasUteisEntre([d, maisDias(d, 8)][i]!, loja.hoje) > 5));
    // O pagamento de d: 6 dias úteis antes do último dia do extrato (quarta d até a quinta d+8); o de d+7 (quarta), só 1.
    expect(diasUteisEntre(d, maisDias(d, 8))).toBe(6);
    expect(v.divergencias.semParNoExtrato).toEqual([{ tipo: "baixa", id: semPar, dia: d, valorCentavos: -7_777, diasUteis: 6 }]);
    expect(v.pagamentos.map((p) => p.baixaId)).toEqual([semPar, recente]);
  });

  it("a virada do dia no fuso da loja: o 'hoje' e o período padrão são os da loja", { timeout: 60_000 }, async () => {
    // UTC+14 e UTC-12: a qualquer hora, o dia de uma é diferente do da outra.
    const adiantada = await lojaNova("Etc/GMT-14");
    const atrasada = await lojaNova("Etc/GMT+12");
    expect(adiantada.hoje).not.toBe(atrasada.hoje);
    for (const loja of [adiantada, atrasada]) {
      const conta = await contaNova(loja);
      const v = await verConciliacao(app, loja.financeiro, { contaId: String(conta) });
      expect([v.hoje, v.ate, v.de]).toEqual([loja.hoje, loja.hoje, maisDias(loja.hoje, -30)]);
      // A linha de hoje (no dia da loja) ainda não é divergência; a de 8 dias úteis atrás, é.
      let atras = loja.hoje;
      while (diasUteisEntre(atras, loja.hoje) < 6) atras = maisDias(atras, -1);
      const { linhas } = await extrato(loja, conta, [
        { dia: loja.hoje, centavos: 100 },
        { dia: atras, centavos: 200 },
      ]);
      const w = await verConciliacao(app, loja.financeiro, { contaId: String(conta) });
      expect(w.divergencias.semParNoSistema.map((x) => x.linhaId)).toEqual([linhas[1]]);
    }
    // O período: até 93 dias; o início antes do fim.
    const conta = await contaNova(adiantada);
    expect((await erroDe(verConciliacao(app, adiantada.financeiro, { contaId: String(conta), de: "2026-01-01", ate: "2026-04-30" }))).message).toBe("Escolha um período de até 93 dias.");
    expect((await erroDe(verConciliacao(app, adiantada.financeiro, { contaId: String(conta), de: "2026-02-02", ate: "2026-02-01" }))).message).toBe("O dia inicial vem antes do dia final.");
    expect((await erroDe(verConciliacao(app, adiantada.financeiro, { contaId: String(conta), de: "2026-02-30" }))).message).toBe("Dia inicial inválido.");
  });
});

// ---------------------------------------------------------------- as corridas

describe("ao mesmo tempo (concorrência)", () => {
  it("duas pessoas conciliando a mesma linha: com o mesmo par, uma grava e a outra recebe a mesma; com pares diferentes, uma grava e a outra é recusada", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja);
    const d = quartaPassada(loja);
    const b1 = await pagamento(loja, itau, d, 6_000);
    const b2 = await pagamento(loja, itau, d, 6_000);
    for (let volta = 0; volta < 3; volta++) {
      const { linhas } = await extrato(loja, itau, [{ dia: d, centavos: -6_000 }]);
      const [x, y] = await Promise.all([
        conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" }).catch((e) => e),
        conciliarExtrato(app, loja.socio, { linhaId: linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" }).catch((e) => e),
      ]);
      // Saída não é depósito: as duas recusadas, sem gravar nada (a regra vale nas duas).
      expect([x.codigo, y.codigo]).toEqual(["dados_invalidos", "dados_invalidos"]);
      const mesmo = await Promise.all([
        conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b1, b2], observacao: "Duas contas" }),
        conciliarExtrato(app, loja.socio, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b1, b2], observacao: "Duas contas" }),
      ]);
      expect(mesmo.map((r) => r.repetida).sort()).toEqual([false, true]);
      expect(mesmo[0].conciliacao.id).toBe(mesmo[1].conciliacao.id);
      expect(await vigentes(linhas[0]!)).toBe(1);
      await desfazerConciliacaoDoExtrato(app, loja.adm, { conciliacaoId: mesmo[0].conciliacao.id, motivo: "Para a próxima volta" });
    }
    const { linhas } = await extrato(loja, itau, [{ dia: d, centavos: -6_000 }]);
    const r = await Promise.all([
      conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b1] }).catch((e) => e),
      conciliarExtrato(app, loja.socio, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b2] }).catch((e) => e),
    ]);
    expect(r.filter((x) => x.codigo === "conflito").length).toBe(1);
    expect(r.filter((x) => x.conciliacao).length).toBe(1);
    expect(await vigentes(linhas[0]!)).toBe(1);
    // E duas linhas diferentes disputando o mesmo pagamento.
    const { linhas: duas } = await extrato(loja, itau, [{ dia: d, centavos: -6_000 }, { dia: d, centavos: -6_000 }]);
    const livre = r.find((x) => x.conciliacao)!.conciliacao.itens[0].baixaId === b1 ? b2 : b1;
    const s = await Promise.all(duas.map((l) => conciliarExtrato(app, loja.financeiro, { linhaId: l, tipo: "baixa", baixaIds: [livre] }).catch((e) => e)));
    expect(s.map((x) => (x.conciliacao ? "ok" : x.codigo)).sort()).toEqual(["conflito", "ok"]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conciliacao_item i JOIN fin_conciliacao_vigente v ON v.id = i.conciliacao_id WHERE i.baixa_id = ${livre}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("a conciliação e o estorno da importação ao mesmo tempo: um espera o outro; o segundo vê o primeiro (nos dois sentidos)", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja);
    const d = quartaPassada(loja);
    // A conciliação gravada numa transação aberta: o estorno espera a trava e, depois, é recusado.
    const a = await extrato(loja, itau, [{ dia: d, centavos: 1_000 }]);
    let estorno: Promise<unknown> = Promise.resolve(null);
    await app.transaction().execute(async (trx) => {
      const id = (
        await sql<{ id: number }>`INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, observacao, origem, por) VALUES (${loja.id}, 'deposito_cofre', 0, 1000, 1000, 'Envelopes do cofre', 'uma', ${loja.financeiro.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES (${id}, ${a.linhas[0]}, 'extrato')`.execute(trx);
      estorno = estornarImportacaoDoExtrato(app, loja.financeiro, { importacaoId: a.importacaoId, motivo: "Ao mesmo tempo" }).catch((e) => e);
      await new Promise((r) => setTimeout(r, 500));
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_extrato_estorno WHERE importacao_id = ${a.importacaoId}`.execute(db)).rows[0]!.n).toBe(0);
    });
    expect(((await estorno) as { codigo: string }).codigo).toBe("conflito");
    expect(await vigentes(a.linhas[0]!)).toBe(1);
    // O estorno gravado numa transação aberta: a conciliação espera e, depois, não acha a linha.
    const b = await extrato(loja, itau, [{ dia: d, centavos: 2_000 }]);
    let conciliacao: Promise<unknown> = Promise.resolve(null);
    await app.transaction().execute(async (trx) => {
      await sql`INSERT INTO fin_extrato_estorno (importacao_id, motivo, por) VALUES (${b.importacaoId}, 'Ao mesmo tempo', ${loja.financeiro.usuarioId})`.execute(trx);
      conciliacao = conciliarExtrato(app, loja.socio, { linhaId: b.linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" }).catch((e) => e);
      await new Promise((r) => setTimeout(r, 500));
      expect(await vigentes(b.linhas[0]!)).toBe(0);
    });
    expect(((await conciliacao) as { codigo: string }).codigo).toBe("nao_encontrado");
    expect(await vigentes(b.linhas[0]!)).toBe(0);
    // Muitas voltas soltas, sem a transação segurando: nunca uma linha conciliada numa importação estornada.
    for (let i = 0; i < 6; i++) {
      const x = await extrato(loja, itau, [{ dia: d, centavos: 3_000 + i }]);
      await Promise.all([
        conciliarExtrato(app, loja.financeiro, { linhaId: x.linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" }).catch((e) => e),
        estornarImportacaoDoExtrato(app, loja.socio, { importacaoId: x.importacaoId, motivo: "Ao mesmo tempo" }).catch((e) => e),
      ]);
      const r = (
        await sql<{ estornada: boolean; conciliada: boolean }>`
          SELECT EXISTS (SELECT 1 FROM fin_extrato_estorno WHERE importacao_id = ${x.importacaoId}) AS estornada,
            EXISTS (SELECT 1 FROM fin_conciliacao_linha cl JOIN fin_conciliacao_vigente v ON v.id = cl.conciliacao_id WHERE cl.linha_id = ${x.linhas[0]}) AS conciliada`.execute(db)
      ).rows[0]!;
      expect(r.estornada !== r.conciliada, JSON.stringify(r)).toBe(true);
    }
  });

  it("desfazer e conciliar a mesma linha ao mesmo tempo; a conciliação e o estorno do pagamento ao mesmo tempo", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja);
    const d = quartaPassada(loja);
    const b = await pagamento(loja, itau, d, 4_200);
    const { linhas } = await extrato(loja, itau, [{ dia: d, centavos: -4_200 }]);
    const dep = await extrato(loja, itau, [{ dia: d, centavos: 4_200 }]);
    const c = (await conciliarExtrato(app, loja.financeiro, { linhaId: dep.linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" })).conciliacao;
    // O desfazer numa transação aberta: conciliar a mesma linha espera e, depois, entra (a linha ficou livre).
    let nova: Promise<unknown> = Promise.resolve(null);
    await app.transaction().execute(async (trx) => {
      await sql`INSERT INTO fin_conciliacao_desfeita (conciliacao_id, motivo, por) VALUES (${c.id}, 'Ao mesmo tempo', ${loja.adm.usuarioId})`.execute(trx);
      nova = conciliarExtrato(app, loja.socio, { linhaId: dep.linhas[0], tipo: "deposito_cofre", observacao: "Envelopes do cofre" });
      await new Promise((r) => setTimeout(r, 500));
      expect(await vigentes(dep.linhas[0]!)).toBe(1);
    });
    expect(((await nova) as { repetida: boolean }).repetida).toBe(false);
    expect(await vigentes(dep.linhas[0]!)).toBe(1);
    // Ao contrário: conciliar numa transação aberta e desfazer a conciliação antiga (já desfeita) ao mesmo tempo: recusado.
    expect((await erroDe(desfazerConciliacaoDoExtrato(app, loja.adm, { conciliacaoId: c.id, motivo: "De novo" }))).codigo).toBe("conflito");
    // A conciliação do pagamento numa transação aberta: o estorno do pagamento espera e, depois, é recusado.
    let estorno: Promise<unknown> = Promise.resolve(null);
    await app.transaction().execute(async (trx) => {
      const id = (
        await sql<{ id: number }>`INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, origem, por) VALUES (${loja.id}, 'baixa', 1, -4200, -4200, 'uma', ${loja.financeiro.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES (${id}, ${linhas[0]}, 'extrato')`.execute(trx);
      await sql`INSERT INTO fin_conciliacao_item (conciliacao_id, baixa_id) VALUES (${id}, ${b})`.execute(trx);
      estorno = estornarPagamentoDaConta(app, loja.financeiro, { baixaId: b, motivo: "Ao mesmo tempo" }).catch((e) => e);
      await new Promise((r) => setTimeout(r, 500));
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta_pagar_baixa_estorno WHERE baixa_id = ${b}`.execute(db)).rows[0]!.n).toBe(0);
    });
    expect(((await estorno) as { codigo: string }).codigo).toBe("conflito");
    // O estorno do pagamento numa transação aberta: a conciliação dele espera e, depois, é recusada.
    const b2 = await pagamento(loja, itau, d, 4_300);
    const { linhas: l2 } = await extrato(loja, itau, [{ dia: d, centavos: -4_300 }]);
    let conc: Promise<unknown> = Promise.resolve(null);
    await app.transaction().execute(async (trx) => {
      await sql`SELECT id FROM fin_conta_pagar WHERE id = (SELECT conta_id FROM fin_conta_pagar_baixa WHERE id = ${b2}) FOR UPDATE`.execute(trx);
      await sql`INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES (${b2}, 'Ao mesmo tempo', ${loja.financeiro.usuarioId})`.execute(trx);
      conc = conciliarExtrato(app, loja.socio, { linhaId: l2[0], tipo: "baixa", baixaIds: [b2] }).catch((e) => e);
      await new Promise((r) => setTimeout(r, 500));
      expect(await vigentes(l2[0]!)).toBe(0);
    });
    expect(((await conc) as { message: string }).message).toBe("O pagamento foi estornado: não se concilia. Atualize a tela.");
    expect(await vigentes(l2[0]!)).toBe(0);
  });
});

// ---------------------------------------------------------------- revisão do PR 802

describe("revisão do PR 802", () => {
  it("B1: o extrato e o sistema têm o mesmo sinal; a devolução do cartão (valor a receber negativo) casa com a saída", { timeout: 180_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    await taxaFicticia(loja);
    const d = quartaPassada(loja);
    const b = await pagamento(loja, conta, d, 5_000);
    const [venda] = await vendasOnline(loja, d, [1_000]);
    const devolucao = await devolucaoOnline(loja, venda!, maisDias(d, 1));
    const { linhas } = await extrato(loja, conta, [
      { dia: d, centavos: 5_000, memo: "ENTRADA" },
      { dia: maisDias(d, 1), centavos: -980, memo: "SAIDA" },
      { dia: maisDias(d, 1), centavos: -980, memo: "DEVOLUCAO" },
    ]);
    // O pagamento (uma saída) com uma entrada do mesmo valor, mesmo com observação: recusado.
    const e1 = await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: linhas[0], tipo: "baixa", baixaIds: [b], observacao: "Inverteu" }));
    expect(e1.message).toBe("O extrato e o sistema não têm o mesmo sinal: a linha é uma entrada (R$ 50,00) e o sistema diz -R$ 50,00. A saída casa com o que saiu; a entrada, com o que entrou.");
    // O valor a receber (uma entrada) com uma saída: recusado.
    const e2 = await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: linhas[1], tipo: "recebivel", recebivelIds: [venda!], observacao: "Inverteu" }));
    expect(e2.message).toContain("não têm o mesmo sinal: a linha é uma saída");
    // A devolução (o valor a receber negativo, -R$ 9,80) com a saída: entra, e a sugestão aparece.
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(conta), de: d, ate: maisDias(d, 2) });
    expect(v.recebiveis.find((r) => r.recebivelId === devolucao)!.liquidoCentavos).toBe(-980);
    expect(v.sugestoes.filter((x) => x.recebivelIds.includes(devolucao)).map((x) => x.linhaId).sort()).toEqual([linhas[1], linhas[2]].sort());
    expect(v.sugestoes.some((x) => x.recebivelIds.includes(venda!))).toBe(false);
    const c = (await conciliarExtrato(app, loja.financeiro, { linhaId: linhas[2], tipo: "recebivel", recebivelIds: [devolucao] })).conciliacao;
    expect([c.valorExtratoCentavos, c.valorSistemaCentavos, c.diferencaCentavos]).toEqual([-980, -980, 0]);
    // No banco, direto: o cabeçalho com sinais trocados é recusado.
    await expect(
      app.transaction().execute((trx) =>
        sql`INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, observacao, origem, por) VALUES (${loja.id}, 'baixa', 1, 5000, -5000, 'Inverteu', 'uma', ${loja.financeiro.usuarioId})`.execute(trx),
      ),
    ).rejects.toThrow(/fin_conciliacao_mesmo_sinal/);
  });

  it("B2: até 5 sugestões por linha e 2.000 ao todo, com o aviso; 'confirmável' conta as que ficaram de fora; 110 vendas por dia, medido", () => {
    // Um mês com 110 vendas por dia (os mesmos poucos preços, o pior caso) e uma linha por venda.
    const dias = Array.from({ length: 31 }, (_, i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10));
    const precos = [980, 1_470, 2_450, 2_940, 4_900];
    const recebiveis = dias.flatMap((dia, i) =>
      Array.from({ length: 110 }, (_, k) => ({ recebivelId: i * 1000 + k + 1, dataPrevista: dia, liquidoCentavos: precos[k % precos.length]!, maquininha: "caixa" as const, forma: "credito", bandeira: "Visa", conciliacaoId: null })),
    );
    const linhas = recebiveis.map((r, k) => ({ id: k + 1, dia: r.dataPrevista, valorCentavos: r.liquidoCentavos, conciliacaoId: null }));
    const inicio = performance.now();
    const r = sugerirPares({ linhas, pagamentos: [], recebiveis, outrasLinhas: [] });
    const ms = performance.now() - inicio;
    console.info(`[medida] sugerirPares: ${linhas.length} linhas x ${recebiveis.length} valores a receber -> ${r.total} achadas, ${r.sugestoes.length} mostradas, em ${Math.round(ms)} ms`);
    expect(r.cortadas).toBe(true);
    expect(r.total).toBeGreaterThan(LIMITES_DA_CONCILIACAO.sugestoesMaximo);
    expect(r.sugestoes.length).toBe(LIMITES_DA_CONCILIACAO.sugestoesMaximo);
    const porLinha = new Map<number, number>();
    for (const x of r.sugestoes) porLinha.set(x.linhaId, (porLinha.get(x.linhaId) ?? 0) + 1);
    expect(Math.max(...porLinha.values())).toBeLessThanOrEqual(LIMITES_DA_CONCILIACAO.sugestoesPorLinha);
    expect(r.sugestoes.some((x) => x.confirmavel)).toBe(false);
    expect(ms).toBeLessThan(10_000);
    // O pagamento X (segunda) só serve à linha 1 (segunda) entre as mostradas: para a linha 2 (quinta) ele é a 6ª, cortada. Mesmo
    // assim a linha 1 não é confirmável, porque X tem outra linha possível.
    const seg = "2026-12-07";
    const qui = "2026-12-10";
    const sex = "2026-12-11";
    const pagamentos = [{ baixaId: 1, dia: seg, valorCentavos: -100, conciliacaoId: null }, ...[2, 3, 4, 5, 6].map((id) => ({ baixaId: id, dia: sex, valorCentavos: -100, conciliacaoId: null }))];
    const c = sugerirPares({
      linhas: [
        { id: 1, dia: seg, valorCentavos: -100, conciliacaoId: null },
        { id: 2, dia: qui, valorCentavos: -100, conciliacaoId: null },
      ],
      pagamentos,
      recebiveis: [],
      outrasLinhas: [],
    });
    const daLinha1 = c.sugestoes.filter((x) => x.linhaId === 1 && x.baixaIds.length === 1);
    expect(daLinha1.map((x) => [x.baixaIds[0], x.exata, x.confirmavel])).toEqual([[1, true, false]]);
    expect(c.sugestoes.filter((x) => x.linhaId === 2).length).toBe(5);
    expect(c.sugestoes.some((x) => x.linhaId === 2 && x.baixaIds.length === 1 && x.baixaIds[0] === 1)).toBe(false);
    expect(c.cortadas).toBe(true);
  });

  it("B2 no servidor: o aviso de que há mais sugestões", { timeout: 180_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    const d = quartaPassada(loja);
    // Seis pagamentos iguais no mesmo dia e uma linha: 6 sugestões um a um (mais o grupo não, que soma outro valor): 5 mostradas.
    for (let i = 0; i < 6; i++) await pagamento(loja, conta, d, 1_000);
    const { linhas } = await extrato(loja, conta, [{ dia: d, centavos: -1_000 }]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(conta), de: d, ate: d });
    expect(v.sugestoes.filter((x) => x.linhaId === linhas[0]).length).toBe(5);
    expect(v.avisoDeSugestoes).toBe("Há mais sugestões do que as mostradas: filtre o período ou a conta.");
  });

  it("D130: o depósito do cofre pede observação; a leitura traz a lista e o total dos depósitos do período (todas as contas)", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const itau = await contaNova(loja, "Itaú fictício");
    const unicred = await contaNova(loja, "Unicred fictícia");
    const d = quartaPassada(loja);
    const { linhas: li } = await extrato(loja, itau, [{ dia: d, centavos: 30_000 }]);
    const { linhas: lu } = await extrato(loja, unicred, [{ dia: maisDias(d, 1), centavos: 12_500 }]);
    expect((await erroDe(conciliarExtrato(app, loja.financeiro, { linhaId: li[0], tipo: "deposito_cofre" }))).message).toBe(
      "Diga na observação de onde veio o dinheiro (ex.: os envelopes do cofre de tal dia).",
    );
    await expect(
      app.transaction().execute((trx) =>
        sql`INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, origem, por) VALUES (${loja.id}, 'deposito_cofre', 0, 30000, 30000, 'uma', ${loja.financeiro.usuarioId})`.execute(trx),
      ),
    ).rejects.toThrow(/fin_conciliacao_deposito_explica/);
    const a = (await conciliarExtrato(app, loja.financeiro, { linhaId: li[0], tipo: "deposito_cofre", observacao: "Envelopes de sexta e sábado" })).conciliacao;
    const b = (await conciliarExtrato(app, loja.financeiro, { linhaId: lu[0], tipo: "deposito_cofre", observacao: "Envelopes de domingo" })).conciliacao;
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: d, ate: maisDias(d, 1) });
    expect(v.depositosDoCofre.lista.map((x) => [x.conciliacaoId, x.contaId, x.valorCentavos, x.observacao])).toEqual([
      [a.id, itau, 30_000, "Envelopes de sexta e sábado"],
      [b.id, unicred, 12_500, "Envelopes de domingo"],
    ]);
    expect(v.depositosDoCofre.totalCentavos).toBe(42_500);
    // Desfeito, sai da lista.
    await desfazerConciliacaoDoExtrato(app, loja.financeiro, { conciliacaoId: b.id, motivo: "Era Pix de cliente" });
    expect((await verConciliacao(app, loja.financeiro, { contaId: String(itau), de: d, ate: maisDias(d, 1) })).depositosDoCofre.totalCentavos).toBe(30_000);
  });

  it("o aporte do sócio: só os sócios veem e conciliam; mesmo sinal, a conta onde entrou, um por conciliação; o estorno do aporte conciliado é recusado", { timeout: 180_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    const outra = await contaNova(loja);
    const d = quartaPassada(loja);
    const ap = await aporte(loja, conta, d, 200_000);
    const daOutra = await aporte(loja, outra, d, 7_000);
    const { linhas } = await extrato(loja, conta, [
      { dia: d, centavos: 200_000, memo: "TED RECEBIDA" },
      { dia: d, centavos: -200_000, memo: "SAIDA" },
      { dia: d, centavos: 7_000, memo: "OUTRA" },
    ]);
    // O financeiro e o administrador não veem o movimento dos sócios (R6): nada do aporte na leitura, e não conciliam.
    for (const a of [loja.financeiro, loja.adm]) {
      const v = await verConciliacao(app, a, { contaId: String(conta), de: d, ate: d });
      expect([v.veSocios, v.aportes, v.sugestoes.filter((x) => x.tipo === "aporte_socio")]).toEqual([false, [], []]);
      expect((await erroDe(conciliarExtrato(app, a, { linhaId: linhas[0], tipo: "aporte_socio", aporteIds: [ap] }))).codigo).toBe("sem_permissao");
    }
    // O sócio vê o aporte, a sugestão exata e concilia.
    const v = await verConciliacao(app, loja.socio, { contaId: String(conta), de: d, ate: d });
    expect(v.aportes.map((x) => [x.socioMovimentoId, x.valorCentavos])).toEqual([[ap, 200_000]]);
    expect(v.sugestoes.filter((x) => x.tipo === "aporte_socio").map((x) => [x.linhaId, x.aporteIds, x.confirmavel])).toEqual([[linhas[0], [ap], true]]);
    expect((await erroDe(conciliarExtrato(app, loja.socio, { linhaId: linhas[1], tipo: "aporte_socio", aporteIds: [ap], observacao: "Inverteu" }))).message).toContain("não têm o mesmo sinal");
    expect((await erroDe(conciliarExtrato(app, loja.socio, { linhaId: linhas[2], tipo: "aporte_socio", aporteIds: [daOutra] }))).message).toBe(
      "O aporte entrou em outra conta: concilie com o extrato da conta onde ele entrou.",
    );
    const c = (await conciliarExtrato(app, loja.socio, { linhaId: linhas[0], tipo: "aporte_socio", aporteIds: [ap] })).conciliacao;
    expect(c.itens.map((i) => [i.socioMovimentoId, i.valorCentavos])).toEqual([[ap, 200_000]]);
    const { linhas: outraLinha } = await extrato(loja, conta, [{ dia: d, centavos: 200_000, memo: "OUTRA TED" }]);
    expect((await erroDe(conciliarExtrato(app, loja.dono, { linhaId: outraLinha[0], tipo: "aporte_socio", aporteIds: [ap] }))).message).toBe("O aporte já está conciliado: desfaça a conciliação dele antes.");
    // Para o financeiro, a conciliação aparece com o tipo neutro (B3) e ele não a desfaz; a auditoria é da ação dos sócios.
    const vf = await verConciliacao(app, loja.financeiro, { contaId: String(conta), de: d, ate: d });
    expect(vf.conciliacoes.find((x) => x.id === c.id)).toMatchObject({ tipo: "restrita", aviso: "Conciliada; só os sócios veem.", itens: [], por: null, observacao: null });
    expect((await erroDe(desfazerConciliacaoDoExtrato(app, loja.financeiro, { conciliacaoId: c.id, motivo: "Não é meu" }))).codigo).toBe("sem_permissao");
    expect((await sql<{ a: string }>`SELECT acao AS a FROM auditoria WHERE alvo_tipo = 'fin_conciliacao' AND alvo_id = ${String(c.id)} AND resultado = 'permitido'`.execute(db)).rows).toEqual([{ a: "financeiro.socios" }]);
    // O estorno do aporte conciliado: recusado (o domínio e o banco); desfeita a conciliação, estorna.
    const e = await erroDe(estornarMovimentoDoSocio(app, loja.socio, { id: ap, motivo: "Lançado errado" }));
    expect([e.codigo, e.message]).toEqual(["conflito", "O aporte está conciliado com o extrato: desfaça a conciliação antes de estornar."]);
    await expect(app.transaction().execute((trx) => sql`INSERT INTO fin_socio_movimento_estorno (movimento_id, motivo, por) VALUES (${ap}, 'Por fora', ${loja.socio.usuarioId})`.execute(trx))).rejects.toThrow(
      /está conciliado com o extrato/,
    );
    await desfazerConciliacaoDoExtrato(app, loja.socio, { conciliacaoId: c.id, motivo: "Lançado errado" });
    await estornarMovimentoDoSocio(app, loja.socio, { id: ap, motivo: "Lançado errado" });
    expect((await erroDe(conciliarExtrato(app, loja.socio, { linhaId: linhas[0], tipo: "aporte_socio", aporteIds: [ap] }))).message).toBe("O aporte foi estornado: não se concilia. Atualize a tela.");
    // No banco, direto: quem não é sócio não concilia o aporte.
    const ap2 = await aporte(loja, conta, d, 3_000);
    const { linhas: l3 } = await extrato(loja, conta, [{ dia: d, centavos: 3_000 }]);
    await expect(
      app.transaction().execute(async (trx) => {
        const id = (
          await sql<{ id: number }>`INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, origem, por) VALUES (${loja.id}, 'aporte_socio', 1, 3000, 3000, 'uma', ${loja.financeiro.usuarioId}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES (${id}, ${l3[0]}, 'extrato')`.execute(trx);
        await sql`INSERT INTO fin_conciliacao_item (conciliacao_id, socio_movimento_id) VALUES (${id}, ${ap2})`.execute(trx);
      }),
    ).rejects.toThrow(/Só os sócios conciliam o aporte/);
  });

  it("o aporte e o estorno dele ao mesmo tempo: a conciliação aberta faz o estorno esperar e ser recusado", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    const d = quartaPassada(loja);
    const ap = await aporte(loja, conta, d, 9_000);
    const { linhas } = await extrato(loja, conta, [{ dia: d, centavos: 9_000 }]);
    let estorno: Promise<unknown> = Promise.resolve(null);
    await app.transaction().execute(async (trx) => {
      const id = (
        await sql<{ id: number }>`INSERT INTO fin_conciliacao (unidade_id, tipo, itens, valor_extrato_centavos, valor_sistema_centavos, origem, por) VALUES (${loja.id}, 'aporte_socio', 1, 9000, 9000, 'uma', ${loja.socio.usuarioId}) RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO fin_conciliacao_linha (conciliacao_id, linha_id, papel) VALUES (${id}, ${linhas[0]}, 'extrato')`.execute(trx);
      await sql`INSERT INTO fin_conciliacao_item (conciliacao_id, socio_movimento_id) VALUES (${id}, ${ap})`.execute(trx);
      estorno = estornarMovimentoDoSocio(app, loja.dono, { id: ap, motivo: "Ao mesmo tempo" }).catch((e) => e);
      await new Promise((r) => setTimeout(r, 500));
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_socio_movimento_estorno WHERE movimento_id = ${ap}`.execute(db)).rows[0]!.n).toBe(0);
    });
    expect(((await estorno) as { codigo: string }).codigo).toBe("conflito");
    expect(await vigentes(linhas[0]!)).toBe(1);
  });

  it("L1: 'sem par no extrato' só nos dias cobertos pelo extrato importado (janeiro e março importados, fevereiro não)", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    // 2026: 07/01 quarta, 28/01 quarta, 30/01 sexta, 10/02 terça.
    const cedo = await pagamento(loja, conta, "2026-01-07", 1_111);
    const fimDeJaneiro = await pagamento(loja, conta, "2026-01-28", 2_222);
    const deFevereiro = await pagamento(loja, conta, "2026-02-10", 3_333);
    const deMarco = await pagamento(loja, conta, "2026-03-04", 4_444);
    await extrato(loja, conta, [{ dia: "2026-01-05", centavos: 10 }, { dia: "2026-01-30", centavos: 20 }]);
    await extrato(loja, conta, [{ dia: "2026-03-02", centavos: 30 }, { dia: "2026-03-31", centavos: 40 }]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(conta), de: "2026-01-01", ate: "2026-03-31" });
    expect(v.extratoAte).toBe("2026-03-31");
    // 07/01: coberto e com mais de 5 dias úteis de extrato depois (até 30/01). 28/01: só 2 dias úteis até o fim de janeiro (o resto é o
    // buraco de fevereiro). 10/02: no buraco. 04/03: coberto, com março inteiro depois.
    expect(v.divergencias.semParNoExtrato.map((x) => [x.id, x.dia])).toEqual([
      [cedo, "2026-01-07"],
      [deMarco, "2026-03-04"],
    ]);
    // B4: o que não dá para conferir não some: vai para "sem extrato para conferir", com a janela de dias sem extrato (31/01 a 01/03).
    expect(v.divergencias.semExtratoParaConferir.map((j) => [j.de, j.ate, j.itens.map((x) => x.id)])).toEqual([["2026-01-31", "2026-03-01", [fimDeJaneiro, deFevereiro]]]);
    expect(v.avisoDeExtrato).toBe("Há itens sem extrato importado para conferir: importe o extrato dos dias indicados.");
  });

  it("L2: 'confirmar os exatos' confere de novo; com outro candidato igual que apareceu depois, o par volta como ambíguo", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    const d = quartaPassada(loja);
    const b1 = await pagamento(loja, conta, d, 6_660);
    const b2 = await pagamento(loja, conta, d, 7_770);
    const { linhas } = await extrato(loja, conta, [
      { dia: d, centavos: -6_660 },
      { dia: d, centavos: -7_770 },
    ]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(conta), de: d, ate: d });
    const pares = v.sugestoes.filter((x) => x.confirmavel && x.baixaIds.length === 1).map((x) => ({ linhaId: x.linhaId, tipo: x.tipo, baixaIds: x.baixaIds }));
    expect(pares.map((x) => x.baixaIds[0])).toEqual([b1, b2]);
    // Depois da leitura: outro pagamento igual ao primeiro e outra linha igual à segunda.
    await pagamento(loja, conta, d, 6_660);
    await extrato(loja, conta, [{ dia: d, centavos: -7_770, memo: "OUTRA IGUAL" }]);
    const r = await confirmarExatosDoExtrato(app, loja.financeiro, { pares });
    expect(r.conciliadas).toEqual([]);
    expect(r.ambiguas).toEqual([linhas[0], linhas[1]]);
    expect(r.puladas.map((x) => x.motivo)).toEqual([
      "Apareceu outro par igual (o mesmo valor e o mesmo dia): confirme este par sozinho.",
      "Apareceu outro par igual (o mesmo valor e o mesmo dia): confirme este par sozinho.",
    ]);
    // Um a um, a pessoa escolhe e entra.
    expect((await conciliarExtrato(app, loja.financeiro, pares[0]!)).repetida).toBe(false);
  });
});

// ---------------------------------------------------------------- 2ª rodada da revisão do PR 802

describe("2ª rodada da revisão do PR 802", () => {
  it("B3: para quem não vê o movimento dos sócios, a conciliação do aporte é 'restrita': sem observação, motivo, autor nem o aporte", { timeout: 180_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    const d = quartaPassada(loja);
    const ap = await aporte(loja, conta, d, 123_400);
    const { linhas } = await extrato(loja, conta, [{ dia: d, centavos: 123_400, memo: "TED RECEBIDA" }]);
    const c1 = (await conciliarExtrato(app, loja.socio, { linhaId: linhas[0], tipo: "aporte_socio", aporteIds: [ap], observacao: "Segredo do sócio XYZ" })).conciliacao;
    await desfazerConciliacaoDoExtrato(app, loja.socio, { conciliacaoId: c1.id, motivo: "Motivo secreto ABC" });
    const c2 = (await conciliarExtrato(app, loja.socio, { linhaId: linhas[0], tipo: "aporte_socio", aporteIds: [ap], observacao: "Outro segredo QWE" })).conciliacao;
    const nomes = (await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id IN (${loja.socio.usuarioId}, ${loja.dono.usuarioId})`.execute(db)).rows.map((x) => x.nome);
    for (const a of [loja.financeiro, loja.adm]) {
      const v = await verConciliacao(app, a, { contaId: String(conta), de: d, ate: d });
      const tudo = JSON.stringify(v);
      for (const segredo of ["Segredo do sócio XYZ", "Motivo secreto ABC", "Outro segredo QWE", "Aporte fictício", ...nomes]) expect(tudo, `${a.cargoAtivo}: ${segredo}`).not.toContain(segredo);
      expect(tudo).not.toContain("aporte_socio");
      expect(v.conciliacoes.map((x) => [x.id, x.tipo, x.aviso, x.por, x.observacao, x.desfeita])).toEqual([
        [c1.id, "restrita", "Conciliada; só os sócios veem.", null, null, { motivo: null, por: null, em: expect.any(String) }],
        [c2.id, "restrita", "Conciliada; só os sócios veem.", null, null, null],
      ]);
      // O valor e a descrição da linha do extrato continuam (a linha é do extrato).
      expect(v.conciliacoes[1]!.linhas.map((l) => [l.valorCentavos, l.descricao])).toEqual([[123_400, "TED RECEBIDA"]]);
    }
    // O sócio vê tudo.
    const vs = JSON.stringify(await verConciliacao(app, loja.socio, { contaId: String(conta), de: d, ate: d }));
    for (const visto of ["Segredo do sócio XYZ", "Motivo secreto ABC", "Outro segredo QWE"]) expect(vs).toContain(visto);
  });

  it("B4: a virada do mês com fim de semana fica coberta (30/10 sexta e 02/11 segunda; o pagamento de 29/10 sem par é divergência)", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    const semPar = await pagamento(loja, conta, "2026-10-29", 5_555);
    await extrato(loja, conta, [{ dia: "2026-10-05", centavos: 10 }, { dia: "2026-10-30", centavos: 20 }]);
    await extrato(loja, conta, [{ dia: "2026-11-02", centavos: 30 }, { dia: "2026-11-27", centavos: 40 }]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(conta), de: "2026-10-01", ate: "2026-11-30" });
    expect(v.divergencias.semParNoExtrato.map((x) => [x.id, x.dia])).toEqual([[semPar, "2026-10-29"]]);
    expect(v.divergencias.semExtratoParaConferir).toEqual([]);
    expect(v.avisoDeExtrato).toBeNull();
  });

  it("B4: conta de poucos lançamentos: o que está no fim de um trecho sem continuação, no buraco ou depois do último extrato não some", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    // 2026: 01/09 terça; 02/09 quarta; 03/09 quinta; 15/09 terça; 25/09 sexta; 28/09 segunda.
    const noFim = await pagamento(loja, conta, "2026-09-02", 1_001);
    const noBuraco = await pagamento(loja, conta, "2026-09-15", 1_002);
    const depois = await pagamento(loja, conta, "2026-09-28", 1_003);
    await extrato(loja, conta, [{ dia: "2026-09-01", centavos: 50 }, { dia: "2026-09-03", centavos: 60 }]);
    await extrato(loja, conta, [{ dia: "2026-09-25", centavos: 70 }]);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(conta), de: "2026-09-01", ate: "2026-09-30" });
    expect(v.divergencias.semParNoExtrato).toEqual([]);
    expect(v.divergencias.semExtratoParaConferir.map((j) => [j.de, j.ate, j.itens.map((x) => x.id)])).toEqual([
      ["2026-09-04", "2026-09-24", [noFim, noBuraco]],
      ["2026-09-26", null, [depois]],
    ]);
    expect(v.avisoDeExtrato).not.toBeNull();
    // Nenhum extrato importado: tudo sem extrato para conferir, numa janela sem limites.
    const outra = await contaNova(loja);
    const sozinho = await pagamento(loja, outra, "2026-09-10", 1_004);
    const w = await verConciliacao(app, loja.financeiro, { contaId: String(outra), de: "2026-09-01", ate: "2026-09-30" });
    expect(w.divergencias.semExtratoParaConferir).toEqual([{ de: null, ate: null, itens: [{ tipo: "baixa", id: sozinho, dia: "2026-09-10", valorCentavos: -1_004 }] }]);
  });

  it("B4 (sem banco): os trechos a até 5 dias úteis se juntam; a 6, não", () => {
    // 2026-12-04 sexta. Até a sexta seguinte (11/12): 5 dias úteis; até a segunda 14/12: 6.
    expect(juntarPeriodos([{ inicio: "2026-11-30", fim: "2026-12-04" }, { inicio: "2026-12-11", fim: "2026-12-18" }])).toEqual([{ inicio: "2026-11-30", fim: "2026-12-18" }]);
    expect(juntarPeriodos([{ inicio: "2026-11-30", fim: "2026-12-04" }, { inicio: "2026-12-14", fim: "2026-12-18" }])).toEqual([
      { inicio: "2026-11-30", fim: "2026-12-04" },
      { inicio: "2026-12-14", fim: "2026-12-18" },
    ]);
    const trechos = juntarPeriodos([{ inicio: "2026-11-02", fim: "2026-11-27" }]);
    expect(ondeFicaNaCobertura(trechos, "2026-11-10")).toEqual({ divergente: true, diasUteis: 13 });
    expect(ondeFicaNaCobertura(trechos, "2026-11-25")).toEqual({ divergente: false, de: "2026-11-28", ate: null });
    expect(ondeFicaNaCobertura(trechos, "2026-10-20")).toEqual({ divergente: false, de: null, ate: "2026-11-01" });
  });

  it("L4: o financeiro estorna a importação com aporte conciliado: 'um sócio precisa desfazer', sem dizer o que é", { timeout: 120_000 }, async () => {
    const loja = await lojaNova();
    const conta = await contaNova(loja);
    const d = quartaPassada(loja);
    const ap = await aporte(loja, conta, d, 8_800);
    const { importacaoId, linhas } = await extrato(loja, conta, [{ dia: d, centavos: 8_800 }]);
    await conciliarExtrato(app, loja.socio, { linhaId: linhas[0], tipo: "aporte_socio", aporteIds: [ap] });
    const e = await erroDe(estornarImportacaoDoExtrato(app, loja.financeiro, { importacaoId, motivo: "Conta errada" }));
    expect([e.codigo, e.message]).toEqual(["conflito", "A importação tem 1 linha conciliada: um sócio precisa desfazer a conciliação antes de estornar."]);
    expect((await erroDe(estornarImportacaoDoExtrato(app, loja.socio, { importacaoId, motivo: "Conta errada" }))).message).toBe(
      "A importação tem 1 linha conciliada: desfaça a conciliação antes de estornar.",
    );
  });

  it("L5: 'confirmar os exatos' reconfere os candidatos de todos os tipos; com um aporte, para o financeiro, só 'peça a um sócio'", { timeout: 180_000 }, async () => {
    const loja = await lojaNova();
    const a = await contaNova(loja, "Itaú fictício");
    const b = await contaNova(loja, "Mercado Pago fictício");
    const d = quartaPassada(loja);
    // A transferência exata (entra 7.000 em A, sai de B no mesmo dia) e o pagamento exato (sai 4.400 de A).
    const { linhas: la } = await extrato(loja, a, [{ dia: d, centavos: 7_000 }, { dia: d, centavos: -4_400 }]);
    const { linhas: lb } = await extrato(loja, b, [{ dia: d, centavos: -7_000 }]);
    const pg = await pagamento(loja, a, d, 4_400);
    const v = await verConciliacao(app, loja.financeiro, { contaId: String(a), de: d, ate: d });
    const pares = v.sugestoes.filter((x) => x.confirmavel).map((x) => ({ linhaId: x.linhaId, tipo: x.tipo, baixaIds: x.baixaIds, parLinhaId: x.parLinhaId }));
    expect(pares.map((x) => [x.linhaId, x.tipo])).toEqual([
      [la[0], "transferencia"],
      [la[1], "baixa"],
    ]);
    expect(pares[1]!.baixaIds).toEqual([pg]);
    expect(pares[0]!.parLinhaId).toBe(lb[0]);
    // Depois da leitura: um aporte de 7.000 em A no mesmo dia (outro tipo de candidato para a entrada) e, noutra conta, uma entrada
    // de 4.400 no mesmo dia (a outra ponta possível de uma transferência para a saída do pagamento).
    await aporte(loja, a, d, 7_000);
    const c = await contaNova(loja, "Unicred fictícia");
    await extrato(loja, c, [{ dia: d, centavos: 4_400 }]);
    const r = await confirmarExatosDoExtrato(app, loja.financeiro, { pares });
    expect(r.conciliadas).toEqual([]);
    expect(r.ambiguas).toEqual([la[0], la[1]]);
    expect(r.puladas).toEqual([
      { linhaId: la[0], motivo: "Par ambíguo: peça a um sócio para conferir." },
      { linhaId: la[1], motivo: "Apareceu outro par igual (o mesmo valor e o mesmo dia): confirme este par sozinho." },
    ]);
    // O sócio recebe o motivo de sempre.
    const rs = await confirmarExatosDoExtrato(app, loja.socio, { pares: [pares[0]!] });
    expect(rs.puladas).toEqual([{ linhaId: la[0], motivo: "Apareceu outro par igual (o mesmo valor e o mesmo dia): confirme este par sozinho." }]);
  });
});
