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
import { sql, type Banco } from "@erp/banco";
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
const entrar = (e: string, codigo: string, aparelho: string | null = null) =>
  sql<{ situacao: string; conta_id: number | null }>`SELECT situacao, conta_id FROM loja_conta_entrar(${e}, ${codigo}, ${aparelho}::text, ${segredo()}, 90, NULL, NULL, NULL)`
    .execute(loja)
    .then((r) => r.rows[0]!);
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

describe("o ataque de antes (M1 da revisão do PR 470)", () => {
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
    expect((await sql<{ erros: number }>`SELECT max(erros)::int AS erros FROM cliente_codigo`.execute(db)).rows[0]!.erros).toBe(5);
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
    const fonte = (await sql<{ s: string }>`SELECT prosrc AS s FROM pg_proc WHERE oid = 'loja_conta_entrar(text, text, text, text, integer, text, text, text)'::regprocedure`.execute(db)).rows[0]!.s;
    expect(fonte).toContain(`ORDER BY c.id DESC LIMIT ${CODIGOS_ACEITOS}) x`);
  });
});
