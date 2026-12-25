/**
 * Guarda do banco de teste (25/12/2026): a suíte apaga o esquema inteiro do banco de teste, então ela não escolhe um
 * sozinha. Sem DATABASE_URL_TESTE para com erro (fora do CI); o erp_teste compartilhado só com ERP_TESTE_COMPARTILHADO=1;
 * um banco só seu (erp_x_teste) passa. Nenhum destes testes abre conexão: a guarda decide só pelo ambiente.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { nomeDoBancoNaUrl, URL_DO_BANCO_DE_TESTE_COMPARTILHADO, urlDoBancoDeTeste, urlDoBancoDeTesteParaPreparar } from "../src/index";
import preparar from "../../../scripts/testes-preparar";

const PROPRIO = "postgres://erp:erp@localhost:5432/erp_x_teste";
const COMPARTILHADO = "postgres://erp:erp@localhost:5432/erp_teste";

describe("guarda do banco de teste (urlDoBancoDeTesteParaPreparar)", () => {
  it("sem DATABASE_URL_TESTE, fora do CI: para com erro que diz o que fazer", () => {
    expect(() => urlDoBancoDeTesteParaPreparar({})).toThrow(/Falta DATABASE_URL_TESTE.*erp_<seu_nome>_teste/);
    expect(() => urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: "" })).toThrow(/Falta DATABASE_URL_TESTE/);
    expect(() => urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: "   " })).toThrow(/Falta DATABASE_URL_TESTE/);
    // A bandeira do compartilhado não basta: ela libera o erp_teste nomeado, não escolhe banco sozinha.
    expect(() => urlDoBancoDeTesteParaPreparar({ ERP_TESTE_COMPARTILHADO: "1" })).toThrow(/Falta DATABASE_URL_TESTE/);
    expect(() => urlDoBancoDeTesteParaPreparar({ CI: "false" })).toThrow(/Falta DATABASE_URL_TESTE/);
  });

  it("sem DATABASE_URL_TESTE no CI: continua o erp_teste do serviço do CI (como antes)", () => {
    expect(urlDoBancoDeTesteParaPreparar({ CI: "true" })).toBe(URL_DO_BANCO_DE_TESTE_COMPARTILHADO);
    expect(URL_DO_BANCO_DE_TESTE_COMPARTILHADO).toBe(COMPARTILHADO);
  });

  it("erp_teste sem ERP_TESTE_COMPARTILHADO=1, fora do CI: recusa", () => {
    expect(() => urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: COMPARTILHADO })).toThrow(/erp_teste é o banco de teste compartilhado/);
    for (const bandeira of ["0", "true", "sim", ""]) {
      expect(() => urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: COMPARTILHADO, ERP_TESTE_COMPARTILHADO: bandeira }), bandeira).toThrow(
        /compartilhado/,
      );
    }
    // Com parâmetros na URL, outro servidor ou outra porta o nome continua sendo erp_teste.
    for (const url of [`${COMPARTILHADO}?sslmode=disable`, "postgres://erp:erp@127.0.0.1:5433/erp_teste", "postgresql://outro@db/erp_teste"]) {
      expect(() => urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: url }), url).toThrow(/compartilhado/);
    }
  });

  it("erp_teste com ERP_TESTE_COMPARTILHADO=1 (o pnpm teste sem variável) ou no CI: passa", () => {
    expect(urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: COMPARTILHADO, ERP_TESTE_COMPARTILHADO: "1" })).toBe(COMPARTILHADO);
    expect(urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: COMPARTILHADO, CI: "true" })).toBe(COMPARTILHADO);
  });

  it("um banco só seu terminado em _teste: passa, sem bandeira nenhuma", () => {
    expect(urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: PROPRIO })).toBe(PROPRIO);
    expect(urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: "postgres://erp:erp@localhost:5432/erp_guarda_teste?sslmode=disable" })).toMatch(
      /erp_guarda_teste/,
    );
  });

  it("banco que não termina em _teste: recusa, dentro e fora do CI", () => {
    for (const nome of ["erp", "erp_producao", "erp_teste_copia", "teste", "erp_treino"]) {
      const url = `postgres://erp:erp@localhost:5432/${nome}`;
      expect(() => urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: url }), nome).toThrow(/precisa terminar em _teste/);
      expect(() => urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: url, CI: "true", ERP_TESTE_COMPARTILHADO: "1" }), nome).toThrow(
        /precisa terminar em _teste/,
      );
    }
    // O "_teste" no parâmetro não engana: vale o nome do banco.
    expect(() => urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: "postgres://erp:erp@localhost:5432/erp?x=_teste" })).toThrow(/_teste/);
    expect(() => urlDoBancoDeTesteParaPreparar({ DATABASE_URL_TESTE: "não é url" })).toThrow(/não é uma URL válida/);
  });

  it("nomeDoBancoNaUrl lê só o nome, sem os parâmetros", () => {
    expect(nomeDoBancoNaUrl("postgres://erp:erp@localhost:5432/erp_x_teste?sslmode=disable")).toBe("erp_x_teste");
  });
});

describe("o globalSetup (scripts/testes-preparar.ts) usa a guarda antes de tocar em banco", () => {
  const guardado = { url: process.env.DATABASE_URL_TESTE, ci: process.env.CI, bandeira: process.env.ERP_TESTE_COMPARTILHADO };
  const repor = (nome: string, valor: string | undefined) => (valor === undefined ? delete process.env[nome] : (process.env[nome] = valor));
  afterEach(() => {
    repor("DATABASE_URL_TESTE", guardado.url);
    repor("CI", guardado.ci);
    repor("ERP_TESTE_COMPARTILHADO", guardado.bandeira);
  });

  it("erp_teste sem a bandeira: preparar() recusa sem conectar", async () => {
    // Porta 9 em 127.0.0.1, onde não há PostgreSQL: se a guarda falhasse, o erro seria de conexão, nunca um banco apagado.
    process.env.DATABASE_URL_TESTE = "postgres://erp:erp@127.0.0.1:9/erp_teste";
    delete process.env.CI;
    delete process.env.ERP_TESTE_COMPARTILHADO;
    await expect(preparar()).rejects.toThrow(/erp_teste é o banco de teste compartilhado/);
  });

  it("urlDoBancoDeTeste (a dos arquivos de teste) não cai em banco nenhum sem a variável", () => {
    expect(urlDoBancoDeTeste()).toBe(guardado.url);
    delete process.env.DATABASE_URL_TESTE;
    expect(() => urlDoBancoDeTeste()).toThrow(/Falta DATABASE_URL_TESTE/);
  });
});

describe("pnpm teste (scripts/teste.sh)", () => {
  // Um vitest de mentira no começo do PATH só mostra o ambiente que recebeu: nada roda, nenhum banco é tocado.
  function rodar(ambiente: Record<string, string>, ...args: string[]): string {
    const pasta = mkdtempSync(join(tmpdir(), "erp-teste-sh-"));
    try {
      const falso = join(pasta, "vitest");
      writeFileSync(falso, '#!/usr/bin/env bash\necho "URL=${DATABASE_URL_TESTE:-} BANDEIRA=${ERP_TESTE_COMPARTILHADO:-} ARGS=$*"\n');
      chmodSync(falso, 0o755);
      const limpo = Object.fromEntries(
        Object.entries(process.env).filter(([k]) => !["DATABASE_URL_TESTE", "ERP_TESTE_COMPARTILHADO", "CI"].includes(k)),
      ) as Record<string, string>;
      const script = join(import.meta.dirname, "../../../scripts/teste.sh");
      return execFileSync("bash", [script, ...args], { env: { ...limpo, ...ambiente, PATH: `${pasta}:${process.env.PATH}` }, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } finally {
      rmSync(pasta, { recursive: true, force: true });
    }
  }

  it("sem variável, fora do CI: usa o erp_teste compartilhado e liga a bandeira; os argumentos passam", () => {
    expect(rodar({}, "a.teste.ts", "--sequence.seed=1")).toBe(`URL=${COMPARTILHADO} BANDEIRA=1 ARGS=run a.teste.ts --sequence.seed=1`);
  });

  it("com um banco só seu: usa o dele e não liga a bandeira", () => {
    expect(rodar({ DATABASE_URL_TESTE: PROPRIO })).toBe(`URL=${PROPRIO} BANDEIRA= ARGS=run`);
  });

  it("no CI: não mexe em nada (o globalSetup decide como sempre)", () => {
    expect(rodar({ CI: "true" })).toBe("URL= BANDEIRA= ARGS=run");
  });
});
