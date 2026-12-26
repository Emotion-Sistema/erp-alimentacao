import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { esquemaItem } from "../../../packages/dominio/src/loja-online-esquemas";
import { Alergenos, textoDosOpcionais } from "../app/comum";
import { cabeNaObservacao, letrasParaEscrever, LETRAS_DA_OBSERVACAO, observacaoParaACozinha } from "../fonte/observacao";
import { criarFonteDoServidor, pedidoParaOServidor } from "../fonte/servidor";
import type { PedidoDoTotem } from "../fonte/tipos";

/** Segurança alimentar (defeito 13 da faxina): a frase do alérgeno faz sentido e nada do que o cliente escreveu some. */
describe("alérgenos que dependem da escolha (DF6)", () => {
  it("com a escolha conhecida, sem ela, e as duas juntas", () => {
    expect(textoDosOpcionais([])).toBe("");
    expect(textoDosOpcionais([{ nome: "glúten", itens: ["Nhoque", "Farofa"] }])).toBe("Contém glúten se pedir nhoque ou farofa.");
    expect(textoDosOpcionais([{ nome: "Leite", itens: [] }])).toBe("Pode conter leite, conforme a escolha.");
    expect(textoDosOpcionais([{ nome: "Leite", itens: [] }, { nome: "Glúten", itens: [] }, { nome: "Soja", itens: [] }])).toBe("Pode conter leite, glúten ou soja, conforme a escolha.");
    expect(textoDosOpcionais([{ nome: "glúten", itens: ["Nhoque"] }, { nome: "Leite", itens: [] }])).toBe("Contém glúten se pedir nhoque. Pode conter leite, conforme a escolha.");
  });

  it("a fonte real manda cada alérgeno da escolha com o nome dele", async () => {
    const item = { id: 1, nome: "X", categoria: { id: 1, nome: "C", ordem: 1 }, precoCentavos: 1, situacao: "disponivel", voltaAs: null, escolhas: null, alergenicos: { conferido: true, contem: ["soja"], tracos: [], opcionais: ["leite", "gluten"] } };
    const cardapio = { loja: { aberta: true, texto: "", pagamento: true }, itens: [item], nomesDosAlergenicos: { leite: "Leite", gluten: "Glúten", soja: "Soja" } };
    const f = criarFonteDoServidor({ buscar: async () => new Response(JSON.stringify(cardapio)) });
    const a = (await f.cardapio("noite")).produtos[0]!.alergenos;
    expect(a.contem).toEqual(["Soja"]);
    expect(textoDosOpcionais(a.opcionais)).toBe("Pode conter leite ou glúten, conforme a escolha.");
  });
});

describe("os selos de alérgeno na folha 'Combina com' (sem a frase de baixo)", () => {
  const selos = (contem: string[], opcionais: { nome: string; itens: string[] }[], curto: boolean) =>
    [...renderToStaticMarkup(createElement(Alergenos, { a: { conferido: true, contem, tracos: [], opcionais, vegetariano: false }, curto })).matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((m) => m[1]);

  it("os que dependem da escolha aparecem, também quando já há 'Contém ...'", () => {
    const opcionais = [{ nome: "Leite", itens: [] }, { nome: "glúten", itens: ["Nhoque"] }];
    expect(selos(["soja"], opcionais, true)).toEqual(["Contém soja", "Contém glúten se pedir nhoque. Pode conter leite, conforme a escolha"]);
    expect(selos([], opcionais, true)).toEqual(["Varia com o que você escolher", "Contém glúten se pedir nhoque. Pode conter leite, conforme a escolha"]);
    expect(selos(["soja"], [], true)).toEqual(["Contém soja"]);
  });

  it("na tela do produto, os selos são os de antes (a frase de baixo já diz)", () => {
    expect(selos(["soja"], [{ nome: "Leite", itens: [] }], false)).toEqual(["Contém soja"]);
    expect(selos([], [{ nome: "Leite", itens: [] }], false)).toEqual(["Varia com o que você escolher"]);
    expect(selos([], [], false)).toEqual(["Nenhum dos alérgenos principais"]);
  });
});

describe("a observação que chega à cozinha (DF7)", () => {
  const pedido = (sem: string[], observacao: string): PedidoDoTotem => ({ modo: "levar", nome: "", talheres: false, mesa: null, itens: [{ produtoId: 1, quantidade: 1, opcoes: [], sem, observacao }] });
  const enviada = (sem: string[], observacao: string) => pedidoParaOServidor(pedido(sem, observacao)).itens[0]!.observacao;

  it.each([[[]], [["Picles"]], [["Cebola caramelizada", "Barbecue", "Alface", "Tomate"]]])("tirando %j: o que a tela deixa escrever chega inteiro e o servidor aceita", (sem) => {
    const texto = `${"a".repeat(letrasParaEscrever(sem) - 7)} alergi`;
    expect(texto).toHaveLength(letrasParaEscrever(sem));
    const obs = enviada(sem, texto)!;
    expect(obs.endsWith(" alergi")).toBe(true);
    expect(obs).toBe(observacaoParaACozinha({ sem, observacao: texto }));
    expect(obs).toHaveLength(LETRAS_DA_OBSERVACAO);
    expect(esquemaItem.safeParse({ produtoId: 1, quantidade: 1, observacao: obs })).toMatchObject({ success: true, data: { observacao: obs } });
    // Uma letra a mais o servidor recusa (o teto da tela é o dele): nunca corta calado.
    expect(esquemaItem.safeParse({ produtoId: 1, quantidade: 1, observacao: `${obs}b` }).success).toBe(false);
    expect(enviada(sem, `${texto}b`)).toHaveLength(LETRAS_DA_OBSERVACAO + 1);
  });

  it("o formato não mudou: 'Sem: ...' primeiro, depois o texto; vazia não vai", () => {
    expect(enviada(["Picles", "Barbecue"], " bem passado ")).toBe("Sem: Picles, Barbecue. bem passado");
    expect(enviada(["Picles"], "")).toBe("Sem: Picles");
    expect(enviada([], "")).toBeUndefined();
  });

  it("sabe quando mais um 'Sem ...' não cabe", () => {
    expect(cabeNaObservacao({ sem: ["Picles"], observacao: "a".repeat(letrasParaEscrever(["Picles"])) })).toBe(true);
    expect(cabeNaObservacao({ sem: ["Picles"], observacao: "a".repeat(140) })).toBe(false);
  });
});
