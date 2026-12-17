/**
 * Matrícula e CPF do funcionário pela API (decisão 0063), chamando as mesmas funções que o Next usa:
 * - POST /api/sessao aceita a matrícula ou o usuário (a mesma resposta e o mesmo limite);
 * - /api/eu devolve a matrícula de quem entrou;
 * - /api/usuarios: a matrícula para quem vê funcionários; o CPF (mascarado) só para quem cadastra e pode mexer na pessoa;
 * - /api/usuarios/[id]/cpf/ver (POST, com conferência de origem) e /api/usuarios/[id]/cpf (POST): ver inteiro e
 *   informar, por cargo (403 para os outros, registrado); GET ou outra origem não mostram nem gravam;
 * - criar com CPF de pessoa desligada: 409 com os dados da volta; com `readmitir`, 201 e a mesma matrícula.
 */
import { randomUUID } from "node:crypto";
import { TOTP } from "otpauth";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, type Banco } from "@erp/banco";
import { CARGOS, cpfFicticio, cpfFormatado, formatarMatricula, pode, QUEM_ATRIBUI, semear, SENHA_DE_TESTE } from "@erp/dominio";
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

/** Entra pela API (com o segundo fator, para quem exige). `login` pode ser a matrícula. */
async function entrarComo(login: string, senha = SENHA_DE_TESTE): Promise<string> {
  const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha }));
  expect(e.status, login).toBe(200);
  const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator !== "pendente") return cookie;
  await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
  const { segredo } = (await (await r.novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}))).json()) as { segredo: string };
  const ok = await r.confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo: TOTP.generate({ secret: new TOTP({ secret: segredo }).secret }) }));
  expect(ok.status).toBe(200);
  return cookie;
}
const loginDo = (cargo: string) => cargo.replace("_", ".");

async function criar(cookie: string, cargo: string, cpf = cpfFicticio(), extra: Record<string, unknown> = {}) {
  const login = `mapi.${s}.${++n}`;
  const resp = await r.novoUsuario(req("/api/usuarios", "POST", cookie, { nome: `Pessoa API ${s} ${n}`, login, senha: "uma-senha-longa-api", cargo, unidadeId, cpf, ...extra }));
  return { resp, login, cpf };
}

beforeAll(async () => {
  db = criarBanco(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste", 5);
  r.usarBanco(() => db);
  ({ unidadeId } = await semear(db));
});
afterAll(() => db.destroy());

describe("entrar pela API", () => {
  it("pela matrícula e pelo usuário: a mesma pessoa, e /api/eu mostra a matrícula", async () => {
    const adm = await entrarComo("administrador");
    const { resp, login } = await criar(adm, "atendente");
    expect(resp.status).toBe(201);
    const criada = (await resp.json()) as { id: number; matricula: number };
    for (const digitado of [formatarMatricula(criada.matricula), login]) {
      const cookie = await entrarComo(digitado, "uma-senha-longa-api");
      const eu = (await (await r.quemSouEu(req("/api/eu", "GET", cookie))).json()) as { id: number; matricula: number };
      expect([eu.id, eu.matricula]).toEqual([criada.id, criada.matricula]);
    }
    // Senha errada pela matrícula: a mesma mensagem genérica.
    const errada = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login: formatarMatricula(criada.matricula), senha: "nada-disso-aqui" }));
    expect(errada.status).toBe(401);
    expect(((await errada.json()) as { mensagem: string }).mensagem).toBe("Usuário ou senha incorretos.");
  });

  it("5 erros alternando matrícula e usuário: 429 pelos dois caminhos", async () => {
    const adm = await entrarComo("administrador");
    const { resp, login } = await criar(adm, "caixa");
    const { matricula } = (await resp.json()) as { matricula: number };
    const status: number[] = [];
    for (let i = 0; i < 5; i++) status.push((await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login: i % 2 ? login : String(matricula), senha: "errada-errada" }))).status);
    expect(status).toEqual([401, 401, 401, 401, 429]);
    for (const l of [login, formatarMatricula(matricula)]) expect((await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login: l, senha: "uma-senha-longa-api" }))).status).toBe(429);
  });
});

describe("CPF pela API, por cargo", () => {
  it("lista: matrícula para todos que veem funcionários; CPF mascarado só para quem cadastra e pode mexer na pessoa", async () => {
    const adm = await entrarComo("administrador");
    const { resp, cpf } = await criar(adm, "atendente");
    const alvo = (await resp.json()) as { id: number; matricula: number };
    for (const cargo of CARGOS) {
      const cookie = await entrarComo(loginDo(cargo));
      const l = await r.verUsuarios(req("/api/usuarios", "GET", cookie));
      if (!pode(cargo, "usuarios.ver")) {
        expect(l.status, cargo).toBe(403);
        continue;
      }
      const texto = await l.text();
      expect(texto, cargo).not.toContain(cpf);
      expect(texto, cargo).not.toContain(cpfFormatado(cpf));
      const pessoa = (JSON.parse(texto) as { id: number; matricula: number; cpf?: { mascarado: string } }[]).find((u) => u.id === alvo.id)!;
      expect(pessoa.matricula, cargo).toBe(alvo.matricula);
      const veCpf = pode(cargo, "usuarios.gerenciar") && (QUEM_ATRIBUI[cargo] as readonly string[]).includes("atendente");
      if (veCpf) expect(pessoa.cpf?.mascarado, cargo).toBe(`***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`);
      else expect(pessoa, cargo).not.toHaveProperty("cpf");
    }
  });

  it("ver inteiro e informar: 200 para quem cadastra; 403 registrado para os outros cargos", async () => {
    const adm = await entrarComo("administrador");
    const criado = await criar(adm, "atendente");
    let cpf = criado.cpf;
    const alvo = (await criado.resp.json()) as { id: number };
    const rota = `/api/usuarios/${alvo.id}/cpf`;
    for (const cargo of CARGOS) {
      const cookie = await entrarComo(loginDo(cargo));
      const ver = await r.verCpfDoFuncionario(req(`${rota}/ver`, "POST", cookie, {}), { id: String(alvo.id) });
      const permitido = pode(cargo, "usuarios.gerenciar");
      expect(ver.status, cargo).toBe(permitido ? 200 : 403);
      if (permitido) expect(((await ver.json()) as { cpf: string }).cpf).toBe(cpfFormatado(cpf));
      const novo = cpfFicticio();
      const mudar = await r.definirCpfDoFuncionario(req(rota, "POST", cookie, { cpf: novo }), { id: String(alvo.id) });
      expect(mudar.status, cargo).toBe(permitido ? 200 : 403);
      if (permitido) {
        expect(JSON.stringify(await mudar.json())).not.toContain(novo);
        cpf = novo;
      }
    }
    const recusas = await db.selectFrom("auditoria").select("acao").where("acao", "=", "usuarios.gerenciar").where("resultado", "=", "recusado").where("alvo_tipo", "=", "usuario").where("alvo_id", "=", String(alvo.id)).execute();
    expect(recusas.length).toBe(2 * CARGOS.filter((c) => !pode(c, "usuarios.gerenciar")).length);
  });

  it("Mostrar CPF é POST com conferência de origem: GET e POST de outro site são recusados e não gravam auditoria", async () => {
    const adm = await entrarComo("administrador");
    const alvo = (await (await criar(adm, "atendente")).resp.json()) as { id: number };
    const vistos = async () =>
      (
        await db
          .selectFrom("auditoria")
          .select("id")
          .where("acao", "=", "usuarios.gerenciar")
          .where("alvo_tipo", "=", "usuario")
          .where("alvo_id", "=", String(alvo.id))
          .where((eb) => eb(eb.ref("detalhes", "->>").key("operacao"), "=", "ver_cpf"))
          .execute()
      ).length;
    const rota = `/api/usuarios/${alvo.id}/cpf/ver`;
    // Um link (GET) ou um formulário de outro site (POST com Origin de fora) levariam o cookie Lax: nada é visto nem gravado.
    const porGet = await r.verCpfDoFuncionario(req(rota, "GET", adm), { id: String(alvo.id) });
    expect(porGet.status).toBe(400);
    const deFora = req(rota, "POST", adm, {});
    deFora.headers.set("origin", "https://outro-site.exemplo");
    const recusado = await r.verCpfDoFuncionario(deFora, { id: String(alvo.id) });
    expect(recusado.status).toBe(403);
    expect(await recusado.text()).not.toMatch(/\d{3}\.\d{3}\.\d{3}-\d{2}/);
    expect(await vistos()).toBe(0);
    // Do próprio aplicativo: mostra e grava.
    const daqui = req(rota, "POST", adm, {});
    daqui.headers.set("origin", BASE);
    expect((await r.verCpfDoFuncionario(daqui, { id: String(alvo.id) })).status).toBe(200);
    expect(await vistos()).toBe(1);
  });

  it("CPF inválido ou repetido: 400 e 409 sem repetir o número na resposta", async () => {
    const adm = await entrarComo("administrador");
    const { resp, cpf } = await criar(adm, "atendente");
    expect(resp.status).toBe(201);
    const repetido = await criar(adm, "atendente", cpf);
    expect(repetido.resp.status).toBe(409);
    expect(await repetido.resp.text()).not.toContain(cpf);
    const invalido = await criar(adm, "atendente", "123.456.789-00");
    expect(invalido.resp.status).toBe(400);
    const sem = await r.novoUsuario(req("/api/usuarios", "POST", adm, { nome: "Sem CPF API", login: `semcpf.api.${s}`, senha: "uma-senha-longa-api", cargo: "atendente", unidadeId }));
    expect(sem.status).toBe(400);
  });

  it("readmissão: 409 com os dados da volta; confirmando, 201 com a mesma matrícula", async () => {
    const adm = await entrarComo("administrador");
    const { resp, cpf } = await criar(adm, "caixa");
    const antes = (await resp.json()) as { id: number; matricula: number };
    expect((await r.desligar(req(`/api/usuarios/${antes.id}/desligar`, "POST", adm, {}), { id: String(antes.id) })).status).toBe(200);
    const aviso = await criar(adm, "atendente", cpf);
    expect(aviso.resp.status).toBe(409);
    const corpo = (await aviso.resp.json()) as { erro: string; mensagem: string; dados: { readmitir: { matricula: number } } };
    expect(corpo.dados.readmitir.matricula).toBe(antes.matricula);
    expect(JSON.stringify(corpo)).not.toContain(cpf);
    const volta = await criar(adm, "atendente", cpf, { readmitir: true });
    expect(volta.resp.status).toBe(201);
    expect(await volta.resp.json()).toMatchObject({ id: antes.id, matricula: antes.matricula, readmitida: true });
  });
});
