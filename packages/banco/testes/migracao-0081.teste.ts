/**
 * Migração 0081 (matrícula e CPF do funcionário, decisão 0063), com o executor de verdade (migrar / reverterUltima), num
 * banco só deste arquivo, ao lado do banco de teste (ex.: erp_teste -> erp_m0081_teste), apagado no fim:
 *   - ida: os logins só de números viram "antigo.N" (ou "antigo.N.<id>"), com registro na auditoria; a matrícula na ordem
 *     de cadastro (o autor técnico sem); depois o banco recusa login só de números e o técnico com senha;
 *   - volta sem CPF: os logins voltam ao nome antigo (registrado), a matrícula e as travas somem;
 *   - ida de novo: a matrícula é dada outra vez na ordem de cadastro, SEM buracos (quem recebeu um número depois de um
 *     cadastro desfeito pode ganhar outro: a volta não garante o mesmo número);
 *   - volta com CPF gravado: recusada, e a 0081 continua aplicada.
 * As migrações que vieram depois da 0081 (ex.: 0082) são desfeitas antes de cada volta e refeitas junto em cada ida.
 * Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0081_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
/** As migrações depois da 0081 (da mais nova para a mais antiga), desfeitas no começo. */
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
const aplicadas = async () => (await q<{ versao: string }>("SELECT versao FROM migracao_aplicada ORDER BY versao DESC LIMIT 1"))[0]?.versao;
const temColuna = async () => (await q("SELECT 1 FROM information_schema.columns WHERE table_name = 'usuario' AND column_name = 'matricula'")).length === 1;
/** Pessoas (sem os autores técnicos: o da loja online e, desde a 0118, o do totem) na ordem de cadastro, com login e matrícula. */
const pessoas = async () =>
  q<{ nome: string; login: string; matricula: number | null }>(
    `SELECT nome, login, ${(await temColuna()) ? "matricula" : "NULL::int AS matricula"} FROM usuario WHERE login NOT IN ('sistema.loja_online', 'sistema.totem') ORDER BY criado_em, id`,
  );

/** Ida: aplica a 0081 e as que vieram depois dela. */
const ida = async () => expect(await migrar(URL, calado)).toEqual(["0081", ...[...depois].reverse()]);
/** Desfaz as que vieram depois da 0081 (ficam pendentes) e tenta desfazer a 0081. */
const volta = async () => {
  for (const v of depois) expect(await reverterUltima(URL, calado)).toBe(v);
  return reverterUltima(URL, calado);
};

beforeAll(async () => {
  // Banco novo com TODAS as migrações (a 0081 inclusive) e, logo, a volta da 0081 (sem CPF: aceita). Fica como um banco
  // que ainda não tinha a 0081.
  await recriarBancoDeTeste(URL);
  for (let v = await reverterUltima(URL, calado); v !== "0081"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0081").toBe(true);
    depois.push(v!);
  }
  c = new pg.Client({ connectionString: URL });
  await c.connect();
}, 120_000);

afterAll(async () => {
  await c?.end();
  const admin = new globalThis.URL(URL);
  const nome = decodeURIComponent(admin.pathname.slice(1));
  admin.pathname = "/postgres";
  const a = new pg.Client({ connectionString: admin.href });
  await a.connect();
  try {
    await a.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
  } finally {
    await a.end();
  }
});

describe("migração 0081: ida, volta e ida", () => {
  it("ida, volta sem CPF, ida de novo e volta recusada com CPF", async () => {
    expect(await aplicadas()).not.toBe("0081");
    expect(await temColuna()).toBe(false);
    // Como um banco de antes da 0081: gente com login só de números, um deles igual à matrícula que outra pessoa vai
    // receber ("2"), um com zeros ("0007") e um cujo "antigo.55" já existe.
    const cadastro = async (nome: string, login: string, minuto: number) =>
      (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash, criado_em) VALUES ($1, $2, 'x', now() - make_interval(mins => $3)) RETURNING id", [nome, login, 100 - minuto]))[0]!.id;
    await cadastro("Primeira", "primeira.pessoa", 1);
    const dois = await cadastro("Login dois", "2", 2);
    const sete = await cadastro("Login sete", "0007", 3);
    await cadastro("Já antigo", "antigo.55", 4);
    const cinquenta = await cadastro("Login cinquenta e cinco", "55", 5);

    // 1. Ida.
    await ida();
    expect(await pessoas()).toEqual([
      { nome: "Primeira", login: "primeira.pessoa", matricula: 1 },
      { nome: "Login dois", login: "antigo.2", matricula: 2 },
      { nome: "Login sete", login: "antigo.0007", matricula: 3 },
      { nome: "Já antigo", login: "antigo.55", matricula: 4 },
      { nome: "Login cinquenta e cinco", login: `antigo.55.${cinquenta}`, matricula: 5 },
    ]);
    const registros = await q<{ usuario_id: number | null; alvo_id: string; detalhes: Record<string, string> }>(
      "SELECT usuario_id, alvo_id, detalhes FROM auditoria WHERE detalhes->>'operacao' = 'renomear_login' ORDER BY id",
    );
    expect(registros).toEqual([
      { usuario_id: null, alvo_id: String(dois), detalhes: { operacao: "renomear_login", motivo: "so_numeros", migracao: "0081", loginAntes: "2", loginDepois: "antigo.2" } },
      { usuario_id: null, alvo_id: String(sete), detalhes: { operacao: "renomear_login", motivo: "so_numeros", migracao: "0081", loginAntes: "0007", loginDepois: "antigo.0007" } },
      { usuario_id: null, alvo_id: String(cinquenta), detalhes: { operacao: "renomear_login", motivo: "so_numeros", migracao: "0081", loginAntes: "55", loginDepois: `antigo.55.${cinquenta}` } },
    ]);
    // As travas novas valem.
    await expect(q("INSERT INTO usuario (nome, login) VALUES ('Novo', '123')")).rejects.toThrow(/usuario_login_com_letra/);
    await expect(q("UPDATE usuario SET senha_hash = 'x' WHERE login = 'sistema.loja_online'")).rejects.toThrow(/usuario_tecnico_nao_entra/);
    expect((await q<{ matricula: number | null }>("SELECT matricula FROM usuario WHERE login = 'sistema.loja_online'"))[0]!.matricula).toBeNull();

    // Um cadastro desfeito gasta um número e deixa um buraco (a tentativa recusada acima também gastou um: o banco dá o
    // número antes de conferir o resto). São 6 e 7; o próximo recebe 8.
    await c.query("BEGIN");
    await c.query("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Desfeito', 'desfeito.pessoa', 'x')");
    await c.query("ROLLBACK");
    await q("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Depois do buraco', 'depois.buraco', 'x')");
    expect((await pessoas()).at(-1)).toEqual({ nome: "Depois do buraco", login: "depois.buraco", matricula: 8 });

    // 2. Volta sem CPF: aceita; os logins voltam ao nome antigo (com registro); a matrícula e as travas somem.
    expect(await volta()).toBe("0081");
    expect(await temColuna()).toBe(false);
    expect((await pessoas()).map((p) => p.login)).toEqual(["primeira.pessoa", "2", "0007", "antigo.55", "55", "depois.buraco"]);
    const voltas = await q<{ detalhes: Record<string, string> }>("SELECT detalhes FROM auditoria WHERE detalhes->>'motivo' = 'volta_da_0081' ORDER BY id");
    expect(voltas.map((v) => [v.detalhes.loginAntes, v.detalhes.loginDepois])).toEqual([
      ["antigo.2", "2"],
      ["antigo.0007", "0007"],
      [`antigo.55.${cinquenta}`, "55"],
    ]);
    for (const t of ["usuario_cpf"]) expect(await q("SELECT 1 FROM information_schema.tables WHERE table_name = $1", [t])).toEqual([]);
    expect(await q("SELECT 1 FROM pg_proc WHERE proname IN ('usuario_tecnico_guardar', 'usuario_tecnico_sem_pessoa', 'usuario_matricula_guardar', 'usuario_cpf_so_encerra')")).toEqual([]);

    // 3. Ida de novo: renomeia outra vez e numera de novo na ordem de cadastro, sem buraco: "Depois do buraco" era 8 e
    //    agora é 6 (a volta não garante o mesmo número; por isso ela só serve em desenvolvimento).
    await ida();
    expect(await pessoas()).toEqual([
      { nome: "Primeira", login: "primeira.pessoa", matricula: 1 },
      { nome: "Login dois", login: "antigo.2", matricula: 2 },
      { nome: "Login sete", login: "antigo.0007", matricula: 3 },
      { nome: "Já antigo", login: "antigo.55", matricula: 4 },
      { nome: "Login cinquenta e cinco", login: `antigo.55.${cinquenta}`, matricula: 5 },
      { nome: "Depois do buraco", login: "depois.buraco", matricula: 6 },
    ]);

    // 4. Com CPF gravado, a volta é recusada e nada muda.
    const por = (await q<{ id: number }>("SELECT id FROM usuario WHERE login = 'primeira.pessoa'"))[0]!.id;
    await q("INSERT INTO usuario_cpf (usuario_id, cpf_resumo, cpf_cifrado, por) VALUES ($1, repeat('c', 64), 'v1.a.b.c', $1)", [por]);
    await expect(volta()).rejects.toThrow(/A 0081 não volta: há CPF de funcionário gravado/);
    expect(await aplicadas()).toBe("0081");
    expect(await temColuna()).toBe(true);
    expect((await pessoas()).map((p) => p.login)).toContain("antigo.2");
  }, 120_000);
});
