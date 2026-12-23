/**
 * A cópia da checagem de lote vencido (revisão do PR 385, depois da junção): `saldoParaTrocar` (loja) não chama a função
 * do banco `clube_pontos_algum_vencido` (migração 0095), porque o papel `erp_loja` não tem EXECUTE nela; usa a mesma
 * checagem copiada (`algumLoteVencido`). Aqui as duas são comparadas, conta por conta, em cenários montados direto no
 * extrato (gatilhos desligados, numa transação desfeita no fim: nada fica no banco). Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { algumLoteVencido } from "../src/clube-pontos";
import { bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
});
afterAll(async () => {
  await db.destroy();
});

class Desfazer extends Error {}

describe("a cópia da checagem de lote vencido é a mesma da função do banco", () => {
  it("sem lote vencido, com lote vencido, com lote estornado e com os dois: as duas dizem o mesmo", async () => {
    const vistos: Record<string, { copia: boolean; funcao: boolean }> = {};
    await expect(
      db.transaction().execute(async (trx) => {
        // Gatilhos desligados só nesta transação: os cenários vão direto no extrato (vencidos no passado, sem o caminho
        // do pagamento); o ROLLBACK no fim desfaz tudo.
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        const autor = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(trx)).rows[0]!.id;
        const unidade = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(trx)).rows[0]!.id;
        const conta = async () => (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(trx)).rows[0]!.id;
        let pedidos = 0;
        const pedidoDa = async (c: number) => {
          const ped = (
            await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por)
              VALUES (${unidade}, 'retirada', 'delivery', 'Teste do lote vencido', ${autor}) RETURNING id`.execute(trx)
          ).rows[0]!.id;
          return (
            await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
              VALUES (${ped}, ${`vencido-copia-${c}-${++pedidos}`}, ${c}, 'retirada', 1000, 0, 0, 1000) RETURNING id`.execute(trx)
          ).rows[0]!.id;
        };
        const presente = async (c: number, ref: string, expira: string) =>
          (
            await sql<{ id: number }>`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
              VALUES (${c}, 'presente', 10, clock_timestamp() + ${expira}::interval, 'sentimos_falta', ${ref}, ${autor}) RETURNING id`.execute(trx)
          ).rows[0]!.id;
        const ganho = async (c: number, expira: string) => {
          const lp = await pedidoDa(c);
          const id = (
            await sql<{ id: number }>`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, versao_id, expira_em, por)
              VALUES (${c}, 'ganho', 20, ${lp}, (SELECT min(id) FROM clube_regras_versao), clock_timestamp() + ${expira}::interval, ${autor}) RETURNING id`.execute(trx)
          ).rows[0]!.id;
          return { id, lp };
        };
        const estorno = async (c: number, lote: number, lp: number) =>
          sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, lote_id, por) VALUES (${c}, 'estorno', -20, ${lp}, ${lote}, ${autor})`.execute(trx);

        const cenarios: Record<string, number> = {};
        // Conta nova, sem nenhum movimento.
        cenarios["sem movimento"] = await conta();
        // Lotes que ainda não venceram (ganho e presente).
        const futuro = await conta();
        await presente(futuro, "membro:1", "30 days");
        await ganho(futuro, "1 day");
        cenarios["sem lote vencido"] = futuro;
        // Um presente vencido, sem estorno.
        const vencido = await conta();
        await presente(vencido, "membro:1", "-1 day");
        await presente(vencido, "membro:2", "10 days");
        cenarios["com lote vencido"] = vencido;
        // Um ganho vencido, sem estorno.
        const ganhoVencido = await conta();
        await ganho(ganhoVencido, "-2 days");
        cenarios["com ganho vencido"] = ganhoVencido;
        // O único lote vencido foi estornado (o pedido foi cancelado): não conta.
        const estornado = await conta();
        const g = await ganho(estornado, "-1 day");
        await estorno(estornado, g.id, g.lp);
        await presente(estornado, "membro:1", "5 days");
        cenarios["com lote estornado"] = estornado;
        // Um vencido estornado e outro vencido de pé: conta.
        const misto = await conta();
        const g2 = await ganho(misto, "-3 days");
        await estorno(misto, g2.id, g2.lp);
        await presente(misto, "membro:1", "-1 hour");
        cenarios["estornado e outro vencido"] = misto;

        for (const [nome, c] of Object.entries(cenarios)) {
          const r = (
            await sql<{ copia: boolean; funcao: boolean }>`SELECT ${algumLoteVencido(c)} AS copia, clube_pontos_algum_vencido(${c}) AS funcao`.execute(trx)
          ).rows[0]!;
          vistos[nome] = { copia: r.copia, funcao: r.funcao };
        }
        throw new Desfazer();
      }),
    ).rejects.toBeInstanceOf(Desfazer);

    for (const [nome, v] of Object.entries(vistos)) expect(v.copia, nome).toBe(v.funcao);
    // E os cenários dizem o que se espera (se a função mudar de sentido, isto mostra).
    expect(Object.fromEntries(Object.entries(vistos).map(([nome, v]) => [nome, v.funcao]))).toEqual({
      "sem movimento": false,
      "sem lote vencido": false,
      "com lote vencido": true,
      "com ganho vencido": true,
      "com lote estornado": false,
      "estornado e outro vencido": true,
    });
  });
});
