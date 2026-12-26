/**
 * Quantas conexões cada aplicativo abre (plano G3, PR 2; decisão 0027, "fila própria do envio"): ERP_BANCO_CONEXOES (a fila
 * geral, padrão 10) e ERP_BANCO_CONEXOES_ENVIO (a fila do envio, padrão 4). Valor errado para com a frase do que fazer,
 * em vez de virar um pool de tamanho estranho. E o pool de verdade respeita o tamanho e a espera máxima.
 */
import { describe, expect, it } from "vitest";
import { CONEXOES_DO_ENVIO_PADRAO, CONEXOES_PADRAO, conexoesDoBanco, criarBanco, ESPERA_DA_FILA_DO_ENVIO_MS, sql, TETO_DE_CONEXOES_POR_APLICATIVO, urlDoBancoDeTeste } from "../src/index";

describe("conexoesDoBanco", () => {
  it("sem as variáveis (ou vazias): 10 na geral e 4 na do envio; a espera da fila do envio é 5 s", () => {
    expect(conexoesDoBanco({})).toEqual({ geral: 10, envio: 4 });
    expect(conexoesDoBanco({ ERP_BANCO_CONEXOES: "", ERP_BANCO_CONEXOES_ENVIO: "  " })).toEqual({ geral: CONEXOES_PADRAO, envio: CONEXOES_DO_ENVIO_PADRAO });
    expect(ESPERA_DA_FILA_DO_ENVIO_MS).toBe(5000);
  });

  it("aceita números inteiros de 1 a 50 (geral) e de 1 a 20 (envio), somando até 40", () => {
    expect(conexoesDoBanco({ ERP_BANCO_CONEXOES: "1", ERP_BANCO_CONEXOES_ENVIO: "1" })).toEqual({ geral: 1, envio: 1 });
    expect(conexoesDoBanco({ ERP_BANCO_CONEXOES: "20", ERP_BANCO_CONEXOES_ENVIO: "20" })).toEqual({ geral: 20, envio: 20 });
    expect(conexoesDoBanco({ ERP_BANCO_CONEXOES: "36" })).toEqual({ geral: 36, envio: 4 });
    expect(conexoesDoBanco({ ERP_BANCO_CONEXOES: " 15 " })).toEqual({ geral: 15, envio: 4 });
  });

  it("recusa a soma acima de 40 por aplicativo (o PostgreSQL aceita 100 para o sistema inteiro), dizendo a soma e o que fazer", () => {
    expect(TETO_DE_CONEXOES_POR_APLICATIVO).toBe(40);
    expect(() => conexoesDoBanco({ ERP_BANCO_CONEXOES: "50", ERP_BANCO_CONEXOES_ENVIO: "20" })).toThrow(
      "As conexões somam 70 (ERP_BANCO_CONEXOES 50 + ERP_BANCO_CONEXOES_ENVIO 20), acima de 40 por aplicativo: o PostgreSQL aceita 100 no total, para a gestão, a loja, o totem, o site, o worker e as tarefas juntos. Diminua uma delas.",
    );
    expect(() => conexoesDoBanco({ ERP_BANCO_CONEXOES: "37" })).toThrow(/^As conexões somam 41 /);
    expect(() => conexoesDoBanco({ ERP_BANCO_CONEXOES: "21", ERP_BANCO_CONEXOES_ENVIO: "20" })).toThrow(/^As conexões somam 41 /);
  });

  it("recusa zero, negativo, decimal, texto, acima do máximo, dizendo qual variável e o que pôr", () => {
    for (const v of ["0", "-1", "1.5", "dez", "51", "1e1", "0x10", "999", "10 conexões"])
      expect(() => conexoesDoBanco({ ERP_BANCO_CONEXOES: v }), v).toThrow(/^ERP_BANCO_CONEXOES inválida .*de 1 a 50 \(sem ela, 10\)\.$/);
    for (const v of ["0", "21", "abc", "2.0"])
      expect(() => conexoesDoBanco({ ERP_BANCO_CONEXOES_ENVIO: v }), v).toThrow(/^ERP_BANCO_CONEXOES_ENVIO inválida .*de 1 a 20 \(sem ela, 4\)\.$/);
  });

  it("o pool de verdade: nunca abre mais que o tamanho, e a espera máxima vale", async () => {
    const u = new URL(urlDoBancoDeTeste());
    const app = `erp_conexoes_teste_${process.pid}`;
    u.searchParams.set("application_name", app);
    const db = criarBanco(u.href, 2, { esperaPorConexaoMs: 300 });
    const admin = criarBanco(urlDoBancoDeTeste(), 1);
    try {
      // 2 ocupadas por 1 s; a 3ª desiste em ~300 ms, e no banco nunca há mais de 2.
      const lentas = [1, 2].map(() => sql`SELECT pg_sleep(1)`.execute(db));
      await new Promise((ok) => setTimeout(ok, 150));
      const t0 = performance.now();
      await expect(sql`SELECT 1`.execute(db)).rejects.toThrow("timeout exceeded when trying to connect");
      expect(performance.now() - t0).toBeLessThan(900);
      const abertas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = ${app}`.execute(admin)).rows[0]!.n;
      expect(abertas).toBe(2);
      await Promise.all(lentas);
      // Sem a espera máxima (o padrão de sempre), quem chega espera a vez.
      const semEspera = criarBanco(u.href, 1);
      try {
        const segura = sql`SELECT pg_sleep(0.5)`.execute(semEspera);
        await new Promise((ok) => setTimeout(ok, 50));
        expect((await sql<{ x: number }>`SELECT 1 AS x`.execute(semEspera)).rows[0]!.x).toBe(1);
        await segura;
      } finally {
        await semEspera.destroy();
      }
    } finally {
      await db.destroy();
      await admin.destroy();
    }
  });
});
