/**
 * A conta dos lotes do Clube (migração 0095, revisão 2 do PR 385, item B) contra uma conta de referência escrita aqui, do
 * jeito mais simples (para cada parte de cada troca, procura entre todos os lotes o que vence primeiro), em extratos
 * sorteados com semente fixa: lotes de validades variadas (alguns já vencidos na hora dos usos seguintes), trocas, trocas
 * desfeitas, estornos, vencimentos e horários que às vezes andam para trás (o relógio do extrato). A conta do banco é a
 * rápida (heap pela ordem de uso, a dívida numa fila); o resultado tem de ser o mesmo, lote por lote.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { bancoDeTeste, prepararDados } from "./apoio";

const CONTAS = 300;
const NOME_DA_LOJA = `Loja do teste dos lotes do Clube ${process.pid}-${Date.now()}`;
let db: Banco;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
});
afterAll(async () => {
  await db.destroy();
});

type Mov = { id: number; tipo: string; pontos: number; lote_id: number | null; loja_pedido_id: number | null; em: number; vence: number };
type Lote = { lote_id: number; restante: number };

/** A conta de referência: o extrato em ordem, movimento por movimento (as mesmas regras, sem nenhum atalho). */
function referencia(movs: Mov[]): Lote[] {
  const lotes: { id: number; em: number; vence: number; resta: number; morto: boolean }[] = [];
  const partes: { troca: number; lote: number; q: number }[] = []; // lote -1 = dívida
  let relogio = Number.NEGATIVE_INFINITY;
  const aloca = (troca: number, falta: number) => {
    while (falta > 0) {
      let j = -1;
      lotes.forEach((l, i) => {
        if (l.morto || l.resta <= 0 || l.vence <= relogio) return;
        const o = lotes[j];
        if (j < 0 || l.vence < o!.vence || (l.vence === o!.vence && (l.em < o!.em || (l.em === o!.em && l.id < o!.id)))) j = i;
      });
      if (j < 0) break;
      const x = Math.min(falta, lotes[j]!.resta);
      lotes[j]!.resta -= x;
      falta -= x;
      partes.push({ troca, lote: j, q: x });
    }
    if (falta > 0) partes.push({ troca, lote: -1, q: falta });
  };
  for (const m of movs) {
    relogio = Math.max(relogio, m.em);
    if (m.tipo === "ganho" || m.tipo === "presente") {
      const n = lotes.push({ id: m.id, em: m.em, vence: m.vence, resta: m.pontos, morto: false }) - 1;
      const total = partes.length;
      for (let k = 0; k < total && lotes[n]!.resta > 0; k++) {
        const p = partes[k]!;
        if (p.lote === -1 && p.q > 0) {
          const x = Math.min(p.q, lotes[n]!.resta);
          lotes[n]!.resta -= x;
          p.q -= x;
          partes.push({ troca: p.troca, lote: n, q: x });
        }
      }
    } else if (m.tipo === "resgate") {
      aloca(m.loja_pedido_id!, -m.pontos);
    } else if (m.tipo === "resgate_desfeito") {
      for (const p of partes) {
        if (p.troca === m.loja_pedido_id && p.q > 0) {
          if (p.lote >= 0) lotes[p.lote]!.resta += p.q;
          p.q = 0;
        }
      }
    } else if (m.tipo === "vencimento" || m.tipo === "estorno") {
      const i = lotes.findIndex((l) => l.id === m.lote_id);
      if (i < 0) continue;
      if (m.tipo === "vencimento") {
        lotes[i]!.resta += m.pontos;
      } else {
        lotes[i]!.resta = 0;
        lotes[i]!.morto = true;
        const total = partes.length;
        for (let k = 0; k < total; k++) {
          const p = partes[k]!;
          if (p.lote === i && p.q > 0) {
            const f = p.q;
            p.q = 0;
            aloca(p.troca, f);
          }
        }
      }
    }
  }
  return [...lotes]
    .sort((a, b) => a.vence - b.vence || a.em - b.em || a.id - b.id)
    .map((l) => ({ lote_id: l.id, restante: Math.max(l.resta, 0) }));
}

/**
 * Só no banco de teste, pelo superusuário, com os gatilhos desligados nesta transação: os extratos sorteados (semente fixa;
 * a mesma sequência a cada execução). A conta dos lotes não depende de quem gravou.
 */
async function extratosSorteados(contas: number): Promise<number[]> {
  return db.transaction().execute(async (trx) => {
    // Uma loja só deste arquivo (com os gatilhos ligados): os pedidos fictícios não ocupam a faixa da cozinha da loja
    // online nem aparecem para os outros testes, que rodam no mesmo banco ao mesmo tempo.
    const loja = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${NOME_DA_LOJA} FROM unidade ORDER BY id LIMIT 1 RETURNING id`.execute(trx)).rows[0]!.id;
    await sql`SELECT set_config('teste.loja', ${String(loja)}, true)`.execute(trx);
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`SELECT set_config('teste.contas', ${String(contas)}, true)`.execute(trx);
    await sql`DO $$
      DECLARE
        c int; autor int; un int; ped int; lp int; it int; op float; k int; e timestamptz; lote bigint; conta_n int;
        trocas int[]; desf int[]; lotes bigint[]; estornados bigint[]; feitas int[] := '{}';
      BEGIN
        SELECT id INTO autor FROM usuario WHERE login = 'sistema.loja_online';
        un := current_setting('teste.loja')::int;
        PERFORM setseed(0.4242);
        FOR conta_n IN 1 .. current_setting('teste.contas')::int LOOP
          INSERT INTO cliente_conta DEFAULT VALUES RETURNING id INTO c;
          feitas := feitas || c;
          trocas := '{}'; desf := '{}'; lotes := '{}'; estornados := '{}';
          -- Tudo no futuro (o primeiro vencimento possível fica dias depois de agora): o worker do vencimento, que roda
          -- ao mesmo tempo nos outros testes, não acha nada vencido nestas contas.
          e := now() + interval '30 days';
          FOR it IN 1 .. (5 + floor(random() * 56))::int LOOP
            -- O horário anda para frente; às vezes, um pouco para trás (duas gravações quase ao mesmo tempo).
            e := e + CASE WHEN random() < 0.1 THEN -make_interval(mins => (1 + floor(random() * 90))::int)
                          ELSE make_interval(hours => (1 + floor(random() * 48))::int) END;
            op := random();
            IF op < 0.4 OR cardinality(lotes) = 0 THEN
              INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, expira_em, presente, presente_ref, em, por)
              VALUES (c, 'presente', (1 + floor(random() * 60))::int,
                      CASE WHEN random() < 0.1 THEN 'infinity'::timestamptz ELSE e + make_interval(hours => (floor(random() * 400) - 60)::int) END,
                      'sentimos_falta', 'membro:' || it, e, autor) RETURNING id INTO lote;
              lotes := lotes || lote;
            ELSIF op < 0.7 THEN
              INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (un, 'retirada', 'delivery', 'Teste dos lotes', autor) RETURNING id INTO ped;
              INSERT INTO loja_pedido (pedido_id, chave, conta_id, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos)
              VALUES (ped, 'lotes-sorteio-' || c || '-' || it, c, 'retirada', 1000, 0, 0, 1000) RETURNING id INTO lp;
              INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, em, por) VALUES (c, 'resgate', -(1 + floor(random() * 80))::int, lp, e, autor);
              trocas := trocas || lp;
            ELSIF op < 0.8 AND cardinality(trocas) > 0 THEN
              k := trocas[1 + floor(random() * cardinality(trocas))::int];
              IF NOT k = ANY (desf) THEN
                INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, em, por)
                SELECT c, 'resgate_desfeito', -x.pontos, k, e, autor FROM clube_ponto_movimento x WHERE x.loja_pedido_id = k AND x.tipo = 'resgate';
                desf := desf || k;
              END IF;
            ELSIF op < 0.9 THEN
              lote := lotes[1 + floor(random() * cardinality(lotes))::int];
              IF NOT lote = ANY (estornados) AND cardinality(trocas) > 0 THEN
                INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, loja_pedido_id, lote_id, em, por) VALUES (c, 'estorno', -1, trocas[1], lote, e, autor);
                estornados := estornados || lote;
              END IF;
            ELSE
              lote := lotes[1 + floor(random() * cardinality(lotes))::int];
              INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, lote_id, em, por) VALUES (c, 'vencimento', -(1 + floor(random() * 10))::int, lote, e, autor);
            END IF;
          END LOOP;
        END LOOP;
        PERFORM set_config('teste.feitas', array_to_string(feitas, ','), true);
      END $$`.execute(trx);
    return (await sql<{ c: string }>`SELECT current_setting('teste.feitas') AS c`.execute(trx)).rows[0]!.c.split(",").map(Number);
  });
}

describe("a conta dos lotes é a mesma da conta simples, lote por lote (revisão 2 do PR 385, item B)", () => {
  it(`${CONTAS} extratos sorteados: nenhuma diferença; há dívida, troca desfeita, estorno e lote vencido antes do uso`, async () => {
    const contas = await extratosSorteados(CONTAS);
    let comDivida = 0;
    let comVencidoAntes = 0;
    for (const conta of contas) {
      const movs = (
        await sql<Mov>`SELECT id::int, tipo, pontos, lote_id::int, loja_pedido_id,
            (extract(epoch FROM em) * 1000000)::float8 AS em,
            CASE WHEN isfinite(expira_em) THEN (extract(epoch FROM expira_em) * 1000000)::float8 ELSE 'Infinity'::float8 END AS vence
          FROM clube_ponto_movimento WHERE conta_id = ${conta} ORDER BY id`.execute(db)
      ).rows;
      const banco = (await sql<Lote>`SELECT lote_id::int, restante FROM clube_pontos_lotes(${conta})`.execute(db)).rows;
      expect(banco, `conta ${conta}`).toEqual(referencia(movs));
      const saldo = movs.reduce((s, m) => s + m.pontos, 0);
      if (banco.reduce((s, l) => s + l.restante, 0) > saldo) comDivida++;
      if (movs.some((m, i) => m.tipo === "resgate" && movs.slice(0, i).some((l) => l.tipo === "presente" && l.vence <= m.em))) comVencidoAntes++;
    }
    // O sorteio cobre os casos difíceis (se a semente mudar, estes números dizem se ainda cobre).
    expect(comDivida).toBeGreaterThan(CONTAS / 4);
    expect(comVencidoAntes).toBeGreaterThan(CONTAS / 4);
  }, 120_000);
});
