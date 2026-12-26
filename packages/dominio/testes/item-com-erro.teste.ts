/**
 * Nas filas do worker, um item com erro não segura os seguintes, e o pedido de encerrar para entre um item e outro: avisos
 * da loja online e da equipe, e conta do funcionário acima do limite (a vigia do caixa está em caixa-autorizacao.teste.ts;
 * o Clube, em clube-campanhas.teste.ts). O erro é de um gatilho só do teste que recusa a PRIMEIRA gravação (a contagem é
 * uma sequência, que não volta atrás): não importa em que ordem os itens são tratados. Banco só de cada teste, com as
 * linhas gravadas direto.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { avisarContasDosFuncionarios } from "../src/index";
import { prepararAvisos } from "../src/loja-avisos";
import { rodarAvisosDaEquipe } from "../src/equipe-avisos-envio";
import { rodarAvisosDaLoja } from "../src/loja-avisos-envio";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";
import { chavesNovas, pedidosPagosComAparelho, saidaNovaComAparelhos } from "./avisos-apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterAll(() => db.destroy());

/** A primeira gravação que casa com `quando` dá erro; as outras passam. */
async function falharNaPrimeira(banco: Banco, tabela: string, quando: string) {
  await sql.raw(`
    CREATE SEQUENCE teste_falha_${tabela};
    CREATE FUNCTION teste_falha_${tabela}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF nextval('teste_falha_${tabela}') = 1 THEN RAISE EXCEPTION 'erro do teste'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER zz_teste_falha BEFORE ${quando} EXECUTE FUNCTION teste_falha_${tabela}();`).execute(banco);
}

const situacoes = async (banco: Banco) => (await sql<{ s: string }>`SELECT situacao AS s FROM loja_aviso_envio ORDER BY id`.execute(banco)).rows.map((x) => x.s);

it("avisos da loja: a inscrição que dá erro ao preparar não segura as seguintes, e sai na volta seguinte (um aviso cada)", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "itemprepara", async (banco) => {
    await pedidosPagosComAparelho(banco, 3);
    await falharNaPrimeira(banco, "loja_aviso_envio", "INSERT ON loja_aviso_envio FOR EACH ROW");
    const enviados: string[] = [];
    const enviar = async (url: string) => (enviados.push(url), { status: 201 });
    const r = await rodarAvisosDaLoja(banco, chavesNovas(), { enviar });
    expect(r).toMatchObject({ criados: 2, enviados: 2, comErro: 1, erro: expect.stringMatching(/^inscrição 90000\d: erro do teste$/) });
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar })).toMatchObject({ criados: 1, enviados: 1, comErro: 0, erro: null });
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar })).toMatchObject({ criados: 0, enviados: 0, comErro: 0 });
    expect(new Set(enviados).size).toBe(3);
    expect(enviados).toHaveLength(3);
  }));

it("avisos da loja: o aviso que dá erro ao enviar não segura os outros da volta, e não sai de novo antes da hora", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "itemenvia", async (banco) => {
    await pedidosPagosComAparelho(banco, 3);
    expect(await prepararAvisos(banco)).toMatchObject({ criados: 3, comErro: 0 });
    await falharNaPrimeira(banco, "loja_aviso_envio", "UPDATE ON loja_aviso_envio FOR EACH ROW WHEN (NEW.situacao = 'enviado')");
    const enviados: string[] = [];
    const enviar = async (url: string) => (enviados.push(url), { status: 201 });
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar })).toMatchObject({ enviados: 2, comErro: 1, erro: expect.stringMatching(/^aviso \d+: erro do teste$/) });
    expect((await situacoes(banco)).sort()).toEqual(["enviado", "enviado", "pendente"]);
    // O que falhou espera a vez dele (o prazo de quem pegou): a volta seguinte não manda nada de novo.
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar })).toMatchObject({ enviados: 0, comErro: 0 });
    expect(enviados).toHaveLength(3);
  }));

const naoSairam = async (banco: Banco, tabela: string) =>
  (await sql<{ tentativas: number; na_vez: boolean }>`SELECT tentativas, proxima_em <= clock_timestamp() AS na_vez FROM ${sql.table(tabela)} WHERE situacao = 'pendente'`.execute(banco)).rows;

/** Um envio falso que, no primeiro aviso, recebe o pedido de encerrar o worker. */
function encerrandoNoPrimeiro() {
  const enviados: string[] = [];
  return { enviados, parar: () => enviados.length >= 1, enviar: async (url: string) => (enviados.push(url), { status: 201 }) };
}

it("encerrar: o aviso da loja em andamento termina, os outros ficam pendentes e saem uma vez na próxima vida do worker", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "encerraloja", async (banco) => {
    await pedidosPagosComAparelho(banco, 3);
    const e = encerrandoNoPrimeiro();
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), e)).toMatchObject({ criados: 3, enviados: 1 });
    // Os que não saíram não foram pegos: sem gastar tentativa e sem esperar.
    expect(await naoSairam(banco, "loja_aviso_envio")).toEqual(Array(2).fill({ tentativas: 0, na_vez: true }));
    expect(await rodarAvisosDaLoja(banco, chavesNovas(), { enviar: e.enviar })).toMatchObject({ criados: 0, enviados: 2 });
    expect(new Set(e.enviados).size).toBe(3);
    expect(e.enviados).toHaveLength(3);
  }));

it("encerrar: o aviso da equipe em andamento termina, os outros ficam pendentes e saem uma vez na próxima vida do worker", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "encerraequipe", async (banco) => {
    await saidaNovaComAparelhos(banco, 3);
    const e = encerrandoNoPrimeiro();
    expect(await rodarAvisosDaEquipe(banco, chavesNovas(), e)).toMatchObject({ criados: 3, enviados: 1 });
    expect(await naoSairam(banco, "equipe_aviso_envio")).toEqual(Array(2).fill({ tentativas: 0, na_vez: true }));
    expect(await rodarAvisosDaEquipe(banco, chavesNovas(), { enviar: e.enviar })).toMatchObject({ criados: 0, enviados: 2 });
    expect(new Set(e.enviados).size).toBe(3);
    expect(e.enviados).toHaveLength(3);
  }));

it("conta do funcionário acima do limite: o que dá erro não segura os outros, o erro sobe no fim, e cada um é avisado uma vez", { timeout: 60_000 }, () =>
  comBancoSoDoTeste(db, "itemconta", async (banco) => {
    const pessoas = (await sql<{ id: number; unidade_id: number }>`SELECT u.id, (SELECT min(id) FROM unidade) AS unidade_id FROM usuario u ORDER BY u.id DESC LIMIT 3`.execute(banco)).rows;
    await banco.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      for (const [i, p] of pessoas.entries()) {
        await sql`INSERT INTO pedido (id, unidade_id, tipo, canal, aberto_por) OVERRIDING SYSTEM VALUE VALUES (${900001 + i}, ${p.unidade_id}, 'retirada', 'loja', 1)`.execute(trx);
        await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, funcionario_id, por, chave) VALUES (${900001 + i}, 900001, 'conta_funcionario', 90000000, ${p.id}, 1, ${`chave-${i}-teste`})`.execute(trx);
      }
    });
    await falharNaPrimeira(banco, "funcionario_conta_aviso", "INSERT ON funcionario_conta_aviso FOR EACH ROW");
    const avisados = async () => (await sql<{ f: number }>`SELECT (dados->>'funcionarioId')::int AS f FROM aviso WHERE tipo = 'funcionario.conta_acima' ORDER BY f`.execute(banco)).rows.map((x) => x.f);
    await expect(avisarContasDosFuncionarios(banco)).rejects.toThrow(/^1 item com erro \(os outros seguiram\)\. O primeiro, funcionário \d+: erro do teste$/);
    expect(await avisados()).toHaveLength(2);
    expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 1 });
    expect(await avisarContasDosFuncionarios(banco)).toEqual({ avisados: 0 });
    expect(await avisados()).toEqual(pessoas.map((p) => p.id).sort((a, b) => a - b));
  }));
