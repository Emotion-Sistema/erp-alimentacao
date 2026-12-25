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

/** O totem é só tela (decisão 0066): não fala com banco, provedor de pagamento nem cria rota que grave. */
describe("o app do totem não toca em banco nem em pagamento real", () => {
  const arquivos = (pasta: string): string[] =>
    readdirSync(pasta, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? arquivos(join(pasta, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [join(pasta, e.name)] : []));
  const telas = arquivos(join(APP, "app"));
  const codigo = [...telas, ...arquivos(join(APP, "fonte"))];

  it("nenhuma rota de API no app (nada grava)", () => {
    expect(codigo.filter((f) => /[/\\](route|api)[/\\.]/.test(f))).toEqual([]);
  });
  it("não importa banco nem domínio", () => {
    expect(codigo.filter((f) => /@erp\/(banco|dominio)|from "pg"/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
  it("as telas só falam com a fonte, nunca direto com a rede", () => {
    expect(telas.filter((f) => /\bfetch\(|XMLHttpRequest|WebSocket/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});
