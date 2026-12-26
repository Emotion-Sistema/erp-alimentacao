/**
 * Papéis do banco na conta do cliente (E26 parte 2, decisão 0053; papeis.ts). Roda COMO erp_app e erp_worker, com as
 * mesmas permissões que a implantação aplica (PERMISSOES_DAS_TABELAS): o aplicativo apaga só nas tabelas da exclusão a
 * pedido (LGPD) e nos contadores; nunca nos eventos, nos aceites nem na própria conta; nos vínculos, só dentro da
 * exclusão (o gatilho recusa fora dela). O worker só limpa os códigos e os contadores. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import { apagarContaDoCliente, contaDaSessao, entrarComCodigo, enviadorSimulado, limparDadosCurtosDaLoja, pedirCodigoDeEntrada, VERSAO_DO_ACEITE } from "../src/index";
import { bancoDaLoja, bancoDeTeste, prepararDados } from "./apoio";

const URL = urlDoBancoDeTeste();
/** A mesma URL do teste, mas a conexão já começa no papel dado (precisa ser membro dele, com SET). */
const comoPapel = (papel: string) => {
  const u = new globalThis.URL(URL);
  u.searchParams.set("options", `-c role=${papel}`);
  return criarBanco(u.href, 2);
};

let db: Banco;
let app: Banco;
let worker: Banco;
let loja: Banco;
const s = randomUUID().slice(0, 6);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  // Os papéis da implantação, sem login (só para SET ROLE do usuário do teste), e as mesmas permissões do papeis.ts.
  await sql`DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
    END $$`.execute(db);
  await sql`GRANT erp_app, erp_worker TO CURRENT_USER WITH INHERIT FALSE, SET TRUE`.execute(db);
  // Começa como no CI (papéis criados depois das migrações, sem nenhuma função): sem isto, num PostgreSQL onde os papéis
  // já existiam ao migrar, as migrações davam o EXECUTE sozinhas e o teste não via o que a implantação aplica. Depois,
  // só o que a implantação aplica (PERMISSOES_DAS_TABELAS, com as funções, como o papeis.ts).
  await sql`REVOKE EXECUTE ON ALL ROUTINES IN SCHEMA public FROM erp_app, erp_worker`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = comoPapel("erp_app");
  worker = comoPapel("erp_worker");
  loja = await bancoDaLoja(db);
});
afterAll(async () => {
  await app?.destroy();
  await worker?.destroy();
  await loja?.destroy();
  await db.destroy();
});

const negado = /permission denied|permissão negada/;

async function contaComVinculos() {
  const email = `papeis.${s}.${randomUUID().slice(0, 4)}@exemplo.com`;
  const { codigoDeTeste } = await pedirCodigoDeEntrada(db, { email }, enviadorSimulado);
  const r = await entrarComCodigo(db, { email, codigo: codigoDeTeste, cadastro: { nome: `Papéis ${s}`, telefone: "32999993333", aceite: true, versaoDoAceite: VERSAO_DO_ACEITE } });
  if (!r.entrou) throw new Error("não entrou");
  const contaId = (await contaDaSessao(db, r.segredo))!.contaId;
  const usuario = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login <> 'sistema.loja_online' ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
  const v = (await sql<{ id: number }>`INSERT INTO cliente_funcionario (conta_id, usuario_id) VALUES (${contaId}, ${usuario}) RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO cliente_funcionario_fim (vinculo_id, motivo) VALUES (${v}, 'cliente')`.execute(db);
  await sql`INSERT INTO cliente_convenio_pedido (conta_id, codigo) VALUES (${contaId}, 'ABC-DEF')`.execute(db);
  return { email, segredo: r.segredo, contaId };
}

describe("o aplicativo (erp_app) só apaga nas tabelas da exclusão", () => {
  // A exclusão a pedido é da conta, na loja (o papel erp_loja; desde a 0133, Portão 3, M1, os dados pessoais só pelas funções
  // da sessão, que a gestão não executa). A gestão continua com o DELETE de antes nos dados da conta (abaixo, o que ela NÃO apaga).
  it("a exclusão a pedido (pela loja): apaga dados, vínculos e códigos; ficam a conta, o fim, o aceite e os eventos", async () => {
    const c = await contaComVinculos();
    await expect(apagarContaDoCliente(app, c.segredo, { confirmar: true })).rejects.toThrow(negado);
    await apagarContaDoCliente(loja, c.segredo, { confirmar: true });
    for (const t of ["cliente_dados", "cliente_funcionario", "cliente_convenio_pedido"])
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n, t).toBe(0);
    for (const t of ["cliente_conta_fim", "cliente_aceite", "cliente_evento"])
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM ${sql.table(t)} WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n, t).toBeGreaterThan(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_conta WHERE id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("não apaga eventos, aceites, a conta, o fim nem as sessões; nem outras tabelas do sistema", async () => {
    const c = await contaComVinculos();
    for (const t of ["cliente_evento", "cliente_aceite", "cliente_conta_fim", "cliente_sessao"])
      await expect(sql`DELETE FROM ${sql.table(t)} WHERE conta_id = ${c.contaId}`.execute(app), t).rejects.toThrow(negado);
    await expect(sql`DELETE FROM cliente_conta WHERE id = ${c.contaId}`.execute(app)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM auditoria WHERE id = -1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM pedido WHERE id = -1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`TRUNCATE cliente_codigo`.execute(app)).rejects.toThrow(negado);
    // Nos vínculos (revisão da 0061): o aplicativo não tem mais DELETE, nem ligando o parâmetro da exclusão (qualquer papel
    // liga); só a função loja_conta_apagar_vinculos apaga, e só de conta já apagada.
    await app.connection().execute(async (cx) => {
      await sql`SET erp.exclusao_lgpd = 'sim'`.execute(cx);
      for (const t of ["cliente_funcionario", "cliente_funcionario_fim", "cliente_convenio_pedido", "cliente_convenio_decisao", "cliente_convenio_fim"])
        await expect(sql`DELETE FROM ${sql.table(t)} WHERE false`.execute(cx), t).rejects.toThrow(negado);
      await expect(sql`SELECT loja_conta_apagar_vinculos(${c.contaId})`.execute(cx)).rejects.toThrow(/conta apagada/);
      await sql`RESET erp.exclusao_lgpd`.execute(cx);
    });
    // Tudo continua lá.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM cliente_convenio_pedido WHERE conta_id = ${c.contaId}`.execute(db)).rows[0]!.n).toBe(1);
  });
});

describe("o worker (erp_worker) só limpa códigos e contadores", () => {
  it("roda a limpeza curta; não apaga dados do cliente nem vínculos", async () => {
    const c = await contaComVinculos();
    await sql`INSERT INTO cliente_codigo (email_resumo, codigo_resumo, aparelho_resumo, criado_em, expira_em)
      VALUES (sha256(convert_to(${`velho-${s}`}, 'UTF8')), sha256('x'), sha256('y'), now() - interval '2 days', now() - interval '2 days' + interval '10 minutes')`.execute(db);
    await sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES (${`papeis:${s}`}, now() - interval '3 days', 1)`.execute(db);
    const r = await limparDadosCurtosDaLoja(worker);
    expect(r.codigos).toBeGreaterThanOrEqual(1);
    expect(r.tentativas).toBeGreaterThanOrEqual(1);
    await expect(sql`DELETE FROM cliente_dados WHERE conta_id = ${c.contaId}`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM cliente_convenio_pedido WHERE conta_id = ${c.contaId}`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM cliente_evento WHERE conta_id = ${c.contaId}`.execute(worker)).rejects.toThrow(negado);
  });
});
