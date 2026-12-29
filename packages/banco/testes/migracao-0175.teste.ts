/**
 * Migração 0175 (a loja pública não marca a conta paga sozinha), com o executor de verdade, num banco só deste arquivo, apagado
 * no fim: antes, a loja lê e insere a conta paga (como a implantação deixava, TABELAS_DA_LOJA.inserir); a ida tira a inserção
 * da loja (a leitura fica), cria a função estreita só para a loja (nem PUBLIC, nem a gestão, nem o worker, nem o totem) e
 * ela recusa um pedido que não existe; a volta deixa as permissões EXATAMENTE como antes e tira a função; ida de novo. As
 * regras (só o resto zero do convênio, uma vez) estão nos testes do domínio (loja-pago-so-provedor.teste.ts e
 * loja-convenio.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0175");

const ASSINATURA = "loja_conta_quitada_na_fatura(integer)";
const PAPEIS = ["erp_loja", "erp_app", "erp_worker", "erp_totem"];
const existe = async () => (await q("SELECT 1 FROM pg_proc WHERE proname = 'loja_conta_quitada_na_fatura'")).length === 1;
const pode = async (papel: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, ASSINATURA]))[0]!.ok;
/** As permissões de cada papel na tabela da conta paga, como a volta tem de deixar (exata). */
const retrato = async () =>
  q<{ papel: string; ler: boolean; inserir: boolean; mudar: boolean; apagar: boolean }>(
    `SELECT r.rolname AS papel, has_table_privilege(r.rolname, 'pedido_conta_evento', 'SELECT') AS ler,
       has_table_privilege(r.rolname, 'pedido_conta_evento', 'INSERT') AS inserir, has_table_privilege(r.rolname, 'pedido_conta_evento', 'UPDATE') AS mudar,
       has_table_privilege(r.rolname, 'pedido_conta_evento', 'DELETE') AS apagar
     FROM pg_roles r WHERE r.rolname = ANY($1::text[]) ORDER BY 1`,
    [PAPEIS],
  );

describe("migração 0175: a loja pública não marca a conta paga sozinha", () => {
  it("ida: a loja só lê a conta paga e só a função estreita grava a do resto zero; a volta é exata; ida de novo", { timeout: 120_000 }, async () => {
    // 0. Antes: como a implantação deixava (permissoesDaLoja da 0077 até a 0174): a loja lê e insere.
    expect(await existe()).toBe(false);
    await q("GRANT SELECT, INSERT ON pedido_conta_evento TO erp_loja");
    const antes = await retrato();
    expect(antes.find((r) => r.papel === "erp_loja")).toMatchObject({ ler: true, inserir: true });

    // 1. Ida: a loja não insere mais (a leitura fica); a função existe, só para a loja, com o caminho de busca fixo.
    await ida();
    expect(await existe()).toBe(true);
    const depois = await retrato();
    expect(depois.find((r) => r.papel === "erp_loja")).toMatchObject({ ler: true, inserir: false, mudar: false, apagar: false });
    // Os outros papéis não mudam (a gestão e o worker gravam a conta paga direto, pelo caixa e pelo provedor).
    expect(depois.filter((r) => r.papel !== "erp_loja")).toEqual(antes.filter((r) => r.papel !== "erp_loja"));
    expect(await pode("erp_loja")).toBe(true);
    for (const papel of ["erp_app", "erp_worker", "erp_totem", "public"]) expect(await pode(papel), papel).toBe(false);
    const f = (await q<{ definidor: boolean; config: string[] }>("SELECT prosecdef AS definidor, proconfig AS config FROM pg_proc WHERE proname = 'loja_conta_quitada_na_fatura'"))[0]!;
    expect(f).toEqual({ definidor: true, config: ["search_path=pg_catalog, public, pg_temp"] });
    // Pedido que não existe: recusado, nada gravado.
    await expect(q("SELECT loja_conta_quitada_na_fatura(2147483647)")).rejects.toThrow(/só marca a conta paga do pedido online pago inteiro na fatura da empresa/);

    // 2. Volta: as permissões exatamente como antes; a função sai.
    expect(await reverterUltima(URL, calado)).toBe("0175");
    expect(await existe()).toBe(false);
    expect(await retrato()).toEqual(antes);

    // 3. Ida de novo.
    await ida();
    expect(await existe()).toBe(true);
    expect((await retrato()).find((r) => r.papel === "erp_loja")).toMatchObject({ ler: true, inserir: false });
  });
});
