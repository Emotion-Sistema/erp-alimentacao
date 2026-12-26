/**
 * A foto do envio ao servidor de push, pelo caminho de verdade (o `fetch` do Node, trocado aqui por um que anota): o que
 * cada fila manda no cabeçalho, como o pedido é feito, e o que acontece quando montar ou mandar dá erro. As ofertas do Clube
 * estão em clube-campanhas.teste.ts. Banco só de cada teste.
 */
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { rodarAvisosDaEquipe } from "../src/equipe-avisos-envio";
import { rodarAvisosDaLoja } from "../src/loja-avisos-envio";
import { bancoDeTeste, comBancoSoDoTeste } from "./apoio";
import { chavesNovas, pedidosPagosComAparelho, saidaNovaComAparelhos } from "./avisos-apoio";

let db: Banco;
beforeAll(() => {
  db = bancoDeTeste();
});
afterEach(() => {
  vi.unstubAllGlobals();
});
afterAll(() => db.destroy());

const FILAS = [
  { fila: "loja", montar: pedidosPagosComAparelho, rodar: rodarAvisosDaLoja, envio: "loja_aviso_envio", inscricao: "loja_aviso_inscricao", cabecalhos: { ttl: "3600", urgency: "high", topic: expect.stringMatching(/^[0-9a-f]{32}$/) } },
  { fila: "equipe", montar: saidaNovaComAparelhos, rodar: rodarAvisosDaEquipe, envio: "equipe_aviso_envio", inscricao: "equipe_aviso_inscricao", cabecalhos: { ttl: "900", urgency: "high" } },
] as const;

const envios = async (banco: Banco, tabela: string) => (await sql<{ situacao: string; resposta: number | null; em15: boolean }>`SELECT situacao, resposta, proxima_em >= criado_em + interval '15 seconds' AND proxima_em <= clock_timestamp() + interval '15 seconds' AS em15 FROM ${sql.table(tabela)} ORDER BY id`.execute(banco)).rows;

it.each(FILAS)("$fila: um POST cifrado e assinado, sem seguir redirecionamento, com tempo máximo e os cabeçalhos da fila", { timeout: 60_000 }, (f) =>
  comBancoSoDoTeste(db, `foto${f.fila}`, async (banco) => {
    await f.montar(banco, 1);
    const { endpoint } = (await sql<{ endpoint: string }>`SELECT endpoint FROM ${sql.table(f.inscricao)}`.execute(banco)).rows[0]!;
    const cancelado = vi.fn(async () => undefined);
    const falso = vi.fn(async (_url: string, _init: RequestInit) => ({ status: 201, body: { cancel: cancelado } }));
    vi.stubGlobal("fetch", falso);
    expect(await f.rodar(banco, chavesNovas())).toMatchObject({ enviados: 1, falhas: 0 });
    expect(falso).toHaveBeenCalledTimes(1);
    const [url, init] = falso.mock.calls[0]!;
    expect(url).toBe(endpoint);
    expect(Object.keys(init).sort()).toEqual(["body", "headers", "method", "redirect", "signal"]);
    expect(init).toMatchObject({ method: "POST", redirect: "manual", signal: expect.any(AbortSignal), body: expect.any(Uint8Array) });
    const cabecalhos = Object.fromEntries(Object.entries(init.headers as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    expect(cabecalhos).toEqual({ ...f.cabecalhos, "content-type": "application/octet-stream", "content-encoding": "aes128gcm", "content-length": expect.stringMatching(/^\d+$/), authorization: expect.stringMatching(/^vapid t=.+, k=.+$/) });
    // O corpo da resposta não é lido.
    expect(cancelado).toHaveBeenCalledTimes(1);
    expect(await envios(banco, f.envio)).toMatchObject([{ situacao: "enviado", resposta: 201 }]);
  }));

it.each(FILAS)("$fila: erro ao montar (chave do aparelho estragada) e erro ao mandar contam como sem resposta e tentam de novo em 15 s", { timeout: 60_000 }, (f) =>
  comBancoSoDoTeste(db, `erro${f.fila}`, async (banco) => {
    await f.montar(banco, 2);
    await banco.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE ${sql.table(f.inscricao)} SET p256dh = repeat('A', 87) WHERE id = (SELECT min(id) FROM ${sql.table(f.inscricao)})`.execute(trx);
    });
    const falso = vi.fn(async () => Promise.reject(new Error("rede fora")));
    vi.stubGlobal("fetch", falso);
    expect(await f.rodar(banco, chavesNovas())).toMatchObject({ enviados: 0, falhas: 2, recusados: 0, desistiu: 0 });
    // Só o que montou chegou a tentar a rede.
    expect(falso).toHaveBeenCalledTimes(1);
    expect(await envios(banco, f.envio)).toEqual(Array(2).fill({ situacao: "pendente", resposta: 0, em15: true }));
  }));

it("o envio fica fora do pacote que a loja e a gestão carregam (a biblioteca e a chave privada são só do worker)", async () => {
  const pacote = await import("../src/index");
  for (const nome of ["mandarAoCelular", "montarPedidoDePush", "rodarAvisosDaLoja", "rodarAvisosDaEquipe", "rodarOfertasDoClube"]) expect(Object.keys(pacote)).not.toContain(nome);
});
