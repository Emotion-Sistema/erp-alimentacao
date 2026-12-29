/**
 * A descrição do item no ticket da produção, cortada no limite (revisão do PR 694, 2ª rodada, L4): por caractere de verdade
 * (ponto de código), como o banco conta, sem partir um emoji ao meio. Partido, sobrava meio caractere (o banco grava um
 * caractere trocado) e a anonimização da 0177 não reconhecia o começo da observação. Sem banco: só a montagem do texto.
 */
import { describe, expect, it } from "vitest";
import { descricaoDoTicket, LIMITE_DA_DESCRICAO_DO_TICKET } from "../src/pedidos-comum";

/** Sobrou meio caractere (um par de surrogates sozinho)? */
const meioCaractere = (t: string) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(t);

describe("descrição do item no ticket (limite de 500 caracteres)", () => {
  it("junta os pedaços com ' · ' e não corta o que cabe", () => {
    expect(descricaoDoTicket(["X-Burger (Grande)", "+ Bacon", "Obs.: sem cebola 😀"])).toBe("X-Burger (Grande) · + Bacon · Obs.: sem cebola 😀");
  });

  it("corta em 500 caracteres de verdade: o emoji na divisa entra inteiro ou fica de fora, nunca pela metade", () => {
    const nome = "a".repeat(LIMITE_DA_DESCRICAO_DO_TICKET - 12);
    const pedacos = [nome, "Obs.: 😀😀😀 sem sal"];
    // O corte de antes (por unidade de 16 bits) partia o 3º emoji ao meio.
    expect(meioCaractere(pedacos.join(" · ").slice(0, LIMITE_DA_DESCRICAO_DO_TICKET))).toBe(true);
    const d = descricaoDoTicket(pedacos);
    expect(meioCaractere(d)).toBe(false);
    expect(Array.from(d)).toHaveLength(LIMITE_DA_DESCRICAO_DO_TICKET);
    expect(d.endsWith(" · Obs.: 😀😀😀")).toBe(true);
    // O que sobrou depois do " · Obs.: " é o começo da observação (a 0177 reconhece e tira).
    expect("😀😀😀 sem sal".startsWith(d.slice(d.lastIndexOf(" · Obs.: ") + " · Obs.: ".length))).toBe(true);
  });
});
