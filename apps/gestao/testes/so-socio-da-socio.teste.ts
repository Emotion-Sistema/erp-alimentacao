/**
 * Cargo de sócio só o sócio investidor e o programador dão (responsável, 18/12/2026: "O sócio investidor e eu, programador,
 * podemos dar o cargo de sócio que quisermos. Os outros sócios não podem dar cargo de sócio, só cargos que não são de
 * sócio."; H11 da decisão 0069; tabela na decisão 0011). Pela API, chamando as mesmas funções que o Next usa, contra o
 * PostgreSQL de teste:
 * - sócio gerente, administrador e gerente: 403 ao criar alguém com cargo de sócio, dar, tirar, readmitir com cargo de
 *   sócio ou desligar quem tem cargo de sócio; nada muda no banco e a recusa fica na auditoria;
 * - readmitir uma pessoa que era sócia, com outro cargo: a resposta genérica do CPF (409, sem nome), registrada;
 * - o sócio investidor consegue tudo isso, com os dois cargos de sócio;
 * - os outros cargos continuam como antes (o sócio gerente e o administrador dão gerente, financeiro e administrador; o
 *   gerente dá caixa);
 * - o que vem junto (decisão 0011, seção 2): sócio gerente, administrador e gerente também não zeram o segundo fator de
 *   um sócio gerente, não definem o código dele e não veem nem mudam o CPF dele (403, nada muda, recusa na auditoria);
 *   o sócio investidor, sim;
 * - a H7 da decisão 0064 continua: o supervisor desbloqueia o código de um sócio gerente;
 * - o cargo Programador (18/12/2026): o programador cria, dá, tira, readmite e desliga com os cargos de sócio e o de
 *   programador; ninguém além do sócio investidor e do programador dá ou tira o cargo Programador (403, nada muda, recusa na
 *   auditoria); o programador não mexe nos próprios cargos nem se desliga; não zera o próprio segundo fator; o
 *   administrador não define o código nem vê o CPF de um programador (403); dois programadores mexem um no outro;
 * - as travas de segurança (decisão 0011, seção 2, H1 a H4, a confirmar): ninguém desliga nem tira o cargo do ÚLTIMO
 *   sócio investidor ativo, nem o programador; só outro sócio investidor desliga, tira cargo ou readmite quem é (ou, na
 *   volta, foi) sócio investidor; quem foi desligado ou perdeu o cargo no meio do pedido não age (dois programadores, ou
 *   dois sócios investidores, que se desligam ao mesmo tempo: só um sai). Cada recusa é 403, nada muda e fica na auditoria.
 */
import { randomUUID } from "node:crypto";
import { TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { CARGOS, cpfFicticio, semear, SENHA_DE_TESTE } from "@erp/dominio";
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
async function entrarComo(login: string, senha = SENHA_DE_TESTE): Promise<{ cookie: string; id: number }> {
  const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha }));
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

beforeAll(async () => {
  db = criarBanco(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste", 5);
  r.usarBanco(() => db);
  ({ unidadeId } = await semear(db));
  dono = await entrarComo("dono");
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

/** Quem não dá cargo de sócio (18/12/2026): o sócio gerente, o administrador e o gerente. */
const NAO_DAO_CARGO_DE_SOCIO = ["gerente.geral", "administrador", "gerente"];

describe("cargo de sócio: o sócio gerente, o administrador e o gerente não dão (18/12/2026)", () => {
  for (const login of NAO_DAO_CARGO_DE_SOCIO) {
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

  for (const login of NAO_DAO_CARGO_DE_SOCIO) {
    it(`readmitir quem era sócio, com outro cargo: ${login} recebe a resposta genérica do CPF (409, sem nome), registrada`, async () => {
      const quem = await entrarComo(login);
      const { resp, cpf } = await criar(dono.cookie, "atendente");
      const { id } = (await resp.json()) as { id: number };
      expect((await dar(dono.cookie, id, "gerente_geral")).status).toBe(200);
      expect((await desligar(dono.cookie, id)).status).toBe(200);
      const desde = await ultimoIdDaAuditoria();
      const volta = await criar(quem.cookie, "atendente", { cpf, readmitir: true });
      expect(volta.resp.status).toBe(409);
      expect(await volta.resp.text()).not.toContain(`Pessoa Sócio ${s}`);
      expect((await db.selectFrom("usuario").select("ativo").where("id", "=", id).executeTakeFirstOrThrow()).ativo).toBe(false);
      expect(await recusasDesde(desde, quem.id)).toEqual([{ alvoId: null, operacao: "readmitir", motivo: "sem_alcance", cpf: "de_outra_pessoa" }]);
    });
  }

  it("o sócio investidor cria, dá, tira e desliga com o cargo de sócio gerente; tira o outro cargo de um sócio gerente", async () => {
    const novo = await criar(dono.cookie, "gerente_geral");
    expect(novo.resp.status).toBe(201);
    const { resp: rc } = await criar(dono.cookie, "caixa");
    const { id: caixa } = (await rc.json()) as { id: number };
    expect((await dar(dono.cookie, caixa, "gerente_geral")).status).toBe(200);
    expect(await cargosDe(caixa)).toEqual(["caixa", "gerente_geral"]);
    expect((await tirar(dono.cookie, caixa, "gerente_geral")).status).toBe(200);
    expect(await cargosDe(caixa)).toEqual(["caixa"]);

    const ss = await socioGerenteQueTambemAtende();
    expect((await tirar(dono.cookie, ss, "atendente")).status).toBe(200);
    expect((await desligar(dono.cookie, ss)).status).toBe(200);
  });

  it("o sócio investidor readmite quem era sócio e dá e tira os dois cargos de sócio", async () => {
    const { resp, cpf } = await criar(dono.cookie, "gerente_geral");
    const { id, matricula } = (await resp.json()) as { id: number; matricula: number };
    expect((await desligar(dono.cookie, id)).status).toBe(200);
    const volta = await criar(dono.cookie, "gerente_geral", { cpf, readmitir: true });
    expect(volta.resp.status).toBe(201);
    expect((await volta.resp.json()) as { id: number; matricula: number; readmitida: boolean }).toMatchObject({ id, matricula, readmitida: true });

    const { resp: ra } = await criar(dono.cookie, "atendente");
    const { id: at } = (await ra.json()) as { id: number };
    for (const cargo of ["dono", "gerente_geral"]) expect((await dar(dono.cookie, at, cargo)).status, cargo).toBe(200);
    expect(await cargosDe(at)).toEqual(["atendente", "dono", "gerente_geral"]);
    for (const cargo of ["dono", "gerente_geral"]) expect((await tirar(dono.cookie, at, cargo)).status, cargo).toBe(200);
    expect(await cargosDe(at)).toEqual(["atendente"]);
  });

  it("os outros cargos continuam como antes: o sócio gerente e o administrador dão gerente, financeiro e administrador; o gerente dá caixa e não dá financeiro", async () => {
    for (const login of ["gerente.geral", "administrador"]) {
      const quem = await entrarComo(login);
      for (const cargo of ["gerente", "financeiro", "administrador", "contador", "supervisor"]) {
        const { resp } = await criar(quem.cookie, cargo);
        expect(resp.status, `${login} cria ${cargo}`).toBe(201);
      }
      const { resp } = await criar(quem.cookie, "atendente");
      const { id } = (await resp.json()) as { id: number };
      expect((await dar(quem.cookie, id, "gerente")).status, login).toBe(200);
      expect((await tirar(quem.cookie, id, "gerente")).status, login).toBe(200);
      expect((await desligar(quem.cookie, id)).status, login).toBe(200);
    }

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

/** Um sócio gerente novo, criado pelo sócio investidor, com CPF e com o segundo fator já configurado. */
async function socioGerenteNovo() {
  const { resp, cpf } = await criar(dono.cookie, "gerente_geral");
  expect(resp.status).toBe(201);
  const { id } = (await resp.json()) as { id: number };
  await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${id}`, totp_ultimo_passo: "1" }).where("id", "=", id).execute();
  return { id, cpf };
}
async function totpDe(id: number) {
  return (await db.selectFrom("usuario").select("totp_segredo").where("id", "=", id).executeTakeFirstOrThrow()).totp_segredo;
}
async function codigoDe(id: number) {
  return (await db.selectFrom("usuario").select(["codigo_hash", "codigo_bloqueado_em"]).where("id", "=", id).executeTakeFirstOrThrow());
}
/** As linhas de auditoria de `acao` gravadas depois de `desde`, de quem age. */
async function auditoriaDesde(desde: string | number, quem: number, acao: string) {
  const l = await db
    .selectFrom("auditoria")
    .select(["alvo_id", "resultado", "detalhes"])
    .where("id", ">", String(desde))
    .where("usuario_id", "=", quem)
    .where("acao", "=", acao)
    .orderBy("id")
    .execute();
  return l.map((x) => ({ alvoId: x.alvo_id === null ? null : String(x.alvo_id), resultado: x.resultado, ...((x.detalhes as Record<string, unknown> | null) ?? {}) }));
}
const zerarSegundoFator = (cookie: string, id: number) => r.reiniciarSegundoFatorDoUsuario(req(`/api/usuarios/${id}/reiniciar-segundo-fator`, "POST", cookie, {}), { id: String(id) });
const definirCodigoDe = (cookie: string, id: number, codigo: string) => r.codigoDoUsuario(req(`/api/usuarios/${id}/codigo`, "POST", cookie, { codigo }), { id: String(id) });
const verCpf = (cookie: string, id: number) => r.verCpfDoFuncionario(req(`/api/usuarios/${id}/cpf/ver`, "POST", cookie, {}), { id: String(id) });
const mudarCpf = (cookie: string, id: number, cpf: string) => r.definirCpfDoFuncionario(req(`/api/usuarios/${id}/cpf`, "POST", cookie, { cpf }), { id: String(id) });
const desbloquearCodigoDe = (cookie: string, id: number) => r.desbloquearCodigoDoUsuario(req(`/api/usuarios/${id}/desbloquear-codigo`, "POST", cookie, {}), { id: String(id) });

describe("o que só o sócio investidor faz com um sócio gerente (decisão 0011, seção 2)", () => {
  it("zerar o segundo fator (celular perdido): sócio gerente, administrador e gerente recebem 403 e nada muda; o sócio investidor zera", async () => {
    const alvo = await socioGerenteNovo();
    const antes = await totpDe(alvo.id);
    for (const login of NAO_DAO_CARGO_DE_SOCIO) {
      const quem = await entrarComo(login);
      const desde = await ultimoIdDaAuditoria();
      expect((await zerarSegundoFator(quem.cookie, alvo.id)).status, login).toBe(403);
      expect(await totpDe(alvo.id)).toBe(antes);
      expect(await auditoriaDesde(desde, quem.id, "segundo_fator.reiniciar")).toEqual([{ alvoId: String(alvo.id), resultado: "recusado" }]);
    }

    // Quem resolve: só o sócio investidor.
    expect((await zerarSegundoFator(dono.cookie, alvo.id)).status).toBe(200);
    expect(await totpDe(alvo.id)).toBeNull();

    // O administrador continua zerando o de quem ele alcança (outro administrador).
    const adm = await entrarComo("administrador");
    const { resp: ra } = await criar(dono.cookie, "administrador");
    const { id: outroAdm } = (await ra.json()) as { id: number };
    await db.updateTable("usuario").set({ totp_segredo: "segredo-de-teste-adm" }).where("id", "=", outroAdm).execute();
    expect((await zerarSegundoFator(adm.cookie, outroAdm)).status).toBe(200);
    expect(await totpDe(outroAdm)).toBeNull();
  });

  it("definir o código da cozinha: sócio gerente, administrador e gerente recebem 403 e nada muda; o sócio investidor define", async () => {
    const alvo = await socioGerenteNovo();
    for (const login of NAO_DAO_CARGO_DE_SOCIO) {
      const quem = await entrarComo(login);
      const desde = await ultimoIdDaAuditoria();
      expect((await definirCodigoDe(quem.cookie, alvo.id, "4827")).status, login).toBe(403);
      expect((await codigoDe(alvo.id)).codigo_hash).toBeNull();
      expect(await auditoriaDesde(desde, quem.id, "codigo.definir")).toEqual([{ alvoId: String(alvo.id), resultado: "recusado" }]);
    }

    expect((await definirCodigoDe(dono.cookie, alvo.id, "4827")).status).toBe(200);
    expect((await codigoDe(alvo.id)).codigo_hash).not.toBeNull();

    // O administrador continua definindo o de quem ele alcança (uma cozinheira).
    const adm = await entrarComo("administrador");
    const { resp: rc } = await criar(dono.cookie, "cozinheira");
    const { id: coz } = (await rc.json()) as { id: number };
    expect((await definirCodigoDe(adm.cookie, coz, "4827")).status).toBe(200);
  });

  it("ver e mudar o CPF: sócio gerente, administrador e gerente recebem 403, sem o número, e nada muda; o sócio investidor vê", async () => {
    const alvo = await socioGerenteNovo();
    for (const login of NAO_DAO_CARGO_DE_SOCIO) {
      const quem = await entrarComo(login);
      const desde = await ultimoIdDaAuditoria();
      const visto = await verCpf(quem.cookie, alvo.id);
      expect(visto.status, login).toBe(403);
      expect(await visto.text()).not.toContain(alvo.cpf.replace(/\D/g, "").slice(-4));
      expect((await mudarCpf(quem.cookie, alvo.id, cpfFicticio())).status, login).toBe(403);
      expect(await recusasDesde(desde, quem.id)).toEqual([
        { alvoId: String(alvo.id), operacao: "ver_cpf", motivo: "cargo_acima" },
        { alvoId: String(alvo.id), operacao: "cpf", motivo: "cargo_acima" },
      ]);
    }

    const peloSocio = await verCpf(dono.cookie, alvo.id);
    expect(peloSocio.status).toBe(200);
    const { cpf } = (await peloSocio.json()) as { cpf: string };
    expect(cpf.replace(/\D/g, "")).toBe(alvo.cpf.replace(/\D/g, "")); // o CPF não mudou com a recusa
  });
});

describe("H7 da decisão 0064 continua: o supervisor desbloqueia o código de qualquer pessoa da unidade", () => {
  it("o supervisor desbloqueia o código de um sócio gerente (sem comparar cargos)", async () => {
    const sup = await entrarComo("supervisor");
    const alvo = await socioGerenteNovo();
    await db.updateTable("usuario").set({ codigo_bloqueado_em: new Date(), codigo_erros: 3 }).where("id", "=", alvo.id).execute();
    const desde = await ultimoIdDaAuditoria();
    expect((await desbloquearCodigoDe(sup.cookie, alvo.id)).status).toBe(200);
    expect((await codigoDe(alvo.id)).codigo_bloqueado_em).toBeNull();
    expect(await auditoriaDesde(desde, sup.id, "codigos.desbloquear")).toEqual([{ alvoId: String(alvo.id), resultado: "permitido" }]);
  });
});

/** O login da semente de cada cargo (login = cargo, com "_" trocado por "."). */
const loginDo = (cargo: string) => cargo.replace("_", ".");

describe("cargo Programador (responsável, 18/12/2026; decisão 0011)", () => {
  it("o programador cria, dá, tira, readmite e desliga com os cargos de sócio e o de programador; tira o outro cargo de um sócio gerente", async () => {
    const prog = await entrarComo("programador");
    const desde = await ultimoIdDaAuditoria();
    for (const cargo of ["dono", "gerente_geral", "programador"]) {
      const novo = await criar(prog.cookie, cargo);
      expect(novo.resp.status, `programador cria ${cargo}`).toBe(201);
    }
    const { resp: rc } = await criar(prog.cookie, "caixa");
    expect(rc.status).toBe(201);
    const { id: caixa } = (await rc.json()) as { id: number };
    for (const cargo of ["gerente_geral", "programador"]) expect((await dar(prog.cookie, caixa, cargo)).status, `dá ${cargo}`).toBe(200);
    expect(await cargosDe(caixa)).toEqual(["caixa", "gerente_geral", "programador"]);
    for (const cargo of ["gerente_geral", "programador"]) expect((await tirar(prog.cookie, caixa, cargo)).status, `tira ${cargo}`).toBe(200);
    expect(await cargosDe(caixa)).toEqual(["caixa"]);
    // O cargo de sócio investidor ele DÁ; tirar, só outro sócio investidor (H2 da decisão 0011).
    expect((await dar(prog.cookie, caixa, "dono")).status).toBe(200);
    expect((await tirar(prog.cookie, caixa, "dono")).status).toBe(403);
    expect(await cargosDe(caixa)).toEqual(["caixa", "dono"]);
    expect((await tirar(dono.cookie, caixa, "dono")).status).toBe(200);
    expect(await cargosDe(caixa)).toEqual(["caixa"]);

    // Um sócio gerente que também atende: o programador tira o outro cargo e o desliga.
    const ss = await socioGerenteQueTambemAtende();
    expect((await tirar(prog.cookie, ss, "atendente")).status).toBe(200);
    expect((await desligar(prog.cookie, ss)).status).toBe(200);
    expect((await db.selectFrom("usuario").select("ativo").where("id", "=", ss).executeTakeFirstOrThrow()).ativo).toBe(false);

    // Readmite quem era sócio, com o cargo de sócio.
    const { resp: rs, cpf } = await criar(dono.cookie, "gerente_geral");
    const { id: exSocio } = (await rs.json()) as { id: number };
    expect((await desligar(prog.cookie, exSocio)).status).toBe(200);
    const volta = await criar(prog.cookie, "gerente_geral", { cpf, readmitir: true });
    expect(volta.resp.status).toBe(201);
    expect(await cargosDe(exSocio)).toEqual(["gerente_geral"]);

    // Só o "tirar o cargo de sócio investidor" foi recusado.
    expect(await recusasDesde(desde, prog.id)).toEqual([{ alvoId: String(caixa), operacao: "tirar_cargo", motivo: "socio_investidor" }]);
  });

  it("o programador zera o segundo fator, define o código e vê o CPF de um sócio gerente (ele alcança quem tem cargo de sócio)", async () => {
    const prog = await entrarComo("programador");
    const alvo = await socioGerenteNovo();
    expect((await zerarSegundoFator(prog.cookie, alvo.id)).status).toBe(200);
    expect(await totpDe(alvo.id)).toBeNull();
    expect((await definirCodigoDe(prog.cookie, alvo.id, "4827")).status).toBe(200);
    const visto = await verCpf(prog.cookie, alvo.id);
    expect(visto.status).toBe(200);
    expect(((await visto.json()) as { cpf: string }).cpf.replace(/\D/g, "")).toBe(alvo.cpf.replace(/\D/g, ""));
  });

  it("ninguém além do sócio investidor e do programador cria alguém com o cargo Programador ou o dá: 403, nada muda, recusa na auditoria", async () => {
    const { resp: rc } = await criar(dono.cookie, "caixa");
    const { id: caixa } = (await rc.json()) as { id: number };
    for (const cargo of CARGOS.filter((c) => c !== "dono" && c !== "programador")) {
      const quem = await entrarComo(loginDo(cargo));
      const desde = await ultimoIdDaAuditoria();
      const { resp, login: novo } = await criar(quem.cookie, "programador");
      expect(resp.status, `${cargo} cria programador`).toBe(403);
      expect(await db.selectFrom("usuario").select("id").where("login", "=", novo).executeTakeFirst()).toBeUndefined();
      expect((await dar(quem.cookie, caixa, "programador")).status, `${cargo} dá programador`).toBe(403);
      expect(await cargosDe(caixa)).toEqual(["caixa"]);
      // A recusa fica na auditoria: quem cuida de funcionários pelo cargo; os outros, pela falta da ação.
      const recusas = await db.selectFrom("auditoria").select("acao").where("id", ">", String(desde)).where("usuario_id", "=", quem.id).where("resultado", "=", "recusado").execute();
      expect(recusas.length, cargo).toBeGreaterThanOrEqual(2);
    }
    // O sócio investidor dá.
    expect((await dar(dono.cookie, caixa, "programador")).status).toBe(200);
    expect(await cargosDe(caixa)).toEqual(["caixa", "programador"]);
  });

  it("sócio gerente, administrador e gerente não tiram o cargo Programador nem desligam quem o tem (403, nada muda)", async () => {
    const { resp } = await criar(dono.cookie, "atendente");
    const { id } = (await resp.json()) as { id: number };
    expect((await dar(dono.cookie, id, "programador")).status).toBe(200);
    for (const login of NAO_DAO_CARGO_DE_SOCIO) {
      const quem = await entrarComo(login);
      const desde = await ultimoIdDaAuditoria();
      expect((await tirar(quem.cookie, id, "programador")).status, `${login} tira programador`).toBe(403);
      expect((await tirar(quem.cookie, id, "atendente")).status, `${login} tira atendente de um programador`).toBe(403);
      expect((await desligar(quem.cookie, id)).status, `${login} desliga programador`).toBe(403);
      expect((await zerarSegundoFator(quem.cookie, id)).status, `${login} zera o segundo fator do programador`).toBe(403);
      expect(await cargosDe(id)).toEqual(["atendente", "programador"]);
      expect(await recusasDesde(desde, quem.id)).toEqual([
        { alvoId: String(id), operacao: "tirar_cargo", motivo: "cargo_acima" },
        { alvoId: String(id), operacao: "tirar_cargo", motivo: "cargo_acima" },
        { alvoId: String(id), operacao: "desligar", motivo: "cargo_acima" },
      ]);
    }
    expect((await db.selectFrom("usuario").select("ativo").where("id", "=", id).executeTakeFirstOrThrow()).ativo).toBe(true);
    // O programador tira (de outra pessoa).
    const prog = await entrarComo("programador");
    expect((await tirar(prog.cookie, id, "programador")).status).toBe(200);
    expect(await cargosDe(id)).toEqual(["atendente"]);
  });

  it("o programador não mexe nos próprios cargos nem se desliga (a regra de sempre)", async () => {
    const prog = await entrarComo("programador");
    const desde = await ultimoIdDaAuditoria();
    expect((await dar(prog.cookie, prog.id, "dono")).status).toBe(403);
    expect((await dar(prog.cookie, prog.id, "caixa")).status).toBe(403);
    expect((await tirar(prog.cookie, prog.id, "programador")).status).toBe(403);
    expect((await desligar(prog.cookie, prog.id)).status).toBe(403);
    expect(await cargosDe(prog.id)).toEqual(["programador"]);
    expect((await db.selectFrom("usuario").select("ativo").where("id", "=", prog.id).executeTakeFirstOrThrow()).ativo).toBe(true);
    expect((await recusasDesde(desde, prog.id)).map((x) => x.motivo)).toEqual(["proprio_usuario", "proprio_usuario", "proprio_usuario", "proprio_usuario"]);
  });
});

/** Uma pessoa nova com `cargos` (o primeiro no cadastro, os outros dados depois), criada pelo sócio investidor. */
async function pessoaCom(...cargos: string[]) {
  const novo = await criar(dono.cookie, cargos[0]!);
  expect(novo.resp.status).toBe(201);
  const { id } = (await novo.resp.json()) as { id: number };
  for (const c of cargos.slice(1)) expect((await dar(dono.cookie, id, c)).status, c).toBe(200);
  return { id, login: novo.login, cpf: novo.cpf };
}
const ativo = async (id: number) => (await db.selectFrom("usuario").select("ativo").where("id", "=", id).executeTakeFirstOrThrow()).ativo;
const SENHA_DO_CADASTRO = "uma-senha-longa-socio";

describe("cargo Programador: o que faltava testar (revisão do PR 357)", () => {
  it("o programador não zera o próprio segundo fator: 403, nada muda, recusa na auditoria", async () => {
    const prog = await entrarComo("programador");
    const antes = await totpDe(prog.id);
    expect(antes).not.toBeNull();
    const desde = await ultimoIdDaAuditoria();
    expect((await zerarSegundoFator(prog.cookie, prog.id)).status).toBe(403);
    expect(await totpDe(prog.id)).toBe(antes);
    expect(await auditoriaDesde(desde, prog.id, "segundo_fator.reiniciar")).toEqual([{ alvoId: String(prog.id), resultado: "recusado" }]);
  });

  it("o administrador não define o código nem vê ou muda o CPF de um programador: 403, nada muda, recusa na auditoria", async () => {
    // Um programador que também é cozinheira (tem código de cozinha): a recusa é pelo cargo, não pela falta de código.
    const alvo = await pessoaCom("cozinheira", "programador");
    const adm = await entrarComo("administrador");
    const desde = await ultimoIdDaAuditoria();
    expect((await definirCodigoDe(adm.cookie, alvo.id, "4827")).status).toBe(403);
    expect((await codigoDe(alvo.id)).codigo_hash).toBeNull();
    const visto = await verCpf(adm.cookie, alvo.id);
    expect(visto.status).toBe(403);
    expect(await visto.text()).not.toContain(alvo.cpf.replace(/\D/g, "").slice(-4));
    expect((await mudarCpf(adm.cookie, alvo.id, cpfFicticio())).status).toBe(403);
    expect(await auditoriaDesde(desde, adm.id, "codigo.definir")).toEqual([{ alvoId: String(alvo.id), resultado: "recusado" }]);
    expect(await recusasDesde(desde, adm.id)).toEqual([
      { alvoId: String(alvo.id), operacao: "ver_cpf", motivo: "cargo_acima" },
      { alvoId: String(alvo.id), operacao: "cpf", motivo: "cargo_acima" },
    ]);
    // O CPF continua o mesmo (o sócio investidor confere).
    const peloSocio = await verCpf(dono.cookie, alvo.id);
    expect(((await peloSocio.json()) as { cpf: string }).cpf.replace(/\D/g, "")).toBe(alvo.cpf.replace(/\D/g, ""));
  });

  it("dois programadores entre si: um zera o segundo fator, vê o CPF, tira o cargo, desliga e readmite o outro", async () => {
    const p1 = await pessoaCom("programador");
    const p2 = await pessoaCom("atendente", "programador");
    const um = await entrarComo(p1.login, SENHA_DO_CADASTRO);
    await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${p2.id}` }).where("id", "=", p2.id).execute();
    const desde = await ultimoIdDaAuditoria();
    expect((await zerarSegundoFator(um.cookie, p2.id)).status).toBe(200);
    expect(await totpDe(p2.id)).toBeNull();
    expect((await verCpf(um.cookie, p2.id)).status).toBe(200);
    expect((await tirar(um.cookie, p2.id, "programador")).status).toBe(200);
    expect(await cargosDe(p2.id)).toEqual(["atendente"]);
    expect((await dar(um.cookie, p2.id, "programador")).status).toBe(200);
    expect((await desligar(um.cookie, p2.id)).status).toBe(200);
    expect(await ativo(p2.id)).toBe(false);
    const volta = await criar(um.cookie, "programador", { cpf: p2.cpf, readmitir: true });
    expect(volta.resp.status).toBe(201);
    expect(await cargosDe(p2.id)).toEqual(["programador"]);
    expect(await recusasDesde(desde, um.id)).toEqual([]);
  });
});

describe("travas de segurança do sócio investidor (decisão 0011, seção 2, H1 a H4)", () => {
  it("H2: o programador não desliga, não tira cargo nem readmite quem é ou foi sócio investidor; o sócio investidor sim", async () => {
    const prog = await entrarComo("programador");
    // Um sócio investidor que também atende (o sócio investidor da semente continua ativo: não é o último).
    const x = await pessoaCom("atendente", "dono");
    // Um ex-sócio investidor desligado com o cargo; e um que deixou de ser sócio investidor e foi desligado como caixa.
    const y = await pessoaCom("caixa", "dono");
    expect((await desligar(dono.cookie, y.id)).status).toBe(200);
    const z = await pessoaCom("caixa", "dono");
    expect((await tirar(dono.cookie, z.id, "dono")).status).toBe(200);
    expect((await desligar(dono.cookie, z.id)).status).toBe(200);
    const loginDe = async (id: number) => (await db.selectFrom("usuario").select("login").where("id", "=", id).executeTakeFirstOrThrow()).login;
    const [loginY, loginZ] = [await loginDe(y.id), await loginDe(z.id)];

    const desde = await ultimoIdDaAuditoria();
    expect((await desligar(prog.cookie, x.id)).status).toBe(403);
    expect((await tirar(prog.cookie, x.id, "dono")).status).toBe(403);
    expect((await tirar(prog.cookie, x.id, "atendente")).status).toBe(403);
    expect(await cargosDe(x.id)).toEqual(["atendente", "dono"]);
    expect(await ativo(x.id)).toBe(true);
    // A volta (e o aviso antes dela, que mostraria o nome): recusadas, com usuário e senha dele.
    for (const ex of [y, z]) {
      const aviso = await criar(prog.cookie, "caixa", { cpf: ex.cpf });
      expect(aviso.resp.status).toBe(403);
      const volta = await criar(prog.cookie, "caixa", { cpf: ex.cpf, readmitir: true });
      expect(volta.resp.status).toBe(403);
      expect(await ativo(ex.id)).toBe(false);
    }
    expect([await loginDe(y.id), await loginDe(z.id)]).toEqual([loginY, loginZ]);
    expect(await recusasDesde(desde, prog.id)).toEqual([
      { alvoId: String(x.id), operacao: "desligar", motivo: "socio_investidor" },
      { alvoId: String(x.id), operacao: "tirar_cargo", motivo: "socio_investidor" },
      { alvoId: String(x.id), operacao: "tirar_cargo", motivo: "socio_investidor" },
      { alvoId: String(y.id), operacao: "criar", motivo: "socio_investidor" },
      { alvoId: String(y.id), operacao: "readmitir", motivo: "socio_investidor" },
      { alvoId: String(z.id), operacao: "criar", motivo: "socio_investidor" },
      { alvoId: String(z.id), operacao: "readmitir", motivo: "socio_investidor" },
    ]);

    // O programador continua mexendo no sócio gerente e dando o cargo de sócio investidor (o teste acima).
    const ss = await pessoaCom("atendente", "gerente_geral");
    expect((await desligar(prog.cookie, ss.id)).status).toBe(200);

    // Outro sócio investidor faz tudo isso.
    expect((await tirar(dono.cookie, x.id, "atendente")).status).toBe(200);
    expect((await desligar(dono.cookie, x.id)).status).toBe(200);
    const volta = await criar(dono.cookie, "caixa", { cpf: z.cpf, readmitir: true });
    expect(volta.resp.status).toBe(201);
    expect(await cargosDe(z.id)).toEqual(["caixa"]);
  });

  it("H1: ninguém desliga nem tira o cargo do ÚLTIMO sócio investidor ativo da empresa, nem o programador", async () => {
    const x = await pessoaCom("atendente", "dono");
    // Só para o teste: os outros sócios investidores ativos (o da semente e os criados por outros testes) ficam inativos
    // e voltam no fim. Assim x é o último.
    const outros = (
      await sql<{ id: number }>`
        SELECT DISTINCT u.id FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
        WHERE u.ativo AND p.perfil_codigo = 'dono' AND p.removido_em IS NULL AND u.id <> ${x.id}`.execute(db)
    ).rows.map((l) => l.id);
    const prog = await entrarComo("programador");
    try {
      await db.updateTable("usuario").set({ ativo: false, desligado_em: new Date() }).where("id", "in", outros).execute();
      const desde = await ultimoIdDaAuditoria();
      expect((await desligar(prog.cookie, x.id)).status).toBe(403);
      expect((await tirar(prog.cookie, x.id, "dono")).status).toBe(403);
      expect(await cargosDe(x.id)).toEqual(["atendente", "dono"]);
      expect(await ativo(x.id)).toBe(true);
      expect(await recusasDesde(desde, prog.id)).toEqual([
        { alvoId: String(x.id), operacao: "desligar", motivo: "ultimo_socio_investidor" },
        { alvoId: String(x.id), operacao: "tirar_cargo", motivo: "ultimo_socio_investidor" },
      ]);
    } finally {
      await db.updateTable("usuario").set({ ativo: true, desligado_em: null }).where("id", "in", outros).execute();
    }
  });

  /**
   * Os dois pedidos chegam juntos: a trava das mudanças de cargo fica presa por uma conexão do teste; o pedido `a` chega e
   * espera por ela, depois o `b` chega e espera atrás dele. Solta a trava, o `a` passa primeiro (a fila do PostgreSQL é por
   * ordem de chegada) e o `b` vem depois, já vendo o que o `a` fez.
   */
  async function aoMesmoTempo(a: () => Promise<Response>, b: () => Promise<Response>) {
    return db.connection().execute(async (c) => {
      const esperando = async (quantos: number) => {
        for (let i = 0; i < 200; i++) {
          const n = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`.execute(c)).rows[0]!.n;
          if (n >= quantos) return;
          await new Promise((ok) => setTimeout(ok, 25));
        }
        throw new Error(`${quantos} pedido(s) deviam estar esperando a trava das mudanças de cargo`);
      };
      await sql`SELECT pg_advisory_lock(hashtext('usuarios:mudancas_de_cargo'))`.execute(c);
      const pedidos: Promise<Response>[] = [];
      try {
        pedidos.push(a());
        await esperando(1);
        pedidos.push(b());
        await esperando(2);
      } finally {
        await sql`SELECT pg_advisory_unlock(hashtext('usuarios:mudancas_de_cargo'))`.execute(c);
      }
      return Promise.all(pedidos);
    });
  }

  for (const cargo of ["programador", "dono"] as const) {
    it(`H3 e H4: dois ${cargo === "dono" ? "sócios investidores" : "programadores"} que se desligam ao mesmo tempo: só um sai; o outro é recusado e fica na auditoria`, async () => {
      const a = await pessoaCom(cargo);
      const b = await pessoaCom(cargo);
      const ea = await entrarComo(a.login, SENHA_DO_CADASTRO);
      const eb = await entrarComo(b.login, SENHA_DO_CADASTRO);
      const desde = await ultimoIdDaAuditoria();
      const [ra, rb] = await aoMesmoTempo(
        () => desligar(ea.cookie, b.id),
        () => desligar(eb.cookie, a.id),
      );
      // O `a` chegou primeiro e desligou o `b`; o `b`, já desligado, é recusado.
      expect([ra!.status, rb!.status]).toEqual([200, 403]);
      expect(await ativo(a.id)).toBe(true);
      expect(await ativo(b.id)).toBe(false);
      expect(await recusasDesde(desde, b.id)).toEqual([{ alvoId: String(a.id), operacao: "desligar", motivo: "quem_age_saiu" }]);
      expect(await recusasDesde(desde, a.id)).toEqual([]);
    });
  }

  it("H3: quem perdeu, no meio do pedido, o cargo com que age também não age (o programador que perde o cargo ao dar um cargo)", async () => {
    const a = await pessoaCom("atendente", "programador");
    const ea = await entrarComo(a.login, SENHA_DO_CADASTRO);
    // Age como programador (entra com o primeiro cargo da lista, o de atendente, e troca).
    expect((await r.trocarCargo(req("/api/eu/cargo", "POST", ea.cookie, { cargo: "programador" }))).status).toBe(200);
    const caixa = await pessoaCom("caixa");
    const desde = await ultimoIdDaAuditoria();
    // O sócio investidor tira o cargo de programador; o "dar" do programador chega logo depois e espera atrás.
    const [rTirar, rDar] = await aoMesmoTempo(
      () => tirar(dono.cookie, a.id, "programador"),
      () => dar(ea.cookie, caixa.id, "gerente_geral"),
    );
    expect([rTirar!.status, rDar!.status]).toEqual([200, 403]);
    expect(await cargosDe(a.id)).toEqual(["atendente"]);
    expect(await cargosDe(caixa.id)).toEqual(["caixa"]);
    expect(await recusasDesde(desde, a.id)).toEqual([{ alvoId: String(caixa.id), operacao: "dar_cargo", motivo: "quem_age_saiu" }]);
  });

  it("H3: o programador desligado no meio do pedido não cria ninguém (nem com o cargo de sócio investidor)", async () => {
    const a = await pessoaCom("programador");
    const ea = await entrarComo(a.login, SENHA_DO_CADASTRO);
    const desde = await ultimoIdDaAuditoria();
    let loginNovo = "";
    const [rDesligar, rCriar] = await aoMesmoTempo(
      () => desligar(dono.cookie, a.id),
      async () => {
        const novo = await criar(ea.cookie, "dono");
        loginNovo = novo.login;
        return novo.resp;
      },
    );
    expect([rDesligar!.status, rCriar!.status]).toEqual([200, 403]);
    expect(await db.selectFrom("usuario").select("id").where("login", "=", loginNovo).executeTakeFirst()).toBeUndefined();
    expect(await recusasDesde(desde, a.id)).toEqual([{ alvoId: null, operacao: "criar", motivo: "quem_age_saiu" }]);
  });
});
