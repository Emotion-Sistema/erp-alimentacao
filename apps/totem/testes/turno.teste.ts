import { describe, expect, it } from "vitest";
import { criarFonteFicticia } from "../fonte/ficticia";
import { criarFonteDoServidor } from "../fonte/servidor";
import type { Turno } from "../fonte/tipos";

/** O turno e o título do descanso são os mesmos na fonte de exemplo e na real (faxina, item 28). */
const FONTES = [
  ["fictícia", (agora: number) => criarFonteFicticia({ agora: () => agora })],
  ["real", (agora: number) => criarFonteDoServidor({ agora: () => agora, buscar: async () => new Response("{}", { status: 500 }) })],
] as const;

describe.each(FONTES)("turno e título na fonte %s", (_nome, criar) => {
  it.each([
    [0, 0, "manha", "Manhã – Conheça nossos cafés e salgados"],
    [10, 59, "manha", "Manhã – Conheça nossos cafés e salgados"],
    [11, 0, "almoco", "Almoço – Conheça nossos pratos do dia"],
    [14, 29, "almoco", "Almoço – Conheça nossos pratos do dia"],
    [14, 30, "tarde", "Tarde – Conheça nossos cafés e doces"],
    [17, 59, "tarde", "Tarde – Conheça nossos cafés e doces"],
    [18, 0, "noite", "Noite – Conheça nossos hambúrgueres e porções"],
    [23, 59, "noite", "Noite – Conheça nossos hambúrgueres e porções"],
  ] as [number, number, Turno, string][])("%i:%i", async (h, m, turno, titulo) => {
    const f = criar(new Date(2026, 11, 21, h, m).getTime());
    expect((await f.situacao()).turno).toBe(turno);
    expect((await f.descanso(turno)).titulo).toBe(titulo);
  });
});

it("na fonte real, com a hora do servidor, o turno é o dela, não o do relógio do aparelho", async () => {
  const noServidor = new Date(2026, 11, 21, 12, 0);
  const cardapio = { agora: noServidor.toISOString(), loja: { aberta: true, texto: "", pagamento: true }, itens: [], nomesDosAlergenicos: {} };
  for (const erroEmHoras of [7, -7]) {
    const f = criarFonteDoServidor({ agora: () => noServidor.getTime() + erroEmHoras * 3_600_000, buscar: async () => new Response(JSON.stringify(cardapio)), gaveta: null });
    expect((await f.situacao()).turno).toBe("almoco");
  }
});
