import { readdir, readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { nomeDoBancoNaUrl } from "./banco-de-teste";

const PASTA = join(dirname(fileURLToPath(import.meta.url)), "..", "migracoes");
const TRAVA = 4815162342; // trava consultiva: duas execuções ao mesmo tempo esperam uma a outra

interface Migracao {
  versao: string;
  nome: string;
  subir: string;
  descer: string | null;
}

export async function listarMigracoes(): Promise<Migracao[]> {
  const arquivos = (await readdir(PASTA)).sort();
  const lista: Migracao[] = [];
  for (const arq of arquivos) {
    const m = /^(\d{4})_(.+)\.up\.sql$/.exec(arq);
    if (!m) continue;
    const [, versao, nome] = m as unknown as [string, string, string];
    const descerArq = `${versao}_${nome}.down.sql`;
    lista.push({
      versao,
      nome,
      subir: await readFile(join(PASTA, arq), "utf8"),
      descer: arquivos.includes(descerArq) ? await readFile(join(PASTA, descerArq), "utf8") : null,
    });
  }
  return lista;
}

async function comTrava<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("SELECT pg_advisory_lock($1)", [TRAVA]);
    await c.query(`CREATE TABLE IF NOT EXISTS migracao_aplicada (
      versao text PRIMARY KEY, nome text NOT NULL, aplicada_em timestamptz NOT NULL DEFAULT now())`);
    return await fn(c);
  } finally {
    await c.query("SELECT pg_advisory_unlock($1)", [TRAVA]).catch(() => undefined);
    await c.end();
  }
}

/** Aplica, em ordem, as migrações ainda não aplicadas. Cada uma em sua transação. */
export async function migrar(url: string, log = console.log): Promise<string[]> {
  return aplicar(url, await listarMigracoes(), log);
}

/**
 * SÓ PARA TESTES: aplica, em ordem, as migrações ainda não aplicadas até a versão `ate` (inclusive), e para. É o `migrar` de
 * sempre com a lista cortada: cada teste de migração vai até a sua e volta só a sua, sem aplicar e desfazer todas as que vieram
 * depois (que são mais a cada PR). Recusa banco que não termina em "_teste" e versão que não existe. Não é usado pela linha de
 * comando (cli.ts), pelo servidor nem pelo worker: o `migrar` de produção aplica sempre todas.
 */
export async function migrarAteDeTeste(url: string, ate: string, log = console.log): Promise<string[]> {
  // O NOME do banco (não a URL inteira): `?application_name=x_teste` num banco de produção não passa (revisão do PR 794, L5).
  if (!/_teste$/.test(nomeDoBancoNaUrl(url))) throw new Error("Por segurança, migrar até uma versão só existe para banco de teste (o nome termina em _teste).");
  const todas = await listarMigracoes();
  if (!todas.some((m) => m.versao === ate)) throw new Error(`Migração ${ate} não existe.`);
  return aplicar(url, todas.filter((m) => m.versao <= ate), log);
}

async function aplicar(url: string, todas: Migracao[], log: (texto: string) => void): Promise<string[]> {
  return comTrava(url, async (c) => {
    const feitas = new Set((await c.query("SELECT versao FROM migracao_aplicada")).rows.map((r) => r.versao));
    const aplicadas: string[] = [];
    for (const m of todas) {
      if (feitas.has(m.versao)) continue;
      await c.query("BEGIN");
      try {
        await c.query(m.subir);
        await c.query("INSERT INTO migracao_aplicada (versao, nome) VALUES ($1, $2)", [m.versao, m.nome]);
        await c.query("COMMIT");
      } catch (e) {
        await c.query("ROLLBACK");
        throw new Error(`Migração ${m.versao}_${m.nome} falhou: ${(e as Error).message}`, { cause: e });
      }
      log(`migração aplicada: ${m.versao}_${m.nome}`);
      aplicadas.push(m.versao);
    }
    return aplicadas;
  });
}

/** Reverte a última migração aplicada. Recusado em produção. */
export async function reverterUltima(url: string, log = console.log): Promise<string | null> {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Reversão de migração em produção exige procedimento manual (skill migracao-segura).");
  }
  const todas = await listarMigracoes();
  return comTrava(url, async (c) => {
    const r = await c.query("SELECT versao FROM migracao_aplicada ORDER BY versao DESC LIMIT 1");
    const versao: string | undefined = r.rows[0]?.versao;
    if (!versao) return null;
    const m = todas.find((x) => x.versao === versao);
    if (!m?.descer) throw new Error(`Migração ${versao} não tem arquivo de reversão.`);
    await c.query("BEGIN");
    try {
      if (process.env.ERP_CONFIRMO_APAGAR_AUDITORIA === "sim") {
        await c.query("SET LOCAL erp.confirmo_apagar_auditoria = 'sim'");
      }
      await c.query(m.descer);
      await c.query("DELETE FROM migracao_aplicada WHERE versao = $1", [versao]);
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    }
    log(`migração revertida: ${m.versao}_${m.nome}`);
    return versao;
  });
}

/** Apaga TUDO e recria o esquema. Só aceita banco cujo nome termina em _teste. */
/** Cria o banco de teste se ele ainda não existe (ex.: no CI). Só para nomes terminados em _teste. */
async function criarBancoSeFaltar(url: string): Promise<void> {
  const endereco = new URL(url);
  const nome = decodeURIComponent(endereco.pathname.slice(1));
  if (!/^[a-z0-9_]+_teste$/.test(nome)) throw new Error("Nome de banco de teste inválido.");
  endereco.pathname = "/postgres";
  const c = new pg.Client({ connectionString: endereco.toString() });
  await c.connect();
  try {
    const existe = await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [nome]);
    if (existe.rowCount === 0) await c.query(`CREATE DATABASE "${nome}"`);
  } finally {
    await c.end();
  }
}

/** `ate` (só testes de migração): aplica só até essa versão (`migrarAteDeTeste`); sem ela, todas, com o `migrar` de sempre. */
export async function recriarBancoDeTeste(url: string, ate?: string): Promise<void> {
  if (!/_teste(\?|$)/.test(url)) throw new Error("Por segurança, o banco de teste precisa terminar em _teste.");
  await criarBancoSeFaltar(url);
  // Apagar o esquema trava cada objeto dele numa transação só (perto de 2 mil travas). A tabela de travas do PostgreSQL é
  // UMA para o servidor inteiro (max_locks_per_transaction x max_connections; 6.400 no padrão): na máquina com várias
  // obras ao mesmo tempo, cada uma recriando o seu banco de teste, as travas de todas somadas passam disso e o PostgreSQL
  // recusa com "out of shared memory" (53200; visto em 19/12/2026 com três sessões juntas). Não é erro do banco de teste:
  // espera as outras soltarem e tenta de novo (até 6 vezes, com espera crescente). Outro erro sobe na hora.
  for (let tentativa = 1; ; tentativa++) {
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    try {
      await c.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
      break;
    } catch (e) {
      if ((e as { code?: string }).code !== "53200" || tentativa >= 6) throw e;
      await new Promise((ok) => setTimeout(ok, 1000 * tentativa));
    } finally {
      await c.end();
    }
  }
  if (ate === undefined) await migrar(url, () => undefined);
  else await migrarAteDeTeste(url, ate, () => undefined);
}

/** Nome de banco de treino (E24, decisão 0050): termina em "treino" (erp_treino) ou, nos testes, em "treino_teste". */
const NOME_DE_TREINO = /^[a-z0-9_]*treino(_teste)?$/;

function nomeDoTreino(url: string): { nome: string; admin: string } {
  const endereco = new URL(url);
  const nome = decodeURIComponent(endereco.pathname.slice(1));
  if (!NOME_DE_TREINO.test(nome)) throw new Error(`Por segurança, o banco de treino precisa terminar em "treino" (recebido: "${nome}").`);
  endereco.pathname = "/postgres";
  return { nome, admin: endereco.toString() };
}

/** O banco de treino já existe? (Para guardar quem já fez o roteiro antes de recriar.) */
export async function bancoDeTreinoExiste(url: string): Promise<boolean> {
  const { nome, admin } = nomeDoTreino(url);
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  try {
    return (await c.query("SELECT 1 FROM pg_database WHERE datname = $1", [nome])).rowCount === 1;
  } finally {
    await c.end();
  }
}

/**
 * Apaga e recria o banco de TREINO na máquina local (`pnpm treino`) e aplica as migrações. Só aceita nome de banco de
 * treino; quem chama confere antes a trava do treino (packages/dominio/src/treino.ts). No servidor o banco do treino
 * mora num contêiner próprio e é recriado apagando o volume dele (`erp treino zerar`).
 */
export async function recriarBancoDeTreino(url: string): Promise<void> {
  const { nome, admin } = nomeDoTreino(url);
  const c = new pg.Client({ connectionString: admin });
  await c.connect();
  try {
    // O nome passou pela expressão acima: só letras minúsculas, números e "_".
    await c.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
    await c.query(`CREATE DATABASE "${nome}"`);
  } finally {
    await c.end();
  }
  await migrar(url, () => undefined);
}
