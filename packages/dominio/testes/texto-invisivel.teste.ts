/**
 * Caracteres invisíveis e de direção no que o público escreve (Portão 3, parte A, B3). A conferência é uma função só, usada
 * pela loja online, pela mesa e pelo totem; os testes contra o PostgreSQL real estão em apps/loja/testes (loja-online-api,
 * mesa-api). Aqui, a lista de casos e o esquema do totem (o mesmo `textoOpcional` da loja).
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { semControle, textoOpcional } from "../src/loja-online-esquemas";
import { validar } from "../src/validar";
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
  // Revisão do PR 486: o seletor de texto antes do ZWJ, o ZWNJ do persa e o ZWJ e o ZWNJ das escritas indianas.
  "❤\uFE0E\u200D🔥",
  "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645 (persa: mikhaham)",
  "\u0628\u064E\u200C\u0647 (árabe com vogal curta antes do ZWNJ)",
  "\u0915\u094D\u200D\u0937 (devanágari com ZWJ)",
  "\u0915\u094D\u200C\u0937 (devanágari com ZWNJ)",
  "\u0D15\u0D4D\u200D\u0D37 (malaiala)",
  "\u0DC1\u0DCA\u200D\u0DBB\u0DD3 (cingalês)",
  "a\u0301\u0302\u0303\u0304 (4 marcas)",
  "Tiếng Việt",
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
  // Revisão do PR 486.
  "separador de linha": "a\u2028b",
  "separador de parágrafo": "a\u2029b",
  "preenchimento coreano (U+3164)": "\u3164",
  "preenchimento coreano (U+115F)": "a\u115Fb",
  "preenchimento coreano (U+1160)": "a\u1160b",
  "preenchimento coreano (U+FFA0)": "a\uFFA0b",
  "braile vazio": "a\u2800b",
  "5 marcas seguidas": "a\u0301\u0302\u0303\u0304\u0305",
  "texto derretido": "Z\u0351\u036B\u0343\u036A\u0302\u036B\u033D\u034F\u0334\u0319\u0324ALGO",
  "ZWNJ entre letras latinas": "a\u200Cb",
  "ZWNJ no fim da palavra persa": "\u0645\u06CC\u200C",
  "ZWNJ entre persa e latina": "\u0645\u200Cb",
  "ZWJ antes de emoji sem emoji antes": "x\uFE0E\u200D🔥",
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
