/**
 * Matrícula e CPF do funcionário (decisão 0063; migração 0081), contra PostgreSQL real:
 * - entrar pela matrícula ou pelo usuário (a senha continua obrigatória; a matrícula identifica, não autoriza);
 * - a senha errada pelos dois caminhos soma no MESMO limite (por pessoa) e o segundo fator vale pelos dois;
 * - a matrícula é dada pelo banco, única, e não muda;
 * - CPF: obrigatório no cadastro novo, repetido em pessoa ativa é recusado, a pessoa desligada que volta com o mesmo CPF
 *   recupera a mesma matrícula (e a gestão é avisada antes);
 * - o CPF não aparece em registro (auditoria, console) nem inteiro na lista; quem só vê funcionários não recebe o CPF;
 * - o papel da loja (`erp_loja`) e as visões do site não leem a matrícula nem o CPF.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  atorDaEstacao,
  atorDaSessao,
  cadastrarEstacao,
  confirmarSegundoFator,
  cpfFicticio,
  cpfFormatado,
  criarUsuario,
  darCargo,
  definirCodigo,
  definirCpfDoUsuario,
  desligarUsuario,
  entrar,
  entrarNaEstacao,
  ErroDeRegra,
  exigir,
  formatarMatricula,
  iniciarSegundoFator,
  listarUsuarios,
  revogarEstacao,
  telaDaEstacao,
  verCpfDoUsuario,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, codigoAgora, prepararDados } from "./apoio";

let db: Banco;
let unidadeId: number;
let adm: Ator;
const origem = { ip: "127.0.0.1", agente: "teste" };
const SENHA = "uma-senha-longa-matricula";
const s = randomUUID().slice(0, 6);
let n = 0;

beforeAll(async () => {
  db = bancoDeTeste();
  ({ unidadeId } = await prepararDados(db));
  adm = await atorDoCargo(db, "administrador");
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

async function novaPessoa(cargo = "atendente", cpf = cpfFicticio(), quem: Ator = adm) {
  const login = `mat.${s}.${++n}`;
  const u = await criarUsuario(db, quem, { nome: `Pessoa Matrícula ${s} ${n}`, login, senha: SENHA, cargo, unidadeId, cpf });
  return { ...u, login, cpf };
}

describe("entrar pela matrícula ou pelo usuário", () => {
  it("a matrícula (com ou sem os zeros) e o usuário levam à mesma pessoa; a senha continua obrigatória", async () => {
    const p = await novaPessoa();
    expect(p.matricula).toBeGreaterThan(0);
    for (const digitado of [formatarMatricula(p.matricula), String(p.matricula), ` ${p.matricula} `, p.login, p.login.toUpperCase()]) {
      const r = await entrar(db, { login: digitado, senha: SENHA }, origem);
      expect(r.ator.usuarioId, digitado).toBe(p.id);
      expect(r.ator.matricula).toBe(p.matricula);
    }
    // A matrícula identifica, não autoriza: sem a senha certa não entra.
    expect((await erroDe(entrar(db, { login: formatarMatricula(p.matricula), senha: "senha-errada-qualquer" }, origem))).codigo).toBe("nao_autenticado");
    expect((await erroDe(entrar(db, { login: formatarMatricula(p.matricula), senha: "" }, origem))).codigo).toBe("dados_invalidos");
    // A auditoria diz por qual caminho entrou.
    const vias = await db.selectFrom("auditoria").select(sql<string>`detalhes->>'via'`.as("via")).where("usuario_id", "=", p.id).where("acao", "=", "sessao.entrar").where("resultado", "=", "permitido").orderBy("id").execute();
    expect(vias.map((v) => v.via)).toEqual(["matricula", "matricula", "matricula", "usuario", "usuario"]);
  });

  it("matrícula que não existe: a mesma mensagem de usuário ou senha errados", async () => {
    const maior = (await sql<{ m: number }>`SELECT max(matricula) AS m FROM usuario`.execute(db)).rows[0]!.m;
    const e = await erroDe(entrar(db, { login: String(maior + 1000), senha: SENHA }, origem));
    expect([e.codigo, e.message]).toEqual(["nao_autenticado", "Usuário ou senha incorretos."]);
  });

  it("pessoa desligada não entra pela matrícula", async () => {
    const p = await novaPessoa();
    await desligarUsuario(db, adm, p.id);
    expect((await erroDe(entrar(db, { login: formatarMatricula(p.matricula), senha: SENHA }, origem))).codigo).toBe("nao_autenticado");
  });

  it("usuário novo precisa de uma letra (só números é matrícula)", async () => {
    const e = await erroDe(criarUsuario(db, adm, { nome: "Só Números", login: "123456", senha: SENHA, cargo: "atendente", unidadeId, cpf: cpfFicticio() }));
    expect(e.codigo).toBe("dados_invalidos");
    expect(e.message).toMatch(/pelo menos uma letra/);
  });
});

describe("limite de tentativas: por pessoa, pelos dois caminhos", () => {
  it("3 erros pelo usuário + 2 pela matrícula bloqueiam; bloqueada, nem a senha certa entra por nenhum dos dois", async () => {
    const p = await novaPessoa();
    const mat = formatarMatricula(p.matricula);
    for (let i = 0; i < 3; i++) expect((await erroDe(entrar(db, { login: p.login, senha: "errada-errada" }, origem))).codigo).toBe("nao_autenticado");
    expect((await erroDe(entrar(db, { login: mat, senha: "errada-errada" }, origem))).codigo).toBe("nao_autenticado");
    expect((await erroDe(entrar(db, { login: mat, senha: "errada-errada" }, origem))).codigo).toBe("bloqueado");
    expect((await erroDe(entrar(db, { login: mat, senha: SENHA }, origem))).codigo).toBe("bloqueado");
    expect((await erroDe(entrar(db, { login: p.login, senha: SENHA }, origem))).codigo).toBe("bloqueado");
    const regs = await db.selectFrom("auditoria").select(["resultado", "detalhes"]).where("usuario_id", "=", p.id).where("acao", "=", "sessao.entrar").orderBy("id").execute();
    expect(regs.map((r) => [r.resultado, r.detalhes.via, r.detalhes.motivo])).toEqual([
      ["falhou", "usuario", "senha"],
      ["falhou", "usuario", "senha"],
      ["falhou", "usuario", "senha"],
      ["falhou", "matricula", "senha"],
      ["falhou", "matricula", "senha"],
      ["recusado", "matricula", "bloqueado"],
      ["recusado", "usuario", "bloqueado"],
    ]);
  });

  it("rajada alternando os dois caminhos ao mesmo tempo: no máximo 5 conferências e bloqueia", async () => {
    const p = await novaPessoa();
    const mat = formatarMatricula(p.matricula);
    await Promise.allSettled(Array.from({ length: 12 }, (_, i) => entrar(db, { login: i % 2 ? mat : p.login, senha: "errada-errada" }, origem)));
    const falhas = await db.selectFrom("auditoria").select("id").where("usuario_id", "=", p.id).where("acao", "=", "sessao.entrar").where("resultado", "=", "falhou").execute();
    expect(falhas.length).toBe(5);
    expect((await erroDe(entrar(db, { login: mat, senha: SENHA }, origem))).codigo).toBe("bloqueado");
  });

  it("acertar por um caminho zera a contagem do outro", async () => {
    const p = await novaPessoa();
    for (let i = 0; i < 4; i++) await erroDe(entrar(db, { login: p.login, senha: "errada-errada" }, origem));
    await entrar(db, { login: formatarMatricula(p.matricula), senha: SENHA }, origem);
    expect((await db.selectFrom("usuario").select("senha_erros").where("id", "=", p.id).executeTakeFirstOrThrow()).senha_erros).toBe(0);
  });
});

describe("segundo fator pelos dois caminhos", () => {
  it("administrador entrando pela matrícula ou pelo usuário fica pendente até o código; o mesmo segredo vale pelos dois", async () => {
    const p = await novaPessoa("administrador");
    // Configura pelo caminho da matrícula.
    const r1 = await entrar(db, { login: formatarMatricula(p.matricula), senha: SENHA }, origem);
    expect(r1.ator.segundoFator).toBe("pendente");
    expect((await erroDe(exigir(db, r1.ator, "usuarios.ver"))).codigo).toBe("segundo_fator");
    const { segredo } = await iniciarSegundoFator(db, r1.ator);
    const ok1 = await confirmarSegundoFator(db, r1.ator, { codigo: codigoAgora(segredo) });
    expect(ok1.segundoFator).toBe("ok");
    await exigir(db, ok1, "usuarios.ver");
    // Pelo usuário: pendente de novo (outra sessão), e o código errado conta para a mesma pessoa.
    const r2 = await entrar(db, { login: p.login, senha: SENHA }, origem);
    expect(r2.ator.segundoFator).toBe("pendente");
    expect((await erroDe(exigir(db, r2.ator, "usuarios.ver"))).codigo).toBe("segundo_fator");
    await erroDe(confirmarSegundoFator(db, r2.ator, { codigo: "000000" }));
    const r3 = await entrar(db, { login: formatarMatricula(p.matricula), senha: SENHA }, origem);
    await erroDe(confirmarSegundoFator(db, r3.ator, { codigo: "000000" }));
    expect((await db.selectFrom("usuario").select("totp_erros").where("id", "=", p.id).executeTakeFirstOrThrow()).totp_erros).toBe(2);
    await db.updateTable("usuario").set({ totp_ultimo_passo: null }).where("id", "=", p.id).execute();
    const ok2 = await confirmarSegundoFator(db, r2.ator, { codigo: codigoAgora(segredo) });
    expect(ok2.segundoFator).toBe("ok");
  });
});

describe("a matrícula: dada pelo banco, única, não muda", () => {
  it("cadastros seguidos ganham números seguidos; o que vier no INSERT é ignorado", async () => {
    const a = await novaPessoa();
    const b = await novaPessoa();
    expect(b.matricula).toBeGreaterThan(a.matricula!);
    const r = await sql<{ matricula: number }>`
      INSERT INTO usuario (nome, login, senha_hash, matricula) VALUES (${`Forçada ${s}`}, ${`forcada.${s}`}, NULL, ${a.matricula}) RETURNING matricula`.execute(db);
    expect(r.rows[0]!.matricula).not.toBe(a.matricula);
    expect(r.rows[0]!.matricula).toBeGreaterThan(b.matricula!);
  });

  it("ninguém muda a matrícula, nem o dono das tabelas; e não há duas iguais", async () => {
    const a = await novaPessoa();
    await expect(sql`UPDATE usuario SET matricula = matricula + 100000 WHERE id = ${a.id}`.execute(db)).rejects.toThrow(/matrícula não muda/);
    await expect(sql`UPDATE usuario SET matricula = NULL WHERE id = ${a.id}`.execute(db)).rejects.toThrow(/matrícula não muda/);
    const repetidas = await sql<{ n: number }>`SELECT count(*)::int AS n FROM (SELECT matricula FROM usuario WHERE matricula IS NOT NULL GROUP BY matricula HAVING count(*) > 1) x`.execute(db);
    expect(repetidas.rows[0]!.n).toBe(0);
    const unica = await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_constraint WHERE conname = 'usuario_matricula_unica' AND contype = 'u'`.execute(db);
    expect(unica.rows[0]!.n).toBe(1);
    // Mudar outras coisas da pessoa continua possível (e a matrícula fica).
    await sql`UPDATE usuario SET nome = ${`Outro nome ${s}`} WHERE id = ${a.id}`.execute(db);
    expect((await db.selectFrom("usuario").select("matricula").where("id", "=", a.id).executeTakeFirstOrThrow()).matricula).toBe(a.matricula);
  });

  it("20 cadastros ao mesmo tempo: 20 matrículas diferentes", async () => {
    const r = await Promise.all(Array.from({ length: 20 }, () => novaPessoa()));
    expect(new Set(r.map((x) => x.matricula)).size).toBe(20);
  });

  it("só os autores técnicos (o da loja online e, desde a 0118, o do totem) ficam sem matrícula", async () => {
    const sem = await sql<{ login: string }>`SELECT login FROM usuario WHERE matricula IS NULL ORDER BY login`.execute(db);
    expect(sem.rows.map((x) => x.login)).toEqual(["sistema.loja_online", "sistema.totem"]);
  });

  it("a lista e a sessão mostram a matrícula; o supervisor (só vê) também vê a matrícula", async () => {
    const p = await novaPessoa();
    const sup = await atorDoCargo(db, "supervisor");
    const daLista = (await listarUsuarios(db, sup)).find((u) => u.id === p.id)!;
    expect(daLista.matricula).toBe(p.matricula);
    const r = await entrar(db, { login: p.login, senha: SENHA }, origem);
    expect((await atorDaSessao(db, r.token))!.matricula).toBe(p.matricula);
  });
});

describe("CPF", () => {
  it("é obrigatório no cadastro novo e precisa ser válido", async () => {
    const base = { nome: "Sem CPF", login: `semcpf.${s}`, senha: SENHA, cargo: "atendente", unidadeId };
    expect((await erroDe(criarUsuario(db, adm, base))).codigo).toBe("dados_invalidos");
    expect((await erroDe(criarUsuario(db, adm, { ...base, cpf: "" }))).message).toMatch(/Informe o CPF/);
    expect((await erroDe(criarUsuario(db, adm, { ...base, cpf: "123.456.789-00" }))).message).toMatch(/CPF inválido/);
    expect((await erroDe(criarUsuario(db, adm, { ...base, cpf: "111.111.111-11" }))).message).toMatch(/CPF inválido/);
    expect(await db.selectFrom("usuario").select("id").where("login", "=", base.login).executeTakeFirst()).toBeUndefined();
  });

  it("CPF repetido em pessoa ativa é recusado (com ou sem pontuação), no cadastro e na correção", async () => {
    const cpf = cpfFicticio();
    const a = await novaPessoa("atendente", cpf);
    const e = await erroDe(novaPessoa("caixa", cpfFormatado(cpf)));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toContain(formatarMatricula(a.matricula));
    expect(e.message).not.toContain(cpf);
    const b = await novaPessoa();
    const e2 = await erroDe(definirCpfDoUsuario(db, adm, b.id, { cpf }));
    expect(e2.codigo).toBe("conflito");
    // O banco também recusa (dois CPFs vigentes iguais), mesmo se o domínio falhasse.
    const linha = await db.selectFrom("usuario_cpf").select(["cpf_resumo", "cpf_cifrado"]).where("usuario_id", "=", a.id).where("ate", "is", null).executeTakeFirstOrThrow();
    await expect(sql`INSERT INTO usuario_cpf (usuario_id, cpf_resumo, cpf_cifrado, por) VALUES (${b.id}, ${linha.cpf_resumo}, ${linha.cpf_cifrado}, ${adm.usuarioId})`.execute(db)).rejects.toThrow(/usuario_cpf_vigente/);
  });

  it("dois cadastros com o mesmo CPF ao mesmo tempo: só um entra", async () => {
    const cpf = cpfFicticio();
    const r = await Promise.allSettled(Array.from({ length: 4 }, () => novaPessoa("atendente", cpf)));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    for (const x of r) if (x.status === "rejected") expect((x.reason as ErroDeRegra).codigo).toBe("conflito");
  });

  it("corrigir o CPF guarda o anterior encerrado (com quem e quando); a linha não se apaga nem muda", async () => {
    const p = await novaPessoa();
    const novo = cpfFicticio();
    await definirCpfDoUsuario(db, adm, p.id, { cpf: novo });
    const linhas = await db.selectFrom("usuario_cpf").selectAll().where("usuario_id", "=", p.id).orderBy("id").execute();
    expect(linhas).toHaveLength(2);
    expect(linhas[0]!.ate).not.toBeNull();
    expect(linhas[0]!.ate_por).toBe(adm.usuarioId);
    expect(linhas[1]!.ate).toBeNull();
    expect((await verCpfDoUsuario(db, adm, p.id)).cpf).toBe(cpfFormatado(novo));
    await expect(sql`DELETE FROM usuario_cpf WHERE id = ${linhas[0]!.id}`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`UPDATE usuario_cpf SET cpf_cifrado = ${linhas[1]!.cpf_cifrado} || '' , ate = now(), ate_por = ${adm.usuarioId}, usuario_id = ${adm.usuarioId} WHERE id = ${linhas[1]!.id}`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`UPDATE usuario_cpf SET ate = NULL WHERE id = ${linhas[0]!.id}`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`TRUNCATE usuario_cpf`.execute(db)).rejects.toThrow(/só de inserção/);
    // O mesmo CPF de novo: nada muda (sem linha nova).
    await definirCpfDoUsuario(db, adm, p.id, { cpf: novo });
    expect(await db.selectFrom("usuario_cpf").select("id").where("usuario_id", "=", p.id).execute()).toHaveLength(2);
  });

  it("a pessoa já cadastrada sem CPF fica pendente; a gestão informa depois", async () => {
    // Como quem existia antes da 0081 (direto no banco, sem o domínio).
    const r = await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES (${`Antiga ${s}`}, ${`antiga.${s}`}, NULL) RETURNING id`.execute(db);
    const id = r.rows[0]!.id;
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${id}, 'atendente', ${unidadeId})`.execute(db);
    const antes = (await listarUsuarios(db, adm)).find((u) => u.id === id)!;
    expect(antes.cpf).toEqual({ situacao: "pendente", mascarado: null });
    const cpf = cpfFicticio();
    await definirCpfDoUsuario(db, adm, id, { cpf });
    const depois = (await listarUsuarios(db, adm)).find((u) => u.id === id)!;
    expect(depois.cpf).toEqual({ situacao: "informado", mascarado: `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**` });
    const aud = await db.selectFrom("auditoria").select("detalhes").where("acao", "=", "usuarios.gerenciar").where("alvo_tipo", "=", "usuario").where("alvo_id", "=", String(id)).orderBy("id", "desc").executeTakeFirstOrThrow();
    expect(aud.detalhes).toEqual({ operacao: "cpf", mudanca: "informado" });
  });
});

describe("readmissão: o CPF é o vínculo", () => {
  it("desligada volta com a mesma matrícula (e a mesma linha); antes, a gestão é avisada de que a pessoa já existe", async () => {
    const p = await novaPessoa("cozinheira");
    await desligarUsuario(db, adm, p.id);
    const login = `volta.${s}.${++n}`;
    const dados = { nome: `Pessoa Volta ${s}`, login, senha: "outra-senha-da-volta", cargo: "atendente", unidadeId, cpf: cpfFormatado(p.cpf) };
    // Sem confirmar: recusa, dizendo quem é e com qual matrícula.
    const aviso = await erroDe(criarUsuario(db, adm, dados));
    expect(aviso.codigo).toBe("conflito");
    expect(aviso.message).toMatch(/já trabalhou aqui/);
    expect(aviso.message).toContain(formatarMatricula(p.matricula));
    expect(aviso.dados).toMatchObject({ readmitir: { matricula: p.matricula, nome: p.nome } });
    expect((await db.selectFrom("usuario").select("ativo").where("id", "=", p.id).executeTakeFirstOrThrow()).ativo).toBe(false);
    // Confirmando: a mesma pessoa volta.
    const volta = await criarUsuario(db, adm, { ...dados, readmitir: true });
    expect(volta).toMatchObject({ id: p.id, matricula: p.matricula, ativo: true, login, cargos: ["atendente"], readmitida: true, segundoFatorConfigurado: false, codigoDefinido: false });
    // Entra com a senha nova, pela matrícula; a de antes não vale.
    expect((await entrar(db, { login: formatarMatricula(p.matricula), senha: "outra-senha-da-volta" }, origem)).ator.usuarioId).toBe(p.id);
    expect((await erroDe(entrar(db, { login, senha: SENHA }, origem))).codigo).toBe("nao_autenticado");
    // O cargo de antes ficou no histórico (com quem tirou), não sumiu.
    const perfis = await db.selectFrom("usuario_perfil").select(["perfil_codigo", "removido_em", "removido_por"]).where("usuario_id", "=", p.id).orderBy("id").execute();
    expect(perfis.map((x) => [x.perfil_codigo, x.removido_em !== null, x.removido_por])).toEqual([
      ["cozinheira", true, adm.usuarioId],
      ["atendente", false, null],
    ]);
    // Um CPF só, o mesmo de antes; a volta fica na auditoria.
    expect(await db.selectFrom("usuario_cpf").select("id").where("usuario_id", "=", p.id).execute()).toHaveLength(1);
    const aud = await db.selectFrom("auditoria").select("detalhes").where("acao", "=", "usuarios.gerenciar").where("alvo_tipo", "=", "usuario").where("alvo_id", "=", String(p.id)).where(sql<string>`detalhes->>'operacao'`, "=", "readmitir").executeTakeFirstOrThrow();
    expect(aud.detalhes).toMatchObject({ operacao: "readmitir", matricula: p.matricula, cargo: "atendente", cargosAntes: ["cozinheira"] });
    // De novo: agora ativa, o mesmo CPF é recusado.
    expect((await erroDe(criarUsuario(db, adm, { ...dados, login: `${login}.b`, readmitir: true }))).message).toMatch(/que está ativo/);
  });

  it("o gerente não traz de volta quem tinha um cargo que ele não dá (fica registrado, sem dizer quem é)", async () => {
    const p = await novaPessoa("financeiro");
    await desligarUsuario(db, adm, p.id);
    const gerente = await atorDoCargo(db, "gerente");
    const e = await erroDe(criarUsuario(db, gerente, { nome: "Volta", login: `volta.ger.${s}`, senha: SENHA, cargo: "atendente", unidadeId, cpf: p.cpf, readmitir: true }));
    // A mesma resposta genérica de quem ele não alcança (ativa ou desligada: o CPF não diz quem é nem se está ativa).
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(/que o seu cargo não pode ver/);
    expect(e.message).not.toContain(p.nome);
    expect((await db.selectFrom("usuario").select("ativo").where("id", "=", p.id).executeTakeFirstOrThrow()).ativo).toBe(false);
    // Registrado sem o alvo (o gerente vê a auditoria e saberia de quem é o CPF).
    const rec = await db.selectFrom("auditoria").select(["alvo_id", "detalhes"]).where("acao", "=", "usuarios.gerenciar").where("usuario_id", "=", gerente.usuarioId).where("resultado", "=", "recusado").orderBy("id", "desc").executeTakeFirstOrThrow();
    expect(rec).toEqual({ alvo_id: null, detalhes: { operacao: "readmitir", motivo: "sem_alcance", cpf: "de_outra_pessoa" } });
  });

  it("o CPF informado depois numa pessoa desligada também liga a volta à matrícula dela", async () => {
    const r = await sql<{ id: number; matricula: number }>`INSERT INTO usuario (nome, login, senha_hash, ativo, desligado_em) VALUES (${`Desligada antiga ${s}`}, ${`deslig.antiga.${s}`}, NULL, false, now()) RETURNING id, matricula`.execute(db);
    const antiga = r.rows[0]!;
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${antiga.id}, 'auxiliar_cozinha', ${unidadeId})`.execute(db);
    const cpf = cpfFicticio();
    await definirCpfDoUsuario(db, adm, antiga.id, { cpf });
    const volta = await criarUsuario(db, adm, { nome: "Desligada antiga volta", login: `deslig.volta.${s}`, senha: SENHA, cargo: "auxiliar_cozinha", unidadeId, cpf, readmitir: true });
    expect([volta.id, volta.matricula]).toEqual([antiga.id, antiga.matricula]);
  });

  it("quem volta não fica com presença aberta no tablet nem entra com o código antigo; a volta junto com tentativas de entrada não trava (decisão 0064, item e)", async () => {
    const abertas = async (id: number) =>
      (await db.selectFrom("estacao_presenca").select("estacao_id").where("usuario_id", "=", id).where("saiu_em", "is", null).execute()).map((x) => x.estacao_id);
    const e = await cadastrarEstacao(db, await atorDoCargo(db, "gerente_geral"), { nome: `Volta ${s}` });
    const p = await novaPessoa("cozinheira");
    await definirCodigo(db, adm, p.id, { codigo: "5831" });
    await entrarNaEstacao(db, e.token, { usuarioId: p.id, codigo: "5831" });
    expect(await abertas(p.id)).toEqual([e.id]);
    // Desligar fecha a presença na mesma transação (estação, depois a pessoa, depois as presenças).
    await desligarUsuario(db, adm, p.id);
    expect(await abertas(p.id)).toEqual([]);
    const saida = await db.selectFrom("estacao_presenca").select("motivo_saida").where("usuario_id", "=", p.id).executeTakeFirstOrThrow();
    expect(saida.motivo_saida).toBe("desligado");
    // A volta ao mesmo tempo que a pessoa tenta entrar no tablet com o código antigo: nada trava, nenhuma entrada passa
    // (antes da volta ela está desligada; depois, o código recomeçou), e ninguém fica com presença aberta.
    const dados = { nome: `Volta Tablet ${s}`, login: `volta.tab.${s}`, senha: "senha-da-volta-tablet", cargo: "cozinheira", unidadeId, cpf: p.cpf, readmitir: true };
    const [volta, ...entradas] = await Promise.allSettled([
      criarUsuario(db, adm, dados),
      ...Array.from({ length: 4 }, () => entrarNaEstacao(db, e.token, { usuarioId: p.id, codigo: "5831" })),
    ]);
    expect(volta.status).toBe("fulfilled");
    for (const r of entradas) {
      expect(r.status).toBe("rejected");
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(ErroDeRegra);
    }
    expect(await abertas(p.id)).toEqual([]);
    const tela = await telaDaEstacao(db, e.token);
    expect(tela.pessoas.find((x) => x.id === p.id)).toMatchObject({ aqui: false, ativa: false });
    expect((await atorDaEstacao(db, e.token))?.usuarioId).not.toBe(p.id);
    // Com um código novo, entra como qualquer pessoa da cozinha.
    await definirCodigo(db, adm, p.id, { codigo: "7290" });
    await entrarNaEstacao(db, e.token, { usuarioId: p.id, codigo: "7290" });
    expect(await abertas(p.id)).toEqual([e.id]);
    // Sem deixar a cozinheira entrada para os outros arquivos (a previsão deles contaria uma pessoa; decisão 0065).
    await revogarEstacao(db, await atorDoCargo(db, "gerente_geral"), e.id);
  });
});

describe("o CPF não aparece em registro nem na lista", () => {
  it("auditoria, console, a lista (só mascarado) e a tabela (só resumo e cifrado)", async () => {
    const espia = [vi.spyOn(console, "log"), vi.spyOn(console, "error"), vi.spyOn(console, "warn"), vi.spyOn(console, "info")];
    const cpf = cpfFicticio();
    const outro = cpfFicticio();
    let p: Awaited<ReturnType<typeof novaPessoa>>;
    try {
      p = await novaPessoa("atendente", cpf);
      await erroDe(novaPessoa("atendente", cpf)); // repetido
      await erroDe(criarUsuario(db, adm, { nome: "Inválido", login: `inv.${s}`, senha: SENHA, cargo: "atendente", unidadeId, cpf: `${cpf.slice(0, 10)}${(Number(cpf[10]) + 1) % 10}` }));
      await definirCpfDoUsuario(db, adm, p.id, { cpf: outro });
      await verCpfDoUsuario(db, adm, p.id);
      await desligarUsuario(db, adm, p.id);
      await erroDe(criarUsuario(db, adm, { nome: "Volta", login: `volta.log.${s}`, senha: SENHA, cargo: "atendente", unidadeId, cpf: outro }));
      await criarUsuario(db, adm, { nome: "Volta", login: `volta.log.${s}`, senha: SENHA, cargo: "atendente", unidadeId, cpf: outro, readmitir: true });
      const chamadas = espia.flatMap((e) => e.mock.calls.map((c) => JSON.stringify(c)));
      for (const d of [cpf, outro]) for (const c of chamadas) expect(c).not.toContain(d);
    } finally {
      for (const e of espia) e.mockRestore();
    }
    const formas = (d: string) => [d, cpfFormatado(d), `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}`, d.slice(0, 9)];
    // Auditoria inteira (o texto de cada linha): nada do CPF.
    const auditoria = (await sql<{ t: string }>`SELECT detalhes::text || coalesce(alvo_id, '') AS t FROM auditoria WHERE ocorrido_em > now() - interval '10 minutes'`.execute(db)).rows.map((x) => x.t).join("\n");
    for (const d of [cpf, outro]) for (const f of formas(d)) expect(auditoria).not.toContain(f);
    // Tabela: nem em claro, nem no cifrado.
    const linhas = (await sql<{ t: string }>`SELECT row_to_json(c)::text AS t FROM usuario_cpf c WHERE usuario_id = ${p!.id}`.execute(db)).rows.map((x) => x.t).join("\n");
    for (const d of [cpf, outro]) for (const f of formas(d)) expect(linhas).not.toContain(f);
    // Lista: só mascarado (os 3 primeiros e os 2 últimos escondidos).
    const lista = JSON.stringify(await listarUsuarios(db, adm));
    for (const d of [cpf, outro]) {
      expect(lista).not.toContain(d);
      expect(lista).not.toContain(cpfFormatado(d));
    }
    expect(lista).toContain(`***.${outro.slice(3, 6)}.${outro.slice(6, 9)}-**`);
  });

  it("quem só vê funcionários (supervisor) não recebe nada do CPF; o gerente só de quem ele pode mexer", async () => {
    const atd = await novaPessoa("atendente");
    // Só sócio dá cargo de sócio (H11 da decisão 0069): quem cria o sócio gerente é o sócio investidor.
    const socio = await novaPessoa("gerente_geral", cpfFicticio(), await atorDoCargo(db, "dono"));
    const sup = await atorDoCargo(db, "supervisor");
    for (const u of await listarUsuarios(db, sup)) expect(u).not.toHaveProperty("cpf");
    const gerente = await atorDoCargo(db, "gerente");
    const lista = await listarUsuarios(db, gerente);
    expect(lista.find((u) => u.id === atd.id)!.cpf?.situacao).toBe("informado");
    expect(lista.find((u) => u.id === socio.id)).not.toHaveProperty("cpf");
    expect((await erroDe(verCpfDoUsuario(db, gerente, socio.id))).codigo).toBe("sem_permissao");
    expect((await erroDe(definirCpfDoUsuario(db, gerente, socio.id, { cpf: cpfFicticio() }))).codigo).toBe("sem_permissao");
    expect((await erroDe(verCpfDoUsuario(db, sup, atd.id))).codigo).toBe("sem_permissao");
    // O CPF não vira consulta de quem é quem: o gerente que tenta o CPF de um sócio não fica sabendo de quem é.
    const repetido = await erroDe(criarUsuario(db, gerente, { nome: "Tentativa", login: `tent.${s}`, senha: SENHA, cargo: "atendente", unidadeId, cpf: socio.cpf }));
    expect(repetido.codigo).toBe("conflito");
    expect(repetido.message).not.toContain(socio.nome);
    expect(repetido.message).not.toContain(formatarMatricula(socio.matricula));
    const outroAtd = await novaPessoa("atendente");
    const corrigir = await erroDe(definirCpfDoUsuario(db, gerente, outroAtd.id, { cpf: socio.cpf }));
    expect(corrigir.message).not.toContain(socio.nome);
    // O próprio CPF: com a mesma regra (quem dá o próprio cargo, como o administrador, vê; o gerente não).
    expect((await verCpfDoUsuario(db, adm, adm.usuarioId)).cpf).toMatch(/^\d{3}\.\d{3}\.\d{3}-\d{2}$/);
    expect((await erroDe(verCpfDoUsuario(db, gerente, gerente.usuarioId))).codigo).toBe("sem_permissao");
    expect((await erroDe(definirCpfDoUsuario(db, gerente, gerente.usuarioId, { cpf: cpfFicticio() }))).codigo).toBe("sem_permissao");
    expect((await verCpfDoUsuario(db, gerente, atd.id)).cpf).toBe(cpfFormatado(atd.cpf));
    // Ver o CPF inteiro fica na auditoria (sem o número).
    const visto = await db.selectFrom("auditoria").select(["usuario_id", "detalhes"]).where("acao", "=", "usuarios.gerenciar").where("alvo_tipo", "=", "usuario").where("alvo_id", "=", String(atd.id)).orderBy("id", "desc").executeTakeFirstOrThrow();
    expect(visto).toEqual({ usuario_id: gerente.usuarioId, detalhes: { operacao: "ver_cpf" } });
  });

  it("dar cargo mantém a matrícula e o CPF", async () => {
    const p = await novaPessoa("atendente");
    await darCargo(db, adm, p.id, { cargo: "caixa" });
    const u = (await listarUsuarios(db, adm)).find((x) => x.id === p.id)!;
    expect([u.matricula, u.cpf?.situacao]).toEqual([p.matricula, "informado"]);
  });
});

describe("o papel da loja e o site não leem a matrícula nem o CPF", () => {
  it("erp_loja: sem a coluna matricula, sem a tabela usuario_cpf, sem a sequência; continua lendo id, nome e ativo", async () => {
    const loja = await bancoDaLoja(db);
    const negado = /permission denied|permissão negada/;
    try {
      await sql`SELECT id, nome, ativo FROM usuario LIMIT 1`.execute(loja);
      await expect(sql`SELECT matricula FROM usuario LIMIT 1`.execute(loja)).rejects.toThrow(negado);
      await expect(sql`SELECT * FROM usuario_cpf LIMIT 1`.execute(loja)).rejects.toThrow(negado);
      await expect(sql`SELECT cpf_resumo FROM usuario_cpf LIMIT 1`.execute(loja)).rejects.toThrow(negado);
      await expect(sql`SELECT nextval('usuario_matricula_seq')`.execute(loja)).rejects.toThrow(negado);
      await expect(sql`SELECT last_value FROM usuario_matricula_seq`.execute(loja)).rejects.toThrow(negado);
      await expect(sql`INSERT INTO usuario_cpf (usuario_id, cpf_resumo, cpf_cifrado, por) VALUES (1, repeat('a', 64), 'v1.a.b.c', 1)`.execute(loja)).rejects.toThrow(negado);
    } finally {
      await loja.destroy();
    }
  });

  it("nenhuma visão do site (vitrine_*) nem função que a loja executa devolve matrícula ou CPF", async () => {
    const colunas = await sql<{ tabela: string; coluna: string }>`
      SELECT table_name AS tabela, column_name AS coluna FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name LIKE 'vitrine%' AND (column_name ILIKE '%matricula%' OR column_name ILIKE '%cpf%')`.execute(db);
    expect(colunas.rows).toEqual([]);
    const funcoes = await sql<{ f: string }>`
      SELECT p.oid::regprocedure::text AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND has_function_privilege('erp_loja', p.oid, 'EXECUTE') AND pg_get_function_result(p.oid) ~* '(matricula|cpf)'`.execute(db);
    // A única exceção, que não é da equipe: a entrada no Clube que espera a conferência devolve à loja o CPF CIFRADO do próprio
    // cliente (a da sessão do próprio aparelho), para a cópia dos dados dele (migração 0102, revisão do PR 404, item 3). Nenhuma devolve
    // matrícula nem o CPF de funcionário. Desde a 0133 (Portão 3, M1), também o cadastro do Clube da própria sessão (o CPF
    // cifrado do cliente, que a loja lia direto na tabela de todos e agora só lê o da sessão do aparelho).
    expect(funcoes.rows.map((x) => x.f).sort()).toEqual(["clube_entrada_da_sessao(text)", "loja_clube_cadastro(text)"]);
  });
});
