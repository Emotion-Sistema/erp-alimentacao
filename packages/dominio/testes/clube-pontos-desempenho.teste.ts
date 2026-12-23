/**
 * Desempenho da conta dos lotes do Clube (revisão 2 do PR 385, item B), contra PostgreSQL real. Uma conta com um extrato
 * grande e realista: LOTES_NA_CONTA lotes e mais um (2000: uma pessoa que pede todo dia por mais de 5 anos, ou que ganha muitos
 * presentes), uma troca a cada 4 lotes e uma troca desfeita a cada 20. A conta inteira é refeita a cada leitura do saldo
 * para trocar, a cada troca e a cada vencimento gravado.
 *
 * Medido nesta máquina (23/12/2026, a mesma montagem, a melhor de 3):
 *   - antes (a conta que procurava o lote de cada parte entre todos): 1100 lotes 89 ms; 2000 lotes 293 ms; 5000 lotes
 *     1556 ms por leitura; um vencimento gravado (procura, grava e confere) 98 ms, 259 ms e 1764 ms;
 *   - depois (lotes pela ordem de uso, a dívida numa fila com o total): 1100 lotes 12 ms; 2000 lotes 18 ms; 5000 lotes
 *     43 ms por leitura; um vencimento gravado 22 ms, 34 ms e 92 ms.
 * Os limites abaixo são cerca de 8 e 6 vezes o medido depois (folga para a máquina do CI, mais lenta), e ficam abaixo do
 * medido antes: a volta da conta que cresce mais rápido que o extrato falha aqui; uma janela de máquina lenta, não
 * (mediana de 5 medidas, até 3 rodadas com 2 s de pausa, fica a melhor, como no teste de desempenho da sangria cega).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { bancoDeTeste, prepararDados } from "./apoio";

const N = Number(process.env.LOTES_NA_CONTA ?? 2000);
const LIMITE = { lerMs: 150, vencerMs: 200 };
const NOME_DA_LOJA = `Loja do teste de desempenho do Clube ${process.pid}-${Date.now()}`;
let db: Banco;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
});
afterAll(async () => {
  await db.destroy();
});

const mediana = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
async function medir(fn: () => Promise<unknown>, limite: number, vezes = 5): Promise<number> {
  let melhor = Number.POSITIVE_INFINITY;
  for (let rodada = 0; rodada < 3 && melhor >= limite; rodada++) {
    if (rodada > 0) await new Promise((ok) => setTimeout(ok, 2000));
    const t: number[] = [];
    for (let i = 0; i < vezes; i++) {
      const t0 = performance.now();
      await fn();
      t.push(performance.now() - t0);
    }
    melhor = Math.min(melhor, mediana(t));
  }
  return melhor;
}

/**
 * Só no banco de teste, pelo superusuário, com os gatilhos desligados nesta transação: o extrato montado direto (presentes
 * de 10 pontos com validades espalhadas, trocas de 25 em pedidos online fictícios, trocas desfeitas). A conta dos lotes não
 * depende de quem gravou.
 */
async function contaGrande(n: number): Promise<number> {
  return db.transaction().execute(async (trx) => {
    // Uma loja só deste arquivo (com os gatilhos ligados): os pedidos fictícios não ocupam a faixa da cozinha da loja
    // online nem aparecem para os outros testes, que rodam no mesmo banco ao mesmo tempo.
    const loja = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${NOME_DA_LOJA} FROM unidade ORDER BY id LIMIT 1 RETURNING id`.execute(trx)).rows[0]!.id;
    await sql`SELECT set_config('teste.loja', ${String(loja)}, true)`.execute(trx);
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`SELECT set_config('teste.lotes', ${String(n)}, true)`.execute(trx);
    await sql`DO $$
      DECLARE
        c int; autor int; un int; i int; ped int; lp int; ultimo int := NULL; n int := current_setting('teste.lotes')::int;
      BEGIN
        INSERT INTO cliente_conta DEFAULT VALUES RETURNING id INTO c;
        SELECT id INTO autor FROM usuario WHERE login = 'sistema.loja_online';
        un := current_setting('teste.loja')::int;
        FOR i IN 1 .. n LOOP
          INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, em, por)
          VALUES (c, 'presente', 10, now() + make_interval(days => 1 + (i * 37) % 300), 'sentimos_falta', 'membro:' || i,
                  now() - make_interval(mins => n - i), autor);
          IF i % 4 = 0 THEN
            INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (un, 'retirada', 'delivery', 'Teste de desempenho', autor)
            RETURNING id INTO ped;
            INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
            VALUES (ped, 'desempenho-clube-' || c || '-' || i, c, 'retirada', 1000, 0, 0, 1000) RETURNING id INTO lp;
            INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, em, por)
            VALUES (c, 'resgate', -25, lp, now() - make_interval(mins => n - i), autor);
            IF i % 20 = 0 AND ultimo IS NOT NULL THEN
              INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, em, por)
              VALUES (c, 'resgate_desfeito', 25, ultimo, now() - make_interval(mins => n - i), autor);
            END IF;
            ultimo := lp;
          END IF;
        END LOOP;
        -- Um último presente, depois da última troca: o que vence no teste (sem uso depois dele, a conta dos outros não muda).
        INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, em, por)
        VALUES (c, 'presente', 10, now() + interval '300 days', 'sentimos_falta', 'membro:0', now(), autor);
        PERFORM set_config('teste.conta', c::text, true);
      END $$`.execute(trx);
    return Number((await sql<{ c: string }>`SELECT current_setting('teste.conta') AS c`.execute(trx)).rows[0]!.c);
  });
}

describe(`a conta dos lotes com ${N} lotes (revisão 2 do PR 385, item B)`, () => {
  it("ler os lotes e gravar um vencimento ficam dentro do limite; a conta continua certa", async () => {
    const conta = await contaGrande(N);
    const trocas = Math.floor(N / 4);
    const desfeitas = Math.floor(N / 20);
    const saldo = 10 * (N + 1) - 25 * trocas + 25 * desfeitas;
    const lotes = (await sql<{ n: number; s: number }>`SELECT count(*)::int AS n, sum(restante)::int AS s FROM clube_pontos_lotes(${conta})`.execute(db)).rows[0]!;
    expect(lotes).toEqual({ n: N + 1, s: saldo });
    expect((await sql<{ s: number }>`SELECT clube_pontos_saldo(${conta}) AS s`.execute(db)).rows[0]!.s).toBe(saldo);

    const lerMs = await medir(() => sql`SELECT count(*) FROM clube_pontos_lotes(${conta})`.execute(db), LIMITE.lerMs);
    // O último presente vence agora: procurar, gravar e conferir o vencimento (desfeito no fim, nada fica).
    const vencerMs = await medir(
      () =>
        db
          .transaction()
          .execute(async (trx) => {
            await sql`SET LOCAL session_replication_role = replica`.execute(trx);
            await sql`UPDATE clube_ponto_movimento SET expira_em = clock_timestamp() WHERE conta_id = ${conta} AND presente_ref = 'membro:0'`.execute(trx);
            await sql`SET LOCAL session_replication_role = origin`.execute(trx);
            const v = (await sql<{ v: number }>`SELECT clube_pontos_vencer(${conta}) AS v`.execute(trx)).rows[0]!.v;
            expect(v).toBe(10);
            throw new Error("desfazer");
          })
          .catch((e: Error) => {
            if (e.message !== "desfazer") throw e;
          }),
      LIMITE.vencerMs,
    );
    console.log(`Clube, ${N} lotes: ler ${lerMs.toFixed(1)} ms; gravar um vencimento ${vencerMs.toFixed(1)} ms`);
    expect(lerMs).toBeLessThan(LIMITE.lerMs);
    expect(vencerMs).toBeLessThan(LIMITE.vencerMs);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_ponto_movimento WHERE conta_id = ${conta} AND tipo = 'vencimento'`.execute(db)).rows[0]!.n).toBe(0);
  }, 120_000);
});
