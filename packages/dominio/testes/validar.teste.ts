/**
 * A recusa de dados errados existe em dois jeitos, e a diferença é de propósito (faxina, item 19): quase todo o sistema diz
 * cada mensagem uma vez só (validar.ts); cadastros, embalagens, estoque, reposição e potes repetem a mensagem quando dois
 * campos têm o mesmo erro. Os textos estão por extenso: são os que a pessoa lê.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Banco } from "@erp/banco";
import { z } from "zod";
import {
  abrirContagem,
  cadastrarEmLote,
  chamarPelaMesa,
  dividirConta,
  entrarComCodigo,
  ErroDeRegra,
  guardarNaContaDoCliente,
  lancarPelaMesa,
  montarSaida,
  mudarDadosDoCliente,
  mudarPelaMesa,
  receberPotes,
  registrarEntrada,
  salvarFornecedor,
  salvarGrupoDeAdicionais,
  salvarModeloDeEmbalagem,
  salvarProduto,
  salvarSemanaDaUnidade,
  trocarPontosPelaMesa,
  type Ator,
} from "../src/index";
import { validar as validarRepetindo } from "../src/estoque-esquemas";
import { validar } from "../src/validar";
import { atorDoCargo, bancoDeTeste } from "./apoio";

const recusaDe = (fn: () => unknown): { codigo: string; mensagem: string } => {
  try {
    fn();
  } catch (e) {
    if (e instanceof ErroDeRegra) return { codigo: e.codigo, mensagem: e.message };
    throw e;
  }
  throw new Error("devia ter recusado");
};

describe("a conferência dos dados", () => {
  // Três falhas: duas com o mesmo texto e uma diferente no meio.
  const esquema = z.object({ de: z.string({ error: "Texto inválido." }), quantos: z.number({ error: "Número inválido." }), para: z.string({ error: "Texto inválido." }) });
  const errados = { de: 1, quantos: "x", para: 2 };

  it("a de todo o sistema diz cada mensagem uma vez, na ordem dos campos", () => {
    expect(recusaDe(() => validar(esquema, errados))).toEqual({ codigo: "dados_invalidos", mensagem: "Texto inválido. Número inválido." });
  });

  it("a do estoque e dos potes repete a mensagem de cada campo", () => {
    expect(recusaDe(() => validarRepetindo(esquema, errados))).toEqual({ codigo: "dados_invalidos", mensagem: "Texto inválido. Número inválido. Texto inválido." });
  });

  it("dado certo passa e volta como o formato manda (sem espaço em volta, sem campo a mais)", () => {
    const nome = z.object({ nome: z.string().trim() });
    for (const conferir of [validar, validarRepetindo]) expect(conferir(nome, { nome: " Ana ", outro: 1 })).toEqual({ nome: "Ana" });
  });
});

describe("a mesa pelo QR e a conta do cliente (público): cada mensagem uma vez só, antes de olhar o código ou a conta", () => {
  let db: Banco;
  beforeAll(() => {
    db = bancoDeTeste();
  });
  afterAll(() => db.destroy());

  it.each<[string, (dados: unknown) => Promise<unknown>, unknown, string]>([
    ["mesa: trocar pontos", (d) => trocarPontosPelaMesa(db, "x", "x", "x", d), { premioId: -0.5, pontosVistos: 0.5, chave: 1 }, "Prêmio não encontrado. Pontos inválidos. Chave inválida."],
    ["mesa: marcar", (d) => lancarPelaMesa(db, "x", "x", d), { produtoId: "x", quantidade: 0, chave: "!" }, "Chave inválida. Produto não encontrado. Quantidade de 1 a 99."],
    ["mesa: marcar com dois adicionais errados", (d) => lancarPelaMesa(db, "x", "x", d), { produtoId: 1, quantidade: 1, chave: "marcar-de-teste", escolha: { adicionais: [{}, {}] } }, "Adicional não encontrado. Quantidade do adicional inválida."],
    ["mesa: mudar", (d) => mudarPelaMesa(db, "x", "x", d), { itemId: 1, quantidade: 0 }, "Quantidade de 1 a 99."],
    ["mesa: chamar", (d) => chamarPelaMesa(db, "x", "x", d), {}, "Escolha o motivo."],
    ["conta: guardar o carrinho", (d) => guardarNaContaDoCliente(db, "x", d), { carrinho: [{}, {}], endereco: { rua: 1 } }, "Rua: texto inválido. Número inválido. Bairro não encontrado. Produto não encontrado. Quantidade inválida."],
    ["conta: nome e telefone", (d) => mudarDadosDoCliente(db, "x", d), { nome: "A", telefone: "1" }, "Nome: pelo menos 2 letras. Telefone: o DDD e o número (10 ou 11 números)."],
    ["conta: entrar", (d) => entrarComCodigo(db, d, { ip: null, aparelho: null }), { email: "x", codigo: "1" }, "E-mail inválido: confira (ex.: nome@exemplo.com). O código tem 6 números."],
  ])("%s", async (_, fn, dados, texto) => {
    const e = await fn(dados).then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(ErroDeRegra);
    expect({ codigo: (e as ErroDeRegra).codigo, mensagem: (e as ErroDeRegra).message }).toEqual({ codigo: "dados_invalidos", mensagem: texto });
  });
});

describe("o texto que a pessoa lê quando dois campos têm o mesmo erro", () => {
  let db: Banco;
  let ator: Ator;
  beforeAll(async () => {
    db = bancoDeTeste();
    ator = await atorDoCargo(db, "programador");
  });
  afterAll(() => db.destroy());

  type Funcao = (db: Banco, ator: Ator | null, dados: unknown) => Promise<unknown>;
  const recusa = async (fn: Funcao, dados: unknown) => {
    const e = await fn(db, ator, dados).then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(ErroDeRegra);
    expect((e as ErroDeRegra).codigo).toBe("dados_invalidos");
    return (e as ErroDeRegra).message;
  };

  it.each<[string, Funcao, unknown, string]>([
    ["adicionais", salvarGrupoDeAdicionais, { itens: [{}, {}] }, "Informe o nome do adicional. Preço do adicional: em centavos, um número inteiro."],
    ["horários", salvarSemanaDaUnidade, { dias: [{ dia: 1 }, { dia: 2 }] }, "Diga se abre ou não. Mande os 7 dias da semana."],
    ["contagem do estoque", abrirContagem, { area: "cozinha", itens: [{}, {}] }, "Tipo de contagem: de itens ou inventário. Escolha um ingrediente ou um preparo."],
    ["produtos", salvarProduto, { gruposAdicionais: ["x", "x"] }, "Grupo de adicionais não encontrado."],
    ["saída do motoboy", montarSaida, { motoboyId: 1, pedidoIds: ["x", "x"] }, "Pedido inválido."],
    [
      "dividir a conta",
      dividirConta,
      { pedidoId: 1, chave: "divisao-de-teste", regras: [1, 2].map((itemId) => ({ itemId, modo: "valor", pagadores: ["Ana"], pesos: null })) },
      "Divisão incompleta: diga a parte de cada um.",
    ],
  ])("%s: cada mensagem uma vez só", async (_, fn, dados, texto) => {
    expect(await recusa(fn, dados)).toBe(texto);
  });

  it.each<[string, Funcao, unknown, string]>([
    [
      "cadastros (ingredientes em lote)",
      cadastrarEmLote,
      [{}, {}],
      "Informe o nome do ingrediente. Escolha a unidade do estoque: kg, g, L, ml, un ou dz. Escolha a área de estoque. Informe o nome do ingrediente. Escolha a unidade do estoque: kg, g, L, ml, un ou dz. Escolha a área de estoque.",
    ],
    ["cadastros (fornecedor)", salvarFornecedor, { nome: "Fornecedor", contato: 5, telefone: 5 }, "Invalid input: expected string, received number Invalid input: expected string, received number"],
    ["embalagens", salvarModeloDeEmbalagem, { tipo: "saco", id: "x", fornecedorId: "x" }, "Invalid input: expected number, received string Invalid input: expected number, received string"],
    [
      "entrada do estoque",
      registrarEntrada,
      { itens: [{}, {}] },
      "Quantidade em formato inválido. Local inválido: em uso ou guardado. Quantidade em formato inválido. Local inválido: em uso ou guardado.",
    ],
    [
      "potes",
      receberPotes,
      { chave: "00000000-0000-4000-8000-000000000001", itens: [{ saborId: 0 }, { saborId: 0 }] },
      "Sabor não encontrado. Quantidade: de 1 a 50 potes. Data em formato inválido (use AAAA-MM-DD). Sabor não encontrado. Quantidade: de 1 a 50 potes. Data em formato inválido (use AAAA-MM-DD).",
    ],
  ])("%s: repete, como sempre foi", async (_, fn, dados, texto) => {
    expect(await recusa(fn, dados)).toBe(texto);
  });
});
