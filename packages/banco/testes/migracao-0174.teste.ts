/**
 * Migração 0174 (a seção "Avisos no celular" da Privacidade; plano da senha, PR 10; revisão do PR 684, L5), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a ida publica uma versão nova da Privacidade com a seção (a partir da que
 * está no ar, com o selo de provisório); a volta tira só essa versão; ida de novo. O texto no site está no teste do site
 * (site-final.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0174");

const noAr = async () =>
  (
    await q<{ nota: string | null; secoes: string[]; provisorios: string[] }>(
      `SELECT v.nota, (SELECT array_agg(x ->> 'titulo') FROM jsonb_array_elements(n.conteudo -> 'secoes') x) AS secoes, n.provisorios
       FROM site_versao_no_ar n JOIN site_versao v ON v.id = n.versao_id WHERE n.chave = 'privacidade'`,
    )
  )[0]!;

describe("migração 0174: os avisos no celular na Privacidade", () => {
  it("ida, volta e ida de novo: a versão nova no ar com a seção, provisória; a volta devolve a de antes", { timeout: 120_000 }, async () => {
    const antes = await noAr();
    expect(antes.secoes).not.toContain("Avisos no celular");
    await ida();
    const depois = await noAr();
    expect(depois.nota).toMatch(/^Plano da senha, PR 10:/);
    expect(depois.secoes).toEqual([...antes.secoes, "Avisos no celular"]);
    expect(depois.provisorios).toContain("secoes");
    expect(await reverterUltima(URL, calado)).toBe("0174");
    expect(await noAr()).toEqual(antes);
    await ida();
    expect((await noAr()).secoes).toContain("Avisos no celular");
  });
});
