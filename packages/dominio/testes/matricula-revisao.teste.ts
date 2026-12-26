/**
 * Revisão do PR 320 (matrícula e CPF do funcionário, decisão 0063; migração 0081), contra PostgreSQL real. Cada bloco
 * falha sem a correção do achado:
 * 1. o autor técnico da loja (sistema.loja_online) não vira pessoa: nem pelo domínio (CPF, cargo, readmissão) nem direto
 *    no banco (senha, cargo, CPF, login, nome); a loja continua achando o autor técnico;
 * 2. o CPF não revela pessoas de outra unidade: sem alcance (cargo e unidade), a resposta é genérica, a mesma para pessoa
 *    ativa ou desligada, e a auditoria da recusa não guarda o alvo; a lista mascara pela mesma regra de "Mostrar CPF";
 * 3. não há login só de números (é a matrícula): o banco recusa (a migração 0081 renomeia os antigos; o teste da
 *    migração confere), e um número digitado é sempre a matrícula;
 * 4. o treino recusa semear sem a chave dos segredos, e o servidor de treino e o treino local passam a chave à semente;
 *    os CPFs de exemplo dos roteiros são válidos, diferentes e fora da semente;
 * 5. a auditoria da volta guarda o nome e o usuário de antes; o worker não lê o CPF;
 * 6. (2ª rodada) um CPF recusado não trava a gestão: a recusa era gravada por outra conexão enquanto a transação
 *    segurava a linha de quem age (FOR UPDATE), e a auditoria esperava essa linha para sempre. Cada teste tem limite
 *    curto; na versão antiga, passa do limite;
 * 7. (junção com a decisão 0062; hipótese H11 da 0063, respondida em 17/12/2026) a volta e a chave "Desconto de
 *    funcionário": quem tinha a chave volta com ela como estava (o "não" da gerência continua, com o histórico intacto);
 *    quem não tinha linha (desligada antes da 0080) ganha o padrão do cargo novo, com quem trouxe de volta como autor.
 *    Quem volta como contador fica SEM o desconto, mesmo com a chave "sim" gravada (migração 0084: o contador externo
 *    nunca tem; a chave gravada não muda). A confirmação "Esta pessoa já trabalhou aqui" já diz como vai ficar.
 * Só dados fictícios.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { bancoDeTreinoExiste, criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  CONTADOR_SEM_DESCONTO,
  CONTADOR_SEM_OUTRO_CARGO,
  cpfFicticio,
  cpfFormatado,
  criarUsuario,
  darCargo,
  definirCpfDoUsuario,
  desligarUsuario,
  entrar,
  ErroDeRegra,
  formatarMatricula,
  hashSenha,
  listarUsuarios,
  mudarChaveDoDesconto,
  PERMISSOES,
  ROTEIROS,
  SENHA_DE_TESTE,
  tirarCargo,
  verCpfDoUsuario,
  CPFS_DE_EXEMPLO,
  type Ator,
  type Cargo,
} from "../src/index";
import { cpfsVigentes, decifrarCpf, gravarCpf } from "../src/funcionario-cpf";
import { cpfValido, FORA_DO_RELOGIO, somenteDigitos } from "../src/matricula-comum";
import { PESSOAS_DO_TREINO } from "../src/treino";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, cargoDeDadoAntigo, prepararDados } from "./apoio";

const RAIZ = join(import.meta.dirname, "..", "..", "..");
const URL_TESTE = urlDoBancoDeTeste();
const origem = { ip: "127.0.0.1", agente: "teste" };
const SENHA = "uma-senha-longa-revisao";
const s = randomUUID().slice(0, 6);
let n = 0;

let db: Banco;
let unidadeId: number;
let unidade2: number;
let adm: Ator;
let gerente: Ator;
let gerente2: Ator;
let tecnicoId: number;

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

async function novaPessoa(cargo = "atendente", quem: Ator = adm, uni = unidadeId, cpf = cpfFicticio()) {
  const login = `rev.${s}.${++n}`;
  const u = await criarUsuario(db, quem, { nome: `Pessoa Revisão ${s} ${n}`, login, senha: SENHA, cargo, unidadeId: uni, cpf });
  return { ...u, login, cpf };
}

/**
 * A última recusa de `quem` nas pessoas (para conferir o que ficou registrado), só entre as gravadas DEPOIS de `depoisDe`
 * (o maior id da auditoria guardado antes da ação): sem recusa nova, falha (nunca pega uma recusa antiga).
 */
async function ultimaRecusa(quem: Ator, depoisDe: string) {
  let q = db
    .selectFrom("auditoria")
    .select(["alvo_id", "detalhes"])
    .where("usuario_id", "=", quem.usuarioId)
    .where("acao", "=", "usuarios.gerenciar")
    .where("resultado", "=", "recusado");
  q = q.where("id", ">", depoisDe);
  return q.orderBy("id", "desc").executeTakeFirstOrThrow();
}

/** O maior id da auditoria agora (guardado antes da ação, para conferir só o que ela gravou). */
async function maiorIdDaAuditoria(): Promise<string> {
  return (await sql<{ n: string }>`SELECT coalesce(max(id), 0)::text AS n FROM auditoria`.execute(db)).rows[0]!.n;
}

const tecnico = () =>
  db.selectFrom("usuario").select(["nome", "login", "ativo", "senha_hash", "codigo_hash", "totp_segredo", "matricula"]).where("id", "=", tecnicoId).executeTakeFirstOrThrow();

beforeAll(async () => {
  db = bancoDeTeste();
  ({ unidadeId } = await prepararDados(db));
  adm = await atorDoCargo(db, "administrador");
  gerente = await atorDoCargo(db, "gerente");
  tecnicoId = (await db.selectFrom("usuario").select("id").where("login", "=", "sistema.loja_online").executeTakeFirstOrThrow()).id;
  // Uma segunda unidade, com um gerente só dela.
  const { empresa_id } = await db.selectFrom("unidade").select("empresa_id").where("id", "=", unidadeId).executeTakeFirstOrThrow();
  unidade2 = (await db.insertInto("unidade").values({ empresa_id, nome: `Unidade 2 revisão ${s}` }).returning("id").executeTakeFirstOrThrow()).id;
  const login2 = `ger.u2.${s}`;
  const g = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES (${`Gerente U2 ${s}`}, ${login2}, ${await hashSenha(SENHA_DE_TESTE)}) RETURNING id`.execute(db)).rows[0]!;
  await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${g.id}, 'gerente', ${unidade2})`.execute(db);
  await gravarCpfDireto(g.id);
  gerente2 = await atorDoCargo(db, "gerente", login2);
});
afterAll(() => db.destroy());

async function gravarCpfDireto(usuarioId: number, cpf = cpfFicticio()) {
  await db.transaction().execute((trx) => gravarCpf(trx, usuarioId, cpf, usuarioId));
  return cpf;
}

describe("1. o autor técnico da loja não vira pessoa", () => {
  it("pelo domínio: nem CPF, nem ver CPF, nem cargo, nem desligar, nem o usuário dele num cadastro (a cadeia da prova P3)", async () => {
    for (const quem of [gerente, adm]) {
      const antes = await maiorIdDaAuditoria();
      const cpf = await erroDe(definirCpfDoUsuario(db, quem, tecnicoId, { cpf: cpfFicticio() }));
      expect(cpf.codigo).toBe("sem_permissao");
      expect(cpf.message).toMatch(/do sistema/);
      expect((await ultimaRecusa(quem, antes)).detalhes).toMatchObject({ operacao: "cpf", motivo: "tecnico" });
      expect((await erroDe(verCpfDoUsuario(db, quem, tecnicoId))).codigo).toBe("sem_permissao");
      expect((await erroDe(darCargo(db, quem, tecnicoId, { cargo: "supervisor" }))).codigo).toBe("sem_permissao");
      expect((await erroDe(desligarUsuario(db, quem, tecnicoId))).codigo).toBe("sem_permissao");
      expect((await erroDe(tirarCargo(db, quem, tecnicoId, { cargo: "supervisor" }))).codigo).toBe("sem_permissao");
    }
    // Nenhuma pessoa nasce nem volta com o usuário do técnico (nem com outro "sistema.").
    for (const login of ["sistema.loja_online", "Sistema.Loja_Online", "sistema.outro"]) {
      const e = await erroDe(criarUsuario(db, gerente, { nome: "Intruso", login, senha: SENHA, cargo: "supervisor", unidadeId, cpf: cpfFicticio(), readmitir: true }));
      expect(e.codigo, login).toBe("dados_invalidos");
    }
    // Nada mudou: desligado, sem senha, sem cargo, sem CPF; não entra; a loja continua achando o autor técnico.
    expect(await tecnico()).toMatchObject({ nome: "Loja online (sistema)", login: "sistema.loja_online", ativo: false, senha_hash: null, matricula: null });
    expect(await db.selectFrom("usuario_perfil").select("id").where("usuario_id", "=", tecnicoId).execute()).toEqual([]);
    expect(await db.selectFrom("usuario_cpf").select("id").where("usuario_id", "=", tecnicoId).execute()).toEqual([]);
    expect((await erroDe(entrar(db, { login: "sistema.loja_online", senha: SENHA }, origem))).codigo).toBe("nao_autenticado");
    const loja = await bancoDaLoja(db);
    try {
      expect((await sql<{ id: number; nome: string }>`SELECT id, nome FROM loja_autor_tecnico()`.execute(loja)).rows).toEqual([{ id: tecnicoId, nome: "Loja online (sistema)" }]);
    } finally {
      await loja.destroy();
    }
  });

  it("no banco (mesmo para o dono das tabelas): sempre desligado, sem senha, código, segundo fator nem matrícula; login e nome fixos; sem cargo nem CPF; não se apaga", async () => {
    const recusa = /usuario_tecnico_nao_entra|não muda de login|não é pessoa|não se apaga|é do autor técnico|usuario_matricula_guardar|matrícula não muda/;
    const tentativas = [
      sql`UPDATE usuario SET ativo = true, desligado_em = NULL WHERE id = ${tecnicoId}`,
      sql`UPDATE usuario SET senha_hash = 'x' WHERE id = ${tecnicoId}`,
      sql`UPDATE usuario SET codigo_hash = 'x' WHERE id = ${tecnicoId}`,
      sql`UPDATE usuario SET totp_segredo = 'x' WHERE id = ${tecnicoId}`,
      sql`UPDATE usuario SET totp_pendente = 'x' WHERE id = ${tecnicoId}`,
      sql`UPDATE usuario SET nome = 'Intruso' WHERE id = ${tecnicoId}`,
      sql`UPDATE usuario SET login = 'sistema.outro' WHERE id = ${tecnicoId}`,
      sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${tecnicoId}, 'supervisor', ${unidadeId})`,
      sql`INSERT INTO usuario_cpf (usuario_id, cpf_resumo, cpf_cifrado, por) VALUES (${tecnicoId}, ${"a".repeat(64)}, 'v1.a.b.c', ${adm.usuarioId})`,
      sql`DELETE FROM usuario WHERE id = ${tecnicoId}`,
    ];
    for (const t of tentativas) await expect(t.execute(db)).rejects.toThrow(recusa);
    // Ninguém passa a se chamar como ele (nem mudando a caixa das letras). Só a mensagem do gatilho conta: o índice único
    // do login (usuario_login_unico) também recusaria, e o teste passaria sem o gatilho.
    const outro = await novaPessoa();
    await expect(sql`UPDATE usuario SET login = 'SISTEMA.LOJA_ONLINE' WHERE id = ${outro.id}`.execute(db)).rejects.toThrow(/o login sistema\.loja_online é do autor técnico da loja/);
    // Um cargo de outra pessoa não pode ser passado para ele.
    const perfil = await db.selectFrom("usuario_perfil").select("id").where("usuario_id", "=", outro.id).executeTakeFirstOrThrow();
    await expect(sql`UPDATE usuario_perfil SET usuario_id = ${tecnicoId} WHERE id = ${perfil.id}`.execute(db)).rejects.toThrow(/não é pessoa/);
    // Mudanças que não tocam nele continuam valendo (uma atualização geral sem mudar nada também).
    await sql`UPDATE usuario SET senha_erros = senha_erros WHERE id = ${tecnicoId}`.execute(db);
    expect(await tecnico()).toMatchObject({ nome: "Loja online (sistema)", login: "sistema.loja_online", ativo: false, senha_hash: null, codigo_hash: null, totp_segredo: null });
  });

  it("a volta pelo CPF de uma conta sem cargo (que antes passava nas duas conferências com a lista vazia) é recusada sem dizer quem é", async () => {
    const r = await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash, ativo, desligado_em) VALUES (${`Sem cargo ${s}`}, ${`semcargo.${s}`}, NULL, false, now()) RETURNING id`.execute(db);
    const semCargo = r.rows[0]!.id;
    const cpf = await gravarCpfDireto(semCargo);
    const dados = { nome: "Intruso", login: `intruso.${s}`, senha: SENHA, cargo: "supervisor", unidadeId, cpf };
    const aviso = await erroDe(criarUsuario(db, gerente, dados));
    expect([aviso.codigo, aviso.dados]).toEqual(["conflito", undefined]);
    expect(aviso.message).not.toContain("Sem cargo");
    const antesDaVolta = await maiorIdDaAuditoria();
    const volta = await erroDe(criarUsuario(db, gerente, { ...dados, readmitir: true }));
    expect(volta.codigo).toBe("conflito");
    expect(volta.message).toBe(aviso.message);
    expect(await db.selectFrom("usuario").select(["ativo", "login", "senha_hash"]).where("id", "=", semCargo).executeTakeFirstOrThrow()).toEqual({ ativo: false, login: `semcargo.${s}`, senha_hash: null });
    expect((await ultimaRecusa(gerente, antesDaVolta)).detalhes).toEqual({ operacao: "readmitir", motivo: "sem_alcance", cpf: "de_outra_pessoa" });
    // E também não dá para mexer nela nem ver o CPF dela.
    expect((await erroDe(verCpfDoUsuario(db, adm, semCargo))).codigo).toBe("sem_permissao");
    expect((await erroDe(darCargo(db, adm, semCargo, { cargo: "atendente" }))).codigo).toBe("sem_permissao");
  });
});

describe("2. o CPF não revela pessoas de outra unidade", () => {
  it("cadastro e volta: o gerente de outra unidade recebe a mesma resposta genérica (desligada ou ativa), sem nome nem matrícula", async () => {
    const desligada = await novaPessoa("atendente");
    await desligarUsuario(db, adm, desligada.id);
    const ativa = await novaPessoa("atendente");
    const respostas: ErroDeRegra[] = [];
    for (const [alvo, readmitir] of [
      [desligada, false],
      [desligada, true],
      [ativa, false],
      [ativa, true],
    ] as const) {
      const antes = await maiorIdDaAuditoria();
      const e = await erroDe(criarUsuario(db, gerente2, { nome: "Nome Prova", login: `u2.${s}.${++n}`, senha: SENHA, cargo: "atendente", unidadeId: unidade2, cpf: alvo.cpf, readmitir }));
      expect(e.codigo).toBe("conflito");
      expect(e.dados).toBeUndefined();
      for (const segredo of [alvo.nome, formatarMatricula(alvo.matricula), String(alvo.matricula), "desligad", "ativ"]) expect(e.message).not.toContain(segredo);
      respostas.push(e);
      // A recusa fica registrada, mas SEM o alvo (o gerente vê a auditoria de todas as unidades) e sem o CPF.
      const rec = await ultimaRecusa(gerente2, antes);
      expect(rec.alvo_id).toBeNull();
      expect(rec.detalhes).toEqual({ operacao: readmitir ? "readmitir" : "criar", motivo: "sem_alcance", cpf: "de_outra_pessoa" });
    }
    expect(new Set(respostas.map((e) => e.message)).size).toBe(1);
    expect((await db.selectFrom("usuario").select("ativo").where("id", "=", desligada.id).executeTakeFirstOrThrow()).ativo).toBe(false);
    // Quem alcança (o gerente da mesma unidade) continua sabendo quem é.
    const mesma = await erroDe(criarUsuario(db, gerente, { nome: "Volta", login: `u1.${s}.${++n}`, senha: SENHA, cargo: "atendente", unidadeId, cpf: desligada.cpf }));
    expect(mesma.message).toContain(desligada.nome);
    expect(mesma.dados).toMatchObject({ readmitir: { matricula: desligada.matricula } });
  });

  it("correção do CPF: o CPF de alguém de outra unidade não diz de quem é (antes, só o cargo era conferido)", async () => {
    const daUnidade1 = await novaPessoa("atendente");
    const daUnidade2 = await novaPessoa("atendente", gerente2, unidade2);
    const antes = await maiorIdDaAuditoria();
    const e = await erroDe(definirCpfDoUsuario(db, gerente2, daUnidade2.id, { cpf: daUnidade1.cpf }));
    expect(e.codigo).toBe("conflito");
    expect(e.message).not.toContain(daUnidade1.nome);
    expect(e.message).not.toContain(formatarMatricula(daUnidade1.matricula));
    expect((await ultimaRecusa(gerente2, antes)).detalhes).toEqual({ operacao: "cpf", motivo: "sem_alcance", cpf: "de_outra_pessoa" });
    // O gerente da unidade 1 alcança: vê o nome.
    const daUnidade1b = await novaPessoa("atendente");
    expect((await erroDe(definirCpfDoUsuario(db, gerente, daUnidade1b.id, { cpf: daUnidade1.cpf }))).message).toContain(daUnidade1.nome);
  });

  it("a lista mascara pela mesma regra de Mostrar CPF: pessoa com cargo também em outra unidade fica sem o campo", async () => {
    const p = await novaPessoa("atendente");
    // Também caixa na unidade 2 (dado direto no banco: o gerente da unidade 1 não dá cargo lá).
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${p.id}, 'caixa', ${unidade2})`.execute(db);
    expect((await erroDe(verCpfDoUsuario(db, gerente, p.id))).codigo).toBe("sem_permissao");
    const naLista = (await listarUsuarios(db, gerente)).find((u) => u.id === p.id)!;
    expect(naLista).toBeDefined();
    expect(naLista).not.toHaveProperty("cpf");
    // E quem alcança, vê mascarado, como antes.
    const q = await novaPessoa("atendente");
    expect((await listarUsuarios(db, gerente)).find((u) => u.id === q.id)!.cpf?.mascarado).toBe(`***.${q.cpf.slice(3, 6)}.${q.cpf.slice(6, 9)}-**`);
    expect((await verCpfDoUsuario(db, gerente, q.id)).cpf).toBe(cpfFormatado(q.cpf));
  });
});

describe("3. login só de números não existe (só números é a matrícula)", () => {
  it("o banco recusa login só de números (nem o dono das tabelas grava)", async () => {
    for (const login of ["1234", "0007", "99999999999"]) {
      await expect(sql`INSERT INTO usuario (nome, login, senha_hash) VALUES ('Antigo numérico', ${login}, NULL)`.execute(db)).rejects.toThrow(/usuario_login_com_letra/);
    }
    const p = await novaPessoa();
    await expect(sql`UPDATE usuario SET login = ${String(p.matricula)} WHERE id = ${p.id}`.execute(db)).rejects.toThrow(/usuario_login_com_letra/);
  });

  it("um número digitado é sempre a matrícula: sem dono, não entra e não gasta a tentativa de ninguém", async () => {
    const p = await novaPessoa("caixa");
    const semDono = Number((await sql<{ m: number }>`SELECT max(matricula) + 1000 AS m FROM usuario`.execute(db)).rows[0]!.m);
    expect((await erroDe(entrar(db, { login: String(semDono), senha: SENHA }, origem))).codigo).toBe("nao_autenticado");
    const falhou = await db.selectFrom("auditoria").select(["usuario_id", "detalhes"]).where("acao", "=", "sessao.entrar").where("resultado", "=", "falhou").orderBy("id", "desc").executeTakeFirstOrThrow();
    expect(falhou.usuario_id).toBeNull();
    expect(falhou.detalhes).toMatchObject({ via: "matricula" });
    // A matrícula de verdade continua levando à pessoa (com ou sem os zeros).
    expect((await entrar(db, { login: formatarMatricula(p.matricula), senha: SENHA }, origem)).ator.usuarioId).toBe(p.id);
  });
});

describe("4. treino: a semente cifra os CPFs com a chave do treino", () => {
  it("zerar e semear sem ERP_CHAVE_SEGREDOS são recusados antes de mexer no banco", () => {
    const u = new URL(URL_TESTE);
    u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_semchave_treino_teste";
    for (const comando of ["zerar", "semear"]) {
      const env: NodeJS.ProcessEnv = { ...process.env, ERP_AMBIENTE: "treino", DATABASE_URL_TREINO: u.href, NODE_ENV: "development" };
      delete env.ERP_CHAVE_SEGREDOS;
      let codigo = 0;
      let erro = "";
      try {
        execFileSync(join(RAIZ, "node_modules", ".bin", "tsx"), [join(RAIZ, "scripts", "treino.ts"), comando], { env, stdio: "pipe", cwd: RAIZ });
      } catch (e) {
        codigo = (e as { status: number }).status;
        erro = (e as { stderr: Buffer }).stderr.toString();
      }
      expect(codigo, comando).toBe(1);
      expect(erro, comando).toMatch(/falta ERP_CHAVE_SEGREDOS/);
    }
    return expect(bancoDeTreinoExiste(u.href)).resolves.toBe(false);
  }, 60_000);

  it("o servidor de treino passa a chave do treino à semente (ferramentas) e o treino local define a chave antes de semear", () => {
    const compose = readFileSync(join(RAIZ, "infra", "homologacao", "treino", "compose.yml"), "utf8");
    const ferramentas = compose.slice(compose.indexOf("\n  ferramentas:"), compose.indexOf("\n  gestao-treino:"));
    expect(ferramentas).toMatch(/ERP_CHAVE_SEGREDOS: \$\{ERP_TREINO_CHAVE_SEGREDOS:\?\}/);
    const gestao = compose.slice(compose.indexOf("\n  gestao-treino:"), compose.indexOf("\n  loja-treino:"));
    expect(gestao).toMatch(/ERP_CHAVE_SEGREDOS: \$\{ERP_TREINO_CHAVE_SEGREDOS:\?\}/);
    const local = readFileSync(join(RAIZ, "scripts", "treino.sh"), "utf8");
    const chave = local.indexOf("export ERP_CHAVE_SEGREDOS=");
    expect(chave).toBeGreaterThan(0);
    expect(chave).toBeLessThan(local.indexOf("scripts/treino.ts zerar"));
  });

  it("os CPFs de exemplo dos roteiros: válidos, todos diferentes, fora da semente, e o roteiro manda usar o próximo quando o primeiro já foi usado", () => {
    const todos = [...CPFS_DE_EXEMPLO.gerente, ...CPFS_DE_EXEMPLO.administrador].map(somenteDigitos);
    for (const c of todos) expect(cpfValido(c), c).toBe(true);
    expect(new Set(todos).size).toBe(todos.length);
    const daSemente = new Set(Array.from({ length: 600 + PESSOAS_DO_TREINO.length }, (_, i) => cpfFicticio(i)));
    for (const c of todos) expect(daSemente.has(c), c).toBe(false);
    for (const [cargo, lista] of [
      ["gerente", CPFS_DE_EXEMPLO.gerente],
      ["administrador", CPFS_DE_EXEMPLO.administrador],
    ] as const) {
      const tarefa = ROTEIROS.find((r) => r.cargo === cargo)!.tarefas.find((t) => t.codigo === `${cargo}-funcionario`)!;
      expect(tarefa.passos.some((p) => "escrever" in p && p.escrever === lista[0])).toBe(true);
      const recusado = tarefa.erros.find((e) => e.problema === "O CPF é recusado.")!;
      for (const outro of lista.slice(1)) expect(recusado.solucao).toContain(outro);
      const doc = readFileSync(join(RAIZ, "docs", "treinamento", `${cargo}.md`), "utf8");
      for (const c of lista) expect(doc).toContain(c);
    }
  });

  it("cpfFicticio sem semente, todos os dígitos iguais (revisão da junção): o 999999999 do relógio pula para fora do relógio e da semente", () => {
    const g = globalThis as { __erpCpfFicticioUltimo?: number };
    const guardado = g.__erpCpfFicticioUltimo;
    // Dois instantes do relógio: o que dá 999999999 (todos iguais) e o que dá 999999990 (o valor do ajuste antigo).
    const comBase = (resto: number) => {
      const agora = 90_000_000 * 19_000 + resto;
      g.__erpCpfFicticioUltimo = agora - 1;
      const relogio = vi.spyOn(Date, "now").mockReturnValue(agora);
      try {
        return cpfFicticio();
      } finally {
        relogio.mockRestore();
      }
    };
    try {
      const iguais = comBase(89_999_999);
      const vizinho = comBase(89_999_990);
      expect(vizinho.slice(0, 9)).toBe("999999990");
      expect(iguais.slice(0, 9)).toBe(String(FORA_DO_RELOGIO));
      expect(iguais).not.toBe(vizinho);
      expect(cpfValido(iguais)).toBe(true);
      // Fora da faixa do relógio (910000000 a 999999999) e fora da semente (900000001 + 7k; a maior usada é 909999991).
      expect(FORA_DO_RELOGIO).toBeLessThan(910_000_000);
      expect((FORA_DO_RELOGIO - 900_000_001) % 7).not.toBe(0);
      expect(Number(cpfFicticio(1_428_570).slice(0, 9))).toBeLessThan(FORA_DO_RELOGIO);
    } finally {
      g.__erpCpfFicticioUltimo = Math.max(guardado ?? 0, Date.now());
    }
  });

  it("cpfFicticio sem semente (3ª rodada da revisão): não repete, é válido e nunca cai na faixa da semente", () => {
    const daSemente = new Set(Array.from({ length: 600 + PESSOAS_DO_TREINO.length }, (_, i) => cpfFicticio(i)));
    const gerados = Array.from({ length: 300 }, () => cpfFicticio());
    expect(new Set(gerados).size).toBe(gerados.length);
    for (const c of gerados) {
      expect(cpfValido(c), c).toBe(true);
      expect(c.startsWith("9"), c).toBe(true);
      expect(daSemente.has(c), c).toBe(false);
      // Do relógio (910000000 em diante) ou o lugar do 999999999 (todos iguais; teste acima).
      if (Number(c.slice(0, 9)) !== FORA_DO_RELOGIO) expect(Number(c.slice(0, 9)), c).toBeGreaterThanOrEqual(910_000_000);
    }
  });
});

describe("5. baixos: auditoria da volta e o worker sem o CPF", () => {
  it("a volta guarda na auditoria o nome e o usuário de antes", async () => {
    const p = await novaPessoa("cozinheira");
    await desligarUsuario(db, adm, p.id);
    const login = `volta.rev.${s}`;
    await criarUsuario(db, adm, { nome: `Nome Novo ${s}`, login, senha: SENHA, cargo: "atendente", unidadeId, cpf: p.cpf, readmitir: true });
    const aud = await db
      .selectFrom("auditoria")
      .select("detalhes")
      .where("acao", "=", "usuarios.gerenciar")
      .where("alvo_tipo", "=", "usuario")
      .where("alvo_id", "=", String(p.id))
      .where(sql<string>`detalhes->>'operacao'`, "=", "readmitir")
      .executeTakeFirstOrThrow();
    expect(aud.detalhes).toMatchObject({ operacao: "readmitir", login, loginAntes: p.login, nomeAntes: p.nome, cargosAntes: ["cozinheira"] });
    expect(JSON.stringify(aud.detalhes)).not.toContain(p.cpf);
  });

  it("com as permissões da implantação, o worker não lê nem grava o CPF; o aplicativo lê", async () => {
    await sql`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
      END $$`.execute(db);
    await sql`GRANT erp_app, erp_worker TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
    await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    const comoPapel = (papel: string) => {
      const u = new URL(URL_TESTE);
      u.searchParams.set("options", `-c role=${papel}`);
      return criarBanco(u.href, 1);
    };
    const worker = comoPapel("erp_worker");
    const app = comoPapel("erp_app");
    const negado = /permission denied|permissão negada/;
    try {
      await expect(sql`SELECT count(*) FROM usuario_cpf`.execute(worker)).rejects.toThrow(negado);
      await expect(sql`INSERT INTO usuario_cpf (usuario_id, cpf_resumo, cpf_cifrado, por) VALUES (1, ${"b".repeat(64)}, 'v1.a.b.c', 1)`.execute(worker)).rejects.toThrow(negado);
      await sql`SELECT id, nome FROM usuario LIMIT 1`.execute(worker);
      await sql`SELECT count(*) FROM usuario_cpf`.execute(app);
    } finally {
      await worker.destroy();
      await app.destroy();
    }
  });
});

describe("6. um CPF recusado não trava a gestão (2ª rodada da revisão)", () => {
  const LIMITE = 5000;
  const GENERICA = /que o seu cargo não pode ver/;

  /**
   * Espera a ação por no máximo `ms`. Passou disso, a gestão travou: cancela (sem derrubar conexões) as consultas presas
   * esperando trava neste banco, até a ação terminar, e falha. Sem isso, a versão antiga prenderia o teste para sempre.
   */
  async function semTravar<T>(acao: Promise<T>, ms = LIMITE): Promise<PromiseSettledResult<T>> {
    const fim: Promise<PromiseSettledResult<T>> = acao.then(
      (value) => ({ status: "fulfilled", value }),
      (reason: unknown) => ({ status: "rejected", reason }),
    );
    let relogio: ReturnType<typeof setTimeout> | undefined;
    const r = await Promise.race([fim, new Promise<"travou">((ok) => (relogio = setTimeout(() => ok("travou"), ms)))]);
    clearTimeout(relogio);
    if (r !== "travou") return r;
    const socorro = criarBanco(URL_TESTE, 1);
    try {
      for (let i = 0; i < 100; i++) {
        await sql`SELECT pg_cancel_backend(pid) FROM pg_stat_activity
          WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock'`.execute(socorro);
        const pronto = await Promise.race([fim.then(() => true), new Promise<boolean>((ok) => setTimeout(() => ok(false), 200))]);
        if (pronto) break;
      }
    } finally {
      await socorro.destroy();
    }
    throw new Error(`a gestão travou: a ação passou de ${ms} ms esperando uma trava`);
  }

  /** O erro de regra que a ação deu (dentro do limite). */
  async function recusaSemTravar(acao: Promise<unknown>): Promise<ErroDeRegra> {
    const r = await semTravar(acao);
    if (r.status === "fulfilled") throw new Error("era esperado um erro e a ação foi aceita");
    if (r.reason instanceof ErroDeRegra) return r.reason;
    throw r.reason;
  }

  /** O CPF guardado de alguém (lido direto: não depende de quem pode ver). */
  async function cpfGuardado(usuarioId: number): Promise<string> {
    return decifrarCpf((await cpfsVigentes(db, [usuarioId])).get(usuarioId)!)!;
  }

  const idDoLogin = async (login: string) => (await db.selectFrom("usuario").select("id").where("login", "=", login).executeTakeFirstOrThrow()).id;

  it("o gerente cadastra alguém digitando o PRÓPRIO CPF (e confirmando a volta): recusa genérica, sem travar", async () => {
    const meu = await cpfGuardado(gerente.usuarioId);
    for (const readmitir of [false, true]) {
      const antes = await maiorIdDaAuditoria();
      const e = await recusaSemTravar(criarUsuario(db, gerente, { nome: "Com meu CPF", login: `meu.cpf.${s}.${++n}`, senha: SENHA, cargo: "atendente", unidadeId, cpf: meu, readmitir }));
      expect(e.codigo).toBe("conflito");
      expect(e.message).toMatch(GENERICA);
      const rec = await ultimaRecusa(gerente, antes);
      expect(rec.alvo_id).toBeNull();
      expect(rec.detalhes).toEqual({ operacao: readmitir ? "readmitir" : "criar", motivo: "sem_alcance", cpf: "de_outra_pessoa" });
    }
    // Nada mudou no gerente.
    expect(await db.selectFrom("usuario").select(["ativo"]).where("id", "=", gerente.usuarioId).executeTakeFirstOrThrow()).toEqual({ ativo: true });
  });

  it("o administrador corrige o PRÓPRIO CPF com o do sócio investidor: recusa genérica, sem travar, e o CPF dele não muda", async () => {
    const meu = await cpfGuardado(adm.usuarioId);
    const doDono = await cpfGuardado(await idDoLogin("dono"));
    const antes = await maiorIdDaAuditoria();
    const e = await recusaSemTravar(definirCpfDoUsuario(db, adm, adm.usuarioId, { cpf: doDono }));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(GENERICA);
    expect(e.message).not.toContain("dono");
    expect(await ultimaRecusa(adm, antes)).toEqual({ alvo_id: null, detalhes: { operacao: "cpf", motivo: "sem_alcance", cpf: "de_outra_pessoa" } });
    expect(await cpfGuardado(adm.usuarioId)).toBe(meu);
  });

  it("o administrador corrige o PRÓPRIO CPF com o de alguém de outra unidade: recusa genérica, sem travar", async () => {
    const meu = await cpfGuardado(adm.usuarioId);
    const deLa = await cpfGuardado(gerente2.usuarioId);
    const antes = await maiorIdDaAuditoria();
    const e = await recusaSemTravar(definirCpfDoUsuario(db, adm, adm.usuarioId, { cpf: deLa }));
    expect(e.codigo).toBe("conflito");
    expect(e.message).toMatch(GENERICA);
    expect(e.message).not.toContain("U2");
    expect(await ultimaRecusa(adm, antes)).toEqual({ alvo_id: null, detalhes: { operacao: "cpf", motivo: "sem_alcance", cpf: "de_outra_pessoa" } });
    expect(await cpfGuardado(adm.usuarioId)).toBe(meu);
  });

  it("várias recusas ao mesmo tempo não esgotam as conexões: depois delas a gestão responde e o caixa entra", async () => {
    // Poucas conexões de propósito: na versão antiga, cada recusa prendia uma na transação e pedia outra para a auditoria.
    const pequeno = criarBanco(URL_TESTE, 3);
    try {
      const meu = await cpfGuardado(gerente.usuarioId);
      const antes = await maiorIdDaAuditoria();
      const tentativas = Array.from({ length: 9 }, () =>
        criarUsuario(pequeno, gerente, { nome: "Com meu CPF", login: `meu.cpf.${s}.${++n}`, senha: SENHA, cargo: "atendente", unidadeId, cpf: meu }),
      );
      const r = await semTravar(Promise.allSettled(tentativas), 3 * LIMITE);
      if (r.status === "rejected") throw r.reason;
      for (const t of r.value) {
        expect(t.status).toBe("rejected");
        expect((t as PromiseRejectedResult).reason).toBeInstanceOf(ErroDeRegra);
        expect(((t as PromiseRejectedResult).reason as ErroDeRegra).message).toMatch(GENERICA);
      }
      const registradas = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria
        WHERE id > ${antes} AND usuario_id = ${gerente.usuarioId} AND resultado = 'recusado' AND detalhes->>'motivo' = 'sem_alcance'`.execute(db);
      expect(registradas.rows[0]!.n).toBe(9);
      // A gestão continua de pé, pelas mesmas conexões.
      const um = await semTravar(sql<{ x: number }>`SELECT 1 AS x`.execute(pequeno));
      expect(um.status).toBe("fulfilled");
      const caixa = await semTravar(entrar(pequeno, { login: "caixa", senha: SENHA_DE_TESTE }, origem));
      expect(caixa.status).toBe("fulfilled");
    } finally {
      await pequeno.destroy();
    }
  }, 60000);
});

describe("7. a volta e a chave do desconto de funcionário (H11 da decisão 0063)", () => {
  let socio: Ator;
  beforeAll(async () => {
    socio = await atorDoCargo(db, "gerente_geral");
  });

  const chaveDe = async (usuarioId: number) =>
    (
      await sql<{ ligado: boolean; origem: string; mudado_por: number | null; mudado_em: Date }>`
        SELECT ligado, origem, mudado_por, mudado_em FROM funcionario_desconto_chave WHERE usuario_id = ${usuarioId}`.execute(db)
    ).rows[0] ?? null;
  const historicoDe = async (usuarioId: number) =>
    (await sql<{ id: string; antes: boolean; depois: boolean; por: number; em: Date }>`
      SELECT id::text, antes, depois, por, em FROM funcionario_desconto_chave_mudanca WHERE usuario_id = ${usuarioId} ORDER BY id`.execute(db)).rows;
  const temDesconto = async (usuarioId: number) => (await sql<{ v: boolean }>`SELECT funcionario_tem_desconto(${usuarioId}) AS v`.execute(db)).rows[0]!.v;

  /**
   * A pessoa desligada ANTES da migração 0080 não tem linha da chave (a 0080 só deu valor a quem estava ativo com cargo).
   * Simulada aqui tirando a linha com os gatilhos desligados nesta transação (só no banco de teste, pelo usuário dos testes,
   * superusuário, como em `zerarJanelaDoCodigoDaLoja`).
   */
  async function semLinhaDaChave(usuarioId: number) {
    if (!/_teste(\?|$)/.test(URL_TESTE)) throw new Error("Só no banco de teste.");
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`DELETE FROM funcionario_desconto_chave WHERE usuario_id = ${usuarioId}`.execute(trx);
    });
    expect(await chaveDe(usuarioId)).toBeNull();
    expect(await historicoDe(usuarioId)).toEqual([]);
  }

  /** Desliga a pessoa e pede a volta SEM confirmar: devolve o que a confirmação mostra (com a previsão da chave). */
  async function pedirVolta(p: { id: number; cpf: string }, cargo: Cargo) {
    const e = await erroDe(criarUsuario(db, socio, { nome: `Volta ${s} ${++n}`, login: `volta.chave.${s}.${n}`, senha: SENHA, cargo, unidadeId, cpf: p.cpf }));
    expect(e.codigo).toBe("conflito");
    return (e.dados as { readmitir: { matricula: number; desconto?: boolean } }).readmitir;
  }
  const voltar = (p: { cpf: string }, cargo: Cargo) =>
    criarUsuario(db, socio, { nome: `Voltou ${s} ${++n}`, login: `voltou.chave.${s}.${n}`, senha: SENHA, cargo, unidadeId, cpf: p.cpf, readmitir: true });

  it("chave \"não\" dada pela gerência continua \"não\" na volta; o histórico fica intacto", async () => {
    const p = await novaPessoa("atendente");
    await mudarChaveDoDesconto(db, adm, p.id, { ligado: false });
    await desligarUsuario(db, adm, p.id);
    const antes = await chaveDe(p.id);
    const histAntes = await historicoDe(p.id);
    expect(antes).toMatchObject({ ligado: false, origem: "gerencia", mudado_por: adm.usuarioId });
    expect(histAntes.map(({ antes, depois, por }) => ({ antes, depois, por }))).toEqual([{ antes: true, depois: false, por: adm.usuarioId }]);

    expect(await pedirVolta(p, "caixa")).toMatchObject({ matricula: p.matricula, desconto: false });
    const r = await voltar(p, "caixa");
    expect(r.readmitida).toBe(true);
    expect(r.desconto).toMatchObject({ ligado: false, origem: "gerencia" });
    expect(await chaveDe(p.id)).toEqual(antes);
    expect(await historicoDe(p.id)).toEqual(histAntes);
    expect(await temDesconto(p.id)).toBe(false);
  });

  it("sem linha da chave (desligada antes da 0080): volta com o padrão do cadastro, autor = quem trouxe de volta", async () => {
    const p = await novaPessoa("cozinheira");
    await desligarUsuario(db, adm, p.id);
    await semLinhaDaChave(p.id);

    expect(await pedirVolta(p, "cozinheira")).toMatchObject({ desconto: true });
    const r = await voltar(p, "cozinheira");
    expect(r.desconto).toMatchObject({ ligado: true, origem: "cadastro", mudadoPor: socio.nome });
    expect(await chaveDe(p.id)).toMatchObject({ ligado: true, origem: "cadastro", mudado_por: socio.usuarioId });
    // O padrão não é mudança da gerência: nada no histórico.
    expect(await historicoDe(p.id)).toEqual([]);
    expect(await temDesconto(p.id)).toBe(true);
  });

  it("sem linha da chave e volta como contador: \"não\" (o padrão do contador)", async () => {
    const p = await novaPessoa("cozinheira");
    await desligarUsuario(db, adm, p.id);
    await semLinhaDaChave(p.id);

    expect(await pedirVolta(p, "contador")).toMatchObject({ desconto: false });
    const r = await voltar(p, "contador");
    expect(r.desconto).toMatchObject({ ligado: false, origem: "cadastro", mudadoPor: socio.nome });
    expect(await chaveDe(p.id)).toMatchObject({ ligado: false, origem: "cadastro", mudado_por: socio.usuarioId });
    expect(await historicoDe(p.id)).toEqual([]);
    expect(await temDesconto(p.id)).toBe(false);
  });

  it("com \"sim\" e volta como contador: fica SEM o desconto (H11 respondida, migração 0084); a chave gravada não muda e não se liga", async () => {
    const p = await novaPessoa("atendente");
    await desligarUsuario(db, adm, p.id);
    const antes = await chaveDe(p.id);
    expect(antes).toMatchObject({ ligado: true, origem: "cadastro", mudado_por: adm.usuarioId });

    expect(await pedirVolta(p, "contador")).toMatchObject({ desconto: false });
    const r = await voltar(p, "contador");
    expect(r.cargos).toEqual(["contador"]);
    expect(r.desconto).toMatchObject({ ligado: false, contadorExterno: true });
    // A regra do banco anula: a chave gravada fica como estava (ninguém da gerência escolheu "não"), sem histórico.
    expect(await chaveDe(p.id)).toEqual(antes);
    expect(await historicoDe(p.id)).toEqual([]);
    expect(await temDesconto(p.id)).toBe(false);
    expect((await listarUsuarios(db, socio)).find((u) => u.id === p.id)!.desconto).toMatchObject({ ligado: false, contadorExterno: true });
    // Ligar a chave dele é recusado, com a frase clara.
    expect((await erroDe(mudarChaveDoDesconto(db, adm, p.id, { ligado: true }))).message).toBe(CONTADOR_SEM_DESCONTO);
    // O mesmo de um contador novo.
    const novo = await novaPessoa("contador");
    expect(novo.desconto).toMatchObject({ ligado: false, origem: "cadastro", contadorExterno: true });
  });

  it("sonda S4 do revisor: quem voltou como contador com o \"sim\" antigo e ganha outro cargo continua SEM o desconto (regra estrita)", async () => {
    const p = await novaPessoa("atendente");
    await desligarUsuario(db, adm, p.id);
    await voltar(p, "contador");
    const gravada = await chaveDe(p.id);
    expect(gravada).toMatchObject({ ligado: true });
    expect(await temDesconto(p.id)).toBe(false);
    // Antes (a exceção "contador com outro cargo segue a chave"), o "sim" antigo voltava a valer aqui, sem histórico.
    // Desde 26/12/2026 o darCargo nem dá outro cargo ao contador (decisão 0041, item 9); o dado antigo, direto no banco.
    expect((await erroDe(darCargo(db, adm, p.id, { cargo: "motoboy" }))).message).toBe(CONTADOR_SEM_OUTRO_CARGO);
    await cargoDeDadoAntigo(db, p.id, "motoboy", adm.usuarioId);
    expect(await temDesconto(p.id)).toBe(false);
    expect((await listarUsuarios(db, socio)).find((u) => u.id === p.id)!.desconto).toMatchObject({ ligado: false, contadorExterno: true });
    expect((await erroDe(mudarChaveDoDesconto(db, adm, p.id, { ligado: true }))).message).toBe(CONTADOR_SEM_DESCONTO);
    expect(await chaveDe(p.id)).toEqual(gravada);
    expect(await historicoDe(p.id)).toEqual([]);
  });

  it("ex-contador com \"sim\" gravado volta com outro cargo: a previsão e a volta dizem \"sim\" (vale a chave gravada)", async () => {
    // Era atendente e contador ("sim"), ficou só contador e foi desligado: hoje não tem desconto.
    const p = await novaPessoa("atendente");
    await cargoDeDadoAntigo(db, p.id, "contador", adm.usuarioId); // dado antigo: hoje o darCargo recusa (decisão 0041, item 9)
    await tirarCargo(db, adm, p.id, { cargo: "atendente" });
    await desligarUsuario(db, adm, p.id);
    expect(await chaveDe(p.id)).toMatchObject({ ligado: true });
    // Volta como caixa: a chave gravada ("sim") volta a valer.
    expect(await pedirVolta(p, "caixa")).toMatchObject({ desconto: true });
    const r = await voltar(p, "caixa");
    expect(r.desconto).toMatchObject({ ligado: true, contadorExterno: false });
    expect(await temDesconto(p.id)).toBe(true);
  });

  it("a previsão da chave vai só para quem vê a chave na lista: todo cargo que traz gente de volta tem usuarios.ver", () => {
    for (const [cargo, acoes] of Object.entries(PERMISSOES) as [string, readonly string[]][]) {
      if (acoes.includes("usuarios.gerenciar")) expect(acoes, cargo).toContain("usuarios.ver");
    }
  });
});
