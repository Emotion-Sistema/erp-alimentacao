/**
 * Segurança S8d do papel da loja pública (`erp_loja`), 31/12/2026 (migração 0226; decisão 0059, adendo S8d; achado da revisão
 * do PR 778). Contra PostgreSQL real, com o papel real da loja e só dados fictícios. Regra crítica de PERMISSÃO.
 * A loja só encerra a sessão da conta do PRÓPRIO cliente (com o segredo de uma sessão daquela conta nesta transação), e a hora
 * do fim é a do banco:
 *   - o ataque (antes aceito): encerrar a sessão de outro cliente só pelo número, sem segredo, com o de outra conta ou inventado:
 *     recusado; várias contas de uma vez também; a hora no passado, mesmo com o segredo certo, vira a hora do banco;
 *   - os caminhos de verdade continuam: sair deste aparelho, sair de todos, entrar em outra conta no mesmo aparelho (a sessão
 *     anterior termina) e apagar a conta (LGPD).
 * (O alerta de alergia na mesa, que a sessão encerrada fazia sumir, está em clube-mesa.teste.ts.)
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  apagarContaDoCliente,
  contaDaSessao,
  entrarComCodigo,
  enviadorSimulado,
  pedirCodigoDeEntrada,
  sairDaContaDoCliente,
  sairDeTodosOsAparelhos,
  VERSAO_DO_ACEITE,
} from "../src/index";
import {
  bancoDaLoja,
  bancoDeTeste,
  prepararDados,
  telefoneDeTeste,
} from "./apoio";

let db: Banco;
let loja: Banco;
const s = randomUUID()
  .slice(0, 6)
  .replace(/[^a-z0-9]/g, "x");
let n = 0;
const SO_DO_PROPRIO =
  /só encerra a sessão da conta do próprio cliente \(com o segredo da sessão dele, nesta transação\)/;

async function recusado(p: Promise<unknown>) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(SO_DO_PROPRIO);
  expect(e!.code).toBe("42501");
}
/** Entra numa conta fictícia (nova, ou a do e-mail dado) pelo código; `atual` é o segredo que o aparelho já tinha. */
async function entrar(
  email = `sessao.${s}.${++n}@exemplo.com`,
  atual: string | null = null,
) {
  const { codigoDeTeste } = await pedirCodigoDeEntrada(
    loja,
    { email },
    enviadorSimulado,
  );
  const r = await entrarComCodigo(
    loja,
    {
      email,
      codigo: codigoDeTeste,
      cadastro: {
        nome: `Cliente Sessão ${s}`,
        telefone: telefoneDeTeste(),
        aceite: true,
        versaoDoAceite: VERSAO_DO_ACEITE,
      },
    },
    { ip: null },
    atual,
  );
  if (!r.entrou) throw new Error("não entrou");
  return {
    email,
    segredo: r.segredo,
    contaId: (await contaDaSessao(loja, r.segredo))!.contaId,
  };
}
const comSessao = (segredo: string | null, q: ReturnType<typeof sql>) =>
  loja.transaction().execute(async (trx) => {
    if (segredo !== null)
      await sql`SELECT set_config('erp.loja_sessao', ${segredo}, true)`.execute(
        trx,
      );
    await q.execute(trx);
  });
const abertas = async (contaId: number) =>
  (
    await sql<{
      n: number;
    }>`SELECT count(*)::int AS n FROM cliente_sessao WHERE conta_id = ${contaId} AND encerrada_em IS NULL`.execute(
      db,
    )
  ).rows[0]!.n;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
}, 120_000);
afterAll(async () => {
  await loja.destroy();
  await db.destroy();
});

describe("a sessão de outro cliente (o ataque da revisão do PR 778)", () => {
  it("encerrar sem segredo, com o de outra conta, inventado ou vazio: recusado; a sessão continua", async () => {
    const vitima = await entrar();
    const atacante = await entrar();
    const encerrar = sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id = ${vitima.contaId} AND encerrada_em IS NULL`;
    for (const segredo of [
      null,
      atacante.segredo,
      randomUUID().replace(/-/g, "").padEnd(43, "x").slice(0, 43),
      "",
    ])
      await recusado(comSessao(segredo, encerrar));
    expect(await abertas(vitima.contaId)).toBe(1);
    expect(await contaDaSessao(loja, vitima.segredo)).toMatchObject({
      contaId: vitima.contaId,
    });
  });

  it("várias contas num comando só (com o segredo de uma delas): recusado, nenhuma termina", async () => {
    const a = await entrar();
    const b = await entrar();
    await recusado(
      comSessao(
        a.segredo,
        sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id IN (${a.contaId}, ${b.contaId}) AND encerrada_em IS NULL`,
      ),
    );
    expect([await abertas(a.contaId), await abertas(b.contaId)]).toEqual([
      1, 1,
    ]);
  });

  it("a hora do fim é a do banco: com o segredo certo e a hora no passado, grava a hora da transação", async () => {
    const c = await entrar();
    await comSessao(
      c.segredo,
      sql`UPDATE cliente_sessao SET encerrada_em = now() - interval '1 day' WHERE conta_id = ${c.contaId} AND encerrada_em IS NULL`,
    );
    const r = (
      await sql<{
        perto: boolean;
      }>`SELECT encerrada_em > now() - interval '1 minute' AS perto FROM cliente_sessao WHERE conta_id = ${c.contaId}`.execute(
        db,
      )
    ).rows;
    expect(r).toEqual([{ perto: true }]);
  });
});

describe("os caminhos de verdade continuam", () => {
  it("sair deste aparelho e sair de todos", async () => {
    const c = await entrar();
    const outroAparelho = await entrar(c.email);
    expect(await abertas(c.contaId)).toBe(2);
    await sairDaContaDoCliente(loja, c.segredo);
    expect(await abertas(c.contaId)).toBe(1);
    const terceiro = await entrar(c.email);
    await sairDeTodosOsAparelhos(loja, terceiro.segredo);
    expect(await abertas(c.contaId)).toBe(0);
    expect(await contaDaSessao(loja, outroAparelho.segredo)).toBeNull();
  });

  it("revisão do PR 788, L1: o \"Sair de todos\" com a sessão terminada no meio (outra aba) pede para entrar de novo; nada muda", async () => {
    const c = await entrar();
    const outroAparelho = await entrar(c.email);
    // A outra aba sai entre a conferência da sessão e o fim de todas (o mesmo instante, simulado na consulta do fim).
    const original = pg.Client.prototype.query;
    let corrida = true;
    pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
      if (corrida && typeof args[0] === "string" && args[0].startsWith("UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id")) {
        corrida = false;
        return sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE resumo = sha256(convert_to(${c.segredo}, 'UTF8'))`
          .execute(db)
          .then(() => (original as (...a: unknown[]) => unknown).apply(this, args));
      }
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    } as typeof pg.Client.prototype.query;
    let e: { codigo?: string; message: string } | null = null;
    try {
      await sairDeTodosOsAparelhos(loja, c.segredo);
    } catch (x) {
      e = x as { codigo?: string; message: string };
    } finally {
      pg.Client.prototype.query = original;
    }
    expect(corrida).toBe(false);
    expect(e).toMatchObject({ codigo: "nao_autenticado", message: "Entre na sua conta de novo (o código chega no e-mail)." });
    // O outro aparelho continua na conta (nada foi gravado); entrando de novo, sai de todos.
    expect(await contaDaSessao(loja, outroAparelho.segredo)).toMatchObject({ contaId: c.contaId });
    const deNovo = await entrar(c.email);
    await sairDeTodosOsAparelhos(loja, deNovo.segredo);
    expect(await abertas(c.contaId)).toBe(0);
  });

  it("entrar em outra conta no mesmo aparelho: a sessão anterior termina", async () => {
    const a = await entrar();
    const b = await entrar(undefined, a.segredo);
    expect(await abertas(a.contaId)).toBe(0);
    expect(await abertas(b.contaId)).toBe(1);
  });

  it("apagar a conta (LGPD): as sessões terminam", async () => {
    const c = await entrar();
    await entrar(c.email);
    await apagarContaDoCliente(loja, c.segredo, { confirmar: true });
    expect(await abertas(c.contaId)).toBe(0);
  });
});
