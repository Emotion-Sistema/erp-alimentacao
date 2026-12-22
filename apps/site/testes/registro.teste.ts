/**
 * O registro das falhas das rotas de foto do site: antes, o 503 "Foto indisponível agora" não deixava rastro (22/12/2026,
 * a causa só apareceu no registro do PostgreSQL). Uma linha JSON por rota a cada 10 s, sem endereço de banco nem senha.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("registro das falhas das fotos do site", () => {
  it("uma linha JSON com a rota e a mensagem do erro; o endereço do banco (com a senha) não vai; no máximo uma a cada 10 s por rota", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T15:00:00Z"));
    vi.resetModules();
    const { registrarFalhaDaFoto } = await import("../app/_partes/registro");
    const linhas: string[] = [];
    vi.spyOn(console, "error").mockImplementation((x: unknown) => void linhas.push(String(x)));
    registrarFalhaDaFoto("site-foto", new Error('too many connections for role "erp_site"'));
    registrarFalhaDaFoto("site-foto", new Error("de novo, logo depois"));
    registrarFalhaDaFoto("equipe-foto", new Error("falhou em postgres://erp_site:senha-secreta@banco:5432/erp"));
    expect(linhas.map((l) => JSON.parse(l))).toEqual([
      { processo: "site", nivel: "erro", mensagem: "foto indisponível (site-foto)", erro: 'too many connections for role "erp_site"' },
      { processo: "site", nivel: "erro", mensagem: "foto indisponível (equipe-foto)", erro: "falhou em postgres://…" },
    ]);
    expect(linhas.join("\n")).not.toContain("senha-secreta");
    vi.setSystemTime(new Date("2026-12-22T15:00:11Z"));
    registrarFalhaDaFoto("site-foto", new Error("passados 10 s"));
    expect(linhas).toHaveLength(3);
  });

  it("a rota da foto do painel registra a falha da leitura e responde 503", async () => {
    vi.resetModules();
    vi.doMock("../app/_partes/conteudo-do-site", () => ({
      lerConteudoDoSite: async () => ({ fotos: new Map([["0123456789abcdef0123", { codigo: "0123456789abcdef0123", arquivo: null, largura: 1, altura: 1 }]]) }),
      lerFotoDoSite: async () => {
        throw new Error("timeout exceeded when trying to connect");
      },
    }));
    const linhas: string[] = [];
    vi.spyOn(console, "error").mockImplementation((x: unknown) => void linhas.push(String(x)));
    const { GET } = await import("../app/site-foto/[codigo]/route");
    const r = await GET(new Request("http://site.teste/site-foto/0123456789abcdef0123"), { params: Promise.resolve({ codigo: "0123456789abcdef0123" }) });
    expect(r.status).toBe(503);
    expect(linhas.map((l) => JSON.parse(l))).toEqual([{ processo: "site", nivel: "erro", mensagem: "foto indisponível (site-foto)", erro: "timeout exceeded when trying to connect" }]);
    vi.doUnmock("../app/_partes/conteudo-do-site");
  });
});
