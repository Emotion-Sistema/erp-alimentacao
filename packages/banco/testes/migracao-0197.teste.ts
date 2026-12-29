/**
 * Migração 0197 (contas a pagar, E30 PR 2, decisão 0079), com o executor de verdade, num banco só deste arquivo, apagado no
 * fim. Ida e volta sem dados; as regras do banco por SQL direto, como a gestão (erp_app): a soma das parcelas no fim da
 * transação, parcela só junto da versão, versões em ordem, categoria de segundo nível de custo, despesa ou investimento,
 * conta cancelada não muda, cancelamento uma vez, até 5 anexos, PDF pelo começo do arquivo, só READ COMMITTED, nada muda
 * nem se apaga; o worker só lê; a volta recusada com dados e com uma conta gravada ao mesmo tempo. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0197");

const TABELAS = ["fin_conta_pagar", "fin_conta_pagar_anexo", "fin_conta_pagar_cancelamento", "fin_conta_pagar_parcela", "fin_conta_pagar_versao"];
const tabelas = async () =>
  (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
let n = 0;
const chave = () => `m197-chave-do-envio-${++n}`;

async function conectarComo(papel: string): Promise<pg.Client> {
  const u = new globalThis.URL(URL);
  if (papel) u.searchParams.set("options", `-c role=${papel}`);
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

async function base() {
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M197', 'M197') RETURNING id"))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M197') RETURNING id", [empresa]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m197', 'Pessoa M197', 'x') RETURNING id"))[0]!.id;
  const cat = (chaveDaCategoria: string) => q<{ id: number }>("SELECT id FROM fin_categoria WHERE chave = $1", [chaveDaCategoria]).then((r) => r[0]!.id);
  return { unidade, pessoa, energia: await cat("ocupacao.energia"), grupo: await cat("ocupacao"), receita: await cat("receitas.outras"), retiradas: await cat("socios.retiradas") };
}

/** Lança uma conta de uma parcela pela conexão dada (uma transação). */
async function lancar(x: pg.Client, b: Awaited<ReturnType<typeof base>>, valor = 1000): Promise<{ conta: number; versao: string }> {
  await x.query("BEGIN");
  const conta = (await x.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
  const versao = (
    await x.query<{ id: string }>(
      "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Conta M197', '2026-12-01', $3, 1, $4, $5) RETURNING id",
      [conta, b.energia, valor, chave(), b.pessoa],
    )
  ).rows[0]!.id;
  await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', $2)", [versao, valor]);
  await x.query("COMMIT");
  return { conta, versao };
}

describe("migração 0197: contas a pagar", () => {
  it("ida e volta sem dados; ida de novo", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    // Gatilho adiado (o ensaio da homologação confere): o caminho de busca fixo, as temporárias por último.
    expect(
      await q(`SELECT p.proname, p.proconfig FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
        WHERE t.tgdeferrable AND NOT t.tgisinternal AND t.tgrelid::regclass::text LIKE 'fin_conta_pagar%' ORDER BY p.proname`),
    ).toEqual(
      ["fin_conta_pagar_parcela_soma", "fin_conta_pagar_tem_versao", "fin_conta_pagar_versao_soma"].map((proname) => ({ proname, proconfig: ["search_path=pg_catalog, public, pg_temp"] })),
    );
    expect(await reverterUltima(URL, calado)).toBe("0197");
    expect(await tabelas()).toEqual([]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
  });

  it("regras por SQL direto, como a gestão: soma, parcela junto da versão, ordem, categoria, cancelamento, anexos, isolamento, nada se apaga", { timeout: 60_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    await comoPapel("erp_app", async (x) => {
      const { conta, versao } = await lancar(x, b);
      // A soma das parcelas é conferida no fim da transação.
      await x.query("BEGIN");
      const v2 = (
        await x.query<{ id: string }>(
          "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) VALUES ($1, 2, $2, 'Conta M197', '2026-12-01', 3000, 2, 'Mudou', $3, $4) RETURNING id",
          [conta, b.energia, chave(), b.pessoa],
        )
      ).rows[0]!.id;
      await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', 1000), ($1, 2, '2027-01-20', 1000)", [v2]);
      await expect(x.query("COMMIT")).rejects.toThrow(/não batem/);
      // Parcela numa versão já gravada: recusada.
      await expect(x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 2, '2027-01-20', 1)", [versao])).rejects.toThrow(/junto da versão/);
      // Versão fora de ordem; categoria grupo, receita e sócios; sem motivo na 2.
      const versaoNova = (v: number, cat: number, motivo: string | null) =>
        x.query("INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, motivo, chave, por) VALUES ($1, $2, $3, 'Conta M197', '2026-12-01', 1000, 1, $4, $5, $6)", [
          conta,
          v,
          cat,
          motivo,
          chave(),
          b.pessoa,
        ]);
      await expect(versaoNova(3, b.energia, "Pulou")).rejects.toThrow(/fora de ordem/);
      for (const cat of [b.grupo, b.receita, b.retiradas]) await expect(versaoNova(2, cat, "Categoria")).rejects.toThrow(/custo, despesa ou investimento/);
      await expect(versaoNova(2, b.energia, null)).rejects.toThrow(/fin_conta_pagar_versao_motivo/);
      // Nada muda nem se apaga (a gestão nem tem DELETE).
      await expect(x.query("UPDATE fin_conta_pagar_versao SET valor_centavos = 1 WHERE id = $1", [versao])).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(x.query("UPDATE fin_conta_pagar_parcela SET valor_centavos = 1 WHERE versao_id = $1", [versao])).rejects.toThrow(/não pode ser alterado nem apagado/);
      await expect(x.query("DELETE FROM fin_conta_pagar_versao WHERE id = $1", [versao])).rejects.toThrow(/permission denied/);
      // Anexos: PDF pelo começo do arquivo; até 5; o mesmo arquivo uma vez.
      const anexo = (conteudo: Buffer, tipo = "application/pdf", sha = "a".repeat(64)) =>
        x.query("INSERT INTO fin_conta_pagar_anexo (conta_id, tipo, conteudo, sha256, por) VALUES ($1, $2, $3, $4, $5)", [conta, tipo, conteudo, sha, b.pessoa]);
      await expect(anexo(Buffer.from("<html>nao</html>"))).rejects.toThrow(/fin_conta_pagar_anexo_pdf/);
      for (let i = 0; i < 5; i++) await anexo(Buffer.from(`%PDF-1.4 ${i}`), "application/pdf", String(i).repeat(64));
      await expect(anexo(Buffer.from("%PDF-1.4 6"), "application/pdf", "6".repeat(64))).rejects.toThrow(/5 anexos/);
      // Cancelar: uma vez; depois, nem versão nova nem anexo.
      await x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Em dobro', $2)", [conta, b.pessoa]);
      await expect(x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'De novo', $2)", [conta, b.pessoa])).rejects.toThrow(/fin_conta_pagar_cancelamento_pkey/);
      await x.query("BEGIN");
      await expect(versaoNova(2, b.energia, "Depois de cancelada")).rejects.toThrow(/cancelada/);
      await x.query("ROLLBACK");
      // Só READ COMMITTED.
      const outra = await lancar(x, b);
      for (const nivel of ["REPEATABLE READ", "SERIALIZABLE"]) {
        await x.query(`BEGIN ISOLATION LEVEL ${nivel}`);
        await expect(x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por) VALUES ($1, 'Isolamento', $2)", [outra.conta, b.pessoa])).rejects.toThrow(/READ COMMITTED/);
        await x.query("ROLLBACK");
      }
      // L1 (revisão do PR 727): antecipar as conferências depois da primeira parcela não deixa acrescentar outra fora da soma.
      await x.query("BEGIN");
      const c3 = (await x.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
      const v3 = (
        await x.query<{ id: string }>(
          "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Soma M197', '2026-12-01', 1000, 1, $3, $4) RETURNING id",
          [c3, b.energia, chave(), b.pessoa],
        )
      ).rows[0]!.id;
      await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', 1000)", [v3]);
      await x.query("SET CONSTRAINTS ALL IMMEDIATE");
      const segunda = await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 2, '2026-12-21', 99999)", [v3]).then(
        () => x.query("COMMIT").then(() => "gravou"),
        (e: Error) => e.message,
      );
      expect(segunda).toMatch(/não batem/);
      await x.query("ROLLBACK");
      expect((await q("SELECT count(*)::int AS n FROM fin_conta_pagar_versao WHERE descricao = 'Soma M197'"))[0]).toEqual({ n: 0 });
      // L7: a conta não nasce sem versão.
      await x.query("BEGIN");
      await x.query("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2)", [b.unidade, b.pessoa]);
      await expect(x.query("COMMIT")).rejects.toThrow(/nasce com a primeira versão/);
      // L8: a gestão não escolhe o número nem a hora do registro.
      await expect(x.query("INSERT INTO fin_conta_pagar (id, unidade_id, criado_por) OVERRIDING SYSTEM VALUE VALUES (999999, $1, $2)", [b.unidade, b.pessoa])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conta_pagar (unidade_id, criado_por, criado_em) VALUES ($1, $2, now() - interval '1 year')", [b.unidade, b.pessoa])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conta_pagar_cancelamento (conta_id, motivo, por, em) VALUES ($1, 'Hora', $2, now())", [outra.conta, b.pessoa])).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conta_pagar_anexo (id, conta_id, tipo, conteudo, sha256, por) OVERRIDING SYSTEM VALUE VALUES (999999, $1, 'application/pdf', '%PDF-1', $2, $3)", [outra.conta, "b".repeat(64), b.pessoa])).rejects.toThrow(/permission denied/);
      // L6: o mesmo boleto em outra conta aberta da loja, por SQL direto.
      const boleto = "0".repeat(47);
      const comBoleto = async () => {
        await x.query("BEGIN");
        const c = (await x.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
        const v = (
          await x.query<{ id: string }>(
            "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Boleto M197', '2026-12-01', 500, 1, $3, $4) RETURNING id",
            [c, b.energia, chave(), b.pessoa],
          )
        ).rows[0]!.id;
        await x.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos, linha_digitavel) VALUES ($1, 1, '2026-12-20', 500, $2)", [v, boleto]);
        await x.query("COMMIT");
        return c;
      };
      const primeira = await comBoleto();
      await expect(comBoleto()).rejects.toThrow(new RegExp(`lançado na conta ${primeira}`));
      await x.query("ROLLBACK");
    });
    await expect(q("DELETE FROM fin_conta_pagar_parcela")).rejects.toThrow(/não pode ser alterado nem apagado/);
  });

  it("papéis: a gestão grava; o worker só lê as cinco tabelas", { timeout: 60_000 }, async () => {
    await c.query(PERMISSOES_DAS_TABELAS);
    for (const t of TABELAS) {
      const [p] = await q<{ ler: boolean; inserir: boolean; mudar: boolean; apagar: boolean }>(
        "SELECT has_table_privilege('erp_worker', $1, 'SELECT') AS ler, has_table_privilege('erp_worker', $1, 'INSERT') AS inserir, has_table_privilege('erp_worker', $1, 'UPDATE') AS mudar, has_table_privilege('erp_worker', $1, 'DELETE') AS apagar",
        [t],
      );
      expect(p, t).toEqual({ ler: true, inserir: false, mudar: false, apagar: false });
      // A gestão grava por coluna (L8 da revisão do PR 727): sem o número (id) nem a hora do registro.
      const [g] = await q<{ inserir: boolean; apagar: boolean; numero: boolean; hora: boolean }>(
        `SELECT has_table_privilege('erp_app', $1, 'INSERT') AS inserir, has_table_privilege('erp_app', $1, 'DELETE') AS apagar,
           EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_name = $1 AND k.column_name = 'id' AND has_column_privilege('erp_app', $1, k.column_name, 'INSERT')) AS numero,
           EXISTS (SELECT 1 FROM information_schema.columns k WHERE k.table_name = $1 AND k.column_name IN ('criado_em', 'em') AND has_column_privilege('erp_app', $1, k.column_name, 'INSERT')) AS hora`,
        [t],
      );
      expect(g, t).toEqual({ inserir: false, apagar: false, numero: false, hora: false });
      expect((await q<{ ok: boolean }>("SELECT has_any_column_privilege('erp_app', $1, 'INSERT') AS ok", [t]))[0]!.ok, t).toBe(true);
    }
    await comoPapel("erp_worker", async (x) => {
      expect((await x.query("SELECT 1 FROM fin_conta_pagar LIMIT 1")).rows).toHaveLength(1);
      await expect(x.query("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES (1, 1)")).rejects.toThrow(/permission denied/);
    });
  });

  it("com dados, a volta é recusada; uma conta gravada ao mesmo tempo também segura a volta; sem dados, volta", { timeout: 120_000 }, async () => {
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0197 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
    // Banco novo: uma conta gravada noutra conexão, com a transação aberta. A volta trava as tabelas antes de conferir.
    await recomecar();
    const b = await base();
    const outra = await conectarComo("");
    try {
      await outra.query("BEGIN");
      const nova = (await outra.query<{ id: number }>("INSERT INTO fin_conta_pagar (unidade_id, criado_por) VALUES ($1, $2) RETURNING id", [b.unidade, b.pessoa])).rows[0]!.id;
      const v = (
        await outra.query<{ id: string }>(
          "INSERT INTO fin_conta_pagar_versao (conta_id, versao, categoria_id, descricao, competencia, valor_centavos, parcelas, chave, por) VALUES ($1, 1, $2, 'Ao mesmo tempo M197', '2026-12-01', 100, 1, $3, $4) RETURNING id",
          [nova, b.energia, chave(), b.pessoa],
        )
      ).rows[0]!.id;
      await outra.query("INSERT INTO fin_conta_pagar_parcela (versao_id, numero, vencimento, valor_centavos) VALUES ($1, 1, '2026-12-20', 100)", [v]);
      const pid = (await outra.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      const voltar = reverterUltima(URL, calado).then(
        (v) => `voltou ${v}`,
        (e: Error) => e.message,
      );
      let esperando = false;
      for (let i = 0; i < 200 && !esperando; i++) {
        esperando = (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND pid <> $1 AND pid <> pg_backend_pid()", [pid]))[0]!.n > 0;
        if (!esperando) await new Promise((r) => setTimeout(r, 25));
      }
      expect(esperando).toBe(true);
      await outra.query("COMMIT");
      expect(await voltar).toMatch(/A 0197 não volta/);
    } finally {
      await outra.end();
    }
    expect(await q("SELECT count(*)::int AS n FROM fin_conta_pagar")).toEqual([{ n: 1 }]);
    await recomecar();
    expect(await reverterUltima(URL, calado)).toBe("0197");
    expect(await tabelas()).toEqual([]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
  });
});
