/**
 * Migração 0242 (Segurança S11c: o worker grava só a linha que a tarefa dele grava; decisão 0011, adendo S11c), com o executor
 * de verdade, num banco só deste arquivo, apagado no fim: a ida cria as funções (SECURITY DEFINER, com o caminho de busca
 * fixo, ninguém executa direto) e os 15 gatilhos (só para o worker; 3 deles no fim da transação, para o saldo do estoque); a volta devolve EXATAMENTE os gatilhos e as funções de
 * antes, sem tocar em dado; ida de novo. O que é recusado está em packages/dominio/testes/worker-linhas.teste.ts.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0242");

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
/** O fim da transação do estoque (gatilhos de restrição adiados, como os da loja na 0208). */
const noFim = async () =>
  (
    await q<{ g: string }>(
      `SELECT c.relname || ':' || pg_get_triggerdef(t.oid) AS g FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE t.tgname = 'worker_estoque_no_fim' ORDER BY 1`,
    )
  ).map((x) => x.g);
const doS11c = async () =>
  (await q<{ g: string }>(`SELECT c.relname || ':' || t.tgname AS g FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE t.tgname LIKE '%\\_a\\_regra\\_do\\_worker' ORDER BY 1`)).map(
    (x) => x.g,
  );

describe("migração 0242: o worker grava só a linha da tarefa dele", () => {
  it("ida, volta exata e ida de novo", { timeout: 120_000 }, async () => {
    const antes = await catalogo();
    expect(await doS11c()).toEqual([]);
    expect(await noFim()).toEqual([]);
    await ida();
    expect(await noFim()).toEqual([
      "estoque_item:CREATE CONSTRAINT TRIGGER worker_estoque_no_fim AFTER UPDATE ON public.estoque_item DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((CURRENT_USER = 'erp_worker'::name)) EXECUTE FUNCTION worker_estoque_no_fim()",
      "estoque_movimento_linha:CREATE CONSTRAINT TRIGGER worker_estoque_no_fim AFTER INSERT ON public.estoque_movimento_linha DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((CURRENT_USER = 'erp_worker'::name)) EXECUTE FUNCTION worker_estoque_no_fim()",
      "estoque_saldo:CREATE CONSTRAINT TRIGGER worker_estoque_no_fim AFTER INSERT OR UPDATE ON public.estoque_saldo DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN ((CURRENT_USER = 'erp_worker'::name)) EXECUTE FUNCTION worker_estoque_no_fim()",
    ]);
    expect(await doS11c()).toEqual([
      "auditoria:auditoria_a_regra_do_worker",
      "categoria:categoria_a_regra_do_worker",
      "estoque_item:estoque_item_a_regra_do_worker",
      "estoque_movimento:estoque_movimento_a_regra_do_worker",
      "estoque_movimento_item:estoque_movimento_item_a_regra_do_worker",
      "estoque_movimento_linha:estoque_movimento_linha_a_regra_do_worker",
      "pedido_fim:pedido_fim_a_regra_do_worker",
      "pedido_pagamento:pedido_pagamento_a_regra_do_worker",
      "pedido_pagamento_estorno:pedido_pagamento_estorno_a_regra_do_worker",
      "produto:produto_a_regra_do_worker",
      "sorvete_sabor:sorvete_sabor_a_regra_do_worker",
      "tipo_producao:tipo_producao_a_regra_do_worker",
    ]);
    // Todas só para o worker; as funções SECURITY DEFINER, com o caminho fixo, sem EXECUTE para o PUBLIC.
    expect(await q(`SELECT count(*)::int AS n FROM pg_trigger WHERE tgname LIKE '%\\_a\\_regra\\_do\\_worker' AND pg_get_triggerdef(oid) NOT LIKE '%WHEN ((CURRENT_USER = ''erp_worker''::name))%'`)).toEqual([{ n: 0 }]);
    expect(
      await q(`SELECT p.proname AS f, p.prosecdef AS definer, array_to_string(p.proconfig, ',') AS caminho, has_function_privilege('public', p.oid, 'EXECUTE') AS publico
        FROM pg_proc p WHERE p.proname IN ('worker_autor_e_tecnico', 'worker_pagamento_so_do_provedor', 'worker_estorno_so_sem_caixa', 'worker_so_trava',
          'worker_fim_do_pedido_tecnico', 'worker_auditoria_tecnica', 'worker_estoque_so_a_baixa', 'worker_baixa_desta_transacao',
          'worker_estoque_na_hora', 'worker_estoque_no_fim') ORDER BY 1`),
    ).toEqual(
      [
        "worker_auditoria_tecnica",
        "worker_autor_e_tecnico",
        "worker_baixa_desta_transacao",
        "worker_estoque_na_hora",
        "worker_estoque_no_fim",
        "worker_estoque_so_a_baixa",
        "worker_estorno_so_sem_caixa",
        "worker_fim_do_pedido_tecnico",
        "worker_pagamento_so_do_provedor",
        "worker_so_trava",
      ].map((f) => ({
        f,
        definer: true,
        caminho: "search_path=pg_catalog, public, pg_temp",
        publico: false,
      })),
    );
    expect(await reverterUltima(URL, calado)).toBe("0242");
    expect(await catalogo()).toEqual(antes);
    await ida();
    expect(await doS11c()).toHaveLength(12);
    expect(await noFim()).toHaveLength(3);
  });
});
