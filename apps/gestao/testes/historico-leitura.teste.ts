/**
 * Histórico de pedidos (decisão 0042, "Telas faltantes"): o caminho de falha das leituras do servidor e o estado de erro da
 * gaveta do pedido, sem o Next e sem mexer em permissão nem no esquema do banco (vale com qualquer papel, inclusive
 * superusuário). A recusa do domínio vira a mensagem de sempre; qualquer outra falha vira "Tentar de novo".
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Banco } from "@erp/banco";
import { ErroDeRegra, type Ator } from "@erp/dominio";
import { GavetaDoPedido } from "../app/historico/GavetaDoPedido";
import { doErro, lerPedido } from "../app/historico/leitura";

const ator = { usuarioId: 1, cargoAtivo: "gerente", unidadeId: 1, cargos: ["gerente"] } as unknown as Ator;

describe("Histórico: falhas de leitura", () => {
  afterEach(() => vi.restoreAllMocks());

  it("a recusa do domínio vira a mensagem; outra falha vira 'Tentar de novo' e fica no registro sem dado pessoal", () => {
    const registro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(doErro(new ErroDeRegra("dados_invalidos", "Data inválida."), ator, "histórico")).toEqual({ erro: "Data inválida.", falhou: false });
    expect(registro).not.toHaveBeenCalled();
    expect(doErro(new Error("conexão caiu"), ator, "histórico")).toEqual({ erro: "", falhou: true });
    expect(registro).toHaveBeenCalledOnce();
    expect(JSON.parse(registro.mock.calls[0]![0] as string)).toEqual({ nivel: "erro", mensagem: "histórico", usuarioId: 1, detalhe: "conexão caiu" });
  });

  it("o banco que falha ao ler o pedido dá a gaveta com 'Tentar de novo' (não derruba a página)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const quebrado = new Proxy({}, { get: () => () => { throw new Error("banco fora do ar"); } }) as unknown as Banco;
    const lido = await lerPedido(quebrado, ator, "123");
    expect(lido).toEqual({ id: "123", linha: null, erro: "", falhou: true });

    const html = renderToStaticMarkup(createElement(GavetaDoPedido, { id: "123", lido, aoFechar: () => undefined, aoTentarDeNovo: () => undefined }));
    expect(html).toContain('data-testid="pedido-erro"');
    expect(html).toContain("Não deu para abrir o pedido agora.");
    expect(html).toContain("Tentar de novo");
    expect(html).not.toContain('data-testid="linha-do-tempo"');
  });

  it("a recusa do domínio na gaveta mostra a mensagem dele, sem 'Tentar de novo'", () => {
    const html = renderToStaticMarkup(
      createElement(GavetaDoPedido, { id: "9", lido: { id: "9", linha: null, erro: "Pedido não encontrado.", falhou: false }, aoFechar: () => undefined, aoTentarDeNovo: () => undefined }),
    );
    expect(html).toContain("Pedido não encontrado.");
    expect(html).not.toContain("Tentar de novo");
  });
});
