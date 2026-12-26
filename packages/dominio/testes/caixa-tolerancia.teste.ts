/**
 * Fotografia (faxina, item 30): a tolerância da contagem surpresa numa loja que nunca salvou os ajustes do caixa (R$ 2,00, a
 * mesma do fechamento) e na que salvou; e quem da gerência recebe os alertas de dinheiro. Num banco só deste teste (loja sem
 * linha em caixa_config). Contra PostgreSQL real, só dados fictícios.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { abrirCaixa, contagemSurpresa, criarTerminal, iniciarContagemSurpresa, PARA_A_GERENCIA, salvarAjustesDoCaixa, situacaoDoCaixa } from "../src/index";
import { atorDoCargo, bancoDeTeste, comBancoSoDoTeste, emCedulas } from "./apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(async () => {
  await db.destroy();
});

it("contagem surpresa: sem ajuste salvo, a tolerância é R$ 2,00 (um centavo a mais alerta); com ajuste salvo, vale a dele", { timeout: 60_000 }, async () => {
  await comBancoSoDoTeste(db, "tolerancia", async (b) => {
    const gerente = await atorDoCargo(b, "gerente");
    const caixa = await atorDoCargo(b, "caixa");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM caixa_config`.execute(b)).rows[0]!.n).toBe(0);
    const terminalId = (await criarTerminal(b, gerente, { nome: "Tolerância" })).id;
    const checklist = (await situacaoDoCaixa(b, caixa)).checklist;
    const sessaoId = (await abrirCaixa(b, caixa, { terminalId, fundo: { "5000": 2 }, checklist, chave: "teste-tolerancia-1" })).sessao!.id;
    const contar = async (centavos: number) => {
      const { inicioId } = await iniciarContagemSurpresa(b, gerente, { sessaoId });
      const r = await contagemSurpresa(b, gerente, { inicioId, contado: emCedulas(centavos) });
      const alertas = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'caixa.surpresa'`.execute(b)).rows[0]!.n;
      return [r.diferencaCentavos, r.toleranciaCentavos, alertas];
    };
    expect(await contar(9800)).toEqual([-200, 200, 0]);
    expect(await contar(10200)).toEqual([200, 200, 0]);
    // Acima dela: um alerta para os sócios (com o valor) e um para o resto da gerência (sem).
    expect(await contar(9799)).toEqual([-201, 200, 2]);
    await salvarAjustesDoCaixa(b, gerente, { limiteGavetaCentavos: 50000, toleranciaCentavos: 500, checklist });
    expect(await contar(9500)).toEqual([-500, 500, 2]);
    expect(await contar(9499)).toEqual([-501, 500, 4]);
    // O último ajuste salvo é o que vale.
    await salvarAjustesDoCaixa(b, gerente, { limiteGavetaCentavos: 50000, toleranciaCentavos: 0, checklist });
    expect(await contar(9999)).toEqual([-1, 0, 6]);
  });
});

it("quem da gerência recebe os alertas de dinheiro: a lista e a ordem", () => {
  expect(PARA_A_GERENCIA).toEqual(["gerente_geral", "gerente", "dono", "administrador"]);
});
