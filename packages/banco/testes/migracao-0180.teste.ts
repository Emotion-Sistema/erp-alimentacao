/**
 * Migração 0180 (base do financeiro completo, E30 PR 1, decisão 0079), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim. O banco do arquivo nasce com todas as migrações (a 0180 rodou sem arquivo: o plano inicial, 12
 * grupos e 37 categorias) e a volta de verdade dela, que guardou o plano numa tabela de arquivo. Depois: a ida traz o plano
 * de volta do arquivo; a volta junta no arquivo as linhas novas (nada se perde, o arquivo continua sem apagar); a ida de novo
 * traz tudo de volta, com os mesmos números, e os números novos continuam depois deles. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { bancoDaMigracao } from "./apoio";

const { q, ida, volta } = bancoDaMigracao("0180");

const existe = async (tabela: string) => (await q<{ t: string | null }>("SELECT to_regclass($1)::text AS t", [tabela]))[0]!.t !== null;
const contagem = async (tabela: string) => Number((await q<{ n: string }>(`SELECT count(*) AS n FROM ${tabela}`))[0]!.n);

describe("migração 0180: contas, saldo inicial e plano de contas; ida, volta e ida", () => {
  it("cria com o plano inicial, guarda tudo no arquivo na volta e recria na ida", { timeout: 120_000 }, async () => {
    expect(await existe("fin_conta")).toBe(false);
    // A primeira ida (no molde, sem arquivo) gravou o plano inicial; a volta do preparo o guardou no arquivo.
    expect(await contagem("fin_categoria_arquivo_0180")).toBe(49);
    expect(await contagem("fin_conta_arquivo_0180")).toBe(0);
    await ida();
    // Plano inicial: 12 grupos e 37 categorias; toda categoria com o tipo do grupo; fixas com chave.
    expect(await contagem("fin_categoria")).toBe(49);
    expect(await q("SELECT count(*)::int AS n FROM fin_categoria WHERE pai_id IS NULL")).toEqual([{ n: 12 }]);
    expect(await q("SELECT count(*)::int AS n FROM fin_categoria c JOIN fin_categoria g ON g.id = c.pai_id WHERE c.tipo <> g.tipo")).toEqual([{ n: 0 }]);
    expect(await q("SELECT count(*)::int AS n FROM fin_categoria WHERE fixa")).toEqual([{ n: 15 }]);

    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M180', 'M180') RETURNING id"))[0]!.id;
    const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M180') RETURNING id", [empresa]))[0]!.id;
    const u = (await q<{ id: number }>("INSERT INTO usuario (login, nome, senha_hash) VALUES ('m180', 'Pessoa M180', 'x') RETURNING id"))[0]!.id;
    const conta = (
      await q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, instituicao, criado_por, atualizado_por) VALUES ($1, 'banco', 'Banco M180', 'Banco fictício', $2, $2) RETURNING id", [unidade, u])
    )[0]!.id;
    await q("INSERT INTO fin_conta_saldo_inicial (conta_id, data, valor_centavos, motivo, por) VALUES ($1, '2026-12-01', 123456, 'Saldo fictício', $2)", [conta, u]);
    await q("INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES ($1, 'cofre', 'Cofre M180', $2, $2)", [unidade, u]);
    await expect(q("INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES ($1, 'cofre', 'Outro cofre M180', $2, $2)", [unidade, u])).rejects.toThrow();
    await expect(q("INSERT INTO fin_conta (unidade_id, tipo, nome, dia_vencimento, criado_por, atualizado_por) VALUES ($1, 'banco', 'Banco com dia', 10, $2, $2)", [unidade, u])).rejects.toThrow();
    await expect(q("DELETE FROM fin_conta WHERE id = $1", [conta])).rejects.toThrow();
    await expect(q("UPDATE fin_conta_saldo_inicial SET valor_centavos = 1")).rejects.toThrow();
    await expect(q("TRUNCATE fin_categoria CASCADE")).rejects.toThrow();
    const categoriaNova = (await q<{ id: number }>("INSERT INTO fin_categoria (pai_id, tipo, nome, ordem, criado_por) SELECT id, tipo, 'Eventos M180', 99, $1 FROM fin_categoria WHERE chave = 'marketing' RETURNING id", [u]))[0]!.id;

    await volta();
    expect(await existe("fin_conta")).toBe(false);
    expect(await existe("fin_conta_saldo_inicial")).toBe(false);
    expect(await existe("fin_categoria")).toBe(false);
    // Nada se perdeu: as linhas estão no arquivo, que continua sem apagar.
    expect(await contagem("fin_conta_arquivo_0180")).toBe(2);
    expect(await q("SELECT valor_centavos::int AS v FROM fin_conta_saldo_inicial_arquivo_0180")).toEqual([{ v: 123456 }]);
    expect(await contagem("fin_categoria_arquivo_0180")).toBe(50);
    expect(await q("SELECT nome FROM fin_categoria_arquivo_0180 WHERE id = $1", [categoriaNova])).toEqual([{ nome: "Eventos M180" }]);
    await expect(q("DELETE FROM fin_conta_arquivo_0180")).rejects.toThrow();

    const antes = async () => ({
      contas: await q("SELECT * FROM fin_conta ORDER BY id"),
      saldos: await q("SELECT * FROM fin_conta_saldo_inicial ORDER BY id"),
      plano: await q("SELECT * FROM fin_categoria ORDER BY id"),
    });
    await ida();
    // Tudo de volta do arquivo, igual (a primeira volta guardou; esta junta); o arquivo continua.
    expect(await contagem("fin_conta")).toBe(2);
    expect(await contagem("fin_conta_saldo_inicial")).toBe(1);
    expect(await contagem("fin_categoria")).toBe(50);
    const restaurado = await antes();
    expect(restaurado.plano.find((c) => c.id === categoriaNova)).toMatchObject({ nome: "Eventos M180", criado_por: u });
    // As regras continuam: o segundo cofre e o apagar são recusados; o número novo vem depois dos que voltaram.
    await expect(q("INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES ($1, 'cofre', 'Outro cofre M180', $2, $2)", [unidade, u])).rejects.toThrow();
    await expect(q("DELETE FROM fin_conta WHERE id = $1", [conta])).rejects.toThrow();
    const nova = (await q<{ id: number }>("INSERT INTO fin_conta (unidade_id, tipo, nome, criado_por, atualizado_por) VALUES ($1, 'cartao_credito', 'Cartão M180', $2, $2) RETURNING id", [unidade, u]))[0]!.id;
    expect(nova).toBeGreaterThan(conta);
    // Segunda volta e terceira ida: o arquivo junta só o que é novo, e tudo volta igual.
    await volta();
    expect(await contagem("fin_conta_arquivo_0180")).toBe(3);
    expect(await contagem("fin_categoria_arquivo_0180")).toBe(50);
    await ida();
    const terceira = await antes();
    expect(terceira.contas).toHaveLength(3);
    expect(terceira.saldos).toEqual(restaurado.saldos);
    expect(terceira.plano).toEqual(restaurado.plano);
  });
});
