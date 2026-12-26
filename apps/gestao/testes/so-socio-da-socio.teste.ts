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
 *   sócio investidor ativo, nem o programador; só outro sócio investidor (fora da quarentena) ou o programador (fora da H2
 *   desde 19/12/2026: "Programador mexe em tudo!") desliga, tira cargo ou readmite quem é (ou, na volta, foi) sócio
 *   investidor; as recusas desde então são provocadas pela conta em quarentena (`contaEmQuarentena`); quem foi desligado ou perdeu o cargo no meio do pedido não age (dois programadores, ou
 *   dois sócios investidores, que se desligam ao mesmo tempo: só um sai). Cada recusa é 403, nada muda e fica na auditoria.
 * - H5 e a 2ª rodada da revisão: a conta "fantoche" (aviso imediato no sino de todos os sócios investidores e quarentena
 *   de 24 h, configurável), a sessão encerrada no meio do pedido, a resposta genérica na volta de quem foi sócio, H2 no
 *   dar cargo e H1 com o sócio investidor de outra unidade.
 * - 3ª e 4ª rodadas: zerar o segundo fator e o código do tablet seguem H2; os avisos de recusa agrupados (só no aviso
 *   ainda não visto, por autor, tipo e pessoa mexida), com o contador no sino, na central e no painel Hoje; o login de
 *   sócio investidor ou programador bloqueado por senhas erradas avisa os sócios; zerar pelo terminal do servidor.
 */
import { randomUUID } from "node:crypto";
import { TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  atorDaSessao,
  avisarBloqueioDoLogin,
  CARGOS,
  cpfFicticio,
  darCargo,
  horasDaQuarentenaDoSocio,
  painelDeHoje,
  reiniciarSegundoFator,
  semear,
  SENHA_DE_TESTE,
  zerarSegundoFatorPeloServidor,
  type Ator,
} from "@erp/dominio";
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
  db = criarBanco(urlDoBancoDeTeste(), 5);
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
    // O cargo de sócio investidor ele dá e tira (fora da H2 desde 19/12/2026: "Programador mexe em tudo!").
    expect((await dar(prog.cookie, caixa, "dono")).status).toBe(200);
    expect(await cargosDe(caixa)).toEqual(["caixa", "dono"]);
    expect((await tirar(prog.cookie, caixa, "dono")).status).toBe(200);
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

    // Nada foi recusado.
    expect(await recusasDesde(desde, prog.id)).toEqual([]);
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
/**
 * Simula, no banco, que o cargo de sócio investidor da pessoa foi dado há `horas` horas (H5 da decisão 0011: a quarentena
 * conta da hora em que o cargo foi dado, `usuario_perfil.criado_em`). Só para o teste.
 */
async function cargoDeSocioHa(id: number, horas: number) {
  await sql`UPDATE usuario_perfil SET criado_em = now() - make_interval(hours => ${horas}::int) WHERE usuario_id = ${id} AND perfil_codigo = 'dono' AND removido_em IS NULL`.execute(db);
}
/**
 * Uma conta de sócio investidor AINDA na quarentena de 24 h (H5 da decisão 0011), já com a sessão aberta: criada pelo
 * sócio investidor da semente (todo cargo dado pelo sistema começa a quarentena). Desde 19/12/2026 o programador está fora
 * da H2 e passa; é esta conta que os testes usam para provocar as recusas (e os avisos de recusa agrupados).
 */
async function contaEmQuarentena(): Promise<{ cookie: string; id: number }> {
  const f = await pessoaCom("dono");
  return entrarComo(f.login, SENHA_DO_CADASTRO);
}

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
    // p1 já passou da quarentena do Programador (H7): em quarentena, não mexeria em outro Programador.
    await cargoHa(p1.id, "programador", 25);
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
  it("H2 (19/12/2026): o programador desliga, tira cargo e readmite quem é ou foi sócio investidor, sem quarentena e com aviso; a conta em quarentena não", async () => {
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

    // A conta em quarentena (sócio investidor de menos de 24 h) continua recusada em tudo isso.
    const f = await contaEmQuarentena();
    const desdeF = await ultimoIdDaAuditoria();
    expect((await desligar(f.cookie, x.id)).status).toBe(403);
    expect((await tirar(f.cookie, x.id, "atendente")).status).toBe(403);
    expect((await criar(f.cookie, "caixa", { cpf: y.cpf, readmitir: true })).resp.status).toBe(403);
    expect(await recusasDesde(desdeF, f.id)).toEqual([
      { alvoId: String(x.id), operacao: "desligar", motivo: "socio_investidor_em_quarentena" },
      { alvoId: String(x.id), operacao: "tirar_cargo", motivo: "socio_investidor_em_quarentena" },
      { alvoId: String(y.id), operacao: "readmitir", motivo: "socio_investidor_em_quarentena" },
    ]);
    expect([await ativo(x.id), await ativo(y.id), await loginDe(y.id)]).toEqual([true, false, loginY]);

    // O programador faz tudo, sem quarentena, e cada mudança avisa os sócios investidores e a pessoa mexida.
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    expect((await tirar(prog.cookie, x.id, "atendente")).status).toBe(200);
    expect(await cargosDe(x.id)).toEqual(["dono"]);
    expect((await dar(prog.cookie, x.id, "atendente")).status).toBe(200);
    expect((await tirar(prog.cookie, x.id, "dono")).status).toBe(200);
    expect(await cargosDe(x.id)).toEqual(["atendente"]);
    expect((await dar(prog.cookie, x.id, "dono")).status).toBe(200);
    expect((await desligar(prog.cookie, x.id)).status).toBe(200);
    expect(await ativo(x.id)).toBe(false);
    // A volta (o aviso "já trabalhou aqui" e a readmissão) de quem é ou foi sócio investidor.
    for (const ex of [y, z]) {
      const aviso = await criar(prog.cookie, "caixa", { cpf: ex.cpf });
      expect(aviso.resp.status).toBe(409);
      expect(((await aviso.resp.json()) as { mensagem: string }).mensagem).toContain("Esta pessoa já trabalhou aqui");
      const volta = await criar(prog.cookie, "caixa", { cpf: ex.cpf, readmitir: true });
      expect(volta.resp.status).toBe(201);
      expect(await ativo(ex.id)).toBe(true);
      expect(await cargosDe(ex.id)).toEqual(["caixa"]);
    }
    expect([await loginDe(y.id), await loginDe(z.id)]).not.toEqual([loginY, loginZ]);
    expect(await recusasDesde(desde, prog.id)).toEqual([]);
    // Cada mudança feita tem o seu aviso, sem agrupar, para o sócio investidor da semente e para quem foi mexido.
    expect(resumo(await avisosDoSocioDesde(desdeAviso, dono.id))).toEqual([
      ["tirar_cargo", false, prog.id, x.id],
      ["dar_cargo", false, prog.id, x.id],
      ["tirar_cargo", false, prog.id, x.id],
      ["dar_cargo", false, prog.id, x.id],
      ["desligar", false, prog.id, x.id],
      ["readmitir", false, prog.id, y.id],
      ["readmitir", false, prog.id, z.id],
    ]);
    expect(resumo(await avisosDoSocioDesde(desdeAviso, z.id))).toEqual([["readmitir", false, prog.id, z.id]]);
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

  for (const cargo of ["programador", "dono"] as const) {
    it(`H3 e H4: dois ${cargo === "dono" ? "sócios investidores" : "programadores"} que se desligam ao mesmo tempo: só um sai; o outro é recusado e fica na auditoria`, async () => {
      const a = await pessoaCom(cargo);
      const b = await pessoaCom(cargo);
      // Os dois já passaram da quarentena (H5 e H7): só aqui se mede a corrida.
      for (const p of [a, b]) await cargoHa(p.id, cargo, 25);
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

/**
 * Os dois pedidos chegam juntos: a trava das mudanças de cargo fica presa por uma conexão do teste; o pedido `a` chega e
 * espera por ela, depois o `b` chega e espera atrás dele. Solta a trava, o `a` passa primeiro (a fila do PostgreSQL é por
 * ordem de chegada) e o `b` vem depois, já vendo o que o `a` fez.
 */
/**
 * Quantos pedidos esperam a trava `chave` (pg_advisory_lock(hashtext(chave))) NESTE banco. O pg_locks é do servidor inteiro:
 * contar todas as travas "advisory" que esperam incluía as de outros bancos de teste rodando ao mesmo tempo (outras sessões,
 * outros arquivos), e o teste achava que o 1º pedido já esperava quando era um estranho; o 2º passava na frente e a ordem
 * de chegada, que é o que o teste confere, se invertia. Por isso o banco e a chave (a chave de um bigint fica em
 * classid/objid, com objsubid = 1).
 */
async function esperandoNaTrava(c: Banco, chave: string): Promise<number> {
  return (
    await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
      AND objsubid = 1 AND objid = (hashtext(${chave})::bigint & 4294967295)::oid
      AND classid = ((hashtext(${chave})::bigint >> 32) & 4294967295)::oid`.execute(c)
  ).rows[0]!.n;
}
const TRAVA = "usuarios:mudancas_de_cargo";

async function aoMesmoTempo(a: () => Promise<Response>, b: () => Promise<Response>) {
  return db.connection().execute(async (c) => {
    const esperando = async (quantos: number) => {
      for (let i = 0; i < 200; i++) {
        const n = await esperandoNaTrava(c, TRAVA);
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

// ---------------------------------------------------------------- H5 e os ajustes da 2ª rodada da revisão do PR 357

const TIPO_DO_AVISO = "usuarios.socio_investidor";
async function ultimoIdDoAviso() {
  return (await sql<{ max: string | null }>`SELECT max(id)::text AS max FROM aviso`.execute(db)).rows[0]!.max ?? "0";
}
type AvisoDoSocio = { texto: string; operacao: string; alvoId: number; autorId: number; recusada: boolean; cargo: string | null; prioridade: string };
/** Os avisos de sócio investidor (H5) gravados depois de `desde` para a pessoa, na ordem. */
async function avisosDoSocioDesde(desde: string, para: number): Promise<AvisoDoSocio[]> {
  const l = await sql<{ texto: string; dados: Omit<AvisoDoSocio, "texto" | "prioridade">; prioridade: string }>`
    SELECT texto, dados, prioridade FROM aviso WHERE id > ${desde}::bigint AND para_usuario_id = ${para} AND tipo = ${TIPO_DO_AVISO} ORDER BY id`.execute(db);
  return l.rows.map((x) => ({ texto: x.texto, prioridade: x.prioridade, ...x.dados }));
}
const resumo = (l: AvisoDoSocio[]) => l.map((a) => [a.operacao, a.recusada, a.autorId, a.alvoId]);

/** Só para o teste: os sócios investidores ativos que não estão em `manter` ficam inativos e voltam no fim. */
async function comSoEstesSocios<T>(manter: number[], fn: () => Promise<T>): Promise<T> {
  const outros = (
    await sql<{ id: number }>`
      SELECT DISTINCT u.id FROM usuario u JOIN usuario_perfil p ON p.usuario_id = u.id
      WHERE u.ativo AND p.perfil_codigo = 'dono' AND p.removido_em IS NULL AND NOT (u.id = ANY(${manter}::int[]))`.execute(db)
  ).rows.map((l) => l.id);
  try {
    if (outros.length) await db.updateTable("usuario").set({ ativo: false, desligado_em: new Date() }).where("id", "in", outros).execute();
    return await fn();
  } finally {
    if (outros.length) await db.updateTable("usuario").set({ ativo: true, desligado_em: null }).where("id", "in", outros).execute();
  }
}

/** Segura a trava das mudanças de cargo até `pedido` estar esperando por ela; faz `noMeio` e solta. */
async function comPedidoEsperando(pedido: () => Promise<Response>, noMeio: () => Promise<void>): Promise<Response> {
  return db.connection().execute(async (c) => {
    await sql`SELECT pg_advisory_lock(hashtext('usuarios:mudancas_de_cargo'))`.execute(c);
    let p: Promise<Response> | undefined;
    try {
      p = pedido();
      for (let i = 0; ; i++) {
        const n = await esperandoNaTrava(c, TRAVA);
        if (n >= 1) break;
        if (i > 200) throw new Error("o pedido devia estar esperando a trava das mudanças de cargo");
        await new Promise((ok) => setTimeout(ok, 25));
      }
      await noMeio();
    } finally {
      await sql`SELECT pg_advisory_unlock(hashtext('usuarios:mudancas_de_cargo'))`.execute(c);
    }
    return p;
  });
}

describe("H5: aviso e quarentena do sócio investidor (decisão 0011, revisão do PR 357)", () => {
  it("a conta fantoche: o programador cria um sócio investidor e entra com ele; na quarentena ele não desliga, não dá cargo nem readmite; o sócio investidor de verdade é avisado na hora; passadas as 24 h, passa", async () => {
    // O sócio investidor "de verdade", com o cargo há 30 dias; e um ex-sócio investidor desligado, para a volta.
    const real = await pessoaCom("dono");
    await cargoDeSocioHa(real.id, 24 * 30);
    const ex = await pessoaCom("caixa", "dono");
    expect((await desligar(dono.cookie, ex.id)).status).toBe(200);
    const loginDe = async (id: number) => (await db.selectFrom("usuario").select("login").where("id", "=", id).executeTakeFirstOrThrow()).login;
    const loginDoEx = await loginDe(ex.id);
    const prog = await entrarComo("programador");

    await comSoEstesSocios([real.id], async () => {
      const eReal = await entrarComo(real.login, SENHA_DO_CADASTRO);
      const desdeAviso = await ultimoIdDoAviso();
      const desde = await ultimoIdDaAuditoria();

      // 1. O programador cria a conta fantoche já com o cargo de sócio investidor (permitido: decisão do responsável).
      const f = await criar(prog.cookie, "dono");
      expect(f.resp.status).toBe(201);
      const { id: fantoche, nome: nomeDoFantoche } = (await f.resp.json()) as { id: number; nome: string };
      // O sócio investidor de verdade vê no sino, na hora: quem fez, o quê e quando.
      const sino = (await (await r.verAvisos(req("/api/avisos", "GET", eReal.cookie))).json()) as { tipo: string; texto: string; prioridade: string }[];
      const noSino = sino.find((a) => a.tipo === TIPO_DO_AVISO);
      expect(noSino?.prioridade).toBe("urgente");
      expect(noSino?.texto).toMatch(/^Sócio investidor: Teste programador \(usuário programador, cargo Programador\) cadastrou /);
      expect(noSino?.texto).toContain(`${nomeDoFantoche} (matrícula `);
      expect(noSino?.texto).toContain("com o cargo de Sócio investidor em ");
      expect(noSino?.texto).toMatch(/ em \d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}\./);

      // 2. Entra com ela (ele escolheu a senha) e, na quarentena, tenta tirar do ar o sócio investidor de verdade.
      const ef = await entrarComo(f.login, SENHA_DO_CADASTRO);
      const des = await desligar(ef.cookie, real.id);
      expect(des.status).toBe(403);
      expect(((await des.json()) as { mensagem: string }).mensagem).toContain("há menos de 24 horas");
      // Dar o cargo de contador tiraria o desconto dele (H2 também no "dar cargo").
      expect((await dar(ef.cookie, real.id, "contador")).status).toBe(403);
      // A volta do ex-sócio investidor, com usuário e senha do fantoche.
      expect((await criar(ef.cookie, "dono", { cpf: ex.cpf, readmitir: true })).resp.status).toBe(403);
      // O programador, direto: o fantoche não conta como "outro sócio investidor" (H1).
      expect((await desligar(prog.cookie, real.id)).status).toBe(403);

      // Nada mudou.
      expect(await ativo(real.id)).toBe(true);
      expect(await cargosDe(real.id)).toEqual(["dono"]);
      expect(await ativo(ex.id)).toBe(false);
      expect(await loginDe(ex.id)).toBe(loginDoEx);
      // Auditoria: cada recusa com o motivo.
      expect(await recusasDesde(desde, fantoche)).toEqual([
        { alvoId: String(real.id), operacao: "desligar", motivo: "socio_investidor_em_quarentena" },
        { alvoId: String(real.id), operacao: "dar_cargo", motivo: "socio_investidor_em_quarentena" },
        { alvoId: String(ex.id), operacao: "readmitir", motivo: "socio_investidor_em_quarentena" },
      ]);
      expect(await recusasDesde(desde, prog.id)).toEqual([{ alvoId: String(real.id), operacao: "desligar", motivo: "ultimo_socio_investidor" }]);
      // Avisos ao sócio investidor de verdade: a criação e cada tentativa recusada.
      const doReal = await avisosDoSocioDesde(desdeAviso, real.id);
      expect(resumo(doReal)).toEqual([
        ["criar", false, prog.id, fantoche],
        ["desligar", true, fantoche, real.id],
        ["dar_cargo", true, fantoche, real.id],
        ["readmitir", true, fantoche, ex.id],
        ["desligar", true, prog.id, real.id],
      ]);
      expect(doReal[1]!.texto).toContain("tentou desligar");
      expect(doReal[1]!.texto).toContain("e o sistema recusou");
      // O ex-sócio investidor (desligado) também tem o aviso da tentativa de volta.
      expect(resumo(await avisosDoSocioDesde(desdeAviso, ex.id))).toEqual([["readmitir", true, fantoche, ex.id]]);

      // 3. Passadas as 24 h (simulado no banco), o fantoche já é "outro sócio investidor": um cargo que pode tudo, com
      // tempo, toma o sistema (H5 só deixa isso visível e lento).
      await cargoDeSocioHa(fantoche, 25);
      const desdeAviso2 = await ultimoIdDoAviso();
      expect((await desligar(ef.cookie, real.id)).status).toBe(200);
      const volta = await criar(ef.cookie, "dono", { cpf: real.cpf, readmitir: true });
      expect(volta.resp.status).toBe(201);
      expect((await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login: volta.login, senha: SENHA_DO_CADASTRO }))).status).toBe(200);
      // E tudo ficou registrado e avisado: o desligado recebe o aviso do próprio desligamento e o da volta.
      expect(resumo(await avisosDoSocioDesde(desdeAviso2, real.id))).toEqual([
        ["desligar", false, fantoche, real.id],
        ["readmitir", false, fantoche, real.id],
      ]);
      const permitidos = await db
        .selectFrom("auditoria")
        .select(["alvo_id", "detalhes"])
        .where("id", ">", desde)
        .where("usuario_id", "=", fantoche)
        .where("resultado", "=", "permitido")
        .where("acao", "=", "usuarios.gerenciar")
        .orderBy("id")
        .execute();
      expect(permitidos.map((x) => [String(x.alvo_id), (x.detalhes as { operacao: string }).operacao])).toEqual([
        [String(real.id), "desligar"],
        [String(real.id), "readmitir"],
      ]);
    });
  });

  it("a quarentena é configurável no servidor (ERP_QUARENTENA_SOCIO_HORAS); vazio ou inválido fica em 24 h", async () => {
    expect(horasDaQuarentenaDoSocio({})).toBe(24);
    expect(horasDaQuarentenaDoSocio({ ERP_QUARENTENA_SOCIO_HORAS: "" })).toBe(24);
    expect(horasDaQuarentenaDoSocio({ ERP_QUARENTENA_SOCIO_HORAS: " 48 " })).toBe(48);
    expect(horasDaQuarentenaDoSocio({ ERP_QUARENTENA_SOCIO_HORAS: "1" })).toBe(1);
    expect(horasDaQuarentenaDoSocio({ ERP_QUARENTENA_SOCIO_HORAS: "720" })).toBe(720);
    for (const ruim of ["0", "-5", "1.5", "abc", "721", "24h"]) expect(horasDaQuarentenaDoSocio({ ERP_QUARENTENA_SOCIO_HORAS: ruim }), ruim).toBe(24);

    const a = await pessoaCom("dono");
    const x = await pessoaCom("atendente", "dono");
    await cargoDeSocioHa(a.id, 30);
    const ea = await entrarComo(a.login, SENHA_DO_CADASTRO);
    const antes = process.env.ERP_QUARENTENA_SOCIO_HORAS;
    try {
      process.env.ERP_QUARENTENA_SOCIO_HORAS = "48";
      const r48 = await tirar(ea.cookie, x.id, "atendente");
      expect(r48.status).toBe(403);
      expect(((await r48.json()) as { mensagem: string }).mensagem).toContain("há menos de 48 horas");
      expect(await cargosDe(x.id)).toEqual(["atendente", "dono"]);
      process.env.ERP_QUARENTENA_SOCIO_HORAS = "24";
      expect((await tirar(ea.cookie, x.id, "atendente")).status).toBe(200);
      expect(await cargosDe(x.id)).toEqual(["dono"]);
    } finally {
      if (antes === undefined) delete process.env.ERP_QUARENTENA_SOCIO_HORAS;
      else process.env.ERP_QUARENTENA_SOCIO_HORAS = antes;
    }
  });

  it("criar como sócio investidor, dar o cargo, dar e tirar cargo de um sócio investidor, desligá-lo e readmiti-lo avisam na hora todos os sócios investidores ativos e a pessoa mexida; o resto não avisa", async () => {
    const outro = await pessoaCom("dono");
    const seed = dono.id;
    const desdeAviso = await ultimoIdDoAviso();
    // Fora do assunto: não avisa ninguém.
    const comum = await pessoaCom("caixa", "atendente");
    expect((await tirar(dono.cookie, comum.id, "atendente")).status).toBe(200);
    expect((await desligar(dono.cookie, comum.id)).status).toBe(200);
    expect(await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE id > ${desdeAviso}::bigint AND tipo = ${TIPO_DO_AVISO}`.execute(db).then((x) => x.rows[0]!.n)).toBe(0);

    const novo = await criar(dono.cookie, "dono");
    expect(novo.resp.status).toBe(201);
    const { id: n1 } = (await novo.resp.json()) as { id: number };
    const c = await pessoaCom("caixa");
    expect((await dar(dono.cookie, c.id, "dono")).status).toBe(200);
    expect((await dar(dono.cookie, c.id, "atendente")).status).toBe(200);
    expect((await tirar(dono.cookie, c.id, "atendente")).status).toBe(200);
    expect((await tirar(dono.cookie, c.id, "dono")).status).toBe(200);
    expect((await desligar(dono.cookie, n1)).status).toBe(200);
    expect((await criar(dono.cookie, "caixa", { cpf: novo.cpf, readmitir: true })).resp.status).toBe(201);

    const esperado = [
      ["criar", false, seed, n1],
      ["dar_cargo", false, seed, c.id],
      ["dar_cargo", false, seed, c.id],
      ["tirar_cargo", false, seed, c.id],
      ["tirar_cargo", false, seed, c.id],
      ["desligar", false, seed, n1],
      ["readmitir", false, seed, n1],
    ];
    // Todos os sócios investidores ativos (inclusive quem fez).
    for (const p of [seed, outro.id]) expect(resumo(await avisosDoSocioDesde(desdeAviso, p)), String(p)).toEqual(esperado);
    // A pessoa mexida: c recebe enquanto é sócio investidor e o de quando perdeu o cargo; n1 recebe tudo enquanto é sócio
    // investidor, o do próprio desligamento (já desligado) e o da volta.
    expect(resumo(await avisosDoSocioDesde(desdeAviso, c.id))).toEqual(esperado.slice(1, 5));
    expect(resumo(await avisosDoSocioDesde(desdeAviso, n1))).toEqual(esperado);
    // c, que já não é sócio investidor, vê no sino entrando como caixa (o aviso vale para qualquer cargo com que ela entre).
    const ec = await entrarComo(c.login, SENHA_DO_CADASTRO);
    const sinoDeC = (await (await r.verAvisos(req("/api/avisos", "GET", ec.cookie))).json()) as { tipo: string; texto: string }[];
    expect(sinoDeC.filter((a) => a.tipo === TIPO_DO_AVISO).map((a) => a.texto.includes("tirou o cargo de Sócio investidor de "))).toContain(true);
    const textos = (await avisosDoSocioDesde(desdeAviso, seed)).map((a) => a.texto);
    expect(textos[1]).toContain("deu o cargo de Sócio investidor a ");
    expect(textos[2]).toContain("deu o cargo de Atendente a ");
    expect(textos[4]).toContain("tirou o cargo de Sócio investidor de ");
    expect(textos[5]).toContain("desligou ");
    expect(textos[6]).toContain("readmitiu ");
    expect(textos[6]).toContain("com o cargo de Caixa");
  });

  it("H3: a sessão encerrada no meio do pedido não age (o programador saiu em outra aba enquanto o pedido dele espera)", async () => {
    // (Zerar o segundo fator dele também encerra a sessão, mas desde a 3ª rodada da revisão do PR 357 ele espera a mesma
    // trava: fica para o teste "H3 e H4 no zerar o segundo fator", abaixo.)
    const p = await pessoaCom("programador");
    const ep = await entrarComo(p.login, SENHA_DO_CADASTRO);
    const caixa = await pessoaCom("caixa");
    const desde = await ultimoIdDaAuditoria();
    const resp = await comPedidoEsperando(
      () => dar(ep.cookie, caixa.id, "gerente_geral"),
      async () => {
        expect((await r.sairDaSessao(req("/api/sessao", "DELETE", ep.cookie))).status).toBe(200);
      },
    );
    expect(resp.status).toBe(403);
    expect(((await resp.json()) as { mensagem: string }).mensagem).toContain("Sua sessão foi encerrada");
    expect(await cargosDe(caixa.id)).toEqual(["caixa"]);
    expect(await ativo(p.id)).toBe(true);
    expect(await recusasDesde(desde, p.id)).toEqual([{ alvoId: String(caixa.id), operacao: "dar_cargo", motivo: "sessao_encerrada" }]);
  });

  it("a volta de quem foi sócio investidor: para quem não dá esse cargo, a resposta genérica do CPF (decisão 0063), sem nome nem 'sócio'; a conta em quarentena recebe a específica; o programador readmite", async () => {
    // Deixou de ser sócio investidor e foi desligado como caixa: o sócio gerente, o administrador e o gerente alcançam o
    // caixa, mas não podem saber que ele foi sócio investidor.
    const z = await pessoaCom("caixa", "dono");
    expect((await tirar(dono.cookie, z.id, "dono")).status).toBe(200);
    expect((await desligar(dono.cookie, z.id)).status).toBe(200);
    const nomeDeZ = (await db.selectFrom("usuario").select("nome").where("id", "=", z.id).executeTakeFirstOrThrow()).nome;
    // A resposta de referência: o CPF de quem eles não alcançam (o sócio investidor da semente, `cpfFicticio(1)`).
    for (const login of NAO_DAO_CARGO_DE_SOCIO) {
      const quem = await entrarComo(login);
      const referencia = await (await criar(quem.cookie, "caixa", { cpf: cpfFicticio(1) })).resp.json();
      const desde = await ultimoIdDaAuditoria();
      for (const readmitir of [false, true]) {
        const t = await criar(quem.cookie, "caixa", { cpf: z.cpf, ...(readmitir ? { readmitir } : {}) });
        expect(t.resp.status, `${login} ${readmitir}`).toBe(409);
        const corpo = (await t.resp.json()) as { mensagem: string };
        expect(corpo, login).toEqual(referencia);
        expect(JSON.stringify(corpo)).not.toContain(nomeDeZ);
        expect(corpo.mensagem.toLowerCase()).not.toContain("sócio investidor");
      }
      expect(await recusasDesde(desde, quem.id)).toEqual([
        { alvoId: null, operacao: "criar", motivo: "sem_alcance", cpf: "de_outra_pessoa" },
        { alvoId: null, operacao: "readmitir", motivo: "sem_alcance", cpf: "de_outra_pessoa" },
      ]);
      expect(await ativo(z.id)).toBe(false);
    }
    // A conta de sócio investidor em quarentena, que dá o cargo de sócio investidor, recebe a recusa específica (H5).
    const f = await contaEmQuarentena();
    const t = await criar(f.cookie, "caixa", { cpf: z.cpf, readmitir: true });
    expect(t.resp.status).toBe(403);
    expect(((await t.resp.json()) as { mensagem: string }).mensagem).toContain("há menos de 24 horas");
    // O programador, fora da H2 desde 19/12/2026, readmite.
    const prog = await entrarComo("programador");
    expect((await criar(prog.cookie, "caixa", { cpf: z.cpf, readmitir: true })).resp.status).toBe(201);
    expect(await ativo(z.id)).toBe(true);
  });

  it("H2 no dar cargo (19/12/2026): o programador dá cargo a quem é sócio investidor, com aviso; a conta em quarentena não", async () => {
    // Era o contador; desde 26/12/2026 ele não fica junto com outro cargo (decisão 0041, item 9): vai o financeiro.
    const x = await pessoaCom("atendente", "dono");
    const f = await contaEmQuarentena();
    const desdeF = await ultimoIdDaAuditoria();
    for (const cargo of ["financeiro", "gerente", "programador"]) expect((await dar(f.cookie, x.id, cargo)).status, cargo).toBe(403);
    expect(await cargosDe(x.id)).toEqual(["atendente", "dono"]);
    expect(await recusasDesde(desdeF, f.id)).toEqual(
      ["financeiro", "gerente", "programador"].map(() => ({ alvoId: String(x.id), operacao: "dar_cargo", motivo: "socio_investidor_em_quarentena" })),
    );
    const prog = await entrarComo("programador");
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    for (const cargo of ["financeiro", "gerente", "programador"]) expect((await dar(prog.cookie, x.id, cargo)).status, cargo).toBe(200);
    expect(await cargosDe(x.id)).toEqual(["atendente", "dono", "financeiro", "gerente", "programador"]);
    expect(await recusasDesde(desde, prog.id)).toEqual([]);
    expect(resumo(await avisosDoSocioDesde(desdeAviso, x.id))).toEqual(["financeiro", "gerente", "programador"].map(() => ["dar_cargo", false, prog.id, x.id]));
    // Outro sócio investidor (fora da quarentena) também dá.
    const c = await pessoaCom("caixa", "dono");
    expect((await dar(dono.cookie, c.id, "financeiro")).status).toBe(200);
    expect(await cargosDe(c.id)).toEqual(["caixa", "dono", "financeiro"]);
  });

  it("H1 conta o sócio investidor de outra unidade (fora da quarentena e ativo)", async () => {
    const x = await pessoaCom("atendente", "dono");
    // Outra unidade, com um sócio investidor só dela (direto no banco: ninguém da unidade 1 cria gente na unidade 2).
    const empresa = await db.selectFrom("unidade").select("empresa_id").where("id", "=", unidadeId).executeTakeFirstOrThrow();
    const filial = (await db.insertInto("unidade").values({ empresa_id: empresa.empresa_id, nome: `Filial sócio ${s}` }).returning("id").executeTakeFirstOrThrow()).id;
    const w = (await db.insertInto("usuario").values({ nome: `Sócio da filial ${s}`, login: `filial.${s}`, senha_hash: "x" }).returning("id").executeTakeFirstOrThrow()).id;
    await db.insertInto("usuario_perfil").values({ usuario_id: w, perfil_codigo: "dono", unidade_id: filial, criado_por: dono.id }).execute();
    const prog = await entrarComo("programador");
    await comSoEstesSocios([x.id, w], async () => {
      const desde = await ultimoIdDaAuditoria();
      // w em quarentena: x é o último (o programador é recusado por H1, que vale também para ele).
      await cargoDeSocioHa(w, 1);
      expect((await desligar(prog.cookie, x.id)).status).toBe(403);
      // w desligado: também.
      await cargoDeSocioHa(w, 24 * 10);
      await db.updateTable("usuario").set({ ativo: false, desligado_em: new Date() }).where("id", "=", w).execute();
      expect((await desligar(prog.cookie, x.id)).status).toBe(403);
      expect(await ativo(x.id)).toBe(true);
      // w (outra unidade) ativo e fora da quarentena: x não é o último, e o programador (fora da H2) desliga.
      await db.updateTable("usuario").set({ ativo: true, desligado_em: null }).where("id", "=", w).execute();
      expect((await desligar(prog.cookie, x.id)).status).toBe(200);
      expect(await ativo(x.id)).toBe(false);
      expect(await recusasDesde(desde, prog.id)).toEqual([
        { alvoId: String(x.id), operacao: "desligar", motivo: "ultimo_socio_investidor" },
        { alvoId: String(x.id), operacao: "desligar", motivo: "ultimo_socio_investidor" },
      ]);
    });
  });
});

// ---------------------------------------------------------------- 3ª rodada da revisão do PR 357

/** Os avisos de sócio investidor gravados depois de `desde` para a pessoa, com o id, a unidade e quantas repetições cada um juntou. */
async function avisosComRepeticoes(desde: string, para: number) {
  const l = await sql<{ id: string; unidade_id: number; dados: { operacao: string; recusada: boolean; autorId: number; alvoId: number }; repeticoes: number }>`
    SELECT a.id::text AS id, a.unidade_id, a.dados, (SELECT count(*)::int FROM aviso_repeticao r WHERE r.aviso_id = a.id) AS repeticoes
    FROM aviso a WHERE a.id > ${desde}::bigint AND a.para_usuario_id = ${para} AND a.tipo = ${TIPO_DO_AVISO} ORDER BY a.id`.execute(db);
  return l.rows.map((x) => ({ id: x.id, unidadeId: x.unidade_id, resumo: [x.dados.operacao, x.dados.recusada, x.dados.autorId, x.dados.alvoId], repeticoes: x.repeticoes }));
}
/** Os textos dos avisos de sócio investidor no sino de quem entrou com `cookie`. */
async function noSino(cookie: string) {
  const v = await r.verAvisos(req("/api/avisos", "GET", cookie));
  expect(v.status).toBe(200);
  return ((await v.json()) as { tipo: string; texto: string }[]).filter((a) => a.tipo === TIPO_DO_AVISO).map((a) => a.texto);
}
const sessaoVale = async (cookie: string) => (await r.verAvisos(req("/api/avisos", "GET", cookie))).status === 200;

describe("3ª rodada: zerar o segundo fator e trocar o código de quem é sócio investidor seguem a H2 (decisão 0011; o programador fora dela desde 19/12/2026)", () => {
  it("P1: a conta em quarentena não zera o segundo fator do sócio investidor (nem repetindo): 403, o segredo e as sessões ficam, recusa na auditoria e aviso urgente; o programador zera (19/12/2026), e todos são avisados", async () => {
    const x = await pessoaCom("atendente", "dono");
    const outro = await pessoaCom("dono");
    const ex = await entrarComo(x.login, SENHA_DO_CADASTRO);
    const antes = await totpDe(x.id);
    expect(antes).not.toBeNull();
    const f = await contaEmQuarentena();
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    for (let i = 0; i < 3; i++) {
      const z = await zerarSegundoFator(f.cookie, x.id);
      expect(z.status).toBe(403);
      expect(((await z.json()) as { mensagem: string }).mensagem).toContain("há menos de 24 horas");
    }
    expect(await totpDe(x.id)).toBe(antes);
    expect(await sessaoVale(ex.cookie)).toBe(true);
    expect(await auditoriaDesde(desde, f.id, "segundo_fator.reiniciar")).toEqual(
      [1, 2, 3].map(() => ({ alvoId: String(x.id), resultado: "recusado", operacao: "reiniciar_segundo_fator", motivo: "socio_investidor_em_quarentena" })),
    );
    // Um aviso urgente (as três tentativas juntas), ao sócio investidor mexido e a todos os outros.
    for (const p of [x.id, outro.id]) {
      const l = await avisosComRepeticoes(desdeAviso, p);
      expect(l.map((a) => [a.resumo, a.repeticoes])).toEqual([[["reiniciar_segundo_fator", true, f.id, x.id], 2]]);
    }
    const sino = await noSino(ex.cookie);
    expect(sino.find((t) => t.includes("tentou zerar o segundo fator"))).toMatch(/e o sistema recusou .* Até agora: tentou 3 vezes desde as \d{2}h\d{2}/);

    // O programador (fora da H2 e sem quarentena, 19/12/2026) zera: as sessões caem e todos sabem, sem agrupar.
    const prog = await entrarComo("programador");
    expect((await zerarSegundoFator(prog.cookie, x.id)).status).toBe(200);
    expect(await totpDe(x.id)).toBeNull();
    expect(await sessaoVale(ex.cookie)).toBe(false);
    expect(await auditoriaDesde(desde, prog.id, "segundo_fator.reiniciar")).toEqual([{ alvoId: String(x.id), resultado: "permitido" }]);
    // E outro sócio investidor (o da semente, fora da quarentena) também zera.
    await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${x.id}` }).where("id", "=", x.id).execute();
    expect((await zerarSegundoFator(dono.cookie, x.id)).status).toBe(200);
    for (const p of [x.id, outro.id]) {
      const l = await avisosComRepeticoes(desdeAviso, p);
      expect(l.map((a) => a.resumo)).toEqual([
        ["reiniciar_segundo_fator", true, f.id, x.id],
        ["reiniciar_segundo_fator", false, prog.id, x.id],
        ["reiniciar_segundo_fator", false, dono.id, x.id],
      ]);
    }
    const eo = await entrarComo(outro.login, SENHA_DO_CADASTRO);
    expect((await noSino(eo.cookie)).some((t) => t.includes("zerou o segundo fator (o aplicativo autenticador) de ") && t.includes("as sessões abertas dele foram encerradas"))).toBe(true);
  });

  it("P2: a conta fantoche em quarentena não zera o segundo fator do sócio investidor de verdade; passadas as 24 h, zera, e ele é avisado", async () => {
    const real = await pessoaCom("dono");
    await cargoDeSocioHa(real.id, 24 * 30);
    const eReal = await entrarComo(real.login, SENHA_DO_CADASTRO);
    const antes = await totpDe(real.id);
    const prog = await entrarComo("programador");
    const f = await criar(prog.cookie, "dono");
    expect(f.resp.status).toBe(201);
    const { id: fantoche } = (await f.resp.json()) as { id: number };
    const ef = await entrarComo(f.login, SENHA_DO_CADASTRO);
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    const z = await zerarSegundoFator(ef.cookie, real.id);
    expect(z.status).toBe(403);
    expect(((await z.json()) as { mensagem: string }).mensagem).toContain("há menos de 24 horas");
    expect(await totpDe(real.id)).toBe(antes);
    expect(await sessaoVale(eReal.cookie)).toBe(true);
    expect(await auditoriaDesde(desde, fantoche, "segundo_fator.reiniciar")).toEqual([
      { alvoId: String(real.id), resultado: "recusado", operacao: "reiniciar_segundo_fator", motivo: "socio_investidor_em_quarentena" },
    ]);
    expect((await avisosComRepeticoes(desdeAviso, real.id)).map((a) => a.resumo)).toEqual([["reiniciar_segundo_fator", true, fantoche, real.id]]);

    await cargoDeSocioHa(fantoche, 25);
    expect((await zerarSegundoFator(ef.cookie, real.id)).status).toBe(200);
    expect(await totpDe(real.id)).toBeNull();
    expect(await sessaoVale(eReal.cookie)).toBe(false);
    expect((await avisosComRepeticoes(desdeAviso, real.id)).map((a) => a.resumo)).toEqual([
      ["reiniciar_segundo_fator", true, fantoche, real.id],
      ["reiniciar_segundo_fator", false, fantoche, real.id],
    ]);
  });

  it("P6: a conta em quarentena tenta zerar de novo enquanto o sócio investidor configura o segundo fator: 403, e o sócio termina de entrar", async () => {
    const x = await pessoaCom("dono");
    const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login: x.login, senha: SENHA_DO_CADASTRO }));
    const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
    expect(((await e.json()) as { segundoFator: string }).segundoFator).toBe("pendente");
    const { segredo } = (await (await r.novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}))).json()) as { segredo: string };
    const f = await contaEmQuarentena();
    expect((await zerarSegundoFator(f.cookie, x.id)).status).toBe(403);
    const ok = await r.confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo: TOTP.generate({ secret: new TOTP({ secret: segredo }).secret }) }));
    expect(ok.status).toBe(200);
    expect(await totpDe(x.id)).not.toBeNull();
    expect(await sessaoVale(cookie)).toBe(true);
  });

  it("celular perdido do ÚLTIMO sócio investidor (19/12/2026): o programador zera o segundo fator dele, com aviso; desligar e tirar o cargo continuam recusados (H1)", async () => {
    const x = await pessoaCom("atendente", "dono");
    await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${x.id}` }).where("id", "=", x.id).execute();
    const prog = await entrarComo("programador");
    await comSoEstesSocios([x.id], async () => {
      const desde = await ultimoIdDaAuditoria();
      const desdeAviso = await ultimoIdDoAviso();
      expect((await zerarSegundoFator(prog.cookie, x.id)).status).toBe(200);
      expect(await totpDe(x.id)).toBeNull();
      expect((await desligar(prog.cookie, x.id)).status).toBe(403);
      expect((await tirar(prog.cookie, x.id, "dono")).status).toBe(403);
      expect(await ativo(x.id)).toBe(true);
      expect(await cargosDe(x.id)).toEqual(["atendente", "dono"]);
      expect(await recusasDesde(desde, prog.id)).toEqual([
        { alvoId: String(x.id), operacao: "desligar", motivo: "ultimo_socio_investidor" },
        { alvoId: String(x.id), operacao: "tirar_cargo", motivo: "ultimo_socio_investidor" },
      ]);
      expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => a.resumo)).toEqual([
        ["reiniciar_segundo_fator", false, prog.id, x.id],
        ["desligar", true, prog.id, x.id],
        ["tirar_cargo", true, prog.id, x.id],
      ]);
    });
  });

  it("H4 no zerar: quem vira sócio investidor enquanto o zerar da conta em quarentena espera a trava é conferido de novo (403, nada muda)", async () => {
    const x = await pessoaCom("atendente");
    await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${x.id}` }).where("id", "=", x.id).execute();
    const f = await contaEmQuarentena();
    const desde = await ultimoIdDaAuditoria();
    const [rDar, rZerar] = await aoMesmoTempo(
      () => dar(dono.cookie, x.id, "dono"),
      () => zerarSegundoFator(f.cookie, x.id),
    );
    expect([rDar!.status, rZerar!.status]).toEqual([200, 403]);
    expect(await totpDe(x.id)).toBe(`segredo-de-teste-${s}-${x.id}`);
    expect(await auditoriaDesde(desde, f.id, "segundo_fator.reiniciar")).toEqual([
      { alvoId: String(x.id), resultado: "recusado", operacao: "reiniciar_segundo_fator", motivo: "socio_investidor_em_quarentena" },
    ]);
  });

  it("H3 e H4 no zerar o segundo fator: o zerar espera a mudança de cargo em andamento; o que chega antes encerra a sessão de quem pede depois", async () => {
    const p = await pessoaCom("programador");
    const ep = await entrarComo(p.login, SENHA_DO_CADASTRO);
    const c1 = await pessoaCom("caixa");
    // O "dar" do programador chega primeiro: passa; o zerar do segundo fator dele espera e passa depois.
    const [rDar, rZerar] = await aoMesmoTempo(
      () => dar(ep.cookie, c1.id, "gerente_geral"),
      () => zerarSegundoFator(dono.cookie, p.id),
    );
    expect([rDar!.status, rZerar!.status]).toEqual([200, 200]);
    expect(await cargosDe(c1.id)).toEqual(["caixa", "gerente_geral"]);
    // Ao contrário: o zerar chega primeiro e encerra a sessão; o "dar", que esperava, é recusado (H3).
    const ep2 = await entrarComo(p.login, SENHA_DO_CADASTRO);
    const c2 = await pessoaCom("caixa");
    const desde = await ultimoIdDaAuditoria();
    const [rZerar2, rDar2] = await aoMesmoTempo(
      () => zerarSegundoFator(dono.cookie, p.id),
      () => dar(ep2.cookie, c2.id, "gerente_geral"),
    );
    expect([rZerar2!.status, rDar2!.status]).toEqual([200, 403]);
    expect(await cargosDe(c2.id)).toEqual(["caixa"]);
    expect(await recusasDesde(desde, p.id)).toEqual([{ alvoId: String(c2.id), operacao: "dar_cargo", motivo: "sessao_encerrada" }]);
  });

  it("o código do tablet: a conta em quarentena não troca o código de quem é sócio investidor (403, nada muda, aviso); o programador (19/12/2026) e outro sócio investidor trocam, com aviso", async () => {
    // Um sócio investidor que também atende (o atendente usa código na tela da cafeteria).
    const x = await pessoaCom("atendente", "dono");
    const f = await contaEmQuarentena();
    const prog = await entrarComo("programador");
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    expect((await definirCodigoDe(f.cookie, x.id, "4827")).status).toBe(403);
    expect((await codigoDe(x.id)).codigo_hash).toBeNull();
    expect(await auditoriaDesde(desde, f.id, "codigo.definir")).toEqual([
      { alvoId: String(x.id), resultado: "recusado", operacao: "definir_codigo", motivo: "socio_investidor_em_quarentena" },
    ]);
    expect((await definirCodigoDe(prog.cookie, x.id, "4827")).status).toBe(200);
    const doProgramador = (await codigoDe(x.id)).codigo_hash;
    expect(doProgramador).not.toBeNull();
    expect((await definirCodigoDe(dono.cookie, x.id, "5938")).status).toBe(200);
    expect((await codigoDe(x.id)).codigo_hash).not.toBe(doProgramador);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => a.resumo)).toEqual([
      ["definir_codigo", true, f.id, x.id],
      ["definir_codigo", false, prog.id, x.id],
      ["definir_codigo", false, dono.id, x.id],
    ]);
    const textos = (await avisosDoSocioDesde(desdeAviso, x.id)).map((a) => a.texto);
    expect(textos[0]).toContain("tentou trocar o código pessoal do tablet de ");
    expect(textos[1]).toContain("trocou o código pessoal do tablet de ");
    for (const t of textos) for (const c of ["4827", "5938"]) expect(t).not.toContain(c);
    // Quem não é sócio investidor continua como antes: o programador troca o código de um atendente, sem aviso.
    const a = await pessoaCom("atendente");
    const desdeAviso2 = await ultimoIdDoAviso();
    expect((await definirCodigoDe(prog.cookie, a.id, "4827")).status).toBe(200);
    expect(await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE id > ${desdeAviso2}::bigint AND tipo = ${TIPO_DO_AVISO}`.execute(db).then((q) => q.rows[0]!.n)).toBe(0);
  });
});

describe("3ª rodada: avisos de recusa agrupados (no máximo um por autor e por tipo a cada 10 minutos, com contador)", () => {
  it("trinta recusas viram um aviso só, com 'tentou 30 vezes desde as ...'; outro tipo tem o seu; o aviso de cada mudança feita nunca é agrupado", async () => {
    const x = await pessoaCom("atendente", "dono");
    const outro = await pessoaCom("dono");
    const f = await contaEmQuarentena();
    const desdeAviso = await ultimoIdDoAviso();
    for (let i = 0; i < 30; i++) expect((await desligar(f.cookie, x.id)).status).toBe(403);
    for (let i = 0; i < 3; i++) expect((await tirar(f.cookie, x.id, "atendente")).status).toBe(403);
    // Duas mudanças feitas do mesmo tipo, pelo mesmo autor, no meio das recusas: dois avisos.
    expect((await dar(dono.cookie, x.id, "caixa")).status).toBe(200);
    expect((await dar(dono.cookie, x.id, "gerente")).status).toBe(200);
    expect((await desligar(f.cookie, x.id)).status).toBe(403);
    for (const p of [x.id, outro.id]) {
      const l = await avisosComRepeticoes(desdeAviso, p);
      expect(l.map((a) => [a.resumo, a.repeticoes]), String(p)).toEqual([
        [["desligar", true, f.id, x.id], 30],
        [["tirar_cargo", true, f.id, x.id], 2],
        [["dar_cargo", false, dono.id, x.id], 0],
        [["dar_cargo", false, dono.id, x.id], 0],
      ]);
    }
    // No sino (e na central de alertas), o contador.
    const ex = await entrarComo(x.login, SENHA_DO_CADASTRO);
    const sino = await noSino(ex.cookie);
    const doDesligar = sino.find((t) => t.includes("tentou desligar"));
    expect(doDesligar).toMatch(/fale com os outros sócios agora\. Até agora: tentou 31 vezes desde as \d{2}h\d{2} \(a última às \d{2}h\d{2}\)\.$/);
    expect(sino.find((t) => t.includes("tentou tirar o cargo"))).toContain("Até agora: tentou 3 vezes desde as ");
    expect(sino.filter((t) => t.includes("deu o cargo de")).every((t) => !t.includes("Até agora"))).toBe(true);
    const central = await r.verCentralDeAlertas(req("/api/central-de-alertas", "GET", ex.cookie));
    expect(central.status).toBe(200);
    expect(JSON.stringify(await central.json())).toContain("Até agora: tentou 31 vezes desde as ");
  });

  it("passados 10 minutos, a próxima recusa abre outro aviso; outro autor tem o seu; dez recusas ao mesmo tempo viram um aviso e nove repetições; contra outra pessoa, outro aviso", async () => {
    const x = await pessoaCom("atendente", "dono");
    const y = await pessoaCom("atendente", "dono");
    const e2 = await contaEmQuarentena();
    const p2 = e2;
    const desdeAviso = await ultimoIdDoAviso();
    // Um aviso de recusa de p2 a x de 11 minutos atrás (direto no banco: o aviso é só de inserção).
    const velho = (
      await sql<{ id: string }>`
        INSERT INTO aviso (criado_em, unidade_id, para_cargos, tipo, texto, prioridade, natureza, para_usuario_id, expira_em, dados)
        VALUES (now() - interval '11 minutes', ${unidadeId}, ${sql.val([...CARGOS])}::text[], ${TIPO_DO_AVISO}, 'aviso de teste', 'urgente', 'alerta', ${x.id},
                now() + interval '7 days', ${JSON.stringify({ operacao: "desligar", alvoId: x.id, autorId: p2.id, recusada: true })}::jsonb)
        RETURNING id::text AS id`.execute(db)
    ).rows[0]!.id;
    expect((await desligar(e2.cookie, x.id)).status).toBe(403);
    expect((await desligar(e2.cookie, x.id)).status).toBe(403);
    const deX = await avisosComRepeticoes(desdeAviso, x.id);
    expect(deX.map((a) => [a.id === velho, a.resumo, a.repeticoes])).toEqual([
      [true, ["desligar", true, p2.id, x.id], 0],
      [false, ["desligar", true, p2.id, x.id], 1],
    ]);
    // Contra y, pelo mesmo autor e do mesmo tipo: outro aviso (a pessoa mexida é parte da chave, 4ª rodada), também para x.
    expect((await desligar(e2.cookie, y.id)).status).toBe(403);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => [a.resumo, a.repeticoes])).toEqual([
      [["desligar", true, p2.id, x.id], 0],
      [["desligar", true, p2.id, x.id], 1],
      [["desligar", true, p2.id, y.id], 0],
    ]);
    const ex = await entrarComo(x.login, SENHA_DO_CADASTRO);
    expect((await noSino(ex.cookie)).find((t) => t.includes("Até agora:"))).toMatch(/Até agora: tentou 2 vezes desde as \d{2}h\d{2} \(a última às \d{2}h\d{2}\)\.$/);

    // Outro autor: o aviso dele.
    const e3 = await contaEmQuarentena();
    const p3 = e3;
    const desdeAviso3 = await ultimoIdDoAviso();
    const respostas = await Promise.all(Array.from({ length: 10 }, () => desligar(e3.cookie, x.id)));
    expect(respostas.map((q) => q.status)).toEqual(Array(10).fill(403));
    expect((await avisosComRepeticoes(desdeAviso3, x.id)).map((a) => [a.resumo, a.repeticoes])).toEqual([[["desligar", true, p3.id, x.id], 9]]);
  });
});

describe("3ª rodada: avisos de recusa ao mesmo tempo", () => {
  it("duas recusas que chegam juntas ao aviso esperam a trava do agrupamento e viram um aviso e uma repetição", async () => {
    const x = await pessoaCom("atendente", "dono");
    const e4 = await contaEmQuarentena();
    const p4 = e4;
    const desdeAviso = await ultimoIdDoAviso();
    const chave = `aviso_do_socio:recusa:${p4.id}:desligar`;
    const respostas = await db.connection().execute(async (c) => {
      await sql`SELECT pg_advisory_lock(hashtext(${chave}))`.execute(c);
      const pedidos: Promise<Response>[] = [];
      try {
        pedidos.push(desligar(e4.cookie, x.id), desligar(e4.cookie, x.id));
        for (let i = 0; ; i++) {
          const n = await esperandoNaTrava(c, chave);
          if (n >= 2) break;
          if (i > 200) throw new Error("as duas recusas deviam estar esperando a trava do agrupamento");
          await new Promise((ok) => setTimeout(ok, 25));
        }
      } finally {
        await sql`SELECT pg_advisory_unlock(hashtext(${chave}))`.execute(c);
      }
      return Promise.all(pedidos);
    });
    expect(respostas.map((q) => q.status)).toEqual([403, 403]);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => [a.resumo, a.repeticoes])).toEqual([[["desligar", true, p4.id, x.id], 1]]);
  });
});

describe("3ª rodada: o aviso chega em todas as unidades em que a pessoa tem cargo", () => {
  it("o sócio investidor que entra pela outra unidade vê o aviso (um por unidade em que ele tem cargo)", async () => {
    const empresa = await db.selectFrom("unidade").select("empresa_id").where("id", "=", unidadeId).executeTakeFirstOrThrow();
    const filial = (await db.insertInto("unidade").values({ empresa_id: empresa.empresa_id, nome: `Filial do aviso ${s}` }).returning("id").executeTakeFirstOrThrow()).id;
    // x: sócio investidor aqui e gerente na filial (direto no banco: ninguém daqui dá cargo na filial). A pessoa mexida
    // (z) é sempre da unidade de quem age: quem tem cargo em outra unidade nem é alcançado (recusa antes, sem aviso).
    const x = await pessoaCom("dono");
    await db.insertInto("usuario_perfil").values({ usuario_id: x.id, perfil_codigo: "gerente", unidade_id: filial, criado_por: dono.id }).execute();
    const z = await pessoaCom("atendente", "dono");
    const f = await contaEmQuarentena();
    const desdeAviso = await ultimoIdDoAviso();
    expect((await desligar(f.cookie, z.id)).status).toBe(403);
    expect((await criar(dono.cookie, "dono")).resp.status).toBe(201);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => [a.resumo[0], a.unidadeId])).toEqual([
      ["desligar", unidadeId],
      ["desligar", filial],
      ["criar", unidadeId],
      ["criar", filial],
    ]);
    // z só tem cargo aqui: um aviso por evento.
    expect((await avisosComRepeticoes(desdeAviso, z.id)).map((a) => [a.resumo[0], a.unidadeId])).toEqual([
      ["desligar", unidadeId],
      ["criar", unidadeId],
    ]);
    const e = await entrarComo(x.login, SENHA_DO_CADASTRO);
    for (const cargo of ["gerente", "dono"]) {
      expect((await r.trocarCargo(req("/api/eu/cargo", "POST", e.cookie, { cargo }))).status).toBe(200);
      const sino = await noSino(e.cookie);
      expect(sino.some((t) => t.includes("tentou desligar")), cargo).toBe(true);
      expect(sino.some((t) => t.includes("cadastrou ")), cargo).toBe(true);
    }
  });
});

describe("3ª rodada: H3, a sessão vencida e a estação da cozinha", () => {
  it("a sessão que venceu enquanto o pedido esperava a trava não age (403, nada muda, recusa na auditoria)", async () => {
    const p = await pessoaCom("programador");
    const ep = await entrarComo(p.login, SENHA_DO_CADASTRO);
    const caixa = await pessoaCom("caixa");
    const desde = await ultimoIdDaAuditoria();
    const resp = await comPedidoEsperando(
      () => dar(ep.cookie, caixa.id, "gerente_geral"),
      async () => {
        // Venceu agora (depois do começo da transação do pedido, que já espera a trava).
        await sql`UPDATE sessao SET expira_em = clock_timestamp() - interval '1 millisecond' WHERE usuario_id = ${p.id} AND revogada_em IS NULL`.execute(db);
      },
    );
    expect(resp.status).toBe(403);
    expect(((await resp.json()) as { mensagem: string }).mensagem).toContain("Sua sessão foi encerrada");
    expect(await cargosDe(caixa.id)).toEqual(["caixa"]);
    expect(await recusasDesde(desde, p.id)).toEqual([{ alvoId: String(caixa.id), operacao: "dar_cargo", motivo: "sessao_encerrada" }]);
  });

  it("a estação da cozinha (sem sessão) não muda cargo nem acesso: 403, nada muda, recusa na auditoria", async () => {
    const g = await pessoaCom("gerente");
    const alvo = await pessoaCom("atendente");
    const naEstacao: Ator = {
      usuarioId: g.id,
      nome: "Gerente na estação",
      login: g.login,
      cargos: ["gerente"],
      cargoAtivo: "gerente",
      unidadeId,
      sessaoId: null,
      estacaoId: 1,
      segundoFator: "nao_exige",
      segundoFatorConfigurado: false,
      codigoConfirmado: true,
      ip: null,
    };
    const desde = await ultimoIdDaAuditoria();
    await expect(darCargo(db, naEstacao, alvo.id, { cargo: "caixa" })).rejects.toMatchObject({ codigo: "sem_permissao", message: expect.stringContaining("A estação da cozinha não muda") });
    await expect(reiniciarSegundoFator(db, naEstacao, alvo.id)).rejects.toMatchObject({ codigo: "sem_permissao" });
    expect(await cargosDe(alvo.id)).toEqual(["atendente"]);
    expect(await recusasDesde(desde, g.id)).toEqual([{ alvoId: String(alvo.id), operacao: "dar_cargo", motivo: "sem_sessao" }]);
    expect(await auditoriaDesde(desde, g.id, "segundo_fator.reiniciar")).toEqual([
      { alvoId: String(alvo.id), resultado: "recusado", operacao: "reiniciar_segundo_fator", motivo: "sem_sessao" },
    ]);
  });
});

// ---------------------------------------------------------------- 4ª rodada da revisão do PR 357

/** Entra como a pessoa, abre o sino (o que entrega os avisos) e marca como vistos todos os avisos de sócio investidor. */
async function verTodosOsAvisos(cookie: string) {
  const v = await r.verAvisos(req("/api/avisos", "GET", cookie));
  expect(v.status).toBe(200);
  const ids = ((await v.json()) as { id: string; tipo: string }[]).filter((a) => a.tipo === TIPO_DO_AVISO).map((a) => Number(a.id));
  expect(ids.length).toBeGreaterThan(0);
  expect((await r.marcarAvisosVistos(req("/api/avisos/vistos", "POST", cookie, { ids }))).status).toBe(200);
}
/** Quantos avisos de sócio investidor a pessoa ainda não viu (o número do sino, para este tipo). */
async function naoVistos(cookie: string) {
  const v = await r.verAvisos(req("/api/avisos", "GET", cookie));
  return ((await v.json()) as { tipo: string; situacao: string }[]).filter((a) => a.tipo === TIPO_DO_AVISO && a.situacao === "novo").length;
}
/** Erra a senha `vezes` vezes seguidas; devolve os status. */
async function errarSenha(login: string, vezes: number) {
  const st: number[] = [];
  for (let i = 0; i < vezes; i++) st.push((await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha: "senha-errada-de-teste" }))).status);
  return st;
}
/** Os 15 minutos do bloqueio passaram (direto no banco). */
const bloqueioPassou = (id: number) => sql`UPDATE usuario SET senha_bloqueada_ate = now() - interval '1 second' WHERE id = ${id}`.execute(db);

describe("4ª rodada: o agrupamento só junta no aviso que o destinatário ainda não viu, e por pessoa mexida", () => {
  it("visto o primeiro aviso, a próxima recusa abre outro (o sino acende de novo); quem não viu continua com um só, com o contador", async () => {
    const x = await pessoaCom("atendente", "dono");
    const outro = await pessoaCom("dono");
    const eo = await entrarComo(outro.login, SENHA_DO_CADASTRO);
    // Quem tenta: a conta em quarentena (o programador passa desde 19/12/2026). Criada antes de ver os avisos.
    const f = await contaEmQuarentena();
    // Os avisos de antes (o cadastro do próprio outro e o da conta em quarentena como sócio investidor) já vistos.
    await verTodosOsAvisos(eo.cookie);
    const desdeAviso = await ultimoIdDoAviso();
    expect((await desligar(f.cookie, x.id)).status).toBe(403);
    expect(await naoVistos(eo.cookie)).toBe(1);
    await verTodosOsAvisos(eo.cookie);
    expect(await naoVistos(eo.cookie)).toBe(0);
    // O outro sócio já viu: a próxima tentativa (dentro dos 10 minutos) é um aviso novo para ele; x não viu: repetição.
    expect((await desligar(f.cookie, x.id)).status).toBe(403);
    expect((await desligar(f.cookie, x.id)).status).toBe(403);
    expect((await avisosComRepeticoes(desdeAviso, outro.id)).map((a) => [a.resumo, a.repeticoes])).toEqual([
      [["desligar", true, f.id, x.id], 0],
      [["desligar", true, f.id, x.id], 1],
    ]);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => [a.resumo, a.repeticoes])).toEqual([[["desligar", true, f.id, x.id], 2]]);
    expect(await naoVistos(eo.cookie)).toBe(1);
    expect((await noSino(eo.cookie)).find((t) => t.includes("Até agora:"))).toContain("Até agora: tentou 2 vezes desde as ");
  });

  it("a tentativa contra outra pessoa tem o seu aviso, e o alvo recebe um aviso que diz que o alvo é ele", async () => {
    const x = await pessoaCom("atendente", "dono");
    const y = await pessoaCom("atendente", "dono");
    const nomeDe = async (id: number) => (await db.selectFrom("usuario").select("nome").where("id", "=", id).executeTakeFirstOrThrow()).nome;
    const f = await contaEmQuarentena();
    const desdeAviso = await ultimoIdDoAviso();
    expect((await desligar(f.cookie, x.id)).status).toBe(403);
    expect((await desligar(f.cookie, y.id)).status).toBe(403);
    expect((await desligar(f.cookie, y.id)).status).toBe(403);
    // x e y são sócios investidores: cada um recebe os dois avisos, um por pessoa mexida.
    for (const p of [x.id, y.id])
      expect((await avisosComRepeticoes(desdeAviso, p)).map((a) => [a.resumo, a.repeticoes]), String(p)).toEqual([
        [["desligar", true, f.id, x.id], 0],
        [["desligar", true, f.id, y.id], 1],
      ]);
    const ey = await entrarComo(y.login, SENHA_DO_CADASTRO);
    const nomeY = await nomeDe(y.id);
    const sobreY = (await noSino(ey.cookie)).filter((t) => t.includes(`tentou desligar ${nomeY} `));
    expect(sobreY).toHaveLength(1);
    expect(sobreY[0]).toContain("Até agora: tentou 2 vezes desde as ");
    expect(sobreY[0]).not.toContain("pessoas");
  });

  it("o painel Hoje mostra o aviso encurtado COM o contador", async () => {
    const x = await pessoaCom("dono");
    const f = await contaEmQuarentena();
    for (let i = 0; i < 4; i++) expect((await desligar(f.cookie, x.id)).status).toBe(403);
    const ex = await entrarComo(x.login, SENHA_DO_CADASTRO);
    const token = decodeURIComponent(ex.cookie.split("=").slice(1).join("="));
    const quem = await atorDaSessao(db, token);
    const hoje = await painelDeHoje(db, quem);
    const linha = hoje.precisa.find((l) => l.texto.includes("tentou desligar"));
    expect(linha?.texto).toMatch(/^Sócio investidor: .{100,}\.\.\. Até agora: tentou 4 vezes desde as \d{2}h\d{2} \(a última às \d{2}h\d{2}\)\.$/);
  });
});

describe("4ª rodada: login de sócio investidor ou de programador bloqueado por senhas erradas avisa os sócios investidores", () => {
  it("5 senhas erradas: bloqueio de 15 minutos e aviso urgente aos sócios investidores e à pessoa; repetido, agrupa enquanto não visto; visto, abre outro; os outros cargos não avisam", async () => {
    const x = await pessoaCom("dono");
    const outro = await pessoaCom("dono");
    const eo = await entrarComo(outro.login, SENHA_DO_CADASTRO);
    const desdeAviso = await ultimoIdDoAviso();
    expect(await errarSenha(x.login, 5)).toEqual([401, 401, 401, 401, 429]);
    for (const p of [x.id, outro.id])
      expect((await avisosComRepeticoes(desdeAviso, p)).map((a) => [a.resumo, a.repeticoes]), String(p)).toEqual([[["login_bloqueado", true, null, x.id], 0]]);
    const [primeiro] = await avisosDoSocioDesde(desdeAviso, outro.id);
    expect(primeiro!.prioridade).toBe("urgente");
    expect(primeiro!.texto).toMatch(/^Sócio investidor: o login de .+ \(matrícula .+\), com o cargo de Sócio investidor, foi bloqueado por 15 minutos depois de 5 senhas erradas seguidas, em /);
    expect(primeiro!.texto).not.toContain("senha-errada-de-teste");
    // Bloqueado, a senha certa também é recusada (não há aviso novo: não houve bloqueio novo).
    expect((await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login: x.login, senha: SENHA_DO_CADASTRO }))).status).toBe(429);
    // Quem mantém a conta bloqueada (de novo depois dos 15 minutos): o mesmo aviso, com o contador.
    await bloqueioPassou(x.id);
    expect(await errarSenha(x.login, 5)).toEqual([401, 401, 401, 401, 429]);
    expect((await avisosComRepeticoes(desdeAviso, outro.id)).map((a) => a.repeticoes)).toEqual([1]);
    expect((await noSino(eo.cookie)).find((t) => t.includes("foi bloqueado por 15 minutos"))).toMatch(
      /Até agora: bloqueado 2 vezes desde \d{2}\/\d{2} às \d{2}h\d{2} \(o último em \d{2}\/\d{2} às \d{2}h\d{2}\)\.$/,
    );
    // O outro sócio viu: o próximo bloqueio acende o sino dele de novo; x (que não viu) fica com um aviso só.
    await verTodosOsAvisos(eo.cookie);
    await bloqueioPassou(x.id);
    expect(await errarSenha(x.login, 5)).toEqual([401, 401, 401, 401, 429]);
    expect((await avisosComRepeticoes(desdeAviso, outro.id)).map((a) => a.repeticoes)).toEqual([1, 0]);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => a.repeticoes)).toEqual([2]);
    expect(await naoVistos(eo.cookie)).toBe(1);

    // O programador também; e o aviso diz o cargo.
    const p = await pessoaCom("programador");
    const desde2 = await ultimoIdDoAviso();
    expect(await errarSenha(p.login, 5)).toEqual([401, 401, 401, 401, 429]);
    const doProg = await avisosDoSocioDesde(desde2, outro.id);
    expect(doProg.map((a) => [a.operacao, a.alvoId])).toEqual([["login_bloqueado", p.id]]);
    expect(doProg[0]!.texto).toContain("com o cargo de Programador, foi bloqueado");
    expect((await avisosComRepeticoes(desde2, p.id)).map((a) => a.resumo)).toEqual([["login_bloqueado", true, null, p.id]]);

    // Os outros cargos: bloqueia como sempre, sem aviso aos sócios.
    const a = await pessoaCom("gerente_geral");
    const desde3 = await ultimoIdDoAviso();
    expect(await errarSenha(a.login, 5)).toEqual([401, 401, 401, 401, 429]);
    expect(await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE id > ${desde3}::bigint AND tipo = ${TIPO_DO_AVISO}`.execute(db).then((q) => q.rows[0]!.n)).toBe(0);
  });

  it("pela matrícula também (a mesma pessoa, a mesma contagem); numa rajada, um bloqueio e um aviso; a contagem presa no limite também avisa", async () => {
    const x = await pessoaCom("dono");
    const { matricula } = await db.selectFrom("usuario").select("matricula").where("id", "=", x.id).executeTakeFirstOrThrow();
    const desdeAviso = await ultimoIdDoAviso();
    expect(await errarSenha(String(matricula), 5)).toEqual([401, 401, 401, 401, 429]);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => [a.resumo, a.repeticoes])).toEqual([[["login_bloqueado", true, null, x.id], 0]]);
    // Rajada depois dos 15 minutos: no máximo 5 senhas conferidas; o bloqueio é marcado uma vez só (pelo 5º erro, ou por
    // um pedido da rajada que chega com a contagem já no limite), e é um aviso (aqui, uma repetição) uma vez só.
    await bloqueioPassou(x.id);
    const st = await Promise.all(Array.from({ length: 12 }, () => r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login: x.login, senha: "senha-errada-de-teste" })).then((q) => q.status)));
    expect(st.filter((c) => c === 401).length).toBeGreaterThanOrEqual(4);
    expect(st.filter((c) => c === 401).length).toBeLessThanOrEqual(5);
    expect(st.filter((c) => c === 429)).toHaveLength(12 - st.filter((c) => c === 401).length);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => a.repeticoes)).toEqual([1]);
    // A contagem presa no limite sem bloqueio marcado (o pedido do 5º erro caiu no meio): o próximo pedido bloqueia e avisa.
    await bloqueioPassou(x.id);
    await sql`UPDATE usuario SET senha_erros = 5, senha_bloqueada_ate = NULL WHERE id = ${x.id}`.execute(db);
    expect((await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login: x.login, senha: SENHA_DO_CADASTRO }))).status).toBe(429);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => a.repeticoes)).toEqual([2]);
  });
});

describe("4ª rodada: a janela do aviso de login bloqueado é de 24 h (o bloqueio dura 15 minutos)", () => {
  it("o aviso não visto de 30 minutos atrás recebe o bloqueio novo; o de 25 horas atrás, não (abre outro)", async () => {
    const avisoVelho = async (para: number, alvo: number, idade: string) =>
      (
        await sql<{ id: string }>`
          INSERT INTO aviso (criado_em, unidade_id, para_cargos, tipo, texto, prioridade, natureza, para_usuario_id, expira_em, dados)
          VALUES (now() - ${idade}::interval, ${unidadeId}, ${sql.val([...CARGOS])}::text[], ${TIPO_DO_AVISO}, 'aviso de teste', 'urgente', 'alerta', ${para},
                  now() + interval '7 days', ${JSON.stringify({ operacao: "login_bloqueado", alvoId: alvo, autorId: null, recusada: true })}::jsonb)
          RETURNING id::text AS id`.execute(db)
      ).rows[0]!.id;
    const x = await pessoaCom("dono");
    const desdeAviso = await ultimoIdDoAviso();
    const meiaHora = await avisoVelho(x.id, x.id, "30 minutes");
    expect(await errarSenha(x.login, 5)).toEqual([401, 401, 401, 401, 429]);
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => [a.id === meiaHora, a.repeticoes])).toEqual([[true, 1]]);
    const y = await pessoaCom("dono");
    const desde2 = await ultimoIdDoAviso();
    const ontem = await avisoVelho(y.id, y.id, "25 hours");
    expect(await errarSenha(y.login, 5)).toEqual([401, 401, 401, 401, 429]);
    expect((await avisosComRepeticoes(desde2, y.id)).map((a) => [a.id === ontem, a.resumo, a.repeticoes])).toEqual([
      [true, ["login_bloqueado", true, null, y.id], 0],
      [false, ["login_bloqueado", true, null, y.id], 0],
    ]);
  });
});

describe("4ª rodada: dois avisos de bloqueio ao mesmo tempo", () => {
  it("esperam a trava do agrupamento e viram um aviso e uma repetição", async () => {
    const x = await pessoaCom("dono");
    const desdeAviso = await ultimoIdDoAviso();
    const chave = `aviso_do_socio:bloqueio:${x.id}`;
    await db.connection().execute(async (c) => {
      await sql`SELECT pg_advisory_lock(hashtext(${chave}))`.execute(c);
      const pedidos: Promise<void>[] = [];
      try {
        pedidos.push(avisarBloqueioDoLogin(db, x.id, 15), avisarBloqueioDoLogin(db, x.id, 15));
        for (let i = 0; ; i++) {
          const n = await esperandoNaTrava(c, chave);
          if (n >= 2) break;
          if (i > 200) throw new Error("os dois avisos deviam estar esperando a trava do agrupamento");
          await new Promise((ok) => setTimeout(ok, 25));
        }
      } finally {
        await sql`SELECT pg_advisory_unlock(hashtext(${chave}))`.execute(c);
      }
      await Promise.all(pedidos);
    });
    expect((await avisosComRepeticoes(desdeAviso, x.id)).map((a) => [a.resumo, a.repeticoes])).toEqual([[["login_bloqueado", true, null, x.id], 1]]);
  });
});

describe("4ª rodada: zerar o segundo fator pelo terminal do servidor (erp zerar-segundo-fator; H6 da decisão 0011)", () => {
  it("o sócio investidor único que perdeu o celular: segredo zerado, sessões encerradas, auditoria sem autor e aviso aos sócios investidores, sem agrupar", async () => {
    const x = await pessoaCom("dono");
    const outro = await pessoaCom("dono");
    const ex = await entrarComo(x.login, SENHA_DO_CADASTRO);
    expect(await totpDe(x.id)).not.toBeNull();
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    // Com o login em maiúsculas e espaços (como alguém digita no terminal).
    expect(await zerarSegundoFatorPeloServidor(db, `  ${x.login.toUpperCase()} `)).toMatchObject({ id: x.id, login: x.login });
    expect(await totpDe(x.id)).toBeNull();
    expect(await sessaoVale(ex.cookie)).toBe(false);
    const aud = await sql<{ usuario_id: number | null; resultado: string; detalhes: unknown }>`
      SELECT usuario_id, resultado, detalhes FROM auditoria WHERE id > ${desde}::bigint AND acao = 'segundo_fator.reiniciar' AND alvo_id = ${String(x.id)} ORDER BY id`.execute(db);
    expect(aud.rows).toEqual([{ usuario_id: null, resultado: "permitido", detalhes: { operacao: "reiniciar_segundo_fator", via: "terminal_do_servidor" } }]);
    expect(await zerarSegundoFatorPeloServidor(db, x.login)).toMatchObject({ id: x.id });
    for (const p of [x.id, outro.id]) {
      const l = await avisosDoSocioDesde(desdeAviso, p);
      expect(l.map((a) => [a.operacao, a.recusada, a.autorId, a.alvoId, a.prioridade]), String(p)).toEqual([
        ["reiniciar_segundo_fator", false, null, x.id, "urgente"],
        ["reiniciar_segundo_fator", false, null, x.id, "urgente"],
      ]);
      expect(l[0]!.texto).toMatch(/^Sócio investidor: pelo terminal do servidor \(comando erp zerar-segundo-fator\), o segundo fator .+ foi zerado e as sessões abertas dele foram encerradas, em /);
    }
    // E ele entra de novo, configurando o autenticador.
    await entrarComo(x.login, SENHA_DO_CADASTRO);
    expect(await totpDe(x.id)).not.toBeNull();
  });

  it("login que não existe, desligado ou só números (matrícula): recusa, nada muda, nada na auditoria nem no sino", async () => {
    const d = await pessoaCom("atendente", "dono");
    await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${d.id}` }).where("id", "=", d.id).execute();
    expect((await desligar(dono.cookie, d.id)).status).toBe(200);
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    await expect(zerarSegundoFatorPeloServidor(db, `ninguem.${s}`)).rejects.toMatchObject({ codigo: "nao_encontrado" });
    await expect(zerarSegundoFatorPeloServidor(db, d.login)).rejects.toMatchObject({ codigo: "conflito", message: expect.stringContaining("está desligado") });
    for (const ruim of ["12345", "", "maria silva", "-x", "a;b"]) await expect(zerarSegundoFatorPeloServidor(db, ruim), ruim).rejects.toMatchObject({ codigo: "dados_invalidos" });
    expect(await totpDe(d.id)).toBe(`segredo-de-teste-${s}-${d.id}`);
    expect(await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE id > ${desde}::bigint AND acao = 'segundo_fator.reiniciar'`.execute(db).then((q) => q.rows[0]!.n)).toBe(0);
    expect(await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE id > ${desdeAviso}::bigint AND tipo = ${TIPO_DO_AVISO}`.execute(db).then((q) => q.rows[0]!.n)).toBe(0);
  });
});

// ---------------------------------------------------------------- revisão do PR 366: H7, a quarentena do Programador

const novaSenhaDe = (cookie: string, id: number) => r.definirNovaSenhaDoUsuario(req(`/api/usuarios/${id}/nova-senha`, "POST", cookie, {}), { id: String(id) });
/** Simula, no banco, que o cargo `cargo` da pessoa foi dado há `horas` horas (só para o teste). */
async function cargoHa(id: number, cargo: string, horas: number) {
  await sql`UPDATE usuario_perfil SET criado_em = now() - make_interval(hours => ${horas}::int) WHERE usuario_id = ${id} AND perfil_codigo = ${cargo} AND removido_em IS NULL`.execute(db);
}

describe("revisão do PR 366: H7, a quarentena também para o Programador novo (decisão 0011)", () => {
  it("a conta em quarentena não cria, não dá e não readmite ninguém com o cargo de Programador: 403, nada muda, auditoria e aviso; passadas as 24 h, dá", async () => {
    const f = await contaEmQuarentena();
    const c = await pessoaCom("caixa");
    const ex = await pessoaCom("caixa");
    expect((await desligar(dono.cookie, ex.id)).status).toBe(200);
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    const novo = await criar(f.cookie, "programador");
    expect(novo.resp.status).toBe(403);
    expect(((await novo.resp.json()) as { mensagem: string }).mensagem).toContain("não dá o cargo de Programador");
    expect(await db.selectFrom("usuario").select("id").where("login", "=", novo.login).executeTakeFirst()).toBeUndefined();
    expect((await dar(f.cookie, c.id, "programador")).status).toBe(403);
    expect(await cargosDe(c.id)).toEqual(["caixa"]);
    expect((await criar(f.cookie, "programador", { cpf: ex.cpf, readmitir: true })).resp.status).toBe(403);
    expect(await ativo(ex.id)).toBe(false);
    expect(await recusasDesde(desde, f.id)).toEqual([
      { alvoId: null, operacao: "criar", motivo: "socio_investidor_em_quarentena" },
      { alvoId: String(c.id), operacao: "dar_cargo", motivo: "socio_investidor_em_quarentena" },
      { alvoId: String(ex.id), operacao: "readmitir", motivo: "socio_investidor_em_quarentena" },
    ]);
    // O sócio investidor de verdade é avisado das tentativas com pessoa mexida.
    expect(resumo(await avisosDoSocioDesde(desdeAviso, dono.id))).toEqual([
      ["dar_cargo", true, f.id, c.id],
      ["readmitir", true, f.id, ex.id],
    ]);
    // Passadas as 24 h, dá (com aviso).
    await cargoDeSocioHa(f.id, 25);
    expect((await dar(f.cookie, c.id, "programador")).status).toBe(200);
    expect(resumo(await avisosDoSocioDesde(desdeAviso, dono.id)).at(-1)).toEqual(["dar_cargo", false, f.id, c.id]);
  });

  it("criar, dar e readmitir com o cargo de Programador avisam na hora todos os sócios investidores e a pessoa, como o de sócio investidor", async () => {
    const outro = await pessoaCom("dono");
    const c = await pessoaCom("caixa");
    const ex = await pessoaCom("caixa");
    expect((await desligar(dono.cookie, ex.id)).status).toBe(200);
    const desdeAviso = await ultimoIdDoAviso();
    const novo = await criar(dono.cookie, "programador");
    expect(novo.resp.status).toBe(201);
    const { id: novoId } = (await novo.resp.json()) as { id: number };
    expect((await dar(dono.cookie, c.id, "programador")).status).toBe(200);
    expect((await criar(dono.cookie, "programador", { cpf: ex.cpf, readmitir: true })).resp.status).toBe(201);
    const esperado = [
      ["criar", false, dono.id, novoId],
      ["dar_cargo", false, dono.id, c.id],
      ["readmitir", false, dono.id, ex.id],
    ];
    for (const p of [dono.id, outro.id]) expect(resumo(await avisosDoSocioDesde(desdeAviso, p)), String(p)).toEqual(esperado);
    const textos = (await avisosDoSocioDesde(desdeAviso, outro.id)).map((a) => a.texto);
    expect(textos[0]).toContain("com o cargo de Programador");
    expect(textos[1]).toContain("deu o cargo de Programador a ");
    // A pessoa mexida também recebe o dela.
    expect(resumo(await avisosDoSocioDesde(desdeAviso, c.id))).toEqual([["dar_cargo", false, dono.id, c.id]]);
  });

  it("o Programador novo espera 24 h para mexer em quem é sócio investidor (zerar, senha, código, desligar, cargo): 403, nada muda, auditoria e aviso; no resto, age; passadas as 24 h, age", async () => {
    const p = await pessoaCom("programador");
    const ep = await entrarComo(p.login, SENHA_DO_CADASTRO);
    const x = await pessoaCom("atendente", "dono");
    await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${x.id}` }).where("id", "=", x.id).execute();
    const senhaAntes = (await db.selectFrom("usuario").select("senha_hash").where("id", "=", x.id).executeTakeFirstOrThrow()).senha_hash;
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    const z = await zerarSegundoFator(ep.cookie, x.id);
    expect(z.status).toBe(403);
    expect(((await z.json()) as { mensagem: string }).mensagem).toContain("cargo de Programador há menos de 24 horas");
    expect((await novaSenhaDe(ep.cookie, x.id)).status).toBe(403);
    expect((await definirCodigoDe(ep.cookie, x.id, "4827")).status).toBe(403);
    expect((await tirar(ep.cookie, x.id, "atendente")).status).toBe(403);
    expect((await dar(ep.cookie, x.id, "contador")).status).toBe(403);
    expect((await desligar(ep.cookie, x.id)).status).toBe(403);
    // Nada mudou.
    expect(await totpDe(x.id)).toBe(`segredo-de-teste-${s}-${x.id}`);
    expect((await db.selectFrom("usuario").select("senha_hash").where("id", "=", x.id).executeTakeFirstOrThrow()).senha_hash).toBe(senhaAntes);
    expect((await codigoDe(x.id)).codigo_hash).toBeNull();
    expect(await cargosDe(x.id)).toEqual(["atendente", "dono"]);
    expect(await ativo(x.id)).toBe(true);
    // Auditoria, com o motivo em cada ação.
    const motivos = (
      await sql<{ acao: string; detalhes: { operacao: string; motivo: string } }>`
        SELECT acao, detalhes FROM auditoria WHERE id > ${desde}::bigint AND usuario_id = ${p.id} AND resultado = 'recusado' ORDER BY id`.execute(db)
    ).rows.map((l) => [l.acao, l.detalhes.operacao, l.detalhes.motivo]);
    expect(motivos).toEqual([
      ["segundo_fator.reiniciar", "reiniciar_segundo_fator", "programador_em_quarentena"],
      ["usuarios.nova_senha", "definir_senha", "programador_em_quarentena"],
      ["codigo.definir", "definir_codigo", "programador_em_quarentena"],
      ["usuarios.gerenciar", "tirar_cargo", "programador_em_quarentena"],
      ["usuarios.gerenciar", "dar_cargo", "programador_em_quarentena"],
      ["usuarios.gerenciar", "desligar", "programador_em_quarentena"],
    ]);
    // Os sócios investidores sabem de cada tentativa.
    expect(resumo(await avisosDoSocioDesde(desdeAviso, dono.id)).map((a) => [a[0], a[1], a[2]])).toEqual([
      ["reiniciar_segundo_fator", true, p.id],
      ["definir_senha", true, p.id],
      ["definir_codigo", true, p.id],
      ["tirar_cargo", true, p.id],
      ["dar_cargo", true, p.id],
      ["desligar", true, p.id],
    ]);
    // Em quem não é sócio nem Programador, o programador novo age (desligar); senha nova, para ninguém (2ª rodada).
    const c = await pessoaCom("caixa");
    expect((await novaSenhaDe(ep.cookie, c.id)).status).toBe(403);
    expect((await desligar(ep.cookie, c.id)).status).toBe(200);
    // Passadas as 24 h (simuladas no banco), age também no sócio investidor, com aviso.
    await cargoHa(p.id, "programador", 25);
    expect((await zerarSegundoFator(ep.cookie, x.id)).status).toBe(200);
    expect(await totpDe(x.id)).toBeNull();
    expect(resumo(await avisosDoSocioDesde(desdeAviso, dono.id)).at(-1)).toEqual(["reiniciar_segundo_fator", false, p.id, x.id]);
  });
});

describe("2ª rodada da revisão do PR 366: H7 protege também o Programador e o sócio gerente (o caminho pela conta do Programador antigo)", () => {
  it("o Programador novo não toma a conta do Programador antigo: zerar o segundo fator e definir a senha dele dão 403 (e nas outras ações sobre sócio ou Programador também); passadas as 24 h, zera, com aviso", async () => {
    // O Programador antigo (fora da quarentena) e o sócio investidor que seria o alvo final.
    const antigo = await pessoaCom("programador");
    await cargoHa(antigo.id, "programador", 25);
    await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${antigo.id}` }).where("id", "=", antigo.id).execute();
    const senhaAntes = (await db.selectFrom("usuario").select("senha_hash").where("id", "=", antigo.id).executeTakeFirstOrThrow()).senha_hash;
    const ss = await pessoaCom("atendente", "gerente_geral");
    // O Programador novo A (em quarentena).
    const a = await pessoaCom("programador");
    const ea = await entrarComo(a.login, SENHA_DO_CADASTRO);
    const desde = await ultimoIdDaAuditoria();
    const desdeAviso = await ultimoIdDoAviso();
    // Passos do revisor: zerar o segundo fator do antigo e definir a senha dele. Os dois recusados.
    const z = await zerarSegundoFator(ea.cookie, antigo.id);
    expect(z.status).toBe(403);
    expect(((await z.json()) as { mensagem: string }).mensagem).toContain("cargo de Programador há menos de 24 horas");
    const nova = await novaSenhaDe(ea.cookie, antigo.id);
    expect(nova.status).toBe(403);
    expect(((await nova.json()) as { mensagem: string }).mensagem).toContain("não define senha nova para ninguém");
    // Nem as outras ações sobre o Programador antigo, nem sobre o sócio gerente.
    expect((await desligar(ea.cookie, antigo.id)).status).toBe(403);
    expect((await dar(ea.cookie, antigo.id, "caixa")).status).toBe(403);
    expect((await tirar(ea.cookie, ss.id, "atendente")).status).toBe(403);
    expect((await definirCodigoDe(ea.cookie, ss.id, "4827")).status).toBe(403);
    // Nada mudou: o antigo continua com o segundo fator, a senha e o acesso; o sócio gerente com os cargos.
    expect(await totpDe(antigo.id)).toBe(`segredo-de-teste-${s}-${antigo.id}`);
    expect((await db.selectFrom("usuario").select("senha_hash").where("id", "=", antigo.id).executeTakeFirstOrThrow()).senha_hash).toBe(senhaAntes);
    expect(await ativo(antigo.id)).toBe(true);
    expect(await cargosDe(antigo.id)).toEqual(["programador"]);
    expect(await cargosDe(ss.id)).toEqual(["atendente", "gerente_geral"]);
    const motivos = (
      await sql<{ acao: string; detalhes: { operacao: string; motivo: string } }>`
        SELECT acao, detalhes FROM auditoria WHERE id > ${desde}::bigint AND usuario_id = ${a.id} AND resultado = 'recusado' ORDER BY id`.execute(db)
    ).rows.map((l) => [l.detalhes.operacao, l.detalhes.motivo]);
    expect(motivos).toEqual(
      ["reiniciar_segundo_fator", "definir_senha", "desligar", "dar_cargo", "tirar_cargo", "definir_codigo"].map((o) => [o, "programador_em_quarentena"]),
    );
    // Os sócios investidores sabem de cada tentativa.
    expect(resumo(await avisosDoSocioDesde(desdeAviso, dono.id)).map((x) => [x[0], x[1], x[2]])).toEqual(
      ["reiniciar_segundo_fator", "definir_senha", "desligar", "dar_cargo", "tirar_cargo", "definir_codigo"].map((o) => [o, true, a.id]),
    );
    // Nas outras pessoas, A age (um caixa: código e desligar).
    const c = await pessoaCom("cozinheira");
    expect((await definirCodigoDe(ea.cookie, c.id, "4827")).status).toBe(200);
    expect((await desligar(ea.cookie, c.id)).status).toBe(200);
    // Passadas as 24 h, A zera o segundo fator do antigo, e todos os sócios investidores são avisados (Programador).
    await cargoHa(a.id, "programador", 25);
    const desdeAviso2 = await ultimoIdDoAviso();
    expect((await zerarSegundoFator(ea.cookie, antigo.id)).status).toBe(200);
    expect(resumo(await avisosDoSocioDesde(desdeAviso2, dono.id))).toEqual([["reiniciar_segundo_fator", false, a.id, antigo.id]]);
    expect(resumo(await avisosDoSocioDesde(desdeAviso2, antigo.id))).toEqual([["reiniciar_segundo_fator", false, a.id, antigo.id]]);
  });

  it("o sócio investidor em quarentena também não mexe no Programador antigo nem no sócio gerente (zerar, senha, código, cargo, desligar): 403 e aviso", async () => {
    const antigo = await pessoaCom("programador");
    await cargoHa(antigo.id, "programador", 25);
    const ss = await pessoaCom("atendente", "gerente_geral");
    const f = await contaEmQuarentena();
    const desde = await ultimoIdDaAuditoria();
    expect((await zerarSegundoFator(f.cookie, antigo.id)).status).toBe(403);
    expect((await novaSenhaDe(f.cookie, antigo.id)).status).toBe(403);
    expect((await desligar(f.cookie, antigo.id)).status).toBe(403);
    expect((await tirar(f.cookie, ss.id, "atendente")).status).toBe(403);
    expect((await definirCodigoDe(f.cookie, ss.id, "4827")).status).toBe(403);
    const motivos = (
      await sql<{ detalhes: { motivo: string } }>`SELECT detalhes FROM auditoria WHERE id > ${desde}::bigint AND usuario_id = ${f.id} AND resultado = 'recusado' ORDER BY id`.execute(db)
    ).rows.map((l) => l.detalhes.motivo);
    expect(motivos).toEqual(Array(5).fill("socio_investidor_em_quarentena"));
    expect(await ativo(antigo.id)).toBe(true);
  });

  it("zerar o segundo fator de um sócio gerente ou de um Programador avisa todos os sócios investidores e a pessoa; de um caixa, não", async () => {
    const ss = await pessoaCom("atendente", "gerente_geral");
    const p = await pessoaCom("programador");
    const adm = await pessoaCom("administrador");
    const desdeAviso = await ultimoIdDoAviso();
    for (const id of [ss.id, p.id, adm.id]) {
      await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${id}` }).where("id", "=", id).execute();
      expect((await zerarSegundoFator(dono.cookie, id)).status).toBe(200);
    }
    expect(resumo(await avisosDoSocioDesde(desdeAviso, dono.id))).toEqual([
      ["reiniciar_segundo_fator", false, dono.id, ss.id],
      ["reiniciar_segundo_fator", false, dono.id, p.id],
    ]);
    expect(resumo(await avisosDoSocioDesde(desdeAviso, p.id))).toEqual([["reiniciar_segundo_fator", false, dono.id, p.id]]);
    expect(await avisosDoSocioDesde(desdeAviso, adm.id)).toEqual([]);
  });

  it("quem está em quarentena não traz de volta quem foi Programador (o cargo que já saiu conta): 403, nada muda", async () => {
    const z = await pessoaCom("caixa", "programador");
    expect((await tirar(dono.cookie, z.id, "programador")).status).toBe(200);
    expect((await desligar(dono.cookie, z.id)).status).toBe(200);
    const a = await pessoaCom("programador");
    const ea = await entrarComo(a.login, SENHA_DO_CADASTRO);
    const desde = await ultimoIdDaAuditoria();
    expect((await criar(ea.cookie, "caixa", { cpf: z.cpf, readmitir: true })).resp.status).toBe(403);
    expect(await ativo(z.id)).toBe(false);
    expect(await recusasDesde(desde, a.id)).toEqual([{ alvoId: String(z.id), operacao: "readmitir", motivo: "programador_em_quarentena" }]);
    // Passada a quarentena, traz.
    await cargoHa(a.id, "programador", 25);
    expect((await criar(ea.cookie, "caixa", { cpf: z.cpf, readmitir: true })).resp.status).toBe(201);
  });

  it("a contagem recomeça: o Programador antigo desligado e readmitido como Programador volta à quarentena (403 no sócio investidor)", async () => {
    const p = await pessoaCom("programador");
    await cargoHa(p.id, "programador", 25);
    const x = await pessoaCom("atendente", "dono");
    const ep = await entrarComo(p.login, SENHA_DO_CADASTRO);
    await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${x.id}` }).where("id", "=", x.id).execute();
    expect((await zerarSegundoFator(ep.cookie, x.id)).status).toBe(200);
    // Desligado e readmitido como Programador pelo sócio investidor.
    expect((await desligar(dono.cookie, p.id)).status).toBe(200);
    const volta = await criar(dono.cookie, "programador", { cpf: p.cpf, readmitir: true });
    expect(volta.resp.status).toBe(201);
    const ev = await entrarComo(volta.login, SENHA_DO_CADASTRO);
    await db.updateTable("usuario").set({ totp_segredo: `segredo-de-teste-${s}-${x.id}` }).where("id", "=", x.id).execute();
    const desde = await ultimoIdDaAuditoria();
    expect((await zerarSegundoFator(ev.cookie, x.id)).status).toBe(403);
    expect(await totpDe(x.id)).toBe(`segredo-de-teste-${s}-${x.id}`);
    expect(await auditoriaDesde(desde, p.id, "segundo_fator.reiniciar")).toEqual([
      { alvoId: String(x.id), resultado: "recusado", operacao: "reiniciar_segundo_fator", motivo: "programador_em_quarentena" },
    ]);
  });
});

describe("revisão do PR 366, rodada 3: trocar o código do tablet de um sócio gerente ou de um Programador avisa", () => {
  it("o código de um sócio gerente e o de um Programador avisam todos os sócios investidores e a pessoa (sem o código no texto); o de uma cozinheira, não", async () => {
    const ss = await pessoaCom("atendente", "gerente_geral");
    const p = await pessoaCom("programador");
    const coz = await pessoaCom("cozinheira");
    const prog = await entrarComo("programador");
    const desdeAviso = await ultimoIdDoAviso();
    for (const id of [ss.id, p.id, coz.id]) expect((await definirCodigoDe(prog.cookie, id, "4827")).status, String(id)).toBe(200);
    expect(resumo(await avisosDoSocioDesde(desdeAviso, dono.id))).toEqual([
      ["definir_codigo", false, prog.id, ss.id],
      ["definir_codigo", false, prog.id, p.id],
    ]);
    expect(resumo(await avisosDoSocioDesde(desdeAviso, ss.id))).toEqual([["definir_codigo", false, prog.id, ss.id]]);
    expect(resumo(await avisosDoSocioDesde(desdeAviso, p.id))).toEqual([["definir_codigo", false, prog.id, p.id]]);
    expect(await avisosDoSocioDesde(desdeAviso, coz.id)).toEqual([]);
    // O código fica fora do texto. Procurado como número solto e fora da matrícula: o texto traz a matrícula da pessoa (da
    // sequência do banco, 4 algarismos: pode ser 4827 numa suíte grande) e o nome dela, com um sufixo sorteado ("a4827b").
    for (const a of await avisosDoSocioDesde(desdeAviso, dono.id))
      expect(a.texto.replace(/\(matrícula \d+\)/g, "(matrícula)")).not.toMatch(/(?<![\p{L}\d])4827(?![\p{L}\d])/u);
  });
});
