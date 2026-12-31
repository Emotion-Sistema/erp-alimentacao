/**
 * Segurança S8f do papel da loja pública (`erp_loja`), 31/12/2026 (migração 0228; decisão 0059, adendo S8f; L3 da revisão do PR
 * 781). Contra PostgreSQL real, com o papel real da loja e só dados fictícios. Regra de PERMISSÃO (a mesa cheia de celulares
 * falsos impedia quem chega de verdade de entrar).
 *   - o ataque (antes aceito): vários num INSERT só (o 13º no minuto), mais de 12 no mesmo minuto, mais de 30 ativos, um
 *     número fora da ordem, o nome de outro cliente da mesa (B1 da revisão do PR 810: o caixa junta pelo nome), "Mesa" e
 *     "Cliente N", a comanda fechada e o QR de outra mesa, gravados direto: recusados;
 *   - os caminhos de verdade continuam: entrar pela mesa (um celular por vez, o próximo número), o mesmo celular de novo, e os
 *     números do banco são os do código.
 */
import { randomBytes } from "node:crypto";
import pg from "pg";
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
const LIMITES = /só grava o celular novo dentro dos limites da mesa/;
const NOME = /com um nome que não é de outro cliente da mesa/;
const ABERTA = /na comanda aberta da mesa do QR/;
const INVISIVEL = /com um nome sem caracteres invisíveis/;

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
const falso = (m: { pedidoId: number; qr: number }, numero: number, nome: string | null = null) =>
  sql`INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero, nome) VALUES (${m.pedidoId}, ${m.qr}, ${randomBytes(32)}, ${numero}, ${nome})`;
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
  it("vários num INSERT só: o 13º do minuto recusa o comando inteiro, nenhum fica (B2 do PR 810: sem a regra de um por transação)", { timeout: 60_000 }, async () => {
    await longeDaVirada();
    const m = await mesaAberta();
    await recusado(
      sql`INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero, nome)
        SELECT ${m.pedidoId}, ${m.qr}, sha256(convert_to(g::text || clock_timestamp()::text, 'UTF8')), g, NULL FROM generate_series(1, 25) g`.execute(
        loja,
      ),
      LIMITES,
    );
    expect(await total(m.pedidoId)).toBe(0);
    // Dois numa transação (ou com SAVEPOINT) dentro dos limites: os limites seguram, não a transação.
    await loja.transaction().execute(async (trx) => {
      await falso(m, 1).execute(trx);
      await falso(m, 2).execute(trx);
    });
    expect(await total(m.pedidoId)).toBe(2);
  });

  it("B1 da revisão do PR 810: o celular falso com o nome de outro cliente da mesa (o caixa junta pelo nome), \"Mesa\" e \"Cliente N\": recusados", async () => {
    const m = await mesaAberta();
    // A vítima entra de verdade, com o nome dela.
    await entrarNaMesa(loja, m.codigo, { nome: "Ana Paula" });
    // O roteiro do revisor: o celular falso com o mesmo nome (o caixa juntaria os pratos dele na conta da vítima).
    for (const nome of ["Ana Paula", "ana paula", "Ána  Paula", " ANA PAULA "]) await recusado(falso(m, 2, nome).execute(loja), NOME);
    // O nome da conta da mesa e o "Cliente N" do celular sem nome.
    for (const nome of ["Mesa", "MESA", "Cliente 1", "cliente  7"]) await recusado(falso(m, 2, nome).execute(loja), NOME);
    // 2ª revisão do PR 810 (B1): com caractere invisível (U+FEFF no começo ou no fim, em "Mesa", só U+FEFF; e os outros que o
    // código recusa: largura zero, o "junta" entre letras latinas, o hífen invisível, a direção), recusado antes da comparação.
    const FEFF = "\uFEFF";
    for (const nome of [`${FEFF}Ana Paula`, `Ana Paula${FEFF}`, `${FEFF}Mesa`, `Cliente 1${FEFF}`, FEFF, "Ana\u200BPaula", "A\u200Dna Paula", "Ana\u00ADPaula", "\u202EaluaP anA"])
      await recusado(falso(m, 2, nome).execute(loja), INVISIVEL);
    // A conta no caixa continua só com a vítima (nenhum celular a mais para juntar os pratos).
    expect(await total(m.pedidoId)).toBe(1);
    // O que o código aceita, o banco também: acento e o emoji de família (o "junta" entre emojis).
    await falso(m, 2, "José 👨\u200D👩\u200D👧").execute(loja);
    // Um nome novo: entra.
    await falso(m, 3, "Carla").execute(loja);
    expect(await total(m.pedidoId)).toBe(3);
    // Pelo caminho de verdade, o mesmo nome vira "Ana Paula 2" (nomeLivreNaComanda) e entra.
    expect((await entrarNaMesa(loja, m.codigo, { nome: "ana paula" })).numero).toBe(4);
  });

  it("L3 da revisão do PR 810: a comanda fechada e o QR de outra mesa: recusados", async () => {
    const m = await mesaAberta();
    const outraMesa = (await gerarQrDaMesa(db, supervisor, { mesa: "m11" })).codigo;
    expect(outraMesa).toBeTruthy();
    const qrDaOutra = (await sql<{ id: number }>`SELECT max(id)::int AS id FROM mesa_qr WHERE mesa = 'm11'`.execute(db)).rows[0]!.id;
    await recusado(falso({ pedidoId: m.pedidoId, qr: qrDaOutra }, 1).execute(loja), ABERTA);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${m.pedidoId}, 'fechado', ${gerente.usuarioId})`.execute(db);
    await recusado(falso(m, 1).execute(loja), ABERTA);
    expect(await total(m.pedidoId)).toBe(0);
  });

  it("o número fora da ordem: recusado", async () => {
    const m = await mesaAberta();
    await recusado(falso(m, 7).execute(loja), LIMITES);
    await falso(m, 1).execute(loja);
    await recusado(falso(m, 1).execute(loja), LIMITES);
    expect(await total(m.pedidoId)).toBe(1);
  });

  it(`mais de ${ENTRADAS_POR_MINUTO_NA_COMANDA} celulares no mesmo minuto, um por transação: o seguinte é recusado`, { timeout: 60_000 }, async () => {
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

describe("os leves da revisão do PR 810 (migração 0244)", () => {
  it("L1: o \"junta\" ao lado de marca ou de espaço largo é invisível; o seletor de variação some na comparação", async () => {
    const m = await mesaAberta();
    await entrarNaMesa(loja, m.codigo, { nome: "Ana Paula" });
    // O "junta" encostado no junta-grafema (U+034F), numa marca de acento ou num espaço largo: recusado como invisível.
    // (os dois vizinhos fora do latino, como entre emojis: antes, ali o "junta" passava).
    for (const nome of ["Ana 👨\u034F\u200D👩", "Ana 👨\u0301\u200D👩", "Ana 👨\u200D\u3000", "Ana 👨\u2003\u200C👩", "Ana \u200A\u200D👩"])
      await recusado(falso(m, 2, nome).execute(loja), INVISIVEL);
    // Com o seletor de variação (U+FE0F, U+180B, U+E0100), o nome é o mesmo da vítima: recusado como nome de outro cliente.
    for (const nome of ["Ana\uFE0F Paula", "Ana Paula\u180B", "Ana\u{E0100} Paula"]) await recusado(falso(m, 2, nome).execute(loja), NOME);
    // O emoji de família e o acento continuam.
    await falso(m, 2, "José 👨\u200D👩\u200D👧").execute(loja);
    expect(await total(m.pedidoId)).toBe(2);
    expect((await sql<{ n: string }>`SELECT loja_mesa_nome_para_comparar(${"Ána\uFE0F  Paula\u{E0100}"}) AS n`.execute(db)).rows[0]!.n).toBe("ana paula");
  });
});

describe("os caminhos de verdade continuam", () => {
  it(`L2 da revisão do PR 810: ${CELULARES_POR_COMANDA} celulares, 1 tirado da mesa pelo atendente: a loja entra em seguida`, async () => {
    const m = await mesaAberta();
    await sql`INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero, nome, criada_em)
      SELECT ${m.pedidoId}, ${m.qr}, sha256(convert_to(g::text || clock_timestamp()::text, 'UTF8')), g, NULL, now() - interval '1 hour' FROM generate_series(1, ${CELULARES_POR_COMANDA}) g`.execute(db);
    await recusado(falso(m, CELULARES_POR_COMANDA + 1).execute(loja), LIMITES);
    await sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) SELECT id, 'removida', ${atendente.usuarioId} FROM mesa_sessao WHERE pedido_id = ${m.pedidoId} AND numero = 5`.execute(db);
    expect((await entrarNaMesa(loja, m.codigo, { nome: "Depois" })).numero).toBe(CELULARES_POR_COMANDA + 1);
  });

  it("L1 da revisão do PR 810: o minuto contado pela hora da linha, no código e no banco; a recusa do banco vira \"Espere um minuto\"", { timeout: 60_000 }, async () => {
    await longeDaVirada();
    const m = await mesaAberta();
    await sql`INSERT INTO mesa_sessao (pedido_id, mesa_qr_id, resumo, numero, nome)
      SELECT ${m.pedidoId}, ${m.qr}, sha256(convert_to(g::text || clock_timestamp()::text, 'UTF8')), g, NULL FROM generate_series(1, ${ENTRADAS_POR_MINUTO_NA_COMANDA}) g`.execute(db);
    // O código conta os mesmos 12 deste minuto: recusa antes de gravar (nem chega ao banco), com a mensagem dele.
    const original = pg.Client.prototype.query as (...a: unknown[]) => Promise<unknown>;
    let gravou = false;
    pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
      if (typeof args[0] === "string" && args[0].trimStart().startsWith("INSERT INTO mesa_sessao (")) gravou = true;
      return original.apply(this, args);
    } as typeof pg.Client.prototype.query;
    const e1 = await entrarNaMesa(loja, m.codigo, {})
      .then(() => null, (x: unknown) => x as { codigo?: string; message: string })
      .finally(() => {
        pg.Client.prototype.query = original as typeof pg.Client.prototype.query;
      });
    expect(e1).toMatchObject({ codigo: "bloqueado", message: "Muitas entradas seguidas nesta mesa. Espere um minuto e tente de novo." });
    expect(gravou).toBe(false);
    // Se o código contasse outro minuto (o relógio dos testes), o banco recusa, e a resposta é a mesma (nunca o erro cru).
    const e2 = await entrarNaMesa(loja, m.codigo, {}, null, null, new Date(Date.UTC(2099, 0, 1))).then(() => null, (x: unknown) => x as { codigo?: string; message: string });
    expect(e2).toMatchObject({ codigo: "bloqueado", message: "Muitas entradas seguidas nesta mesa. Espere um minuto e tente de novo." });
  });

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
