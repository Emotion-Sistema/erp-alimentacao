/**
 * Migração 0170 (o QR do "Acompanhe" na tela final do totem, decisão 0076, adendo do totem), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: a ida cria a função estreita, só o papel do totem executa (nem PUBLIC, nem a gestão, o worker ou a
 * loja); com um token que não é de totem nenhum, ela não devolve nada; a volta tira a função; ida de novo. As regras (cobrança paga
 * do próprio totem, o mesmo link da gestão, a validade) estão no teste do domínio (totem-acompanhe.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0170");

const ASSINATURA = "totem_acompanhe_link(text, integer, bytea, bytea)";
const existe = async () => (await q("SELECT 1 FROM pg_proc WHERE proname = 'totem_acompanhe_link'")).length === 1;
const pode = async (papel: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, ASSINATURA]))[0]!.ok;
const papelExiste = async (papel: string) => (await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length > 0;

describe("migração 0170: o QR do Acompanhe no totem", () => {
  it("ida e volta: a função nasce só para o papel do totem e sai na volta; ida de novo", { timeout: 120_000 }, async () => {
    expect(await existe()).toBe(false);
    await ida();
    expect(await existe()).toBe(true);
    if (await papelExiste("erp_totem")) expect(await pode("erp_totem")).toBe(true);
    for (const papel of ["erp_app", "erp_worker", "erp_loja"]) if (await papelExiste(papel)) expect(await pode(papel), papel).toBe(false);
    expect(await pode("public")).toBe(false);
    // Token de totem nenhum: nada (nem o pedido).
    expect(await q("SELECT * FROM totem_acompanhe_link(repeat('a', 64), 1, NULL, NULL)")).toEqual([]);
    expect(await reverterUltima(URL, calado)).toBe("0170");
    expect(await existe()).toBe(false);
    await ida();
    expect(await existe()).toBe(true);
  });
});
