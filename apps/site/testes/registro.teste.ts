/**
 * O registro das falhas do site: antes, o 503 "Foto indisponível agora" não deixava rastro (22/12/2026, a causa só
 * apareceu no registro do PostgreSQL). Uma linha JSON por rota a cada 10 s, contando as que ficaram de fora; a mensagem do
 * erro sai sem endereço do banco, IP nem nome de máquina (revisão do PR 378).
 */
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const capturar = () => {
  const linhas: string[] = [];
  vi.spyOn(console, "error").mockImplementation((x: unknown) => void linhas.push(String(x)));
  return linhas;
};

describe("registro das falhas do site", () => {
  it("a mensagem sai sem endereço do banco, IP (v4 e v6, com porta) nem nome de máquina; o resto fica", async () => {
    vi.resetModules();
    const { mensagemSegura } = await import("../app/_partes/registro");
    const casos: [string, string][] = [
      ["connect ECONNREFUSED 10.0.0.5:5432", "connect ECONNREFUSED …"],
      ["getaddrinfo ENOTFOUND banco", "getaddrinfo ENOTFOUND …"],
      ["connect ETIMEDOUT 192.168.1.20:5432", "connect ETIMEDOUT …"],
      ["connect ECONNREFUSED ::1:5432", "connect ECONNREFUSED …"],
      ["falhou em [2001:db8::7]:5432 agora", "falhou em … agora"],
      ["servidor 2001:db8:1:2:3:4:5:6 caiu", "servidor … caiu"],
      ["o banco 10.1.2.3:5432 não respondeu", "o banco … não respondeu"],
      ['no pg_hba.conf entry for host "banco-interno", user "erp_site"', 'no pg_hba.conf entry for host "…", user "erp_site"'],
      ['no pg_hba.conf entry for host "172.16.0.9", user "erp_site"', 'no pg_hba.conf entry for host "…", user "erp_site"'],
      ["falhou em postgres://erp_site:senha-secreta@banco:5432/erp", "falhou em postgres://…"],
      ['too many connections for role "erp_site"', 'too many connections for role "erp_site"'],
      ["timeout exceeded when trying to connect", "timeout exceeded when trying to connect"],
      ["aconteceu às 15:06:19", "aconteceu às 15:06:19"],
    ];
    for (const [antes, depois] of casos) expect(mensagemSegura(new Error(antes)), antes).toBe(depois);
  });

  it("uma linha JSON por rota a cada 10 s; as falhas que ficaram de fora são contadas na linha seguinte", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-22T15:00:00Z"));
    vi.resetModules();
    const { registrarFalhaDaFoto } = await import("../app/_partes/registro");
    const linhas = capturar();
    registrarFalhaDaFoto("site-foto", new Error('too many connections for role "erp_site"'));
    registrarFalhaDaFoto("site-foto", new Error("de novo, logo depois"));
    registrarFalhaDaFoto("site-foto", new Error("e mais uma"));
    registrarFalhaDaFoto("equipe-foto", new Error("connect ECONNREFUSED 10.0.0.5:5432"));
    vi.setSystemTime(new Date("2026-12-22T15:00:11Z"));
    registrarFalhaDaFoto("site-foto", new Error("passados 10 s"));
    registrarFalhaDaFoto("equipe-foto", new Error("passados 10 s"));
    expect(linhas.map((l) => JSON.parse(l))).toEqual([
      { processo: "site", nivel: "erro", mensagem: "foto indisponível (site-foto)", erro: 'too many connections for role "erp_site"' },
      { processo: "site", nivel: "erro", mensagem: "foto indisponível (equipe-foto)", erro: "connect ECONNREFUSED …" },
      { processo: "site", nivel: "erro", mensagem: "foto indisponível (site-foto)", erro: "passados 10 s", omitidas: 2 },
      { processo: "site", nivel: "erro", mensagem: "foto indisponível (equipe-foto)", erro: "passados 10 s" },
    ]);
    expect(linhas.join("\n")).not.toContain("10.0.0.5");
  });

  // Cada rota de foto: a leitura que falha vira 503 e uma linha no registro, sem o IP do banco.
  const CODIGO = "0123456789abcdef0123";
  const FALHA = () => {
    throw new Error("connect ECONNREFUSED 10.9.8.7:5432");
  };
  const rotas: { rota: string; mocks: Record<string, Record<string, unknown>>; chamar: () => Promise<Response> }[] = [
    {
      rota: "site-foto",
      mocks: {
        "../app/_partes/conteudo-do-site": {
          lerConteudoDoSite: async () => ({ fotos: new Map([[CODIGO, { codigo: CODIGO, arquivo: null, largura: 1, altura: 1 }]]) }),
          lerFotoDoSite: async () => FALHA(),
        },
      },
      chamar: async () => (await import("../app/site-foto/[codigo]/route")).GET(new Request(`http://site.teste/site-foto/${CODIGO}`), { params: Promise.resolve({ codigo: CODIGO }) }),
    },
    {
      rota: "equipe-foto",
      mocks: { "../app/_partes/conteudo-do-site": { REGRA_DO_CODIGO_DA_EQUIPE: /^[0-9a-f]{20}$/, lerFotoDaEquipe: async () => FALHA() } },
      chamar: async () => (await import("../app/equipe-foto/[codigo]/route")).GET(new Request(`http://site.teste/equipe-foto/${CODIGO}`), { params: Promise.resolve({ codigo: CODIGO }) }),
    },
    {
      rota: "previa-foto",
      mocks: { "../app/_partes/conteudo-do-site": { lerFotoDaPrevia: async () => FALHA() } },
      chamar: async () =>
        (await import("../app/previa/[token]/foto/[codigo]/route")).GET(new Request(`http://site.teste/previa/x/foto/${CODIGO}`), { params: Promise.resolve({ token: "x", codigo: CODIGO }) }),
    },
    {
      rota: "cardapio-foto",
      mocks: {
        "../app/_partes/site": { siteDaVisita: async () => null },
        "../app/_partes/vitrine-do-site": { lerVitrineDoSite: async () => ({ produtos: [{ slug: "x-bacon", foto: { versao: "v1" } }] }) },
        "../app/_partes/vitrine": { lerFoto: async () => FALHA() },
      },
      chamar: async () => (await import("../app/cardapio-foto/[produto]/route")).GET(new Request("http://site.teste/cardapio-foto/x-bacon?v=v1"), { params: Promise.resolve({ produto: "x-bacon" }) }),
    },
  ];
  for (const { rota, mocks, chamar } of rotas) {
    it(`a rota ${rota} registra a falha da leitura (sem o IP do banco) e responde 503`, async () => {
      vi.resetModules();
      for (const [modulo, valor] of Object.entries(mocks)) vi.doMock(modulo, () => valor);
      try {
        const linhas = capturar();
        const r = await chamar();
        expect(r.status).toBe(503);
        expect(linhas.map((l) => JSON.parse(l))).toEqual([{ processo: "site", nivel: "erro", mensagem: `foto indisponível (${rota})`, erro: "connect ECONNREFUSED …" }]);
      } finally {
        for (const modulo of Object.keys(mocks)) vi.doUnmock(modulo);
      }
    });
  }
});
