import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { conferirPasta, procurarMarcadores } from "../scripts/conferir-producao.mjs";

type Achado = { marcador: string; trecho: string; arquivo?: string };

describe("conferência antes de produção do site", () => {
  it("acha cada marcador no texto renderizado", () => {
    const html =
      "<p>Rua de Exemplo, 123</p>" +
      "<p>Texto provisório.</p><a href='https://maps/?q=Rua%20de%20Exemplo'>mapa</a>";
    const nomes = new Set((procurarMarcadores(html) as Achado[]).map((a) => a.marcador));
    expect(nomes).toEqual(
      new Set(["Rua de Exemplo", "exemplo", "Texto provisório", "provisório"]),
    );
  });

  it("não dá alarme em texto limpo nem em palavra que só contém o marcador", () => {
    expect(procurarMarcadores("<p>Rua Halfeld, 100. Exemplares da casa. Provisões do dia.</p>")).toEqual([]);
    // Os dados confirmados (06/12/2026) não dão alarme.
    expect(procurarMarcadores("<a href='https://wa.me/5532985116507'>(32) 98511-6507</a> Av. Rui Barbosa, 1426, CEP 36046-000")).toEqual([]);
  });

  const pasta = mkdtempSync(join(tmpdir(), "conferir-site-"));
  afterAll(() => rmSync(pasta, { recursive: true, force: true }));

  it("lista o arquivo onde achou, também dentro de subpasta e no mapa do site", () => {
    mkdirSync(join(pasta, "sub"));
    writeFileSync(join(pasta, "index.html"), "<p>Tudo certo.</p>");
    writeFileSync(join(pasta, "sub", "pagina.html"), "<p>Texto provisório.</p>");
    writeFileSync(join(pasta, "sitemap.xml.body"), "<loc>https://exemplo.com</loc>");
    writeFileSync(join(pasta, "ignorado.js"), "// exemplo");
    const achados = conferirPasta(pasta) as Achado[];
    expect(new Set(achados.map((a) => a.arquivo))).toEqual(new Set([join("sub", "pagina.html"), "sitemap.xml.body"]));
  });
});
