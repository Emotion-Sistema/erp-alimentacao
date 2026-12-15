/**
 * Código de uso único para ligar o desconto de funcionário na loja online (decisão 0061; condição da 0059 antes do
 * "Publique tudo"). Contra PostgreSQL real, só dados fictícios. A gestão gera (papel do aplicativo); a loja usa pelo papel
 * restrito dela (`erp_loja`, as mesmas permissões da implantação), sem receber nenhum dado de senha da equipe. O limite de
 * tentativas está no banco e vale mesmo para uma loja comprometida (que chama as funções direto e desfaz transações).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS,
  CODIGO_DA_LOJA_VALE_MINUTOS,
  contaDaSessao,
  criarUsuario,
  entrarComCodigo,
  enviadorSimulado,
  ErroDeRegra,
  FORMATO_DO_CODIGO_DA_LOJA,
  FUNCIONARIO_NAO_LIGOU,
  gerarMeuCodigoDaLoja,
  LIMITE_DO_CODIGO_DA_LOJA,
  ligarContaAoFuncionario,
  marcarCodigosDaLojaVencidos,
  normalizarCodigoDaLoja,
  pedirCodigoDeEntrada,
  resumoDoCodigoDaLoja,
  SENHA_DE_TESTE,
  situacaoDoMeuCodigoDaLoja,
  sortearCodigoDaLoja,
  verContaDoCliente,
  VERSAO_DO_ACEITE,
  type Ator,
  type Cargo,
} from "../src/index";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
/** Duas conexões no papel da loja pública: duas lojas ao mesmo tempo. */
let loja: Banco;
let outraLoja: Banco;
let dono: Ator;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const negado = /permission denied|permissão negada/;
const origem = { ip: null };

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("esperava um erro de regra");
}

/** Uma conta de cliente da loja, criada pelo papel da loja. */
async function novaConta(banco: Banco = loja) {
  const email = `codigo.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(banco, { email }, enviadorSimulado);
  const r = await entrarComCodigo(banco, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente código ${s}`, telefone: `3299${String(1_000_000 + n).padStart(7, "0")}`, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  return { segredo: r.segredo, contaId: (await contaDaSessao(banco, r.segredo))!.contaId };
}

/** Um funcionário novo deste arquivo (não mexe nos logins da semente, que outros arquivos usam), já logado. */
async function funcionario(cargo: Cargo = "atendente"): Promise<Ator> {
  const login = `cod.${cargo.replace("_", ".")}.${s}.${++n}`;
  await criarUsuario(db, dono, { nome: `Funcionário código ${cargo} ${s}`, login, senha: SENHA_DE_TESTE, cargo });
  return atorDoCargo(db, cargo, login);
}

const vinculosAtivos = async (contaId: number) =>
  (
    await sql<{ usuario_id: number }>`SELECT f.usuario_id FROM cliente_funcionario f
      WHERE f.conta_id = ${contaId} AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)`.execute(db)
  ).rows.map((r) => r.usuario_id);

/** As duas etapas do banco, chamadas direto, como uma loja comprometida faria (sem os limites da rota). */
const tentar = async (banco: Banco, contaId: number, codigo: string) =>
  (await sql<{ id: string | null }>`SELECT loja_codigo_tentar(${contaId}, ${codigo}) AS id`.execute(banco)).rows[0]!.id;
const usar = async (banco: Banco, tentativa: string, contaId: number) =>
  (await sql<{ ligou: boolean; vinculo_id: number | null }>`SELECT ligou, vinculo_id FROM loja_codigo_usar(${tentativa}, ${contaId})`.execute(banco)).rows[0]!;

/** Um código errado que nunca bate com um de verdade (o último caractere trocado). */
const errado = (codigo: string) => codigo.slice(0, 7) + (codigo[7] === "Z" ? "Y" : "Z");

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
  outraLoja = await bancoDaLoja(db);
  dono = await atorDoCargo(db, "dono");
});
afterAll(async () => {
  await loja.destroy();
  await outraLoja.destroy();
  await db.destroy();
});

describe("o código: formato, sorteio e resumo", () => {
  it("8 caracteres sem 0, O, 1, I nem L; o cliente pode digitar com espaço, hífen e minúsculas", () => {
    for (let i = 0; i < 200; i++) expect(sortearCodigoDaLoja()).toMatch(/^[2-9A-HJKMNP-Z]{8}$/);
    expect(normalizarCodigoDaLoja(" abcd-efgh ")).toBe("ABCDEFGH");
    expect(normalizarCodigoDaLoja("ABCD EFG0")).toBeNull();
    expect(normalizarCodigoDaLoja("ABCDEFGI")).toBeNull();
    expect(normalizarCodigoDaLoja("ABCDEFG")).toBeNull();
  });

  it("a gestão guarda só o sal e o resumo, nunca o código; vale 10 minutos; o banco calcula o mesmo resumo", async () => {
    const a = await funcionario();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    expect(g.valeMinutos).toBe(CODIGO_DA_LOJA_VALE_MINUTOS);
    const linha = (
      await sql<{ sal: Buffer; resumo: Buffer; minutos: number; t: string }>`
        SELECT sal, resumo, extract(epoch FROM expira_em - criado_em) / 60 AS minutos, c::text AS t
        FROM loja_codigo_funcionario c WHERE usuario_id = ${a.usuarioId}`.execute(db)
    ).rows[0]!;
    expect(Number(linha.minutos)).toBe(10);
    expect(linha.t).not.toContain(g.codigo);
    expect(Buffer.from(linha.resumo).equals(resumoDoCodigoDaLoja(Buffer.from(linha.sal), g.codigo))).toBe(true);
    // O código não aparece em lugar nenhum do banco (nem na auditoria).
    const tabelas = (await sql<{ t: string }>`SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'`.execute(db)).rows.map((r) => r.t);
    for (const t of tabelas)
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} x WHERE x::text LIKE ${`%${g.codigo}%`}`.execute(db)).rows[0]!.n, t).toBe(0);
    // A tela, ao recarregar, sabe até quando vale, mas não recebe o código de novo.
    const situacao = await situacaoDoMeuCodigoDaLoja(db, a);
    expect(situacao.abertoAte).toBe(g.expiraEm);
    expect(JSON.stringify(situacao)).not.toContain(g.codigo);
  });
});

describe("ligar pela loja (papel erp_loja)", () => {
  it("código certo liga: o desconto aparece na conta; o código fica usado, com a tentativa e a auditoria", async () => {
    const a = await funcionario("caixa");
    const c = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    // Digitado como o cliente digita: minúsculas e com espaço.
    const conta = await ligarContaAoFuncionario(loja, c.segredo, { codigo: `${g.codigo.slice(0, 4).toLowerCase()} ${g.codigo.slice(4)}` }, origem);
    expect(conta.funcionario).toBe(true);
    expect(await vinculosAtivos(c.contaId)).toEqual([a.usuarioId]);
    const cod = (await sql<{ encerramento: string; tentativa_id: string }>`SELECT encerramento, tentativa_id FROM loja_codigo_funcionario WHERE usuario_id = ${a.usuarioId}`.execute(db)).rows[0]!;
    expect(cod.encerramento).toBe("usado");
    expect((await sql<{ resultado: string; conta_id: number }>`SELECT resultado, conta_id FROM loja_codigo_tentativa WHERE id = ${cod.tentativa_id}`.execute(db)).rows[0]).toEqual({ resultado: "ligou", conta_id: c.contaId });
    const aud = (await sql<{ usuario_id: number; resultado: string; detalhes: Record<string, unknown> }>`
      SELECT usuario_id, resultado, detalhes FROM auditoria WHERE acao = 'loja_online.codigo_usado' AND detalhes->>'tentativa' = ${cod.tentativa_id}`.execute(db)).rows;
    expect(aud).toEqual([{ usuario_id: a.usuarioId, resultado: "permitido", detalhes: { tentativa: Number(cod.tentativa_id), resultado: "ligou" } }]);
    expect((await situacaoDoMeuCodigoDaLoja(db, a)).ligadaDesde).not.toBeNull();
  });

  it("código errado não liga (mensagem única); formato errado nem chega ao banco", async () => {
    const a = await funcionario();
    const c = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    const e = await erroDe(ligarContaAoFuncionario(loja, c.segredo, { codigo: errado(g.codigo) }, origem));
    expect([e.codigo, e.message]).toEqual(["sem_permissao", FUNCIONARIO_NAO_LIGOU]);
    expect((await erroDe(ligarContaAoFuncionario(loja, c.segredo, { codigo: "OOOO1111" }, origem))).message).toBe(FORMATO_DO_CODIGO_DA_LOJA);
    expect(await vinculosAtivos(c.contaId)).toEqual([]);
    expect((await sql<{ resultado: string }>`SELECT resultado FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ resultado: "errado" }]);
    // O código certo continua valendo depois do erro.
    expect((await ligarContaAoFuncionario(loja, c.segredo, { codigo: g.codigo }, origem)).funcionario).toBe(true);
  });

  it("código vencido não liga; o worker marca o vencido com a hora em que venceu (nada se apaga)", async () => {
    const a = await funcionario();
    const c = await novaConta();
    // Um código de 11 minutos atrás (venceu há 1 minuto), gravado direto como a gestão grava.
    const codigo = sortearCodigoDaLoja();
    const sal = randomBytes(16);
    const id = (
      await sql<{ id: string }>`INSERT INTO loja_codigo_funcionario (usuario_id, sal, resumo, criado_em, expira_em)
        VALUES (${a.usuarioId}, ${sal}, ${resumoDoCodigoDaLoja(sal, codigo)}, now() - interval '11 minutes', now() - interval '1 minute') RETURNING id`.execute(db)
    ).rows[0]!.id;
    expect((await erroDe(ligarContaAoFuncionario(loja, c.segredo, { codigo }, origem))).message).toBe(FUNCIONARIO_NAO_LIGOU);
    expect(await vinculosAtivos(c.contaId)).toEqual([]);
    expect((await sql<{ resultado: string }>`SELECT resultado FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId}`.execute(db)).rows).toEqual([{ resultado: "vencido" }]);
    expect(await marcarCodigosDaLojaVencidos(db)).toBeGreaterThanOrEqual(1);
    expect((await sql<{ certo: boolean; encerramento: string }>`SELECT encerrado_em = expira_em AS certo, encerramento FROM loja_codigo_funcionario WHERE id = ${id}`.execute(db)).rows[0]).toEqual({
      certo: true,
      encerramento: "vencido",
    });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'loja_online_codigo' AND alvo_id = ${id} AND detalhes->>'operacao' = 'vencido'`.execute(db)).rows[0]!.n).toBe(1);
    // Nada se apaga nem volta atrás.
    await expect(sql`DELETE FROM loja_codigo_funcionario WHERE id = ${id}`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`UPDATE loja_codigo_funcionario SET encerrado_em = NULL, encerramento = NULL WHERE id = ${id}`.execute(db)).rejects.toThrow(/só é encerrado/);
  });

  it("código usado não funciona duas vezes (nem na mesma conta, nem em outra)", async () => {
    const a = await funcionario();
    const c1 = await novaConta();
    const c2 = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    await ligarContaAoFuncionario(loja, c1.segredo, { codigo: g.codigo }, origem);
    expect((await erroDe(ligarContaAoFuncionario(loja, c2.segredo, { codigo: g.codigo }, origem))).message).toBe(FUNCIONARIO_NAO_LIGOU);
    await sql`INSERT INTO cliente_funcionario_fim (vinculo_id, motivo) SELECT id, 'cliente' FROM cliente_funcionario WHERE conta_id = ${c1.contaId}`.execute(db);
    expect((await erroDe(ligarContaAoFuncionario(loja, c1.segredo, { codigo: g.codigo }, origem))).message).toBe(FUNCIONARIO_NAO_LIGOU);
    expect(await vinculosAtivos(c2.contaId)).toEqual([]);
    expect((await sql<{ resultado: string }>`SELECT resultado FROM loja_codigo_tentativa WHERE conta_id IN (${c1.contaId}, ${c2.contaId}) ORDER BY id`.execute(db)).rows.map((r) => r.resultado)).toEqual([
      "ligou",
      "usado",
      "usado",
    ]);
  });

  it("um código novo encerra o anterior (\"Gerar outro\"): o de antes não liga mais", async () => {
    const a = await funcionario();
    const c = await novaConta();
    const antes = await gerarMeuCodigoDaLoja(db, a, {});
    const depois = await gerarMeuCodigoDaLoja(db, a, {});
    expect((await erroDe(ligarContaAoFuncionario(loja, c.segredo, { codigo: antes.codigo }, origem))).message).toBe(FUNCIONARIO_NAO_LIGOU);
    expect((await ligarContaAoFuncionario(loja, c.segredo, { codigo: depois.codigo }, origem)).funcionario).toBe(true);
    expect((await sql<{ encerramento: string }>`SELECT encerramento FROM loja_codigo_funcionario WHERE usuario_id = ${a.usuarioId} ORDER BY id`.execute(db)).rows.map((r) => r.encerramento)).toEqual([
      "substituido",
      "usado",
    ]);
  });

  it("ligar outra conta: a de antes perde o desconto (o funcionário fica numa conta só)", async () => {
    const a = await funcionario();
    const c1 = await novaConta();
    const c2 = await novaConta();
    await ligarContaAoFuncionario(loja, c1.segredo, { codigo: (await gerarMeuCodigoDaLoja(db, a, {})).codigo }, origem);
    await ligarContaAoFuncionario(loja, c2.segredo, { codigo: (await gerarMeuCodigoDaLoja(db, a, {})).codigo }, origem);
    expect(await vinculosAtivos(c1.contaId)).toEqual([]);
    expect(await vinculosAtivos(c2.contaId)).toEqual([a.usuarioId]);
    expect((await sql<{ motivo: string; por: number }>`SELECT x.motivo, x.por FROM cliente_funcionario f JOIN cliente_funcionario_fim x ON x.vinculo_id = f.id WHERE f.conta_id = ${c1.contaId}`.execute(db)).rows).toEqual([
      { motivo: "gestao", por: a.usuarioId },
    ]);
  });

  it("duas lojas usando o mesmo código ao mesmo tempo: só uma consegue", async () => {
    for (let volta = 0; volta < 3; volta++) {
      const a = await funcionario();
      const c1 = await novaConta(loja);
      const c2 = await novaConta(outraLoja);
      const g = await gerarMeuCodigoDaLoja(db, a, {});
      const r = await Promise.allSettled([
        ligarContaAoFuncionario(loja, c1.segredo, { codigo: g.codigo }, origem),
        ligarContaAoFuncionario(outraLoja, c2.segredo, { codigo: g.codigo }, origem),
      ]);
      expect(r.filter((x) => x.status === "fulfilled").length, `volta ${volta}`).toBe(1);
      const falhou = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
      expect((falhou.reason as ErroDeRegra).message).toBe(FUNCIONARIO_NAO_LIGOU);
      expect([...(await vinculosAtivos(c1.contaId)), ...(await vinculosAtivos(c2.contaId))]).toEqual([a.usuarioId]);
    }
  });

  it("funcionário desligado ou sem cargo depois de gerar: o código não liga", async () => {
    const a = await funcionario();
    const b = await funcionario();
    const ga = await gerarMeuCodigoDaLoja(db, a, {});
    const gb = await gerarMeuCodigoDaLoja(db, b, {});
    await sql`UPDATE usuario SET ativo = false, desligado_em = now() WHERE id = ${a.usuarioId}`.execute(db);
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${dono.usuarioId} WHERE usuario_id = ${b.usuarioId}`.execute(db);
    const c = await novaConta();
    for (const codigo of [ga.codigo, gb.codigo]) expect((await erroDe(ligarContaAoFuncionario(loja, c.segredo, { codigo }, origem))).message).toBe(FUNCIONARIO_NAO_LIGOU);
    expect((await sql<{ resultado: string }>`SELECT resultado FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId} ORDER BY id`.execute(db)).rows.map((r) => r.resultado)).toEqual(["sem_cargo", "sem_cargo"]);
  });
});

describe("limite de tentativas no banco (vale contra a loja comprometida)", () => {
  it("5 erros em 15 minutos na conta bloqueiam, mesmo com o código certo; a bloqueada fica registrada", async () => {
    expect(LIMITE_DO_CODIGO_DA_LOJA).toEqual({ porConta: 5, total: 50, janelaMinutos: 15 });
    const def = (await sql<{ d: string }>`SELECT pg_get_functiondef('loja_codigo_tentar(integer, text)'::regprocedure) AS d`.execute(db)).rows[0]!.d;
    expect(def).toContain(">= 5");
    expect(def).toContain(">= 50");
    expect(def).toContain("interval '15 minutes'");
    const a = await funcionario();
    const c = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    // Direto nas funções, como uma loja comprometida faria (sem os limites da rota).
    for (let i = 0; i < LIMITE_DO_CODIGO_DA_LOJA.porConta; i++) {
      const t = await tentar(loja, c.contaId, errado(g.codigo));
      expect(t).not.toBeNull();
      expect((await usar(loja, t!, c.contaId)).ligou).toBe(false);
    }
    expect(await tentar(loja, c.contaId, g.codigo)).toBeNull();
    // Pela loja de verdade: "Muitas tentativas" (bloqueado), e nada ligou.
    expect((await erroDe(ligarContaAoFuncionario(loja, c.segredo, { codigo: g.codigo }, origem))).codigo).toBe("bloqueado");
    expect(await vinculosAtivos(c.contaId)).toEqual([]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId} AND resultado = 'bloqueado'`.execute(db)).rows[0]!.n).toBe(2);
    // Outra conta não fica bloqueada por esta: o código continua valendo.
    const outra = await novaConta();
    expect((await ligarContaAoFuncionario(loja, outra.segredo, { codigo: g.codigo }, origem)).funcionario).toBe(true);
  });

  it("no total: 50 tentativas sem sucesso em 15 minutos bloqueiam qualquer conta", async () => {
    const a = await funcionario();
    const c = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    // Numa transação desfeita no fim (o banco de teste é dividido com outros arquivos): 50 tentativas de outra transação
    // já confirmada (criada_xid antigo) e, na mesma transação, a tentativa da conta é bloqueada.
    await db.transaction().execute(async (trx) => {
      const ja = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE criada_em > now() - interval '15 minutes' AND resultado NOT IN ('ligou', 'bloqueado')`.execute(trx)).rows[0]!.n;
      await sql`INSERT INTO loja_codigo_tentativa (conta_id, criada_xid) SELECT NULL, '3'::xid8 FROM generate_series(1, ${Math.max(0, LIMITE_DO_CODIGO_DA_LOJA.total - ja)})`.execute(trx);
      expect((await sql<{ id: string | null }>`SELECT loja_codigo_tentar(${c.contaId}, ${g.codigo}) AS id`.execute(trx)).rows[0]!.id).toBeNull();
      throw new Error("desfazer");
    }).catch((e: Error) => {
      if (e.message !== "desfazer") throw e;
    });
    // Fora dela, a conta tenta normalmente.
    expect((await ligarContaAoFuncionario(loja, c.segredo, { codigo: g.codigo }, origem)).funcionario).toBe(true);
  });

  it("desfazer a transação não apaga tentativa: a resposta só sai para tentativa já gravada de vez, uma por transação", async () => {
    const a = await funcionario();
    const c = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    await loja.connection().execute(async (cx) => {
      await sql`BEGIN`.execute(cx);
      try {
        const t = await tentar(cx, c.contaId, g.codigo);
        // Na mesma transação, com o código certo: "não" (a tentativa ainda pode ser desfeita).
        expect(await usar(cx, t!, c.contaId)).toEqual({ ligou: false, vinculo_id: null });
        // E não dá para tentar de novo na mesma transação (medir o limite e desfazer).
        await expect(tentar(cx, c.contaId, errado(g.codigo))).rejects.toThrow(/Uma tentativa de código por transação/);
      } finally {
        await sql`ROLLBACK`.execute(cx);
      }
    });
    // Nada ligou, o código segue aberto, e a tentativa desfeita não existe.
    expect(await vinculosAtivos(c.contaId)).toEqual([]);
    expect((await sql<{ e: string | null }>`SELECT encerramento AS e FROM loja_codigo_funcionario WHERE usuario_id = ${a.usuarioId}`.execute(db)).rows[0]!.e).toBeNull();
    // A tentativa de outra conta não serve para esta, e a já avaliada não é avaliada de novo.
    const outra = await novaConta();
    const t = await tentar(loja, outra.contaId, g.codigo);
    expect(await usar(loja, t!, c.contaId)).toEqual({ ligou: false, vinculo_id: null });
    expect((await usar(loja, t!, outra.contaId)).ligou).toBe(true);
    expect(await usar(loja, t!, outra.contaId)).toEqual({ ligou: false, vinculo_id: null });
    // A tentativa não muda nem some.
    await expect(sql`UPDATE loja_codigo_tentativa SET resultado = 'pendente', avaliada_em = NULL WHERE id = ${t}`.execute(db)).rejects.toThrow(/uma vez só/);
    await expect(sql`DELETE FROM loja_codigo_tentativa WHERE id = ${t}`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`UPDATE loja_codigo_tentativa SET conta_id = NULL WHERE id = ${t}`.execute(db)).rejects.toThrow(/quando a conta é apagada/);
  });
});

describe("quem gera o código (gestão; H15 revista: todos os funcionários)", () => {
  it("todo cargo ativo gera e liga", async () => {
    for (const cargo of CARGOS) {
      const a = await funcionario(cargo);
      const g = await gerarMeuCodigoDaLoja(db, a, {});
      const c = await novaConta();
      expect((await ligarContaAoFuncionario(loja, c.segredo, { codigo: g.codigo }, origem)).funcionario, cargo).toBe(true);
      expect((await verContaDoCliente(loja, c.segredo))!.funcionario, cargo).toBe(true);
    }
  });

  it("o usuário técnico da loja, o desligado e quem perdeu o cargo não geram; nem no tablet; nem sem entrar; nem para outra pessoa", async () => {
    const a = await funcionario();
    // O autor técnico da loja (sem senha, desligado, sem cargo), mesmo com um "ator" forjado com cargo.
    const tecnico = (await sql<{ id: number; nome: string }>`SELECT id, nome FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!;
    const forjado: Ator = { ...a, usuarioId: tecnico.id, nome: tecnico.nome, login: "sistema.loja_online" };
    expect((await erroDe(gerarMeuCodigoDaLoja(db, forjado, {}))).codigo).toBe("sem_permissao");
    // No tablet da cozinha (sessão de estação).
    expect((await erroDe(gerarMeuCodigoDaLoja(db, { ...a, sessaoId: null, estacaoId: 1 }, {}))).codigo).toBe("sem_permissao");
    // Sem entrar, e com o segundo fator pendente.
    expect((await erroDe(gerarMeuCodigoDaLoja(db, null, {}))).codigo).toBe("nao_autenticado");
    expect((await erroDe(gerarMeuCodigoDaLoja(db, { ...a, segundoFator: "pendente" }, {}))).codigo).toBe("segundo_fator");
    // Corpo com qualquer coisa (por exemplo, outra pessoa): recusado, nada gravado.
    expect((await erroDe(gerarMeuCodigoDaLoja(db, a, { usuarioId: 1 }))).codigo).toBe("dados_invalidos");
    // Desligado e sem cargo (a sessão ainda aberta).
    const b = await funcionario();
    await sql`UPDATE usuario_perfil SET removido_em = now(), removido_por = ${dono.usuarioId} WHERE usuario_id = ${b.usuarioId}`.execute(db);
    expect((await erroDe(gerarMeuCodigoDaLoja(db, b, {}))).codigo).toBe("sem_permissao");
    await sql`UPDATE usuario SET ativo = false, desligado_em = now() WHERE id = ${a.usuarioId}`.execute(db);
    expect((await erroDe(gerarMeuCodigoDaLoja(db, a, {}))).codigo).toBe("sem_permissao");
    expect((await erroDe(situacaoDoMeuCodigoDaLoja(db, a))).codigo).toBe("sem_permissao");
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_funcionario WHERE usuario_id IN (${a.usuarioId}, ${b.usuarioId}, ${tecnico.id})`.execute(db)).rows[0]!.n).toBe(0);
    // A recusa por permissão fica na auditoria com a ação (sem entrar).
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'loja_online.ligar_minha_conta' AND resultado = 'recusado'`.execute(db)).rows[0]!.n).toBeGreaterThan(0);
  });
});

describe("o papel da loja não alcança senha nem códigos", () => {
  it("não lê o resumo da senha, não lê as tabelas dos códigos, não grava vínculo direto e não tem mais a função da senha", async () => {
    await expect(sql`SELECT senha_hash FROM usuario LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    for (const t of ["loja_codigo_funcionario", "loja_codigo_tentativa"]) await expect(sql`SELECT * FROM ${sql.table(t)} LIMIT 1`.execute(loja), t).rejects.toThrow(negado);
    await expect(sql`UPDATE loja_codigo_funcionario SET encerramento = 'usado' WHERE false`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`UPDATE loja_codigo_tentativa SET resultado = 'ligou' WHERE false`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO loja_codigo_tentativa (conta_id) VALUES (NULL)`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO loja_codigo_funcionario (usuario_id, sal, resumo, expira_em) VALUES (1, '\\x00', '\\x00', now())`.execute(loja)).rejects.toThrow(negado);
    const c = await novaConta();
    const u = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'atendente'`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${c.contaId}, ${u})`.execute(loja)).rejects.toThrow(negado);
    expect((await sql<{ x: string | null }>`SELECT to_regprocedure('loja_funcionario_para_ligar(text)')::text AS x`.execute(db)).rows[0]!.x).toBeNull();
    // As funções novas devolvem só sim ou não e o id: nada do funcionário.
    const colunas = (await sql<{ c: string }>`SELECT pg_get_function_result('loja_codigo_usar(bigint, integer)'::regprocedure) AS c`.execute(db)).rows[0]!.c;
    expect(colunas).toBe("TABLE(ligou boolean, vinculo_id integer)");
  });
});
