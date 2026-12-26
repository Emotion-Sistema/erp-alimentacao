/** Ajudas dos testes que chamam as rotas da gestão direto (sem servidor): a requisição e a entrada pela API. */
import { TOTP } from "otpauth";
import { expect } from "vitest";
import type { Banco } from "@erp/banco";
import { SENHA_DE_TESTE } from "@erp/dominio";
import { confirmarSegundo, entrarNaSessao, novoSegundoFator } from "../src/servidor/rotas";

export const BASE = "http://gestao.teste";

export function req(caminho: string, metodo: string, cookie?: string, corpo?: unknown) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

/**
 * Entra pela API como a pessoa faria, com o segundo fator quando o cargo pede, e devolve o cookie da sessão. Em teste, a mesma
 * pessoa entra várias vezes em 30 s: o segundo fator dela é zerado direto no banco (`db`) e configurado de novo.
 */
export async function entrarPelaApi(db: Banco, login: string, senha = SENHA_DE_TESTE): Promise<{ cookie: string; id: number }> {
  const e = await entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha }));
  expect(e.status, login).toBe(200);
  const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator === "pendente") {
    await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
    const { segredo } = (await (await novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}))).json()) as { segredo: string };
    const codigo = TOTP.generate({ secret: new TOTP({ secret: segredo }).secret });
    expect((await confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo }))).status, login).toBe(200);
  }
  return { cookie, id: corpo.id };
}
