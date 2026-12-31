/**
 * Segurança S10a do papel da loja pública (`erp_loja`), 31/12/2026 (migração 0233; decisão 0059, adendo S10a; M1 da revisão do
 * PR 470). Contra PostgreSQL real, com o papel real da loja e só dados fictícios. Regra crítica de PERMISSÃO (a conta do cliente,
 * e por ela o Clube e as alergias).
 *   - o ataque de antes: a loja gravava (ou reabria) um código para o e-mail de qualquer cliente e entrava na conta dele pelo
 *     número da linha, sem código nenhum. Agora a loja não tem permissão nenhuma em `cliente_codigo`, e o "Entrar" recebe o
 *     código em texto;
 *   - o banco conta os erros no próprio código: 5 erros e ele não vale mais (nem o certo);
 *   - só os 2 últimos códigos que saíram valem (os do aparelho, se ele pediu um que vale), como o código fazia;
 *   - os caminhos de verdade continuam: pedir e entrar, o código que não saiu, a exclusão da conta (os códigos saem).
 *   - limite conhecido (opção b, decisão do coordenador): com um código válido, o "Entrar" ainda diz se o e-mail precisa de
 *     cadastro; fecha na S10b, quando a loja deixa de ver qualquer código.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  apagarContaDoCliente,
  CODIGOS_ACEITOS,
  contaDaSessao,
  entrarComCodigo,
  enviadorSimulado,
  pedirCodigoDeEntrada,
  VERSAO_DO_ACEITE,
  type EnviadorDeCodigo,
} from "../src/index";
import { bancoDaLoja, bancoDeTeste, prepararDados, telefoneDeTeste } from "./apoio";

let db: Banco;
let loja: Banco;
const s = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const negado = /permission denied|permissão negada/;
const segredo = () => randomBytes(32).toString("base64url");
const email = () => `codigo.${s}.${++n}@exemplo.com`;
/** A primeira etapa (a tentativa, numa transação só dela). */
const tentar = async (e: string, codigo: string, aparelho: string | null = null, banco: Banco = loja) =>
  (await sql<{ id: string }>`SELECT loja_conta_tentar(${e}, ${codigo}, ${aparelho}::text) AS id`.execute(banco)).rows[0]!.id;
/** As duas etapas, cada uma na sua transação (revisão do PR 815, B2). */
const entrar = async (e: string, codigo: string, aparelho: string | null = null, banco: Banco = loja) =>
  (
    await sql<{ situacao: string; conta_id: number | null }>`SELECT situacao, conta_id FROM loja_conta_entrar(${await tentar(e, codigo, aparelho, banco)}::bigint, ${e}, ${segredo()}, 90, NULL, NULL, NULL)`.execute(
      banco,
    )
  ).rows[0]!;
async function novaConta() {
  const e = email();
  const { codigoDeTeste, aparelho } = await pedirCodigoDeEntrada(loja, { email: e }, enviadorSimulado);
  const r = await entrarComCodigo(loja, { email: e, codigo: codigoDeTeste!, cadastro: { nome: `Cliente Código ${s}`, telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } }, { ip: null, aparelho });
  if (!r.entrou) throw new Error("não entrou");
  return { email: e, segredo: r.segredo, contaId: (await contaDaSessao(loja, r.segredo))!.contaId };
}
const outro = (c: string) => String((Number(c) + 1) % 1_000_000).padStart(6, "0");

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  loja = await bancoDaLoja(db);
}, 120_000);
afterAll(async () => {
  await loja.destroy();
  await db.destroy();
});

describe("o que a loja não faz mais direto (o M1 da revisão do PR 470 só fecha na S10b: até lá, a loja ainda sorteia o código)", () => {
  it("a loja não grava, não reabre, não lê e não apaga códigos; o número da linha não entra mais", async () => {
    const vitima = await novaConta();
    await expect(
      sql`INSERT INTO cliente_codigo (email_resumo, codigo_resumo, aparelho_resumo, expira_em)
        VALUES (sha256(convert_to(${`email:${vitima.email}`}, 'UTF8')), decode('00', 'hex'), decode('00', 'hex'), now() + interval '1 hour')`.execute(loja),
    ).rejects.toThrow(negado);
    await expect(sql`UPDATE cliente_codigo SET usado_em = NULL, expira_em = now() + interval '1 hour' WHERE false`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT id, codigo_resumo FROM cliente_codigo LIMIT 1`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM cliente_codigo WHERE false`.execute(loja)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM loja_conta_entrar(${vitima.email}, 1::bigint, ${segredo()}, 90, NULL, NULL, NULL)`.execute(loja)).rejects.toThrow(/does not exist|não existe/);
    // Sem um código que valha, nenhum texto entra (nem com o e-mail certo).
    expect(await entrar(vitima.email, "123456")).toEqual({ situacao: "codigo_vencido", conta_id: null });
  });

  it("os erros contam no próprio código: 5 errados e nem o certo entra; um código novo volta a valer", async () => {
    const c = await novaConta();
    const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email: c.email }, enviadorSimulado);
    for (let i = 0; i < 5; i++) expect(await entrar(c.email, outro(codigoDeTeste!))).toEqual({ situacao: "codigo_errado", conta_id: null });
    expect(await entrar(c.email, codigoDeTeste!)).toEqual({ situacao: "codigo_vencido", conta_id: null });
    expect((await sql<{ erros: number }>`SELECT max(erros_de_fora)::int AS erros FROM cliente_codigo`.execute(db)).rows[0]!.erros).toBe(5);
    const { codigoDeTeste: novo } = await pedirCodigoDeEntrada(loja, { email: c.email }, enviadorSimulado);
    expect(await entrar(c.email, novo!)).toEqual({ situacao: "entrou", conta_id: c.contaId });
  });

  it(`só os ${CODIGOS_ACEITOS} últimos códigos que saíram valem; o que não saiu não ocupa vaga`, async () => {
    const c = await novaConta();
    const pedir = async () => (await pedirCodigoDeEntrada(loja, { email: c.email }, enviadorSimulado)).codigoDeTeste!;
    const primeiro = await pedir();
    const segundo = await pedir();
    // Um envio que falha: o código vence na hora (loja_codigo_nao_saiu) e não tira a vaga dos outros.
    const falha: EnviadorDeCodigo = { nome: "falha", simulacao: true, enviar: () => Promise.reject(new Error("o e-mail não saiu")) };
    await expect(pedirCodigoDeEntrada(loja, { email: c.email }, falha)).rejects.toThrow("o e-mail não saiu");
    expect(await entrar(c.email, primeiro)).toEqual({ situacao: "entrou", conta_id: c.contaId });
    const terceiro = await pedir();
    // Agora os 2 últimos que saíram são o segundo e o terceiro; o primeiro já foi usado.
    expect(await entrar(c.email, segundo)).toEqual({ situacao: "entrou", conta_id: c.contaId });
    expect(await entrar(c.email, terceiro)).toEqual({ situacao: "entrou", conta_id: c.contaId });
  });
});

describe("os caminhos de verdade continuam", () => {
  it("o limite da opção b: com um código válido, o e-mail sem conta pede o cadastro (fecha na S10b)", async () => {
    const e = email();
    const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email: e }, enviadorSimulado);
    expect(await entrar(e, codigoDeTeste!)).toEqual({ situacao: "precisa_cadastro", conta_id: null });
    // O código não é gasto: com o cadastro, entra.
    const r = await entrarComCodigo(loja, { email: e, codigo: codigoDeTeste!, cadastro: { nome: "Nova Fictícia", telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
    expect(r.entrou).toBe(true);
  });

  it("a exclusão da conta tira os códigos do e-mail; o e-mail de quem ainda tem conta não perde os dele", async () => {
    const a = await novaConta();
    const b = await novaConta();
    await pedirCodigoDeEntrada(loja, { email: b.email }, enviadorSimulado);
    const deB = async () => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_codigo WHERE email_resumo = sha256(convert_to(${`email:${b.email}`}, 'UTF8'))`.execute(db)).rows[0]!.n;
    const antesB = await deB();
    await sql`SELECT loja_codigos_da_conta_apagada(${b.email})`.execute(loja);
    expect(await deB()).toBe(antesB);
    await apagarContaDoCliente(loja, a.segredo, { confirmar: true });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_codigo WHERE email_resumo = sha256(convert_to(${`email:${a.email}`}, 'UTF8'))`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("os números do banco são os do código (2 vagas)", async () => {
    const fonte = (await sql<{ s: string }>`SELECT prosrc AS s FROM pg_proc WHERE oid = 'loja_conta_tentar(text, text, text)'::regprocedure`.execute(db)).rows[0]!.s;
    expect(fonte).toContain(`ORDER BY c.id DESC LIMIT ${CODIGOS_ACEITOS}) x`);
  });
});

describe("revisão do PR 815", () => {
  it("B1: um estranho que só erra (5 vezes, de outro IP e sem aparelho) não impede a dona de entrar pelo aparelho dela", async () => {
    const e = email();
    // A dona pede o código no aparelho dela (o cookie curto do código).
    const { codigoDeTeste, aparelho } = await pedirCodigoDeEntrada(loja, { email: e }, enviadorSimulado);
    // O roteiro do revisor: 5 erros com o IP 203.0.113.9, sem aparelho, sem pedir código.
    for (let i = 0; i < 5; i++) await expect(entrarComCodigo(loja, { email: e, codigo: outro(codigoDeTeste!) }, { ip: "203.0.113.9" })).rejects.toMatchObject({ codigo: "nao_autenticado" });
    // De fora, o código não vale mais (nem o certo).
    expect(await entrar(e, codigoDeTeste!)).toEqual({ situacao: "codigo_vencido", conta_id: null });
    // No aparelho em que foi pedido, continua valendo.
    const r = await entrarComCodigo(loja, { email: e, codigo: codigoDeTeste!, cadastro: { nome: "Dona Fictícia", telefone: telefoneDeTeste(), aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } }, { ip: "192.0.2.10", aparelho });
    expect(r).toMatchObject({ entrou: true, criada: true });
    // E os erros do próprio aparelho têm o teto deles (5).
    const outra = email();
    const p = await pedirCodigoDeEntrada(loja, { email: outra }, enviadorSimulado);
    for (let i = 0; i < 5; i++) expect(await entrar(outra, outro(p.codigoDeTeste!), p.aparelho)).toEqual({ situacao: "codigo_errado", conta_id: null });
    expect(await entrar(outra, p.codigoDeTeste!, p.aparelho)).toEqual({ situacao: "codigo_vencido", conta_id: null });
  });

  it("B2: a resposta só sai em outra transação; desfazer não apaga a tentativa nem o erro; o bloco DO do revisor para no 5º erro", async () => {
    const e = email();
    const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email: e }, enviadorSimulado);
    const errado = outro(codigoDeTeste!);
    // Na mesma transação: uma tentativa só, e a resposta não sai ("vencido", sem dizer nada).
    // A transação termina desfeita de propósito: depois da segunda tentativa recusada, o PostgreSQL só a desfaz.
    let naMesma: { resposta: string; segunda: string } | undefined;
    await loja
      .transaction()
      .execute(async (trx) => {
        const t = await tentar(e, errado, null, trx);
        const resposta = (await sql<{ s: string }>`SELECT situacao AS s FROM loja_conta_entrar(${t}::bigint, ${e}, ${segredo()}, 90, NULL, NULL, NULL)`.execute(trx)).rows[0]!.s;
        const segunda = await tentar(e, errado, null, trx).then(
          () => "aceita",
          (x: unknown) => (x as Error).message,
        );
        naMesma = { resposta, segunda };
        throw new Error("desfaz");
      })
      .catch((x: unknown) => {
        if ((x as Error).message !== "desfaz") throw x;
      });
    expect(naMesma).toEqual({ resposta: "codigo_vencido", segunda: expect.stringMatching(/Uma tentativa de entrada por transação/) });
    // Uma tentativa gravada de vez e a resposta numa transação desfeita: o erro continua contado.
    const t = await tentar(e, errado);
    await loja
      .transaction()
      .execute(async (trx) => {
        await sql`SELECT * FROM loja_conta_entrar(${t}::bigint, ${e}, ${segredo()}, 90, NULL, NULL, NULL)`.execute(trx);
        throw new Error("desfaz");
      })
      .catch(() => undefined);
    const erros = async () => (await sql<{ n: number }>`SELECT erros_de_fora AS n FROM cliente_codigo WHERE email_resumo = sha256(convert_to(${`email:${e}`}, 'UTF8'))`.execute(db)).rows[0]!.n;
    expect(await erros()).toBe(1);
    // O bloco DO do revisor (chutar todos os códigos numa transação só, com SAVEPOINT a cada chute): não acha o código e não
    // passa de 1 tentativa; e os chutes seguintes, de vez, param no 5º erro.
    await expect(
      sql.raw(`DO $$ DECLARE t bigint; r text; BEGIN
        FOR i IN 0..999 LOOP
          BEGIN
            t := loja_conta_tentar('${e}', lpad(i::text, 6, '0'), NULL);
            SELECT situacao INTO r FROM loja_conta_entrar(t, '${e}', '${segredo()}', 90, NULL, NULL, NULL);
            IF r = 'entrou' THEN RAISE EXCEPTION 'achou %', i; END IF;
          EXCEPTION WHEN check_violation THEN NULL;
          END;
        END LOOP;
      END $$`).execute(loja),
    ).resolves.toBeDefined();
    for (let i = 0; i < 6; i++) await entrar(e, errado);
    expect(await erros()).toBe(5);
    expect(await entrar(e, codigoDeTeste!)).toEqual({ situacao: "codigo_vencido", conta_id: null });
    // Fora de READ COMMITTED: recusado.
    await expect(loja.transaction().setIsolationLevel("repeatable read").execute((trx) => tentar(e, errado, null, trx))).rejects.toThrow(/READ COMMITTED/);
    // O nulo recusado antes da tabela, sem os resumos no detalhe do erro (L6).
    const nulo = await sql`SELECT loja_conta_tentar(${e}, NULL, NULL)`.execute(loja).then(() => null, (x: unknown) => x as { message: string; detail?: string });
    expect(nulo, "o nulo tinha de ser recusado").not.toBeNull();
    expect(nulo!.message).toMatch(/dados inválidos/);
    expect(nulo?.detail ?? "").not.toMatch(/\\x/);
  });

  it("L5: com o login de verdade da loja, em paralelo: 20 chutes ao mesmo tempo não passam de 5 erros", async () => {
    const e = email();
    const { codigoDeTeste } = await pedirCodigoDeEntrada(loja, { email: e }, enviadorSimulado);
    const senha = randomBytes(18).toString("base64url");
    await sql.raw(`ALTER ROLE erp_loja LOGIN PASSWORD '${senha}'`).execute(db);
    const u = new URL(urlDoBancoDeTeste());
    u.username = "erp_loja";
    u.password = senha;
    u.searchParams.delete("options");
    const login = criarBanco(u.href, 10);
    try {
      expect((await sql<{ s: string }>`SELECT session_user::text AS s`.execute(login)).rows[0]!.s).toBe("erp_loja");
      const r = await Promise.all(Array.from({ length: 20 }, (_, i) => entrar(e, String((Number(codigoDeTeste) + 1 + i) % 1_000_000).padStart(6, "0"), null, login)));
      expect(r.filter((x) => x.situacao === "codigo_errado")).toHaveLength(5);
      expect(r.filter((x) => x.situacao === "entrou")).toHaveLength(0);
    } finally {
      await login.destroy();
      await sql`ALTER ROLE erp_loja NOLOGIN PASSWORD NULL`.execute(db);
    }
  });
});

