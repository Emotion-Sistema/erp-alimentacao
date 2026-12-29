import { describe, expect, it, vi } from "vitest";
import { ErroDeRegra, type CodigoDeErro } from "@erp/dominio";
import * as loja from "../../loja/src/servidor/http";
import * as totem from "../servidor/http";

/**
 * As portas públicas da loja e do totem respondem e leem o corpo do mesmo jeito (faxina, item 20). O que é diferente de
 * propósito também está aqui: o totem SEMPRE exige a origem, só a loja mostra o `motivo`, e a frase do erro interno.
 */
const POST = "http://loja.local/x";
const pedido = (corpo: BodyInit | null, cabecalhos: Record<string, string> = {}) =>
  new Request(POST, { method: "POST", body: corpo, headers: { host: "loja.local", ...cabecalhos }, duplex: "half" } as RequestInit);
/** Corpo em pedaços, sem dizer o tamanho (quem mente ou manda aos poucos). */
const emPedacos = (pedacos: string[], aoCancelar = () => {}) => {
  const fila = [...pedacos];
  return new ReadableStream<Uint8Array>({
    pull(c) {
      const p = fila.shift();
      if (p === undefined) c.close();
      else c.enqueue(new TextEncoder().encode(p));
    },
    cancel: aoCancelar,
  });
};

describe.each([
  ["loja", loja],
  ["totem", totem],
])("rede pública: %s", (_nome, http) => {
  it("resposta JSON sem cache e fora da busca, com os cabeçalhos a mais", async () => {
    const r = http.json({ a: 1 }, 201, { "set-cookie": "x=1" });
    expect([r.status, await r.json()]).toEqual([201, { a: 1 }]);
    expect(Object.fromEntries(r.headers)).toEqual({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex", "set-cookie": "x=1" });
  });

  it("cada erro de regra vira o mesmo código HTTP", async () => {
    const codigos: Record<CodigoDeErro, number> = {
      nao_autenticado: 401,
      sem_permissao: 403,
      dados_invalidos: 400,
      conflito: 409,
      nao_encontrado: 404,
      bloqueado: 429,
      segundo_fator: 401,
      confirmar_codigo: 401,
      trocar_senha: 409,
      desatualizado: 409,
    };
    for (const [codigo, status] of Object.entries(codigos)) {
      const r = http.respostaDeErro(new ErroDeRegra(codigo as CodigoDeErro, "Frase.", { segredo: "interno" }));
      expect([r.status, await r.json()]).toEqual([status, { erro: codigo, mensagem: "Frase." }]);
    }
  });

  it("lê o corpo até o teto; vazio vira {}; quebrado e grande são recusados", async () => {
    expect(await http.corpoJson(pedido('{"a":"é"}'), 10)).toEqual({ a: "é" }); // 10 bytes certinhos
    expect(await http.corpoJson(pedido(null), 10)).toEqual({});
    expect(await http.corpoJson(pedido(""), 10)).toEqual({});
    expect(await http.corpoJson(pedido(emPedacos(['{"a"', ":1}"])), 10)).toEqual({ a: 1 });
    await expect(http.corpoJson(pedido("{quebrado"), 100)).rejects.toMatchObject({ codigo: "dados_invalidos", message: "Corpo da requisição inválido." });
    await expect(http.corpoJson(pedido('{"a":"éé"}'), 10)).rejects.toMatchObject({ codigo: "dados_invalidos", message: "Pedido grande demais." });
  });

  it("recusa pelo tamanho declarado sem ler, e corta quem manda aos pedaços", async () => {
    await expect(http.corpoJson(pedido("{}", { "content-length": "11" }), 10)).rejects.toMatchObject({ message: "Pedido grande demais." });
    const cancelado = vi.fn();
    await expect(http.corpoJson(pedido(emPedacos(["123456", "123456", "123456", "123456"], cancelado)), 10)).rejects.toMatchObject({ message: "Pedido grande demais." });
    expect(cancelado).toHaveBeenCalled();
  });
});

describe("o que é diferente de propósito", () => {
  it("o totem sempre exige a origem; a loja, só quando pedido", () => {
    const sem = pedido("{}");
    expect(() => totem.conferirOrigem(sem)).toThrow("Requisição sem origem recusada.");
    expect(() => loja.conferirOrigem(sem)).not.toThrow();
    expect(() => loja.conferirOrigem(sem, { exigir: true })).toThrow("Requisição sem origem recusada.");
    for (const h of [totem, loja]) {
      expect(() => h.conferirOrigem(pedido("{}", { origin: "https://outro.site" }))).toThrow("Requisição de outra origem recusada.");
      expect(() => h.conferirOrigem(pedido("{}", { origin: "http://loja.local" }))).not.toThrow();
    }
  });

  it("só a loja mostra o motivo público; cada uma tem a própria frase de erro interno", async () => {
    const erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const comMotivo = new ErroDeRegra("conflito", "Frase.", { motivo: "carrinho_encerrado" });
      expect(await loja.respostaDeErro(comMotivo).json()).toEqual({ erro: "conflito", mensagem: "Frase.", motivo: "carrinho_encerrado" });
      expect(await totem.respostaDeErro(comMotivo).json()).toEqual({ erro: "conflito", mensagem: "Frase." });
      const interno = new Error("detalhe do banco");
      expect(await loja.respostaDeErro(interno).json()).toEqual({ erro: "interno", mensagem: "Algo deu errado. Tente de novo ou chame o atendente." });
      expect(await totem.respostaDeErro(interno).json()).toEqual({ erro: "interno", mensagem: "Algo deu errado. Chame o atendente, por favor." });
    } finally {
      erros.mockRestore();
    }
  });
});
