/**
 * Somente sócio dá cargo de sócio (responsável, 18/12/2026; H11 da decisão 0069; tabela na decisão 0011).
 * Pela API, chamando as mesmas funções que o Next usa, contra o PostgreSQL de teste:
 * - administrador e gerente: 403 ao criar alguém com cargo de sócio, dar, tirar, readmitir com cargo de sócio ou desligar
 *   quem tem cargo de sócio; nada muda no banco e a recusa fica na auditoria;
 * - readmitir uma pessoa que era sócia, com outro cargo: a resposta genérica do CPF (409, sem nome), registrada;
 * - os sócios conseguem (o sócio gerente dá e tira o de sócio gerente; só o sócio investidor dá o de sócio investidor);
 * - os outros cargos continuam como antes (o administrador dá gerente, financeiro e administrador; o gerente dá caixa).
 */
import { randomUUID } from "node:crypto";
import { TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, type Banco } from "@erp/banco";
import { cpfFicticio, semear, SENHA_DE_TESTE } from "@erp/dominio";
import * as r from "../src/servidor/rotas";

const BASE = "http://gestao.teste";
let db: Banco;
let unidadeId: number;
const s = randomUUID().slice(0, 6);
let n = 0;

function req(caminho: string, metodo: string, cookie?: string, corpo?: unknown) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

/** Entra pela API (com o segundo fator, para quem exige). */
async function entrarComo(login: string): Promise<{ cookie: string; id: number }> {
  const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha: SENHA_DE_TESTE }));
  expect(e.status, login).toBe(200);
  const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator === "pendente") {
    await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
    const { segredo } = (await (await r.novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}))).json()) as { segredo: string };
    const ok = await r.confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo: TOTP.generate({ secret: new TOTP({ secret: segredo }).secret }) }));
    expect(ok.status).toBe(200);
  }
  return { cookie, id: corpo.id };
}

async function criar(cookie: string, cargo: string, extra: Record<string, unknown> = {}) {
  const login = `socio.${s}.${++n}`;
  const cpf = (extra.cpf as string | undefined) ?? cpfFicticio();
  const resp = await r.novoUsuario(req("/api/usuarios", "POST", cookie, { nome: `Pessoa Sócio ${s} ${n}`, login, senha: "uma-senha-longa-socio", cargo, unidadeId, ...extra, cpf }));
  return { resp, login, cpf };
}
const dar = (cookie: string, id: number, cargo: string) => r.darCargoAoUsuario(req(`/api/usuarios/${id}/cargos`, "POST", cookie, { cargo }), { id: String(id) });
const tirar = (cookie: string, id: number, cargo: string) => r.tirarCargoDoUsuario(req(`/api/usuarios/${id}/cargos`, "DELETE", cookie, { cargo }), { id: String(id) });
const desligar = (cookie: string, id: number) => r.desligar(req(`/api/usuarios/${id}/desligar`, "POST", cookie, {}), { id: String(id) });

async function cargosDe(id: number) {
  const l = await db.selectFrom("usuario_perfil").select("perfil_codigo").where("usuario_id", "=", id).where("removido_em", "is", null).execute();
  return l.map((x) => x.perfil_codigo).sort();
}
async function ultimoIdDaAuditoria() {
  return (await db.selectFrom("auditoria").select((eb) => eb.fn.max("id").as("max")).executeTakeFirstOrThrow()).max ?? "0";
}
/** As recusas de `usuarios.gerenciar` gravadas depois de `desde`, de quem age. */
async function recusasDesde(desde: string | number, quem: number) {
  const l = await db
    .selectFrom("auditoria")
    .select(["alvo_id", "detalhes"])
    .where("id", ">", String(desde))
    .where("usuario_id", "=", quem)
    .where("acao", "=", "usuarios.gerenciar")
    .where("resultado", "=", "recusado")
    .orderBy("id")
    .execute();
  return l.map((x) => ({ alvoId: x.alvo_id === null ? null : String(x.alvo_id), ...(x.detalhes as { operacao: string; motivo: string }) }));
}

let dono: { cookie: string; id: number };
let socio: { cookie: string; id: number };

beforeAll(async () => {
  db = criarBanco(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste", 5);
  r.usarBanco(() => db);
  ({ unidadeId } = await semear(db));
  dono = await entrarComo("dono");
  socio = await entrarComo("gerente.geral");
});
afterAll(() => db.destroy());

/** Uma pessoa ativa com o cargo de sócio gerente e o de atendente, dada pelo sócio investidor. */
async function socioGerenteQueTambemAtende() {
  const { resp } = await criar(dono.cookie, "atendente");
  expect(resp.status).toBe(201);
  const { id } = (await resp.json()) as { id: number };
  expect((await dar(dono.cookie, id, "gerente_geral")).status).toBe(200);
  expect(await cargosDe(id)).toEqual(["atendente", "gerente_geral"]);
  return id;
}

describe("somente sócio dá cargo de sócio (H11 da decisão 0069)", () => {
  for (const login of ["administrador", "gerente"]) {
    it(`${login}: 403 ao criar, dar, tirar, readmitir com cargo de sócio e desligar sócio; nada muda e a recusa fica na auditoria`, async () => {
      const quem = await entrarComo(login);
      const desde = await ultimoIdDaAuditoria();

      // Criar já com cargo de sócio.
      for (const cargo of ["gerente_geral", "dono"]) {
        const { resp, login: novo } = await criar(quem.cookie, cargo);
        expect(resp.status, `${login} cria ${cargo}`).toBe(403);
        expect(await db.selectFrom("usuario").select("id").where("login", "=", novo).executeTakeFirst()).toBeUndefined();
      }

      // Dar o cargo de sócio a quem já trabalha aqui.
      const { resp: rc } = await criar(dono.cookie, "caixa");
      const { id: caixa } = (await rc.json()) as { id: number };
      for (const cargo of ["gerente_geral", "dono"]) expect((await dar(quem.cookie, caixa, cargo)).status, `${login} dá ${cargo}`).toBe(403);
      expect(await cargosDe(caixa)).toEqual(["caixa"]);

      // Tirar o cargo de sócio, ou o outro cargo de quem é sócio, ou desligar: não alcança quem é sócio.
      const ss = await socioGerenteQueTambemAtende();
      expect((await tirar(quem.cookie, ss, "gerente_geral")).status, `${login} tira sócio gerente`).toBe(403);
      expect((await tirar(quem.cookie, ss, "atendente")).status, `${login} tira atendente de um sócio`).toBe(403);
      expect((await desligar(quem.cookie, ss)).status, `${login} desliga sócio`).toBe(403);
      expect(await cargosDe(ss)).toEqual(["atendente", "gerente_geral"]);
      expect((await db.selectFrom("usuario").select("ativo").where("id", "=", ss).executeTakeFirstOrThrow()).ativo).toBe(true);

      // Readmitir: pessoa desligada (era caixa) volta com cargo de sócio.
      const ex = await criar(dono.cookie, "caixa");
      const { id: exId } = (await ex.resp.json()) as { id: number };
      expect((await desligar(dono.cookie, exId)).status).toBe(200);
      const volta = await criar(quem.cookie, "gerente_geral", { cpf: ex.cpf, readmitir: true });
      expect(volta.resp.status, `${login} readmite com sócio gerente`).toBe(403);
      expect((await db.selectFrom("usuario").select("ativo").where("id", "=", exId).executeTakeFirstOrThrow()).ativo).toBe(false);

      const recusas = await recusasDesde(desde, quem.id);
      expect(recusas).toEqual([
        { alvoId: null, operacao: "criar", motivo: "cargo_gerente_geral" },
        { alvoId: null, operacao: "criar", motivo: "cargo_dono" },
        { alvoId: String(caixa), operacao: "dar_cargo", motivo: "cargo_acima" },
        { alvoId: String(caixa), operacao: "dar_cargo", motivo: "cargo_acima" },
        { alvoId: String(ss), operacao: "tirar_cargo", motivo: "cargo_acima" },
        { alvoId: String(ss), operacao: "tirar_cargo", motivo: "cargo_acima" },
        { alvoId: String(ss), operacao: "desligar", motivo: "cargo_acima" },
        { alvoId: null, operacao: "criar", motivo: "cargo_gerente_geral" },
      ]);
    });
  }

  it("readmitir quem era sócio, com outro cargo: o administrador recebe a resposta genérica do CPF (409, sem nome), registrada", async () => {
    const adm = await entrarComo("administrador");
    const { resp, cpf } = await criar(dono.cookie, "atendente");
    const { id } = (await resp.json()) as { id: number };
    expect((await dar(dono.cookie, id, "gerente_geral")).status).toBe(200);
    expect((await desligar(dono.cookie, id)).status).toBe(200);
    const desde = await ultimoIdDaAuditoria();
    const volta = await criar(adm.cookie, "atendente", { cpf, readmitir: true });
    expect(volta.resp.status).toBe(409);
    expect(await volta.resp.text()).not.toContain(`Pessoa Sócio ${s}`);
    expect((await db.selectFrom("usuario").select("ativo").where("id", "=", id).executeTakeFirstOrThrow()).ativo).toBe(false);
    expect(await recusasDesde(desde, adm.id)).toEqual([{ alvoId: null, operacao: "readmitir", motivo: "sem_alcance", cpf: "de_outra_pessoa" }]);
  });

  it("o sócio gerente cria, dá, tira e desliga com o cargo de sócio gerente; não dá o de sócio investidor", async () => {
    const novo = await criar(socio.cookie, "gerente_geral");
    expect(novo.resp.status).toBe(201);
    const { resp: rc } = await criar(socio.cookie, "caixa");
    const { id: caixa } = (await rc.json()) as { id: number };
    expect((await dar(socio.cookie, caixa, "gerente_geral")).status).toBe(200);
    expect(await cargosDe(caixa)).toEqual(["caixa", "gerente_geral"]);
    expect((await tirar(socio.cookie, caixa, "gerente_geral")).status).toBe(200);
    expect(await cargosDe(caixa)).toEqual(["caixa"]);
    expect((await dar(socio.cookie, caixa, "dono")).status).toBe(403); // decisão 0041: só o sócio investidor dá esse

    // Tira o outro cargo de uma sócia gerente e a desliga (alcança quem é sócio).
    const ss = await socioGerenteQueTambemAtende();
    expect((await tirar(socio.cookie, ss, "atendente")).status).toBe(200);
    expect((await desligar(socio.cookie, ss)).status).toBe(200);
  });

  it("o sócio gerente readmite quem era sócio; o sócio investidor dá e tira os dois cargos de sócio", async () => {
    const { resp, cpf } = await criar(dono.cookie, "gerente_geral");
    const { id, matricula } = (await resp.json()) as { id: number; matricula: number };
    expect((await desligar(socio.cookie, id)).status).toBe(200);
    const volta = await criar(socio.cookie, "gerente_geral", { cpf, readmitir: true });
    expect(volta.resp.status).toBe(201);
    expect((await volta.resp.json()) as { id: number; matricula: number; readmitida: boolean }).toMatchObject({ id, matricula, readmitida: true });

    const { resp: ra } = await criar(dono.cookie, "atendente");
    const { id: at } = (await ra.json()) as { id: number };
    for (const cargo of ["dono", "gerente_geral"]) expect((await dar(dono.cookie, at, cargo)).status, cargo).toBe(200);
    expect(await cargosDe(at)).toEqual(["atendente", "dono", "gerente_geral"]);
    for (const cargo of ["dono", "gerente_geral"]) expect((await tirar(dono.cookie, at, cargo)).status, cargo).toBe(200);
    expect(await cargosDe(at)).toEqual(["atendente"]);
  });

  it("os outros cargos continuam como antes: o administrador dá gerente, financeiro e administrador; o gerente dá caixa e não dá financeiro", async () => {
    const adm = await entrarComo("administrador");
    for (const cargo of ["gerente", "financeiro", "administrador", "contador", "supervisor"]) {
      const { resp } = await criar(adm.cookie, cargo);
      expect(resp.status, `administrador cria ${cargo}`).toBe(201);
    }
    const { resp } = await criar(adm.cookie, "atendente");
    const { id } = (await resp.json()) as { id: number };
    expect((await dar(adm.cookie, id, "gerente")).status).toBe(200);
    expect((await tirar(adm.cookie, id, "gerente")).status).toBe(200);
    expect((await desligar(adm.cookie, id)).status).toBe(200);

    const ger = await entrarComo("gerente");
    const { resp: rg } = await criar(ger.cookie, "atendente");
    expect(rg.status).toBe(201);
    const { id: at } = (await rg.json()) as { id: number };
    expect((await dar(ger.cookie, at, "caixa")).status).toBe(200);
    expect((await tirar(ger.cookie, at, "caixa")).status).toBe(200);
    expect((await dar(ger.cookie, at, "financeiro")).status).toBe(403);
    expect(await cargosDe(at)).toEqual(["atendente"]);
  });
});
