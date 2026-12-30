/**
 * Migração 0202 (contas a pagar, pagar; E30 PR 4, decisão 0079), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim. Ida e volta sem dados (a frase da aprovação vai e volta); as regras por SQL direto, como a gestão
 * (erp_app): só conta aprovada na versão que vale, nunca passa do que falta da parcela, desconto, de onde saiu o dinheiro, dia
 * futuro, cancelada, comprovante só junto da baixa, estorno uma vez, conta com pagamento não muda nem é cancelada, só READ
 * COMMITTED, nada muda nem se apaga; dois pagamentos ao mesmo tempo (a trava do gatilho); a gestão grava por coluna e o worker
 * só lê; a volta recusada com pagamento. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0202");

let n = 0;
const chave = () => `m202-chave-do-envio-${++n}`;
const existe = async (nome: string) => (await q<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [nome]))[0]!.t !== null;
const fraseDaAprovacao = async () => (await q<{ src: string }>("SELECT prosrc AS src FROM pg_proc WHERE proname = 'fin_conta_pagar_aprovacao_regra'"))[0]!.src;

async function conectarComo(papel: string): Promise<pg.Client> {
  const u = new globalThis.URL(URL);
  u.searchParams.set("options", `-c role=${papel}`);
  const x = new pg.Client({ connectionString: u.href });
  await x.connect();
  return x;
}
async function comoPapel<T>(papel: string, fn: (x: pg.Client) => Promise<T>): Promise<T> {
  const x = await conectarComo(papel);
  try {
    return await fn(x);
  } finally {
    await x.end();
  }
}

type Loja = { unidade: number; financeiro: number; socio: number; outro: number; energia: number; banco: number; parada: number };
async function base(): Promise<Loja> {
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M202', 'M202') RETURNING id"))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M202') RETURNING id", [empresa]))[0]!.id;
  const pessoa = async (login: string, cargo: string) => {
    const id = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ($1, $1, 'x') RETURNING id", [login]))[0]!.id;
    await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, $2, $3)", [id, cargo, unidade]);
    return id;
  };
  const financeiro = await pessoa("m202.financeiro", "financeiro");
  const socio = await pessoa("m202.socio", "gerente_geral");
  const outro = await pessoa("m202.outro", "dono");
  const energia = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'"))[0]!.id;
  const conta = (nome: string, tipo: string, ativa: boolean) =>
    q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, ativa, criado_por, atualizado_por) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id", [unidade, tipo, nome, ativa, socio]).then((r) => r[0]!.id);
  return { unidade, financeiro, socio, outro, energia, banco: await conta("Banco M202", "banco", true), parada: await conta("Parada M202", "banco", false) };
}

/** Lança (o financeiro) e aprova (o sócio) uma conta de uma parcela de `valor`. */
async function contaAprovada(x: pg.Client, l: Loja, valor = 1000): Promise<number> {
  await x.query("BEGIN");
  const conta = (await x.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [l.unidade, l.financeiro])).rows[0]!.id;
  const v = (
    await x.query<{ id: string }>(
      "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Conta M202', '2026-12-01', $3, 1, $4, $5) RETURNING id",
      [conta, l.energia, valor, chave(), l.financeiro],
    )
  ).rows[0]!.id;
  await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', $2)", [v, valor]);
  await x.query("COMMIT");
  await x.query("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES ($1, 1, $2)", [conta, l.socio]);
  return conta;
}
const pagar = (x: pg.Client, l: Loja, conta: number, valor: number, extra: { versao?: number; desconto?: number; origem?: number; dia?: string } = {}) =>
  x.query<{ id: string }>(
    `INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, dia, principal_centavos, desconto_centavos, chave, por)
     VALUES ($1, $2, 1, $3, ${extra.dia ?? "(now() AT TIME ZONE 'America/Sao_Paulo')::date"}, $4, $5, $6, $7) RETURNING id`,
    [conta, extra.versao ?? 1, extra.origem ?? l.banco, valor, extra.desconto ?? 0, chave(), l.financeiro],
  );

describe("migração 0202: pagar a conta a pagar", () => {
  it("ida e volta sem dados; a frase da aprovação diz \"os sócios e o programador\" e volta à antiga", { timeout: 120_000 }, async () => {
    expect(await existe("fin_conta_pagar_baixa")).toBe(false);
    expect(await fraseDaAprovacao()).toContain("'Só os sócios aprovam contas a pagar.'");
    await ida();
    expect(await existe("fin_conta_pagar_baixa")).toBe(true);
    expect(await fraseDaAprovacao()).toContain("'Só os sócios e o programador aprovam contas a pagar.'");
    expect(await reverterUltima(URL, calado)).toBe("0202");
    expect(await existe("fin_conta_pagar_baixa")).toBe(false);
    expect(await fraseDaAprovacao()).toContain("'Só os sócios aprovam contas a pagar.'");
    expect(await q("SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE 'fin_conta_pagar_%sem_pagamento'")).toEqual([{ n: 0 }]);
    await ida();
  });

  it("regras por SQL direto, como a gestão", { timeout: 60_000 }, async () => {
    const l = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    await comoPapel("erp_app", async (x) => {
      // A frase nova da aprovação (quem não tem cargo de sócio nem de programador).
      const semAprovar = await contaAprovada(x, l).then(async () => {
        await x.query("BEGIN");
        const conta = (await x.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [l.unidade, l.socio])).rows[0]!.id;
        const v = (
          await x.query<{ id: string }>(
            "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Sem aprovar M202', '2026-12-01', 1000, 1, $3, $4) RETURNING id",
            [conta, l.energia, chave(), l.socio],
          )
        ).rows[0]!.id;
        await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', 1000)", [v]);
        await x.query("COMMIT");
        return conta;
      });
      await expect(x.query("INSERT INTO fin_conta_pagar_aprovacao (conta_id, versao, por) VALUES ($1, 1, $2)", [semAprovar, l.financeiro])).rejects.toThrow(
        /Só os sócios e o programador aprovam contas a pagar/,
      );
      // Sem aprovação não se paga; versão que não vale também não.
      await expect(pagar(x, l, semAprovar, 100)).rejects.toThrow(/ainda não foi aprovada/);
      const conta = await contaAprovada(x, l);
      await expect(pagar(x, l, conta, 100, { versao: 2 })).rejects.toThrow(/A conta mudou/);
      // Parcial; nunca passa do que falta; desconto até o valor pago.
      const primeira = (await pagar(x, l, conta, 600)).rows[0]!.id;
      await expect(pagar(x, l, conta, 401)).rejects.toThrow(/passa do que falta/);
      await expect(pagar(x, l, conta, 100, { desconto: 101 })).rejects.toThrow(/fin_conta_pagar_baixa_desconto/);
      // De onde saiu: conta desativada; dia futuro.
      await expect(pagar(x, l, conta, 100, { origem: l.parada })).rejects.toThrow(/Escolha uma conta ativa da loja/);
      await expect(pagar(x, l, conta, 100, { dia: "(now() AT TIME ZONE 'America/Sao_Paulo')::date + 1" })).rejects.toThrow(/já passou/);
      // Conta com pagamento não muda nem é cancelada.
      await x.query("BEGIN");
      await expect(
        x.query(
          "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) VALUES ($1, 2, $2, 'Mudou M202', '2026-12-01', 1000, 1, 'Mudou', $3, $4)",
          [conta, l.energia, chave(), l.outro],
        ),
      ).rejects.toThrow(/estorne o pagamento/);
      await x.query("ROLLBACK");
      await expect(x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Errado', $2)", [conta, l.socio])).rejects.toThrow(/estorne o pagamento/);
      // Comprovante só junto da baixa; estorno uma vez; depois do estorno, muda.
      await expect(x.query("INSERT INTO fin_conta_pagar_baixa_comprovante (baixa_id, tipo, conteudo, sha256) VALUES ($1, 'application/pdf', '%PDF-1', $2)", [primeira, "d".repeat(64)])).rejects.toThrow(/junto do pagamento/);
      // B1 (revisão do PR 740): estorna quem registrou ou um sócio (ou o programador); o administrador, não.
      const adm = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m202.adm', 'm202.adm', 'x') RETURNING id"))[0]!.id;
      await q("INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES ($1, 'administrador', $2)", [adm, l.unidade]);
      await expect(x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'Não fui eu', $2)", [primeira, adm])).rejects.toThrow(/Só quem registrou o pagamento, os sócios ou o programador estornam/);
      const doSocio = (await pagar(x, l, conta, 100)).rows[0]!.id;
      await x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'O sócio estorna', $2)", [doSocio, l.outro]);
      await x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'Errado', $2)", [primeira, l.financeiro]);
      await expect(x.query("INSERT INTO fin_conta_pagar_baixa_estorno (baixa_id, motivo, por) VALUES ($1, 'De novo', $2)", [primeira, l.financeiro])).rejects.toThrow(/fin_conta_pagar_baixa_estorno_pkey/);
      await x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Depois do estorno', $2)", [conta, l.socio]);
      await expect(pagar(x, l, conta, 100)).rejects.toThrow(/cancelada/);
      // Só READ COMMITTED; nada muda nem se apaga; a gestão não escolhe o número nem a hora.
      const outra = await contaAprovada(x, l);
      for (const nivel of ["REPEATABLE READ", "SERIALIZABLE"]) {
        await x.query(`BEGIN ISOLATION LEVEL ${nivel}`);
        await expect(pagar(x, l, outra, 100)).rejects.toThrow(/READ COMMITTED/);
        await x.query("ROLLBACK");
      }
      await expect(x.query("UPDATE fin_conta_pagar_baixa SET principal_centavos = 1 WHERE id = $1", [primeira])).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(x.query("DELETE FROM fin_conta_pagar_baixa WHERE id = $1", [primeira])).rejects.toThrow(/permission denied/);
      await expect(
        x.query("INSERT INTO fin_conta_pagar_baixa (id, conta_id, versao, parcela, conta_financeira_id, dia, principal_centavos, chave, por) OVERRIDING SYSTEM VALUE VALUES (999999, $1, 1, 1, $2, '2026-12-01', 1, $3, $4)", [outra, l.banco, chave(), l.financeiro]),
      ).rejects.toThrow(/permission denied/);
      await expect(
        x.query("INSERT INTO fin_conta_pagar_baixa (conta_id, versao, parcela, conta_financeira_id, dia, principal_centavos, chave, por, em) VALUES ($1, 1, 1, $2, '2026-12-01', 1, $3, $4, now())", [outra, l.banco, chave(), l.financeiro]),
      ).rejects.toThrow(/permission denied/);
    });
    await comoPapel("erp_worker", async (x) => {
      expect((await x.query("SELECT 1 FROM fin_conta_pagar_baixa LIMIT 1")).rows).toHaveLength(1);
      await expect(pagar(x, l, 1, 1)).rejects.toThrow(/permission denied/);
    });
    await expect(q("DELETE FROM fin_conta_pagar_baixa_estorno")).rejects.toThrow(/não pode ser alterado nem apagado/);
  });

  it("dois pagamentos da parcela inteira ao mesmo tempo, por SQL: o segundo espera a trava da conta e é recusado", { timeout: 60_000 }, async () => {
    await c.query(PERMISSOES_DAS_TABELAS);
    const u = (await q<{ unidade: number }>("SELECT max(id) AS unidade FROM unidade"))[0]!.unidade;
    const ids = Object.fromEntries((await q<{ login: string; id: number }>("SELECT login, id FROM usuario WHERE login LIKE 'm202.%'")).map((x) => [x.login.slice(5), x.id]));
    const banco = (await q<{ id: number }>("SELECT id FROM fin_conta WHERE nome = 'Banco M202'"))[0]!.id;
    const energia = (await q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = 'ocupacao.energia'"))[0]!.id;
    const l: Loja = { unidade: u, financeiro: ids.financeiro!, socio: ids.socio!, outro: ids.outro!, energia, banco, parada: 0 };
    await comoPapel("erp_app", async (a) => {
      await comoPapel("erp_app", async (b) => {
        const conta = await contaAprovada(a, l);
        await a.query("BEGIN");
        await pagar(a, l, conta, 1000);
        const pid = (await b.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
        const segundo = pagar(b, l, conta, 1000).then(
          () => "pagou",
          (e: Error) => e.message,
        );
        let esperando = false;
        for (let i = 0; i < 200 && !esperando; i++) {
          esperando = (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'", [pid]))[0]!.n === 1;
          if (!esperando) await new Promise((r) => setTimeout(r, 25));
        }
        await a.query("COMMIT");
        expect(esperando).toBe(true);
        expect(await segundo).toMatch(/passa do que falta/);
        expect(await q("SELECT count(*)::int AS n FROM fin_conta_pagar_baixa WHERE conta_id = $1", [conta])).toEqual([{ n: 1 }]);
      });
    });
  });

  it("com pagamento, a volta é recusada; sem, volta", { timeout: 120_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0202 não volta/);
    expect(await existe("fin_conta_pagar_baixa")).toBe(true);
    await recomecar();
    expect(await reverterUltima(URL, calado)).toBe("0202");
    await ida();
  });
});
