/**
 * Dados fictícios dos testes de tela dos Valores a receber (E30 PR 12, decisão 0079).
 * - `vendas`: três cartões do totem e dois da loja online, pagos pelo provedor num dia de 100 dias atrás (gravados direto no
 *   banco de teste com os gatilhos desligados, como em `financeiro-dados.ts`; o caminho de verdade está nos testes do domínio),
 *   a volta do worker que lança esse dia no financeiro e a que grava os valores a receber (sem taxa ainda: "taxa não cadastrada").
 * - `worker`: só a volta do worker dos valores a receber (nos testes de tela não há worker rodando), para a taxa cadastrada pela
 *   tela ser aplicada.
 * Só valores e taxas fictícios. Escreve o resultado em JSON na última linha.
 * Uso: DATABASE_URL=<banco de teste> pnpm exec tsx apps/gestao/testes-tela/a-receber-dados.ts vendas|worker
 */
import { randomUUID } from "node:crypto";
import { criarBanco, sql } from "@erp/banco";
import { entrar, lancarPagamentosSemCaixa, lancarValoresAReceber, SENHA_DE_TESTE } from "@erp/dominio";

const url = process.env.DATABASE_URL ?? "";
if (!/_teste$/.test(url)) throw new Error("Só num banco de teste (nome terminado em _teste).");
const db = criarBanco(url, 2);
const modo = process.argv[2];

try {
  if (modo === "worker") {
    // Até nada mais faltar (o worker anda de 100 em 100 lançamentos).
    let r = await lancarValoresAReceber(db);
    for (let i = 0; i < 10 && r.criados + r.recalculados > 0; i++) r = await lancarValoresAReceber(db);
    console.log(JSON.stringify(r));
  } else if (modo === "vendas") {
    const gerente = (await entrar(db, { login: "gerente", senha: SENHA_DE_TESTE }, { ip: "127.0.0.1", agente: "teste" })).ator;
    const unidade = gerente.unidadeId!;
    const dia = (await sql<{ d: string }>`SELECT to_char((now() AT TIME ZONE fuso_horario)::date - 100, 'YYYY-MM-DD') AS d FROM unidade WHERE id = ${unidade}`.execute(db)).rows[0]!.d;
    const vendas: [ "totem" | "online", number][] = [
      ["totem", 4000],
      ["totem", 2550],
      ["totem", 1999],
      ["online", 3100],
      ["online", 1250],
    ];
    for (const [ponto, valor] of vendas)
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        const em = (await sql<{ t: Date }>`SELECT (${dia}::date + time '12:00') AT TIME ZONE u.fuso_horario AS t FROM unidade u WHERE u.id = ${unidade}`.execute(trx)).rows[0]!.t;
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${unidade}, 'retirada', ${ponto === "online" ? "delivery" : "loja"}, ${gerente.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const o = (
          await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
            VALUES (${p}, ${`tela-receber-${randomUUID()}`}, 'retirada', ${valor}, 0, 0, ${valor}, ${ponto}, ${ponto === "totem" ? 1 : null}) RETURNING id`.execute(trx)
        ).rows[0]!.id;
        const lp = (
          await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, id_pagamento, valor_pago_centavos, pago_em, encerrado_em, motivo)
            VALUES (${o}, ${ponto === "totem" ? "cartao_presencial" : "cartao"}, 'simulador', ${valor}, 'pago', ${`TELAREC${o}X${randomUUID().slice(0, 8)}`.replace(/-/g, "")},
              ${`TELAREC${o}P${randomUUID().slice(0, 8)}`.replace(/-/g, "")}, ${valor}, ${em}, ${em}, 'pago') RETURNING id`.execute(trx)
        ).rows[0]!.id;
        await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id, em)
          VALUES (${p}, NULL, 'credito', ${valor}, ${`loja-pagamento-tela-receber-${lp}`}, NULL, ${lp}, ${em})`.execute(trx);
      });
    await lancarPagamentosSemCaixa(db);
    let r = await lancarValoresAReceber(db);
    for (let i = 0; i < 10 && r.criados + r.recalculados > 0; i++) r = await lancarValoresAReceber(db);
    const soma = (ponto: string) => vendas.filter((v) => v[0] === ponto).reduce((t, v) => t + v[1], 0);
    console.log(JSON.stringify({ dia, totem: { quantidade: 3, brutoCentavos: soma("totem"), valores: vendas.filter((v) => v[0] === "totem").map((v) => v[1]) }, online: { quantidade: 2, brutoCentavos: soma("online") } }));
  } else throw new Error("Use: vendas | worker");
} finally {
  await db.destroy();
}
