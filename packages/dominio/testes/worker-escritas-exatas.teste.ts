/**
 * Segurança S11a-2 (pontos da revisão do PR 796), 31/12/2026, migração 0235. Contra PostgreSQL real, com o LOGIN do worker
 * (`erp_worker`, sem SET ROLE: `loginDoWorker`) e só dados fictícios. Regra crítica de PERMISSÃO.
 *   - as 3 escritas de identidade que sobraram ao worker (S11a) agora olham a linha:
 *     - apagar código de entrada só de mais de um dia;
 *     - marcar código de funcionário só como "vencido", e só o que já venceu;
 *     - no celular da mesa, só o "enviado" do pedido que o autor técnico mandou à cozinha agora (nunca "removida",
 *       "encerrou" etc., nem em nome do gerente);
 *   - as limpezas do Clube têm um prazo mínimo (30 dias) dentro da função: o worker não adianta a limpeza;
 *   - L1: uma função nova do dono nasce sem o worker (o padrão do papeis.ts), até a reaplicação das permissões;
 *   - L2: uma procedure SECURITY DEFINER também sai do worker.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, nomeDoBancoNaUrl, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PADRAO_DAS_FUNCOES_NOVAS, PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  abrirPedido,
  entrarNaMesa,
  gerarQrDaMesa,
  lancarPelaMesa,
  limparDadosCurtosDaLoja,
  marcarCodigosDaLojaVencidos,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  type Ator,
} from "../src/index";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, loginDoWorker, prepararDados, urlDoLoginDoWorker } from "./apoio";

let principal: Banco;
let db: Banco;
let fecharOBanco: () => Promise<void>;
let worker: Banco;
let urlDoBanco: string;
let gerente: Ator;
let atendente: Ator;
let supervisor: Ator;
let prato: number;
const s = randomUUID().slice(0, 6);
const MESA = "m11";
const negado = /permission denied|permissão negada/;

async function recusado(p: Promise<unknown>, mensagem: RegExp) {
  let e: { code?: string; message: string } | null = null;
  try {
    await p;
  } catch (x) {
    e = x as { code?: string; message: string };
  }
  expect(e, "o banco aceitou e era para recusar").not.toBeNull();
  expect(e!.message).toMatch(mensagem);
  expect(e!.code).toBe("42501");
}

// Um banco só deste arquivo: as mesas da loja são poucas (m1 a m11) e os outros arquivos usam todas; aqui a mesa é fechada e
// aberta de novo à vontade. A "loja" (o celular na mesa) entra pelo dono: aqui o assunto é o que o worker grava.
beforeAll(async () => {
  principal = bancoDeTeste();
  await prepararDados(principal);
  ({ isolado: db, url: urlDoBanco, fechar: fecharOBanco } = await abrirBancoSoDoTeste(principal, "workerescritas"));
  worker = await loginDoWorker(db, urlDoBanco);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  const cat = (await salvarCategoria(db, gerente, { nome: `Mesa S11a2 ${s}` })).id;
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa S11a2 ${s}`, area: "cozinha" })).id;
  prato = (await salvarProduto(db, gerente, { nome: `Prato S11a2 ${s}`, categoriaId: cat, precoCentavos: 2000, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
}, 120_000);
afterAll(async () => {
  await worker?.destroy();
  await fecharOBanco?.();
  await principal?.destroy();
});

describe("o login do worker nos testes", () => {
  it("entra como erp_worker de verdade (sem SET ROLE): não volta a ser superusuário", async () => {
    expect((await sql<{ u: string; s: string }>`SELECT current_user AS u, session_user AS s`.execute(worker)).rows[0]).toEqual({ u: "erp_worker", s: "erp_worker" });
    const depois = await worker.connection().execute(async (c) => {
      await sql`RESET ROLE`.execute(c);
      return (await sql<{ u: string; su: boolean }>`SELECT current_user AS u, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su`.execute(c)).rows[0];
    });
    expect(depois).toEqual({ u: "erp_worker", su: false });
  });
});

describe("cliente_codigo: o worker só apaga o código de mais de um dia", () => {
  const novo = async (criado: string) =>
    (
      await sql<{ id: string }>`INSERT INTO cliente_codigo (email_resumo, codigo_resumo, aparelho_resumo, criado_em, expira_em)
        VALUES (${randomBytes(32)}, ${randomBytes(32)}, ${randomBytes(32)}, now() - ${criado}::interval, now() - ${criado}::interval + interval '10 minutes')
        RETURNING id::text`.execute(db)
    ).rows[0]!.id;
  const existe = async (id: string) => (await sql`SELECT 1 FROM cliente_codigo WHERE id = ${id}::bigint`.execute(db)).rows.length === 1;

  it("o código que acabou de chegar no e-mail não sai (o ataque), nem com outros juntos; a limpeza de verdade continua", async () => {
    const recente = await novo("1 minute");
    const quaseUmDia = await novo("23 hours");
    const velho = await novo("2 days");
    const SO_OS_VELHOS = /só apaga código de entrada de mais de um dia/;
    await recusado(sql`DELETE FROM cliente_codigo WHERE id = ${recente}::bigint`.execute(worker), SO_OS_VELHOS);
    await recusado(sql`DELETE FROM cliente_codigo WHERE id = ${quaseUmDia}::bigint`.execute(worker), SO_OS_VELHOS);
    await recusado(sql`DELETE FROM cliente_codigo WHERE id = ANY(${[velho, recente]}::bigint[])`.execute(worker), SO_OS_VELHOS);
    expect([await existe(recente), await existe(quaseUmDia), await existe(velho)]).toEqual([true, true, true]);
    // A tarefa de verdade (limparDadosCurtosDaLoja, de hora em hora) apaga só o velho.
    expect((await limparDadosCurtosDaLoja(worker)).codigos).toBeGreaterThanOrEqual(1);
    expect([await existe(recente), await existe(quaseUmDia), await existe(velho)]).toEqual([true, true, false]);
    // Pelo dono (a gestão e a loja têm as regras delas), o gatilho não se mete.
    await sql`DELETE FROM cliente_codigo WHERE id = ANY(${[recente, quaseUmDia]}::bigint[])`.execute(db);
  });
});

describe("loja_codigo_funcionario: o worker só marca como vencido o código que já venceu", () => {
  const pessoa = async (apelido: string) =>
    (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES (${`S11a2 ${apelido}`}, ${`s11a2.${apelido}.${s}`}, 'x') RETURNING id`.execute(db)).rows[0]!.id;
  const codigo = async (usuarioId: number, criado: string) =>
    (
      await sql<{ id: string }>`INSERT INTO loja_codigo_funcionario (usuario_id, sal, resumo, criado_em, expira_em)
        VALUES (${usuarioId}, ${randomBytes(16)}, ${randomBytes(32)}, now() - ${criado}::interval, now() - ${criado}::interval + interval '10 minutes')
        RETURNING id::text`.execute(db)
    ).rows[0]!.id;
  const fim = async (id: string) =>
    (await sql<{ e: string | null }>`SELECT encerramento AS e FROM loja_codigo_funcionario WHERE id = ${id}::bigint`.execute(db)).rows[0]!.e;

  it("o código que ainda vale não vence nem é trocado pelo worker (o ataque); o vencido de verdade continua", async () => {
    const valendo = await codigo(await pessoa("valendo"), "1 minute");
    const vencido = await codigo(await pessoa("vencido"), "1 hour");
    const SO_VENCIDO = /só marca como vencido o código de funcionário que já venceu/;
    await recusado(sql`UPDATE loja_codigo_funcionario SET encerrado_em = expira_em, encerramento = 'vencido' WHERE id = ${valendo}::bigint`.execute(worker), SO_VENCIDO);
    await recusado(sql`UPDATE loja_codigo_funcionario SET encerrado_em = now(), encerramento = 'substituido' WHERE id = ${valendo}::bigint`.execute(worker), SO_VENCIDO);
    // O vencido "trocado" já era recusado pela regra da 0079 (para todos), que vem antes.
    await expect(sql`UPDATE loja_codigo_funcionario SET encerrado_em = now(), encerramento = 'substituido' WHERE id = ${vencido}::bigint`.execute(worker)).rejects.toThrow(
      /Código já vencido só pode ser marcado como vencido/,
    );
    expect([await fim(valendo), await fim(vencido)]).toEqual([null, null]);
    expect(await marcarCodigosDaLojaVencidos(worker)).toBeGreaterThanOrEqual(1);
    expect([await fim(valendo), await fim(vencido)]).toEqual([null, "vencido"]);
  });
});

describe("mesa_sessao_evento: o worker só grava o \"enviado\" do pedido que o autor técnico mandou à cozinha agora", () => {
  const tecnico = async (login: string) => (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = ${login}`.execute(db)).rows[0]!.id;
  /** A mesa livre, com QR novo, aberta pelo atendente, e um celular com um item na rodada aberta. */
  async function mesaComCelular() {
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
      SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = ${MESA} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
    const qr = (await gerarQrDaMesa(db, supervisor, { mesa: MESA })).codigo;
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: MESA });
    const cel = await entrarNaMesa(db, qr, { nome: "Cliente Fictício" });
    await lancarPelaMesa(db, qr, cel.segredo, { chave: `s11a2-${randomUUID()}`, produtoId: prato, quantidade: 1 });
    const sessaoId = (await sql<{ id: number }>`SELECT id FROM mesa_sessao WHERE resumo = sha256(convert_to(${cel.segredo}, 'UTF8')) AND pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
    const rodadaId = (await sql<{ r: number }>`SELECT rodada_id AS r FROM pedido_item WHERE sessao_id = ${sessaoId} ORDER BY id LIMIT 1`.execute(db)).rows[0]!.r;
    return { sessaoId, rodadaId };
  }
  /** A rodada "enviada" por alguém, com a hora dada (só a marca, pelo dono e sem os gatilhos: aqui o assunto é o evento do celular). */
  const enviada = (rodadaId: number, por: number, quando: string) =>
    db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${por}, enviada_em = clock_timestamp() + ${quando}::interval WHERE id = ${rodadaId}`.execute(trx);
    });
  const eventos = async (sessaoId: number) =>
    (await sql<{ tipo: string; por: number | null }>`SELECT tipo, por FROM mesa_sessao_evento WHERE sessao_id = ${sessaoId} ORDER BY id`.execute(db)).rows;
  const SO_ENVIADO = /só grava no celular da mesa o "enviado" do pedido que ele mandou à cozinha nesta transação, com o autor técnico/;

  it("'removida', 'encerrou', 'voltou' e o resto, em nome do gerente ou do autor técnico: recusados (o ataque)", async () => {
    const m = await mesaComCelular();
    const loja_online = await tecnico("sistema.loja_online");
    for (const tipo of ["removida", "voltou", "atendido", "enviado"])
      await recusado(sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${m.sessaoId}, ${tipo}, ${gerente.usuarioId})`.execute(worker), SO_ENVIADO);
    for (const tipo of ["removida", "voltou", "atendido"])
      await recusado(sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${m.sessaoId}, ${tipo}, ${loja_online})`.execute(worker), SO_ENVIADO);
    await recusado(sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo) VALUES (${m.sessaoId}, 'encerrou')`.execute(worker), SO_ENVIADO);
    // "enviado" pelo autor técnico, sem rodada enviada (o item ainda está na rodada aberta): recusado.
    await recusado(sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${m.sessaoId}, 'enviado', ${loja_online})`.execute(worker), SO_ENVIADO);
    expect(await eventos(m.sessaoId)).toEqual([]);
  });

  it("o \"enviado\" só com a rodada mandada agora pelo mesmo autor técnico; a de antes ou a do atendente não servem", async () => {
    const loja_online = await tecnico("sistema.loja_online");
    const totem = await tecnico("sistema.totem");
    // A rodada que o atendente mandou: o worker não grava o "enviado" dela.
    const a = await mesaComCelular();
    await enviada(a.rodadaId, atendente.usuarioId, "1 hour");
    await recusado(sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${a.sessaoId}, 'enviado', ${atendente.usuarioId})`.execute(worker), SO_ENVIADO);
    await recusado(sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${a.sessaoId}, 'enviado', ${loja_online})`.execute(worker), SO_ENVIADO);
    // A rodada que a loja online mandou há uma hora (outra transação): não serve de novo.
    const b = await mesaComCelular();
    await enviada(b.rodadaId, loja_online, "-1 hour");
    await recusado(sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${b.sessaoId}, 'enviado', ${loja_online})`.execute(worker), SO_ENVIADO);
    // Mandada "agora" pela loja online (a hora do envio não é anterior ao começo desta transação): o do totem não serve; o dela, sim.
    const c = await mesaComCelular();
    await enviada(c.rodadaId, loja_online, "1 hour");
    await recusado(sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${c.sessaoId}, 'enviado', ${totem})`.execute(worker), SO_ENVIADO);
    // Mesmo com a rodada certa, só o "enviado": tirar o celular da mesa, "voltou" e "atendido" não.
    for (const tipo of ["removida", "voltou", "atendido"])
      await recusado(sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${c.sessaoId}, ${tipo}, ${loja_online})`.execute(worker), SO_ENVIADO);
    await sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${c.sessaoId}, 'enviado', ${loja_online})`.execute(worker);
    expect(await eventos(c.sessaoId)).toEqual([{ tipo: "enviado", por: loja_online }]);
    expect([...(await eventos(a.sessaoId)), ...(await eventos(b.sessaoId))]).toEqual([]);
    // Na equipe (a gestão), o gatilho não se mete: o atendente tira o celular da mesa.
    await sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) VALUES (${a.sessaoId}, 'removida', ${atendente.usuarioId})`.execute(db);
  });

  it("o caminho de verdade (a rodada do pedido online sem celular de mesa) não grava evento nenhum e passa", async () => {
    // enviarRodadaNaTrx grava o "enviado" com INSERT ... SELECT dos itens com celular da rodada; no pedido online e no do totem
    // não há celular de mesa, e o comando roda sem linha: o worker precisa da permissão, o gatilho não é chamado.
    const loja_online = await tecnico("sistema.loja_online");
    await sql`INSERT INTO mesa_sessao_evento (sessao_id, tipo, por) SELECT DISTINCT sessao_id, 'enviado', ${loja_online}::int FROM pedido_item WHERE false`.execute(worker);
  });
});

describe("as limpezas do Clube com o prazo mínimo (30 dias)", () => {
  it("o worker não adianta a limpeza: menos de 30 dias é recusado; com 30, roda", async () => {
    for (const d of [1, 29]) {
      await expect(sql`SELECT clube_entradas_vencer(${d})`.execute(worker)).rejects.toThrow(/Prazo da conferência inválido \(de 30 a 365 dias\)/);
      await expect(sql`SELECT pedido_item_para_quem_limpar(${d})`.execute(worker)).rejects.toThrow(/Prazo da limpeza inválido \(no mínimo 30 dias\)/);
    }
    await expect(sql`SELECT clube_entradas_vencer(366)`.execute(worker)).rejects.toThrow(/Prazo da conferência inválido/);
    expect((await sql<{ n: number }>`SELECT clube_entradas_vencer(30) AS n`.execute(worker)).rows[0]!.n).toEqual(expect.any(Number));
    expect((await sql<{ n: number }>`SELECT pedido_item_para_quem_limpar(30) AS n`.execute(worker)).rows[0]!.n).toEqual(expect.any(Number));
  });
});

describe("as funções novas do dono (L1) e as procedures (L2)", () => {
  it("L1: a função nova do erp_dono nasce sem o worker (o padrão do papeis.ts), também num servidor que tinha a regra antiga", async () => {
    // Um banco à parte, só deste teste: o padrão das funções novas (ALTER DEFAULT PRIVILEGES) fica gravado no banco.
    const u = new URL(urlDoBancoDeTeste());
    const nome = `${nomeDoBancoNaUrl(u.href).replace(/_teste$/, "")}_s11padrao_teste`;
    const db = principal;
    await sql`DROP DATABASE IF EXISTS ${sql.id(nome)}`.execute(db);
    await sql`CREATE DATABASE ${sql.id(nome)}`.execute(db);
    u.pathname = `/${nome}`;
    const novo = criarBanco(u.href, 1);
    const wu = new URL(urlDoLoginDoWorker());
    wu.pathname = `/${nome}`;
    const comoWorker = criarBanco(wu.href, 1);
    try {
      await sql`DO $$ BEGIN
          IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_dono') THEN CREATE ROLE erp_dono NOLOGIN; END IF;
        END $$`.execute(novo);
      await sql`ALTER SCHEMA public OWNER TO erp_dono`.execute(novo);
      // O servidor de antes da S11a-2: o worker recebia na hora toda função nova do dono.
      await sql`ALTER DEFAULT PRIVILEGES FOR ROLE erp_dono IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO erp_app, erp_worker`.execute(novo);
      // A implantação de hoje (o papeis.ts).
      await sql.raw(PADRAO_DAS_FUNCOES_NOVAS).execute(novo);
      await novo.connection().execute(async (c) => {
        await sql`SET ROLE erp_dono`.execute(c);
        await sql`CREATE FUNCTION s11_nova_comum() RETURNS int LANGUAGE sql AS 'SELECT 1'`.execute(c);
        await sql`CREATE FUNCTION s11_nova_definer() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS 'SELECT 2'`.execute(c);
        await sql`CREATE PROCEDURE s11_nova_proc() LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS 'SELECT 3'`.execute(c);
        await sql`RESET ROLE`.execute(c);
      });
      const quem = await sql<{ f: string; worker: boolean; app: boolean; publico: boolean }>`
        SELECT p.proname AS f, has_function_privilege('erp_worker', p.oid, 'EXECUTE') AS worker, has_function_privilege('erp_app', p.oid, 'EXECUTE') AS app,
          has_function_privilege('public', p.oid, 'EXECUTE') AS publico
        FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 's11\\_nova\\_%' ORDER BY 1`.execute(novo);
      expect(quem.rows).toEqual([
        { f: "s11_nova_comum", worker: false, app: true, publico: false },
        { f: "s11_nova_definer", worker: false, app: true, publico: false },
        { f: "s11_nova_proc", worker: false, app: true, publico: false },
      ]);
      // Com o login do worker, antes da reaplicação das permissões: nenhuma executa.
      await expect(sql`SELECT s11_nova_definer()`.execute(comoWorker)).rejects.toThrow(negado);
      await expect(sql`SELECT s11_nova_comum()`.execute(comoWorker)).rejects.toThrow(negado);
      await expect(sql`CALL s11_nova_proc()`.execute(comoWorker)).rejects.toThrow(negado);
    } finally {
      await comoWorker.destroy();
      await novo.destroy();
      await sql`DROP DATABASE IF EXISTS ${sql.id(nome)}`.execute(db);
    }
  });

  it("L2: uma procedure SECURITY DEFINER do dono sai do worker na reaplicação, como as funções", async () => {
    await sql`CREATE PROCEDURE s11_proc_definer() LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS 'SELECT 1'`.execute(db);
    try {
      await sql`GRANT EXECUTE ON PROCEDURE s11_proc_definer() TO erp_worker`.execute(db);
      await sql`CALL s11_proc_definer()`.execute(worker);
      await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
      expect((await sql<{ ok: boolean }>`SELECT has_function_privilege('erp_worker', 's11_proc_definer()'::regprocedure, 'EXECUTE') AS ok`.execute(db)).rows[0]!.ok).toBe(false);
      await expect(sql`CALL s11_proc_definer()`.execute(worker)).rejects.toThrow(negado);
    } finally {
      await sql`DROP PROCEDURE s11_proc_definer()`.execute(db);
    }
  });
});
