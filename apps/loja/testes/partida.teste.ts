/**
 * A partida da loja (instrumentation.ts -> instrumentation-node.ts), chamada como o Next chama: `register()` no Node. Aqui, a
 * chave do resumo do IP do "Pagar" (ERP_CHAVE_IP_LOJA; decisão 0053, B4; revisão do PR 719, L9):
 * - torta (não tem 32 bytes em base64): o servidor NÃO sobe (process.exit(1)), em qualquer ambiente, sem mostrar a chave;
 * - faltando na produção (ERP_AMBIENTE=producao): NÃO sobe, dizendo o nome da variável;
 * - faltando na homologação: sobe, e o registro diz que o teto de pedidos por IP fica desligado;
 * - certa: sobe sem mensagem.
 * O ambiente é trocado com vi.stubEnv e devolvido por vi.unstubAllEnvs. Só valores fictícios (a chave é sorteada aqui).
 */
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

let saidas: number[];
let sair: MockInstance;
let erros: MockInstance;

/** O que a partida lê, todo sem valor (cada teste põe só o que confere). */
const DA_PARTIDA = ["ERP_ESPERA_ESTOQUE_MS", "ERP_BANCO_CONEXOES", "ERP_BANCO_CONEXOES_ENVIO", "ERP_CHAVE_IP_LOJA", "ERP_AMBIENTE"] as const;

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

describe("a partida da loja e a chave do resumo do IP (instrumentation-node.ts)", () => {
  it("nos testes (chave de mentira) e com a chave certa na produção: sobe sem mensagem", async () => {
    await ligar();
    vi.stubEnv("ERP_AMBIENTE", "producao");
    vi.stubEnv("ERP_CHAVE_IP_LOJA", randomBytes(32).toString("base64"));
    await ligar();
    expect(saidas).toEqual([]);
    expect(mensagens()).toEqual([]);
  });

  it("sem a chave na produção: não sobe, dizendo o nome da variável", async () => {
    vi.stubEnv("ERP_AMBIENTE", "producao");
    await ligar();
    expect(saidas).toEqual([1]);
    expect(mensagens()).toHaveLength(1);
    expect(mensagens()[0]).toMatch(/loja: o servidor não sobe\. ERP_CHAVE_IP_LOJA vazia: na produção a loja não sobe/);
  });

  it("chave torta: não sobe, em qualquer ambiente, e a mensagem não mostra a chave", async () => {
    const torta = randomBytes(20).toString("base64");
    vi.stubEnv("ERP_CHAVE_IP_LOJA", torta);
    await ligar();
    vi.stubEnv("ERP_AMBIENTE", "homologacao");
    await ligar();
    expect(saidas).toEqual([1, 1]);
    for (const m of mensagens()) {
      expect(m).toMatch(/loja: o servidor não sobe\. ERP_CHAVE_IP_LOJA precisa ter 32 bytes em base64/);
      expect(m).not.toContain(torta);
    }
  });

  it("sem a chave na homologação: sobe, e o registro diz que o teto por IP fica desligado", async () => {
    vi.stubEnv("ERP_AMBIENTE", "homologacao");
    vi.stubEnv("NODE_ENV", "production");
    await ligar();
    expect(saidas).toEqual([]);
    expect(mensagens()).toHaveLength(1);
    expect(mensagens()[0]).toMatch(/loja: ERP_CHAVE_IP_LOJA vazia: o Pagar não grava o resumo do IP e o teto de pedidos por IP fica desligado/);
  });
});
