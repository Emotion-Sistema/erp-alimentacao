/**
 * Migração 0125 (Totem T5, primeira parte: o "banco" do provedor de cartão presencial de simulação; decisão 0066, H80 a H87),
 * com o executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0125 voltam
 * antes; a ida cria as duas tabelas, só de inserção, um fim por cobrança, nenhuma permissão para a loja, o totem ou o site;
 * a volta sem dados tira tudo; ida de novo; com uma cobrança simulada, ou só uma devolução simulada do cartão presencial,
 * a volta é recusada (RC-17). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { listarMigracoes, reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, c, q, idaSoDela: ida } = bancoDaMigracao("0125");

const TABELAS = ["cartao_presencial_simulador_cobranca", "cartao_presencial_simulador_fim"];
const tabelas = async () => (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name = ANY($1) ORDER BY 1", [TABELAS])).map((x) => x.t);
const gatilhos = async () =>
  (await q<{ g: string }>("SELECT tgname AS g FROM pg_trigger WHERE tgname LIKE 'cartao\\_presencial\\_simulador\\_%' ORDER BY 1")).map((x) => x.g);
const REF = "TOTMIGRACAO0125";
const cobranca = () => q("INSERT INTO cartao_presencial_simulador_cobranca (referencia, terminal, valor_centavos, expira_em) VALUES ($1, 'TOTEM-1', 2500, clock_timestamp() + interval '2 minutes')", [REF]);
/** Roda `fn` numa transação que sempre volta (para conferir regras sem deixar dados). */
const eDesfaz = async (fn: () => Promise<void>) => {
  await c.query("BEGIN");
  try {
    await fn();
  } finally {
    await c.query("ROLLBACK");
  }
};
const recusa = async (texto: string, valores: unknown[] = []) => {
  await c.query("SAVEPOINT s");
  try {
    await c.query(texto, valores);
  } catch (e) {
    await c.query("ROLLBACK TO SAVEPOINT s");
    return (e as Error).message;
  }
  throw new Error(`não recusou: ${texto}`);
};

describe("migração 0125: o simulador do cartão presencial; ida, volta, ida e volta recusada com dados", () => {
  it("ida, volta sem dados, ida de novo e volta recusada com cobrança ou devolução simulada", { timeout: 120_000 }, async () => {
    expect(await tabelas()).toEqual([]);

    // 1. Ida.
    await ida();
    expect(await tabelas()).toEqual(TABELAS);
    expect(await gatilhos()).toEqual([
      "cartao_presencial_simulador_cobranca_imutavel",
      "cartao_presencial_simulador_cobranca_sem_truncate",
      "cartao_presencial_simulador_fim_imutavel",
      "cartao_presencial_simulador_fim_sem_truncate",
    ]);
    // A loja, o totem e o site: nenhuma permissão (o erp_app e o worker recebem a de sempre na implantação, papeis-regras.ts).
    for (const papel of ["erp_loja", "erp_totem", "erp_site", "erp_site_orcamento"])
      for (const tabela of TABELAS)
        for (const priv of ["SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"])
          expect((await q<{ ok: boolean }>("SELECT has_table_privilege($1, $2, $3) AS ok", [papel, tabela, priv]))[0]!.ok, `${papel} ${priv} ${tabela}`).toBe(false);

    // As regras da tabela, numa transação desfeita: um fim por cobrança, aprovado sempre com pagamento, nada muda.
    await eDesfaz(async () => {
      await cobranca();
      expect(await recusa("INSERT INTO cartao_presencial_simulador_cobranca (referencia, terminal, valor_centavos, expira_em) VALUES ($1, 'TOTEM-2', 2500, now())", [REF])).toMatch(/duplicate key|duplicada/);
      expect(await recusa("INSERT INTO cartao_presencial_simulador_cobranca (referencia, terminal, valor_centavos, expira_em) VALUES ('REF-COM-TRACO', 'TOTEM-1', 2500, now())")).toMatch(/check/i);
      expect(await recusa("INSERT INTO cartao_presencial_simulador_cobranca (referencia, terminal, valor_centavos, expira_em) VALUES ('REFZERO', 'TOTEM-1', 0, now())")).toMatch(/check/i);
      expect(await recusa("INSERT INTO cartao_presencial_simulador_fim (referencia, situacao) VALUES ($1, 'aprovado')", [REF])).toMatch(/cartao_presencial_simulador_fim_pago/);
      expect(await recusa("INSERT INTO cartao_presencial_simulador_fim (referencia, situacao, id_pagamento) VALUES ($1, 'recusado', 'CPRPAG' || repeat('A', 26))", [REF])).toMatch(/cartao_presencial_simulador_fim_pago/);
      expect(await recusa("INSERT INTO cartao_presencial_simulador_fim (referencia, situacao) VALUES ($1, 'pago')", [REF])).toMatch(/check/i);
      expect(await recusa("INSERT INTO cartao_presencial_simulador_fim (referencia, situacao) VALUES ('NAOEXISTE', 'cancelado')")).toMatch(/foreign key|chave estrangeira/);
      await q("INSERT INTO cartao_presencial_simulador_fim (referencia, situacao, id_pagamento) VALUES ($1, 'aprovado', 'CPRPAG' || repeat('A', 26))", [REF]);
      expect(await recusa("INSERT INTO cartao_presencial_simulador_fim (referencia, situacao) VALUES ($1, 'cancelado')", [REF])).toMatch(/duplicate key|duplicada/);
      expect(await recusa("UPDATE cartao_presencial_simulador_fim SET situacao = 'cancelado', id_pagamento = NULL")).not.toBe("");
      expect(await recusa("UPDATE cartao_presencial_simulador_cobranca SET valor_centavos = 1")).not.toBe("");
      expect(await recusa("DELETE FROM cartao_presencial_simulador_fim")).not.toBe("");
      expect(await recusa("DELETE FROM cartao_presencial_simulador_cobranca")).not.toBe("");
      expect(await recusa("TRUNCATE cartao_presencial_simulador_fim")).not.toBe("");
    });

    // 2. Volta sem dados: nada fica.
    expect(await reverterUltima(URL, calado)).toBe("0125");
    expect(await tabelas()).toEqual([]);
    expect(await gatilhos()).toEqual([]);

    // 3. Ida de novo. Só uma devolução simulada do cartão presencial (a tabela é da 0076): a volta é recusada.
    await ida();
    const descer = (await listarMigracoes()).find((m) => m.versao === "0125")!.descer!;
    await eDesfaz(async () => {
      await q(
        "INSERT INTO simulador_devolucao (chave, provedor, id_pagamento, id_devolucao, valor_centavos, situacao) VALUES ('CHAVE0125', 'simulador_cartao_presencial', 'CPRPAGX', 'SIMDEV' || repeat('B', 26), 100, 'recusada')",
      );
      expect(await recusa(descer)).toMatch(/A 0125 não volta/);
    });
    // A devolução de OUTRO simulador não segura a 0125.
    await eDesfaz(async () => {
      await q(
        "INSERT INTO simulador_devolucao (chave, provedor, id_pagamento, id_devolucao, valor_centavos, situacao) VALUES ('CHAVE0125', 'simulador_cartao', 'CARPAGX', 'SIMDEV' || repeat('C', 26), 100, 'recusada')",
      );
      await c.query(descer);
      expect(await tabelas()).toEqual([]);
    });
    expect(await tabelas()).toEqual(TABELAS);
    // Com uma cobrança simulada gravada, o executor de verdade recusa a volta e a 0125 continua aplicada.
    await cobranca();
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0125 não volta/);
    expect((await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada WHERE versao <= '0125'"))[0]!.v).toBe("0125");
    expect(await tabelas()).toEqual(TABELAS);
  });
});
