/**
 * Migração 0235 (Segurança S11a-2: as 3 escritas de identidade do worker olham a linha, e as limpezas do Clube com o prazo
 * mínimo; decisão 0011, adendo S11a-2), com o executor de verdade, num banco só deste arquivo, apagado no fim: a ida cria as 3
 * funções (SECURITY DEFINER, com o caminho de busca fixo, ninguém executa direto) e os 3 gatilhos (só para o worker) e troca o
 * prazo das duas limpezas; a volta devolve EXATAMENTE os gatilhos e as funções de antes, sem tocar em dado; ida de novo. O que
 * os gatilhos recusam está em packages/dominio/testes/worker-escritas-exatas.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0235");

const catalogo = async () => ({
  gatilhos: (
    await q<{ g: string }>(
      `SELECT c.relname || ':' || t.tgname || ':' || pg_get_triggerdef(t.oid) AS g FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       WHERE NOT t.tgisinternal ORDER BY 1`,
    )
  ).map((x) => x.g),
  funcoes: (
    await q<{ f: string }>(
      `SELECT p.oid::regprocedure::text || ':' || md5(pg_get_functiondef(p.oid)) || ':' || coalesce(p.proacl::text, '') AS f FROM pg_proc p
       WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f' ORDER BY 1`,
    )
  ).map((x) => x.f),
});
const doS11a2 = async () =>
  (
    await q<{ g: string }>(
      `SELECT pg_get_triggerdef(oid) AS g FROM pg_trigger WHERE tgname IN ('cliente_codigo_worker_so_os_velhos',
         'loja_codigo_funcionario_worker_so_vencido', 'mesa_sessao_evento_worker_so_enviado') ORDER BY 1`,
    )
  ).map((x) => x.g);
const funcoes = async () =>
  q<{ f: string; definer: boolean; caminho: string | null; publico: boolean }>(
    `SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
     FROM pg_proc p WHERE p.proname LIKE 'worker\\_%' ORDER BY 1`,
  );
const prazo = async (f: string, dias: number) =>
  q(`SELECT ${f}($1)`, [dias]).then(
    () => "aceito",
    (e: Error) => e.message,
  );

describe("migração 0235: as escritas do worker olham a linha", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS11a2()).toEqual([]);
    expect(await prazo("clube_entradas_vencer", 1)).toBe("aceito");
    expect(await prazo("pedido_item_para_quem_limpar", 1)).toBe("aceito");
    await ida();
    expect(await doS11a2()).toEqual([
      "CREATE TRIGGER cliente_codigo_worker_so_os_velhos BEFORE DELETE ON public.cliente_codigo FOR EACH ROW WHEN ((CURRENT_USER = 'erp_worker'::name)) EXECUTE FUNCTION worker_cliente_codigo_so_os_velhos()",
      "CREATE TRIGGER loja_codigo_funcionario_worker_so_vencido BEFORE UPDATE ON public.loja_codigo_funcionario FOR EACH ROW WHEN ((CURRENT_USER = 'erp_worker'::name)) EXECUTE FUNCTION worker_loja_codigo_so_vencido()",
      "CREATE TRIGGER mesa_sessao_evento_worker_so_enviado BEFORE INSERT ON public.mesa_sessao_evento FOR EACH ROW WHEN ((CURRENT_USER = 'erp_worker'::name)) EXECUTE FUNCTION worker_mesa_evento_so_enviado()",
    ]);
    const caminho = "search_path=pg_catalog, public, pg_temp";
    expect(await funcoes()).toEqual([
      { f: "worker_cliente_codigo_so_os_velhos", definer: true, caminho, publico: false },
      { f: "worker_loja_codigo_so_vencido", definer: true, caminho, publico: false },
      { f: "worker_mesa_evento_so_enviado", definer: true, caminho, publico: false },
    ]);
    // O prazo mínimo das limpezas (30 dias), para qualquer um que as chame.
    expect(await prazo("clube_entradas_vencer", 29)).toMatch(/de 30 a 365 dias/);
    expect(await prazo("clube_entradas_vencer", 30)).toBe("aceito");
    expect(await prazo("pedido_item_para_quem_limpar", 29)).toMatch(/no mínimo 30 dias/);
    expect(await prazo("pedido_item_para_quem_limpar", 30)).toBe("aceito");
    expect(await reverterUltima(URL, calado)).toBe("0235");
    expect(await catalogo()).toEqual(antes);
    expect(await prazo("clube_entradas_vencer", 1)).toBe("aceito");
    await ida();
    expect(await doS11a2()).toHaveLength(3);
  });
});
