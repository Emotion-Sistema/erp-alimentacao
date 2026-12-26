/**
 * Segundo fator obrigatório também para o financeiro e o contador (26/12/2026; Portão 3, revisão de segurança B, M4;
 * resposta do responsável "Sim"; decisão 0041, item 9), contra PostgreSQL real, como os cargos que já exigiam:
 * - sem o segundo fator configurado, a entrada fica pendente e leva a configurar; nada passa até confirmar;
 * - configurado, cada entrada nova pede o código (pendente até confirmar), e o código vale;
 * - vale mesmo agindo com outro cargo; os cargos da operação continuam sem.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Banco } from "@erp/banco";
import { atorDaSessao, CARGOS_COM_SEGUNDO_FATOR, confirmarSegundoFator, cpfFicticio, criarUsuario, darCargo, entrar, ErroDeRegra, exigeSegundoFator, exigir, iniciarSegundoFator, NOME_DO_CARGO, QUEM_TEM_SEGUNDO_FATOR } from "../src/index";
import { atorDoCargo, bancoDeTeste, cargoDeDadoAntigo, codigoAgora, prepararDados } from "./apoio";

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

  // Revisão do PR 473, M2: o cargo que exige o código vem DEPOIS do cargo ativo na ordem dos cargos (a pessoa entra com o
  // outro como cargo ativo). Assim, olhar só o cargo ativo deixaria a sessão sem pedir o código, e o teste fica vermelho.
  for (const [primeiro, comCodigo] of [["caixa", "contador"], ["motoboy", "contador"], ["gerente", "financeiro"]] as const) {
    it(`vale mesmo agindo com outro cargo: ${primeiro} que também é ${comCodigo} entra como ${primeiro} e precisa do código`, async () => {
      const p = await novaPessoa(primeiro);
      // O contador com outro cargo é dado antigo: desde 26/12/2026 o darCargo recusa (decisão 0041, item 9).
      if (comCodigo === "contador") await cargoDeDadoAntigo(db, p.id, comCodigo, (await atorDoCargo(db, "administrador")).usuarioId);
      else await darCargo(db, await atorDoCargo(db, "administrador"), p.id, { cargo: comCodigo });
      const a = (await entrar(db, { login: p.login, senha: SENHA }, origem)).ator;
      expect(a.cargoAtivo).toBe(primeiro);
      expect(exigeSegundoFator([a.cargoAtivo!])).toBe(false);
      expect(a.segundoFator).toBe("pendente");
      expect((await erroDe(exigir(db, a, "caixa.operar"))).codigo).toBe("segundo_fator");
    });
  }

  it("sessão aberta antes de ganhar o cargo: no pedido seguinte, a sessão fica pendente do código", async () => {
    const p = await novaPessoa("caixa");
    const { token, ator } = await entrar(db, { login: p.login, senha: SENHA }, origem);
    expect(ator.segundoFator).toBe("nao_exige");
    await exigir(db, ator, "caixa.operar");
    await darCargo(db, await atorDoCargo(db, "administrador"), p.id, { cargo: "financeiro" });
    // A mesma sessão (o mesmo cookie), lida de novo no pedido seguinte: o cargo ativo continua caixa, mas falta o código.
    const depois = (await atorDaSessao(db, token))!;
    expect(depois.cargoAtivo).toBe("caixa");
    expect(depois.segundoFator).toBe("pendente");
    expect((await erroDe(exigir(db, depois, "caixa.operar"))).codigo).toBe("segundo_fator");
  });

  it("as mensagens citam quem usa o código do celular a partir da lista (revisão do PR 473, B1)", () => {
    for (const c of CARGOS_COM_SEGUNDO_FATOR) expect(QUEM_TEM_SEGUNDO_FATOR.toLowerCase()).toContain(NOME_DO_CARGO[c].toLowerCase());
    expect(QUEM_TEM_SEGUNDO_FATOR).toContain("financeiro");
    expect(QUEM_TEM_SEGUNDO_FATOR).toContain("contador externo");
    for (const c of ["caixa", "supervisor", "motoboy"] as const) expect(QUEM_TEM_SEGUNDO_FATOR.toLowerCase()).not.toContain(NOME_DO_CARGO[c].toLowerCase());
  });

  it("os cargos da operação continuam entrando só com a senha", async () => {
    for (const cargo of ["caixa", "atendente", "motoboy", "supervisor", "gerente"]) {
      const p = await novaPessoa(cargo);
      expect((await entrar(db, { login: p.login, senha: SENHA }, origem)).ator.segundoFator, cargo).toBe("nao_exige");
    }
  });
});
