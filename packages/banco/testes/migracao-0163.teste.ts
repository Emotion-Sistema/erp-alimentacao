/**
 * Migração 0163 ("Chamar atendente" do totem; decisão 0066, H25), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim: a ida cria a tabela dos chamados (nasce aberto, só é encerrado uma vez, com a hora do banco; nada se
 * apaga) e a função estreita do totem (SECURITY DEFINER, caminho de busca fixo, só para o erp_totem); a gestão lê e só marca
 * o "atendido"; o worker e a loja não leem; a volta sem dados tira tudo; ida de novo; com um chamado gravado, a volta é
 * recusada (RC-17). Só dados fictícios.
 */
import pg from "pg";
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0163");

const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = 'totem_chamado'")).map((x) => x.t);
const funcoes = async () =>
  (await q<{ f: string }>("SELECT proname AS f FROM pg_proc WHERE proname IN ('totem_chamado_abrir', 'totem_chamado_so_encerra') ORDER BY 1")).map((x) => x.f);

describe("migração 0163: chamar atendente pelo totem", () => {
  it("ida, volta sem dados, ida de novo, permissões e volta recusada com um chamado", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    const unidade = (
      await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0163', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0163' FROM e RETURNING id`)
    )[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0163', 'x') RETURNING id"))[0]!.id;
    const totem = (await q<{ id: number }>("INSERT INTO totem (unidade_id, nome, criado_por) VALUES ($1, 'Totem 0163', $2) RETURNING id", [unidade, pessoa]))[0]!.id;
    const codigo = (await q<{ id: string }>("INSERT INTO totem_codigo (totem_id, sal, resumo, criado_por) VALUES ($1, $2, $3, $4) RETURNING id", [totem, Buffer.alloc(16, 1), Buffer.alloc(32, 2), pessoa]))[0]!.id;
    const resumo = "cd".repeat(32);
    await q("UPDATE totem SET pareado_em = now(), pareado_por = $2, token_resumo = $3, codigo_id = $4 WHERE id = $1", [totem, pessoa, resumo, codigo]);

    // 1. Ida, volta sem dados, ida de novo.
    await ida();
    expect(await tabelas()).toEqual(["totem_chamado"]);
    // Com uma venda parada segurando a linha da pessoa, a volta desiste em 5 segundos (lock_timeout) em vez de esperar para sempre.
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      await outra.query("BEGIN");
      await outra.query("SELECT 1 FROM usuario WHERE id = $1 FOR KEY SHARE", [pessoa]);
      await expect(reverterUltima(URL, calado)).rejects.toThrow(/lock timeout/);
      await outra.query("ROLLBACK");
    } finally {
      await outra.end();
    }
    expect(await tabelas()).toEqual(["totem_chamado"]);
    expect(await reverterUltima(URL, calado)).toBe("0163");
    expect(await tabelas()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    await ida();
    expect(await funcoes()).toEqual(["totem_chamado_abrir", "totem_chamado_so_encerra"]);

    // 2. Permissões.
    const f = await q<{ definer: boolean; config: string[]; publico: boolean; totem: boolean; app: boolean; worker: boolean; loja: boolean }>(
      `SELECT p.prosecdef AS definer, p.proconfig AS config, has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
         has_function_privilege('erp_totem', p.oid, 'EXECUTE') AS totem, has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app,
         has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker, has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja
       FROM pg_proc p WHERE p.proname = 'totem_chamado_abrir'`,
    );
    expect(f).toEqual([{ definer: true, config: ["search_path=pg_catalog, public, pg_temp"], publico: false, totem: true, app: false, worker: false, loja: false }]);
    const tab = async (papel: string, priv: string) => (await q<{ ok: boolean }>("SELECT has_table_privilege($1, 'totem_chamado', $2) AS ok", [papel, priv]))[0]!.ok;
    const col = async (c: string, priv: string) => (await q<{ ok: boolean }>("SELECT has_column_privilege('erp_app', 'totem_chamado', $1, $2) AS ok", [c, priv]))[0]!.ok;
    expect(await tab("erp_app", "SELECT")).toBe(true);
    for (const [papel, priv] of [["erp_app", "INSERT"], ["erp_app", "DELETE"], ["erp_worker", "SELECT"], ["erp_loja", "SELECT"], ["erp_totem", "SELECT"], ["erp_totem", "INSERT"], ["erp_totem", "UPDATE"]] as const)
      expect(await tab(papel, priv), `${papel} ${priv}`).toBe(false);
    expect(await col("fim", "UPDATE")).toBe(true);
    expect(await col("atendido_por", "UPDATE")).toBe(true);
    for (const c of ["fim_em", "criado_em", "totem_id", "tela"]) expect(await col(c, "UPDATE"), c).toBe(false);

    // 3. A função: o chamado, o aviso, e o toque de novo; a hora do banco no nascer e no fim.
    expect((await q<{ situacao: string }>("SELECT situacao FROM totem_chamado_abrir($1, 'pix')", [resumo]))[0]!.situacao).toBe("chamado");
    expect((await q<{ situacao: string }>("SELECT situacao FROM totem_chamado_abrir($1, 'pix')", [resumo]))[0]!.situacao).toBe("ja_chamado");
    expect(await q("SELECT para_cargos FROM aviso WHERE tipo = 'totem.chamado'")).toEqual([{ para_cargos: ["atendente", "supervisor"] }]);
    await expect(q("INSERT INTO totem_chamado (totem_id, unidade_id, criado_em, fim, fim_em) VALUES ($1, $2, now(), 'atendido', now())", [totem, unidade])).rejects.toThrow(/nasce aberto/);
    const hora = await q<{ agora: boolean }>("INSERT INTO totem_chamado (totem_id, unidade_id, criado_em) VALUES ($1, $2, '2000-01-01') ON CONFLICT DO NOTHING RETURNING criado_em > now() - interval '1 minute' AS agora", [totem, unidade]);
    expect(hora).toEqual([]); // já há um aberto: o índice único segura
    await q("UPDATE totem_chamado SET fim = 'atendido', atendido_por = $1", [pessoa]);
    expect((await q<{ ok: boolean }>("SELECT fim_em > now() - interval '1 minute' AND fim_em >= criado_em AS ok FROM totem_chamado"))[0]!.ok).toBe(true);
    await expect(q("DELETE FROM totem_chamado")).rejects.toThrow(/só de inserção/);
    await expect(q("TRUNCATE totem_chamado")).rejects.toThrow();

    // 4. Volta com um chamado: recusada; a 0163 continua aplicada.
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0163 não volta/);
    expect(await tabelas()).toEqual(["totem_chamado"]);
  });
});
