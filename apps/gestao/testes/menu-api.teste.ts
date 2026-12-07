/**
 * Menu da pessoa pela API (decisão 0042), chamando o servidor direto: cada pessoa lê e muda só as
 * próprias preferências; o corpo nunca escolhe de quem são; só itens do catálogo; pedido de outro site
 * é recusado.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, type Banco } from "@erp/banco";
import { semear, SENHA_DE_TESTE } from "@erp/dominio";
import { entrarNaSessao, mudarMeuMenu, quemSouEu, usarBanco, verMeuMenu } from "../src/servidor/rotas";

const BASE = "http://gestao.teste";
let db: Banco;

beforeAll(async () => {
  db = criarBanco(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste", 5);
  usarBanco(() => db);
  await semear(db);
});
afterAll(() => db.destroy());

function req(caminho: string, metodo: string, cookie?: string, corpo?: unknown) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

async function entrarComo(login: string): Promise<{ cookie: string; id: number }> {
  const r = await entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha: SENHA_DE_TESTE }));
  expect(r.status).toBe(200);
  const cookie = (r.headers.get("set-cookie") ?? "").split(";")[0]!;
  const eu = (await (await quemSouEu(req("/api/eu", "GET", cookie))).json()) as { id: number };
  return { cookie, id: eu.id };
}

const menuDe = async (cookie: string) => (await (await verMeuMenu(req("/api/eu/menu", "GET", cookie))).json()) as { favoritos: string[]; escondidos: string[]; visitados: string[] };

describe("menu da pessoa pela API (decisão 0042)", () => {
  it("cada um muda e lê só o próprio; tentar mudar o de outra pessoa é recusado e não muda nada", async () => {
    await db.deleteFrom("menu_preferencia").execute();
    const gerente = await entrarComo("gerente");
    const supervisor = await entrarComo("supervisor");

    const r = await mudarMeuMenu(req("/api/eu/menu", "POST", gerente.cookie, { favorito: "/cadastros/produtos", marcar: true }));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ favoritos: ["/cadastros/produtos"], escondidos: [], visitados: [] });

    // O supervisor tenta mudar o menu do gerente dizendo de quem é: o corpo não aceita isso.
    for (const corpo of [
      { usuarioId: gerente.id, favorito: "/cofre", marcar: true },
      { usuario_id: gerente.id, esconder: "/cadastros/produtos", escondido: true },
    ]) {
      const tentativa = await mudarMeuMenu(req("/api/eu/menu", "POST", supervisor.cookie, corpo));
      expect(tentativa.status).toBe(400);
    }
    expect(await menuDe(gerente.cookie)).toEqual({ favoritos: ["/cadastros/produtos"], escondidos: [], visitados: [] });
    expect(await menuDe(supervisor.cookie)).toEqual({ favoritos: [], escondidos: [], visitados: [] });

    // Mudança do supervisor fica só com ele.
    expect((await mudarMeuMenu(req("/api/eu/menu", "POST", supervisor.cookie, { visitou: "/funcionarios" }))).status).toBe(200);
    expect((await menuDe(supervisor.cookie)).visitados).toEqual(["/funcionarios"]);
    expect((await menuDe(gerente.cookie)).visitados).toEqual([]);
    // Só existem as linhas dos dois, cada uma com o próprio dono.
    const linhas = await db.selectFrom("menu_preferencia").select(["usuario_id", "favoritos", "visitados"]).orderBy("usuario_id").execute();
    expect(linhas).toEqual(
      [
        { usuario_id: gerente.id, favoritos: ["/cadastros/produtos"], visitados: [] },
        { usuario_id: supervisor.id, favoritos: [], visitados: ["/funcionarios"] },
      ].sort((a, b) => a.usuario_id - b.usuario_id),
    );
  });

  it("item fora do catálogo ou corpo malformado: 400, nunca 500", async () => {
    const { cookie } = await entrarComo("caixa");
    for (const corpo of [{ favorito: "/nao-existe", marcar: true }, { visitou: 12 }, {}, []]) {
      expect((await mudarMeuMenu(req("/api/eu/menu", "POST", cookie, corpo))).status, JSON.stringify(corpo)).toBe(400);
    }
    const quebrado = req("/api/eu/menu", "POST", cookie);
    const r = await mudarMeuMenu(new Request(quebrado, { body: "{nao é json", headers: { cookie, "content-type": "application/json" } }));
    expect(r.status).toBe(400);
  });

  it("corpo grande demais: 400 sem gravar; sem sessão: 401 antes de ler o corpo", async () => {
    const { cookie } = await entrarComo("gerente");
    const grande = { visitou: "/cofre", sobra: "x".repeat(10 * 1024) };
    expect((await mudarMeuMenu(req("/api/eu/menu", "POST", cookie, grande))).status).toBe(400);
    // Sem o cabeçalho de tamanho, a leitura para no limite.
    const semTamanho = new Request(BASE + "/api/eu/menu", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(JSON.stringify(grande)));
          c.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    expect((await mudarMeuMenu(semTamanho)).status).toBe(400);
    expect((await mudarMeuMenu(req("/api/eu/menu", "POST", undefined, grande))).status).toBe(401);
    expect((await menuDe(cookie)).visitados).not.toContain("/cofre");
  });

  it("pedido de outro site é recusado mesmo com sessão válida", async () => {
    const { cookie } = await entrarComo("gerente");
    const pedido = req("/api/eu/menu", "POST", cookie, { visitou: "/cofre" });
    pedido.headers.set("origin", "https://outro.site");
    expect((await mudarMeuMenu(pedido)).status).toBe(403);
  });

  it("sem sessão: 401", async () => {
    expect((await verMeuMenu(req("/api/eu/menu", "GET"))).status).toBe(401);
    expect((await mudarMeuMenu(req("/api/eu/menu", "POST", undefined, { visitou: "/cofre" }))).status).toBe(401);
  });
});
