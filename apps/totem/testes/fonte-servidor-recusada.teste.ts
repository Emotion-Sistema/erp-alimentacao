import { describe, expect, it } from "vitest";
import { criarFonteDoServidor } from "../fonte/servidor";

/** Totem revogado ou sem parear (defeito 11, parecer 7): cada pergunta vira uma recusa registrada; a fonte espaça as perguntas. */
describe("o servidor não reconhece o aparelho", () => {
  function montar(status: number) {
    const r = { status, agora: 1_000_000, chamadas: 0 };
    const buscar = async () => {
      r.chamadas += 1;
      return new Response(JSON.stringify(r.status === 200 ? { loja: { aberta: true, texto: "", pagamento: true }, itens: [], nomesDosAlergenicos: {} } : { erro: "x", mensagem: "Recusado." }), { status: r.status });
    };
    return { r, fonte: criarFonteDoServidor({ buscar, agora: () => r.agora, gaveta: null }) };
  }

  it.each([401, 403])("com %i, uma pergunta por minuto, em qualquer rota; reconhecido de novo, volta na pergunta seguinte", async (status) => {
    const { r, fonte } = montar(status);
    // A tela tenta a cada 15 s: 5 minutos são 20 tentativas.
    for (let i = 0; i < 20; i++, r.agora += 15_000) {
      expect((await fonte.situacao()).noAr).toBe(false);
      await expect(fonte.situacaoDoPagamento("1")).rejects.toMatchObject({ status, message: "Recusado." });
    }
    expect(r.chamadas).toBe(5);
    r.status = 200;
    expect((await fonte.situacao()).noAr).toBe(true);
  });

  it("erro do servidor, 'muitos toques' ou conflito não espaçam: a próxima pergunta vai", async () => {
    for (const status of [500, 429, 409, 404]) {
      const { r, fonte } = montar(status);
      for (let i = 0; i < 3; i++) await expect(fonte.situacaoDoPagamento("1")).rejects.toMatchObject({ status });
      expect(r.chamadas).toBe(3);
    }
  });

  it("o relógio do aparelho foi acertado para trás no meio: a espera acaba, em vez de durar horas", async () => {
    const { r, fonte } = montar(401);
    await fonte.situacao();
    r.agora -= 3 * 60 * 60_000;
    r.status = 200;
    expect((await fonte.situacao()).noAr).toBe(true);
    expect(r.chamadas).toBe(2);
  });
});
