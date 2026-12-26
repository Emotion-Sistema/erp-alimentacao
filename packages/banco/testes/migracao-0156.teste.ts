/**
 * Migração 0156 (nome na TV só por escolha; plano "senha para todo pedido", PR 3, decisão D7 do responsável de 26/12/2026),
 * com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria a coluna `pedido.nome_na_tv` (o pedido de
 * antes fica "não"), a regra "só com o nome" e a trava "só ao nascer" (para qualquer papel, até o dono do banco); o totem
 * ganha só a INSERÇÃO da coluna; a volta sem nenhum "sim" tira tudo; com um "sim" gravado, a volta é recusada (RC-17); ida de
 * novo. Só dados fictícios.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida, semGatilhos } = bancoDaMigracao("0156");

let pessoa = 0;
const coluna = async () =>
  (await q<{ tipo: string; nulo: string; padrao: string | null }>(
    "SELECT data_type AS tipo, is_nullable AS nulo, column_default AS padrao FROM information_schema.columns WHERE table_name = 'pedido' AND column_name = 'nome_na_tv'",
  ))[0] ?? null;
const criados = async () => ({
  regra: (await q("SELECT 1 FROM pg_constraint WHERE conname = 'pedido_nome_na_tv_com_nome'")).length,
  gatilho: (await q("SELECT 1 FROM pg_trigger WHERE tgname = 'a_pedido_nome_na_tv_so_ao_nascer'")).length,
  funcao: (await q("SELECT 1 FROM pg_proc WHERE proname = 'pedido_nome_na_tv_so_ao_nascer'")).length,
});
const abrir = async (nome: string | null, nomeNaTv?: boolean) =>
  (
    await q<{ id: number }>(
      nomeNaTv === undefined
        ? "INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por) VALUES (1, 'balcao', $1, 'loja', $2) RETURNING id"
        : "INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, nome_na_tv) VALUES (1, 'balcao', $1, 'loja', $2, $3) RETURNING id",
      nomeNaTv === undefined ? [nome, pessoa] : [nome, pessoa, nomeNaTv],
    )
  )[0]!.id;
const naTv = async (id: number) => (await q<{ v: boolean }>("SELECT nome_na_tv AS v FROM pedido WHERE id = $1", [id]))[0]!.v;

beforeAll(async () => {
  await q("INSERT INTO empresa (id, razao_social, nome_fantasia) OVERRIDING SYSTEM VALUE VALUES (1, 'Empresa Fictícia', 'Fictícia')");
  await q("INSERT INTO unidade (id, empresa_id, nome) OVERRIDING SYSTEM VALUE VALUES (1, 1, 'Loja Fictícia')");
  pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0156', 'x') RETURNING id"))[0]!.id;
});

describe("migração 0156: nome na TV só por escolha", () => {
  it("ida, volta e ida sem nenhum sim: o pedido de antes fica 'não'; a volta tira a coluna, a regra e a trava", { timeout: 120_000 }, async () => {
    expect(await coluna()).toBeNull();
    const antes = await abrir("Ana Maria Souza");
    await ida();
    expect(await coluna()).toEqual({ tipo: "boolean", nulo: "NO", padrao: "false" });
    expect(await criados()).toEqual({ regra: 1, gatilho: 1, funcao: 1 });
    expect(await naTv(antes)).toBe(false);
    // Um pedido novo sem dizer nada: "não".
    expect(await naTv(await abrir("Bruno Lima"))).toBe(false);
    expect(await reverterUltima(URL, calado)).toBe("0156");
    expect(await coluna()).toBeNull();
    expect(await criados()).toEqual({ regra: 0, gatilho: 0, funcao: 0 });
    await ida();
    expect(await coluna()).toEqual({ tipo: "boolean", nulo: "NO", padrao: "false" });
  });

  it("o sim só com o nome e só ao nascer: ninguém liga nem desliga depois (nem o dono do banco)", async () => {
    await expect(abrir(null, true)).rejects.toThrow(/pedido_nome_na_tv_com_nome/);
    await expect(abrir(null, null as unknown as boolean)).rejects.toThrow(/nome_na_tv/);
    const sim = await abrir("Carla Dias", true);
    const nao = await abrir("Davi Rocha", false);
    expect([await naTv(sim), await naTv(nao)]).toEqual([true, false]);
    await expect(q("UPDATE pedido SET nome_na_tv = true WHERE id = $1", [nao])).rejects.toThrow(/só quando o pedido nasce/);
    await expect(q("UPDATE pedido SET nome_na_tv = false WHERE id = $1", [sim])).rejects.toThrow(/só quando o pedido nasce/);
    expect([await naTv(sim), await naTv(nao)]).toEqual([true, false]);
  });

  it("permissões: o totem só INSERE a coluna (nunca muda); o worker, com a permissão geral de mudar, não muda a escolha depois", async () => {
    const priv = async (papel: string, acao: string) =>
      (await q<{ ok: boolean }>("SELECT has_column_privilege($1, 'pedido', 'nome_na_tv', $2) AS ok", [papel, acao]))[0]!.ok;
    expect(await priv("erp_totem", "INSERT")).toBe(true);
    expect(await priv("erp_totem", "UPDATE")).toBe(false);
    expect(await priv("erp_totem", "SELECT")).toBe(false);
    // O worker tem SELECT, INSERT e UPDATE em todas as tabelas pela permissão geral (papeis-regras.ts, "GRANT SELECT, INSERT,
    // UPDATE ON ALL TABLES ... TO erp_app, erp_worker"): a mesma aqui. Quem impede a mudança é o gatilho, não a permissão.
    await q("GRANT USAGE ON SCHEMA public TO erp_worker");
    await q("GRANT SELECT, INSERT, UPDATE ON pedido TO erp_worker");
    expect(await priv("erp_worker", "UPDATE")).toBe(true);
    const sim = await abrir("Fábio Nunes", true);
    const nao = await abrir("Gil Souza");
    for (const [id, valor] of [[sim, false], [nao, true]] as const) {
      await q("BEGIN");
      try {
        await q("SET LOCAL ROLE erp_worker");
        await expect(q("UPDATE pedido SET nome_na_tv = $2 WHERE id = $1", [id, valor])).rejects.toThrow(/só quando o pedido nasce/);
      } finally {
        await q("ROLLBACK");
      }
    }
    expect([await naTv(sim), await naTv(nao)]).toEqual([true, false]);
  });

  it("com um sim gravado, a volta é recusada (a escolha registrada não se apaga); sem ele, volta", { timeout: 120_000 }, async () => {
    await abrir("Elisa Prado", true);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0156 não volta/);
    expect(await coluna()).not.toBeNull();
    // Só no banco de teste: tira os pedidos fictícios com o sim (os gatilhos desligados) para a volta passar.
    await semGatilhos("DELETE FROM pedido WHERE nome_na_tv");
    expect(await reverterUltima(URL, calado)).toBe("0156");
    await ida();
  });
});
