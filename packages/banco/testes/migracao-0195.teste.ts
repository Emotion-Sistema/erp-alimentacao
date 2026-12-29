/**
 * Migração 0195 (os erros da conferência dos pagamentos online; revisão das filas, PR 461, pendência 3), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a ida cria a tabela vazia; a contagem só sobe, a desistência não muda
 * nem some, nada se apaga (RC-17); a volta sem dados tira tudo e, com dados, é recusada. A regra em si tem teste em
 * packages/dominio/testes/loja-pagamento.teste.ts ("revisão das filas (PR 461)").
 */
import { describe, expect, it } from "vitest";
import { bancoDaMigracao } from "./apoio";

const { q, idaSoDela, volta, semGatilhos } = bancoDaMigracao("0195");

const existe = async () =>
  (
    await q<{ tabela: boolean; funcao: boolean }>(`SELECT to_regclass('public.loja_pagamento_erro') IS NOT NULL AS tabela,
      EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'loja_pagamento_erro_so_avanca') AS funcao`)
  )[0]!;

describe("migração 0195: os erros da conferência dos pagamentos online", () => {
  it("vai e volta; a contagem só sobe, a desistência não muda, nada se apaga; com dados, a volta é recusada", async () => {
    expect(await existe()).toEqual({ tabela: false, funcao: false });
    await idaSoDela();
    expect(await existe()).toEqual({ tabela: true, funcao: true });
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM loja_pagamento_erro"))[0]!.n).toBe(0);
    // Uma linha fictícia (sem o pagamento de verdade: só os gatilhos desligados aceitam a chave estrangeira solta).
    await semGatilhos("INSERT INTO loja_pagamento_erro (loja_pagamento_id) VALUES (987654)");
    const sel = async () => (await q<{ tentativas: number; desistiu: boolean }>("SELECT tentativas, desistiu_em IS NOT NULL AS desistiu FROM loja_pagamento_erro WHERE loja_pagamento_id = 987654"))[0]!;
    expect(await sel()).toEqual({ tentativas: 1, desistiu: false });
    await q("UPDATE loja_pagamento_erro SET tentativas = tentativas + 1, ultima_em = clock_timestamp() WHERE loja_pagamento_id = 987654");
    expect(await sel()).toEqual({ tentativas: 2, desistiu: false });
    await expect(q("UPDATE loja_pagamento_erro SET tentativas = 1 WHERE loja_pagamento_id = 987654")).rejects.toThrow(/só sobem/);
    await expect(q("UPDATE loja_pagamento_erro SET primeira_em = primeira_em - interval '1 hour' WHERE loja_pagamento_id = 987654")).rejects.toThrow(/só sobem/);
    await expect(q("UPDATE loja_pagamento_erro SET ultima_em = primeira_em - interval '1 second' WHERE loja_pagamento_id = 987654")).rejects.toThrow(/só sobem|loja_pagamento_erro_ordem/);
    await expect(q("UPDATE loja_pagamento_erro SET tentativas = 0 WHERE loja_pagamento_id = 987654")).rejects.toThrow(/só sobem|tentativas_check/);
    await q("UPDATE loja_pagamento_erro SET desistiu_em = clock_timestamp() WHERE loja_pagamento_id = 987654");
    expect(await sel()).toEqual({ tentativas: 2, desistiu: true });
    await expect(q("UPDATE loja_pagamento_erro SET desistiu_em = NULL WHERE loja_pagamento_id = 987654")).rejects.toThrow(/desistência não muda/);
    await expect(q("UPDATE loja_pagamento_erro SET desistiu_em = desistiu_em + interval '1 second' WHERE loja_pagamento_id = 987654")).rejects.toThrow(/desistência não muda/);
    // Contar de novo depois de desistir continua podendo (dois workers ao mesmo tempo): só a desistência fica parada.
    await q("UPDATE loja_pagamento_erro SET tentativas = tentativas + 1 WHERE loja_pagamento_id = 987654");
    await expect(q("DELETE FROM loja_pagamento_erro")).rejects.toThrow(/RC-17/);
    await expect(q("TRUNCATE loja_pagamento_erro")).rejects.toThrow(/RC-17/);
    await expect(volta()).rejects.toThrow(/0195 não volta/);
    expect(await existe()).toEqual({ tabela: true, funcao: true });
    await semGatilhos("DELETE FROM loja_pagamento_erro");
    await volta();
    expect(await existe()).toEqual({ tabela: false, funcao: false });
  });
});
