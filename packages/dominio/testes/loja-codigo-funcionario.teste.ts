/**
 * Código de uso único para ligar o desconto de funcionário na loja online (decisão 0061; condição da 0059 antes do
 * "Publique tudo"). Contra PostgreSQL real, só dados fictícios. A gestão gera (papel do aplicativo); a loja usa pelo papel
 * restrito dela (`erp_loja`, as mesmas permissões da implantação), sem receber nenhum dado de senha da equipe. O limite de
 * tentativas está no banco e vale mesmo para uma loja comprometida (que chama as funções direto e desfaz transações).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  apagarContaDoCliente,
  CARGOS,
  CODIGO_DA_LOJA_VALE_MINUTOS,
  CONTADOR_SEM_DESCONTO,
  codigoDaLojaNaTela,
  contaDaSessao,
  cpfFicticio, criarUsuario,
  entrarComCodigo,
  enviadorSimulado,
  ErroDeRegra,
  FORMATO_DO_CODIGO_DA_LOJA,
  FUNCIONARIO_NAO_LIGOU,
  gerarMeuCodigoDaLoja,
  LIMITE_DO_CODIGO_DA_LOJA,
  ligarContaAoFuncionario,
  marcarCodigosDaLojaVencidos,
  mudarChaveDoDesconto,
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
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDaLoja, bancoDeTeste, prepararDados, zerarJanelaDoCodigoDaLoja } from "./apoio";

let db: Banco;
/** Duas conexões no papel da loja pública: duas lojas ao mesmo tempo. */
let loja: Banco;
let outraLoja: Banco;
let dono: Ator;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const negado = /permission denied|permissão negada/;
const origem = { ip: null };

/** Uma conta de cliente da loja, criada pelo papel da loja. */
async function novaConta(banco: Banco = loja) {
  const email = `codigo.${s}.${++n}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(banco, { email }, enviadorSimulado);
  const r = await entrarComCodigo(banco, { email, codigo: codigoDeTeste, cadastro: { nome: `Cliente código ${s}`, telefone: `3299${String(1_000_000 + n).padStart(7, "0")}`, aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(banco, r.segredo))!.contaId;
  segredoDe.set(contaId, r.segredo);
  return { segredo: r.segredo, contaId };
}

/** Um funcionário novo deste arquivo (não mexe nos logins da semente, que outros arquivos usam), já logado. */
async function funcionario(cargo: Cargo = "atendente"): Promise<Ator> {
  const login = `cod.${cargo.replace("_", ".")}.${s}.${++n}`;
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Funcionário código ${cargo} ${s}`, login, senha: SENHA_DE_TESTE, cargo });
  return atorDoCargo(db, cargo, login);
}

const vinculosAtivos = async (contaId: number) =>
  (
    await sql<{ usuario_id: number }>`SELECT f.usuario_id FROM cliente_funcionario f
      WHERE f.conta_id = ${contaId} AND NOT EXISTS (SELECT 1 FROM cliente_funcionario_fim x WHERE x.vinculo_id = f.id)`.execute(db)
  ).rows.map((r) => r.usuario_id);

/** As duas etapas do banco, chamadas direto, como uma loja comprometida faria (sem os limites da rota). */
/** O segredo da sessão de cada conta do teste: as funções do código exigem a sessão da conta nesta transação (S8g, 0237). */
const segredoDe = new Map<number, string>();
const comASessao = async <T,>(banco: Banco, contaId: number, fn: (trx: Banco) => Promise<T>, naTransacao = banco.isTransaction): Promise<T> => {
  const fazer = async (trx: Banco) => {
    await sql`SELECT set_config('erp.loja_sessao', ${segredoDe.get(contaId) ?? ""}, true)`.execute(trx);
    return fn(trx);
  };
  return naTransacao ? fazer(banco) : banco.transaction().execute(fazer);
};
const tentar = async (banco: Banco, contaId: number, codigo: string, naTransacao?: boolean) =>
  comASessao(banco, contaId, async (trx) => (await sql<{ id: string | null }>`SELECT loja_codigo_tentar(${contaId}, ${codigo}) AS id`.execute(trx)).rows[0]!.id, naTransacao);
const usar = async (banco: Banco, tentativa: string, contaId: number, naTransacao?: boolean) =>
  comASessao(banco, contaId, async (trx) => (await sql<{ ligou: boolean; vinculo_id: number | null }>`SELECT ligou, vinculo_id FROM loja_codigo_usar(${tentativa}, ${contaId})`.execute(trx)).rows[0]!, naTransacao);

/** Um código errado que nunca bate com um de verdade (o último caractere trocado). */
const errado = (codigo: string) => codigo.slice(0, 9) + (codigo[9] === "Z" ? "Y" : "Z");
/** Um código no formato certo que não foi gerado (o sorteio de um novo nunca coincide na prática). */
const qualquer = () => sortearCodigoDaLoja();

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
  outraLoja = await bancoDaLoja(db);
  dono = await atorDoCargo(db, "dono");
});
// Cada teste com a janela de 15 minutos do limite só para ele (o banco de teste é dividido com os outros arquivos).
beforeEach(() => zerarJanelaDoCodigoDaLoja(db));
afterAll(async () => {
  await loja.destroy();
  await outraLoja.destroy();
  await db.destroy();
});

describe("o código: formato, sorteio e resumo", () => {
  it("10 caracteres sem 0, O, 1, I nem L (revisão: eram 8); o cliente pode digitar com espaço, hífen e minúsculas", () => {
    for (let i = 0; i < 200; i++) expect(sortearCodigoDaLoja()).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);
    expect(31 ** 10).toBeGreaterThan(8e14);
    expect(codigoDaLojaNaTela("ABCDEFGHJK")).toBe("ABCDE-FGHJK");
    expect(normalizarCodigoDaLoja(" abcde-fghjk ")).toBe("ABCDEFGHJK");
    expect(normalizarCodigoDaLoja("ABCDE FGHJK")).toBe("ABCDEFGHJK");
    expect(normalizarCodigoDaLoja("ABCDE-FGHJ0")).toBeNull();
    expect(normalizarCodigoDaLoja("ABCDEFGHJI")).toBeNull();
    expect(normalizarCodigoDaLoja("ABCDEFGH")).toBeNull();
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
    const conta = await ligarContaAoFuncionario(loja, c.segredo, { codigo: `${g.codigo.slice(0, 5).toLowerCase()} ${g.codigo.slice(5)}` }, origem);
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
    expect((await erroDe(ligarContaAoFuncionario(loja, c.segredo, { codigo: "OOOOO-11111" }, origem))).message).toBe(FORMATO_DO_CODIGO_DA_LOJA);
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

  it("revisão: dois funcionários ligando a mesma conta ao mesmo tempo deixam um vínculo ativo só", async () => {
    for (let volta = 0; volta < 8; volta++) {
      const c = await novaConta();
      const [f1, f2] = [await funcionario(), await funcionario()];
      const [g1, g2] = [await gerarMeuCodigoDaLoja(db, f1, {}), await gerarMeuCodigoDaLoja(db, f2, {})];
      // As primeiras etapas antes (gravadas de vez), as duas segundas ao mesmo tempo, em lojas diferentes.
      const t1 = await tentar(loja, c.contaId, g1.codigo);
      const t2 = await tentar(outraLoja, c.contaId, g2.codigo);
      const r = await Promise.all([usar(loja, t1!, c.contaId), usar(outraLoja, t2!, c.contaId)]);
      expect(r.map((x) => x.ligou), `volta ${volta}`).toEqual([true, true]);
      expect((await vinculosAtivos(c.contaId)).length, `volta ${volta}`).toBe(1);
    }
  });

  it("segunda revisão: troca cruzada ao mesmo tempo (E liga outra conta enquanto F liga a conta de E) sem erro, um fim só", async () => {
    for (let volta = 0; volta < 8; volta++) {
      const [A, B] = [await novaConta(), await novaConta()];
      const [E, F] = [await funcionario(), await funcionario()];
      expect((await usar(loja, (await tentar(loja, A.contaId, (await gerarMeuCodigoDaLoja(db, E, {})).codigo))!, A.contaId)).ligou).toBe(true);
      const tE = await tentar(loja, B.contaId, (await gerarMeuCodigoDaLoja(db, E, {})).codigo);
      const tF = await tentar(outraLoja, A.contaId, (await gerarMeuCodigoDaLoja(db, F, {})).codigo);
      const r = await Promise.allSettled([usar(loja, tE!, B.contaId), usar(outraLoja, tF!, A.contaId)]);
      expect(r.map((x) => (x.status === "fulfilled" ? x.value.ligou : String(x.reason))), `volta ${volta}`).toEqual([true, true]);
      expect(await vinculosAtivos(A.contaId), `volta ${volta}`).toEqual([F.usuarioId]);
      expect(await vinculosAtivos(B.contaId), `volta ${volta}`).toEqual([E.usuarioId]);
      // O vínculo antigo de E em A acabou uma vez só.
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_funcionario_fim x JOIN cliente_funcionario f ON f.id = x.vinculo_id WHERE f.conta_id = ${A.contaId} AND f.usuario_id = ${E.usuarioId}`.execute(db)).rows[0]!.n).toBe(1);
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
    // Revisão: no máximo uma linha "bloqueado" por conta a cada 15 minutos (antes, uma por tentativa, sem fim).
    for (let i = 0; i < 5; i++) expect(await tentar(loja, c.contaId, g.codigo)).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId} AND resultado = 'bloqueado'`.execute(db)).rows[0]!.n).toBe(1);
    // Outra conta não fica bloqueada por esta: o código continua valendo.
    const outra = await novaConta();
    expect((await ligarContaAoFuncionario(loja, outra.segredo, { codigo: g.codigo }, origem)).funcionario).toBe(true);
  });

  it("no total: 50 tentativas sem sucesso em 15 minutos bloqueiam qualquer conta e avisam a gerência e os sócios; a conta bloqueada conta 1", async () => {
    const a = await funcionario();
    const c = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    // Numa transação desfeita no fim (o banco de teste é dividido com outros arquivos), tentativas de outras transações
    // já confirmadas (criada_xid antigo), em contas próprias.
    const noTotal = async (trx: Banco, contas: number, porConta: number) => {
      for (let i = 0; i < contas; i++) {
        const id = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO loja_codigo_tentativa (conta_id, criada_xid) SELECT ${id}, '3'::xid8 FROM generate_series(1, ${porConta})`.execute(trx);
      }
    };
    const desfeita = async (fn: (trx: Banco) => Promise<void>) =>
      db
        .transaction()
        .execute(async (trx) => {
          await fn(trx);
          throw new Error("desfazer");
        })
        .catch((e: Error) => {
          if (e.message !== "desfazer") throw e;
        });
    // 12 contas com 4 erros cada (48): a tentativa desta conta passa (49).
    await desfeita(async (trx) => {
      await noTotal(trx, 12, 4);
      expect(await tentar(trx, c.contaId, qualquer())).not.toBeNull();
    });
    await desfeita(async (trx) => {
      await noTotal(trx, 12, 4);
      await noTotal(trx, 1, 2);
      // 50 no total: bloqueada, e o alerta vai para a gerência e os sócios.
      expect(await tentar(trx, c.contaId, g.codigo)).toBeNull();
      const alertas = (await sql<{ para_cargos: string[]; natureza: string }>`SELECT para_cargos, natureza FROM aviso WHERE tipo = 'loja_online.codigo_limite_total' AND criado_em > now() - interval '15 minutes'`.execute(trx)).rows;
      expect(alertas).toEqual([{ para_cargos: ["dono", "administrador", "gerente_geral", "gerente"], natureza: "alerta" }]);
    });
    // Contas já bloqueadas contam 1 cada: 20 contas com 5 erros (100 tentativas) somam 20, e não bloqueiam o total.
    await desfeita(async (trx) => {
      await noTotal(trx, 20, 5);
      expect(await tentar(trx, c.contaId, qualquer())).not.toBeNull();
    });
    // Fora delas, a conta tenta normalmente.
    expect((await ligarContaAoFuncionario(loja, c.segredo, { codigo: g.codigo }, origem)).funcionario).toBe(true);
  });

  it("segunda revisão: apagar a conta não zera a parte dela no total (o ciclo criar, errar 5, apagar bloqueia e avisa)", async () => {
    // 10 ciclos: 50 erros de contas apagadas (sem número de conta) na janela.
    for (let i = 0; i < 10; i++) {
      const c = await novaConta();
      for (let k = 0; k < 5; k++) {
        const t = await tentar(loja, c.contaId, qualquer());
        expect(t, `ciclo ${i}, tentativa ${k}`).not.toBeNull();
        expect((await usar(loja, t!, c.contaId)).ligou).toBe(false);
      }
      await apagarContaDoCliente(loja, c.segredo, { confirmar: true });
    }
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE conta_id IS NULL AND criada_em > now() - interval '15 minutes' AND resultado = 'errado'`.execute(db)).rows[0]!.n).toBeGreaterThanOrEqual(50);
    // A conta nova é bloqueada pelo total, e o alerta vai para a gerência e os sócios.
    const nova = await novaConta();
    expect(await tentar(loja, nova.contaId, qualquer())).toBeNull();
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'loja_online.codigo_limite_total' AND criado_em > now() - interval '15 minutes'`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("revisão: só em READ COMMITTED; REPEATABLE READ, SERIALIZABLE e SET TRANSACTION SNAPSHOT são recusados (as duas etapas)", async () => {
    const a = await funcionario();
    const c = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    const t = await tentar(loja, c.contaId, errado(g.codigo));
    for (const nivel of ["REPEATABLE READ", "SERIALIZABLE"]) {
      await loja.connection().execute(async (cx) => {
        await sql.raw(`BEGIN ISOLATION LEVEL ${nivel}`).execute(cx);
        try {
          await expect(tentar(cx, c.contaId, g.codigo), nivel).rejects.toThrow(/só roda em READ COMMITTED/);
        } finally {
          await sql`ROLLBACK`.execute(cx);
        }
        await sql.raw(`BEGIN ISOLATION LEVEL ${nivel}`).execute(cx);
        try {
          await expect(usar(cx, t!, c.contaId), nivel).rejects.toThrow(/só roda em READ COMMITTED/);
        } finally {
          await sql`ROLLBACK`.execute(cx);
        }
      });
    }
    // A foto exportada por uma transação e importada noutra (a prova do revisor: 300 tentativas sem limite).
    await loja.connection().execute(async (exporta) => {
      await sql`BEGIN ISOLATION LEVEL REPEATABLE READ`.execute(exporta);
      try {
        const foto = (await sql<{ s: string }>`SELECT pg_export_snapshot() AS s`.execute(exporta)).rows[0]!.s;
        await outraLoja.connection().execute(async (importa) => {
          await sql`BEGIN ISOLATION LEVEL REPEATABLE READ`.execute(importa);
          try {
            await sql.raw(`SET TRANSACTION SNAPSHOT '${foto}'`).execute(importa);
            await expect(tentar(importa, c.contaId, g.codigo)).rejects.toThrow(/só roda em READ COMMITTED/);
          } finally {
            await sql`ROLLBACK`.execute(importa);
          }
        });
      } finally {
        await sql`ROLLBACK`.execute(exporta);
      }
    });
    // Nada ligou, e a única tentativa gravada é a errada, feita em READ COMMITTED.
    expect(await vinculosAtivos(c.contaId)).toEqual([]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("revisão: a consulta de uma tentativa por transação usa o índice da hora (não percorre a tabela)", async () => {
    // Com a varredura sequencial desligada só aqui, o plano mostra se há índice que sirva (não depende do tamanho da
    // tabela no banco de teste): a consulta de antes (só criada_xid) não tinha nenhum.
    const plano = async (onde: string) =>
      db.transaction().execute(async (trx) => {
        await sql`SET LOCAL enable_seqscan = off`.execute(trx);
        return (await sql.raw<{ "QUERY PLAN": string }>(`EXPLAIN SELECT 1 FROM loja_codigo_tentativa t WHERE ${onde}`).execute(trx)).rows.map((r) => r["QUERY PLAN"]).join("\n");
      });
    expect(await plano("t.criada_em >= now() AND t.criada_xid = pg_current_xact_id()")).toMatch(/loja_codigo_tentativa_quando/);
    expect(await plano("t.criada_xid = pg_current_xact_id()")).toMatch(/Seq Scan/);
    const def = (await sql<{ d: string }>`SELECT pg_get_functiondef('loja_codigo_tentar(integer, text)'::regprocedure) AS d`.execute(db)).rows[0]!.d;
    expect(def).toContain("t.criada_em >= now() AND t.criada_xid = pg_current_xact_id()");
  });

  it("revisão: ligar dentro de uma transação é recusado logo, sem gastar tentativa", async () => {
    const a = await funcionario();
    const c = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    await expect(loja.transaction().execute((trx) => ligarContaAoFuncionario(trx, c.segredo, { codigo: g.codigo }, origem))).rejects.toThrow(/não roda dentro de transação/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await ligarContaAoFuncionario(loja, c.segredo, { codigo: g.codigo }, origem)).funcionario).toBe(true);
  });

  it("desfazer a transação não apaga tentativa: a resposta só sai para tentativa já gravada de vez, uma por transação", async () => {
    const a = await funcionario();
    const c = await novaConta();
    const g = await gerarMeuCodigoDaLoja(db, a, {});
    await loja.connection().execute(async (cx) => {
      await sql`BEGIN`.execute(cx);
      try {
        const t = await tentar(cx, c.contaId, g.codigo, true);
        // Na mesma transação, com o código certo: "não" (a tentativa ainda pode ser desfeita).
        expect(await usar(cx, t!, c.contaId, true)).toEqual({ ligou: false, vinculo_id: null });
        // E não dá para tentar de novo na mesma transação (medir o limite e desfazer).
        await expect(tentar(cx, c.contaId, errado(g.codigo), true)).rejects.toThrow(/Uma tentativa de código por transação/);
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

describe("quem gera o código (gestão; decisão 0062: a chave do desconto decide)", () => {
  it("todo cargo com a chave \"sim\" gera e liga; o contador externo nem tem a tela (e a chave dele não se liga)", async () => {
    for (const cargo of CARGOS) {
      const a = await funcionario(cargo);
      if (cargo === "contador") {
        // Decisão 0062, item 9 (migração 0084): o contador externo nunca tem o desconto, e ninguém liga a chave dele. H7
        // (responsável, 17/12/2026): nem a ação ele tem; ler e gerar são recusados pela permissão, com a recusa na auditoria.
        expect((await erroDe(gerarMeuCodigoDaLoja(db, a, {}))).codigo).toBe("sem_permissao");
        expect((await erroDe(situacaoDoMeuCodigoDaLoja(db, a))).codigo).toBe("sem_permissao");
        expect((await erroDe(mudarChaveDoDesconto(db, dono, a.usuarioId, { ligado: true }))).message).toBe(CONTADOR_SEM_DESCONTO);
        expect((await erroDe(gerarMeuCodigoDaLoja(db, a, {}))).codigo).toBe("sem_permissao");
        expect(
          (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${a.usuarioId} AND acao = 'loja_online.ligar_minha_conta' AND resultado = 'recusado'`.execute(db)).rows[0]!.n,
        ).toBe(3);
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_funcionario WHERE usuario_id = ${a.usuarioId}`.execute(db)).rows[0]!.n).toBe(0);
        continue;
      }
      expect((await situacaoDoMeuCodigoDaLoja(db, a)).semDesconto, cargo).toBe(false);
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
    // A tela abre e diz que está sem o desconto (decisão 0062), sem oferecer o código.
    expect((await situacaoDoMeuCodigoDaLoja(db, a)).semDesconto).toBe(true);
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
    // Nem os vínculos para apagar direto (a exclusão a pedido é pela função, revisão).
    for (const t of ["cliente_funcionario", "cliente_funcionario_fim", "cliente_convenio_pedido", "cliente_convenio_decisao", "cliente_convenio_fim"])
      expect((await sql<{ x: boolean }>`SELECT has_table_privilege('erp_loja', ${t}, 'DELETE') AS x`.execute(db)).rows[0]!.x, t).toBe(false);
  });
});

describe("revisão: o worker e a exclusão a pedido", () => {
  it("o worker (papel erp_worker) marca o vencido e a auditoria na mesma transação", async () => {
    await sql`DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
        -- PERMISSOES_DAS_TABELAS também fala do erp_app; num banco novo ele pode não existir ainda,
        -- conforme a ordem sorteada dos arquivos (CI do PR 320).
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      END $$`.execute(db);
    await sql`GRANT erp_worker TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
    await sql`REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM erp_worker`.execute(db);
    await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
    const u = new URL(urlDoBancoDeTeste());
    u.searchParams.set("options", "-c role=erp_worker");
    const worker = criarBanco(u.href, 2);
    try {
      const a = await funcionario();
      const sal = randomBytes(16);
      const id = (
        await sql<{ id: string }>`INSERT INTO loja_codigo_funcionario (usuario_id, sal, resumo, criado_em, expira_em)
          VALUES (${a.usuarioId}, ${sal}, ${resumoDoCodigoDaLoja(sal, sortearCodigoDaLoja())}, now() - interval '11 minutes', now() - interval '1 minute') RETURNING id`.execute(db)
      ).rows[0]!.id;
      // A auditoria deste código falha no meio (um gatilho só deste teste): a marca do vencido volta junto.
      await sql.raw(`CREATE FUNCTION teste_auditoria_falha() RETURNS trigger LANGUAGE plpgsql AS $f$ BEGIN
          IF NEW.detalhes->>'operacao' = 'vencido' AND NEW.alvo_id = '${Number(id)}' THEN RAISE EXCEPTION 'falha de teste'; END IF;
          RETURN NEW; END $f$`).execute(db);
      await sql`CREATE TRIGGER teste_auditoria_falha BEFORE INSERT ON auditoria FOR EACH ROW EXECUTE FUNCTION teste_auditoria_falha()`.execute(db);
      try {
        await expect(marcarCodigosDaLojaVencidos(worker)).rejects.toThrow(/falha de teste/);
        expect((await sql<{ e: string | null }>`SELECT encerramento AS e FROM loja_codigo_funcionario WHERE id = ${id}`.execute(db)).rows[0]!.e).toBeNull();
      } finally {
        await sql`DROP TRIGGER teste_auditoria_falha ON auditoria`.execute(db);
        await sql`DROP FUNCTION teste_auditoria_falha()`.execute(db);
      }
      expect(await marcarCodigosDaLojaVencidos(worker)).toBeGreaterThanOrEqual(1);
      expect((await sql<{ e: string | null }>`SELECT encerramento AS e FROM loja_codigo_funcionario WHERE id = ${id}`.execute(db)).rows[0]!.e).toBe("vencido");
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'loja_online_codigo' AND alvo_id = ${id} AND detalhes->>'operacao' = 'vencido'`.execute(db)).rows[0]!.n).toBe(1);
    } finally {
      await worker.destroy();
    }
  });

  it("a loja não ressuscita um vínculo encerrado: sem DELETE nos vínculos, e o parâmetro da exclusão não basta (só com a conta apagada)", async () => {
    const f = await funcionario();
    const A = await novaConta();
    const B = await novaConta();
    await ligarContaAoFuncionario(loja, A.segredo, { codigo: (await gerarMeuCodigoDaLoja(db, f, {})).codigo }, origem);
    await ligarContaAoFuncionario(loja, B.segredo, { codigo: (await gerarMeuCodigoDaLoja(db, f, {})).codigo }, origem);
    expect(await vinculosAtivos(A.contaId)).toEqual([]);
    // A prova do revisor: a loja liga o parâmetro e apaga o "fim" do vínculo encerrado.
    await loja.connection().execute(async (cx) => {
      await sql`SET erp.exclusao_lgpd = 'sim'`.execute(cx);
      for (const t of ["cliente_funcionario_fim", "cliente_funcionario", "cliente_convenio_pedido", "cliente_convenio_decisao", "cliente_convenio_fim"])
        await expect(sql`DELETE FROM ${sql.table(t)} WHERE false`.execute(cx), t).rejects.toThrow(negado);
      await expect(sql`SELECT loja_conta_apagar_vinculos(${A.contaId})`.execute(cx)).rejects.toThrow(/conta apagada/);
      await sql`RESET erp.exclusao_lgpd`.execute(cx);
    });
    // Nem quem tem DELETE (o dono das tabelas), com o parâmetro ligado, apaga vínculo de conta que não foi apagada.
    await expect(
      db.transaction().execute(async (trx) => {
        await sql`SELECT set_config('erp.exclusao_lgpd', 'sim', true)`.execute(trx);
        await sql`DELETE FROM cliente_funcionario_fim x USING cliente_funcionario f WHERE x.vinculo_id = f.id AND f.conta_id = ${A.contaId}`.execute(trx);
      }),
    ).rejects.toThrow(/só de inserção/);
    expect(await vinculosAtivos(A.contaId)).toEqual([]);
    expect(await vinculosAtivos(B.contaId)).toEqual([f.usuarioId]);
    expect((await verContaDoCliente(loja, A.segredo))!.funcionario).toBe(false);
    // A exclusão a pedido de verdade continua apagando (pela função, com a conta apagada).
    await apagarContaDoCliente(loja, A.segredo, { confirmar: true });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_funcionario WHERE conta_id = ${A.contaId}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_codigo_tentativa WHERE conta_id = ${A.contaId}`.execute(db)).rows[0]!.n).toBe(0);
  });
});
