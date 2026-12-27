import { describe, expect, it } from "vitest";
import { criarFonteDoServidor } from "../fonte/servidor";

/** O "Combina com" pela fonte REAL (A4, H280 a H285): um GET só com o id no endereço; da resposta, só ids inteiros, até 3. */
describe("combinaCom na fonte real", () => {
  function montar(resposta: unknown, status = 200) {
    const chamadas: { url: string; metodo: string; corpo: unknown }[] = [];
    const buscar = async (url: RequestInfo | URL, init?: RequestInit) => {
      chamadas.push({ url: String(url), metodo: init?.method ?? "GET", corpo: init?.body ?? null });
      return new Response(JSON.stringify(resposta), { status });
    };
    return { chamadas, fonte: criarFonteDoServidor({ buscar, agora: () => 1_000_000, gaveta: null }) };
  }

  it("pede GET /api/totem/combina/<id>, sem corpo, e devolve os ids na ordem", async () => {
    const { chamadas, fonte } = montar({ ids: [21, 22, 31], agora: new Date(1_000_000).toISOString() });
    expect(await fonte.combinaCom(7, "noite")).toEqual([21, 22, 31]);
    expect(chamadas).toEqual([{ url: "/api/totem/combina/7", metodo: "GET", corpo: null }]);
  });

  it("resposta estranha: só ids inteiros positivos, no máximo 3; sem lista, nenhum", async () => {
    expect(await montar({ ids: [5, "x", -1, 2.5, 6, 7, 8] }).fonte.combinaCom(1, "noite")).toEqual([5, 6, 7]);
    expect(await montar({ ids: "nada" }).fonte.combinaCom(1, "noite")).toEqual([]);
    expect(await montar({}).fonte.combinaCom(1, "noite")).toEqual([]);
  });

  it("id torto não chama o servidor; erro do servidor vira erro (a tela segue sem a seção)", async () => {
    const torto = montar({ ids: [1] });
    expect(await torto.fonte.combinaCom(0, "noite")).toEqual([]);
    expect(await torto.fonte.combinaCom(1.5, "noite")).toEqual([]);
    expect(torto.chamadas).toHaveLength(0);
    await expect(montar({ erro: "interno", mensagem: "Falhou." }, 500).fonte.combinaCom(1, "noite")).rejects.toMatchObject({ status: 500 });
  });
});
