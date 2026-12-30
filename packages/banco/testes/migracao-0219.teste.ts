/**
 * Migração 0219 (a prestação do motoboy vira conta a pagar; E30 PR 8, decisão 0079), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim. Ida e volta sem dados; as regras por SQL direto: a ligação nasce com a conta "motoboy", da
 * loja da prestação e de depois do começo; a conta "motoboy" não fica sem a ligação; uma conta por prestação; o acerto só de
 * uma diferença daquela prestação, um por diferença; o worker grava a conta do motoboy e nenhuma manual, e só lê a prestação;
 * nada muda nem se apaga; a volta recusada com dados. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida } = bancoDaMigracao("0219");
const existe = async (nome: string) => (await q<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [nome]))[0]!.t !== null;

async function comoPapel<T>(papel: string, fn: (x: pg.Client) => Promise<T>): Promise<T> {
  const u = new globalThis.URL(URL);
  u.searchParams.set("options", `-c role=${papel}`);
  const x = new pg.Client({ connectionString: u.href });
  await x.connect();
  try {
    return await fn(x);
  } finally {
    await x.end();
  }
}

let n = 0;
async function base() {
  const s = ++n;
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ($1, 'M219') RETURNING id", [`Empresa M219 ${s}`]))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, $2) RETURNING id", [empresa, `Loja M219 ${s}`]))[0]!.id;
  const pessoa = async (cargo: string) => {
    const id = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [`m219.${s}.${cargo}`]))[0]!.id;
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [id, cargo, unidade]);
    return id;
  };
  const motoboy = await pessoa("motoboy");
  const caixa = await pessoa("caixa");
  const financeiro = await pessoa("financeiro");
  const categoria = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'taxas.motoboys'"))[0]!.id;
  // A prestação sem entregas (só no banco deste arquivo, com os gatilhos desligados): o que importa aqui é a conta dela.
  const prestacao = async () => {
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    const id = (await c.query<{ id: number }>("INSERT INTO entrega_prestacao (unidade_id, motoboy_id, modo, chave, fechada_por) VALUES ($1, $2, 'turno', $3, $4) RETURNING id", [unidade, motoboy, randomUUID(), caixa])).rows[0]!.id;
    await c.query("COMMIT");
    return id;
  };
  return { unidade, motoboy, caixa, financeiro, categoria, prestacao };
}
type Base = Awaited<ReturnType<typeof base>>;

/** A conta do motoboy, como o worker grava: conta, versão, parcela e a ligação, numa transação. */
async function contaDoMotoboy(x: pg.Client, b: Base, prestacaoId: number, o: { ligar?: boolean; geracao?: number } = {}): Promise<number> {
  await x.query("BEGIN");
  try {
    const conta = (await x.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ($1, 'motoboy', $2) RETURNING id", [b.unidade, b.caixa])).rows[0]!.id;
    const v = (
      await x.query<{ id: string }>(
        "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Motoboy M219', date_trunc('month', now())::date, 1400, 1, $3, $4) RETURNING id",
        [conta, b.categoria, `motoboy-m219-${conta}-${++n}-chave`, b.caixa],
      )
    ).rows[0]!.id;
    await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, (now() + interval '7 days')::date, 1400)", [v]);
    if (o.ligar !== false) await x.query("INSERT INTO fin_conta_pagar_motoboy (conta_id, prestacao_id, geracao) VALUES ($1, $2, $3)", [conta, prestacaoId, o.geracao ?? 1]);
    await x.query("COMMIT");
    return conta;
  } catch (e) {
    await x.query("ROLLBACK");
    throw e;
  }
}
const ajuste = async (b: Base, prestacaoId: number) =>
  (await q<{ id: number }>("INSERT INTO entrega_prestacao_ajuste (prestacao_id, diferenca_centavos, justificativa, chave, por) VALUES ($1, 300, 'Gorjeta combinada pelo gerente', $2, $3) RETURNING id", [prestacaoId, randomUUID(), b.financeiro]))[0]!.id;

describe("migração 0219: a prestação do motoboy vira conta a pagar", () => {
  it("ida e volta sem dados; a origem 'motoboy' vai e volta", { timeout: 120_000 }, async () => {
    expect(await existe("fin_conta_pagar_motoboy")).toBe(false);
    await ida();
    for (const t of ["fin_conta_pagar_motoboy", "fin_conta_pagar_motoboy_acerto", "fin_automatico_tentativa", "fin_automatico_aviso", "fin_motoboy_inicio"]) expect(await existe(t), t).toBe(true);
    expect(await q("SELECT count(*)::int AS n FROM fin_motoboy_inicio")).toEqual([{ n: 1 }]);
    expect(await reverterUltima(URL, calado)).toBe("0219");
    expect(await existe("fin_conta_pagar_motoboy")).toBe(false);
    await expect(q("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES (1, 'motoboy', 1)")).rejects.toThrow(/fin_conta_pagar_origem_check/);
    await ida();
  });

  it("regras por SQL direto e quem grava o quê", { timeout: 90_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    const p1 = await b.prestacao();
    const p2 = await b.prestacao();
    const ajusteDeOutra = await ajuste(b, p2);
    const ajusteDela = await ajuste(b, p1);
    await comoPapel("erp_worker", async (x) => {
      await expect(contaDoMotoboy(x, b, p1, { ligar: false })).rejects.toThrow(/nasce ligada à prestação/);
      const conta = await contaDoMotoboy(x, b, p1);
      // Uma conta em aberto por prestação: a mesma geração, recusada; a seguinte, só depois do cancelamento pelo sistema.
      await expect(contaDoMotoboy(x, b, p1)).rejects.toThrow(/Geração da conta do motoboy fora de ordem/);
      await expect(contaDoMotoboy(x, b, p1, { geracao: 2 })).rejects.toThrow(/A prestação já tem conta/);
      await expect(x.query("INSERT INTO fin_conta_pagar_motoboy (conta_id, prestacao_id, geracao) VALUES ($1, $2, 1)", [conta, p2])).rejects.toThrow(/nasce junto da conta/);
      await expect(x.query("INSERT INTO fin_conta_pagar (unidade_id, origem, criado_por) VALUES ($1, 'manual', $2)", [b.unidade, b.caixa])).rejects.toThrow(
        /O worker só grava a conta da compra recebida, a da despesa fixa e a do motoboy/,
      );
      await expect(x.query("INSERT INTO fin_conta_pagar_motoboy_acerto (ajuste_id, conta_id, acao) VALUES ($1, $2, 'nada')", [ajusteDeOutra, conta])).rejects.toThrow(/O acerto é de uma diferença da prestação desta conta/);
      await x.query("INSERT INTO fin_conta_pagar_motoboy_acerto (ajuste_id, conta_id, acao) VALUES ($1, $2, 'nada')", [ajusteDela, conta]);
      await expect(x.query("INSERT INTO fin_conta_pagar_motoboy_acerto (ajuste_id, conta_id, acao) VALUES ($1, $2, 'nada')", [ajusteDela, conta])).rejects.toThrow(/fin_conta_pagar_motoboy_acerto_pkey/);
      // O worker lê a prestação (para o devido), mas não grava nela.
      expect((await x.query("SELECT count(*)::int AS n FROM entrega_prestacao_ajuste WHERE prestacao_id = $1", [p1])).rows[0]).toEqual({ n: 1 });
      await expect(x.query("INSERT INTO entrega_prestacao_ajuste (prestacao_id, diferenca_centavos, justificativa, chave, por) VALUES ($1, 100, 'Gorjeta combinada pelo gerente', $2, $3)", [p1, randomUUID(), b.financeiro])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_automatico_tentativa (origem, alvo, erro) VALUES ('outra', 1, 'x')")).rejects.toThrow(/fin_automatico_tentativa_origem_check/);
      for (const [t, w] of [["fin_conta_pagar_motoboy", `conta_id = ${conta}`], ["fin_conta_pagar_motoboy_acerto", `ajuste_id = ${ajusteDela}`], ["fin_motoboy_inicio", "true"]] as const)
        await expect(q(`DELETE FROM ${t} WHERE ${w}`), t).rejects.toThrow();
    });
    await comoPapel("erp_app", async (x) => {
      await expect(x.query("INSERT INTO fin_conta_pagar_motoboy (conta_id, prestacao_id) VALUES (1, $1)", [p2])).rejects.toThrow(/permission denied/);
    });
    // A prestação de antes do começo não vira conta.
    const velha = await b.prestacao();
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    await c.query("UPDATE entrega_prestacao SET fechada_em = (SELECT desde FROM fin_motoboy_inicio) - interval '1 day' WHERE id = $1", [velha]);
    await c.query("COMMIT");
    await comoPapel("erp_worker", async (x) => {
      await expect(contaDoMotoboy(x, b, velha)).rejects.toThrow(/de antes do financeiro/);
    });
  });

  it("a volta é recusada com conta do motoboy", { timeout: 60_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0219 não volta/);
    expect(await existe("fin_conta_pagar_motoboy")).toBe(true);
  });
});
