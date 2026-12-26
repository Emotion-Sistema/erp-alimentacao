import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { horaDaqui, reais } from "../app/comum";

const APP = join(import.meta.dirname, "..");

describe("dinheiro na tela do totem", () => {
  it("formata centavos inteiros sem float", () => {
    expect(reais(0)).toBe("R$ 0,00");
    expect(reais(3490)).toBe("R$ 34,90");
    expect(reais(123456)).toBe("R$ 1.234,56");
    expect(reais(-450)).toBe("-R$ 4,50");
  });
  it("hora prevista arredonda os minutos de 5 em 5", () => {
    expect(horaDaqui(18, new Date(2026, 11, 21, 19, 30).getTime())).toBe("19:45");
    expect(horaDaqui(35, new Date(2026, 11, 21, 11, 39).getTime())).toBe("12:10");
  });
});

/**
 * As telas do totem só mostram (decisão 0066): não falam com banco, provedor de pagamento nem com a rede; tudo passa pela
 * fonte (`fonte/`). As únicas rotas são as do servidor do totem (`app/api/totem`, PR T2a), e cada uma vai para
 * `servidor/rotas.ts`, onde toda função (menos o pareamento) começa por exigirTotem.
 */
describe("o app do totem: telas só de tela, rotas só pelo servidor do totem", () => {
  const arquivos = (pasta: string): string[] =>
    readdirSync(pasta, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(pasta, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(pasta, e.name)] : []));
  const doApp = arquivos(join(APP, "app"));
  const rotas = doApp.filter((f) => /[/\\]app[/\\]api[/\\]/.test(f));
  const telas = doApp.filter((f) => !rotas.includes(f));
  const codigo = [...telas, ...arquivos(join(APP, "fonte"))];

  it("as rotas ficam só em app/api/totem e cada uma chama o servidor do totem", () => {
    expect(rotas.length).toBeGreaterThan(0);
    for (const r of rotas) {
      expect(r, r).toMatch(/[/\\]app[/\\]api[/\\]totem[/\\].*route\.ts$/);
      // rotas.ts ou um arquivo próprio do assunto (rotas-<assunto>.ts, com os limites dele).
      expect(readFileSync(r, "utf8"), r).toMatch(/from "(\.\.\/)+servidor\/rotas(-[a-z-]+)?"/);
    }
  });
  it("toda rota do servidor do totem, menos o pareamento, começa por exigirTotem (doTotem)", () => {
    const fonte = readFileSync(join(APP, "servidor", "rotas.ts"), "utf8");
    expect(fonte).toMatch(/async function doTotem[^]*?exigirTotem\(/);
    const funcoes = [...fonte.matchAll(/export async function (\w+)\(req: Request[^)]*\): Promise<Response> \{([^]*?)\n\}/g)];
    // A conta do app (PR T3b; ligadas na parte 2a): conta, contaConfirmar, contaQr e contaSair; a confirmação no celular (parte 2b):
    // contaConfirmacao e contaConfirmacaoSituacao.
    expect(funcoes.map((f) => f[1]).sort()).toEqual([
      "cancelar", "cardapio", "conta", "contaConfirmacao", "contaConfirmacaoSituacao", "contaConfirmar", "contaQr", "contaSair", "pagamento", "pagar", "parear", "procurar", "revisar",
    ]);
    for (const [, nome, corpo] of funcoes) {
      if (nome === "parear") continue;
      // O totem do cookie vem antes de qualquer leitura do corpo ou do banco.
      const antes = corpo!.slice(0, corpo!.indexOf("doTotem("));
      expect(corpo, nome).toContain("doTotem(");
      expect(antes, nome).not.toMatch(/corpoJson|NoTotem\(|cardapioDoTotem|acharCobrancaDoTotem/);
    }
  });
  it("rotas-<assunto>.ts: toda rota começa por exigirTotem, antes de ler o corpo ou chamar o domínio", () => {
    const proprios = readdirSync(join(APP, "servidor")).filter((n) => /^rotas-[a-z-]+\.ts$/.test(n));
    expect(proprios).toContain("rotas-chamado.ts");
    for (const n of proprios) {
      const fonte = readFileSync(join(APP, "servidor", n), "utf8");
      const funcoes = [...fonte.matchAll(/export async function (\w+)\(req: Request[^)]*\): Promise<Response> \{([^]*?)\n\}/g)];
      expect(funcoes.length, n).toBeGreaterThan(0);
      for (const [, nome, corpo] of funcoes) {
        expect(corpo, `${n} ${nome}`).toContain("conferirOrigem(req)");
        const antes = corpo!.slice(0, corpo!.indexOf("exigirTotem("));
        expect(corpo, `${n} ${nome}`).toContain("exigirTotem(");
        expect(antes, `${n} ${nome}`).not.toMatch(/corpoJson|NoTotem\(/);
      }
    }
  });
  it("telas e fonte não importam banco nem domínio", () => {
    expect(codigo.filter((f) => /@erp\/(banco|dominio)|from "pg"/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it("as telas só falam com a fonte, nunca direto com a rede", () => {
    expect(telas.filter((f) => /\bfetch\(|XMLHttpRequest|WebSocket/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
