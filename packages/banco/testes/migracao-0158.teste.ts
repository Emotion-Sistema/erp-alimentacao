/**
 * Migração 0158 (o "Acompanhe" público sem conta; decisão 0076), com o executor de verdade, num banco só deste arquivo,
 * apagado no fim: a ida cria a tabela dos links (só de inserção), a regra da validade e a leitura estreita da loja (SECURITY
 * DEFINER, caminho de busca fixo, só para a loja; a regra com o instante, de ninguém); a validade (dia da senha no fuso da
 * unidade, 2 h depois do fim); a volta sem dados tira tudo; com link dado, a volta é recusada (RC-17). O comportamento com
 * pedidos de verdade está em packages/dominio/testes/acompanhe.teste.ts. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida, semGatilhos } = bancoDaMigracao("0158");

const tabela = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = 'pedido_acompanhe'")).map((x) => x.t);
const funcoes = async () =>
  (
    await q<{ nome: string; definidora: boolean; config: string[] | null; publico: boolean; loja: boolean; app: boolean; worker: boolean; totem: boolean }>(
      `SELECT proname AS nome, prosecdef AS definidora, proconfig AS config, has_function_privilege('public', oid, 'EXECUTE') AS publico,
         has_function_privilege('erp_loja', oid, 'EXECUTE') AS loja, has_function_privilege('erp_app', oid, 'EXECUTE') AS app,
         has_function_privilege('erp_worker', oid, 'EXECUTE') AS worker, has_function_privilege('erp_totem', oid, 'EXECUTE') AS totem
       FROM pg_proc WHERE proname IN ('acompanhe_do_link', 'acompanhe_do_link_em', 'pedido_acompanhe_vale') ORDER BY proname`,
    )
  );
const CAMINHO = ["search_path=pg_catalog, public, pg_temp"];

/** Um pedido fictício enviado à cozinha num instante dado, com a senha dada pelo miolo (pedido_senha_dar, 0123). */
async function pedidoComSenha(em: string, n: number): Promise<number> {
  const u = (
    await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0158 ${n}', 'Fictícia') RETURNING id)
      INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0158' FROM e RETURNING id`)
  )[0]!.id;
  const pessoa = (await q<{ id: number }>(`INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0158.${n}', 'x') RETURNING id`))[0]!.id;
  const p = (await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em) VALUES ($1, 'balcao', 'Cliente', 'loja', $2, $3) RETURNING id", [u, pessoa, em]))[0]!.id;
  await q("INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, criada_em, enviada_por, enviada_em) VALUES ($1, 1, 'enviada', $2, $3, $2, $3)", [p, pessoa, em]);
  await q("SELECT pedido_senha_dar($1, $2)", [p, em]);
  return p;
}
const vale = async (p: number, agora: string) => (await q<{ v: boolean }>("SELECT pedido_acompanhe_vale($1, $2) AS v", [p, agora]))[0]!.v;
const R = (c: string, n: number) => "\\x" + c.repeat(n); // n bytes de "c" (dois dígitos)

describe("migração 0158: o Acompanhe público sem conta", () => {
  it("ida, volta sem dados e ida de novo; com link dado, a volta é recusada", { timeout: 120_000 }, async () => {
    expect(await tabela()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    await ida();
    expect(await tabela()).toEqual(["pedido_acompanhe"]);
    expect(await funcoes()).toEqual([
      { nome: "acompanhe_do_link", definidora: true, config: CAMINHO, publico: false, loja: true, app: false, worker: false, totem: false },
      { nome: "acompanhe_do_link_em", definidora: true, config: CAMINHO, publico: false, loja: false, app: false, worker: false, totem: false },
      // A regra comum (sem SECURITY DEFINER): a gestão chama ao dar o link; a loja só por dentro da leitura estreita.
      { nome: "pedido_acompanhe_vale", definidora: false, config: CAMINHO, publico: false, loja: false, app: true, worker: true, totem: false },
    ]);
    for (const papel of ["erp_loja", "erp_totem", "erp_worker", "erp_site"])
      expect((await q<{ ok: boolean }>("SELECT has_table_privilege($1, 'pedido_acompanhe', 'SELECT') AS ok", [papel]))[0]!.ok, papel).toBe(false);
    expect(await reverterUltima(URL, calado)).toBe("0158");
    expect(await tabela()).toEqual([]);
    expect(await funcoes()).toEqual([]);
    await ida();

    // Com um link dado, a volta é recusada (o histórico não se apaga); sem ele, volta.
    const p = await pedidoComSenha("2026-06-10T12:00:00-03:00", 1);
    await q("INSERT INTO pedido_acompanhe (pedido_id, sal, resumo) VALUES ($1, $2, $3)", [p, R("ab", 16), R("cd", 32)]);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0158 não volta/);
    expect(await tabela()).toEqual(["pedido_acompanhe"]);
    await semGatilhos("DELETE FROM pedido_acompanhe");
    expect(await reverterUltima(URL, calado)).toBe("0158");
    await ida();
  });

  it("a tabela: um link por pedido, resumo único, tamanhos certos, só de inserção", async () => {
    const p = await pedidoComSenha("2026-06-10T12:00:00-03:00", 2);
    await q("INSERT INTO pedido_acompanhe (pedido_id, sal, resumo) VALUES ($1, $2, $3)", [p, R("01", 16), R("02", 32)]);
    await expect(q("INSERT INTO pedido_acompanhe (pedido_id, sal, resumo) VALUES ($1, $2, $3)", [p, R("03", 16), R("04", 32)])).rejects.toThrow(/duplicate key/);
    const outro = await pedidoComSenha("2026-06-10T12:00:00-03:00", 3);
    await expect(q("INSERT INTO pedido_acompanhe (pedido_id, sal, resumo) VALUES ($1, $2, $3)", [outro, R("05", 16), R("02", 32)])).rejects.toThrow(/duplicate key/);
    await expect(q("INSERT INTO pedido_acompanhe (pedido_id, sal, resumo) VALUES ($1, $2, $3)", [outro, R("05", 15), R("06", 32)])).rejects.toThrow(/check/);
    await expect(q("INSERT INTO pedido_acompanhe (pedido_id, sal, resumo) VALUES ($1, $2, $3)", [outro, R("05", 16), R("06", 31)])).rejects.toThrow(/check/);
    await expect(q("UPDATE pedido_acompanhe SET sal = $2 WHERE pedido_id = $1", [p, R("07", 16)])).rejects.toThrow(/não pode ser alterado/);
    await expect(q("DELETE FROM pedido_acompanhe WHERE pedido_id = $1", [p])).rejects.toThrow(/não pode ser alterado/);
    await expect(q("TRUNCATE pedido_acompanhe")).rejects.toThrow();
    await semGatilhos("DELETE FROM pedido_acompanhe");
  });

  it("com uma venda parada em pedido, a ida desiste em 5 segundos e volta inteira (lock timeout); depois dela, entra; a volta também desiste", { timeout: 60_000 }, async () => {
    expect(await reverterUltima(URL, calado)).toBe("0158");
    expect(await tabela()).toEqual([]);
    const p = await pedidoComSenha("2026-06-10T12:00:00-03:00", 5);
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    try {
      // A venda parada: uma transação aberta que abriu um pedido (a chave estrangeira nova pede a vez na tabela pedido).
      await outra.query("BEGIN");
      await outra.query("INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) SELECT unidade_id, 'balcao', 'Cliente', 'loja', aberto_por FROM pedido WHERE id = $1", [p]);
      const antes = Date.now();
      await expect(ida()).rejects.toThrow(/lock timeout/);
      expect(Date.now() - antes).toBeLessThan(30_000);
      expect(await tabela()).toEqual([]);
      await outra.query("COMMIT");
      await ida();
      expect(await tabela()).toEqual(["pedido_acompanhe"]);
      // A volta, com outra venda parada: também desiste e não tira nada.
      await outra.query("BEGIN");
      await outra.query("INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) SELECT unidade_id, 'balcao', 'Cliente', 'loja', aberto_por FROM pedido WHERE id = $1", [p]);
      await expect(reverterUltima(URL, calado)).rejects.toThrow(/lock timeout/);
      expect(await tabela()).toEqual(["pedido_acompanhe"]);
      await outra.query("ROLLBACK");
    } finally {
      await outra.end();
    }
  });

  it("a validade (D8): até a meia-noite do dia da senha no fuso da unidade; até 2 h depois do fim; sem senha, nunca", async () => {
    const p = await pedidoComSenha("2026-06-10T21:00:00-03:00", 4);
    expect(await vale(p, "2026-06-10T23:59:59-03:00")).toBe(true);
    expect(await vale(p, "2026-06-11T00:00:00-03:00")).toBe(false);
    await q("UPDATE unidade SET fuso_horario = 'America/Manaus' WHERE id = (SELECT unidade_id FROM pedido WHERE id = $1)", [p]);
    // Em Manaus (uma hora atrás), a meia-noite chega uma hora depois.
    expect(await vale(p, "2026-06-11T00:30:00-03:00")).toBe(true);
    expect(await vale(p, "2026-06-11T01:00:00-03:00")).toBe(false);
    const pessoa = (await q<{ id: number }>("SELECT aberto_por AS id FROM pedido WHERE id = $1", [p]))[0]!.id;
    await q("INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES ($1, 'cancelado', $2, '2026-06-10T21:30:00-03:00')", [p, pessoa]);
    expect(await vale(p, "2026-06-10T23:29:59-03:00")).toBe(true);
    expect(await vale(p, "2026-06-10T23:30:00-03:00")).toBe(false);
    // Sem senha (a mesa, o delivery, o balcão sem a senha): não vale.
    const semSenha = (await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em) SELECT unidade_id, 'balcao', 'Cliente', 'loja', aberto_por, aberto_em FROM pedido WHERE id = $1 RETURNING id", [p]))[0]!.id;
    expect(await vale(semSenha, "2026-06-10T21:00:00-03:00")).toBe(false);
    expect(await vale(2_000_000_000, "2026-06-10T21:00:00-03:00")).toBe(false);
  });
});
