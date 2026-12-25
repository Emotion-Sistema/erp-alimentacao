/**
 * Segundo fator obrigatório também para o financeiro e o contador (26/12/2026; Portão 3, revisão de segurança B, M4;
 * resposta do responsável "Sim"; decisão 0041, item 9), contra PostgreSQL real, como os cargos que já exigiam:
 * - sem o segundo fator configurado, a entrada fica pendente e leva a configurar; nada passa até confirmar;
 * - configurado, cada entrada nova pede o código (pendente até confirmar), e o código vale;
 * - vale mesmo agindo com outro cargo; os cargos da operação continuam sem.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Banco } from "@erp/banco";
import { confirmarSegundoFator, cpfFicticio, criarUsuario, darCargo, entrar, ErroDeRegra, exigir, iniciarSegundoFator } from "../src/index";
import { atorDoCargo, bancoDeTeste, codigoAgora, prepararDados } from "./apoio";

let db: Banco;
let unidadeId: number;
const origem = { ip: "127.0.0.1", agente: "teste" };
const SENHA = "uma-senha-longa-do-financeiro";

beforeAll(async () => {
  db = bancoDeTeste();
  ({ unidadeId } = await prepararDados(db));
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

let contador = 0;
async function novaPessoa(cargo: string) {
  const adm = await atorDoCargo(db, "administrador");
  const login = `p3.2f.${cargo}.${Date.now().toString(36)}.${++contador}`;
  const u = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: SENHA, cargo, unidadeId });
  return { id: u.id, login };
}

/** Uma ação que o cargo tem: o financeiro vê o financeiro; o contador vê a contabilidade. */
const ACAO = { financeiro: "financeiro.ver", contador: "contabil.ver" } as const;

describe("segundo fator do financeiro e do contador (decisão 0041, item 9)", () => {
  for (const cargo of ["financeiro", "contador"] as const) {
    it(`${cargo}: sem o segundo fator, a entrada leva a configurar e nada passa; configurado, cada entrada pede o código`, async () => {
      const p = await novaPessoa(cargo);
      const primeira = (await entrar(db, { login: p.login, senha: SENHA }, origem)).ator;
      expect([primeira.segundoFator, primeira.segundoFatorConfigurado]).toEqual(["pendente", false]);
      expect((await erroDe(exigir(db, primeira, ACAO[cargo]))).codigo).toBe("segundo_fator");
      // Configura (a tela /segundo-fator mostra o QR) e confirma: aí a ação passa.
      const { segredo } = await iniciarSegundoFator(db, primeira);
      const ok = await confirmarSegundoFator(db, primeira, { codigo: codigoAgora(segredo) });
      expect(ok.segundoFator).toBe("ok");
      await exigir(db, ok, ACAO[cargo]);
      // Entrada nova: o código é pedido de novo (o configurado não se refaz sozinho).
      const segunda = (await entrar(db, { login: p.login, senha: SENHA }, origem)).ator;
      expect([segunda.segundoFator, segunda.segundoFatorConfigurado]).toEqual(["pendente", true]);
      expect((await erroDe(exigir(db, segunda, ACAO[cargo]))).codigo).toBe("segundo_fator");
      expect((await erroDe(iniciarSegundoFator(db, segunda))).codigo).toBe("conflito");
      expect((await erroDe(confirmarSegundoFator(db, segunda, { codigo: "000000" }))).codigo).toBe("dados_invalidos");
    });
  }

  it("vale mesmo agindo com outro cargo: o caixa que também é financeiro precisa do código", async () => {
    const p = await novaPessoa("caixa");
    const semFinanceiro = (await entrar(db, { login: p.login, senha: SENHA }, origem)).ator;
    expect(semFinanceiro.segundoFator).toBe("nao_exige");
    await darCargo(db, await atorDoCargo(db, "administrador"), p.id, { cargo: "financeiro" });
    const comFinanceiro = (await entrar(db, { login: p.login, senha: SENHA }, origem)).ator;
    expect(comFinanceiro.segundoFator).toBe("pendente");
  });

  it("os cargos da operação continuam entrando só com a senha", async () => {
    for (const cargo of ["caixa", "atendente", "motoboy", "supervisor", "gerente"]) {
      const p = await novaPessoa(cargo);
      expect((await entrar(db, { login: p.login, senha: SENHA }, origem)).ator.segundoFator, cargo).toBe("nao_exige");
    }
  });
});
