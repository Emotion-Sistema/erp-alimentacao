/**
 * A ordem das migrações não muda o banco (faxina, item 65).
 *
 * Por quê: o número da migração é reservado antes, e o PR do número menor às vezes entra na main depois do maior. O servidor,
 * atualizado a cada PR juntado, aplica na ordem de CHEGADA; o CI e os testes, na ordem do NÚMERO. Se duas migrações fora de
 * ordem mexerem na mesma coisa (a mesma função, por exemplo), o servidor fica diferente do que foi testado, sem aviso.
 *
 * Como: monta um banco em cada ordem e compara os dois por extenso. A ordem de chegada sai sozinha do histórico da main
 * (nenhuma lista para manter); as migrações do branch ou do PR, que ainda não estão nela, entram por último, como no servidor.
 *
 * Falhou? A lista diz o que ficou diferente e quem entrou fora de ordem. O conserto é na migração NOVA (a que ainda não está na
 * main): dar a ela um número maior que o de todas, ou reescrevê-la contando com o que já entrou.
 */
import { afterAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { listarMigracoes } from "../src/migrar";
import { migrar, nomeDoBancoNaUrl, urlDoBancoDeTeste } from "../src/index";
import { copiarDoMolde } from "../src/molde-de-teste";
import { comConexao, retratoDoBanco } from "./retrato";

type Migracao = Awaited<ReturnType<typeof listarMigracoes>>[number];

const RAIZ = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const git = (...args: string[]) => execFileSync("git", args, { cwd: RAIZ, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const comNome = (nome: string) => {
  const u = new URL(urlDoBancoDeTeste());
  u.pathname = `/${nome}`;
  return u.href;
};
const FAMILIA = nomeDoBancoNaUrl(urlDoBancoDeTeste()).replace(/_teste$/, "");
const DO_NUMERO = comNome(`${FAMILIA}_ordemnumero_teste`);
const DA_CHEGADA = comNome(`${FAMILIA}_ordemchegada_teste`);
const apagar = (url: string) => comConexao(comNome("postgres"), (c) => c.query(`DROP DATABASE IF EXISTS "${nomeDoBancoNaUrl(url)}" WITH (FORCE)`));

/** As versões na ordem em que entraram na main, um PR por vez (dentro do mesmo PR, a ordem do número). */
function chegadaNaMain(): string[] {
  let main = "HEAD";
  try {
    main = git("rev-parse", "--verify", "--quiet", "origin/main");
  } catch {
    // Cópia sem a main do GitHub: vale o histórico do que está aqui.
  }
  const nomes = git("log", "--first-parent", "-m", "--no-renames", "--diff-filter=A", "--reverse", "--name-only", "--format=", main, "--", "packages/banco/migracoes");
  const ordem = new Set<string>();
  for (const nome of nomes.split("\n")) {
    const versao = /\/(\d{4})_[^/]+\.up\.sql$/.exec(nome)?.[1];
    if (!versao) continue;
    ordem.delete(versao); // saiu e voltou: vale a última entrada
    ordem.add(versao);
  }
  return [...ordem];
}

/** As migrações do repositório na ordem dada; as que não estão nela ficam no fim, na ordem do número. */
function naOrdem(todas: Migracao[], versoes: string[]): Migracao[] {
  const lugar = new Map(versoes.map((v, i) => [v, i]));
  return [...todas].sort((a, b) => (lugar.get(a.versao) ?? Infinity) - (lugar.get(b.versao) ?? Infinity) || a.versao.localeCompare(b.versao));
}

/** Banco novo com as migrações nesta ordem, cada uma na sua transação, como o executor faz. */
async function montar(url: string, ordem: Migracao[]) {
  await apagar(url);
  await comConexao(comNome("postgres"), (c) => c.query(`CREATE DATABASE "${nomeDoBancoNaUrl(url)}"`));
  await comConexao(url, async (c) => {
    await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public"); // o esquema com o mesmo dono do molde (recriarBancoDeTeste)
    await c.query("CREATE TABLE migracao_aplicada (versao text PRIMARY KEY, nome text NOT NULL, aplicada_em timestamptz NOT NULL DEFAULT now())");
    for (const m of ordem) {
      await c.query("BEGIN");
      try {
        await c.query(m.subir);
      } catch (e) {
        throw new Error(`A migração ${m.versao}_${m.nome} não entra na ordem em que chegou à main: ${(e as Error).message}`, { cause: e });
      }
      await c.query("INSERT INTO migracao_aplicada (versao, nome) VALUES ($1, $2)", [m.versao, m.nome]);
      await c.query("COMMIT");
    }
  });
  // O executor de verdade concorda que não falta nenhuma.
  expect(await migrar(url, () => undefined)).toEqual([]);
}

/** O que um banco tem e o outro não, com o começo de cada definição. */
async function diferencas(numero: string, chegada: string): Promise<string[]> {
  const [n, c] = [await retratoDoBanco(numero), await retratoDoBanco(chegada)];
  const so = (parte: string, onde: string, a: string[], b: string[]) => {
    const tem = new Set(b);
    return a.filter((x) => !tem.has(x)).map((x) => `${parte}, só na ordem ${onde}: ${x.slice(0, 200)}`);
  };
  return (Object.keys(n) as (keyof typeof n)[]).flatMap((p) => [...so(p, "do número", n[p], c[p]), ...so(p, "de chegada", c[p], n[p])]);
}

afterAll(async () => {
  for (const url of [DO_NUMERO, DA_CHEGADA]) await apagar(url);
});

describe("a ordem das migrações", () => {
  it("na ordem em que chegaram à main e na ordem do número, o banco fica igual", { timeout: 180_000 }, async () => {
    const todas = await listarMigracoes();
    const chegada = chegadaNaMain();
    // O histórico completo é o que dá força ao teste: no CI o "testes" baixa a main inteira (fetch-depth: 0 no ci.yml).
    // Numa cópia rasa fora do CI vale o pedaço que houver.
    if (process.env.CI === "true" || git("rev-parse", "--is-shallow-repository") === "false") {
      expect(git("rev-parse", "--is-shallow-repository"), "o CI precisa do histórico inteiro (fetch-depth: 0)").toBe("false");
      expect(chegada.indexOf("0063"), "a 0063 entrou na main depois da 0064").toBeGreaterThan(chegada.indexOf("0064"));
    }
    const ordem = naOrdem(todas, chegada);
    expect(ordem).toHaveLength(todas.length);
    const foraDeOrdem = ordem.filter((m, i) => ordem.slice(0, i).some((x) => x.versao > m.versao)).map((m) => m.versao);

    await copiarDoMolde(DO_NUMERO); // na ordem do número; cria também os papéis do sistema, de que as permissões dependem
    await montar(DA_CHEGADA, ordem);
    expect(await diferencas(DO_NUMERO, DA_CHEGADA), `entraram depois de um número maior: ${foraDeOrdem.join(", ")}`).toEqual([]);
  });

  it("o teste enxerga: duas migrações que trocam a mesma função dão bancos diferentes", { timeout: 60_000 }, async () => {
    const m = (versao: string, subir: string): Migracao => ({ versao, nome: "prova", subir, descer: null });
    const a = m("9001", "CREATE FUNCTION prova() RETURNS int LANGUAGE sql AS 'SELECT 1'; REVOKE ALL ON FUNCTION prova() FROM PUBLIC; CREATE TABLE prova_dado (v text); INSERT INTO prova_dado VALUES ('a')");
    const b = m("9002", "CREATE OR REPLACE FUNCTION prova() RETURNS int LANGUAGE sql AS 'SELECT 2'");
    const c = m("9003", "CREATE OR REPLACE FUNCTION prova() RETURNS int LANGUAGE sql AS 'SELECT 3'; UPDATE prova_dado SET v = 'c'");
    const d = m("9004", "UPDATE prova_dado SET v = 'd'");
    const provar = async (url: string, ordem: Migracao[]) => {
      await copiarDoMolde(url);
      await comConexao(url, async (x) => {
        for (const y of ordem) await x.query(y.subir);
      });
    };
    await provar(DO_NUMERO, [a, b, c, d]);
    await provar(DA_CHEGADA, [a, c, d, b]);
    expect((await diferencas(DO_NUMERO, DA_CHEGADA)).map((x) => x.replace(/\s+/g, " ").slice(0, 60))).toEqual([
      expect.stringMatching(/^funcoes, só na ordem do número: CREATE OR REPLACE FUNCTION/),
      expect.stringMatching(/^funcoes, só na ordem de chegada: CREATE OR REPLACE FUNCTION/),
    ]);
    await provar(DA_CHEGADA, [a, b, d, c]); // agora a função é a mesma e só o conteúdo da linha muda
    expect((await diferencas(DO_NUMERO, DA_CHEGADA)).map((x) => x.split(" | ")[0])).toEqual(["linhas, só na ordem do número: prova_dado", "linhas, só na ordem de chegada: prova_dado"]);
  });
});
