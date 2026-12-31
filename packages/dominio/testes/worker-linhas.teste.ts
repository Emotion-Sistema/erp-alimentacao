/**
 * Segurança S11c (sonda da revisão do PR 807), 31/12/2026, migração 0242. Contra PostgreSQL real, com o LOGIN do worker
 * (`erp_worker`, sem SET ROLE) e só dados fictícios. Regras críticas de DINHEIRO, ESTOQUE e PERMISSÃO.
 * A S11b deixou o worker gravar só nas tabelas das tarefas dele; aqui o banco olha a LINHA:
 *   1. o Pago só do provedor (o Pix da cobrança ou o pagamento online), sem autor; o estorno só sem caixa, com o autor técnico
 *      ("só o caixa marca Pago");
 *   2. produto, categoria, tipo de produção e sabor de sorvete: o worker trava, nunca muda;
 *   3. o fim do pedido e a auditoria com o autor técnico (fora as duas tarefas que gravam em nome de uma pessoa, e só do que
 *      gravaram agora);
 *   4. o estoque: só a baixa do pedido (nunca uma entrada falsa);
 *   5. os testes das tarefas do worker entram com o login dele (bancoDoPapel).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  enviarRodada,
  lancarContaAPagar,
  lancarItem,
  receberPagamento,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
  verPlanoDeContas,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, bancoDoPapel, loginDoWorker, prepararDados } from "./apoio";

let db: Banco;
let worker: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let tecnico: number;
let cat: number;
let tipo: number;
let prod: number;
let sessaoId: number;
const s = randomUUID().slice(0, 6);
let n = 0;
const criados: number[] = [];

async function recusado(p: Promise<unknown>, mensagem: RegExp) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(mensagem);
  expect(e!.code).toBe("42501");
}

/** Um pedido do caixa (balcão), com um item na cozinha: o alvo de um Pago ou de um fim falso. */
async function pedidoDoCaixa(): Promise<number> {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
  criados.push(pedidoId);
  const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prod, quantidade: 1 });
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return pedidoId;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  worker = await loginDoWorker(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  tecnico = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
  const login = `s11c.cx.${s}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa S11c ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const terminalId = (await criarTerminal(db, gerente, { nome: `S11c ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: `s11c-${s}-abrir` });
  sessaoId = (await sql<{ id: number }>`SELECT id FROM caixa_sessao WHERE operador_id = ${caixa.usuarioId} AND fechada_em IS NULL`.execute(db)).rows[0]!.id;
  cat = (await salvarCategoria(db, gerente, { nome: `S11c ${s}` })).id;
  tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa S11c ${s}`, area: "cozinha" })).id;
  prod = (await salvarProduto(db, gerente, { nome: `Prato S11c ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
}, 120_000);
afterAll(async () => {
  if (gerente) {
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) SELECT unnest(${criados}::int[]), 'cancelado', ${gerente.usuarioId}
      ON CONFLICT (pedido_id) DO NOTHING`.execute(db);
    await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
      SELECT s.id, 0, '{}', 0, '{}', 'fim-s11c-' || s.id, s.operador_id FROM caixa_sessao s JOIN usuario u ON u.id = s.operador_id
      WHERE s.fechada_em IS NULL AND u.login = ${`s11c.cx.${s}`}`.execute(db);
    await sql`UPDATE caixa_sessao s SET fechada_em = clock_timestamp() FROM usuario u WHERE u.id = s.operador_id AND s.fechada_em IS NULL AND u.login = ${`s11c.cx.${s}`}`.execute(db);
  }
  await worker?.destroy();
  await db?.destroy();
});

describe("1. o Pago e o estorno: só o do provedor (só o caixa marca Pago)", () => {
  const SO_DO_PROVEDOR = /só grava o Pago do provedor \(o Pix da cobrança ou o pagamento online\), sem autor/;
  const SO_SEM_CAIXA = /só grava o estorno sem caixa \(o da loja online\), com o autor técnico/;

  it("o Pago em dinheiro, cartão ou Pix sem cobrança, no caixa e em nome do operador: recusado", async () => {
    const pedidoId = await pedidoDoCaixa();
    for (const forma of ["dinheiro", "credito", "pix"])
      for (const por of [caixa.usuarioId, null])
        await recusado(
          sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por)
            VALUES (${pedidoId}, ${sessaoId}, ${forma}, 2500, ${`s11c-${s}-${++n}`}, ${por})`.execute(worker),
          SO_DO_PROVEDOR,
        );
    expect((await sql`SELECT 1 FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows).toEqual([]);
  });

  it("o estorno do caixa em nome do gerente (ou do operador): recusado", async () => {
    const pedidoId = await pedidoDoCaixa();
    await receberPagamento(db, caixa, { pedidoId, forma: "dinheiro", valorCentavos: 2500, recebidoCentavos: 2500, chave: `s11c-${s}-${++n}` });
    const pagamentoId = (await sql<{ id: number }>`SELECT id FROM pedido_pagamento WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    for (const [sessao, por] of [
      [sessaoId, gerente.usuarioId],
      [sessaoId, caixa.usuarioId],
      [null, gerente.usuarioId],
    ] as const)
      await recusado(
        sql`INSERT INTO pedido_pagamento_estorno (pagamento_id, sessao_id, motivo, autorizado_por, por)
          VALUES (${pagamentoId}, ${sessao}, 'Estorno falso', ${gerente.usuarioId}, ${por})`.execute(worker),
        SO_SEM_CAIXA,
      );
    expect((await sql`SELECT 1 FROM pedido_pagamento_estorno WHERE pagamento_id = ${pagamentoId}`.execute(db)).rows).toEqual([]);
  });
});

describe("2. o cardápio: o worker trava, nunca muda", () => {
  it("produto, categoria, tipo de produção e sabor de sorvete: trava sim; mudar não (nem a coluna que ele tem)", async () => {
    const sabor = (
      await sql<{ id: number }>`INSERT INTO sorvete_sabor (nome, alterado_por) VALUES (${`Sabor S11c ${s}`}, ${gerente.usuarioId}) RETURNING id`.execute(db)
    ).rows[0]!.id;
    for (const [t, id] of [
      ["produto", prod],
      ["categoria", cat],
      ["tipo_producao", tipo],
      ["sorvete_sabor", sabor],
    ] as const) {
      await worker.transaction().execute(async (trx) => {
        expect((await sql`SELECT id FROM ${sql.table(t)} WHERE id = ${id} FOR UPDATE`.execute(trx)).rows).toHaveLength(1);
      });
      await recusado(sql`UPDATE ${sql.table(t)} SET id = DEFAULT WHERE id = ${id}`.execute(worker), new RegExp(`só trava ${t} \\(nunca muda\\)`));
      await expect(sql`UPDATE ${sql.table(t)} SET nome = 'Mudado pelo worker' WHERE id = ${id}`.execute(worker)).rejects.toThrow(/permission denied/);
      await expect(sql`DELETE FROM ${sql.table(t)} WHERE id = ${id}`.execute(worker)).rejects.toThrow(/permission denied/);
    }
  });
});

describe("3. o fim do pedido e a auditoria: com o autor técnico", () => {
  const SO_O_DA_LOJA = /só encerra o pedido da loja online ou do totem que venceu \(autor técnico\) e fecha o pago pelo Pix do caixa/;
  const SO_TECNICA = /só grava auditoria sem autor, com o autor técnico ou do que a tarefa dele gravou agora/;

  it("encerrar o pedido do caixa (cancelado em nome do gerente ou do sistema; fechado sem o Pix): recusado", async () => {
    const pedidoId = await pedidoDoCaixa();
    for (const [situacao, por] of [
      ["cancelado", gerente.usuarioId],
      ["cancelado", tecnico],
      ["fechado", null],
      ["fechado", gerente.usuarioId],
    ] as const)
      await recusado(sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, ${situacao}, ${por})`.execute(worker), SO_O_DA_LOJA);
    expect((await sql`SELECT 1 FROM pedido_fim WHERE pedido_id = ${pedidoId}`.execute(db)).rows).toEqual([]);
  });

  it("auditoria em nome do gerente (ou de uma conta a pagar que a tarefa não gravou agora): recusada; sem autor e técnica, sim", async () => {
    await recusado(
      sql`INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id) VALUES (${gerente.usuarioId}, 'caixa.abrir', 'permitido', 'caixa_sessao', ${String(sessaoId)})`.execute(worker),
      SO_TECNICA,
    );
    // Uma conta a pagar de verdade, lançada antes pela gestão (o financeiro): a tarefa do worker não a gravou agora.
    const financeiro = await atorDoCargo(db, "financeiro");
    const energia = (await verPlanoDeContas(db, gerente)).grupos.flatMap((g) => g.categorias).find((c) => c.chave === "ocupacao.energia")!.id;
    const hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${gerente.unidadeId}`.execute(db)).rows[0]!.d;
    const conta = String(
      (await lancarContaAPagar(db, financeiro, { chave: `s11c-${s}-conta`, categoriaId: energia, descricao: `Conta S11c ${s}`, competencia: hoje.slice(0, 7), parcelas: [{ vencimento: hoje, valorCentavos: 9_900 }] })).id,
    );
    await recusado(
      sql`INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id) VALUES (${gerente.usuarioId}, 'financeiro.gerenciar', 'permitido', 'fin_conta_pagar', ${conta})`.execute(worker),
      SO_TECNICA,
    );
    await recusado(
      sql`INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id) VALUES (${gerente.usuarioId}, 'loja_online.ligar_minha_conta', 'permitido', 'loja_online_codigo', '1')`.execute(worker),
      SO_TECNICA,
    );
    await sql`INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id) VALUES (NULL, 'pagamento.marcar_pago', 'permitido', 'pedido', '1')`.execute(worker);
    await sql`INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id) VALUES (${tecnico}, 'loja_online.cancelar', 'permitido', 'pedido', '1')`.execute(worker);
  });
});

describe("4. o estoque: só a baixa do pedido", () => {
  it("entrada, perda, ajuste, transferência e a baixa em nome de uma pessoa: recusados", async () => {
    const SO_A_BAIXA = /só grava a baixa do pedido \(consumo\), com o autor técnico/;
    for (const [tipoMov, autor] of [
      ["entrada", tecnico],
      ["perda", tecnico],
      ["ajuste", tecnico],
      ["transferencia", tecnico],
      ["consumo", gerente.usuarioId],
    ] as const)
      await recusado(
        sql`INSERT INTO estoque_movimento (tipo, autor_id, origem_tipo, origem_id) VALUES (${tipoMov}, ${autor}, 'pedido', '1')`.execute(worker),
        SO_A_BAIXA,
      );
    await recusado(sql`INSERT INTO estoque_movimento (tipo, autor_id, origem_tipo, origem_id) VALUES ('consumo', ${tecnico}, 'compra', '1')`.execute(worker), SO_A_BAIXA);
  });
});

describe("5. os testes das tarefas do worker entram com o login dele", () => {
  it("bancoDoPapel(db, \"erp_worker\") é o login de verdade: session_user é o worker, e RESET ROLE não vira superusuário", async () => {
    const w = await bancoDoPapel(db, "erp_worker");
    try {
      const r = await w.connection().execute(async (c) => {
        await sql`RESET ROLE`.execute(c);
        return (await sql<{ u: string; s: string }>`SELECT current_user AS u, session_user AS s`.execute(c)).rows[0];
      });
      expect(r).toEqual({ u: "erp_worker", s: "erp_worker" });
    } finally {
      await w.destroy();
    }
  });
});
