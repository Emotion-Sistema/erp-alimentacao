/**
 * Migração 0183 (a fila interna e os avisos da loja pública; sondagem do papel da loja, parte b), com o executor de verdade, num
 * banco só deste arquivo, apagado no fim: a ida cria os 2 gatilhos (o da outbox e o dos avisos, nenhum adiado), com as
 * funções sem SECURITY DEFINER, com o caminho de busca fixo e sem PUBLIC, e põe o gatilho da nota do Pago (0065) como o
 * dono; a volta deixa tudo EXATAMENTE como antes; ida de novo. As regras (o que a loja grava e o que não grava) estão em
 * packages/dominio/testes/loja-outbox-aviso.teste.ts, com o papel real da loja. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0183");

const FUNCOES = ["aviso_confere_loja", "fiscal_pedir_nota_no_pago", "outbox_evento_confere_loja"];
const retrato = async () => ({
  gatilhos: await q<{ tabela: string; nome: string; adiado: boolean }>(
    `SELECT c.relname AS tabela, t.tgname AS nome, t.tginitdeferred AS adiado FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE NOT t.tgisinternal AND c.relname IN ('outbox_evento', 'aviso', 'pedido_conta_evento') ORDER BY 1, 2`,
  ),
  funcoes: await q<{ f: string; definidor: boolean; config: string[] | null; publico: boolean }>(
    `SELECT proname AS f, prosecdef AS definidor, proconfig AS config, has_function_privilege('public', oid, 'EXECUTE') AS publico
     FROM pg_proc WHERE proname = ANY($1::text[]) ORDER BY 1`,
    [FUNCOES],
  ),
});

describe("migração 0183: a fila interna e os avisos da loja pública", () => {
  it("ida: os 2 gatilhos e o gatilho da nota como o dono; a volta é exata; ida de novo", { timeout: 120_000 }, async () => {
    const antes = await retrato();
    expect(antes.funcoes.map((f) => f.f)).toEqual(["fiscal_pedir_nota_no_pago"]);
    expect(antes.funcoes[0]).toMatchObject({ definidor: false, config: ["search_path=pg_catalog, public, pg_temp"] });

    await ida();
    const depois = await retrato();
    const CAMINHO = ["search_path=pg_catalog, public, pg_temp"];
    expect(depois.funcoes).toEqual([
      { f: "aviso_confere_loja", definidor: false, config: CAMINHO, publico: false },
      { f: "fiscal_pedir_nota_no_pago", definidor: true, config: CAMINHO, publico: antes.funcoes[0]!.publico },
      { f: "outbox_evento_confere_loja", definidor: false, config: CAMINHO, publico: false },
    ]);
    const novos = depois.gatilhos.filter((g) => !antes.gatilhos.some((a) => a.nome === g.nome && a.tabela === g.tabela));
    expect(novos).toEqual([
      { tabela: "aviso", nome: "aviso_a_loja_confere", adiado: false },
      { tabela: "outbox_evento", nome: "outbox_evento_a_loja_confere", adiado: false },
    ]);
    // Quem não é a loja grava como antes (o dono aqui): um evento qualquer, desfeito no fim.
    await q("BEGIN");
    await q("INSERT INTO outbox_evento (tipo, agregado, agregado_id) VALUES ('caixa.fechamento_conferido', 'caixa_sessao', '1')");
    await q("ROLLBACK");

    expect(await reverterUltima(URL, calado)).toBe("0183");
    expect(await retrato()).toEqual(antes);

    await ida();
    expect(await retrato()).toEqual(depois);
  });
});
