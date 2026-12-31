/**
 * Segurança S8f do papel da loja pública (`erp_loja`), 31/12/2026 (migração 0228; decisão 0059, adendo S8f; L3 da revisão do PR
 * 781). Contra PostgreSQL real, com o papel real da loja e só dados fictícios. Regra de PERMISSÃO (a mesa cheia de celulares
 * falsos impedia quem chega de verdade de entrar).
 *   - o ataque (antes aceito): dois celulares numa transação, vários num INSERT só, mais de 12 no mesmo minuto, mais de 30
 *     ativos e um número fora da ordem, gravados direto: recusados;
 *   - os caminhos de verdade continuam: entrar pela mesa (um celular por vez, o próximo número), o mesmo celular de novo, e os
 *     números do banco são os do código.
 */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  CELULARES_POR_COMANDA,
  ENTRADAS_POR_MINUTO_NA_COMANDA,
  entrarNaMesa,
  gerarQrDaMesa,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let loja: Banco;
let gerente: Ator;
let atendente: Ator;
let supervisor: Ator;
const MESA = "m10";
const POR_VEZ = /grava um celular novo na mesa por vez/;
const LIMITES = /só grava o celular novo dentro dos limites da mesa/;

async function recusado(p: Promise<unknown>, motivo: RegExp) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(motivo);
  expect(e!.code).toBe("42501");
}
/** A mesa livre com QR novo e aberta pelo atendente. */
async function mesaAberta() {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = ${MESA} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(
    db,
  );
  const codigo = (await gerarQrDaMesa(db, supervisor, { mesa: MESA })).codigo;
  const { pedidoId } = await abrirPedido(db, atendente, {
    tipo: "mesa",
    mesa: MESA,
  });
  const qr = (
    await sql<{
      id: number;
    }>`SELECT max(id)::int AS id FROM mesa_qr WHERE mesa = ${MESA}`.execute(db)
  ).rows[0]!.id;
  return { codigo, pedidoId, qr };
}
const total = async (pedidoId: number) =>
  (
    await sql<{
      n: number;
    }>`SELECT count(*)::int AS n FROM mesa_sessao WHERE pedido_id = ${pedidoId}`.execute(
      db,
    )
  ).rows[0]!.n;
/** Um celular falso gravado direto pela loja (o próximo número, se não for dado). */
const falso = (m: { pedidoId: number; qr: number }, numero: number) =>
  sql`INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero, nome) VALUES (${m.pedidoId}, ${m.qr}, ${randomBytes(32)}, ${numero}, NULL)`;
/** Espera o começo de um minuto (o limite é por minuto do relógio), para o teste não cruzar a virada. */
async function longeDaVirada() {
  const seg = (
    await sql<{
      s: number;
    }>`SELECT extract(second FROM clock_timestamp())::int AS s`.execute(db)
  ).rows[0]!.s;
  if (seg > 40) await new Promise((ok) => setTimeout(ok, (61 - seg) * 1000));
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
}, 120_000);
afterAll(async () => {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = ${MESA} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(
    db,
  );
  await loja.destroy();
  await db.destroy();
});

describe("os celulares falsos na mesa (L3 da revisão do PR 781)", () => {
  it("dois celulares numa transação e vários num INSERT só: recusados, nenhum fica", async () => {
    const m = await mesaAberta();
    await recusado(
      loja.transaction().execute(async (trx) => {
        await falso(m, 1).execute(trx);
        await falso(m, 2).execute(trx);
      }),
      POR_VEZ,
    );
    await recusado(
      sql`INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero, nome)
        SELECT ${m.pedidoId}, ${m.qr}, sha256(convert_to(g::text || clock_timestamp()::text, 'UTF8')), g, NULL FROM generate_series(1, 25) g`.execute(
        loja,
      ),
      POR_VEZ,
    );
    expect(await total(m.pedidoId)).toBe(0);
  });

  it("o número fora da ordem: recusado", async () => {
    const m = await mesaAberta();
    await recusado(falso(m, 7).execute(loja), LIMITES);
    await falso(m, 1).execute(loja);
    await recusado(falso(m, 1).execute(loja), LIMITES);
    expect(await total(m.pedidoId)).toBe(1);
  });

  it(`mais de ${ENTRADAS_POR_MINUTO_NA_COMANDA} celulares no mesmo minuto, um por transação: o seguinte é recusado`, async () => {
    await longeDaVirada();
    const m = await mesaAberta();
    for (let i = 1; i <= ENTRADAS_POR_MINUTO_NA_COMANDA; i++)
      await falso(m, i).execute(loja);
    await recusado(
      falso(m, ENTRADAS_POR_MINUTO_NA_COMANDA + 1).execute(loja),
      LIMITES,
    );
    expect(await total(m.pedidoId)).toBe(ENTRADAS_POR_MINUTO_NA_COMANDA);
  });

  it(`mais de ${CELULARES_POR_COMANDA} ativos (os de antes, de outros minutos): recusado`, async () => {
    const m = await mesaAberta();
    // Os celulares de antes, gravados pelo dono em minutos passados (o dado de teste).
    await sql`INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero, nome, criada_em)
      SELECT ${m.pedidoId}, ${m.qr}, sha256(convert_to(g::text || clock_timestamp()::text, 'UTF8')), g, NULL, now() - interval '1 hour' FROM generate_series(1, ${CELULARES_POR_COMANDA}) g`.execute(
      db,
    );
    await recusado(falso(m, CELULARES_POR_COMANDA + 1).execute(loja), LIMITES);
  });
});

describe("os caminhos de verdade continuam", () => {
  it("entrar pela mesa: um por vez, o próximo número; o mesmo celular de novo não grava outro", async () => {
    const m = await mesaAberta();
    const a = await entrarNaMesa(loja, m.codigo, { nome: "Ana" });
    const b = await entrarNaMesa(loja, m.codigo, {});
    expect([a.numero, b.numero]).toEqual([1, 2]);
    expect((await entrarNaMesa(loja, m.codigo, {}, a.segredo)).numero).toBe(1);
    expect(await total(m.pedidoId)).toBe(2);
  });

  it("os limites do banco são os do código", async () => {
    const fonte = (
      await sql<{
        s: string;
      }>`SELECT prosrc AS s FROM pg_proc WHERE proname = 'loja_mesa_um_celular_por_vez'`.execute(
        db,
      )
    ).rows[0]!.s;
    expect(fonte).toContain(
      `c.ativos >= ${CELULARES_POR_COMANDA} OR c.no_minuto >= ${ENTRADAS_POR_MINUTO_NA_COMANDA}`,
    );
  });
});
