/**
 * Migração 0199 (o escalonamento do chamado do garçom; decisão 0034, regras 4, 5 e 7 do responsável), com o executor de
 * verdade, num banco só deste arquivo, apagado no fim: a ida cria a tabela dos degraus, o índice dos avisos do chamado e as
 * duas funções novas, e troca a `mesa_chamados_em_aberto` da 0196; a volta sem dados tira tudo e devolve a da 0196 letra por
 * letra; ida de novo. Com um degrau gravado, a volta é recusada (RC-17), e o degrau não muda nem sai. As permissões e o caminho
 * de busca. Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida, semGatilhos } = bancoDaMigracao("0199");

const FUNCOES = ["mesa_chamado_respondido_em", "mesa_chamado_situacao", "mesa_conta_sem_entrar_em_aberto"];
const objetos = async () => ({
  tabela: (await q<{ n: number }>("SELECT count(*)::int AS n FROM information_schema.tables WHERE table_name = 'mesa_chamado_degrau'"))[0]!.n,
  indice: (await q<{ n: number }>("SELECT count(*)::int AS n FROM pg_indexes WHERE indexname = 'aviso_mesa_chamado_em'"))[0]!.n,
  funcoes: (await q<{ f: string }>("SELECT proname AS f FROM pg_proc WHERE proname = ANY($1) ORDER BY 1", [FUNCOES])).map((x) => x.f),
});
const emAberto = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('mesa_chamados_em_aberto(integer)'::regprocedure) AS d"))[0]!.d;
const confereLoja = async () => (await q<{ d: string }>("SELECT pg_get_functiondef('aviso_confere_loja()'::regprocedure) AS d"))[0]!.d;

describe("migração 0199: o escalonamento do chamado", () => {
  it("ida e volta sem dados: tudo some e a mesa_chamados_em_aberto volta a ser a da 0196; ida de novo", { timeout: 120_000 }, async () => {
    expect(await objetos()).toEqual({ tabela: 0, indice: 0, funcoes: [] });
    const da0196 = await emAberto();
    const da0198 = await confereLoja();
    await ida();
    // A conferência dos avisos da loja (0198) com as regras do chamado: "normal" e a conta sem entrar.
    expect(await confereLoja()).toMatch(/NEW\.prioridade = 'normal' AND EXISTS \(SELECT 1 FROM mesa_qr/);
    expect(await confereLoja()).toMatch(/mesa_conta_sem_entrar_em_aberto/);
    expect(await objetos()).toEqual({ tabela: 1, indice: 1, funcoes: FUNCOES });
    expect(await emAberto()).not.toBe(da0196);
    expect(await emAberto()).toMatch(/mesa_chamado_respondido_em/);
    expect(await reverterUltima(URL, calado)).toBe("0199");
    expect(await objetos()).toEqual({ tabela: 0, indice: 0, funcoes: [] });
    expect(await emAberto()).toBe(da0196);
    expect(await confereLoja()).toBe(da0198);
    await ida();
  });

  it("permissões e caminho de busca: a loja só a situação; ninguém pelo PUBLIC; as SECURITY DEFINER com o caminho fixo", async () => {
    const pode = async (papel: string, f: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, f]))[0]!.ok;
    expect(await pode("erp_loja", "mesa_chamado_situacao(integer)")).toBe(true);
    expect(await pode("erp_loja", "mesa_conta_sem_entrar_em_aberto(integer, text)")).toBe(true);
    expect(await pode("public", "mesa_conta_sem_entrar_em_aberto(integer, text)")).toBe(false);
    expect(await pode("erp_loja", "mesa_chamado_respondido_em(bigint)")).toBe(false);
    expect(await pode("public", "mesa_chamado_situacao(integer)")).toBe(false);
    expect(await pode("public", "mesa_chamado_respondido_em(bigint)")).toBe(false);
    // A tabela dos degraus (revisão do PR 735, L3): só o worker grava; a gestão só lê; a loja nada; ninguém muda.
    const tabela = async (papel: string, t: string) => (await q<{ ok: boolean }>("SELECT has_table_privilege($1, 'mesa_chamado_degrau', $2) AS ok", [papel, t]))[0]!.ok;
    for (const [papel, t, ok] of [
      ["erp_loja", "SELECT", false], ["erp_loja", "INSERT", false],
      ["erp_app", "SELECT", true], ["erp_app", "INSERT", false], ["erp_app", "UPDATE", false],
      ["erp_worker", "SELECT", true], ["erp_worker", "INSERT", true], ["erp_worker", "UPDATE", false],
    ] as const)
      expect(await tabela(papel, t), `${papel} ${t}`).toBe(ok);
    const definidoras = await q<{ f: string; config: string[] | null }>(
      "SELECT proname AS f, proconfig AS config FROM pg_proc WHERE proname IN ('mesa_chamado_situacao', 'mesa_chamados_em_aberto', 'mesa_chamado_respondido_em', 'mesa_conta_sem_entrar_em_aberto') ORDER BY 1",
    );
    for (const d of definidoras) expect(d.config, d.f).toEqual(["search_path=pg_catalog, public, pg_temp"]);
    const seguranca = await q<{ f: string; definer: boolean }>("SELECT proname AS f, prosecdef AS definer FROM pg_proc WHERE proname = ANY($1) ORDER BY 1", [FUNCOES]);
    expect(seguranca).toEqual([
      { f: "mesa_chamado_respondido_em", definer: false },
      { f: "mesa_chamado_situacao", definer: true },
      { f: "mesa_conta_sem_entrar_em_aberto", definer: true },
    ]);
  });

  it("um degrau por chamado e degrau; nada muda nem sai; com degrau gravado, a volta é recusada", async () => {
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M199', 'M199') RETURNING id"))[0]!.id;
    const u = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M199') RETURNING id", [empresa]))[0]!.id;
    const aviso = async () =>
      (
        await q<{ id: string }>(
          "INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, natureza, prioridade, expira_em, dados) VALUES ($1, ARRAY['atendente'], 'mesa.chamado', 'teste', 'operacional', 'normal', now() + interval '1 hour', '{}') RETURNING id::text AS id",
          [u],
        )
      )[0]!.id;
    const [chamado, r1, r2] = [await aviso(), await aviso(), await aviso()];
    await q("INSERT INTO mesa_chamado_degrau (aviso_id, degrau, reforco_id) VALUES ($1, 1, $2)", [chamado, r1]);
    await expect(q("INSERT INTO mesa_chamado_degrau (aviso_id, degrau, reforco_id) VALUES ($1, 1, $2)", [chamado, r2])).rejects.toThrow(/duplicate key/);
    await expect(q("INSERT INTO mesa_chamado_degrau (aviso_id, degrau, reforco_id) VALUES ($1, 3, $2)", [chamado, r2])).rejects.toThrow(/check/);
    await expect(q("UPDATE mesa_chamado_degrau SET degrau = 2")).rejects.toThrow(/não pode ser alterado/);
    await expect(q("DELETE FROM mesa_chamado_degrau")).rejects.toThrow(/não pode ser alterado/);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0199 não volta/);
    // Sem o degrau (só no banco de teste), a volta passa; e ida de novo para os outros testes.
    await semGatilhos("DELETE FROM mesa_chamado_degrau");
    expect(await reverterUltima(URL, calado)).toBe("0199");
    await ida();
  });
});
