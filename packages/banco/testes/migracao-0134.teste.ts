/**
 * Migrações 0131 (caminho de busca das funções do site com pg_temp) e 0134 (formulário Para empresas com teto por hora,
 * chave feita no banco e aviso agrupado), com o executor de verdade, num banco só deste arquivo, apagado no fim: as
 * migrações de depois e as duas voltam antes; a ida põe `pg_temp` nas 8 funções SECURITY DEFINER do site e troca a função
 * do orçamento (assinatura e retorno novos, nada para PUBLIC, EXECUTE ao papel do formulário); a volta tira tudo e devolve
 * a função antiga com as mesmas permissões; ida de novo. Revisão de segurança do Portão 3, parte B (B1 e M1).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { migrar, reverterUltima, urlDoBancoDeTeste } from "../src/index";
import { copiarDoMolde } from "../src/molde-de-teste";

const URL_TESTE = urlDoBancoDeTeste();
const URL = (() => {
  const u = new globalThis.URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_m0134_teste";
  return u.href;
})();
const calado = () => undefined;
let c: pg.Client;
/** As migrações da 0131 em diante (as duas deste teste e as de outros PRs no meio ou depois), em ordem. */
const daqui: string[] = [];
const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;

beforeAll(async () => {
  const base = new pg.Client({ connectionString: URL_TESTE });
  await base.connect();
  try {
    await base.query(`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_site_orcamento') THEN CREATE ROLE erp_site_orcamento NOLOGIN; END IF;
    END $$`);
  } finally {
    await base.end();
  }
  await copiarDoMolde(URL);
  for (let v = await reverterUltima(URL, calado); ; v = await reverterUltima(URL, calado)) {
    expect(v !== null && v >= "0131").toBe(true);
    daqui.unshift(v!);
    if (v === "0131") break;
  }
  expect(daqui).toContain("0134");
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

const DO_SITE = [
  "registrar_orcamento",
  "site_cardapio_da_previa",
  "site_contar",
  "site_foto_da_previa",
  "site_fotos_da_previa",
  "site_ler_previa",
  "site_previa_valida",
  "site_situacao_da_categoria",
];
/** Caminho de busca de cada função SECURITY DEFINER do site. */
const caminhos = async () =>
  Object.fromEntries(
    (
      await q<{ f: string; cfg: string }>(
        "SELECT p.proname AS f, array_to_string(p.proconfig, ';') AS cfg FROM pg_proc p WHERE p.prosecdef AND p.proname = ANY($1) ORDER BY 1",
        [DO_SITE],
      )
    ).map((r) => [r.f, r.cfg]),
  );
const doOrcamento = async () =>
  q<{ assinatura: string; retorno: string; acl: string }>(
    "SELECT p.oid::regprocedure::text AS assinatura, pg_get_function_result(p.oid) AS retorno, coalesce(p.proacl::text, '') AS acl FROM pg_proc p WHERE p.proname = 'registrar_orcamento'",
  );
const tabelas = async () =>
  (await q<{ t: string }>("SELECT table_name AS t FROM information_schema.tables WHERE table_name IN ('empresa_orcamento_teto', 'empresa_orcamento_teto_mudanca', 'empresa_orcamento_origem', 'empresa_orcamento_sal') ORDER BY 1")).map((x) => x.t);
const NOVA = "registrar_orcamento(text,text,text,date,time without time zone,integer,text,text,text,text,text,text,text,text,integer)";
const ANTIGA = "registrar_orcamento(uuid,text,text,date,time without time zone,integer,text,text,text,text,text,text,text,text,integer)";

/** Volta as migrações de depois de `versao` (a mais nova primeiro), até `versao` ser a última aplicada. */
async function voltarAte(versao: string) {
  for (;;) {
    const atual = (await q<{ v: string }>("SELECT max(versao) AS v FROM migracao_aplicada"))[0]!.v;
    if (atual <= versao) return;
    expect(daqui).toContain(atual);
    expect(await reverterUltima(URL, calado)).toBe(atual);
  }
}

describe("migrações 0131 e 0134: ida, volta e ida", () => {
  it("antes: as 8 funções sem pg_temp e a função antiga; ida, volta e ida de novo", { timeout: 120_000 }, async () => {
    // Antes das duas.
    const antes = await caminhos();
    expect(Object.keys(antes)).toEqual(DO_SITE);
    for (const f of DO_SITE) expect(antes[f], f).toBe("search_path=pg_catalog, public");
    expect((await doOrcamento()).map((x) => x.assinatura)).toEqual([ANTIGA]);
    expect(await tabelas()).toEqual([]);

    // Ida das duas.
    expect(await migrar(URL, calado)).toEqual(daqui);
    await voltarAte("0134");
    const ida = await caminhos();
    for (const f of DO_SITE) expect(ida[f], f).toBe("search_path=pg_catalog, public, pg_temp");
    const [nova] = await doOrcamento();
    expect(nova!.assinatura).toBe(NOVA);
    expect(nova!.retorno).toBe("text");
    expect(nova!.acl).toMatch(/erp_site_orcamento=X/);
    expect(nova!.acl).not.toMatch(/(^|[{,])=X/);
    expect(await tabelas()).toEqual(["empresa_orcamento_origem", "empresa_orcamento_sal", "empresa_orcamento_teto", "empresa_orcamento_teto_mudanca"]);
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc WHERE proname IN ('empresa_orcamento_limpar', 'empresa_orcamento_teto_registrar')"))[0]!.n).toBe(2);
    expect(await q("SELECT por_origem_hora, geral_hora, janela_aviso_min FROM empresa_orcamento_teto")).toEqual([
      { por_origem_hora: 5, geral_hora: 30, janela_aviso_min: 30 },
    ]);
    // O papel do formulário não lê as tabelas novas.
    const priv = await q<{ ok: boolean }>(
      "SELECT has_table_privilege('erp_site_orcamento', 'empresa_orcamento_teto', 'SELECT') OR has_table_privilege('erp_site_orcamento', 'empresa_orcamento_origem', 'SELECT') OR has_table_privilege('public', 'empresa_orcamento_origem', 'SELECT') AS ok",
    );
    expect(priv[0]!.ok).toBe(false);

    // Volta da 0134: a função antiga, com as permissões de antes e o caminho da 0131; as tabelas saem.
    expect(await reverterUltima(URL, calado)).toBe("0134");
    const [antiga] = await doOrcamento();
    expect(antiga!.assinatura).toBe(ANTIGA);
    expect(antiga!.retorno).toBe("boolean");
    expect(antiga!.acl).toMatch(/erp_site_orcamento=X/);
    expect(antiga!.acl).not.toMatch(/(^|[{,])=X/);
    expect((await caminhos()).registrar_orcamento).toBe("search_path=pg_catalog, public, pg_temp");
    expect(await tabelas()).toEqual([]);
    expect((await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_proc WHERE proname IN ('empresa_orcamento_limpar', 'empresa_orcamento_teto_registrar')"))[0]!.n).toBe(0);

    // Volta da 0131 (e das de outros PRs entre ela e a 0134): o caminho de antes.
    await voltarAte("0131");
    expect(await reverterUltima(URL, calado)).toBe("0131");
    const volta = await caminhos();
    for (const f of DO_SITE) expect(volta[f], f).toBe("search_path=pg_catalog, public");

    // Ida de novo.
    expect(await migrar(URL, calado)).toEqual(daqui);
    expect((await doOrcamento()).map((x) => x.assinatura)).toEqual([NOVA]);
  });
});
