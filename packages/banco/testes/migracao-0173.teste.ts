/**
 * Migração 0173 (o aviso "Senha 047 pronta" pelo Acompanhe; plano da senha, PR 10), com o executor de verdade, num banco só deste
 * arquivo, apagado no fim: a ida cria as duas tabelas e as duas funções estreitas, só a loja executa (nem PUBLIC, nem a gestão,
 * nem o worker); a gestão não lê as tabelas; o worker lê e muda, mas não cria inscrição; com um link que não existe, ligar diz
 * "não encontrado" e parar diz falso; a volta tira tudo; com uma inscrição gravada, a volta é recusada (RC-17); ida de novo.
 * As regras (o envio, a idempotência, o fim) estão no teste do domínio (acompanhe-avisos.teste.ts). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida } = bancoDaMigracao("0173");

const FUNCOES = ["acompanhe_aviso_ligar(bytea, text, text, text, bytea)", "acompanhe_aviso_parar(bytea, bytea)"];
const existe = async () => (await q("SELECT 1 FROM pg_class WHERE relname IN ('acompanhe_aviso_inscricao', 'acompanhe_aviso_envio')")).length === 2;
const pode = async (papel: string, f: string) => (await q<{ ok: boolean }>("SELECT has_function_privilege($1, $2, 'EXECUTE') AS ok", [papel, f]))[0]!.ok;
const tabela = async (papel: string, t: string, p: string) => (await q<{ ok: boolean }>("SELECT has_table_privilege($1, $2, $3) AS ok", [papel, t, p]))[0]!.ok;
const papelExiste = async (papel: string) => (await q("SELECT 1 FROM pg_roles WHERE rolname = $1", [papel])).length > 0;

describe("migração 0173: o aviso da senha pelo Acompanhe", () => {
  it("ida e volta: as tabelas e as funções nascem só para a loja; a volta é recusada com inscrição gravada; ida de novo", { timeout: 120_000 }, async () => {
    expect(await existe()).toBe(false);
    await ida();
    expect(await existe()).toBe(true);
    for (const f of FUNCOES) {
      if (await papelExiste("erp_loja")) expect(await pode("erp_loja", f), f).toBe(true);
      for (const papel of ["erp_app", "erp_worker"]) if (await papelExiste(papel)) expect(await pode(papel, f), `${papel} ${f}`).toBe(false);
      expect(await pode("public", f), f).toBe(false);
    }
    if (await papelExiste("erp_app"))
      for (const t of ["acompanhe_aviso_inscricao", "acompanhe_aviso_envio"]) expect(await tabela("erp_app", t, "SELECT"), t).toBe(false);
    if (await papelExiste("erp_worker")) {
      expect(await tabela("erp_worker", "acompanhe_aviso_inscricao", "INSERT")).toBe(false);
      expect(await tabela("erp_worker", "acompanhe_aviso_inscricao", "UPDATE")).toBe(true);
      expect(await tabela("erp_worker", "acompanhe_aviso_envio", "INSERT")).toBe(true);
    }
    // Um link que não existe: nada.
    expect(await q("SELECT * FROM acompanhe_aviso_ligar(sha256('x'), 'https://fcm.googleapis.com/x', 'a', 'b', sha256('y'))")).toEqual([{ ref: null, resultado: "nao_encontrado" }]);
    expect(await q("SELECT acompanhe_aviso_parar(sha256('x'), sha256('y')) AS ok")).toEqual([{ ok: false }]);
    expect(await reverterUltima(URL, calado)).toBe("0173");
    expect(await existe()).toBe(false);
    await ida();
    // Com uma inscrição gravada (por fora dos gatilhos, só neste banco), a volta é recusada.
    await q(`DO $$ BEGIN SET LOCAL session_replication_role = replica;
      INSERT INTO acompanhe_aviso_inscricao (pedido_id, endpoint, p256dh, auth, endpoint_resumo) VALUES (1, 'e', 'p', 'a', sha256('r'));
    END $$`);
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/0173 recusada/);
    expect(await existe()).toBe(true);
  });
});
