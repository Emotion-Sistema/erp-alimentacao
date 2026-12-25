/**
 * Migração 0119 (a missão, a visão e os valores oficiais no Quem somos do site; documento "Definição da Cultura"), com o
 * executor de verdade, num banco só deste arquivo, apagado no fim: as migrações de depois e a própria 0119 voltam antes.
 * Ida: uma versão nova no ar, a partir da que estava no ar, com as mesmas fotos e sem o selo só nas três partes; volta:
 * a página volta à versão de antes; ida de novo. Já editado pelo painel (ou com rascunho esperando): a ida NÃO grava
 * versão, deixa o aviso na auditoria. A volta recusa se a página mudou depois da 0119. Só dados fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, recriarBancoDeTeste, reverterUltima } from "../src/index";

const URL_TESTE = process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste";
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0119_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
const depois: string[] = [];

const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;

beforeAll(async () => {
  const base = new pg.Client({ connectionString: URL_TESTE });
  await base.connect();
  try {
    await base.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await recriarBancoDeTeste(URL);
  // As migrações de depois desta voltam primeiro; depois a própria 0119 (a ida do teste a aplica de novo).
  for (let v = await reverterUltima(URL, calado); v !== "0119"; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v > "0119").toBe(true);
    depois.push(v!);
  }
  c = new pg.Client({ connectionString: URL });
  await c.connect();
}, 120_000);

afterAll(async () => {
  await c?.end();
  const admin = new globalThis.URL(URL);
  const nome = decodeURIComponent(admin.pathname.slice(1));
  admin.pathname = "/postgres";
  const a = new pg.Client({ connectionString: admin.href });
  await a.connect();
  try {
    await a.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
  } finally {
    await a.end();
  }
});

const VISAO_PROVISORIA = "Ser a casa preferida de Juiz de Fora para comer bem em qualquer hora do dia.";
const VISAO_OFICIAL = "Ser referência em atendimento diferenciado e sabores que cativam a fidelidade dos clientes.";
const VALOR_6 =
  "Responsabilidade e comprometimento: cumprir os compromissos assumidos, cuidar dos recursos da empresa e contribuir para os resultados.";

interface NoAr {
  numero: number;
  conteudo: { missao: string; visao: string; valores: string[]; historia: { resumo: string }; fotos: unknown[] };
  provisorios: string[];
  versao_id: number;
}
const noAr = async () => (await q<NoAr & Record<string, unknown>>("SELECT numero, conteudo, provisorios, versao_id FROM site_versao_no_ar WHERE chave = 'quem-somos'"))[0]!;
const versoes = async () =>
  q<{ numero: number; origem: string; feita_por: number | null; nota: string | null }>(
    "SELECT v.numero, v.origem, v.feita_por, v.nota FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id WHERE g.chave = 'quem-somos' ORDER BY v.numero",
  );
const fotosDa = async (versaoId: number) => (await q<{ foto_id: number }>("SELECT foto_id FROM site_versao_foto WHERE versao_id = $1 ORDER BY foto_id", [versaoId])).map((x) => x.foto_id);
const avisos = async () =>
  q<{ resultado: string; motivo: string; usuario_id: number | null }>(
    "SELECT resultado, detalhes->>'motivo' AS motivo, usuario_id FROM auditoria WHERE acao = 'site.publicar' AND detalhes->>'migracao' = '0119' ORDER BY id",
  );
const ida = async () => {
  expect(await migrar(URL, calado)).toEqual(["0119", ...[...depois].reverse()]);
  for (const x of depois) expect(await reverterUltima(URL, calado)).toBe(x);
};

/** Uma versão gravada por uma pessoa pelo painel, a partir da que está no ar; publicada ou só rascunho. */
let pessoa = 0;
async function peloPainel(mudar: (conteudo: NoAr["conteudo"]) => NoAr["conteudo"], publicar: boolean): Promise<number> {
  if (!pessoa) pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Sócia Fictícia', 'socia.ficticia.0119', NULL) RETURNING id"))[0]!.id;
  const atual = await noAr();
  const numero = (await q<{ n: number }>("SELECT max(v.numero)::int + 1 AS n FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id WHERE g.chave = 'quem-somos'"))[0]!.n;
  const id = (
    await q<{ id: number }>(
      `INSERT INTO site_versao (pagina_id, numero, conteudo, provisorios, origem, feita_por)
       SELECT g.id, $1, $2::jsonb, $3::text[], 'pessoa', $4 FROM site_pagina g WHERE g.chave = 'quem-somos' RETURNING id`,
      [numero, JSON.stringify(mudar(structuredClone(atual.conteudo))), atual.provisorios, pessoa],
    )
  )[0]!.id;
  await q("INSERT INTO site_versao_foto (versao_id, foto_id) SELECT $1, foto_id FROM site_versao_foto WHERE versao_id = $2", [id, atual.versao_id]);
  if (publicar)
    await q(
      "INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem, feita_por) SELECT pagina_id, id, 'publicar', clock_timestamp(), 'pessoa', $2 FROM site_versao WHERE id = $1",
      [id, pessoa],
    );
  return numero;
}

describe("migração 0119: a cultura oficial no Quem somos; ida, volta e ida; o já editado pelo painel não é sobrescrito", () => {
  it("ida: versão nova no ar com a missão, a visão e os valores oficiais, sem o selo só neles; volta e ida de novo", { timeout: 120_000 }, async () => {
    // Antes (a 0119 voltou no começo): a versão 1 da 0071, provisória.
    const antes = await noAr();
    expect(antes.numero).toBe(1);
    expect(antes.conteudo.visao).toBe(VISAO_PROVISORIA);
    expect(antes.provisorios).toEqual(["google", "abertura", "historia", "missao", "visao", "valores", "valoresDaCasa"]);

    await ida();
    const depoisDaIda = await noAr();
    expect(depoisDaIda.numero).toBe(2);
    expect(depoisDaIda.conteudo.missao).toMatch(/^Servir lanches e refeições saborosas, /);
    expect(depoisDaIda.conteudo.visao).toBe(VISAO_OFICIAL);
    expect(depoisDaIda.conteudo.valores).toHaveLength(8);
    expect(depoisDaIda.conteudo.valores[5]).toBe(VALOR_6);
    // O resto da página fica igual (a história continua provisória, as fotos são as mesmas).
    const semCultura = (x: NoAr["conteudo"]) => Object.fromEntries(Object.entries(x).filter(([k]) => !["missao", "visao", "valores"].includes(k)));
    expect(Object.keys(depoisDaIda.conteudo).sort()).toEqual(Object.keys(antes.conteudo).sort());
    expect(semCultura(depoisDaIda.conteudo)).toEqual(semCultura(antes.conteudo));
    expect(depoisDaIda.provisorios).toEqual(["google", "abertura", "historia", "valoresDaCasa"]);
    expect(await fotosDa(depoisDaIda.versao_id)).toEqual(await fotosDa(antes.versao_id));
    expect((await fotosDa(antes.versao_id)).length).toBeGreaterThan(0);
    // Padrão do painel para o que vem de migração: origem "arquivo", sem pessoa, com a nota. A versão 1 continua lá.
    const lista = await versoes();
    expect(lista.map((v) => [v.numero, v.origem, v.feita_por])).toEqual([
      [1, "arquivo", null],
      [2, "arquivo", null],
    ]);
    expect(lista[1]!.nota).toMatch(/^Cultura oficial \(migração 0119\):/);
    expect(await avisos()).toEqual([]);
    // O site (vitrine) já mostra a oficial, sem o selo nas três partes.
    const vitrine = (await q<{ provisorios: string[]; conteudo: { visao: string } }>("SELECT provisorios, conteudo FROM vitrine_site_pagina WHERE chave = 'quem-somos'"))[0]!;
    expect(vitrine.conteudo.visao).toBe(VISAO_OFICIAL);
    expect(vitrine.provisorios).toEqual(["google", "abertura", "historia", "valoresDaCasa"]);

    expect(await reverterUltima(URL, calado)).toBe("0119");
    expect(await noAr()).toEqual(antes);
    expect((await versoes()).map((v) => v.numero)).toEqual([1]);

    await ida();
    expect(await noAr()).toEqual({ ...depoisDaIda, versao_id: expect.any(Number) });
    expect(await reverterUltima(URL, calado)).toBe("0119");
  });

  it("já editado pelo painel: a ida não grava versão nem tira o selo; deixa o aviso na auditoria; a volta não tem o que desfazer", { timeout: 120_000 }, async () => {
    const editada = await peloPainel((x) => ({ ...x, visao: "Visão fictícia escrita pela sócia no painel." }), true);
    const antes = await noAr();
    expect(antes.numero).toBe(editada);

    await ida();
    expect(await noAr()).toEqual(antes);
    expect((await versoes()).at(-1)!.numero).toBe(editada);
    expect(await avisos()).toEqual([{ resultado: "recusado", motivo: "ja_editado_pelo_painel", usuario_id: null }]);
    expect(await reverterUltima(URL, calado)).toBe("0119");
    expect(await noAr()).toEqual(antes);
  });

  it("rascunho esperando: não grava; com o texto provisório no ar e nada esperando, grava a partir da versão da pessoa", { timeout: 120_000 }, async () => {
    // A pessoa volta a visão ao texto da 0071 e mexe na história (publicado); depois deixa um rascunho.
    await peloPainel((x) => ({ ...x, visao: VISAO_PROVISORIA, historia: { ...x.historia, resumo: "História fictícia da sócia." } }), true);
    const rascunho = await peloPainel((x) => ({ ...x, historia: { ...x.historia, resumo: "Rascunho fictício da sócia." } }), false);
    const antes = await noAr();
    await ida();
    expect(await noAr()).toEqual(antes);
    expect((await versoes()).at(-1)!.numero).toBe(rascunho);
    expect((await avisos()).map((a) => a.motivo)).toEqual(["ja_editado_pelo_painel", "rascunho_esperando"]);
    expect(await reverterUltima(URL, calado)).toBe("0119");

    // A pessoa publica o rascunho: agora a ida grava, a partir da versão dela (a história dela fica).
    await q(
      `INSERT INTO site_publicacao (pagina_id, versao_id, acao, entra_em, origem, feita_por)
       SELECT v.pagina_id, v.id, 'publicar', clock_timestamp(), 'pessoa', $2 FROM site_versao v JOIN site_pagina g ON g.id = v.pagina_id
       WHERE g.chave = 'quem-somos' AND v.numero = $1`,
      [rascunho, pessoa],
    );
    await ida();
    const gravada = await noAr();
    expect(gravada.numero).toBe(rascunho + 1);
    expect(gravada.conteudo.visao).toBe(VISAO_OFICIAL);
    expect(gravada.conteudo.historia.resumo).toBe("Rascunho fictício da sócia.");
    expect(gravada.provisorios).toEqual(["google", "abertura", "historia", "valoresDaCasa"]);

    // A volta recusa se a página mudou depois da 0119 (o histórico não se apaga).
    await peloPainel((x) => ({ ...x, historia: { ...x.historia, resumo: "Depois da 0119." } }), false);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0119 não volta/);
    expect((await q<{ versao: string }>("SELECT versao FROM migracao_aplicada WHERE versao = '0119'")).length).toBe(1);
  });
});
