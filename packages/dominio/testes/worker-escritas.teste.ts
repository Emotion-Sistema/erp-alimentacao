/**
 * Segurança S11b (pontos da revisão do PR 796), 31/12/2026, migração 0238. Contra PostgreSQL real, com o LOGIN do worker
 * (`erp_worker`, sem SET ROLE: `loginDoWorker`) e só dados fictícios. Regra crítica de PERMISSÃO (e de dinheiro).
 *   - a regra invertida nas tabelas (L3): o worker grava só onde ESCRITAS_DO_WORKER diz, operação por operação (e coluna por
 *     coluna quando é por coluna); uma tabela nova nasce sem escrita para ele, também depois da reaplicação das permissões;
 *   - os ataques do revisor, recusados:
 *     - zerar o contador de tentativas de login (só os de mais de 2 dias saem, e só pela limpeza);
 *     - criar um link com segredo próprio para qualquer pedido;
 *     - incluir ou reativar alguém num convênio;
 *     - criar uma prévia do site;
 *     - gravar no caixa, no financeiro, no pagamento, na fatura do convênio e na devolução sem passar pelas tarefas dele;
 *     - confirmar uma devolução em nome de outra pessoa (`loja_estorno_confirmar` com qualquer `p_por`);
 *   - as tarefas de verdade continuam (a limpeza curta da loja).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { ESCRITAS_DO_WORKER, IDENTIDADE_SEM_ESCRITA_DO_WORKER, PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirCaixa,
  abrirPedido,
  conferirCobrancasPix,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  enviarRodada,
  gerarCobrancaPix,
  lancarItem,
  limparDadosCurtosDaLoja,
  ProvedorPixSimulado,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  SENHA_DE_TESTE,
  situacaoDoCaixa,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, loginDoWorker, prepararDados, TODA_A_FILA } from "./apoio";

let db: Banco;
let worker: Banco;
const negado = /permission denied|permissão negada/;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  worker = await loginDoWorker(db);
}, 120_000);
afterAll(async () => {
  await worker?.destroy();
  await db?.destroy();
});

/** Onde o worker grava, no formato da lista (o mesmo do ensaio da homologação). */
const escritasDoWorker = async (b: Banco = db) =>
  (
    await sql<{ e: string }>`
      SELECT t || ':' || string_agg(ops, ' ' ORDER BY p) AS e FROM (
        SELECT c.relname AS t, p, CASE WHEN has_table_privilege('erp_worker', c.oid, p) THEN p
          ELSE p || '(' || (SELECT string_agg(a.attname, ',' ORDER BY a.attname) FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0
            AND NOT a.attisdropped AND has_column_privilege('erp_worker', c.oid, a.attnum, p)) || ')' END AS ops
        FROM pg_class c CROSS JOIN unnest(ARRAY['DELETE', 'INSERT', 'UPDATE']) p
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
          AND (has_table_privilege('erp_worker', c.oid, p) OR (p <> 'DELETE' AND has_any_column_privilege('erp_worker', c.oid, p)))) x
      GROUP BY t ORDER BY t`.execute(b)
  ).rows.map((x) => x.e);

/** As colunas da tabela em que o worker NÃO tem a operação (todas, quando não tem nenhuma). */
const colunasSem = async (tabela: string, op: "INSERT" | "UPDATE") =>
  (
    await sql<{ c: string }>`SELECT a.attname AS c FROM pg_attribute a WHERE a.attrelid = ${`public.${tabela}`}::regclass AND a.attnum > 0
      AND NOT a.attisdropped AND a.attidentity <> 'a' AND a.attgenerated = '' AND NOT has_column_privilege('erp_worker', a.attrelid, a.attnum, ${op})
      ORDER BY a.attnum`.execute(db)
  ).rows.map((x) => x.c);
/** A escrita do worker, com o login dele, sem mexer em linha nenhuma (WHERE false): a permissão é conferida do mesmo jeito. */
async function tentar(tabela: string, op: "INSERT" | "UPDATE" | "DELETE") {
  const t = sql.table(tabela);
  if (op === "DELETE") return sql`DELETE FROM ${t} WHERE false`.execute(worker);
  const c = (await colunasSem(tabela, op))[0];
  if (!c) throw new Error(`o worker tem ${op} em todas as colunas de ${tabela}`);
  const col = sql.ref(c);
  // Sem ler coluna nenhuma (o worker não lê algumas): a recusa é a da escrita.
  if (op === "UPDATE") return sql`UPDATE ${t} SET ${col} = DEFAULT WHERE false`.execute(worker);
  return sql`INSERT INTO ${t} (${col}) SELECT NULL WHERE false`.execute(worker);
}

describe("a regra invertida nas tabelas (L3)", () => {
  it("o worker grava exatamente onde a lista diz (e a lista só tem tabelas que existem, sem repetir)", async () => {
    const lista = [...ESCRITAS_DO_WORKER].sort();
    expect(new Set(lista.map((e) => e.split(":")[0])).size).toBe(lista.length);
    expect(await escritasDoWorker()).toEqual(lista);
    const existem = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_class WHERE relnamespace = 'public'::regnamespace
      AND relname = ANY(${lista.map((e) => e.split(":")[0])}::text[])`.execute(db)).rows[0]!.n;
    expect(existem).toBe(lista.length);
    // Identidade e sessão: só as 3 escritas das tarefas dele (S11a).
    expect(lista.filter((e) => IDENTIDADE_SEM_ESCRITA_DO_WORKER.includes(e.split(":")[0]!))).toEqual([
      "caixa_sessao:UPDATE(id)",
      "cliente_codigo:DELETE",
      "loja_codigo_funcionario:UPDATE(encerrado_em,encerramento)",
      "mesa_sessao_evento:INSERT(por,sessao_id,tipo)",
    ]);
  });

  it("com o login do worker, toda escrita fora da lista é recusada (todas as tabelas, cada operação)", { timeout: 120_000 }, async () => {
    const permitido = new Map(ESCRITAS_DO_WORKER.map((e) => [e.split(":")[0]!, e.split(":")[1]!.split(" ")]));
    const tabelas = (await sql<{ t: string }>`SELECT relname AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' ORDER BY 1`.execute(db)).rows.map((x) => x.t);
    let tentadas = 0;
    for (const tabela of tabelas)
      for (const op of ["INSERT", "UPDATE", "DELETE"] as const) {
        const ops = permitido.get(tabela) ?? [];
        if (ops.includes(op)) continue;
        // Por coluna, em todas as que se gravam (fora a identidade e as geradas): não há o que tentar.
        if (op !== "DELETE" && (await colunasSem(tabela, op)).length === 0) continue;
        await expect(tentar(tabela, op), `${tabela} ${op}`).rejects.toThrow(negado);
        tentadas++;
      }
    expect(tentadas).toBeGreaterThan(900);
  });

  it("uma tabela nova nasce sem escrita para o worker, antes e depois da reaplicação das permissões", async () => {
    await sql`CREATE TABLE s11b_teste_nova (id integer PRIMARY KEY, valor_centavos integer NOT NULL)`.execute(db);
    try {
      const pode = async () =>
        (await sql<{ i: boolean; u: boolean; d: boolean; s: boolean }>`SELECT has_table_privilege('erp_worker', 's11b_teste_nova', 'INSERT') AS i,
          has_table_privilege('erp_worker', 's11b_teste_nova', 'UPDATE') AS u, has_table_privilege('erp_worker', 's11b_teste_nova', 'DELETE') AS d,
          has_table_privilege('erp_worker', 's11b_teste_nova', 'SELECT') AS s`.execute(db)).rows[0];
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
      // Lê (como todas as tabelas), mas não grava.
      expect(await pode()).toEqual({ i: false, u: false, d: false, s: true });
      await expect(sql`INSERT INTO s11b_teste_nova VALUES (1, 100)`.execute(worker)).rejects.toThrow(negado);
    } finally {
      await sql`DROP TABLE s11b_teste_nova`.execute(db);
    }
  });
});

describe("os ataques do revisor (identidade e limites)", () => {
  const contador = async (chave: string, janela: string) =>
    sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${chave}, now() - ${janela}::interval, 5)`.execute(db);
  const contagem = async (chave: string) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM limite_tentativa WHERE chave = ${chave}`.execute(db)).rows[0]!.n;

  it("limite_tentativa: o worker não zera nem cria contador; só a limpeza apaga, e só os de mais de 2 dias", async () => {
    const s = randomBytes(6).toString("hex");
    const recente = `s11b:login:${s}`;
    const quaseDois = `s11b:quase:${s}`;
    const velho = `s11b:velho:${s}`;
    await contador(recente, "1 minute");
    await contador(quaseDois, "47 hours");
    await contador(velho, "3 days");
    await expect(sql`UPDATE limite_tentativa SET contagem = 0 WHERE chave = ${recente}`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${`s11b:novo:${s}`}, now(), 1)`.execute(worker)).rejects.toThrow(negado);
    for (const k of [recente, quaseDois])
      await expect(sql`DELETE FROM limite_tentativa WHERE chave = ${k}`.execute(worker)).rejects.toThrow(/só apaga contador de tentativa de mais de 2 dias/);
    expect([await contagem(recente), await contagem(quaseDois), await contagem(velho)]).toEqual([1, 1, 1]);
    expect((await limparDadosCurtosDaLoja(worker)).tentativas).toBeGreaterThanOrEqual(1);
    expect([await contagem(recente), await contagem(quaseDois), await contagem(velho)]).toEqual([1, 1, 0]);
  });

  it("o link do pedido, o convênio e a prévia do site: o worker não grava", async () => {
    for (const [t, ops] of [
      ["loja_pedido_link", ["INSERT", "UPDATE", "DELETE"]],
      ["convenio_pessoa", ["INSERT", "UPDATE", "DELETE"]],
      ["convenio_pessoa_versao", ["INSERT", "UPDATE", "DELETE"]],
      ["site_previa", ["INSERT", "UPDATE", "DELETE"]],
    ] as const)
      for (const op of ops) await expect(tentar(t, op), `${t} ${op}`).rejects.toThrow(negado);
  });
});

describe("o dinheiro: o worker não grava fora das tarefas dele", () => {
  it("caixa, financeiro, pagamento, fatura do convênio e devolução: recusados direto", async () => {
    const dinheiro = (
      await sql<{ t: string }>`SELECT relname AS t FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
        AND relname ~ '^(caixa_|fin_|convenio_fatura|funcionario_conta_quitacao|funcionario_quitacao|pedido_pagamento$|pedido_pagamento_estorno$|loja_estorno$)' ORDER BY 1`.execute(db)
    ).rows.map((x) => x.t);
    expect(dinheiro.length).toBeGreaterThan(50);
    const permitido = new Map(ESCRITAS_DO_WORKER.map((e) => [e.split(":")[0]!, e.split(":")[1]!]));
    for (const t of dinheiro)
      for (const op of ["INSERT", "UPDATE", "DELETE"] as const)
        if (!(permitido.get(t) ?? "").split(" ").includes(op) && (op === "DELETE" || (await colunasSem(t, op)).length > 0))
          await expect(tentar(t, op), `${t} ${op}`).rejects.toThrow(negado);
    // Alguns exemplos que o worker gravava sem usar.
    for (const [t, op] of [
      ["caixa_movimento", "INSERT"],
      ["caixa_fechamento", "UPDATE"],
      ["pedido_pagamento", "UPDATE"],
      ["convenio_fatura", "INSERT"],
      ["loja_estorno", "INSERT"],
      ["funcionario_conta_quitacao", "INSERT"],
    ] as const)
      await expect(tentar(t, op), `${t} ${op}`).rejects.toThrow(negado);
  });

  it("loja_estorno_confirmar pelo worker: só a resposta da tarefa dele, com o autor técnico da loja online", async () => {
    const gerente = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'gerente.geral'`.execute(db)).rows[0]!.id;
    const tecnico = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
    const SO_A_TAREFA = /só confirma a devolução da tarefa dele, com o autor técnico da loja online/;
    for (const [origem, por] of [
      ["pessoa", gerente],
      ["worker", gerente],
      ["aviso", tecnico],
      ["pessoa", tecnico],
    ] as const)
      await expect(sql`SELECT loja_estorno_confirmar(-1, 'X1', 100, 1, ${origem}, ${por})`.execute(worker)).rejects.toThrow(SO_A_TAREFA);
    // A da tarefa passa pela trava e cai na regra de sempre (aqui, a devolução que não existe).
    await expect(sql`SELECT loja_estorno_confirmar(-1, 'X1', 100, 1, 'worker', ${tecnico})`.execute(worker)).rejects.toThrow(/Devolução não encontrada/);
  });
});

describe("o caminho de verdade do worker no dinheiro, com o login dele", () => {
  it("a conferência do Pix do caixa (o pago sem aviso do banco) entra na conta: o worker trava o caixa, sem mudar nada nele", async () => {
    const s = randomUUID().slice(0, 6);
    const SEGREDO_FICTICIO = "segredo-ficticio-so-para-o-teste-do-worker";
    const gerente = await atorDoCargo(db, "gerente_geral");
    const atendente = await atorDoCargo(db, "atendente");
    const login = `s11b.cx.${s}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa S11b ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    const caixa = await atorDoCargo(db, "caixa", login);
    const terminalId = (await criarTerminal(db, gerente, { nome: `S11b ${s}` })).id;
    await abrirCaixa(db, caixa, { terminalId, fundo: {}, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: `s11b-${s}-abrir` });
    const cat = (await salvarCategoria(db, gerente, { nome: `S11b ${s}` })).id;
    const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa S11b ${s}`, area: "cozinha" })).id;
    const prod = (await salvarProduto(db, gerente, { nome: `Prato S11b ${s}`, categoriaId: cat, precoCentavos: 2500, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id;
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prod, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const doDono = new ProvedorPixSimulado(db, { segredo: SEGREDO_FICTICIO, env: { NODE_ENV: "test" } });
    const c = await gerarCobrancaPix(db, caixa, { pedidoId, chave: `s11b-${s}-pix` }, doDono);
    const txid = (await sql<{ txid: string }>`SELECT txid FROM pix_cobranca WHERE id = ${c.id}`.execute(db)).rows[0]!.txid;
    await doDono.pagar(txid);
    // O worker, com o login dele e o provedor ligado na conexão dele (como no apps/worker), confere sem o aviso do banco.
    const doWorker = new ProvedorPixSimulado(worker, { segredo: SEGREDO_FICTICIO, env: { NODE_ENV: "test" } });
    const conf = await conferirCobrancasPix(worker, doWorker, { intervaloSegundos: 0, esperaInicialSegundos: 0, porVolta: TODA_A_FILA });
    expect(conf.falhas).toBe(0);
    const pagos = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_pagamento WHERE pedido_id = ${pedidoId} AND forma = 'pix'`.execute(db)).rows[0]!.n;
    expect(pagos).toBe(1);
    expect((await sql<{ e: string }>`SELECT estado AS e FROM pix_cobranca WHERE id = ${c.id}`.execute(db)).rows[0]!.e).toBe("paga");
    // O worker trava o caixa, mas não muda nada nele: nem a coluna que tem (id), nem as outras, nem apaga.
    const sessaoId = (await sql<{ s: number }>`SELECT sessao_id AS s FROM pix_cobranca WHERE id = ${c.id}`.execute(db)).rows[0]!.s;
    await expect(sql`UPDATE caixa_sessao SET id = DEFAULT WHERE id = ${sessaoId}`.execute(worker)).rejects.toThrow(/só trava o caixa/);
    await expect(tentar("caixa_sessao", "UPDATE")).rejects.toThrow(negado);
    await expect(tentar("caixa_sessao", "DELETE")).rejects.toThrow(negado);
  });
});
