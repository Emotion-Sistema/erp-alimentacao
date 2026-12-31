/**
 * Migração 0155 (a senha do dia também no pedido do balcão; ideia 28, PR 1; decisão 0066, H154 a H160), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: ida (o gatilho adiado na rodada, o último do evento pelo nome, SECURITY
 * DEFINER com caminho de busca fixo e sem PUBLIC; o texto geral do alerta do teto; o balcão aberto depois ganha no envio, a
 * mesa e o balcão aberto antes não; a 2ª rodada fica com a mesma senha); volta (o gatilho e a função saem, o miolo volta letra
 * por letra ao da 0123, as senhas dadas ficam, RC-17); ida de novo. O comportamento com pedidos de verdade está em
 * packages/dominio/testes/senha-do-balcao.teste.ts. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import pg from "pg";
import { reverterUltima } from "../src/index";
import { migrarAteDeTeste } from "../src/migrar";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0155");

const miolo = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('pedido_senha_dar(integer, timestamptz)'::regprocedure) AS d"))[0]!.d;
const gatilho = async () =>
  (
    await q<{ adiado: boolean; deferivel: boolean; definidora: boolean; config: string[]; publico: boolean }>(
      `SELECT t.tginitdeferred AS adiado, t.tgdeferrable AS deferivel, p.prosecdef AS definidora, p.proconfig AS config,
         has_function_privilege('public', p.oid, 'EXECUTE') AS publico
       FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE t.tgname = 'ultima_trava_senha_do_balcao' AND t.tgrelid = 'pedido_rodada'::regclass`,
    )
  )[0];
const funcao = async () => (await q("SELECT 1 FROM pg_proc WHERE proname = 'ultima_trava_senha_do_balcao'")).length;
/** Os gatilhos adiados da rodada, na ordem em que o PostgreSQL os dispara no mesmo evento (o nome, em bytes). */
const adiadosDaRodada = async () =>
  (await q<{ nome: string }>(`SELECT tgname AS nome FROM pg_trigger WHERE tgrelid = 'pedido_rodada'::regclass AND tgdeferrable ORDER BY tgname COLLATE "C"`)).map((x) => x.nome);

describe("migração 0155: a senha do dia no pedido do balcão", () => {
  it("ida, volta (as senhas dadas ficam, o miolo da 0123 volta letra por letra) e ida de novo", { timeout: 120_000 }, async () => {
    // Antes: nada no balcão; o alerta do teto fala só do totem.
    expect(await gatilho()).toBeUndefined();
    const mioloDa0123 = await miolo();
    expect(mioloDa0123).toContain("A senha do dia do totem passou de 99.999 hoje.");
    expect(await adiadosDaRodada()).toEqual(["loja_rodada_presente_confere", "loja_rodada_so_com_pagamento", "totem_rodada_sem_falta"]);

    // 1. Ida: o gatilho adiado, o último do evento; a função fechada; o texto geral do alerta.
    await ida();
    expect(await gatilho()).toEqual({ adiado: true, deferivel: true, definidora: true, config: ["search_path=pg_catalog, public, pg_temp"], publico: false });
    expect(await adiadosDaRodada()).toEqual(["loja_rodada_presente_confere", "loja_rodada_so_com_pagamento", "totem_rodada_sem_falta", "ultima_trava_senha_do_balcao"]);
    expect(await miolo()).toContain("A senha do dia passou de 99.999 hoje. Os pedidos do totem, do app e do balcão");
    expect(await miolo()).not.toContain("do totem passou");

    // Dados fictícios: uma unidade, uma pessoa; pedidos com a rodada enviada à mão (o envio de verdade tem os seus testes).
    const u = (
      await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0155', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0155' FROM e RETURNING id`)
    )[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0155', 'x') RETURNING id"))[0]!.id;
    const pedido = async (tipo: string, mesa: string | null, aberto = "clock_timestamp()") =>
      (await q<{ id: number }>(`INSERT INTO pedido (unidade_id, tipo, mesa, canal, aberto_por, aberto_em) VALUES ($1, $2, $3, 'loja', $4, ${aberto}) RETURNING id`, [u, tipo, mesa, pessoa]))[0]!.id;
    const enviar = async (p: number, numero = 1) => {
      const r = (await q<{ id: number }>("INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES ($1, $2, $3) RETURNING id", [p, numero, pessoa]))[0]!.id;
      await q("UPDATE pedido_rodada SET estado = 'enviada', enviada_por = $2, enviada_em = clock_timestamp() WHERE id = $1", [r, pessoa]);
      return r;
    };
    const senhas = async () => q<{ pedido_id: number; numero: number; rodada_id: number }>("SELECT pedido_id, numero, rodada_id FROM pedido_senha WHERE unidade_id = $1 ORDER BY numero", [u]);
    const balcao = await pedido("balcao", null);
    const retirada = await pedido("retirada", null);
    const mesa = await pedido("mesa", "m9");
    const antigo = await pedido("balcao", null, "(SELECT aplicada_em - interval '1 second' FROM migracao_aplicada WHERE versao = '0155')");
    const r1 = await enviar(balcao);
    const r2 = await enviar(retirada);
    await enviar(mesa);
    await enviar(antigo);
    // A 2ª rodada do balcão: a mesma senha.
    await enviar(balcao, 2);
    expect(await senhas()).toEqual([
      { pedido_id: balcao, numero: 1, rodada_id: r1 },
      { pedido_id: retirada, numero: 2, rodada_id: r2 },
    ]);
    expect(await q("SELECT ultima FROM pedido_senha_dia WHERE unidade_id = $1", [u])).toEqual([{ ultima: 2 }]);

    // 2. Volta: o gatilho e a função saem; o miolo volta a ser o da 0123; as senhas dadas ficam.
    expect(await reverterUltima(URL, calado)).toBe("0155");
    expect(await gatilho()).toBeUndefined();
    expect(await funcao()).toBe(0);
    expect(await miolo()).toBe(mioloDa0123);
    expect(await adiadosDaRodada()).toEqual(["loja_rodada_presente_confere", "loja_rodada_so_com_pagamento", "totem_rodada_sem_falta"]);
    expect((await senhas()).map((x) => x.numero)).toEqual([1, 2]);
    // Sem o gatilho, o balcão enviado não ganha.
    await enviar(await pedido("balcao", null));
    expect((await senhas()).map((x) => x.numero)).toEqual([1, 2]);

    // 3. Ida de novo.
    await ida();
    expect((await gatilho())?.adiado).toBe(true);
    expect(await miolo()).toContain("Os pedidos do totem, do app e do balcão");
  });

  it("com uma venda parada na frente (uma rodada mexida numa transação aberta), a volta e a ida desistem em 5 segundos, inteiras; depois dela, passam", { timeout: 90_000 }, async () => {
    // O teste de cima terminou com a 0155 por cima (as de depois já voltaram): a venda parada fica na frente da 0155.
    const u = (
      await q<{ id: number }>(`WITH e AS (INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa Fictícia 0155b', 'Fictícia') RETURNING id)
        INSERT INTO unidade (empresa_id, nome) SELECT e.id, 'Unidade Fictícia 0155b' FROM e RETURNING id`)
    )[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa Fictícia', 'pessoa.ficticia.0155b', 'x') RETURNING id"))[0]!.id;
    const outra = new pg.Client({ connectionString: URL });
    await outra.connect();
    /** A venda parada: um pedido do balcão com a rodada aberta, numa transação que não termina. */
    const pararUmaVenda = async () => {
      await outra.query("BEGIN");
      const p = (await outra.query<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES ($1, 'balcao', 'loja', $2) RETURNING id", [u, pessoa])).rows[0]!.id;
      await outra.query("INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES ($1, 1, $2)", [p, pessoa]);
    };
    const tempo = async (f: () => Promise<unknown>) => {
      const t = Date.now();
      await f();
      return Date.now() - t;
    };
    try {
      // 1. A volta: desiste em 5 s e nada muda (o gatilho continua); a venda continua valendo.
      await pararUmaVenda();
      const ms = await tempo(() => expect(reverterUltima(URL, calado)).rejects.toThrow(/lock timeout/));
      expect(ms).toBeGreaterThanOrEqual(4500);
      expect(ms).toBeLessThan(20_000);
      expect((await gatilho())?.adiado).toBe(true);
      expect(await miolo()).toContain("Os pedidos do totem, do app e do balcão");
      await outra.query("COMMIT");
      expect(await reverterUltima(URL, calado)).toBe("0155");
      // 2. A ida: o mesmo, e nada fica pela metade (nem o miolo novo).
      await pararUmaVenda();
      const ms2 = await tempo(() => expect(migrarAteDeTeste(URL, "0155", calado)).rejects.toThrow(/0155.*lock timeout/));
      expect(ms2).toBeGreaterThanOrEqual(4500);
      expect(ms2).toBeLessThan(20_000);
      expect(await gatilho()).toBeUndefined();
      expect(await miolo()).toContain("A senha do dia do totem passou de 99.999 hoje.");
      await outra.query("COMMIT");
    } finally {
      await outra.end();
    }
    // 3. Sem a venda parada, a ida passa (e as de depois voltam).
    await ida();
    expect((await gatilho())?.adiado).toBe(true);
  });
});
