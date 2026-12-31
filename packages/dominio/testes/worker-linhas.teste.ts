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
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirCaixa,
  abrirPedido,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  enviarRodada,
  gerarCobrancaPix,
  ProvedorPixSimulado,
  lancarContaAPagar,
  lancarItem,
  receberPagamento,
  registrarEntrada,
  salvarIngrediente,
  valorDaCompra,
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

  it("o fechado pelo Pix só com a cobrança paga (L1 da revisão do PR 812): com o pagamento gravado e a cobrança ainda esperando, recusado", async () => {
    const pedidoId = await pedidoDoCaixa();
    const provedor = new ProvedorPixSimulado(db, { segredo: "segredo-ficticio-so-para-o-teste-s11c", env: { NODE_ENV: "test" } });
    const c = await gerarCobrancaPix(db, caixa, { pedidoId, chave: `s11c-${s}-pix` }, provedor);
    // O pagamento com a cobrança, gravado pelo dono do banco; a cobrança continua "aguardando".
    await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, pix_cobranca_id)
      VALUES (${pedidoId}, ${sessaoId}, 'pix', 2500, ${`s11c-${s}-pago`}, NULL, ${c.id})`.execute(db);
    expect((await sql<{ e: string }>`SELECT estado AS e FROM pix_cobranca WHERE id = ${c.id}`.execute(db)).rows[0]!.e).toBe("aguardando");
    await recusado(sql`INSERT INTO pedido_fim (pedido_id, situacao, por, pix_cobranca_id) VALUES (${pedidoId}, 'fechado', NULL, ${c.id})`.execute(worker), SO_O_DA_LOJA);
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

describe("3b. a auditoria em nome de uma pessoa (revisão do PR 812, M1): quem fez o ato de origem, a ação e a operação da tarefa", () => {
  const SO_TECNICA = /só grava auditoria sem autor, com o autor técnico ou do que a tarefa dele gravou agora/;
  /** Tenta, num ponto de volta: recusado com a mensagem, e a transação segue. */
  async function tentarNoPonto(trx: Banco, q: ReturnType<typeof sql>) {
    await sql`SAVEPOINT tentativa`.execute(trx);
    let erro: string | null = null;
    try {
      await q.execute(trx);
    } catch (e) {
      erro = (e as Error).message;
    }
    await sql`ROLLBACK TO SAVEPOINT tentativa`.execute(trx);
    return erro;
  }
  const auditoria = (usuario: number, acao: string, operacao: string, conta: number) =>
    sql`INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
      VALUES (${usuario}, ${acao}, 'permitido', 'fin_conta_pagar', ${String(conta)}, ${JSON.stringify({ operacao, origem: "compra" })}::jsonb)`;

  it("a conta da compra que o worker lança agora: só em nome do autor da entrada, com custos.ver e lançar (os ataques do revisor)", async () => {
    const financeiro = await atorDoCargo(db, "financeiro");
    const ing = (await salvarIngrediente(db, gerente, { nome: `Carne S11c ${s}`, unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: ing, quantidade: "1000", local: "guardado", valorCentavos: 4_200 }] });
    const mov = (
      await sql<{ id: string }>`SELECT m.id::text AS id FROM estoque_movimento m JOIN estoque_movimento_item i ON i.movimento_id = m.id
        JOIN estoque_item e ON e.id = i.item_id WHERE m.tipo = 'entrada' AND e.ingrediente_id = ${ing} ORDER BY m.id DESC LIMIT 1`.execute(db)
    ).rows[0]!.id;
    const categoria = (await sql<{ id: number }>`SELECT id FROM fin_categoria WHERE tipo = 'custo' AND ativa AND pai_id IS NOT NULL ORDER BY (chave = 'custo.comida') DESC, ordem, id LIMIT 1`.execute(db)).rows[0]!.id;
    // Uma segunda entrada (do mesmo gerente), para a conta forjada numa transação à parte.
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: ing, quantidade: "500", local: "guardado", valorCentavos: 2_100 }] });
    const mov2 = (
      await sql<{ id: string }>`SELECT m.id::text AS id FROM estoque_movimento m JOIN estoque_movimento_item i ON i.movimento_id = m.id
        JOIN estoque_item e ON e.id = i.item_id WHERE m.tipo = 'entrada' AND e.ingrediente_id = ${ing} ORDER BY m.id DESC LIMIT 1`.execute(db)
    ).rows[0]!.id;
    const montarConta = async (trx: Banco, autor: number, movimento = mov): Promise<number> => {
      const conta = (await sql<{ id: number }>`INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (${gerente.unidadeId}, 'compra', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
      const versao = (
        await sql<{ id: string }>`INSERT INTO fin_conta_pagar_versao (conta_id, versao, fornecedor_id, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por)
          VALUES (${conta}, 1, NULL, ${categoria}, ${`Compra S11c ${s}`}, date_trunc('month', now())::date, ${await valorDaCompra(db, movimento)}, 1, NULL, ${`compra-entrada-${movimento.padStart(14, "0")}`}, ${autor}) RETURNING id::text`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES (${versao}::bigint, 1, (now() + interval '30 days')::date, ${await valorDaCompra(db, movimento)}, NULL)`.execute(trx);
      await sql`INSERT INTO fin_conta_pagar_compra (conta_id, movimento_id) VALUES (${conta}, ${movimento}::bigint)`.execute(trx);
      return conta;
    };
    /** Roda no worker e volta tudo no fim (nada fica gravado); devolve o que a função devolveu. */
    const eVolta = <T,>(fn: (trx: Banco) => Promise<T>): Promise<T> =>
      worker
        .transaction()
        .execute(async (trx) => {
          throw Object.assign(new Error("volta"), { r: await fn(trx) });
        })
        .catch((e: Error & { r?: T }) => {
          if (!("r" in e)) throw e;
          return e.r as T;
        });
    // Ataque 0: o worker monta a conta da compra em nome do financeiro (que não deu a entrada) e audita em nome dele: a linha da
    // conta é desta transação e é dele, mas ele não fez o ato de origem.
    const forjada = await eVolta(async (trx) =>
      tentarNoPonto(trx, auditoria(financeiro.usuarioId, "custos.ver", "lancar_conta_a_pagar", await montarConta(trx, financeiro.usuarioId, mov2))),
    );
    expect(forjada).toMatch(SO_TECNICA);
    // Ataque 3: a conta da compra de antes (gravada e confirmada noutra transação), em nome do autor certo: a linha não é desta.
    const deAntes = await worker.transaction().execute((trx) => montarConta(trx, gerente.usuarioId, mov2));
    expect(await eVolta((trx) => tentarNoPonto(trx, auditoria(gerente.usuarioId, "custos.ver", "lancar_conta_a_pagar", deAntes)))).toMatch(SO_TECNICA);
    const resultado = await worker
      .transaction()
      .execute(async (trx) => {
        // O que a tarefa da compra grava (a conta, a versão, a parcela e a ligação com a entrada), em nome do autor da entrada.
        const conta = await montarConta(trx, gerente.usuarioId);
        const r = {
          // Ataque 1: a conta gravada agora, mas em nome de outra pessoa (o financeiro não deu a entrada).
          outraPessoa: await tentarNoPonto(trx, auditoria(financeiro.usuarioId, "custos.ver", "lancar_conta_a_pagar", conta)),
          // Ataque 2: a pessoa certa, com outra ação ou outra operação.
          outraAcao: await tentarNoPonto(trx, auditoria(gerente.usuarioId, "financeiro.gerenciar", "lancar_conta_a_pagar", conta)),
          outraOperacao: await tentarNoPonto(trx, auditoria(gerente.usuarioId, "custos.ver", "pagar_conta_a_pagar", conta)),
          semOperacao: await tentarNoPonto(trx, sql`INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id) VALUES (${gerente.usuarioId}, 'custos.ver', 'permitido', 'fin_conta_pagar', ${String(conta)})`),
          // A da tarefa: o autor da entrada, custos.ver, lançar.
          certa: await tentarNoPonto(trx, auditoria(gerente.usuarioId, "custos.ver", "lancar_conta_a_pagar", conta)),
        };
        // Nada disto fica: a transação volta.
        throw Object.assign(new Error("volta"), { r });
      })
      .catch((e: Error & { r?: Record<string, string | null> }) => {
        if (!e.r) throw e;
        return e.r;
      });
    expect(resultado.outraPessoa).toMatch(SO_TECNICA);
    expect(resultado.outraAcao).toMatch(SO_TECNICA);
    expect(resultado.outraOperacao).toMatch(SO_TECNICA);
    expect(resultado.semOperacao).toMatch(SO_TECNICA);
    expect(resultado.certa).toBeNull();
  });

  it("o código de funcionário vencido agora: em nome do dono, com 'vencido', uma vez só", async () => {
    const dono = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES (${`S11c dono ${s}`}, ${`s11c.dono.${s}`}, 'x') RETURNING id`.execute(db)).rows[0]!.id;
    const codigo = (
      await sql<{ id: string }>`INSERT INTO loja_codigo_funcionario (usuario_id, sal, resumo, criado_em, expira_em)
        VALUES (${dono}, ${randomBytes(16)}, ${randomBytes(32)}, now() - interval '1 hour', now() - interval '50 minutes') RETURNING id::text`.execute(db)
    ).rows[0]!.id;
    const aud = (usuario: number, operacao: string) =>
      sql`INSERT INTO auditoria (usuario_id, acao, resultado, alvo_tipo, alvo_id, detalhes)
        VALUES (${usuario}, 'loja_online.ligar_minha_conta', 'permitido', 'loja_online_codigo', ${codigo}, ${JSON.stringify({ operacao })}::jsonb)`;
    const r = await worker
      .transaction()
      .execute(async (trx) => {
        await sql`UPDATE loja_codigo_funcionario SET encerrado_em = expira_em, encerramento = 'vencido' WHERE id = ${codigo}::bigint`.execute(trx);
        const x = {
          outraOperacao: await tentarNoPonto(trx, aud(dono, "usado")),
          outraPessoa: await tentarNoPonto(trx, aud(gerente.usuarioId, "vencido")),
          primeira: await tentarNoPonto(trx, aud(dono, "vencido")),
        };
        await aud(dono, "vencido").execute(trx);
        return { ...x, segunda: await tentarNoPonto(trx, aud(dono, "vencido")) };
      });
    expect(r.outraOperacao).toMatch(SO_TECNICA);
    expect(r.outraPessoa).toMatch(SO_TECNICA);
    expect(r.primeira).toBeNull();
    expect(r.segunda).toMatch(SO_TECNICA);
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
    // A baixa de um pedido que não existe (L2 da revisão do PR 812).
    await recusado(sql`INSERT INTO estoque_movimento (tipo, autor_id, origem_tipo, origem_id) VALUES ('consumo', ${tecnico}, 'pedido', '-1')`.execute(worker), SO_A_BAIXA);
    await recusado(sql`INSERT INTO estoque_movimento (tipo, autor_id, origem_tipo, origem_id) VALUES ('consumo', ${tecnico}, 'pedido', '999999999')`.execute(worker), SO_A_BAIXA);
  });

  it("o saldo e o total do item (revisão do PR 812, M2): só pela baixa desta transação, e no fim o saldo fecha com as linhas", async () => {
    const SO_PELA_BAIXA = /só mexe no estoque pela baixa do pedido desta transação/;
    const NO_FIM = /só fecha a transação com o saldo igual às linhas e o total do item igual aos saldos/;
    const ing = (await salvarIngrediente(db, gerente, { nome: `Queijo S11c ${s}`, unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: ing, quantidade: "1000", local: "em_uso", valorCentavos: 3_000 }] });
    const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${ing}`.execute(db)).rows[0]!.id;
    // O total do item, sem baixa: recusado na hora (nem para mais, nem para menos, nem o custo).
    await recusado(sql`UPDATE estoque_item SET quantidade = quantidade + 5000 WHERE id = ${item}`.execute(worker), SO_PELA_BAIXA);
    await recusado(sql`UPDATE estoque_item SET valor_centavos = 0 WHERE id = ${item}`.execute(worker), SO_PELA_BAIXA);
    // Um item novo já com estoque: recusado.
    await recusado(sql`INSERT INTO estoque_item (ingrediente_id, quantidade, valor_centavos) VALUES (NULL, 5000, 100)`.execute(worker), SO_PELA_BAIXA);
    // O saldo mexido sozinho (sem linha): recusado no fim da transação.
    await expect(sql`UPDATE estoque_saldo SET quantidade = quantidade + 5000 WHERE item_id = ${item}`.execute(worker)).rejects.toThrow(NO_FIM);
    // Uma linha (entrada de estoque) numa baixa que não é desta transação: recusada na hora.
    const lote = (await sql<{ id: number; area: string }>`SELECT lote_id AS id, area FROM estoque_saldo WHERE item_id = ${item} LIMIT 1`.execute(db)).rows[0]!;
    const velho = (await sql<{ id: string }>`SELECT id::text FROM estoque_movimento WHERE tipo = 'entrada' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.id;
    for (const q of [5000, -1])
      await recusado(
        sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica)
          VALUES (${velho}::bigint, ${item}, ${lote.id}, ${lote.area}, 'em_uso', false, ${q}, false)`.execute(worker),
        SO_PELA_BAIXA,
      );
    expect((await sql<{ q: string }>`SELECT quantidade::text AS q FROM estoque_item WHERE id = ${item}`.execute(db)).rows[0]!.q).toMatch(/^1000(\.0+)?$/);
  });
});

describe("4b. o estoque pela diferença desta transação (Segurança S11d, migração 0244)", () => {
  const NO_FIM = /só fecha a transação com o saldo igual às linhas e o total do item igual aos saldos/;
  async function itemComSaldo(nome: string) {
    const ing = (await salvarIngrediente(db, gerente, { nome: `${nome} S11d ${s}`, unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: ing, quantidade: "1000", local: "em_uso", valorCentavos: 3_000 }] });
    const e = (await sql<{ id: number; q: string; v: string }>`SELECT id, quantidade::text AS q, valor_centavos::text AS v FROM estoque_item WHERE ingrediente_id = ${ing}`.execute(db)).rows[0]!;
    const lote = (await sql<{ id: number; area: string }>`SELECT lote_id AS id, area FROM estoque_saldo WHERE item_id = ${e.id} LIMIT 1`.execute(db)).rows[0]!;
    return { item: e.id, q: e.q, v: e.v, lote: lote.id, area: lote.area };
  }
  const movimento = async (trx: Banco, pedidoId: number) =>
    (await sql<{ id: string }>`INSERT INTO estoque_movimento (tipo, autor_id, motivo, origem_tipo, origem_id) VALUES ('consumo', ${tecnico}, 'venda', 'pedido', ${String(pedidoId)}) RETURNING id::text`.execute(trx)).rows[0]!.id;

  it("a baixa certa (saldo, linha, item do movimento e total) passa a conferência do fim; o worker não lê as anotações", async () => {
    const x = await itemComSaldo("Certa");
    const pedidoId = await pedidoDoCaixa();
    // A conferência do fim roda já (SET CONSTRAINTS ALL IMMEDIATE) e a transação volta: o estoque dos outros arquivos fica igual
    // (a baixa de verdade também acerta a reposição, que este teste não faz).
    const sobra = await worker
      .transaction()
      .execute(async (trx) => {
      const mov = await movimento(trx, pedidoId);
      await sql`UPDATE estoque_saldo SET quantidade = quantidade - 10 WHERE lote_id = ${x.lote} AND area = ${x.area} AND local = 'em_uso' AND NOT bloqueado`.execute(trx);
      await sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica)
        VALUES (${mov}::bigint, ${x.item}, ${x.lote}, ${x.area}, 'em_uso', false, -10, false)`.execute(trx);
      await sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois)
        VALUES (${mov}::bigint, ${x.item}, -10, 0, ${x.q}::numeric - 10, ${x.v}::bigint)`.execute(trx);
      await sql`UPDATE estoque_item SET quantidade = quantidade - 10 WHERE id = ${x.item}`.execute(trx);
        // Se alguma conta não fechasse, o erro sairia aqui (e não o "volta").
        await sql`SET CONSTRAINTS ALL IMMEDIATE`.execute(trx);
        throw Object.assign(new Error("volta"), { passou: true });
      })
      .catch((e: Error & { passou?: boolean }) => {
        if (!e.passou) throw e;
        return e.passou;
      });
    expect(sobra).toBe(true);
    // O worker nem lê as anotações (só os gatilhos gravam e leem).
    await expect(sql`SELECT count(*) FROM estoque_diferenca`.execute(worker)).rejects.toThrow(/permission denied/);
  });

  it("L1: o movimento e o item do movimento com -10, sem linha e sem mudar o total: recusado no fim", async () => {
    const x = await itemComSaldo("Sem linha");
    const pedidoId = await pedidoDoCaixa();
    await expect(
      worker.transaction().execute(async (trx) => {
        const mov = await movimento(trx, pedidoId);
        await sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois)
          VALUES (${mov}::bigint, ${x.item}, -10, 0, ${x.q}::numeric - 10, ${x.v}::bigint)`.execute(trx);
      }),
    ).rejects.toThrow(/estoque_movimento_item recusado/);
    // E com o total do item mudado junto, sem saldo nem linha: o total não fecha com os saldos.
    await expect(
      worker.transaction().execute(async (trx) => {
        const mov = await movimento(trx, pedidoId);
        await sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois)
          VALUES (${mov}::bigint, ${x.item}, -10, 0, ${x.q}::numeric - 10, ${x.v}::bigint)`.execute(trx);
        await sql`UPDATE estoque_item SET quantidade = quantidade - 10 WHERE id = ${x.item}`.execute(trx);
      }),
    ).rejects.toThrow(NO_FIM);
    // O total do item mudado em outra quantia que a do item do movimento desta transação: recusado na hora (pela anotação do
    // item do movimento, sem procurar no histórico do item).
    await expect(
      worker.transaction().execute(async (trx) => {
        const mov = await movimento(trx, pedidoId);
        await sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois)
          VALUES (${mov}::bigint, ${x.item}, -10, 0, ${x.q}::numeric - 10, ${x.v}::bigint)`.execute(trx);
        await sql`UPDATE estoque_item SET quantidade = quantidade - 500 WHERE id = ${x.item}`.execute(trx);
      }),
    ).rejects.toThrow(/só mexe no estoque pela baixa do pedido desta transação \(estoque_item recusado\)/);
    expect((await sql<{ q: string }>`SELECT quantidade::text AS q FROM estoque_item WHERE id = ${x.item}`.execute(db)).rows[0]!.q).toBe(x.q);
  });

  it("o saldo mexido além da linha (a linha certa e o saldo a mais): recusado no fim", async () => {
    const x = await itemComSaldo("A mais");
    const pedidoId = await pedidoDoCaixa();
    await expect(
      worker.transaction().execute(async (trx) => {
        const mov = await movimento(trx, pedidoId);
        await sql`UPDATE estoque_saldo SET quantidade = quantidade + 500 WHERE lote_id = ${x.lote} AND area = ${x.area} AND local = 'em_uso' AND NOT bloqueado`.execute(trx);
        await sql`INSERT INTO estoque_movimento_linha (movimento_id, item_id, lote_id, area, local, bloqueado, quantidade, automatica)
          VALUES (${mov}::bigint, ${x.item}, ${x.lote}, ${x.area}, 'em_uso', false, -10, false)`.execute(trx);
        await sql`INSERT INTO estoque_movimento_item (movimento_id, item_id, quantidade, valor_centavos, quantidade_depois, valor_depois)
          VALUES (${mov}::bigint, ${x.item}, -10, 0, ${x.q}::numeric + 490, ${x.v}::bigint)`.execute(trx);
      }),
    ).rejects.toThrow(NO_FIM);
  });

  it("L2: o xid8 do xmin na volta do contador (2^32): a mesma volta, a anterior, o ponto de volta e antes da primeira", async () => {
    const V = 4294967296n;
    const conta = async (xmin: bigint, atual: bigint) =>
      (await sql<{ r: string | null }>`SELECT worker_xid8_do_xmin(${String(xmin)}::xid, ${String(atual)}::xid8)::text AS r`.execute(db)).rows[0]!.r;
    expect(await conta(5n, 3n * V + 10n)).toBe(String(3n * V + 5n));
    expect(await conta(10n, 3n * V + 10n)).toBe(String(3n * V + 10n));
    // Logo depois da volta: o xmin grande é da volta anterior (antes, dava um número maior que o atual).
    expect(await conta(V - 5n, 3n * V + 10n)).toBe(String(2n * V + V - 5n));
    // O ponto de volta (SAVEPOINT) da própria transação: um pouco maior que o atual, na mesma volta.
    expect(await conta(12n, 3n * V + 10n)).toBe(String(3n * V + 12n));
    expect(await conta(3n, 3n * V + V - 2n)).toBe(String(4n * V + 3n));
    // Na primeira volta, um xmin da "volta anterior" não é de transação nenhuma.
    expect(await conta(V - 5n, 100n)).toBeNull();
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
