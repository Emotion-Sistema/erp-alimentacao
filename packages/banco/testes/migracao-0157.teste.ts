/**
 * Migração 0157 (a porta da TV de retirada; decisão 0077), com o executor de verdade, num banco só deste arquivo, apagado no
 * fim: a ida cria as três tabelas da TV e as cinco funções estreitas; a volta sem dados tira tudo e deixa o resto como estava
 * (as funções do totem não mudam: a 0157 não mexe em nada que já existia); ida de novo. O banco põe a hora e o prazo do
 * código, deixa parear uma vez, revogar uma vez, e nada se apaga. Com dados, a volta é recusada (RC-17). As permissões dos
 * papéis. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0157");

const TABELAS = ["painel_tv", "painel_tv_codigo", "painel_tv_tentativa"];
const FUNCOES = ["painel_acesso_recusado", "painel_do_token", "painel_fila", "painel_pareamento_tentar", "painel_pareamento_usar"];
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
const funcoes = async () => (await q<{ f: string }>("SELECT proname AS f FROM pg_proc WHERE proname = ANY($1) ORDER BY 1", [FUNCOES])).map((x) => x.f);
/** As funções do totem como estão (a 0157 não pode mudar nenhuma). */
const doTotem = async () =>
  (await q<{ d: string }>("SELECT string_agg(pg_get_functiondef(p.oid), E'\\n' ORDER BY p.proname, p.oid) AS d FROM pg_proc p WHERE p.proname LIKE 'totem\\_%'"))[0]!.d;

describe("migração 0157: a porta da TV", () => {
  it("ida e volta sem dados: tudo some, as funções do totem não mudam; ida de novo", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    const antes = await doTotem();
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await funcoes()).toEqual(FUNCOES);
    expect(await doTotem()).toBe(antes);
    expect(await reverterUltima(URL, calado)).toBe("0157");
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    expect(await doTotem()).toBe(antes);
    await ida();
  });

  it("permissões: o worker e a loja nada; o totem só as funções; a gestão só as colunas dela", async () => {
    for (const papel of ["erp_worker", "erp_loja", "erp_totem"])
      for (const t of TABELAS) expect((await q<{ ok: boolean }>("SELECT has_table_privilege($1, $2, 'SELECT') AS ok", [papel, t]))[0]!.ok, `${papel} ${t}`).toBe(false);
    for (const [col, ok] of [["nome", true], ["token_resumo", false], ["codigo_id", false]] as const)
      expect((await q<{ ok: boolean }>("SELECT has_column_privilege('erp_app', 'painel_tv', $1, 'SELECT') AS ok", [col]))[0]!.ok, col).toBe(ok);
    for (const [col, ok] of [["pareado_em", false], ["token_resumo", false], ["revogado_em", true]] as const)
      expect((await q<{ ok: boolean }>("SELECT has_column_privilege('erp_app', 'painel_tv', $1, 'UPDATE') AS ok", [col]))[0]!.ok, col).toBe(ok);
    for (const col of ["sal", "resumo"]) expect((await q<{ ok: boolean }>("SELECT has_column_privilege('erp_app', 'painel_tv_codigo', $1, 'SELECT') AS ok", [col]))[0]!.ok, col).toBe(false);
    expect((await q<{ ok: boolean }>("SELECT has_table_privilege('erp_app', 'painel_tv_tentativa', 'SELECT') AS ok"))[0]!.ok).toBe(false);
    const f = "painel_fila(text)";
    expect((await q<{ ok: boolean }>("SELECT has_function_privilege('erp_totem', $1, 'EXECUTE') AS ok", [f]))[0]!.ok).toBe(true);
    for (const papel of ["erp_app", "erp_worker", "erp_loja"]) expect((await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, f]))[0]!.ok, papel).toBe(false);
  });

  it("o código: hora e prazo do banco, um aberto por TV; a TV pareia uma vez, revoga uma vez; nada se apaga", async () => {
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M157', 'M157') RETURNING id"))[0]!.id;
    const u = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M157') RETURNING id", [empresa]))[0]!.id;
    const p = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Sócio Fictício', 'socio.ficticio.0157', 'x') RETURNING id"))[0]!.id;
    const tv = (await q<{ id: number }>("INSERT INTO painel_tv (unidade_id, nome, criado_por) VALUES ($1, 'TV da retirada', $2) RETURNING id", [u, p]))[0]!.id;
    const codigo = (
      await q<{ id: string; minutos: number; agora: boolean }>(
        `INSERT INTO painel_tv_codigo (tv_id, sal, resumo, criado_por, criado_em, expira_em) VALUES ($1, '\\x00112233445566778899aabbccddeeff', sha256('x'), $2, now() - interval '1 day', now() + interval '1 year')
         RETURNING id::text AS id, extract(epoch FROM expira_em - criado_em)::int / 60 AS minutos, criado_em > now() - interval '1 minute' AS agora`,
        [tv, p],
      )
    )[0]!;
    expect(codigo).toMatchObject({ minutos: 10, agora: true });
    await expect(q("INSERT INTO painel_tv_codigo (tv_id, sal, resumo, criado_por) VALUES ($1, '\\x00112233445566778899aabbccddeeff', sha256('y'), $2)", [tv, p])).rejects.toThrow(/painel_tv_codigo_aberto/);
    await expect(q("UPDATE painel_tv SET nome = 'Outro nome' WHERE id = $1", [tv])).rejects.toThrow(/não muda/);
    await expect(q("UPDATE painel_tv SET pareado_em = now(), pareado_por = $2, token_resumo = $3, codigo_id = $4 WHERE id = $1", [tv, p, "b".repeat(64), codigo.id])).resolves.toBeDefined();
    await expect(q("UPDATE painel_tv SET token_resumo = $2 WHERE id = $1", [tv, "c".repeat(64)])).rejects.toThrow(/uma vez só/);
    await q("UPDATE painel_tv SET revogado_em = now(), revogado_por = $2 WHERE id = $1", [tv, p]);
    await expect(q("UPDATE painel_tv SET revogado_em = NULL, revogado_por = NULL WHERE id = $1", [tv])).rejects.toThrow(/revogada não muda/);
    await expect(q("DELETE FROM painel_tv WHERE id = $1", [tv])).rejects.toThrow(/só de inserção/);
    await expect(q("DELETE FROM painel_tv_codigo WHERE id = $1", [codigo.id])).rejects.toThrow(/só de inserção/);
    await expect(q("TRUNCATE painel_tv_tentativa")).rejects.toThrow();
    // A fila da TV revogada (o resumo dela): nada sai.
    await expect(q("SELECT * FROM painel_fila($1)", ["b".repeat(64)])).rejects.toThrow(/TV não pareada ou revogada/);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0157 não volta/);
    expect(await tabelas()).toEqual(TABELAS);
  });
});
