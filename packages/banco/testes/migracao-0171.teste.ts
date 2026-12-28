/**
 * Migração 0171 (os leves do revisor na mesa do Pronto da TV; PR 665; decisão 0077, adendo da 0171, H15 e H16), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a ida troca a `painel_fila` (a busca da mesa pelas rodadas enviadas nas
 * últimas 12 horas; a rodada só de bebida pronta no envio); a volta põe, letra por letra, a da 0162; ida de novo. Nas duas, o
 * mesmo retorno (sete colunas), as mesmas permissões (só o erp_totem executa) e a mesma segurança (SECURITY DEFINER, caminho
 * fixo, STABLE). Só função: nenhuma tabela muda. O conteúdo da fila é testado em packages/dominio/testes/painel-fila.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida, semGatilhos } = bancoDaMigracao("0171");

const forma = async () =>
  (
    await q<{ resultado: string; definidora: boolean; caminho: string[] | null; volatil: string }>(
      `SELECT pg_get_function_result(p.oid) AS resultado, p.prosecdef AS definidora, p.proconfig AS caminho, p.provolatile AS volatil
       FROM pg_proc p WHERE p.oid = 'painel_fila(text)'::regprocedure`,
    )
  )[0]!;
const definicao = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('painel_fila(text)'::regprocedure) AS d"))[0]!.d;
const pode = async (papel: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, 'painel_fila(text)', 'EXECUTE') AS ok", [papel]))[0]!.ok;
const SEGURA = { definidora: true, caminho: ["search_path=pg_catalog, public, pg_temp"], volatil: "s" };
const SETE = "TABLE(senha integer, situacao text, pronto_em timestamp with time zone, modo text, origem text, mesa text, mesa_numero integer)";
const PAPEIS = ["erp_totem", "public", "erp_app", "erp_worker", "erp_loja"];
const permissoes = async () => Object.fromEntries(await Promise.all(PAPEIS.map(async (p) => [p, await pode(p)] as const)));
const SO_O_TOTEM = { erp_totem: true, public: false, erp_app: false, erp_worker: false, erp_loja: false };

describe("migração 0171: os leves da mesa no Pronto da TV", () => {
  it("ida, volta e ida: o limite das 12 horas e a rodada só de bebida na ida; na volta, a função da 0162 letra por letra; a mesma segurança e as mesmas permissões", { timeout: 120_000 }, async () => {
    const da0162 = await definicao();
    expect(da0162).not.toMatch(/interval '12 hours'/);
    expect(await forma()).toEqual({ resultado: SETE, ...SEGURA });
    expect(await permissoes()).toEqual(SO_O_TOTEM);
    await ida();
    expect(await forma()).toEqual({ resultado: SETE, ...SEGURA });
    expect(await permissoes()).toEqual(SO_O_TOTEM);
    const da0171 = await definicao();
    expect(da0171).toMatch(/r\.enviada_em > now\(\) - interval '12 hours'/);
    expect(da0171).toMatch(/sem_producao/);
    expect(await reverterUltima(URL, calado)).toBe("0171");
    expect(await forma()).toEqual({ resultado: SETE, ...SEGURA });
    expect(await permissoes()).toEqual(SO_O_TOTEM);
    expect(await definicao()).toBe(da0162);
    await ida();
    expect(await definicao()).toBe(da0171);
    expect(await permissoes()).toEqual(SO_O_TOTEM);
  });

  it("com muito histórico (20 mil comandas encerradas), a busca da mesa vai pelo índice das rodadas enviadas: não lê o pedido nem o pedido_fim inteiros", { timeout: 60_000 }, async () => {
    // Dados fictícios, como dono e sem os gatilhos (só neste banco de teste): 20 mil comandas de mesa encerradas, de até 100 dias
    // atrás, com duas rodadas enviadas cada, e 3 abertas de agora.
    await semGatilhos(`
      INSERT INTO empresa (id, razao_social, nome_fantasia) OVERRIDING SYSTEM VALUE VALUES (900, 'Empresa Fictícia', 'Fictícia');
      INSERT INTO unidade (id, empresa_id, nome) OVERRIDING SYSTEM VALUE VALUES (900, 900, 'Loja Fictícia');
      INSERT INTO usuario (id, nome, login, matricula) OVERRIDING SYSTEM VALUE VALUES (900, 'Pessoa Fictícia', 'ficticia.m0171', 99900);
      INSERT INTO pedido (id, unidade_id, tipo, mesa, aberto_por, aberto_em) OVERRIDING SYSTEM VALUE
        SELECT 1000000 + g, 900, 'mesa', 'm' || (1 + g % 11), 900, now() - g * interval '7 minutes' FROM generate_series(1, 20000) g;
      INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, criada_em, enviada_por, enviada_em)
        SELECT 1000000 + g, n, 'enviada', 900, now() - g * interval '7 minutes', 900, now() - g * interval '7 minutes' + n * interval '1 minute'
        FROM generate_series(1, 20000) g, generate_series(1, 2) n;
      INSERT INTO pedido_fim (pedido_id, situacao, por, em) SELECT 1000000 + g, 'cancelado', 900, now() - g * interval '7 minutes' + interval '50 minutes'
        FROM generate_series(4, 20000) g;`);
    await q("ANALYZE pedido, pedido_rodada, pedido_fim");
    // As duas consultas da função, como ela as roda (o plano genérico, com a unidade e a lista como parâmetros).
    const plano = async (consulta: string, valores: string) => {
      await q("SET plan_cache_mode = force_generic_plan");
      try {
        await q(`PREPARE plano_0171 AS ${consulta}`);
        return (await q<{ "QUERY PLAN": string }>(`EXPLAIN EXECUTE plano_0171 ${valores}`)).map((l) => l["QUERY PLAN"]).join("\n");
      } finally {
        await q("DEALLOCATE ALL");
        await q("RESET plan_cache_mode");
      }
    };
    const recentes = await plano(
      "SELECT ARRAY(SELECT DISTINCT r.pedido_id FROM pedido_rodada r WHERE r.estado = 'enviada' AND r.enviada_em > now() - interval '12 hours')",
      "",
    );
    expect(recentes).toMatch(/pedido_rodada_enviada_em/);
    expect(recentes).not.toMatch(/Seq Scan/);
    const daMesa = await plano(
      `SELECT p.id FROM pedido p
       WHERE p.id = ANY ($1::integer[]) AND p.unidade_id = $2::integer AND p.tipo = 'mesa' AND p.mesa IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`,
      "('{1000001,1000002,1000003}', 900)",
    );
    expect(daMesa).toMatch(/pedido_pkey/);
    expect(daMesa).toMatch(/pedido_fim_pkey/);
    expect(daMesa).not.toMatch(/Seq Scan/);
  });

  it("sem TV pareada com aquele token: recusada (42501), como antes", async () => {
    await expect(q("SELECT * FROM painel_fila($1)", ["b".repeat(64)])).rejects.toThrow(/TV não pareada ou revogada/);
  });
});
