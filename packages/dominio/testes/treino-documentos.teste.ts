/**
 * Roteiros de treino (E24, decisão 0050): os documentos de docs/treinamento são exatamente os que saem de
 * treino-roteiros.ts, e os roteiros estão bem formados (códigos únicos, cargos e logins que existem no treino). A
 * conferência de cada passo NA TELA é a do apps/gestao/testes-treino/roteiros.spec.ts.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CARGOS, PESSOAS_DO_TREINO, ROTEIROS, textoDoPasso } from "../src/index";
import { documentosDosRoteiros } from "../src/treino-documentos";

const PASTA = join(import.meta.dirname, "..", "..", "..", "docs", "treinamento");

describe("roteiros de treino", () => {
  it("cada documento de docs/treinamento é o que sai dos roteiros (rode pnpm treino:documentos)", () => {
    const esperados = documentosDosRoteiros();
    for (const [arquivo, conteudo] of esperados) expect(readFileSync(join(PASTA, arquivo), "utf8"), arquivo).toBe(conteudo);
    // Nenhum roteiro esquecido na pasta (os outros arquivos são os guias escritos à mão).
    const geradosNaPasta = readdirSync(PASTA).filter((f) => readFileSync(join(PASTA, f), "utf8").includes("Gerado de `packages/dominio/src/treino-roteiros.ts`"));
    expect(geradosNaPasta.sort()).toEqual([...esperados.keys()].sort());
  });

  it("todo cargo que opera a loja tem roteiro; motoboy (E29), contador (externo) e programador (cuida do sistema) ainda não", () => {
    expect(ROTEIROS.map((r) => r.cargo).sort()).toEqual(CARGOS.filter((c) => c !== "motoboy" && c !== "contador" && c !== "programador").sort());
  });

  it("códigos únicos e estáveis; logins do treino do próprio cargo; passos com texto e o negrito do alvo", () => {
    const codigos = ROTEIROS.flatMap((r) => r.tarefas.map((t) => t.codigo));
    expect(new Set(codigos).size).toBe(codigos.length);
    for (const r of ROTEIROS) {
      for (const login of r.logins) expect(PESSOAS_DO_TREINO.find((p) => p.login === login)?.cargo, `${r.cargo} ${login}`).toBe(r.cargo);
      for (const t of r.tarefas) {
        expect(t.codigo, t.codigo).toMatch(/^[a-z0-9-]{1,60}$/);
        expect(t.deuCerto.ver.length, t.codigo).toBeGreaterThan(0);
        for (const p of t.passos) {
          const texto = textoDoPasso(p);
          expect(texto.trim().length, t.codigo).toBeGreaterThan(5);
          // A frase trocada (`texto`) ainda mostra em negrito o que tocar ou escrever.
          if ("texto" in p && p.texto) expect(p.texto, `${t.codigo}: ${p.texto}`).toMatch(/\*\*[^*]+\*\*/);
        }
      }
    }
  });
});
