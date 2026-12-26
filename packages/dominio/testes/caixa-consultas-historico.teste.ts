/**
 * As consultas do caixa que olham o histórico (faxina, item 48): o resumo de um dia, o consumo dos funcionários do mês e o
 * aviso das contas. Banco só deste teste, com meses de linhas gravadas direto (datas fixas, sem depender do relógio), nas
 * bordas em que limitar a leitura poderia mudar um número: o caixa que vira a noite, o que fica dias aberto, a meia-noite em
 * ponto, o desconto trocado depois e o funcionário que só tem saldo antigo.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { avisarContasDosFuncionarios, montarResumoDoDia, relatorioDeConsumo, saldoDoFuncionario } from "../src/index";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

const em = (quando: string) => sql`(${quando}::timestamp AT TIME ZONE 'America/Sao_Paulo')`;
/** Grava sem os gatilhos (linhas de dias passados, com a hora escolhida). */
const gravar = (banco: Banco, fn: (trx: Banco) => Promise<unknown>) =>
  banco.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await fn(trx);
  });
const sessao = (trx: Banco, id: number, unidade: number, abre: string, fecha: string | null) =>
  sql`INSERT INTO caixa_sessao (id, unidade_id, terminal_id, operador_id, aberta_em, fechada_em, fundo_centavos, fundo_detalhe, checklist, chave)
    OVERRIDING SYSTEM VALUE VALUES (${id}, ${unidade}, ${id}, ${id}, ${em(abre)}, ${fecha ? em(fecha) : null}, 0, '{}', '[]', ${`sessao-${id}`})`.execute(trx);
type Pagamento = { id: number; pedido?: number; sessao: number; valor: number; em: string; forma?: string; funcionario?: number };
const pagamento = (trx: Banco, p: Pagamento) =>
  sql`INSERT INTO pedido_pagamento (id, pedido_id, sessao_id, forma, valor_centavos, recebido_centavos, por, chave, em, funcionario_id)
    OVERRIDING SYSTEM VALUE VALUES (${p.id}, ${p.pedido ?? 900001}, ${p.sessao}, ${p.forma ?? "pix"}, ${p.valor}, ${p.forma === "dinheiro" ? p.valor : null}, 1, ${`pagamento-${p.id}`}, ${em(p.em)}, ${p.funcionario ?? null})`.execute(trx);
const estorno = (trx: Banco, pagamentoId: number, sessaoId: number, quando: string) =>
  sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por, em) VALUES (${pagamentoId}, ${sessaoId}, 'Teste', 1, 1, ${em(quando)})`.execute(trx);
const quitacao = (trx: Banco, q: { id: number; funcionario: number; sessao: number; valor: number; em: string }) =>
  sql`INSERT INTO funcionario_conta_quitacao (id, funcionario_id, sessao_id, forma, valor_centavos, chave, por, em)
    OVERRIDING SYSTEM VALUE VALUES (${q.id}, ${q.funcionario}, ${q.sessao}, 'pix', ${q.valor}, ${`quitacao-${q.id}`}, 1, ${em(q.em)})`.execute(trx);

it("resumo do dia: caixa que vira a noite, que fica dias aberto, meia-noite em ponto, estorno e quitação em outro caixa; outra loja fora", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "resumodia", async (banco) => {
    await gravar(banco, async (trx) => {
      await sessao(trx, 1, 900001, "2026-03-08 10:00", "2026-03-09 23:59:59"); // fechado um segundo antes do dia 10
      await sessao(trx, 2, 900001, "2026-03-09 18:00", "2026-03-10 00:00"); // fechado na meia-noite em ponto
      await sessao(trx, 3, 900001, "2026-03-09 18:00", "2026-03-10 02:00"); // vira a noite
      await sessao(trx, 4, 900001, "2026-03-10 23:00", "2026-03-11 03:00"); // começa no dia 10 e vira a noite
      await sessao(trx, 5, 900001, "2026-03-01 08:00", null); // esquecido aberto há dias
      await sessao(trx, 6, 900001, "2026-03-11 00:00", "2026-03-11 10:00"); // abre na meia-noite seguinte
      await sessao(trx, 7, 900002, "2026-03-10 08:00", "2026-03-10 20:00"); // outra loja
      const pagos: [number, number, string][] = [
        [1, 1, "2026-03-09 23:59:58"],
        [2, 2, "2026-03-10 00:00"],
        [3, 4, "2026-03-09 23:59:59"],
        [3, 8, "2026-03-10 00:00"],
        [3, 16, "2026-03-10 01:59"],
        [4, 32, "2026-03-10 23:59:59.999"],
        [4, 64, "2026-03-11 00:00"],
        [5, 128, "2026-03-10 12:00"],
        [5, 256, "2026-03-20 12:00"],
        [6, 512, "2026-03-11 00:00"],
        [7, 1024, "2026-03-10 12:00"],
      ];
      for (const [i, [s, valor, quando]] of pagos.entries()) await pagamento(trx, { id: i + 1, sessao: s, valor, em: quando });
      await pagamento(trx, { id: 20, sessao: 5, valor: 300, forma: "dinheiro", em: "2026-03-10 13:00" });
      await pagamento(trx, { id: 21, sessao: 5, valor: 4000, forma: "conta_funcionario", funcionario: 5, em: "2026-03-10 13:00" });
      // Pago no dia 9 e estornado no dia 10 por outro caixa: conta no estorno do dia 10 e sai do recebido do dia 9.
      await pagamento(trx, { id: 22, sessao: 1, valor: 700, em: "2026-03-09 12:00" });
      await estorno(trx, 22, 3, "2026-03-10 01:00");
      await quitacao(trx, { id: 1, funcionario: 5, sessao: 3, valor: 50, em: "2026-03-10 00:30" });
      await quitacao(trx, { id: 2, funcionario: 5, sessao: 3, valor: 70, em: "2026-03-09 23:30" });
    });
    const numeros = async (dia: string) => {
      const r = await montarResumoDoDia(banco, 900001, dia);
      return { recebido: Object.fromEntries(r.recebido.map((x) => [x.forma, [x.quantidade, x.centavos]])), fiado: r.naContaDoFuncionarioCentavos, estornos: r.estornos, estornado: r.estornadoCentavos };
    };
    expect(await numeros("2026-03-09")).toEqual({ recebido: { pix: [3, 1 + 4 + 70] }, fiado: 0, estornos: 0, estornado: 0 });
    expect(await numeros("2026-03-10")).toEqual({ recebido: { pix: [6, 2 + 8 + 16 + 32 + 128 + 50], dinheiro: [1, 300] }, fiado: 4000, estornos: 1, estornado: 700 });
    expect(await numeros("2026-03-11")).toEqual({ recebido: { pix: [2, 64 + 512] }, fiado: 0, estornos: 0, estornado: 0 });
    expect(await numeros("2026-03-20")).toEqual({ recebido: { pix: [1, 256] }, fiado: 0, estornos: 0, estornado: 0 });
    expect(await numeros("2026-02-28")).toEqual({ recebido: {}, fiado: 0, estornos: 0, estornado: 0 });
  }));

it("consumo do mês: vale o último desconto do pedido; o trocado ou tirado depois, até no mês seguinte, não conta; saldo antigo aparece", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "consumomes", async (banco) => {
    const dono = await atorDoCargo(banco, "dono");
    const [ana, bia, caio, davi, eva] = (await sql<{ id: number }>`SELECT id FROM usuario WHERE id <> 1 ORDER BY id LIMIT 5`.execute(banco)).rows.map((x) => x.id) as [number, number, number, number, number];
    const produto = (await sql<{ id: number }>`SELECT min(id)::int AS id FROM produto`.execute(banco)).rows[0]!.id ?? 1;
    await gravar(banco, async (trx) => {
      for (let p = 900001; p <= 900008; p++) {
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${p}, 1, 'retirada', 'loja', 1)`.execute(trx);
        await sql`INSERT INTO pedido_rodada (id, pedido_id, numero, estado, criada_por, enviada_por, enviada_em) OVERRIDING SYSTEM VALUE VALUES (${p}, ${p}, 1, 'enviada', 1, 1, now())`.execute(trx);
        await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, unitario_centavos, total_centavos, preco, lancado_por) VALUES (${p}, ${produto}, 2, 1001, 2002, '{}', 1)`.execute(trx);
      }
      let n = 0;
      const desconto = (pedido: number, funcionario: number | null, quando: string, tipo = funcionario ? "funcionario" : "porcento") =>
        sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, chave, por, em, funcionario_id)
          VALUES (${pedido}, ${tipo}, ${tipo === "nenhum" ? null : 15}, 'Teste', ${funcionario ?? 1}, ${`desconto-${++n}`}, 1, ${em(quando)}, ${funcionario})`.execute(trx);
      await desconto(900001, ana, "2026-03-01 00:00"); // primeiro instante do mês
      await desconto(900002, ana, "2026-03-31 23:59:59"); // último
      await desconto(900003, ana, "2026-04-01 00:00"); // já é abril
      await desconto(900004, ana, "2026-03-10 12:00");
      await desconto(900004, null, "2026-03-10 12:05", "nenhum"); // tirado
      await desconto(900005, ana, "2026-03-31 23:50");
      await desconto(900005, bia, "2026-04-01 00:10"); // trocado no mês seguinte: só a Bia, em abril
      await desconto(900006, null, "2026-03-12 12:00");
      await desconto(900006, bia, "2026-03-12 12:05"); // o de funcionário substitui o comum
      await desconto(900007, bia, "2026-03-13 12:00");
      await desconto(900007, null, "2026-03-13 12:05"); // e o comum substitui o de funcionário
      // Conta: o Caio só deve de janeiro; o Davi comprou e quitou em janeiro (saldo zero: não aparece); a Eva comprou em março, com um estorno.
      await pagamento(trx, { id: 1, sessao: 1, forma: "conta_funcionario", funcionario: caio, valor: 500, em: "2026-01-10 12:00" });
      await pagamento(trx, { id: 2, sessao: 1, forma: "conta_funcionario", funcionario: davi, valor: 900, em: "2026-01-10 12:00" });
      await quitacao(trx, { id: 1, funcionario: davi, sessao: 1, valor: 900, em: "2026-01-20 12:00" });
      await pagamento(trx, { id: 3, sessao: 1, forma: "conta_funcionario", funcionario: eva, valor: 800, em: "2026-03-10 12:00" });
      await pagamento(trx, { id: 4, sessao: 1, forma: "conta_funcionario", funcionario: eva, valor: 300, em: "2026-03-11 12:00" });
      await estorno(trx, 4, 1, "2026-04-11 12:30");
      await quitacao(trx, { id: 2, funcionario: eva, sessao: 1, valor: 200, em: "2026-03-20 12:00" });
      await quitacao(trx, { id: 3, funcionario: eva, sessao: 1, valor: 100, em: "2026-03-21 12:00" });
      await sql`INSERT INTO funcionario_quitacao_estorno (quitacao_id, sessao_id, motivo, autorizado_por, por, em) VALUES (3, 1, 'Teste', 2, 1, ${em("2026-03-22 12:00")})`.execute(trx);
    });
    const mes = async (m: string) =>
      Object.fromEntries((await relatorioDeConsumo(banco, dono, { mes: m })).map((x) => [x.funcionarioId, [x.compras, x.consumoCentavos, x.descontoCentavos, x.naContaCentavos, x.quitadoCentavos, x.saldoCentavos]]));
    expect(await mes("2026-03")).toEqual({ [ana]: [2, 4004, 600, 0, 0, 0], [bia]: [1, 2002, 300, 0, 0, 0], [caio]: [0, 0, 0, 0, 0, 500], [eva]: [0, 0, 0, 800, 200, 600] });
    expect(await mes("2026-04")).toEqual({ [ana]: [1, 2002, 300, 0, 0, 0], [bia]: [1, 2002, 300, 0, 0, 0], [caio]: [0, 0, 0, 0, 0, 500], [eva]: [0, 0, 0, 0, 0, 600] });
    expect(await mes("2026-01")).toEqual({ [caio]: [0, 0, 0, 500, 0, 500], [davi]: [0, 0, 0, 900, 900, 0], [eva]: [0, 0, 0, 0, 0, 600] });
    // Em ordem de nome, e o saldo de um por um é o mesmo.
    const nomes = (await relatorioDeConsumo(banco, dono, { mes: "2026-01" })).map((x) => x.nome);
    expect(nomes).toHaveLength(3);
    expect(nomes).toEqual((await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id = ANY(${[caio, davi, eva]}::int[]) ORDER BY nome`.execute(banco)).rows.map((x) => x.nome));
    expect([await saldoDoFuncionario(banco, eva), await saldoDoFuncionario(banco, davi), await saldoDoFuncionario(banco, 2_147_483_647)]).toEqual([600, 0, 0]);
  }));

it("aviso das contas: quem já foi avisado não avisa de novo; a quitação (mesmo estornada) abre a vez; quem passa depois também é avisado", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "avisoconta", async (banco) => {
    const [ana, bia] = (await sql<{ id: number }>`SELECT id FROM usuario WHERE id <> 1 ORDER BY id LIMIT 2`.execute(banco)).rows.map((x) => x.id) as [number, number];
    const deve = (id: number, funcionario: number, valor: number) =>
      gravar(banco, async (trx) => {
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${id}, (SELECT min(id) FROM unidade), 'retirada', 'loja', 1)`.execute(trx);
        await pagamento(trx, { id, pedido: id, sessao: 1, forma: "conta_funcionario", funcionario, valor, em: "2026-03-10 12:00" });
      });
    const avisados = async () => (await sql<{ f: number; saldo: number }>`SELECT funcionario_id AS f, saldo_centavos::int AS saldo FROM funcionario_conta_aviso ORDER BY desde_quitacao_id, funcionario_id`.execute(banco)).rows.map((x) => [x.f, x.saldo]);
    await deve(900001, ana, 90_000_000);
    expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 1 });
    await deve(900002, bia, 80_000_000);
    await deve(900003, ana, 1000);
    expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 1 });
    expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 0 });
    expect(await avisados()).toEqual([[ana, 90_000_000], [bia, 80_000_000]].sort((a, b) => a[0]! - b[0]!));
    await gravar(banco, async (trx) => {
      await quitacao(trx, { id: 7, funcionario: ana, sessao: 1, valor: 500, em: "2026-03-20 12:00" });
      await sql`INSERT INTO funcionario_quitacao_estorno (quitacao_id, sessao_id, motivo, autorizado_por, por) VALUES (7, 1, 'Teste', 2, 1)`.execute(trx);
    });
    expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 1 });
    expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 0 });
    expect((await avisados()).at(-1)).toEqual([ana, 90_001_000]);
    // Com todos avisados, a volta do worker não abre transação nem espera a trava de ninguém (aqui, as duas contas estão travadas).
    await banco.transaction().execute(async (trx) => {
      for (const f of [ana, bia]) await sql`SELECT pg_advisory_xact_lock(hashtext(${`conta_funcionario:${f}`}))`.execute(trx);
      expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 0 });
    });
  }));
