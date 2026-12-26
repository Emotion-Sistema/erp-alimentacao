import { describe, expect, it } from "vitest";
import { conferirColunasEOrdem, semAcento, validadorDePreferencias } from "../app/lista-padrao/preferencias";

/** O que a lista guarda no aparelho pode voltar estragado ou de uma versão antiga: a parte ruim volta ao padrão, a boa fica. */
const PADRAO = { visao: "todos" as "todos" | "ativos", escondidas: ["setor"], ordem: null };
const CASOS: [string, unknown, ReturnType<typeof conferirColunasEOrdem>, string][] = [
  ["certo", { visao: "ativos", escondidas: ["preco"], ordem: { coluna: "nome", sentido: "desc" } }, { escondidas: ["preco"], ordem: { coluna: "nome", sentido: "desc" } }, "ativos"],
  ["nenhuma coluna escondida não é o padrão", { escondidas: [] }, { escondidas: [], ordem: null }, "todos"],
  ["visão que não existe mais", { visao: "antiga", escondidas: ["preco"] }, { escondidas: ["preco"], ordem: null }, "todos"],
  ["colunas que não são texto", { visao: "ativos", escondidas: [1, null, "preco", {}] }, { escondidas: ["preco"], ordem: null }, "ativos"],
  ["colunas demais", { escondidas: Array.from({ length: 30 }, (_, i) => `c${i}`) }, { escondidas: Array.from({ length: 20 }, (_, i) => `c${i}`), ordem: null }, "todos"],
  ["colunas que não são lista", { escondidas: "preco" }, { escondidas: ["setor"], ordem: null }, "todos"],
  ["ordem sem sentido", { ordem: { coluna: "nome", sentido: "lado" } }, { escondidas: ["setor"], ordem: null }, "todos"],
  ["ordem com coluna estranha", { ordem: { coluna: 3, sentido: "asc" } }, { escondidas: ["setor"], ordem: null }, "todos"],
  ["ordem com sobra: só coluna e sentido", { ordem: { coluna: "nome", sentido: "asc", x: 1 } }, { escondidas: ["setor"], ordem: { coluna: "nome", sentido: "asc" } }, "todos"],
];

describe("preferências das listas neste aparelho", () => {
  for (const [nome, guardado, comum, visao] of CASOS) {
    it(nome, () => {
      expect(validadorDePreferencias(["todos", "ativos"], PADRAO)(guardado)).toEqual({ visao, ...comum });
      // Cofre e Fechamentos: colunas e ordem, nunca a visão.
      expect(conferirColunasEOrdem(guardado, PADRAO.escondidas)).toEqual(comum);
    });
  }

  it("o que não é objeto não vale", () => {
    for (const v of [null, undefined, "texto", 7, true]) {
      expect(validadorDePreferencias(["todos", "ativos"], PADRAO)(v)).toBeNull();
      expect(conferirColunasEOrdem(v, PADRAO.escondidas)).toBeNull();
    }
  });

  it("a busca ignora acento e maiúscula", () => {
    expect(["Pão", "AÇÚCAR", "João"].map(semAcento)).toEqual(["pao", "acucar", "joao"]);
  });
});
