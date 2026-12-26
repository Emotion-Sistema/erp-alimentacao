/**
 * Contadores da porta de entrada (Portão 3; revisão do PR 467, BAIXO) contra PostgreSQL real: a tentativa recusada por uma
 * chave devolve o que tinha reservado nas anteriores (não gasta o teto de ninguém), e a certa devolve tudo.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { APARELHOS_NOVOS_POR_DIA, registrarAparelhoConhecido, reservarNaEntrada } from "../src/index";
import { bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
});
afterAll(() => db.destroy());

const contagem = async (chave: string) =>
  (await sql<{ n: number }>`SELECT coalesce(sum(contagem), 0)::int AS n FROM limite_tentativa WHERE chave = ${chave}`.execute(db)).rows[0]!.n;

describe("reservarNaEntrada", () => {
  it("recusada numa chave: as anteriores voltam ao que eram; só a que recusou conta", async () => {
    const s = randomUUID().slice(0, 8);
    const a = `teste:a:${s}`;
    const b = `teste:b:${s}`;
    const c = `teste:c:${s}`;
    const chaves = [
      { rotulo: "a", chave: a, maximo: 10, janela: "10min" as const },
      { rotulo: "b", chave: b, maximo: 0, janela: "hora" as const },
      { rotulo: "c", chave: c, maximo: 10, janela: "dia" as const },
    ];
    for (let i = 0; i < 3; i++) {
      const r = await reservarNaEntrada(db, chaves);
      expect(r.recusada?.rotulo).toBe("b");
      expect(r.feitas).toEqual([]);
    }
    expect([await contagem(a), await contagem(b), await contagem(c)]).toEqual([0, 3, 0]);
  });

  it("aceita: conta em todas; devolver tira a reserva de cada uma, uma vez só", async () => {
    const s = randomUUID().slice(0, 8);
    const chaves = [
      { rotulo: "a", chave: `teste:a:${s}`, maximo: 5, janela: "10min" as const },
      { rotulo: "b", chave: `teste:b:${s}`, maximo: 5, janela: "dia" as const },
    ];
    const primeira = await reservarNaEntrada(db, chaves);
    const segunda = await reservarNaEntrada(db, chaves);
    expect(segunda.feitas.map((f) => f.contagem)).toEqual([2, 2]);
    await segunda.devolver();
    await segunda.devolver();
    expect([await contagem(chaves[0]!.chave), await contagem(chaves[1]!.chave)]).toEqual([1, 1]);
    await primeira.devolver();
    expect([await contagem(chaves[0]!.chave), await contagem(chaves[1]!.chave)]).toEqual([0, 0]);
  });
});

describe("registrarAparelhoConhecido", () => {
  it("12 entradas ao mesmo tempo da mesma pessoa geram no máximo 3 aparelhos (a contagem não fura na corrida)", async () => {
    // Uma conexão por entrada, para as 12 correrem de verdade ao mesmo tempo.
    const muitas = criarBanco(urlDoBancoDeTeste(), 12);
    try {
      const login = `corrida.aparelho.${randomUUID().slice(0, 8)}`;
      const id = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa da corrida', ${login}, 'x') RETURNING id`.execute(db)).rows[0]!.id;
      const tokens = await Promise.all(Array.from({ length: 12 }, () => registrarAparelhoConhecido(muitas, id, null)));
      const gravados = tokens.filter((t): t is string => t !== null);
      expect(gravados.length).toBe(APARELHOS_NOVOS_POR_DIA);
      expect(new Set(gravados).size).toBe(APARELHOS_NOVOS_POR_DIA);
      const ligacoes = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aparelho_conhecido_pessoa WHERE usuario_id = ${id}`.execute(db);
      expect(ligacoes.rows[0]!.n).toBe(APARELHOS_NOVOS_POR_DIA);
    } finally {
      await muitas.destroy();
    }
  });
});
