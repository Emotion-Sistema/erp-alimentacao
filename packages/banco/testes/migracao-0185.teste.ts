/**
 * Migração 0185 (base do financeiro completo, E30 PR 1, decisão 0079), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim. Ida e volta sem dados (o plano inicial sai junto); com conta, saldo inicial ou categoria criada ou mudada
 * por alguém, a volta é RECUSADA (o histórico não se apaga). As regras do banco por SQL direto, como a gestão (erp_app): o
 * plano em dois níveis, grupo com categoria ativa não se desativa, categoria não volta em grupo desativado, a trava do plano
 * (duas conexões), só READ COMMITTED, a fixa, o saldo só em conta ativa e de um dia que já chegou, nada se apaga. O worker
 * só lê. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { PERMISSOES_DAS_TABELAS } from "../src/papeis-regras";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida, recomecar } = bancoDaMigracao("0185");
// A `ida` aqui é a `idaSoDela` (as de depois já voltaram): a volta é só a da própria 0185. A `volta` do apoio volta também as de
// depois, e com uma migração mais nova na main (a 0196 do PR 710) ela tentava voltar uma que já não estava lá.
const volta = async () => expect(await reverterUltima(URL, calado)).toBe("0185");

const TABELAS = ["fin_categoria", "fin_conta", "fin_conta_saldo_inicial"];
const tabelas = async () =>
  (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
const contagem = async (tabela: string) => Number((await q<{ n: string }>(`SELECT count(*) AS n FROM ${tabela}`))[0]!.n);

/** Uma conexão no papel (erp_app ou erp_worker), com as permissões que a implantação aplica. */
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

async function base() {
  const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M185', 'M185') RETURNING id"))[0]!.id;
  const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M185') RETURNING id", [empresa]))[0]!.id;
  const pessoa = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m185', 'Pessoa M185', 'x') RETURNING id"))[0]!.id;
  return { unidade, pessoa };
}

describe("migração 0185: contas, saldo inicial e plano de contas", () => {
  it("ida com o plano inicial; volta sem dados (o plano inicial sai); ida de novo", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    // Plano inicial: 12 grupos e 37 categorias; toda categoria com o tipo do grupo; 15 fixas, todas com chave.
    expect(await contagem("fin_categoria")).toBe(49);
    expect(await q("SELECT count(*)::int AS n FROM fin_categoria WHERE pai_id IS NULL")).toEqual([{ n: 12 }]);
    expect(await q("SELECT count(*)::int AS n FROM fin_categoria c JOIN fin_categoria g ON g.id = c.pai_id WHERE c.tipo <> g.tipo")).toEqual([{ n: 0 }]);
    expect(await q("SELECT count(*)::int AS n FROM fin_categoria WHERE fixa AND chave IS NOT NULL")).toEqual([{ n: 15 }]);
    await volta();
    expect(await tabelas()).toEqual([]);
    expect(await q("SELECT count(*)::int AS n FROM pg_proc WHERE proname IN ('fin_conta_regra', 'fin_conta_saldo_inicial_regra', 'fin_categoria_regra')")).toEqual([{ n: 0 }]);
    await ida();
    expect(await contagem("fin_categoria")).toBe(49);
  });

  it("regras do plano por SQL direto, como a gestão: dois níveis, tipo do grupo, grupo com categoria ativa, grupo desativado, fixa, nada se apaga, só READ COMMITTED", { timeout: 60_000 }, async () => {
    const b = await base();
    await c.query(PERMISSOES_DAS_TABELAS);
    await comoPapel("erp_app", async (x) => {
      const grupo = (await x.query<{ id: number }>("INSERT INTO fin_categoria (tipo, nome, ordem, criado_por, atualizado_por) VALUES ('despesa', 'Grupo M185', 900, $1, $1) RETURNING id", [b.pessoa])).rows[0]!.id;
      const filha = (await x.query<{ id: number }>("INSERT INTO fin_categoria (pai_id, tipo, nome, ordem, criado_por) VALUES ($1, 'despesa', 'Filha M185', 1, $2) RETURNING id", [grupo, b.pessoa])).rows[0]!.id;
      await expect(x.query("INSERT INTO fin_categoria (pai_id, tipo, nome, ordem) VALUES ($1, 'despesa', 'Neta M185', 1)", [filha])).rejects.toThrow(/só dois níveis/);
      await expect(x.query("INSERT INTO fin_categoria (pai_id, tipo, nome, ordem) VALUES ($1, 'receita', 'Outro tipo M185', 2)", [grupo])).rejects.toThrow(/tipo do grupo/);
      await expect(x.query("UPDATE fin_categoria SET tipo = 'receita' WHERE id = $1", [grupo])).rejects.toThrow(/não mudam/);
      await expect(x.query("UPDATE fin_categoria SET pai_id = NULL WHERE id = $1", [filha])).rejects.toThrow(/não mudam/);
      // Grupo com categoria ativa não se desativa.
      await expect(x.query("UPDATE fin_categoria SET ativa = false WHERE id = $1", [grupo])).rejects.toThrow(/categorias ativas/);
      await x.query("UPDATE fin_categoria SET ativa = false WHERE id = $1", [filha]);
      await x.query("UPDATE fin_categoria SET ativa = false WHERE id = $1", [grupo]);
      // Categoria não volta nem nasce ativa em grupo desativado.
      await expect(x.query("UPDATE fin_categoria SET ativa = true WHERE id = $1", [filha])).rejects.toThrow(/reative o grupo/);
      await expect(x.query("INSERT INTO fin_categoria (pai_id, tipo, nome, ordem) VALUES ($1, 'despesa', 'Nova M185', 3)", [grupo])).rejects.toThrow(/reative o grupo/);
      // A fixa não se desativa; nada se apaga (a gestão nem tem DELETE; o gatilho também recusa).
      await expect(x.query("UPDATE fin_categoria SET ativa = false WHERE chave = 'financeiras.juros'")).rejects.toThrow(/usada pelo sistema/);
      await expect(x.query("UPDATE fin_categoria SET fixa = false WHERE chave = 'financeiras.juros'")).rejects.toThrow(/não mudam/);
      await expect(x.query("DELETE FROM fin_categoria WHERE id = $1", [filha])).rejects.toThrow(/permission denied/);
      // Só READ COMMITTED: em REPEATABLE READ (ou SERIALIZABLE) a consulta depois da trava veria a foto velha.
      await x.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      await expect(x.query("INSERT INTO fin_categoria (tipo, nome, ordem) VALUES ('despesa', 'Repetível M185', 901)")).rejects.toThrow(/READ COMMITTED/);
      await x.query("ROLLBACK");
      await x.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
      await expect(x.query("UPDATE fin_categoria SET nome = 'Juros M185' WHERE chave = 'financeiras.juros'")).rejects.toThrow(/READ COMMITTED/);
      await x.query("ROLLBACK");
    });
    await expect(q("DELETE FROM fin_categoria WHERE chave = 'ocupacao.aluguel'")).rejects.toThrow(/não pode ser alterado nem apagado/);
  });

  it("a trava do plano: desativar o grupo numa conexão e criar categoria nele em outra entram uma depois da outra", { timeout: 60_000 }, async () => {
    await c.query(PERMISSOES_DAS_TABELAS);
    const grupo = (await q<{ id: number }>("INSERT INTO fin_categoria (tipo, nome, ordem) VALUES ('despesa', 'Grupo da trava M185', 902) RETURNING id"))[0]!.id;
    const a = await conectarComo("erp_app");
    const b = await conectarComo("erp_app");
    try {
      await a.query("BEGIN");
      await a.query("UPDATE fin_categoria SET ativa = false WHERE id = $1", [grupo]);
      // A outra conexão cria uma categoria ativa no grupo: tem de esperar a trava (sem ela, veria o grupo ainda ativo).
      const pidB = (await b.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      const criar = b.query("INSERT INTO fin_categoria (pai_id, tipo, nome, ordem) VALUES ($1, 'despesa', 'Filha da trava M185', 1)", [grupo]).then(
        () => "aceita",
        (e: Error) => e.message,
      );
      let esperando = false;
      for (let i = 0; i < 200 && !esperando; i++) {
        esperando = (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid = $1 AND wait_event_type = 'Lock'", [pidB]))[0]!.n === 1;
        if (!esperando) await new Promise((r) => setTimeout(r, 25));
      }
      const antesDoFim = await Promise.race([criar, new Promise((r) => setTimeout(() => r("esperando"), 50))]);
      await a.query("COMMIT");
      expect(antesDoFim).toBe("esperando");
      expect(esperando).toBe(true);
      expect(await criar).toMatch(/reative o grupo/);
    } finally {
      await a.end();
      await b.end();
    }
    expect(await q("SELECT count(*)::int AS n FROM fin_categoria WHERE pai_id = $1 AND ativa", [grupo])).toEqual([{ n: 0 }]);
  });

  it("contas e saldo inicial por SQL direto: um cofre por loja, dias só no cartão, saldo só em conta ativa e de um dia que já chegou, nada muda", { timeout: 60_000 }, async () => {
    await c.query(PERMISSOES_DAS_TABELAS);
    const { unidade, pessoa } = (await q<{ unidade: number; pessoa: number }>("SELECT (SELECT max(id) FROM unidade) AS unidade, (SELECT id FROM usuario WHERE login = 'm185') AS pessoa"))[0]!;
    await comoPapel("erp_app", async (x) => {
      const conta = (
        await x.query<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, instituicao, criado_por, atualizado_por) VALUES ($1, 'banco', 'Banco M185', 'Banco fictício', $2, $2) RETURNING id", [unidade, pessoa])
      ).rows[0]!.id;
      await x.query("INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES ($1, 'cofre', 'Cofre M185', $2, $2)", [unidade, pessoa]);
      await expect(x.query("INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES ($1, 'cofre', 'Outro cofre M185', $2, $2)", [unidade, pessoa])).rejects.toThrow(/fin_conta_um_cofre/);
      await expect(x.query("INSERT INTO fin_conta (unidade_id, tipo, nome, dia_vencimento, criado_por, atualizado_por) VALUES ($1, 'banco', 'Com dia M185', 10, $2, $2)", [unidade, pessoa])).rejects.toThrow(/fin_conta_dias_so_no_cartao/);
      await expect(x.query("UPDATE fin_conta SET tipo = 'cofre' WHERE id = $1", [conta])).rejects.toThrow(/não mudam/);
      // O dia da loja (fuso dela): hoje entra; amanhã não.
      await x.query("INSERT INTO fin_conta_saldo_inicial (conta_id, data, valor_centavos, motivo, por) SELECT $1, (clock_timestamp() AT TIME ZONE fuso_horario)::date, 123456, 'Saldo fictício', $2 FROM unidade WHERE id = $3", [conta, pessoa, unidade]);
      await expect(
        x.query("INSERT INTO fin_conta_saldo_inicial (conta_id, data, valor_centavos, motivo, por) SELECT $1, (clock_timestamp() AT TIME ZONE fuso_horario)::date + 1, 1, 'Amanhã', $2 FROM unidade WHERE id = $3", [conta, pessoa, unidade]),
      ).rejects.toThrow(/já passou/);
      await expect(x.query("UPDATE fin_conta_saldo_inicial SET valor_centavos = 1 WHERE conta_id = $1", [conta])).rejects.toThrow(/não pode ser alterado nem apagado/);
      await x.query("UPDATE fin_conta SET ativa = false, atualizado_por = $2 WHERE id = $1", [conta, pessoa]);
      await expect(x.query("INSERT INTO fin_conta_saldo_inicial (conta_id, data, valor_centavos, motivo, por) VALUES ($1, '2026-01-01', 1, 'Desativada', $2)", [conta, pessoa])).rejects.toThrow(/desativada/);
      await expect(x.query("DELETE FROM fin_conta WHERE id = $1", [conta])).rejects.toThrow(/permission denied/);
    });
  });

  it("papéis: a gestão grava; o worker só lê as três tabelas", { timeout: 60_000 }, async () => {
    await c.query(PERMISSOES_DAS_TABELAS);
    for (const t of TABELAS) {
      const [p] = await q<{ ler: boolean; inserir: boolean; mudar: boolean; apagar: boolean }>(
        "SELECT has_table_privilege('erp_worker', $1, 'SELECT') AS ler, has_table_privilege('erp_worker', $1, 'INSERT') AS inserir, has_table_privilege('erp_worker', $1, 'UPDATE') AS mudar, has_table_privilege('erp_worker', $1, 'DELETE') AS apagar",
        [t],
      );
      expect(p, t).toEqual({ ler: true, inserir: false, mudar: false, apagar: false });
      const [g] = await q<{ inserir: boolean; mudar: boolean; apagar: boolean }>(
        "SELECT has_table_privilege('erp_app', $1, 'INSERT') AS inserir, has_table_privilege('erp_app', $1, 'UPDATE') AS mudar, has_table_privilege('erp_app', $1, 'DELETE') AS apagar",
        [t],
      );
      expect(g, t).toEqual({ inserir: true, mudar: true, apagar: false });
    }
    await comoPapel("erp_worker", async (x) => {
      expect((await x.query("SELECT 1 FROM fin_categoria LIMIT 1")).rows).toHaveLength(1);
      await expect(x.query("INSERT INTO fin_categoria (tipo, nome, ordem) VALUES ('despesa', 'Do worker M185', 903)")).rejects.toThrow(/permission denied/);
      await expect(x.query("UPDATE fin_conta SET nome = nome")).rejects.toThrow(/permission denied/);
      await expect(x.query("INSERT INTO fin_conta_saldo_inicial (conta_id, data, valor_centavos, motivo, por) VALUES (1, '2026-01-01', 1, 'Worker', 1)")).rejects.toThrow(/permission denied/);
    });
  });

  it("com dados, a volta é recusada (plano inicial mudado, categoria sem autor, conta gravada ao mesmo tempo); num banco novo sem dados, volta", { timeout: 120_000 }, async () => {
    // Este banco tem contas, saldo e categorias criadas pelos testes de cima.
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0185 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
    // Banco novo: uma categoria do plano inicial renomeada por SQL direto (sem autor) já segura a volta.
    await recomecar();
    await q("UPDATE fin_categoria SET nome = 'Aluguel da loja' WHERE chave = 'ocupacao.aluguel'");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0185 não volta/);
    // Banco novo: uma categoria criada por SQL direto, sem autor e com as horas iguais, também segura (não tem chave).
    await recomecar();
    await q("INSERT INTO fin_categoria (tipo, nome, ordem, criado_em, atualizado_em) VALUES ('despesa', 'Sem autor M185', 904, now(), now())");
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0185 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
    // Banco novo: uma conta gravada ao mesmo tempo (transação aberta noutra conexão). A volta trava as tabelas antes de
    // conferir: espera a outra terminar e é recusada, em vez de não ver a conta e apagá-la.
    await recomecar();
    const b = await base();
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query("INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES ($1, 'banco', 'Ao mesmo tempo M185', $2, $2)", [b.unidade, b.pessoa]);
      const pidOutra = (await outra.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]!.pid;
      const voltar = reverterUltima(URL, calado).then(
        (v) => `voltou ${v}`,
        (e: Error) => e.message,
      );
      let esperando = false;
      for (let i = 0; i < 200 && !esperando; i++) {
        esperando = (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND pid <> $1 AND pid <> pg_backend_pid()", [pidOutra]))[0]!.n > 0;
        if (!esperando) await new Promise((r) => setTimeout(r, 25));
      }
      expect(esperando).toBe(true);
      await outra.query("COMMIT");
      expect(await voltar).toMatch(/A 0185 não volta/);
    } finally {
      await outra.end();
    }
    expect(await q("SELECT nome FROM fin_conta")).toEqual([{ nome: "Ao mesmo tempo M185" }]);
    // Banco novo sem mudança nenhuma: volta, e o plano inicial sai junto.
    await recomecar();
    expect(await reverterUltima(URL, calado)).toBe("0185");
    expect(await tabelas()).toEqual([]);
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
  });
});
