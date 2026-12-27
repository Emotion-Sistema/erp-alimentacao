/**
 * A partida da gestão (instrumentation.ts -> instrumentation-node.ts), chamada como o Next chama: `register()` no Node.
 * Cada configuração torta deixa o servidor SEM subir (process.exit(1), com a mensagem do que pôr):
 * - a chave do link do Acompanhe (ERP_CHAVE_ACOMPANHE, decisão 0076) que não tem 32 bytes em base64;
 * - o endereço da gestão (ENDERECO_DA_GESTAO, decisão 0075) sem https, com caminho, usuário ou senha;
 * - o treino (ERP_AMBIENTE=treino, decisão 0050) apontado para um banco que não é o de treino (aqui, o banco de teste).
 * - a Mercado Pago Point declarada (ERP_CARTAO_PRESENCIAL_PROVEDOR=mercado_pago_point, decisão 0066, H258) sem o segredo do
 *   aviso (ERP_MP_POINT_SEGREDO_AVISO): a gestão é quem recebe o aviso.
 * O ambiente é trocado com vi.stubEnv e devolvido chave a chave por vi.unstubAllEnvs (nunca `process.env = ...`).
 * Só valores fictícios: a chave certa é sorteada aqui e não serve para nada fora do teste.
 */
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { urlDoBancoDeTeste } from "@erp/banco";

let saidas: number[];
let sair: MockInstance;
let erros: MockInstance;

/** O que a partida lê, todo sem valor (cada teste põe só o que confere). */
const DA_PARTIDA = ["ERP_ESPERA_ESTOQUE_MS", "ERP_BANCO_CONEXOES", "ERP_BANCO_CONEXOES_ENVIO", "ERP_CHAVE_ACOMPANHE", "ENDERECO_DA_GESTAO", "ERP_AMBIENTE", "ERP_CARTAO_PRESENCIAL_PROVEDOR", "ERP_MP_POINT_TOKEN", "ERP_MP_POINT_SEGREDO_AVISO"] as const;

beforeEach(() => {
  saidas = [];
  sair = vi.spyOn(process, "exit").mockImplementation(((codigo?: number) => {
    saidas.push(codigo ?? 0);
    return undefined as never;
  }) as typeof process.exit);
  erros = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  for (const k of DA_PARTIDA) vi.stubEnv(k, undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  sair.mockRestore();
  erros.mockRestore();
});

async function ligar(): Promise<void> {
  const { register } = await import("../instrumentation");
  await register();
}

const mensagens = () => erros.mock.calls.map((c) => String(c[0]));

describe("a partida da gestão não sobe com configuração torta (instrumentation-node.ts)", () => {
  it("sem nada torto, sobe (o controle dos casos abaixo)", async () => {
    await ligar();
    vi.stubEnv("ERP_CHAVE_ACOMPANHE", randomBytes(32).toString("base64"));
    vi.stubEnv("ENDERECO_DA_GESTAO", "https://gestao.exemplo.com.br");
    await ligar();
    expect(saidas).toEqual([]);
    expect(mensagens()).toEqual([]);
  });

  it("ERP_CHAVE_ACOMPANHE torta (não tem 32 bytes em base64): não sobe, e a mensagem não mostra a chave", async () => {
    vi.stubEnv("ERP_CHAVE_ACOMPANHE", "chave-torta-de-teste");
    await ligar();
    expect(saidas).toEqual([1]);
    expect(mensagens()).toHaveLength(1);
    expect(mensagens()[0]).toMatch(/gestão: o servidor não sobe\. ERP_CHAVE_ACOMPANHE precisa ter 32 bytes em base64/);
    expect(mensagens()[0]).not.toContain("chave-torta-de-teste");
  });

  it("ENDERECO_DA_GESTAO torto (com caminho; sem https; com usuário): não sobe, dizendo o que pôr", async () => {
    for (const torto of ["https://gestao.exemplo.com.br/caminho", "gestao.exemplo.com.br", "https://alguem@gestao.exemplo.com.br"]) {
      vi.stubEnv("ENDERECO_DA_GESTAO", torto);
      await ligar();
    }
    expect(saidas).toEqual([1, 1, 1]);
    for (const m of mensagens()) expect(m).toMatch(/gestão: o servidor não sobe\. ENDERECO_DA_GESTAO inválido .*use o endereço da gestão com https, sem caminho/);
    expect(mensagens()).toHaveLength(3);
  });

  it("Mercado Pago Point declarada sem o segredo do aviso: não sobe, dizendo o que falta (nunca o valor); com ele, sobe", async () => {
    const token = "TEST-token-de-mentira-com-mais-de-20";
    vi.stubEnv("ERP_CARTAO_PRESENCIAL_PROVEDOR", "mercado_pago_point");
    vi.stubEnv("ERP_MP_POINT_TOKEN", token);
    await ligar();
    expect(saidas).toEqual([1]);
    expect(mensagens()).toHaveLength(1);
    expect(mensagens()[0]).toMatch(/gestão: o servidor não sobe\. Mercado Pago Point configurado .* sem ERP_MP_POINT_SEGREDO_AVISO: confira o cofre/);
    expect(mensagens()[0]).not.toContain(token);
    vi.stubEnv("ERP_MP_POINT_SEGREDO_AVISO", "segredo-do-aviso-de-mentira-de-teste");
    await ligar();
    expect(saidas).toEqual([1]);
    expect(mensagens()).toHaveLength(1);
  });

  it("treino apontado para um banco que não é o de treino: não sobe, dizendo por quê", async () => {
    vi.stubEnv("ERP_AMBIENTE", "treino");
    vi.stubEnv("DATABASE_URL", urlDoBancoDeTeste());
    // No treino a chave de mentira dos testes não vale (sem ela, só um aviso no registro): a certa, para sobrar só o treino.
    vi.stubEnv("ERP_CHAVE_ACOMPANHE", randomBytes(32).toString("base64"));
    await ligar();
    expect(saidas).toEqual([1]);
    expect(mensagens()).toHaveLength(1);
    expect(JSON.parse(mensagens()[0]!)).toMatchObject({ processo: "gestao", nivel: "erro" });
    expect(mensagens()[0]).toMatch(/Treino recusado: o banco \\"[a-z0-9_]+\\" não é de treino/);
  });
});
