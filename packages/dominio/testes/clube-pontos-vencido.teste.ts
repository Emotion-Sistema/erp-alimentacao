/**
 * O lote vencido na loja (pendência do PR 393; migração 0178): `saldoParaTrocar` (loja online e Clube da mesa) usa a função
 * do banco `clube_pontos_algum_vencido` (migração 0095), que o papel `erp_loja` executa desde a 0178; o domínio não tem mais
 * cópia do SQL (a `algumLoteVencido` saiu). Aqui, no papel da loja, com as MESMAS permissões que a implantação aplica
 * (permissoesDaLoja), em cenários montados direto no extrato (gatilhos desligados, numa transação desfeita no fim: nada fica
 * no banco): com pontos vencidos e sem. E sem o EXECUTE, a loja falha (prova de que ela usa a função do banco). Só dados
 * fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { saldoParaTrocar } from "../src/clube-pontos";
import { bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let loja: Banco;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  // Cria o papel da loja (se faltar) e aplica as permissões dela, como a implantação.
  loja = await bancoDaLoja(db);
});
afterAll(async () => {
  await loja.destroy();
  await db.destroy();
});

class Desfazer extends Error {}
const negado = /permission denied|permissão negada/;

/** Os cenários, gravados como dono e sem gatilhos (só nesta transação): o nome de cada um e a conta. */
async function montarCenarios(trx: Banco): Promise<Record<string, number>> {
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
        VALUES (${ped}, ${`vencido-loja-${c}-${++pedidos}`}, ${c}, 'retirada', 1000, 0, 0, 1000) RETURNING id`.execute(trx)
    ).rows[0]!.id;
  };
  const presente = async (c: number, ref: string, expira: string) =>
    sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, por)
      VALUES (${c}, 'presente', 10, clock_timestamp() + ${expira}::interval, 'sentimos_falta', ${ref}, ${autor})`.execute(trx);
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
  // Lotes que ainda não venceram (presente de 10 e ganho de 20).
  const futuro = await conta();
  await presente(futuro, "membro:1", "30 days");
  await ganho(futuro, "1 day");
  cenarios["sem lote vencido"] = futuro;
  // Um presente vencido (10) e outro de pé (10).
  const vencido = await conta();
  await presente(vencido, "membro:1", "-1 day");
  await presente(vencido, "membro:2", "10 days");
  cenarios["com lote vencido"] = vencido;
  // Um ganho vencido (20), sem estorno.
  const ganhoVencido = await conta();
  await ganho(ganhoVencido, "-2 days");
  cenarios["com ganho vencido"] = ganhoVencido;
  // O único lote vencido foi estornado (o pedido foi cancelado): não conta; sobra o presente de pé (10).
  const estornado = await conta();
  const g = await ganho(estornado, "-1 day");
  await estorno(estornado, g.id, g.lp);
  await presente(estornado, "membro:1", "5 days");
  cenarios["com lote estornado"] = estornado;
  // Um vencido estornado e outro vencido de pé (10): conta.
  const misto = await conta();
  const g2 = await ganho(misto, "-3 days");
  await estorno(misto, g2.id, g2.lp);
  await presente(misto, "membro:1", "-1 hour");
  cenarios["estornado e outro vencido"] = misto;
  return cenarios;
}

describe("o lote vencido na loja: a função do banco, sem cópia do SQL", () => {
  it("a conexão da loja executa a função do banco", async () => {
    expect((await sql<{ v: boolean }>`SELECT clube_pontos_algum_vencido(0) AS v`.execute(loja)).rows[0]!.v).toBe(false);
  });

  it("no papel da loja, com pontos vencidos e sem: a função diz se há lote vencido e o saldo para trocar desconta só o vencido", async () => {
    const vistos: Record<string, { vencido: boolean; saldo: number }> = {};
    await expect(
      db.transaction().execute(async (trx) => {
        const cenarios = await montarCenarios(trx);
        // Daqui em diante, como a loja (as permissões que a implantação aplica).
        await sql`SET LOCAL ROLE erp_loja`.execute(trx);
        expect((await sql<{ u: string }>`SELECT current_user AS u`.execute(trx)).rows[0]!.u).toBe("erp_loja");
        for (const [nome, c] of Object.entries(cenarios)) {
          const v = (await sql<{ v: boolean }>`SELECT clube_pontos_algum_vencido(${c}) AS v`.execute(trx)).rows[0]!.v;
          vistos[nome] = { vencido: v, saldo: await saldoParaTrocar(trx, c) };
        }
        throw new Desfazer();
      }),
    ).rejects.toBeInstanceOf(Desfazer);

    expect(vistos).toEqual({
      "sem movimento": { vencido: false, saldo: 0 },
      "sem lote vencido": { vencido: false, saldo: 30 },
      "com lote vencido": { vencido: true, saldo: 10 },
      "com ganho vencido": { vencido: true, saldo: 0 },
      "com lote estornado": { vencido: false, saldo: 10 },
      "estornado e outro vencido": { vencido: true, saldo: 0 },
    });
  });

  it("sem o EXECUTE na função, a loja falha ao calcular o saldo para trocar (ela usa a função do banco)", async () => {
    let erro: unknown = null;
    await expect(
      db.transaction().execute(async (trx) => {
        const cenarios = await montarCenarios(trx);
        // Tira a permissão só nesta transação (desfeita no fim): o mesmo que a volta da 0178.
        await sql`REVOKE EXECUTE ON FUNCTION clube_pontos_algum_vencido(integer) FROM erp_loja`.execute(trx);
        await sql`SET LOCAL ROLE erp_loja`.execute(trx);
        try {
          await saldoParaTrocar(trx, cenarios["com lote vencido"]!);
        } catch (e) {
          erro = e;
        }
        throw new Desfazer();
      }),
    ).rejects.toBeInstanceOf(Desfazer);
    expect(String((erro as Error | null)?.message ?? "")).toMatch(negado);
  });
});
