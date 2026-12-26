/**
 * A chave "Desconto de funcionário" pela API (decisão 0062): cada cargo da matriz entra de verdade (com o segundo fator
 * de quem tem) e chama POST /api/usuarios/[id]/desconto numa pessoa de verdade. Só sócio investidor, administrador e sócio
 * gerente mudam (200 e a chave muda, com o histórico); os outros recebem 403, a chave não muda e a recusa fica na
 * auditoria. A lista de funcionários devolve a chave. Contra PostgreSQL real, só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TOTP } from "otpauth";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { CARGOS, CONTADOR_SEM_OUTRO_CARGO, cpfFicticio, pode, semear, SENHA_DE_TESTE } from "@erp/dominio";
import * as r from "../src/servidor/rotas";

const BASE = "http://gestao.teste";
let db: Banco;
let alvoId: number;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");

function req(caminho: string, metodo: string, cookie?: string, corpo?: unknown) {
  const headers = new Headers();
  if (cookie) headers.set("cookie", cookie);
  if (corpo !== undefined) headers.set("content-type", "application/json");
  return new Request(BASE + caminho, { method: metodo, headers, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
}

/** Entra como a pessoa pela API; quem tem segundo fator configura e confirma (como em matriz-api.teste.ts). */
async function entrarComo(login: string): Promise<string> {
  const e = await r.entrarNaSessao(req("/api/sessao", "POST", undefined, { login, senha: SENHA_DE_TESTE }));
  expect(e.status, login).toBe(200);
  const cookie = (e.headers.get("set-cookie") ?? "").split(";")[0]!;
  const corpo = (await e.json()) as { segundoFator: string; id: number };
  if (corpo.segundoFator !== "pendente") return cookie;
  await db.updateTable("usuario").set({ totp_segredo: null, totp_pendente: null, totp_ultimo_passo: null }).where("id", "=", corpo.id).execute();
  const novo = await r.novoSegundoFator(req("/api/segundo-fator", "POST", cookie, {}));
  const { segredo } = (await novo.json()) as { segredo: string };
  const ok = await r.confirmarSegundo(req("/api/sessao/segundo-fator", "POST", cookie, { codigo: TOTP.generate({ secret: new TOTP({ secret: segredo }).secret }) }));
  expect(ok.status).toBe(200);
  return cookie;
}

const ligado = async () => (await sql<{ ligado: boolean }>`SELECT ligado FROM funcionario_desconto_chave WHERE usuario_id = ${alvoId}`.execute(db)).rows[0]!.ligado;
const mudar = (cookie: string, valor: boolean, id: number = alvoId) =>
  r.descontoDoUsuario(req(`/api/usuarios/${id}/desconto`, "POST", cookie, { ligado: valor }), { id: String(id) });

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await semear(db);
}, 60_000);
afterAll(() => db.destroy());

describe("POST /api/usuarios/[id]/desconto, cada cargo", () => {
  it.each(CARGOS)("%s", async (cargo) => {
    // Uma pessoa nova por cargo (atendente, "sim" pelo padrão), criada pelo sócio gerente pela API.
    const socio = await entrarComo("gerente.geral");
    const criado = await r.novoUsuario(req("/api/usuarios", "POST", socio, { cpf: cpfFicticio(), nome: `Alvo ${cargo} ${s}`, login: `alvo.desc.${cargo.replace("_", ".")}.${s}`, senha: SENHA_DE_TESTE, cargo: "atendente" }));
    expect(criado.status).toBe(201);
    alvoId = ((await criado.json()) as { id: number; desconto: { ligado: boolean } }).id;
    expect(await ligado()).toBe(true);

    const cookie = await entrarComo(cargo.replace("_", "."));
    const quem = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = ${cargo.replace("_", ".")}`.execute(db)).rows[0]!.id;
    const permitido = ["dono", "administrador", "gerente_geral", "programador"].includes(cargo);
    expect(pode(cargo, "funcionarios.desconto")).toBe(permitido);
    const resposta = await mudar(cookie, false);
    if (permitido) {
      expect(resposta.status, cargo).toBe(200);
      expect(await resposta.json()).toMatchObject({ ligado: false, origem: "gerencia" });
      expect(await ligado()).toBe(false);
      expect((await mudar(cookie, true)).status).toBe(200);
      expect(await ligado()).toBe(true);
      expect(
        (await sql<{ antes: boolean; depois: boolean; por: number }>`SELECT antes, depois, por FROM funcionario_desconto_chave_mudanca WHERE usuario_id = ${alvoId} ORDER BY id`.execute(db)).rows,
      ).toEqual([
        { antes: true, depois: false, por: quem },
        { antes: false, depois: true, por: quem },
      ]);
      // A própria chave: recusada (403), mesmo para quem pode mudar a dos outros.
      expect((await mudar(cookie, false, quem)).status).toBe(403);
    } else {
      expect(resposta.status, cargo).toBe(403);
      expect(await ligado()).toBe(true);
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM funcionario_desconto_chave_mudanca WHERE usuario_id = ${alvoId}`.execute(db)).rows[0]!.n).toBe(0);
      expect(
        (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${quem} AND acao = 'funcionarios.desconto' AND resultado = 'recusado' AND alvo_id = ${String(alvoId)}`.execute(db)).rows[0]!.n,
      ).toBe(1);
    }
    // Corpo inválido: 400 para quem pode; 403 para quem não pode (a permissão vem antes).
    const invalido = await r.descontoDoUsuario(req(`/api/usuarios/${alvoId}/desconto`, "POST", cookie, { ligado: "sim" }), { id: String(alvoId) });
    expect(invalido.status).toBe(permitido ? 400 : 403);
  });

  it("sem sessão: 401; a lista de funcionários traz a chave de cada pessoa", async () => {
    expect((await r.descontoDoUsuario(req(`/api/usuarios/${alvoId}/desconto`, "POST", undefined, { ligado: false }), { id: String(alvoId) })).status).toBe(401);
    const lista = (await (await r.verUsuarios(req("/api/usuarios", "GET", await entrarComo("supervisor")))).json()) as { id: number; login: string; desconto: { ligado: boolean } }[];
    expect(lista.find((u) => u.id === alvoId)!.desconto.ligado).toBe(true);
    expect(lista.find((u) => u.login === "contador")!.desconto.ligado).toBe(false);
  });

  it("o contador externo (migração 0084): ligar a chave dele dá 403 com a frase clara; nada muda; a lista diz \"não\" e por quê", async () => {
    const socio = await entrarComo("gerente.geral");
    const contador = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'contador'`.execute(db)).rows[0]!.id;
    const antes = (await sql<{ ligado: boolean }>`SELECT ligado FROM funcionario_desconto_chave WHERE usuario_id = ${contador}`.execute(db)).rows;
    const resposta = await mudar(socio, true, contador);
    expect(resposta.status).toBe(403);
    expect(await resposta.json()).toMatchObject({ erro: "sem_permissao", mensagem: "O contador externo não tem desconto de funcionário." });
    expect((await sql<{ ligado: boolean }>`SELECT ligado FROM funcionario_desconto_chave WHERE usuario_id = ${contador}`.execute(db)).rows).toEqual(antes);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM funcionario_desconto_chave_mudanca WHERE usuario_id = ${contador}`.execute(db)).rows[0]!.n).toBe(0);
    const lista = (await (await r.verUsuarios(req("/api/usuarios", "GET", socio))).json()) as { id: number; desconto: { ligado: boolean; contadorExterno: boolean } }[];
    expect(lista.find((u) => u.id === contador)!.desconto).toMatchObject({ ligado: false, contadorExterno: true });
  });

  it("contador com outro cargo (regra estrita, revisão do PR 343): desligar pode; ligar de novo dá 403 com a frase; a lista diz \"não\"", async () => {
    const socio = await entrarComo("gerente.geral");
    const criado = await r.novoUsuario(req("/api/usuarios", "POST", socio, { cpf: cpfFicticio(), nome: `Atendente e contador ${s}`, login: `alvo.desc.atendente.e.contador.${s}`, senha: SENHA_DE_TESTE, cargo: "atendente" }));
    expect(criado.status).toBe(201);
    const id = ((await criado.json()) as { id: number }).id;
    // Desde 26/12/2026 quem tem outro cargo não ganha o de contador (decisão 0041, item 9): 403 com a frase, nada gravado.
    const dar = await r.darCargoAoUsuario(req(`/api/usuarios/${id}/cargos`, "POST", socio, { cargo: "contador" }), { id: String(id) });
    expect(dar.status).toBe(403);
    expect(await dar.json()).toMatchObject({ erro: "sem_permissao", mensagem: CONTADOR_SEM_OUTRO_CARGO });
    expect((await sql<{ c: string }>`SELECT perfil_codigo AS c FROM usuario_perfil WHERE usuario_id = ${id} AND removido_em IS NULL`.execute(db)).rows).toEqual([{ c: "atendente" }]);
    // O dado antigo (de antes da regra), direto no banco: a regra estrita do desconto continua valendo para ele.
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por)
      SELECT ${id}, 'contador', unidade_id, criado_por FROM usuario_perfil WHERE usuario_id = ${id}`.execute(db);
    expect((await mudar(socio, false, id)).status).toBe(200);
    const resposta = await mudar(socio, true, id);
    expect(resposta.status).toBe(403);
    expect(await resposta.json()).toMatchObject({ erro: "sem_permissao", mensagem: "O contador externo não tem desconto de funcionário." });
    expect((await sql<{ ligado: boolean }>`SELECT ligado FROM funcionario_desconto_chave WHERE usuario_id = ${id}`.execute(db)).rows).toEqual([{ ligado: false }]);
    const lista = (await (await r.verUsuarios(req("/api/usuarios", "GET", socio))).json()) as { id: number; desconto: { ligado: boolean; contadorExterno: boolean } }[];
    expect(lista.find((u) => u.id === id)!.desconto).toMatchObject({ ligado: false, contadorExterno: true });
  });
});
