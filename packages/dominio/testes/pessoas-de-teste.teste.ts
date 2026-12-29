/**
 * Pessoas de teste da homologação (`erp pessoas-de-teste`), contra PostgreSQL real, num banco só deste arquivo (as 12
 * pessoas, o programador e os avisos não atrapalham os outros testes): a trava (nunca na produção, nem sem declarar), uma
 * pessoa por cargo menos o sócio investidor, quem já existe não duplica (senha trocada, mesma matrícula, cargo dado), a
 * segunda vez não muda nada, quem não começa com "teste." nunca é tocado, todo mundo entra com a senha de teste pela
 * entrada de verdade, quem exige o autenticador continua exigindo, o código do tablet não colide, e a auditoria. Só dados
 * fictícios.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, recriarBancoDeTeste, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  atorDaSessao,
  CARGOS,
  codigoValido,
  conferirSenha,
  cpfFicticio,
  criarUsuario,
  definirNovaSenha,
  desligarUsuario,
  entrar,
  ErroDeRegra,
  hashSenha,
  motivoParaRecusarPessoasDeTeste,
  PESSOAS_DE_TESTE,
  motivoParaRecusarSenhaDeTeste,
  prepararPessoasDeTeste,
  situacaoEscrita,
  trocarCargoAtivo,
  type Ator,
  type ResultadoDasPessoasDeTeste,
} from "../src/index";
import { abrirSempre, atorDoCargo, cargoDeDadoAntigo, passarSegundoFator } from "./apoio";
import { semear } from "../src/semente";

const URL_TESTE = urlDoBancoDeTeste();
/** Banco só deste arquivo, ao lado do banco de teste (ex.: erp_teste -> erp_vitest_pessoas_teste). */
const URL_PROPRIA = (() => {
  const u = new URL(URL_TESTE);
  u.pathname = "/" + decodeURIComponent(u.pathname.slice(1)).replace(/_teste$/, "") + "_vitest_pessoas_teste";
  return u.href;
})();
const HOMOLOGACAO = { ERP_AMBIENTE: "homologacao" } as const;
/** Senha só deste teste (a de verdade é digitada no servidor; nenhuma fica no repositório). */
const SENHA = "senha-so-deste-teste-1";

let db: Banco;
let admin: Ator;

async function erroDe(p: Promise<unknown>): Promise<Error> {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
const um = async <T>(q: Promise<{ rows: T[] }>) => (await q).rows[0]!;
const idDe = async (login: string) => (await um(sql<{ id: number }>`SELECT id FROM usuario WHERE lower(login) = ${login}`.execute(db))).id;
const entrarComASenhaDeTeste = (login: string) => entrar(db, { login, senha: SENHA }, { ip: "127.0.0.1", agente: "teste" });
/** Quem não é de teste, como está no banco (senha, código, nome, ativo e cargos): para provar que nada mudou. */
const foto = async () =>
  (
    await sql<{ login: string; linha: string }>`
      SELECT u.login, concat_ws('|', u.nome, u.senha_hash, u.senha_provisoria, u.codigo_hash, u.ativo, u.totp_segredo,
        (SELECT string_agg(p.perfil_codigo || ':' || coalesce(p.removido_em::text, ''), ',' ORDER BY p.id) FROM usuario_perfil p WHERE p.usuario_id = u.id)) AS linha
      FROM usuario u WHERE u.login NOT LIKE 'teste.%' ORDER BY u.id`.execute(db)
  ).rows;
const auditoriaDoComando = async () =>
  Number((await um(sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE detalhes->>'comando' = 'erp pessoas-de-teste'`.execute(db))).n);

beforeAll(async () => {
  await recriarBancoDeTeste(URL_PROPRIA);
  db = criarBanco(URL_PROPRIA, 4);
  await semear(db);
  await abrirSempre(db);
  admin = await atorDoCargo(db, "administrador");
}, 180_000);
afterAll(async () => {
  await db?.destroy();
  // Não deixa o banco do teste para trás (disco).
  const u = new URL(URL_PROPRIA);
  const nome = u.pathname.slice(1);
  u.pathname = "/postgres";
  const adm = criarBanco(u.href, 1);
  for (let tentativa = 1; ; tentativa++) {
    try {
      await sql.raw(`DROP DATABASE IF EXISTS "${nome}" WITH (FORCE)`).execute(adm);
      break;
    } catch (e) {
      if (tentativa >= 10 || !/permission denied to terminate process/.test(String(e))) throw e;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  await adm.destroy();
});

describe("a lista e a trava", () => {
  it("uma pessoa por cargo, menos o sócio investidor; nome e usuário no modelo do responsável", () => {
    expect(PESSOAS_DE_TESTE.map((p) => p.cargo)).toEqual(CARGOS.filter((c) => c !== "dono"));
    expect(PESSOAS_DE_TESTE.map((p) => [p.nome, p.login])).toEqual([
      ["Teste administrador", "teste.administrador"],
      ["Teste sócio gerente", "teste.socio.gerente"],
      ["Teste gerente", "teste.gerente"],
      ["Teste financeiro", "teste.financeiro"],
      ["Teste supervisor", "teste.supervisor"],
      ["Teste atendente", "teste.atendente"],
      ["Teste caixa", "teste.caixa"],
      ["Teste cozinheira", "teste.cozinheira"],
      ["Teste auxiliar de cozinha", "teste.auxiliar.cozinha"],
      ["Teste motoboy próprio", "teste.motoboy"],
      ["Teste contador externo", "teste.contador"],
      ["Teste programador", "teste.programador"],
    ]);
  });

  it("só na homologação; produção, vazio, desenvolvimento e treino recusam", () => {
    expect(motivoParaRecusarPessoasDeTeste({ ERP_AMBIENTE: "homologacao" })).toBeNull();
    expect(motivoParaRecusarPessoasDeTeste({ ERP_AMBIENTE: "producao", NODE_ENV: "production" })).toMatch(/PRODUÇÃO/);
    for (const env of [{}, { NODE_ENV: "test" }, { ERP_AMBIENTE: "desenvolvimento" }, { ERP_AMBIENTE: "treino" }, { ERP_AMBIENTE: "Homologacao" }])
      expect(motivoParaRecusarPessoasDeTeste(env), JSON.stringify(env)).toMatch(/sem a confirmação de que é a homologação/);
  });

  it("a senha digitada segue a regra do cadastro (pelo menos 10 caracteres)", () => {
    expect(motivoParaRecusarSenhaDeTeste(SENHA)).toBeNull();
    expect(motivoParaRecusarSenhaDeTeste("123456789")).toMatch(/pelo menos 10/);
    expect(motivoParaRecusarSenhaDeTeste("")).toMatch(/pelo menos 10/);
    expect(motivoParaRecusarSenhaDeTeste("x".repeat(201))).not.toBeNull();
  });

  it("recusa na produção, sem declarar, no treino e com senha curta, sem tocar em nada", async () => {
    const antes = await foto();
    const usuarios = async () => Number((await um(sql<{ n: string }>`SELECT count(*)::text AS n FROM usuario`.execute(db))).n);
    const n = await usuarios();
    const e = await erroDe(prepararPessoasDeTeste(db, SENHA, { ERP_AMBIENTE: "producao", NODE_ENV: "production" }));
    expect(e).toBeInstanceOf(ErroDeRegra);
    expect(e.message).toMatch(/nunca vão para a produção/);
    expect((await erroDe(prepararPessoasDeTeste(db, SENHA, {}))).message).toMatch(/sem a confirmação/);
    expect((await erroDe(prepararPessoasDeTeste(db, SENHA, { ERP_AMBIENTE: "treino" }))).message).toMatch(/sem a confirmação/);
    expect((await erroDe(prepararPessoasDeTeste(db, "curta", HOMOLOGACAO))).message).toMatch(/pelo menos 10/);
    expect(await usuarios()).toBe(n);
    expect(await foto()).toEqual(antes);
    expect(await auditoriaDoComando()).toBe(0);
  });
});

describe("cria e acerta", () => {
  let primeira: ResultadoDasPessoasDeTeste;
  let fotoAntes: Awaited<ReturnType<typeof foto>>;
  let matriculaDaCozinheira: number;
  let sessaoDaCozinheira: string;

  beforeAll(async () => {
    // O que o responsável já tinha feito pela tela: teste.cozinheira (outra senha, com sessão aberta), teste.supervisor (a
    // senha de teste, mas provisória) e teste.gerente criado com outro cargo.
    const c = await criarUsuario(db, admin, { nome: "Teste cozinheira", login: "teste.cozinheira", senha: "outra-senha-dela-1", cargo: "cozinheira", cpf: cpfFicticio() });
    matriculaDaCozinheira = c.matricula!;
    sessaoDaCozinheira = (await entrar(db, { login: "teste.cozinheira", senha: "outra-senha-dela-1" }, { ip: null, agente: "teste" })).token;
    await criarUsuario(db, admin, { nome: "Teste supervisor", login: "teste.supervisor", senha: SENHA, cargo: "supervisor", cpf: cpfFicticio() });
    await sql`UPDATE usuario SET senha_provisoria = true WHERE login = 'teste.supervisor'`.execute(db);
    await criarUsuario(db, admin, { nome: "Teste gerente", login: "teste.gerente", senha: "outra-senha-dele-1", cargo: "atendente", cpf: cpfFicticio() });
    // Alguém de fora (da semente) com o primeiro código da lista: a cozinha de teste não pode receber o mesmo.
    await sql`UPDATE usuario SET codigo_hash = ${await hashSenha("4719")} WHERE login = 'atendente'`.execute(db);
    fotoAntes = await foto();
    primeira = await prepararPessoasDeTeste(db, SENHA, HOMOLOGACAO);
  }, 120_000);

  it("uma pessoa por cargo; quem não existia nasce, quem existia não duplica", async () => {
    expect(primeira.pessoas.map((p) => p.login)).toEqual(PESSOAS_DE_TESTE.map((p) => p.login));
    const porLogin = new Map(primeira.pessoas.map((p) => [p.login, p]));
    for (const p of primeira.pessoas) {
      if (["teste.cozinheira", "teste.supervisor", "teste.gerente"].includes(p.login)) continue;
      expect(p.situacao, p.login).toBe("criado");
      expect(situacaoEscrita(p)).toBe("criado");
      expect(p.matricula).toMatch(/^\d{4,}$/);
    }
    expect(porLogin.get("teste.cozinheira")!.situacao).toBe("senha_trocada");
    expect(situacaoEscrita(porLogin.get("teste.cozinheira")!)).toBe("já existia, senha trocada; código novo");
    expect(porLogin.get("teste.supervisor")!.situacao).toBe("senha_trocada");
    expect(situacaoEscrita(porLogin.get("teste.gerente")!)).toBe("já existia, senha trocada; cargo dado");
    for (const p of PESSOAS_DE_TESTE) {
      const n = await um(sql<{ n: number }>`SELECT count(*)::int AS n FROM usuario WHERE lower(login) = ${p.login}`.execute(db));
      expect(n.n, p.login).toBe(1);
    }
  });

  it("teste.cozinheira fica com a mesma matrícula e a sessão aberta com a senha antiga cai", async () => {
    expect(primeira.pessoas.find((p) => p.login === "teste.cozinheira")!.matricula).toBe(String(matriculaDaCozinheira).padStart(4, "0"));
    expect(await atorDaSessao(db, sessaoDaCozinheira)).toBeNull();
    expect((await erroDe(entrar(db, { login: "teste.cozinheira", senha: "outra-senha-dela-1" }, { ip: null, agente: "teste" }))).message).toMatch(/incorretos/);
  });

  it("teste.gerente ganha o cargo de gerente e mantém o de atendente (nada se apaga)", async () => {
    const cargos = (await sql<{ perfil_codigo: string }>`SELECT perfil_codigo FROM usuario_perfil WHERE usuario_id = ${await idDe("teste.gerente")} AND removido_em IS NULL ORDER BY perfil_codigo`.execute(db)).rows;
    expect(cargos.map((c) => c.perfil_codigo)).toEqual(["atendente", "gerente"]);
  });

  it("todo mundo entra com a senha de teste, sem troca; sócio gerente, administrador, programador, financeiro e contador ainda pedem o autenticador", async () => {
    for (const p of PESSOAS_DE_TESTE) {
      const { ator } = await entrarComASenhaDeTeste(p.login);
      expect(ator.cargos, p.login).toContain(p.cargo);
      const privilegiado = ["gerente_geral", "administrador", "programador", "financeiro", "contador"].includes(p.cargo);
      expect(ator.segundoFator, p.login).toBe(privilegiado ? "pendente" : "nao_exige");
      if (privilegiado) expect(ator.segundoFatorConfigurado, p.login).toBe(false);
      expect(primeira.pessoas.find((x) => x.login === p.login)!.pedeAutenticador).toBe(privilegiado);
    }
    const u = await um(sql<{ n: number }>`SELECT count(*)::int AS n FROM usuario WHERE login LIKE 'teste.%' AND (senha_provisoria OR totp_segredo IS NOT NULL)`.execute(db));
    expect(u.n).toBe(0);
    // Pela matrícula também (decisão 0063).
    const caixa = primeira.pessoas.find((p) => p.login === "teste.caixa")!;
    expect((await entrar(db, { login: caixa.matricula, senha: SENHA }, { ip: null, agente: "teste" })).ator.login).toBe("teste.caixa");
  });

  it("cozinheira e auxiliar ganham códigos da regra, diferentes entre si e do código de todas as outras pessoas", async () => {
    const comCodigo = primeira.pessoas.filter((p) => p.codigo !== null);
    expect(comCodigo.map((p) => p.login)).toEqual(["teste.cozinheira", "teste.auxiliar.cozinha"]);
    const [a, b] = comCodigo.map((p) => p.codigo!);
    expect(a).not.toBe(b);
    expect(a).not.toBe("4719");
    for (const p of comCodigo) {
      expect(codigoValido.safeParse(p.codigo).success).toBe(true);
      expect(new Set(p.codigo!).size).toBe(4);
      const u = await um(sql<{ id: number; codigo_hash: string }>`SELECT id, codigo_hash FROM usuario WHERE login = ${p.login}`.execute(db));
      expect(await conferirSenha(u.codigo_hash, p.codigo!)).toBe(true);
      const outros = (await sql<{ codigo_hash: string }>`SELECT codigo_hash FROM usuario WHERE codigo_hash IS NOT NULL AND ativo AND id <> ${u.id}`.execute(db)).rows;
      expect(outros.length).toBeGreaterThan(0);
      for (const o of outros) expect(await conferirSenha(o.codigo_hash, p.codigo!)).toBe(false);
    }
  });

  it("quem não começa com \"teste.\" não foi tocado", async () => {
    expect(await foto()).toEqual(fotoAntes);
  });

  it("CPF fictício para quem nasceu; auditoria sem autor, pelo terminal, sem a senha; aviso aos sócios pelo programador", async () => {
    const semCpf = await um(sql<{ n: number }>`
      SELECT count(*)::int AS n FROM usuario u WHERE u.login LIKE 'teste.%' AND NOT EXISTS (SELECT 1 FROM usuario_cpf c WHERE c.usuario_id = u.id AND c.ate IS NULL)`.execute(db));
    expect(semCpf.n).toBe(0);
    const linhas = (
      await sql<{ acao: string; operacao: string; login: string; usuario_id: number | null; via: string; texto: string }>`
        SELECT a.acao, a.detalhes->>'operacao' AS operacao, u.login, a.usuario_id, a.detalhes->>'via' AS via, a.detalhes::text AS texto
        FROM auditoria a JOIN usuario u ON u.id = a.alvo_id::int
        WHERE a.detalhes->>'comando' = 'erp pessoas-de-teste' ORDER BY a.id`.execute(db)
    ).rows;
    for (const l of linhas) {
      expect(l.usuario_id).toBeNull();
      expect(l.via).toBe("terminal_do_servidor");
      expect(l.texto).not.toContain(SENHA);
      expect(l.texto).not.toMatch(/"codigo"/);
    }
    const de = (login: string) => linhas.filter((l) => l.login === login).map((l) => `${l.acao}:${l.operacao}`);
    expect(de("teste.caixa")).toEqual(["usuarios.gerenciar:criar"]);
    expect(de("teste.auxiliar.cozinha")).toEqual(["usuarios.gerenciar:criar", "codigo.definir:definir_codigo"]);
    expect(de("teste.cozinheira")).toEqual(["usuarios.nova_senha:senha_de_teste", "codigo.definir:definir_codigo"]);
    expect(de("teste.gerente")).toEqual(["usuarios.gerenciar:dar_cargo", "usuarios.nova_senha:senha_de_teste"]);
    expect(linhas).toHaveLength(9 + 2 + 2 + 1 + 1);
    const avisos = (
      await sql<{ login: string; texto: string }>`
        SELECT u.login, a.texto FROM aviso a JOIN usuario u ON u.id = a.para_usuario_id
        WHERE a.tipo = 'usuarios.socio_investidor' AND a.dados->>'via' = 'terminal_do_servidor' ORDER BY u.login`.execute(db)
    ).rows;
    expect(avisos.map((a) => a.login)).toEqual(["dono", "teste.programador"]);
    expect(avisos[0]!.texto).toMatch(/pelo terminal do servidor \(comando erp pessoas-de-teste\).*cadastrou Teste programador .*com o cargo de Programador/);
  });

  it("a segunda vez não muda nada: mesma senha, mesma matrícula, mesmos códigos, sessões abertas ficam, sem auditoria nova", async () => {
    const sessao = (await entrarComASenhaDeTeste("teste.caixa")).token;
    const hashes = async () => (await sql<{ login: string; senha_hash: string; codigo_hash: string | null; matricula: number }>`SELECT login, senha_hash, codigo_hash, matricula FROM usuario WHERE login LIKE 'teste.%' ORDER BY login`.execute(db)).rows;
    const antes = await hashes();
    const auditoria = await auditoriaDoComando();
    const segunda = await prepararPessoasDeTeste(db, SENHA, HOMOLOGACAO);
    expect(segunda.pessoas.map((p) => p.situacao)).toEqual(PESSOAS_DE_TESTE.map(() => "sem_mudanca"));
    expect(segunda.pessoas.map((p) => situacaoEscrita(p))).toEqual(PESSOAS_DE_TESTE.map(() => "já existia, já estava certo"));
    expect(segunda.pessoas.map((p) => [p.login, p.matricula, p.codigo])).toEqual(primeira.pessoas.map((p) => [p.login, p.matricula, p.codigo]));
    expect(await hashes()).toEqual(antes);
    expect(await auditoriaDoComando()).toBe(auditoria);
    expect(await atorDaSessao(db, sessao)).not.toBeNull();
    expect(await foto()).toEqual(fotoAntes);
  });

  it("não mexe em quem está desligado nem em quem tem o cargo de sócio investidor", async () => {
    await desligarUsuario(db, admin, await idDe("teste.financeiro"));
    const contador = await idDe("teste.contador");
    // Um "teste." que virou sócio investidor (só aqui, direto no banco): a senha dele não é trocada pelo terminal.
    // (o contador com outro cargo é dado antigo: hoje o darCargo e o banco, migração 0176, recusam)
    await cargoDeDadoAntigo(db, contador, "dono", null, (await sql<{ id: number }>`SELECT min(id)::int AS id FROM unidade`.execute(db)).rows[0]!.id);
    await sql`UPDATE usuario SET senha_hash = ${await hashSenha("senha-do-socio-1")} WHERE login IN ('teste.contador', 'teste.financeiro')`.execute(db);
    const antes = (await sql<{ senha_hash: string }>`SELECT senha_hash FROM usuario WHERE login IN ('teste.contador', 'teste.financeiro') ORDER BY login`.execute(db)).rows;
    const r = await prepararPessoasDeTeste(db, SENHA, HOMOLOGACAO);
    const por = new Map(r.pessoas.map((p) => [p.login, p]));
    expect(por.get("teste.financeiro")!.situacao).toBe("pulado");
    expect(situacaoEscrita(por.get("teste.financeiro")!)).toMatch(/NÃO MEXIDO: está desligado/);
    expect(por.get("teste.contador")!.situacao).toBe("pulado");
    expect(situacaoEscrita(por.get("teste.contador")!)).toMatch(/NÃO MEXIDO: tem o cargo de Sócio investidor/);
    expect(r.pessoas.filter((p) => p.situacao !== "pulado").every((p) => p.situacao === "sem_mudanca")).toBe(true);
    expect((await sql<{ senha_hash: string }>`SELECT senha_hash FROM usuario WHERE login IN ('teste.contador', 'teste.financeiro') ORDER BY login`.execute(db)).rows).toEqual(antes);
    expect(r.semPessoa.map((s) => s.cargo)).toEqual(["dono"]);
  });
});

describe("o Programador de teste e a quarentena (revisão do PR 389)", () => {
  const donoId = () => idDe("dono");
  /** Entra como teste.programador com a senha de teste e passa pelo autenticador (configura na primeira vez). */
  const comoProgramador = async () => {
    const ator = await passarSegundoFator(db, (await entrarComASenhaDeTeste("teste.programador")).ator);
    return ator.cargoAtivo === "programador" ? ator : trocarCargoAtivo(db, ator, { cargo: "programador" });
  };
  const recusaDaQuarentena = async (programador: Ator) => {
    const e = await erroDe(definirNovaSenha(db, programador, await donoId()));
    expect(e).toBeInstanceOf(ErroDeRegra);
    expect(e.message).toMatch(/cargo de Programador há menos de 24 horas/);
    const a = await um(sql<{ motivo: string }>`
      SELECT detalhes->>'motivo' AS motivo FROM auditoria WHERE usuario_id = ${programador.usuarioId} AND acao = 'usuarios.nova_senha'
        AND resultado = 'recusado' ORDER BY id DESC LIMIT 1`.execute(db));
    expect(a.motivo).toBe("programador_em_quarentena");
  };

  it("todo cargo dado pelo comando tem autor (a própria pessoa), nunca vazio", async () => {
    const r = (
      await sql<{ login: string; perfil_codigo: string; ok: boolean }>`
        SELECT u.login, p.perfil_codigo, p.criado_por = u.id AS ok FROM usuario_perfil p JOIN usuario u ON u.id = p.usuario_id
        WHERE u.login LIKE 'teste.%' AND p.perfil_codigo <> 'dono' AND p.criado_por IS DISTINCT FROM ${admin.usuarioId}
        ORDER BY u.login`.execute(db)
    ).rows;
    // Os 9 criados pelo comando, mais o cargo de gerente dado a teste.gerente (os da tela têm o administrador como autor;
    // o de sócio investidor de teste.contador foi posto à mão no teste anterior).
    expect(r).toHaveLength(10);
    expect(r.every((l) => l.ok)).toBe(true);
  });

  it("o Programador criado pelo comando começa na quarentena: com o autenticador, não define senha nova do sócio investidor", async () => {
    const programador = await comoProgramador();
    expect(programador.segundoFator).toBe("ok");
    await recusaDaQuarentena(programador);
  });

  it("o cargo de Programador dado a quem já existia também começa na quarentena, e dar o cargo e trocar a senha são dois avisos", async () => {
    const id = await idDe("teste.programador");
    // Como se o responsável tivesse cadastrado teste.programador pela tela com outro cargo e outra senha.
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) SELECT ${id}, 'atendente', min(id), ${admin.usuarioId} FROM unidade`.execute(db);
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${admin.usuarioId} WHERE usuario_id = ${id} AND perfil_codigo = 'programador' AND removido_em IS NULL`.execute(db);
    await sql`UPDATE usuario SET senha_hash = ${await hashSenha("outra-senha-do-prog-1")} WHERE id = ${id}`.execute(db);
    const avisos = async () =>
      (
        await sql<{ operacao: string }>`
          SELECT dados->>'operacao' AS operacao FROM aviso WHERE para_usuario_id = ${await donoId()} AND dados->>'via' = 'terminal_do_servidor'
            AND (dados->>'alvoId')::int = ${id} ORDER BY id`.execute(db)
      ).rows.map((a) => a.operacao);
    const antes = await avisos();
    const r = await prepararPessoasDeTeste(db, SENHA, HOMOLOGACAO);
    expect(situacaoEscrita(r.pessoas.find((p) => p.login === "teste.programador")!)).toBe("já existia, senha trocada; cargo dado");
    expect((await avisos()).slice(antes.length)).toEqual(["dar_cargo", "senha_de_teste"]);
    await recusaDaQuarentena(await comoProgramador());
  });

  it("o Programador fora da quarentena e sem autenticador não tem a senha trocada; com o autenticador, tem", async () => {
    const id = await idDe("teste.programador");
    await sql`UPDATE usuario_perfil SET criado_em = now() - interval '25 hours' WHERE usuario_id = ${id} AND perfil_codigo = 'programador' AND removido_em IS NULL`.execute(db);
    await sql`UPDATE usuario SET totp_segredo = NULL, senha_hash = ${await hashSenha("outra-senha-do-prog-2")} WHERE id = ${id}`.execute(db);
    const hash = async () => (await um(sql<{ senha_hash: string }>`SELECT senha_hash FROM usuario WHERE id = ${id}`.execute(db))).senha_hash;
    const antes = await hash();
    const r = await prepararPessoasDeTeste(db, SENHA, HOMOLOGACAO);
    const p = r.pessoas.find((x) => x.login === "teste.programador")!;
    expect(p.situacao).toBe("pulado");
    expect(situacaoEscrita(p)).toMatch(/NÃO MEXIDO: é Programador há mais de 24 h e não configurou o aplicativo autenticador/);
    expect(await hash()).toBe(antes);
    // Com o autenticador configurado, a senha conhecida não basta para entrar: a senha é trocada.
    await sql`UPDATE usuario SET totp_segredo = 'segredo-configurado' WHERE id = ${id}`.execute(db);
    const r2 = await prepararPessoasDeTeste(db, SENHA, HOMOLOGACAO);
    expect(r2.pessoas.find((x) => x.login === "teste.programador")!.situacao).toBe("senha_trocada");
    expect(await conferirSenha(await hash(), SENHA)).toBe(true);
  });
});

describe("o contador de teste não fica junto com outro cargo (decisão 0041, item 9; revisão do PR 504, B3)", () => {
  const cargosDe = async (id: number) =>
    (await sql<{ c: string }>`SELECT perfil_codigo AS c FROM usuario_perfil WHERE usuario_id = ${id} AND removido_em IS NULL ORDER BY perfil_codigo`.execute(db)).rows.map((x) => x.c);
  /** Troca, direto no banco, todos os cargos vigentes da pessoa por um só (o histórico fica). */
  const soComOCargo = async (id: number, cargo: string) => {
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${id} WHERE usuario_id = ${id} AND removido_em IS NULL`.execute(db);
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) SELECT ${id}, ${cargo}, min(id), ${id} FROM unidade`.execute(db);
  };

  it("teste.contador com outro cargo não ganha o de contador, e teste.atendente que é contador não ganha o de atendente: os dois pulados, nada gravado", async () => {
    const contador = await idDe("teste.contador");
    const atendente = await idDe("teste.atendente");
    await soComOCargo(contador, "caixa");
    await soComOCargo(atendente, "contador");
    const r = await prepararPessoasDeTeste(db, SENHA, HOMOLOGACAO);
    const por = new Map(r.pessoas.map((p) => [p.login, p]));
    expect(por.get("teste.contador")!.situacao).toBe("pulado");
    expect(situacaoEscrita(por.get("teste.contador")!)).toMatch(/NÃO MEXIDO: já tem outro cargo, e o cargo de contador não fica junto com outro cargo/);
    expect(por.get("teste.atendente")!.situacao).toBe("pulado");
    expect(situacaoEscrita(por.get("teste.atendente")!)).toMatch(/NÃO MEXIDO: tem o cargo de contador, e o cargo de contador não fica junto com outro cargo/);
    expect(await cargosDe(contador)).toEqual(["caixa"]);
    expect(await cargosDe(atendente)).toEqual(["contador"]);
    // Acertado pela tela (aqui, direto no banco), o comando volta a cuidar das duas pessoas.
    await soComOCargo(contador, "contador");
    await soComOCargo(atendente, "atendente");
    const r2 = await prepararPessoasDeTeste(db, SENHA, HOMOLOGACAO);
    for (const login of ["teste.contador", "teste.atendente"]) expect(r2.pessoas.find((p) => p.login === login)!.situacao, login).not.toBe("pulado");
  });
});
