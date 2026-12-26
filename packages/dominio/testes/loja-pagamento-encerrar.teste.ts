/**
 * O worker encerrando no meio da conferência dos pagamentos online: o pagamento em andamento termina, os outros nem começam,
 * e a próxima volta os trata. Banco só deste teste, com as linhas gravadas direto; o banco de Pix é de mentira.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { conferirPagamentosOnline, conferirPagamentosPedidos, type ProvedorPix } from "../src/index";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

it("para entre um pagamento e outro, na conferência normal e na pedida pela loja; nada se perde", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "encerraonline", async (banco) => {
    await banco.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      for (const id of [900001, 900002, 900003]) {
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${id}, 1, 'retirada', 'delivery', 1)`.execute(trx);
        await sql`INSERT INTO loja_pedido (id, pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
          OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, ${`chave-${id}`}, 'retirada', 1000, 0, 0, 1000)`.execute(trx);
        await sql`INSERT INTO loja_pagamento (id, loja_pedido_id, forma, provedor, valor_centavos, estado, txid, copia_e_cola, criado_em, expira_em, conferir_pedido_em)
          OVERRIDING SYSTEM VALUE VALUES (${id}, ${id}, 'pix', 'banco_de_teste', 1000, 'aguardando', ${`TX${id}`}, 'copia-e-cola', now() - interval '2 hours', now() - interval '1 hour', now())`.execute(trx);
      }
    });
    const consultas: string[] = [];
    const pix = { nome: "banco_de_teste", consultarCobranca: async (txid: string) => (consultas.push(txid), { situacao: "expirada" as const }) } as unknown as ProvedorPix;
    const encerrarDepoisDe = (n: number) => () => consultas.length >= n;
    const outraVez = () => sql`UPDATE loja_pagamento SET conferida_em = NULL WHERE estado = 'aguardando'`.execute(banco);
    const abertos = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pagamento WHERE estado = 'aguardando'`.execute(banco)).rows[0]!.n;

    expect(await conferirPagamentosPedidos(banco, pix, { parar: encerrarDepoisDe(1) })).toMatchObject({ conferidas: 1, falhas: 0 });
    expect(consultas).toHaveLength(1);
    await outraVez();
    consultas.length = 0;
    expect(await conferirPagamentosOnline(banco, pix, { parar: encerrarDepoisDe(1) })).toMatchObject({ expirados: 1, falhas: 0 });
    expect([consultas.length, await abertos()]).toEqual([1, 2]);
    // A volta seguinte trata os que faltaram, uma vez cada.
    expect(await conferirPagamentosOnline(banco, pix)).toMatchObject({ expirados: 2, falhas: 0 });
    expect([new Set(consultas).size, consultas.length, await abertos()]).toEqual([3, 3, 0]);
  }));
