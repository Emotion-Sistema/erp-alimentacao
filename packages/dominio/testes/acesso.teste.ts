import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  atorDaSessao, podeAtribuir, cpfFicticio, criarUsuario, desligarUsuario, entrar, ErroDeRegra, listarUsuarios, pode, sair, SENHA_DE_TESTE, CARGOS, PERMISSOES,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let unidadeId: number;
const origem = { ip: "127.0.0.1", agente: "teste" };

beforeAll(async () => {
  db = bancoDeTeste();
  ({ unidadeId } = await prepararDados(db));
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

const ultimaAuditoria = (acao: string) =>
  db.selectFrom("auditoria").selectAll().where("acao", "=", acao).orderBy("id", "desc").executeTakeFirstOrThrow();

describe("matriz de cargos (base da E02)", () => {
  it("caixa e gerente não acessam o financeiro; os sócios, administrador e financeiro acessam", () => {
    expect(pode("caixa", "financeiro.ver")).toBe(false);
    expect(pode("gerente", "financeiro.ver")).toBe(false);
    for (const c of ["dono", "gerente_geral", "administrador", "financeiro"]) expect(pode(c, "financeiro.ver")).toBe(true);
  });
  it("cargo desconhecido ou lista vazia não dá permissão nenhuma", () => {
    expect(pode("hacker", "usuarios.ver")).toBe(false);
    expect(pode(null, "usuarios.ver")).toBe(false);
  });
  it("todo cargo tem entrada na matriz", () => {
    for (const c of CARGOS) expect(PERMISSOES[c]).toBeDefined();
  });
});

describe("entrar e sair", () => {
  it("senha certa cria sessão; o token não é gravado no banco", async () => {
    const r = await entrar(db, { login: "caixa", senha: SENHA_DE_TESTE }, origem);
    expect(r.ator.cargos).toEqual(["caixa"]);
    const gravado = await db.selectFrom("sessao").select("id").where("id", "=", r.token).executeTakeFirst();
    expect(gravado).toBeUndefined();
    expect(await atorDaSessao(db, r.token)).not.toBeNull();
  });

  it("senha errada e login inexistente: mesma mensagem, os dois registrados, sem gravar o texto digitado", async () => {
    const antes = await db.selectFrom("auditoria").select((eb) => eb.fn.max("id").as("max")).executeTakeFirstOrThrow();
    const e1 = await erroDe(entrar(db, { login: "caixa", senha: "errada-errada" }, origem));
    const e2 = await erroDe(entrar(db, { login: "talvez-uma-senha-digitada", senha: "errada-errada" }, origem));
    expect(e1.codigo).toBe("nao_autenticado");
    expect(e2.message).toBe(e1.message);
    const novos = await db.selectFrom("auditoria").selectAll().where("id", ">", antes.max ?? "0").orderBy("id").execute();
    expect(novos.map((n) => [n.acao, n.resultado, n.detalhes.motivo])).toEqual([
      ["sessao.entrar", "falhou", "senha"],
      ["sessao.entrar", "falhou", "login_inexistente"],
    ]);
    expect(JSON.stringify(novos[1]!.detalhes)).not.toContain("talvez-uma-senha-digitada");
  });

  it("sair revoga a sessão", async () => {
    const r = await entrar(db, { login: "atendente", senha: SENHA_DE_TESTE }, origem);
    await sair(db, r.ator);
    expect(await atorDaSessao(db, r.token)).toBeNull();
  });

  it("sessão expirada não vale", async () => {
    const r = await entrar(db, { login: "atendente", senha: SENHA_DE_TESTE }, origem);
    await db.updateTable("sessao").set({ expira_em: new Date(Date.now() - 1000) }).where("id", "=", r.ator.sessaoId).execute();
    expect(await atorDaSessao(db, r.token)).toBeNull();
  });

  it("funcionário desligado perde o acesso na hora: sessões revogadas no banco e registro na auditoria", async () => {
    const adm = await atorDoCargo(db, "administrador");
    const u = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: "Pessoa Desligada", login: "desligada", senha: "uma-senha-longa", cargo: "atendente", unidadeId });
    const r = await entrar(db, { login: "desligada", senha: "uma-senha-longa" }, origem);
    await desligarUsuario(db, adm, u.id);
    expect(await atorDaSessao(db, r.token)).toBeNull();
    const abertas = await db.selectFrom("sessao").select("id").where("usuario_id", "=", u.id).where("revogada_em", "is", null).execute();
    expect(abertas).toHaveLength(0); // reativar depois não ressuscita sessão antiga
    const data = (await db.selectFrom("usuario").select("desligado_em").where("id", "=", u.id).executeTakeFirstOrThrow()).desligado_em;
    expect((await erroDe(desligarUsuario(db, adm, u.id))).codigo).toBe("conflito"); // não sobrescreve a data
    const depois = (await db.selectFrom("usuario").select("desligado_em").where("id", "=", u.id).executeTakeFirstOrThrow()).desligado_em;
    expect(depois).toEqual(data);
    const a = await ultimaAuditoria("usuarios.gerenciar");
    expect([a.resultado, a.alvo_id, a.detalhes.operacao]).toEqual(["permitido", String(u.id), "desligar"]);
    expect((await erroDe(entrar(db, { login: "desligada", senha: "uma-senha-longa" }, origem))).codigo).toBe("nao_autenticado");
  });
});

describe("permissão conferida no servidor", () => {
  it("sem sessão: recusado e registrado", async () => {
    expect((await erroDe(listarUsuarios(db, null))).codigo).toBe("nao_autenticado");
    const a = await ultimaAuditoria("usuarios.ver");
    expect([a.resultado, a.usuario_id, a.detalhes.motivo]).toEqual(["recusado", null, "sem_sessao"]);
  });

  it("atendente não lista usuários, e a recusa fica na auditoria", async () => {
    const atendente = await atorDoCargo(db, "atendente");
    expect((await erroDe(listarUsuarios(db, atendente))).codigo).toBe("sem_permissao");
    const a = await ultimaAuditoria("usuarios.ver");
    expect(a.resultado).toBe("recusado");
    expect(a.usuario_id).toBe(atendente.usuarioId);
  });

  it("gerente lista usuários", async () => {
    const lista = await listarUsuarios(db, await atorDoCargo(db, "gerente"));
    expect(lista.length).toBeGreaterThanOrEqual(CARGOS.length);
  });

  it("gerente não cria financeiro, dono nem administrador: recusa registrada e nada criado", async () => {
    const gerente = await atorDoCargo(db, "gerente");
    for (const cargo of ["financeiro", "dono", "administrador"]) {
      const login = `gerente.cria.${cargo}`;
      const e = await erroDe(criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: "Tentativa", login, senha: "uma-senha-longa", cargo, unidadeId }));
      expect(e.codigo).toBe("sem_permissao");
      const a = await ultimaAuditoria("usuarios.gerenciar");
      expect([a.resultado, a.usuario_id, a.detalhes.motivo]).toEqual(["recusado", gerente.usuarioId, `cargo_${cargo}`]);
      expect(await db.selectFrom("usuario").select("id").where("login", "=", login).executeTakeFirst()).toBeUndefined();
    }
    // O sócio gerente dá o mesmo que o administrador: tudo menos o sócio investidor (decisão 0041).
    const socio = await atorDoCargo(db, "gerente_geral");
    const e = await erroDe(criarUsuario(db, socio, { cpf: cpfFicticio(), nome: "Tentativa", login: "socio.cria.dono", senha: "uma-senha-longa", cargo: "dono", unidadeId }));
    expect(e.codigo).toBe("sem_permissao");
    expect(await db.selectFrom("usuario").select("id").where("login", "=", "socio.cria.dono").executeTakeFirst()).toBeUndefined();
  });

  it("cargo inventado nunca é atribuído", () => {
    expect(podeAtribuir("dono", ["cargo_inventado"])).toBe(false);
    expect(podeAtribuir("cargo_inventado", ["caixa"])).toBe(false);
    expect(podeAtribuir(null, ["caixa"])).toBe(false);
  });

  it("gerente não desliga administrador, e ninguém desliga a si mesmo", async () => {
    const gerente = await atorDoCargo(db, "gerente");
    const adm = await atorDoCargo(db, "administrador");
    expect((await erroDe(desligarUsuario(db, gerente, adm.usuarioId))).codigo).toBe("sem_permissao");
    const recusa = await ultimaAuditoria("usuarios.gerenciar");
    expect([recusa.resultado, recusa.usuario_id, recusa.detalhes.motivo]).toEqual(["recusado", gerente.usuarioId, "cargo_acima"]);
    expect((await erroDe(desligarUsuario(db, adm, adm.usuarioId))).codigo).toBe("sem_permissao");
    expect(await atorDaSessao(db, null)).toBeNull();
    const ainda = await db.selectFrom("usuario").select("ativo").where("id", "=", adm.usuarioId).executeTakeFirstOrThrow();
    expect(ainda.ativo).toBe(true);
  });

  it("login repetido é recusado e senha curta é recusada", async () => {
    const adm = await atorDoCargo(db, "administrador");
    expect((await erroDe(criarUsuario(db, adm, { cpf: cpfFicticio(), nome: "Repetido", login: "CAIXA", senha: "uma-senha-longa", cargo: "caixa", unidadeId }))).codigo).toBe("conflito");
    expect((await erroDe(criarUsuario(db, adm, { cpf: cpfFicticio(), nome: "Curta", login: "curta", senha: "123", cargo: "caixa", unidadeId }))).codigo).toBe("dados_invalidos");
  });
});

describe("auditoria só de inserção (RC-17)", () => {
  it("alterar ou apagar um registro é recusado pelo banco", async () => {
    const a = await ultimaAuditoria("sessao.entrar");
    await expect(sql`UPDATE auditoria SET acao = 'x' WHERE id = ${a.id}`.execute(db)).rejects.toThrow(/não pode ser alterado/);
    await expect(sql`DELETE FROM auditoria WHERE id = ${a.id}`.execute(db)).rejects.toThrow(/não pode ser alterado/);
    await expect(sql`TRUNCATE auditoria`.execute(db)).rejects.toThrow(/não pode ser alterado/);
  });
});
