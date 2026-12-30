/**
 * Migração 0198 (a fila interna e os avisos da loja pública; sondagem do papel da loja, parte b), com o executor de verdade, num
 * banco só deste arquivo, apagado no fim: a ida cria os 2 gatilhos (o da outbox e o dos avisos, nenhum adiado), com as
 * funções sem SECURITY DEFINER, com o caminho de busca fixo e sem PUBLIC, e põe o gatilho da nota do Pago (0065) como o
 * dono; a volta deixa tudo EXATAMENTE como antes; ida de novo. As regras (o que a loja grava e o que não grava) estão em
 * packages/dominio/testes/loja-outbox-aviso.teste.ts, com o papel real da loja. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0198");

const FUNCOES = ["aviso_confere_loja", "fiscal_pedir_nota_no_pago", "outbox_evento_confere_loja"];
const retrato = async () => ({
  // A loja na outbox e nos avisos (revisão do PR 715, B1): a tabela inteira antes; depois, só as colunas sem o id e sem a hora.
  loja: await q<{ tabela: string; inteira: boolean; id: boolean; hora: boolean; tipo: boolean }>(
    `SELECT t AS tabela, has_table_privilege('erp_loja', t, 'INSERT') AS inteira, has_column_privilege('erp_loja', t, 'id', 'INSERT') AS id,
       has_column_privilege('erp_loja', t, 'criado_em', 'INSERT') AS hora, has_column_privilege('erp_loja', t, 'tipo', 'INSERT') AS tipo
     FROM unnest(ARRAY['aviso', 'outbox_evento']) t ORDER BY 1`,
  ),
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

describe("migração 0198: a fila interna e os avisos da loja pública", () => {
  it("ida: os 2 gatilhos e o gatilho da nota como o dono; a volta é exata; ida de novo", { timeout: 120_000 }, async () => {
    // Como a implantação deixava (TABELAS_DA_LOJA.soInserir antes da 0198): a loja insere nas duas tabelas inteiras.
    await q(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF; END $$`);
    await q("GRANT INSERT ON aviso, outbox_evento TO erp_loja");
    const antes = await retrato();
    expect(antes.loja.every((x) => x.inteira && x.id && x.hora && x.tipo)).toBe(true);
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
    expect(depois.loja).toEqual([
      { tabela: "aviso", inteira: false, id: false, hora: false, tipo: true },
      { tabela: "outbox_evento", inteira: false, id: false, hora: false, tipo: true },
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

    expect(await reverterUltima(URL, calado)).toBe("0198");
    expect(await retrato()).toEqual(antes);

    await ida();
    expect(await retrato()).toEqual(depois);
  });
});
