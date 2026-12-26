/**
 * O preparo comum dos testes de migração (migracao-NNNN.teste.ts): um banco só do arquivo, no ponto de antes da migração
 * NNNN, com o executor de verdade. Aqui fica só o preparo; o que cada migração tem de fazer continua conferido por extenso no
 * arquivo dela.
 */
import { afterAll, beforeAll, expect } from "vitest";
import pg from "pg";
import { migrar, nomeDoBancoNaUrl, reverterUltima, urlDoBancoDeTeste } from "../src/index";
import { copiarDoMolde } from "../src/molde-de-teste";

export const calado = () => undefined;

/**
 * Prepara o banco do arquivo (erp_x_teste -> erp_x_mNNNN_teste) antes dos testes e o apaga no fim. Chame no alto do arquivo.
 *
 * Os testes começam SEM a migração `versao` e sem as de depois dela: o banco nasce com todas (cópia do molde, que já tem os
 * papéis do sistema) e a volta de cada uma é a de verdade. As que vieram depois ficam em `depois`, da mais nova para a mais
 * antiga; a lista só existe quando os testes (ou um beforeAll do arquivo) rodam.
 */
export function bancoDaMigracao(versao: string) {
  if (!/^\d{4}$/.test(versao)) throw new Error(`Versão de migração inválida: "${versao}".`);
  const endereco = new URL(urlDoBancoDeTeste());
  const nome = `${nomeDoBancoNaUrl(endereco.href).replace(/_teste$/, "")}_m${versao}_teste`;
  endereco.pathname = `/${nome}`;
  const url = endereco.href;
  let conexao: pg.Client;
  const depois: string[] = [];

  const conectar = async () => {
    conexao = new pg.Client({ connectionString: url });
    await conexao.connect();
  };
  /** A conexão do arquivo (a de agora: `recomecar` troca). */
  const c = { query: ((...x: Parameters<pg.Client["query"]>) => conexao.query(...x)) as pg.Client["query"] };
  const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
  const voltarAsDeDepois = async () => {
    for (const v of depois) expect(await reverterUltima(url, calado)).toBe(v);
  };
  /** Aplica a migração e as que vieram depois dela; confere que foram exatamente essas, em ordem. */
  const ida = async () => expect(await migrar(url, calado)).toEqual([versao, ...[...depois].reverse()]);
  /** Como `ida`, e depois volta as de depois: o banco fica com a migração e sem as que vieram depois dela. */
  const idaSoDela = async () => {
    await ida();
    await voltarAsDeDepois();
  };
  /** Volta as que vieram depois e a própria migração; confere cada uma. */
  const volta = async () => {
    await voltarAsDeDepois();
    expect(await reverterUltima(url, calado)).toBe(versao);
  };
  /** Troca o banco por um novo, sem dados, com a migração aplicada e sem as de depois. */
  const recomecar = async () => {
    await conexao.end();
    await copiarDoMolde(url);
    await voltarAsDeDepois();
    await conectar();
  };
  /** Com os gatilhos desligados, só no banco de teste: ex.: tirar as linhas fictícias para a volta passar. */
  const semGatilhos = async (texto: string, valores: unknown[] = []) => {
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    await c.query(texto, valores);
    await c.query("COMMIT");
  };

  beforeAll(async () => {
    await copiarDoMolde(url);
    for (let v = await reverterUltima(url, calado); v !== versao; v = await reverterUltima(url, calado)) {
      expect(v !== null && v > versao, `voltando até a ${versao}: chegou em ${v}`).toBe(true);
      depois.push(v!);
    }
    await conectar();
  }, 120_000);

  afterAll(async () => {
    await conexao?.end();
    const admin = new URL(url);
    admin.pathname = "/postgres";
    const a = new pg.Client({ connectionString: admin.href });
    await a.connect();
    try {
      await a.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
    } finally {
      await a.end();
    }
  });

  return { URL: url, c, q, depois, ida, idaSoDela, volta, recomecar, semGatilhos };
}
