/**
 * O preparo comum dos testes de migração (migracao-NNNN.teste.ts): um banco só do arquivo, no ponto de antes da migração
 * NNNN, com o executor de verdade. Aqui fica só o preparo; o que cada migração tem de fazer continua conferido por extenso no
 * arquivo dela.
 */
import { afterAll, beforeAll, expect } from "vitest";
import pg from "pg";
import { nomeDoBancoNaUrl, reverterUltima, urlDoBancoDeTeste } from "../src/index";
import { listarMigracoes, migrarAteDeTeste, recriarBancoDeTeste } from "../src/migrar";
import { copiarDoMolde } from "../src/molde-de-teste";

export const calado = () => undefined;

/** A migração imediatamente antes de `versao` (para preparar o banco "antes dela" com `recriarBancoDeTeste(url, ate)`). */
export async function versaoAntes(versao: string): Promise<string> {
  const versoes = (await listarMigracoes()).map((m) => m.versao);
  const i = versoes.indexOf(versao);
  if (i < 1) throw new Error(`Migração ${versao} não existe ou é a primeira.`);
  return versoes[i - 1]!;
}

/** Os papéis do sistema: as migrações só dão permissão aos que já existem (os mesmos do molde, molde-de-teste.ts). */
const PAPEIS = ["erp_app", "erp_worker", "erp_loja", "erp_site", "erp_site_orcamento", "erp_totem"];

/**
 * Custo medido em 31/12/2026 (194 migrações): aplicar uma leva ~10 ms; desfazer uma leva ~100 ms (as voltas conferem dados e
 * travam tabelas). Com isso, o preparo escolhe o caminho mais curto até "antes da NNNN": do zero, aplicando só as de antes
 * (no máximo ~2,5 s), ou a cópia do molde (todas aplicadas), desfazendo as de depois e a própria (bom só para as mais novas).
 */
const DESFAZER_CUSTA_COMO_APLICAR = 10;

/**
 * Prepara o banco do arquivo (erp_x_teste -> erp_x_mNNNN_teste) antes dos testes e o apaga no fim. Chame no alto do arquivo.
 *
 * Os testes começam SEM a migração `versao` e sem nenhuma de depois dela, com todas as de antes. A ida aplica SÓ a `versao`
 * (`migrarAteDeTeste`) e a volta desfaz só ela (a de verdade): as migrações que vieram depois não entram no teste (antes elas
 * eram aplicadas e desfeitas em cada ida e volta, e o teste ficava mais lento a cada PR).
 */
export function bancoDaMigracao(versao: string) {
  if (!/^\d{4}$/.test(versao)) throw new Error(`Versão de migração inválida: "${versao}".`);
  const endereco = new URL(urlDoBancoDeTeste());
  const nome = `${nomeDoBancoNaUrl(endereco.href).replace(/_teste$/, "")}_m${versao}_teste`;
  endereco.pathname = `/${nome}`;
  const url = endereco.href;
  let conexao: pg.Client;

  const conectar = async () => {
    conexao = new pg.Client({ connectionString: url });
    await conexao.connect();
  };
  /** A conexão do arquivo (a de agora: `recomecar` troca). */
  const c = { query: ((...x: Parameters<pg.Client["query"]>) => conexao.query(...x)) as pg.Client["query"] };
  const q = async <T extends Record<string, unknown>>(texto: string, valores: unknown[] = []) => (await c.query<T>(texto, valores)).rows;
  /** Aplica a migração (só ela: as de antes já estão; as de depois não entram); confere que foi exatamente ela. */
  const ida = async () => expect(await migrarAteDeTeste(url, versao, calado)).toEqual([versao]);
  /** O mesmo que `ida` (do tempo em que a ida aplicava também as de depois e esta as desfazia). */
  const idaSoDela = ida;
  /** Desfaz a migração (a volta de verdade); confere que foi ela. */
  const volta = async () => expect(await reverterUltima(url, calado)).toBe(versao);
  /**
   * Deixa o banco em "antes da migração": do zero, aplicando só as de antes, ou pela cópia do molde, desfazendo as de depois e
   * a própria; o caminho mais curto (veja `DESFAZER_CUSTA_COMO_APLICAR`).
   */
  const antesDela = async () => {
    const versoes = (await listarMigracoes()).map((m) => m.versao);
    const i = versoes.indexOf(versao);
    if (i < 0) throw new Error(`Migração ${versao} não existe.`);
    const desfazer = versoes.length - i;
    if (desfazer * DESFAZER_CUSTA_COMO_APLICAR < i) {
      await copiarDoMolde(url);
      for (let v = await reverterUltima(url, calado); ; v = await reverterUltima(url, calado)) {
        expect(v !== null && v >= versao, `voltando até a ${versao}: chegou em ${v}`).toBe(true);
        if (v === versao) break;
      }
      return;
    }
    const admin = new URL(url);
    admin.pathname = "/postgres";
    const a = new pg.Client({ connectionString: admin.href });
    await a.connect();
    try {
      for (const papel of PAPEIS)
        await a.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${papel}') THEN CREATE ROLE ${papel} NOLOGIN; END IF; END $$`);
      await a.query(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`);
    } finally {
      await a.end();
    }
    // A primeira migração cria a base de tudo; "antes dela" é o banco vazio (só com a tabela das migrações).
    if (i === 0) await recriarBancoDeTeste(url, versao).then(() => reverterUltima(url, calado));
    else await recriarBancoDeTeste(url, versoes[i - 1]!);
  };
  /** Troca o banco por um novo, sem dados, com a migração aplicada (e sem as de depois). */
  const recomecar = async () => {
    await conexao.end();
    await antesDela();
    await ida();
    await conectar();
  };
  /** Com os gatilhos desligados, só no banco de teste: ex.: tirar as linhas fictícias para a volta passar. */
  const semGatilhos = async (texto: string, valores: unknown[] = []) => {
    await c.query("BEGIN");
    await c.query("SET LOCAL session_replication_role = replica");
    await c.query(texto, valores);
    await c.query("COMMIT");
  };

  // O preparo leva no máximo uns 3 s (do zero, só as de antes): cabe no limite padrão dos ganchos (60 s, vitest.config.ts).
  beforeAll(async () => {
    await antesDela();
    await conectar();
  });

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

  return { URL: url, c, q, ida, idaSoDela, volta, recomecar, semGatilhos };
}
