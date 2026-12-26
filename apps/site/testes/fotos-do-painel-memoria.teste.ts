/**
 * A memória das fotos do painel do site (lerFotoDoSite): lê o banco uma vez por foto, guarda até 24 MB (sai a usada há mais
 * tempo) e não guarda foto maior que isso. Conta as idas ao banco, com um banco de mentira que só devolve bytes.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const MB = 1024 * 1024;
const noBanco = new Map<string, Buffer>();
let idas: string[] = [];
vi.mock("../app/_partes/vitrine", () => ({
  conferirPapel: async () => undefined,
  produtosDoPainel: () => null,
  pools: () => ({
    fotos: {
      query: async (_sql: string, [codigo]: [string]) => {
        idas.push(codigo);
        const conteudo = noBanco.get(codigo);
        return { rows: conteudo ? [{ conteudo }] : [] };
      },
    },
  }),
}));
const { lerFotoDoSite } = await import("../app/_partes/conteudo-do-site");

/** Lê e diz se foi ao banco. */
const foiAoBanco = async (codigo: string) => {
  const antes = idas.length;
  expect(await lerFotoDoSite(codigo)).toBe(noBanco.get(codigo) ?? null);
  return idas.length > antes;
};

beforeEach(() => (idas = []));

describe("memória das fotos do painel", () => {
  it("cada foto vai ao banco uma vez; passou de 24 MB, sai a usada há mais tempo", async () => {
    for (const c of ["a", "b", "c"]) noBanco.set(c, Buffer.alloc(10 * MB, c));
    expect(await foiAoBanco("a")).toBe(true);
    expect(await foiAoBanco("b")).toBe(true);
    expect(await foiAoBanco("a")).toBe(false); // agora "b" é a usada há mais tempo
    expect(await foiAoBanco("c")).toBe(true); // 30 MB: sai "b"
    expect(await foiAoBanco("a")).toBe(false);
    expect(await foiAoBanco("c")).toBe(false);
    expect(await foiAoBanco("b")).toBe(true);
  });

  it("no limite exato fica; maior que 24 MB não é guardada nem tira as outras; a que não existe pergunta de novo", async () => {
    noBanco.set("cheia", Buffer.alloc(24 * MB));
    noBanco.set("grande", Buffer.alloc(24 * MB + 1));
    expect(await foiAoBanco("cheia")).toBe(true);
    expect(await foiAoBanco("grande")).toBe(true);
    expect(await foiAoBanco("grande")).toBe(true);
    expect(await foiAoBanco("cheia")).toBe(false);
    expect(await foiAoBanco("nenhuma")).toBe(true);
    expect(await foiAoBanco("nenhuma")).toBe(true);
  });

  it("dois pedidos ao mesmo tempo da mesma foto somam uma vez só", async () => {
    noBanco.set("dupla", Buffer.alloc(12 * MB, "d"));
    noBanco.set("outra", Buffer.alloc(12 * MB, "o"));
    await Promise.all([lerFotoDoSite("dupla"), lerFotoDoSite("dupla")]);
    await lerFotoDoSite("outra");
    // 24 MB no total (se a dupla contasse duas vezes, uma das duas teria saído).
    expect(await foiAoBanco("dupla")).toBe(false);
    expect(await foiAoBanco("outra")).toBe(false);
  });
});
