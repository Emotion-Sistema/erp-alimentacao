/**
 * Caracteres invisíveis e de direção no que o público escreve (Portão 3, parte A, B3). A conferência é uma função só, usada
 * pela loja online, pela mesa e pelo totem; os testes contra o PostgreSQL real estão em apps/loja/testes (loja-online-api,
 * mesa-api). Aqui, a lista de casos e o esquema do totem (o mesmo `textoOpcional` da loja).
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { semControle, textoOpcional, validar } from "../src/loja-online-esquemas";
import { temCaractereInvisivel } from "../src/index";

const aceitos = [
  "José Conceição",
  "Ação, pão, maçã, Zoë, Ñandú",
  "e\u0301 (acento combinado)",
  "👨‍👩‍👧‍👦",
  "🏳️‍🌈",
  "👩🏽‍💻",
  "❤️‍🔥",
  "🧑🏽‍🤝‍🧑🏻",
  "🏃‍♀️",
  "👨‍🦰",
  "👁️‍🗨️",
  "🏴󠁧󠁢󠁥󠁮󠁧󠁿 e 🏴󠁧󠁢󠁳󠁣󠁴󠁿",
  "🇧🇷 1️⃣ 🧀",
];
const recusados = {
  "direção RLO/PDF": "Ana \u202Eodigep\u202C",
  "direção LRE": "a\u202Ab",
  "isolar direção": "a\u2066b\u2069",
  "marca LRM": "a\u200Eb",
  "marca RLM": "\u200Fa",
  "marca árabe": "a\u061Cb",
  "largura zero": "x\u200By",
  "não junta": "a\u200Cb",
  "junta fora de emoji": "a\u200Db",
  "junta no fim do emoji": "👍\u200D",
  "junta no começo": "\u200D👍",
  "word joiner": "a\u2060b",
  BOM: "\uFEFFoi",
  "hífen invisível": "so\u00ADft",
  "letra-etiqueta solta": "a\u{E0041}b",
  "etiqueta sem fim": "🏴\u{E0067}\u{E0062}",
  "quebra de linha": "a\nb",
  tabulação: "a\tb",
  ESC: "a\u001Bb",
};

describe("caractere invisível ou de direção (B3)", () => {
  it.each(aceitos)("aceita %s", (v) => {
    expect(temCaractereInvisivel(v)).toBe(false);
    expect(semControle(v)).toBe(true);
  });
  it.each(Object.entries(recusados))("recusa: %s", (_nome, v) => {
    expect(temCaractereInvisivel(v)).toBe(true);
  });
  it("o nome para chamar do totem (o mesmo textoOpcional da loja) recusa e aceita igual", () => {
    const esquema = z.object({ nome: textoOpcional("Nome para chamar", 40) }).strict();
    expect(() => validar(esquema, { nome: "Ana \u202Eodigep" })).toThrow("Nome para chamar: caractere inválido.");
    expect(validar(esquema, { nome: "Zé 👨‍👩‍👧" })).toEqual({ nome: "Zé 👨‍👩‍👧" });
  });
});
