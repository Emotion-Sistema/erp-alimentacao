/**
 * Migração 0148 (faxina, item 66: quatro índices repetidos), com o executor de verdade, num banco só deste arquivo: a ida tira
 * só os quatro, cada um coberto por outro índice que começa pelas mesmas colunas; a volta os refaz iguais; e, com histórico, as
 * perguntas que os usavam continuam lendo por índice, na mesma ordem. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL: url, c, q, idaSoDela } = bancoDaMigracao("0148");

/** Depois de `idaSoDela` (as migrações de depois já voltaram). */
const voltaSoDela = async () => expect(await reverterUltima(url, calado)).toBe("0148");

/** O índice que sai e o que fica fazendo o trabalho dele. */
const SAEM = {
  entrega_pedido: "entrega_tentativa_unica",
  pedido_clube_conta: "pedido_clube_conta_em",
  convenio_versao_atual: "convenio_versao_unica",
  estoque_nota_foto_movimento: "estoque_nota_foto_repetida",
};
/** Como as migrações 0099, 0106, 0064 e 0022 os criaram: o ponto de partida deste arquivo já é o da volta. */
const COMO_ERAM = {
  entrega_pedido: "CREATE INDEX entrega_pedido ON public.entrega USING btree (pedido_id)",
  pedido_clube_conta: "CREATE INDEX pedido_clube_conta ON public.pedido_clube USING btree (conta_id)",
  convenio_versao_atual: "CREATE INDEX convenio_versao_atual ON public.convenio_versao USING btree (convenio_id, versao DESC)",
  estoque_nota_foto_movimento: "CREATE INDEX estoque_nota_foto_movimento ON public.estoque_nota_foto USING btree (movimento_id)",
};
const indices = async () => new Map((await q<{ nome: string; def: string }>("SELECT indexname AS nome, indexdef AS def FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1")).map((x) => [x.nome, x.def]));
/** As colunas de um índice inteiro (sem WHERE nem expressão), na ordem. */
const colunas = async (nome: string) =>
  (
    await q<{ t: string; colunas: string[]; inteiro: boolean }>(
      `SELECT i.indrelid::regclass::text AS t, i.indpred IS NULL AND i.indexprs IS NULL AND i.indisvalid AS inteiro,
         ARRAY(SELECT a.attname::text FROM unnest(i.indkey) WITH ORDINALITY k(n, o) JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.n ORDER BY k.o) AS colunas
       FROM pg_index i WHERE i.indexrelid = $1::regclass`,
      [nome],
    )
  )[0]!;

describe("migração 0148", () => {
  it("cada índice que sai é coberto por um que fica", async () => {
    for (const [sai, fica] of Object.entries(SAEM)) {
      const [a, b] = [await colunas(sai), await colunas(fica)];
      expect([a.inteiro, b.inteiro], sai).toEqual([true, true]);
      expect(b.t, sai).toBe(a.t);
      expect(b.colunas.slice(0, a.colunas.length), sai).toEqual(a.colunas);
    }
  });

  it("ida, volta e ida: só os quatro saem, e voltam iguais", { timeout: 60_000 }, async () => {
    const antes = await indices();
    expect(Object.fromEntries([...antes].filter(([nome]) => nome in SAEM))).toEqual(COMO_ERAM);
    const sem = new Map([...antes].filter(([nome]) => !(nome in SAEM)));
    await idaSoDela();
    expect(await indices()).toEqual(sem);
    await voltaSoDela();
    expect(await indices()).toEqual(antes);
    await idaSoDela();
    expect(await indices()).toEqual(sem);
  });

  it("com histórico, as perguntas continuam lendo por índice, sem ordenar", async () => {
    await c.query("BEGIN");
    try {
      await c.query("SET LOCAL session_replication_role = replica");
      await c.query("INSERT INTO entrega (saida_id, pedido_id, ordem, tentativa) SELECT g, g, 1, 1 FROM generate_series(1, 5000) g");
      await c.query("INSERT INTO pedido_clube (pedido_id, conta_id, por, origem, ganha_pontos) SELECT g, g % 500, 1, 'app', true FROM generate_series(1, 5000) g");
      await c.query(`INSERT INTO convenio_versao (convenio_id, versao, empresa, ativo, vigencia_inicio, desconto_tipo, desconto_porcento, dias, identificacao, quem_paga, canais, motivo, por)
        SELECT g, v, 'Empresa Fictícia', true, '2026-01-01', 'porcento', 10, '{1}', 'cpf', 'empresa', '{salao}', 'mudou', 1 FROM generate_series(1, 200) g, generate_series(1, 20) v`);
      await c.query("INSERT INTO estoque_nota_foto (movimento_id, conteudo, largura, altura, sha256, enviada_por) SELECT g, '\\x00', 1, 1, repeat('a', 64), 1 FROM generate_series(1, 5000) g");
      await c.query("ANALYZE entrega; ANALYZE pedido_clube; ANALYZE convenio_versao; ANALYZE estoque_nota_foto");
      const plano = async (texto: string) => (await q<{ "QUERY PLAN": string }>(`EXPLAIN ${texto}`)).map((x) => x["QUERY PLAN"]).join("\n");
      const perguntas: [string, string][] = [
        [SAEM.entrega_pedido, "SELECT * FROM entrega WHERE pedido_id = 77"],
        [SAEM.pedido_clube_conta, "SELECT * FROM pedido_clube WHERE conta_id = 77"],
        [SAEM.convenio_versao_atual, "SELECT * FROM convenio_versao WHERE convenio_id = 77 ORDER BY versao DESC LIMIT 1"],
        [SAEM.estoque_nota_foto_movimento, "SELECT id FROM estoque_nota_foto WHERE movimento_id = 77"],
      ];
      for (const [indice, texto] of perguntas) {
        const p = await plano(texto);
        expect(p).toContain(indice);
        expect(p).not.toMatch(/Seq Scan|Sort/);
      }
    } finally {
      await c.query("ROLLBACK");
    }
  });
});
