import { afterEach, describe, expect, it, vi } from "vitest";
import { criarFonteDoServidor } from "../fonte/servidor";

/**
 * A fonte REAL e o QR do "Acompanhe" da tela final (decisão 0076, adendo do totem): com o pagamento confirmado, a fonte pergunta
 * `GET /api/totem/pagamento/<id>/acompanhe` uma vez e põe a imagem em `comprovante.acompanharQr`; sem link, com erro ou sem resposta
 * em 3 s, a tela final sai sem o QR (a senha espera no máximo 3 s). Antes do pago, não pergunta. O `fetch` é de mentira.
 */
type Resposta = { status?: number; corpo?: unknown; espera?: Promise<void> };
function fonteCom(respostas: Record<string, Resposta>) {
  const chamadas: string[] = [];
  const f = criarFonteDoServidor({
    gaveta: null,
    buscar: async (url) => {
      const caminho = String(url).replace("/api/totem/", "");
      chamadas.push(caminho);
      const r = respostas[caminho.split("?")[0]!];
      if (r?.espera) await r.espera;
      return new Response(JSON.stringify(r?.corpo ?? { erro: "nao_encontrado", mensagem: "?" }), { status: r ? (r.status ?? 200) : 404 });
    },
  });
  return { f, chamadas };
}
const PAGO = { estado: "pago", pedidoId: 9, senha: "047", pagoEm: "2026-12-27T12:00:00.000Z", previsao: null, agora: "2026-12-27T12:00:01.000Z" };
const QR = "data:image/png;base64,QUNPTVBBTkhF";

afterEach(() => vi.useRealTimers());

describe("fonte real: o QR do Acompanhe na tela final", () => {
  it("pago: a imagem do servidor vai para comprovante.acompanharQr; perguntada uma vez só", async () => {
    const { f, chamadas } = fonteCom({ "pagamento/5": { corpo: PAGO }, "pagamento/5/acompanhe": { corpo: { qrImagem: QR } } });
    const s = await f.situacaoDoPagamento("5");
    expect(s).toMatchObject({ estado: "pago", senha: "047", comprovante: { notaQr: null, acompanharQr: QR } });
    await f.situacaoDoPagamento("5");
    expect(chamadas.filter((c) => c === "pagamento/5/acompanhe")).toHaveLength(1);
  });

  it("sem link, com erro do servidor ou sem resposta em 3 s: a senha aparece sem o QR", async () => {
    const semLink = fonteCom({ "pagamento/5": { corpo: PAGO }, "pagamento/5/acompanhe": { corpo: { qrImagem: null } } });
    expect(await semLink.f.situacaoDoPagamento("5")).toMatchObject({ estado: "pago", comprovante: { acompanharQr: null } });
    const comErro = fonteCom({ "pagamento/5": { corpo: PAGO }, "pagamento/5/acompanhe": { status: 500, corpo: { erro: "interno", mensagem: "x" } } });
    expect(await comErro.f.situacaoDoPagamento("5")).toMatchObject({ estado: "pago", comprovante: { acompanharQr: null } });
    // Sem resposta: a senha espera no máximo 3 s.
    vi.useFakeTimers();
    const lento = fonteCom({ "pagamento/5": { corpo: PAGO }, "pagamento/5/acompanhe": { corpo: { qrImagem: QR }, espera: new Promise(() => {}) } });
    const s = lento.f.situacaoDoPagamento("5");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await s).toMatchObject({ estado: "pago", senha: "047", comprovante: { acompanharQr: null } });
  });

  it("antes do pago (esperando o Pix, vencido, devolvido), a fonte não pergunta pelo QR", async () => {
    for (const corpo of [{ estado: "aguardando" }, { estado: "vencido" }, { estado: "devolvido", pedidoId: 9 }]) {
      const { f, chamadas } = fonteCom({ "pagamento/5": { corpo }, "pagamento/5/acompanhe": { corpo: { qrImagem: QR } } });
      await f.situacaoDoPagamento("5");
      expect(chamadas, corpo.estado).not.toContain("pagamento/5/acompanhe");
    }
  });
});
