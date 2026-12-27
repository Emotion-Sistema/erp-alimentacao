import { describe, expect, it } from "vitest";
import { criarFonteDoServidor } from "../fonte/servidor";
import type { PedidoDoTotem } from "../fonte/tipos";

/**
 * A fonte REAL e a conta do app (PR T3b; rotas ligadas na parte 2a): o QR, a situação, o "Sou eu", o sair, os pontos da revisão
 * e o "comConta" do Pagar vão às rotas /api/totem/conta/* e /api/totem/pagar no formato do servidor (totem-conta.ts e
 * totem-pedido.ts). O `fetch` é de mentira: só confere o caminho, o método e o corpo, e devolve o que o servidor devolveria.
 */
type Chamada = { caminho: string; metodo: string; corpo: unknown };
function fonteCom(respostas: Record<string, unknown>) {
  const chamadas: Chamada[] = [];
  const f = criarFonteDoServidor({
    chave: () => "totem-chave-de-teste-123456",
    buscar: async (url, init) => {
      const caminho = String(url).replace("/api/totem/", "");
      chamadas.push({ caminho, metodo: init?.method ?? "GET", corpo: init?.body ? JSON.parse(String(init.body)) : undefined });
      // A última cobrança do totem (H270): a fonte nova pergunta antes do Pagar; aqui, nenhuma.
      const r = { ultima: { cobrancaId: null, modo: null, venceEm: null, agora: "2026-12-26T12:00:00.000Z" }, ...respostas }[caminho.split("?")[0]!];
      return new Response(JSON.stringify(r ?? { erro: "nao_encontrado", mensagem: "?" }), { status: r ? 200 : 404 });
    },
  });
  return { f, chamadas };
}
const pedido: PedidoDoTotem = { modo: "aqui", nome: "", talheres: false, mesa: null, itens: [{ produtoId: 1, quantidade: 2, opcoes: [], sem: [], observacao: "" }] };

describe("fonte real: a conta do app (PR T3b, parte 2a)", () => {
  it("QR, situação (aguardando com o prazo), \"Sou eu\" e sair, no formato da tela", async () => {
    const { f, chamadas } = fonteCom({
      "conta/qr": { codigoId: "12", endereco: "https://loja.x/totem#abc", qrImagem: "data:image/png;base64,AA", expiraEm: "2026-12-28T12:02:00.000Z", agora: "2026-12-28T12:00:00.000Z" },
      conta: { estado: "aguardando", expiraEm: "2026-12-28T12:02:00.000Z" },
      "conta/confirmar": { estado: "conectado", conta: { primeiroNome: "Ana", pontos: 320 } },
      "conta/sair": { desconectou: true },
    });
    expect(await f.qrDaConta()).toEqual({ codigoId: "12", endereco: "https://loja.x/totem#abc", qrImagem: "data:image/png;base64,AA", venceEm: "2026-12-28T12:02:00.000Z" });
    expect(await f.situacaoDaConta("12")).toEqual({ estado: "aguardando", venceEm: "2026-12-28T12:02:00.000Z" });
    expect(await f.confirmarConta()).toEqual({ estado: "conectado", conta: { primeiroNome: "Ana", pontos: 320 } });
    await f.desconectarConta("inatividade");
    expect(chamadas).toEqual([
      { caminho: "conta/qr", metodo: "POST", corpo: {} },
      { caminho: "conta?codigo=12", metodo: "GET", corpo: undefined },
      { caminho: "conta/confirmar", metodo: "POST", corpo: {} },
      { caminho: "conta/sair", metodo: "POST", corpo: { motivo: "inatividade" } },
    ]);
  });

  it("a situação livre e o \"Você é ...?\" chegam como a tela espera", async () => {
    const livre = fonteCom({ conta: { estado: "livre", fim: "desconectado" } });
    expect(await livre.f.situacaoDaConta(null)).toEqual({ estado: "livre", fim: "desconectado" });
    expect(livre.chamadas[0]!.caminho).toBe("conta");
    const confirmar = fonteCom({ conta: { estado: "confirmar", primeiroNome: "Ana" } });
    expect(await confirmar.f.situacaoDaConta(null)).toEqual({ estado: "confirmar", primeiroNome: "Ana" });
  });

  it("a revisão traz os pontos da conta (nulo sem conta) e o Pagar manda se a tela mostrava a conta", async () => {
    const revisao = { itens: [{ nome: "X", detalhe: [], quantidade: 2, totalCentavos: 5180, problema: null }], totalCentavos: 5180, unidades: 2, previsao: null, impedimentos: [], podePagar: true };
    const com = fonteCom({ revisar: { ...revisao, conta: { pontos: 51 } }, pagar: { cobrancaId: 3, valorCentavos: 5180, venceEm: "2026-12-26T12:15:00.000Z", qrImagem: "data:," } });
    expect((await com.f.revisar(pedido)).pontos).toBe(51);
    // Sem os campos da parte 2b (um servidor de antes): sem desconto nem troca, e a tela não quebra.
    expect(await com.f.revisar(pedido)).toMatchObject({
      subtotalCentavos: 5180,
      descontoCentavos: 0,
      beneficios: { desconto: null, premios: [], disponiveis: [], saldo: null, resgatePontos: 0, autorizada: false, precisaConfirmar: false },
    });
    await com.f.pagarComPix(pedido, 5180, true);
    expect(com.chamadas.at(-1)!.corpo).toMatchObject({ chave: "totem-chave-de-teste-123456", totalVistoCentavos: 5180, comConta: true });
    const sem = fonteCom({ revisar: { ...revisao, conta: null }, pagar: { cobrancaId: 4, valorCentavos: 5180, venceEm: "2026-12-26T12:15:00.000Z", qrImagem: "data:," } });
    expect((await sem.f.revisar(pedido)).pontos).toBeNull();
    await sem.f.pagarComPix(pedido, 5180);
    expect(sem.chamadas.at(-1)!.corpo).toMatchObject({ comConta: false });
  });

  it("PR T3b parte 2b: o desconto e os prêmios da revisão; pedir a confirmação sem a antiga; a situação; o Pagar com a confirmação", async () => {
    const premio = { premioId: 7, nome: "Café do Clube", pontos: 100, valorCentavos: 800, disponivel: true, motivo: null };
    const conta = { pontos: 48, saldo: 320, desconto: { tipo: "clube", texto: "Clube E-MOTION (5% no app)", centavos: 259 }, premios: [premio], disponiveis: [premio], resgatePontos: 100, autorizada: true, precisaConfirmar: false };
    const { f, chamadas } = fonteCom({
      revisar: { itens: [{ nome: "X", detalhe: [], quantidade: 2, totalCentavos: 5180, problema: null }], subtotalCentavos: 5180, descontoCentavos: 259, totalCentavos: 4921, unidades: 3, previsao: null, impedimentos: [], podePagar: true, conta },
      "conta/confirmacao": { autorizacaoId: "55", digitos: "47", venceEm: "2026-12-26T12:10:00.000Z", descontoCentavos: 259, resgatePontos: 100, totalCentavos: 4921 },
      "conta/confirmacao/55": { estado: "autorizada" },
      pagar: { cobrancaId: 9, valorCentavos: 4921, venceEm: "2026-12-26T12:15:00.000Z", qrImagem: "data:," },
    });
    const comPremio: PedidoDoTotem = { ...pedido, premios: [7], autorizacaoId: "55" };
    const r = await f.revisar(comPremio);
    expect(r).toMatchObject({ subtotalCentavos: 5180, descontoCentavos: 259, totalCentavos: 4921, pontos: 48 });
    // A tela pública não recebe o tipo do desconto (H118): só o texto e o valor.
    expect(r.beneficios).toEqual({ desconto: { texto: "Clube E-MOTION (5% no app)", centavos: 259 }, premios: [premio], disponiveis: [premio], saldo: 320, resgatePontos: 100, autorizada: true, precisaConfirmar: false });
    expect(chamadas.at(-1)!.corpo).toMatchObject({ premios: [{ premioId: 7 }], autorizacaoId: "55" });
    expect(await f.pedirConfirmacao(comPremio)).toEqual({ autorizacaoId: "55", digitos: "47", venceEm: "2026-12-26T12:10:00.000Z", totalCentavos: 4921 });
    expect(chamadas.at(-1)).toMatchObject({ caminho: "conta/confirmacao", metodo: "POST" });
    expect(chamadas.at(-1)!.corpo).toMatchObject({ premios: [{ premioId: 7 }] });
    expect(chamadas.at(-1)!.corpo).not.toHaveProperty("autorizacaoId");
    expect(await f.situacaoDaConfirmacao("55")).toBe("autorizada");
    expect(chamadas.at(-1)).toMatchObject({ caminho: "conta/confirmacao/55", metodo: "GET" });
    await f.pagarComPix(comPremio, 4921, true);
    expect(chamadas.at(-1)!.corpo).toMatchObject({ totalVistoCentavos: 4921, comConta: true, autorizacaoId: "55", premios: [{ premioId: 7 }] });
  });

  it("\"Confirmar no celular\" com o sair da conta anterior ainda por chegar: sai primeiro; sem conseguir, não pede", async () => {
    const respostas: Record<string, unknown> = { "conta/confirmacao": { autorizacaoId: "55", digitos: "47", venceEm: "2026-12-26T12:10:00.000Z", descontoCentavos: 259, resgatePontos: 0, totalCentavos: 4921 } };
    const { f, chamadas } = fonteCom(respostas);
    await f.desconectarConta("sair").catch(() => undefined);
    await expect(f.pedirConfirmacao(pedido)).rejects.toThrow();
    expect(chamadas.map((c) => c.caminho)).toEqual(["conta/sair", "conta/sair"]);
    respostas["conta/sair"] = { desconectou: true };
    expect((await f.pedirConfirmacao(pedido)).digitos).toBe("47");
    expect(chamadas.map((c) => c.caminho).slice(2)).toEqual(["conta/sair", "conta/confirmacao"]);
  });
});
