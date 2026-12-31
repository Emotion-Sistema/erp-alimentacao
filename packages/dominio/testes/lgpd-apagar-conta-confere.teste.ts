/**
 * O "Apagar minha conta" (LGPD; RC-21 §5a) só responde "apagada" com a conta apagada DE VERDADE, conferida no banco: o fim
 * gravado e nenhum dado pessoal (achado da revisão de 31/12/2026). Antes, com a sessão terminada no meio (o "Sair" de outra aba logo
 * antes de `loja_conta_apagar_dados`), a resposta era `{ apagada: true }` com os dados ainda no banco, ou o erro cru do banco.
 * Agora, em todos esses casos: "Entre na sua conta de novo para apagar", e nada muda. Contra PostgreSQL real, com o papel real
 * da loja e só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { apagarContaDoCliente, contaDaSessao, entrarComCodigo, enviadorSimulado, ErroDeRegra, guardarNaContaDoCliente, mudarDadosDoCliente, pedirCodigoDeEntrada, sairDaContaDoCliente, VERSAO_DO_ACEITE } from "../src/index";
import { bancoDaLoja, bancoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const ENTRE_DE_NOVO = /^Entre na sua conta de novo/;

async function entrar(email = `apagar.${s}.${++n}@exemplo.com`) {
  const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email }, enviadorSimulado);
  const r = await entrarComCodigo(
    loja,
    { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente Apagar ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } },
    { ip: null },
    null,
  );
  if (!r.entrou) throw new Error("não entrou");
  return { email, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
/** O que o banco tem da conta (pelo dono do banco: a loja não lê estas tabelas). */
const noBanco = async (contaId: number) =>
  (
    await sql<{ dados: boolean; fim: boolean }>`SELECT EXISTS (SELECT 1 FROM cliente_dados WHERE conta_id = ${contaId}) AS dados,
      EXISTS (SELECT 1 FROM cliente_conta_fim WHERE conta_id = ${contaId}) AS fim`.execute(db)
  ).rows[0]!;
/** A outra aba sai (o fim desta sessão), por fora da transação do apagar. */
const outraAbaSai = (segredo: string) => sql`UPDATE cliente_sessao SET encerrada_em = now() WHERE resumo = sha256(convert_to(${segredo}, 'UTF8')) AND encerrada_em IS NULL`.execute(db);

/** Antes da primeira consulta que começa com `inicio`, roda `antes` (a corrida no mesmo instante). */
async function comCorrida<T>(inicio: string, antes: () => Promise<unknown>, fn: () => Promise<T>): Promise<{ resultado?: T; erro?: unknown; houve: boolean }> {
  const original = pg.Client.prototype.query;
  let houve = false;
  pg.Client.prototype.query = function (this: pg.Client, ...args: unknown[]) {
    if (!houve && typeof args[0] === "string" && args[0].trimStart().startsWith(inicio)) {
      houve = true;
      return antes().then(() => (original as (...a: unknown[]) => unknown).apply(this, args));
    }
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  } as typeof pg.Client.prototype.query;
  try {
    return { resultado: await fn(), houve };
  } catch (erro) {
    return { erro, houve };
  } finally {
    pg.Client.prototype.query = original;
  }
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
}, 120_000);
afterAll(async () => {
  await loja.destroy();
  await db.destroy();
});

describe("o \"Apagar minha conta\" só diz \"apagada\" com a conta apagada no banco", () => {
  it("a corrida forçada: a outra aba sai logo antes de loja_conta_apagar_dados; nada é apagado e a resposta pede para entrar de novo", async () => {
    const c = await entrar();
    const r = await comCorrida("SELECT loja_conta_apagar_dados(", () => outraAbaSai(c.segredo), () => apagarContaDoCliente(loja, c.segredo, { confirmar: true }));
    expect(r.houve).toBe(true);
    expect(r.resultado).toBeUndefined();
    expect(r.erro).toBeInstanceOf(ErroDeRegra);
    expect(r.erro).toMatchObject({ codigo: "nao_autenticado", message: "Entre na sua conta de novo para apagar (o código chega no e-mail)." });
    expect(await noBanco(c.contaId)).toEqual({ dados: true, fim: false });
    // Entrando de novo, apaga de verdade.
    const deNovo = await entrar(c.email);
    expect(deNovo.contaId).toBe(c.contaId);
    expect(await apagarContaDoCliente(loja, deNovo.segredo, { confirmar: true })).toEqual({ apagada: true });
    expect(await noBanco(c.contaId)).toEqual({ dados: false, fim: true });
  });

  it("a corrida forçada no meio (depois de apagar os dados, antes de encerrar as sessões): tudo volta, sem erro cru", async () => {
    const c = await entrar();
    const r = await comCorrida("UPDATE cliente_sessao SET encerrada_em = now() WHERE conta_id", () => outraAbaSai(c.segredo), () => apagarContaDoCliente(loja, c.segredo, { confirmar: true }));
    expect(r.houve).toBe(true);
    expect(r.erro).toMatchObject({ codigo: "nao_autenticado" });
    expect((r.erro as Error).message).toMatch(ENTRE_DE_NOVO);
    expect(await noBanco(c.contaId)).toEqual({ dados: true, fim: false });
  });

  it("outra aba já apagou: a segunda resposta também é \"apagada\" (conferida no banco)", async () => {
    const c = await entrar();
    const outra = await entrar(c.email);
    const r = await comCorrida("SELECT loja_conta_apagar_dados(", () => apagarContaDoCliente(loja, outra.segredo, { confirmar: true }), () => apagarContaDoCliente(loja, c.segredo, { confirmar: true }));
    expect(r.houve).toBe(true);
    expect(r.resultado).toEqual({ apagada: true });
    expect(await noBanco(c.contaId)).toEqual({ dados: false, fim: true });
  });

  it("12 corridas naturais entre \"Sair\" e \"Apagar\": nenhuma diz \"apagada\" sem ter apagado, nenhuma mostra o erro cru", async () => {
    const resultados: string[] = [];
    for (let i = 0; i < 12; i++) {
      const c = await entrar();
      // Um atraso variável no "Sair" (0 a 15 ms; revisão do PR 803, L3): ora ele chega antes, ora no meio, ora depois do apagar.
      const atraso = (i % 6) * 3;
      const sair = new Promise((ok) => setTimeout(ok, atraso)).then(() => sairDaContaDoCliente(loja, c.segredo));
      const [, apagar] = await Promise.allSettled([sair, apagarContaDoCliente(loja, c.segredo, { confirmar: true })]);
      const banco = await noBanco(c.contaId);
      if (apagar.status === "fulfilled") {
        expect(apagar.value, `corrida ${i}`).toEqual({ apagada: true });
        expect(banco, `corrida ${i}: disse apagada`).toEqual({ dados: false, fim: true });
        resultados.push("apagada");
      } else {
        expect(apagar.reason, `corrida ${i}: ${String(apagar.reason)}`).toBeInstanceOf(ErroDeRegra);
        expect(apagar.reason, `corrida ${i}`).toMatchObject({ codigo: "nao_autenticado" });
        expect((apagar.reason as Error).message, `corrida ${i}`).toMatch(ENTRE_DE_NOVO);
        expect(banco, `corrida ${i}: pediu para entrar de novo`).toEqual({ dados: true, fim: false });
        resultados.push("entre de novo");
      }
    }
    expect(resultados).toHaveLength(12);
  }, 60_000);
});

/** O nome e o carrinho da conta no banco (pelo dono do banco). */
const nomeECarrinho = async (contaId: number) =>
  (await sql<{ nome: string; carrinho: unknown }>`SELECT nome, carrinho FROM cliente_dados WHERE conta_id = ${contaId}`.execute(db)).rows[0]!;
const CARRINHO = [{ produtoId: 1, quantidade: 2 }];

describe("a correção dos dados e o carrinho: nunca \"feito\" sem ter feito (revisão do PR 803)", () => {
  for (const [onde, inicio] of [
    ["logo antes de mudar", "SELECT loja_conta_mudar_dados("],
    ["depois de mudar, antes do evento", "INSERT INTO cliente_evento"],
    ["depois do evento, antes de ler a conta para a resposta", "SELECT nome, email, telefone, endereco, carrinho FROM loja_conta_dados("],
  ] as const) {
    it(`mudar os dados com a sessão terminada ${onde}: pede para entrar de novo, sem erro cru e sem resposta vazia; nada muda`, async () => {
      const c = await entrar();
      const r = await comCorrida(inicio, () => outraAbaSai(c.segredo), () => mudarDadosDoCliente(loja, c.segredo, { nome: "Nome Novo", telefone: "32988887777" }));
      expect(r.houve).toBe(true);
      expect(r.resultado).toBeUndefined();
      expect(r.erro).toBeInstanceOf(ErroDeRegra);
      expect(r.erro).toMatchObject({ codigo: "nao_autenticado" });
      expect((r.erro as Error).message).toMatch(ENTRE_DE_NOVO);
      expect((await nomeECarrinho(c.contaId)).nome).toBe(`Cliente Apagar ${s}`);
    });
  }

  it("guardar o carrinho com a sessão terminada logo antes: pede para entrar de novo (nunca \"ok\" sem guardar); nada muda", async () => {
    const c = await entrar();
    const r = await comCorrida("SELECT loja_conta_guardar_carrinho(", () => outraAbaSai(c.segredo), () => guardarNaContaDoCliente(loja, c.segredo, { carrinho: CARRINHO }));
    expect(r.houve).toBe(true);
    expect(r.resultado).toBeUndefined();
    expect(r.erro).toMatchObject({ codigo: "nao_autenticado" });
    expect((await nomeECarrinho(c.contaId)).carrinho).toBeNull();
  });

  it("12 corridas naturais entre \"Sair\" e \"Mudar os dados\" (com atraso variável): ou mudou e responde a conta mudada, ou pede para entrar de novo e nada mudou", async () => {
    for (let i = 0; i < 12; i++) {
      const c = await entrar();
      const novo = `Nome Corrida ${i}`;
      const sair = new Promise((ok) => setTimeout(ok, (i % 6) * 3)).then(() => sairDaContaDoCliente(loja, c.segredo));
      const [, mudar] = await Promise.allSettled([sair, mudarDadosDoCliente(loja, c.segredo, { nome: novo, telefone: "32988887777" })]);
      const nome = (await nomeECarrinho(c.contaId)).nome;
      if (mudar.status === "fulfilled") {
        expect(mudar.value, `corrida ${i}: resposta vazia`).toBeTruthy();
        expect(mudar.value.nome, `corrida ${i}`).toBe(novo);
        expect(nome, `corrida ${i}: disse que mudou`).toBe(novo);
      } else {
        expect(mudar.reason, `corrida ${i}: ${String(mudar.reason)}`).toBeInstanceOf(ErroDeRegra);
        expect((mudar.reason as Error).message, `corrida ${i}`).toMatch(ENTRE_DE_NOVO);
        expect(nome, `corrida ${i}: pediu para entrar de novo`).toBe(`Cliente Apagar ${s}`);
      }
    }
  }, 60_000);
});
