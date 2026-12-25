/**
 * Totem de autoatendimento, o aparelho (decisão 0066, PR T1a; migração 0118), contra o PostgreSQL de verdade e com os
 * papéis de verdade: a gestão como `erp_app` (as permissões de cada implantação) e o aparelho como `erp_totem`
 * (permissoesDoTotem). Pareamento uma vez só (código usado de novo recusado, também com dois pedidos ao mesmo tempo),
 * código vencido e trocado, token revogado e de outra unidade recusados, cargo sem permissão recusado, limite de
 * tentativas (por IP e no total), o papel do totem sem acesso ao que não deve, e a auditoria com autor e hora.
 * Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  cadastrarTotem,
  CODIGO_DO_TOTEM_NAO_SERVIU,
  codigoDoTotemNaTela,
  exigirTotem,
  gerarCodigoDoTotem,
  LIMITE_DO_PAREAMENTO,
  listarTotens,
  normalizarCodigoDoTotem,
  parearTotem,
  PAREAMENTO_BLOQUEADO,
  revogarTotem,
  sortearCodigoDoTotem,
  type Ator,
} from "../src/index";
import { hashToken } from "../src/sessao";
import { atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let totemDb: Banco;
let socio: Ator;
let administrador: Ator;
let gerente: Ator;
let caixa: Ator;
let unidadeId: number;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b = "Totem") => `${b} ${s} ${++n}`;
const negado = /permission denied|permissão negada/;
const IP = "203.0.113.7";

function bancoDoPapel(papel: "erp_app"): Banco {
  const u = new URL(process.env.DATABASE_URL_TESTE ?? "postgres://erp:erp@localhost:5432/erp_teste");
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}

const auditoria = async (acao: string, alvoId: number | string) =>
  (
    await sql<{ usuario_id: number | null; resultado: string; detalhes: Record<string, unknown>; ocorrido_em: Date }>`
      SELECT usuario_id, resultado, detalhes, ocorrido_em FROM auditoria WHERE acao = ${acao} AND alvo_id = ${String(alvoId)} ORDER BY id`.execute(db)
  ).rows;
const tentativas = async (desde: number) =>
  (await sql<{ id: string; resultado: string; codigo_id: string | null }>`SELECT id, resultado, codigo_id FROM totem_tentativa WHERE id > ${desde} ORDER BY id`.execute(db)).rows;
const ultimaTentativa = async () => Number((await sql<{ m: string | null }>`SELECT max(id) AS m FROM totem_tentativa`.execute(db)).rows[0]!.m ?? 0);
const idDoTecnico = async () => (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.totem'`.execute(db)).rows[0]!.id;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoPapel("erp_app");
  totemDb = await bancoDoTotem(db);
  socio = await atorDoCargo(db, "gerente_geral");
  administrador = await atorDoCargo(db, "administrador");
  gerente = await atorDoCargo(db, "gerente");
  caixa = await atorDoCargo(db, "caixa");
  unidadeId = socio.unidadeId!;
});

afterAll(async () => {
  await app?.destroy();
  await totemDb?.destroy();
  await db?.destroy();
});

beforeEach(async () => {
  await zerarJanelaDoTotem(db);
});

describe("código de pareamento: formato", () => {
  it("10 caracteres do alfabeto sem 0, O, 1, I nem L; aceita digitado com hífen, espaço e minúsculas", () => {
    for (let i = 0; i < 50; i++) expect(sortearCodigoDoTotem()).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);
    expect(normalizarCodigoDoTotem("abcde-fghjk")).toBe("ABCDEFGHJK");
    expect(normalizarCodigoDoTotem(" ABCDE FGHJK ")).toBe("ABCDEFGHJK");
    expect(normalizarCodigoDoTotem("ABCDE-FGHJ0")).toBeNull();
    expect(normalizarCodigoDoTotem("ABCDE")).toBeNull();
    expect(codigoDoTotemNaTela("ABCDEFGHJK")).toBe("ABCDE-FGHJK");
  });
});

describe("gestão: cadastrar, parear, listar e revogar (papel erp_app)", () => {
  it("o sócio cadastra, o totem pareia uma vez só, e a auditoria tem autor e hora", async () => {
    const antes = new Date(Date.now() - 1000);
    const g = await cadastrarTotem(app, socio, { nome: nome() });
    expect(g.codigo).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);
    expect(new Date(g.expiraEm).getTime() - new Date(g.agora).getTime()).toBe(10 * 60_000);
    let lista = await listarTotens(app, socio);
    expect(lista.find((t) => t.id === g.totemId)).toMatchObject({ nome: g.nome, situacao: "aguardando", criadoPor: socio.nome, pareadoEm: null, codigoAte: g.expiraEm });
    // O código nunca fica no banco: só o sal e o resumo.
    const guardado = (await sql<{ resumo: Buffer; sal: Buffer }>`SELECT resumo, sal FROM totem_codigo WHERE totem_id = ${g.totemId}`.execute(db)).rows[0]!;
    expect(guardado.resumo.toString("hex")).not.toContain(Buffer.from(g.codigo).toString("hex"));

    const desde = await ultimaTentativa();
    const p = await parearTotem(totemDb, { codigo: codigoDoTotemNaTela(g.codigo).toLowerCase() }, { ip: IP });
    expect(p.totem).toEqual({ id: g.totemId, nome: g.nome, unidadeId });
    expect(p.token.length).toBeGreaterThan(30);
    // O banco guarda só o resumo do token.
    const linha = (await sql<{ token_resumo: string; pareado_por: number }>`SELECT token_resumo, pareado_por FROM totem WHERE id = ${g.totemId}`.execute(db)).rows[0]!;
    expect(linha).toEqual({ token_resumo: hashToken(p.token), pareado_por: socio.usuarioId });
    expect(await exigirTotem(totemDb, p.token, { unidadeId })).toEqual(p.totem);
    lista = await listarTotens(app, socio);
    expect(lista.find((t) => t.id === g.totemId)).toMatchObject({ situacao: "pareado", pareadoPor: socio.nome, codigoAte: null });

    // O mesmo código de novo: recusado, com a mesma mensagem; o totem continua com o primeiro token.
    await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: IP })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await tentativas(desde)).map((t) => t.resultado)).toEqual(["pareou", "usado"]);
    expect(await exigirTotem(totemDb, p.token)).toEqual(p.totem);
    // Totem pareado não ganha outro código.
    await expect(gerarCodigoDoTotem(app, socio, g.totemId)).rejects.toThrow(/já está pareado/);

    // Auditoria: quem cadastrou e gerou (o sócio), o pareamento (autor: o sócio que gerou o código), com a hora.
    const gestao = await auditoria("totens.gerenciar", g.totemId);
    expect(gestao.map((a) => [a.usuario_id, a.resultado, a.detalhes.operacao])).toEqual([
      [socio.usuarioId, "permitido", "cadastrar"],
      [socio.usuarioId, "permitido", "gerar_codigo"],
    ]);
    const pareamento = await auditoria("totem.parear", g.totemId);
    expect(pareamento.map((a) => [a.usuario_id, a.resultado, a.detalhes.resultado])).toEqual([
      [socio.usuarioId, "permitido", "pareou"],
      [socio.usuarioId, "falhou", "usado"],
    ]);
    for (const a of [...gestao, ...pareamento]) expect(a.ocorrido_em.getTime()).toBeGreaterThanOrEqual(antes.getTime());
    // Nem o código nem o token vão para a auditoria.
    const tudo = JSON.stringify([...gestao, ...pareamento]);
    expect(tudo).not.toContain(g.codigo);
    expect(tudo).not.toContain(p.token);
  });

  it("dois pedidos ao mesmo tempo com o mesmo código: só um pareia", { timeout: 60_000 }, async () => {
    for (let rodada = 0; rodada < 5; rodada++) {
      const g = await cadastrarTotem(app, administrador, { nome: nome("Corrida") });
      const r = await Promise.allSettled([parearTotem(totemDb, { codigo: g.codigo }, { ip: null }), parearTotem(totemDb, { codigo: g.codigo }, { ip: null })]);
      const ok = r.filter((x) => x.status === "fulfilled");
      const falhas = r.filter((x): x is PromiseRejectedResult => x.status === "rejected");
      expect(ok, `rodada ${rodada}`).toHaveLength(1);
      expect(falhas.map((f) => (f.reason as Error).message)).toEqual([CODIGO_DO_TOTEM_NAO_SERVIU]);
      const token = (ok[0] as PromiseFulfilledResult<{ token: string }>).value.token;
      expect((await sql<{ token_resumo: string }>`SELECT token_resumo FROM totem WHERE id = ${g.totemId}`.execute(db)).rows[0]!.token_resumo).toBe(hashToken(token));
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM totem_tentativa t JOIN totem_codigo c ON c.id = t.codigo_id WHERE c.totem_id = ${g.totemId} AND t.resultado = 'pareou'`.execute(db)).rows[0]!.n).toBe(1);
    }
  });

  it("código vencido e código trocado são recusados; o código novo serve", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Vencido") });
    // Simula o tempo passando: o código nasceu há 11 minutos (só no banco de teste, com os gatilhos desligados).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE totem_codigo SET criado_em = criado_em - interval '11 minutes', expira_em = expira_em - interval '11 minutes' WHERE totem_id = ${g.totemId}`.execute(trx);
    });
    expect((await listarTotens(app, socio)).find((t) => t.id === g.totemId)).toMatchObject({ situacao: "sem_codigo", codigoAte: null });
    const desde = await ultimaTentativa();
    await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: null })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await tentativas(desde)).map((t) => t.resultado)).toEqual(["vencido"]);
    expect((await sql<{ encerramento: string }>`SELECT encerramento FROM totem_codigo WHERE totem_id = ${g.totemId}`.execute(db)).rows).toEqual([{ encerramento: "vencido" }]);

    const segundo = await gerarCodigoDoTotem(app, socio, g.totemId);
    const terceiro = await gerarCodigoDoTotem(app, socio, g.totemId);
    await expect(parearTotem(totemDb, { codigo: segundo.codigo }, { ip: null })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    const p = await parearTotem(totemDb, { codigo: terceiro.codigo }, { ip: null });
    expect(p.totem.id).toBe(g.totemId);
    expect((await tentativas(desde)).map((t) => t.resultado)).toEqual(["vencido", "substituido", "pareou"]);
    expect(
      (await sql<{ encerramento: string }>`SELECT encerramento FROM totem_codigo WHERE totem_id = ${g.totemId} ORDER BY id`.execute(db)).rows.map((x) => x.encerramento),
    ).toEqual(["vencido", "substituido", "usado"]);
    expect((await auditoria("totens.gerenciar", g.totemId)).map((a) => a.detalhes.operacao)).toEqual(["cadastrar", "gerar_codigo", "gerar_codigo", "codigo_substituido", "gerar_codigo"]);
  });

  it("revogar: o token deixa de valer na hora, o código aberto acaba, e revogado não volta", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Revogar") });
    const p = await parearTotem(totemDb, { codigo: g.codigo }, { ip: null });
    expect(await exigirTotem(totemDb, p.token)).toEqual(p.totem);
    const r = await revogarTotem(app, administrador, g.totemId);
    expect(r.id).toBe(g.totemId);
    await expect(exigirTotem(totemDb, p.token)).rejects.toThrow(/não está pareado como totem/);
    const recusas = (
      await sql<{ usuario_id: number | null; detalhes: { motivo: string } }>`SELECT usuario_id, detalhes FROM auditoria WHERE acao = 'totem.acesso' AND resultado = 'recusado' ORDER BY id DESC LIMIT 1`.execute(db)
    ).rows;
    expect(recusas).toEqual([{ usuario_id: null, detalhes: { motivo: "token_invalido" } }]);
    expect((await listarTotens(app, socio)).find((t) => t.id === g.totemId)).toMatchObject({ situacao: "revogado", revogadoPor: administrador.nome });
    await expect(revogarTotem(app, socio, g.totemId)).rejects.toThrow(/não encontrado ou já revogado/);
    await expect(gerarCodigoDoTotem(app, socio, g.totemId)).rejects.toThrow(/foi revogado/);
    expect((await auditoria("totens.gerenciar", g.totemId)).at(-1)).toMatchObject({ usuario_id: administrador.usuarioId, resultado: "permitido", detalhes: { operacao: "revogar", estavaPareado: true } });

    // Um totem revogado antes de parear: o código aberto acaba ("revogado") e não serve mais.
    const h = await cadastrarTotem(app, socio, { nome: nome("Revogar antes") });
    await revogarTotem(app, socio, h.totemId);
    expect((await sql<{ encerramento: string }>`SELECT encerramento FROM totem_codigo WHERE totem_id = ${h.totemId}`.execute(db)).rows).toEqual([{ encerramento: "revogado" }]);
    const desde = await ultimaTentativa();
    await expect(parearTotem(totemDb, { codigo: h.codigo }, { ip: null })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await tentativas(desde)).map((t) => t.resultado)).toEqual(["revogado"]);
    // O nome do revogado fica livre para outro cadastro (nada se apaga).
    const outro = await cadastrarTotem(app, socio, { nome: h.nome });
    expect(outro.totemId).not.toBe(h.totemId);
  });

  it("token de outra unidade, inventado ou vazio é recusado e registrado", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Unidade") });
    const p = await parearTotem(totemDb, { codigo: g.codigo }, { ip: null });
    await expect(exigirTotem(totemDb, p.token, { unidadeId: unidadeId + 100000 })).rejects.toThrow(/outra unidade/);
    expect((await auditoria("totem.acesso", g.totemId)).map((a) => [a.resultado, a.detalhes.motivo])).toEqual([["recusado", "outra_unidade"]]);
    for (const t of [undefined, "", "inventado-" + randomUUID(), "x".repeat(500), 42]) await expect(exigirTotem(totemDb, t)).rejects.toThrow(/não está pareado como totem/);
  });

  it("nome repetido entre os que valem e dados inválidos são recusados", async () => {
    const nomeFixo = nome("Repetido");
    await cadastrarTotem(app, socio, { nome: nomeFixo });
    await expect(cadastrarTotem(app, socio, { nome: nomeFixo.toUpperCase() })).rejects.toThrow(/Já existe um totem com esse nome/);
    await expect(cadastrarTotem(app, socio, { nome: "x" })).rejects.toThrow(/pelo menos 2/);
    await expect(cadastrarTotem(app, socio, { nome: "Totem", extra: 1 })).rejects.toThrow(/inválidos/);
    await expect(parearTotem(totemDb, { codigo: "123" }, { ip: null })).rejects.toThrow(/10 letras e números/);
    await expect(parearTotem(totemDb, { codigo: "ABCDE-FGHJK", outro: 1 }, { ip: null })).rejects.toThrow(/10 letras e números/);
  });
});

describe("permissão: só sócios, administrador e programador (H35)", () => {
  it("gerente (não sócio) e caixa são recusados, com registro; o programador e o sócio investidor podem", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Permissão") });
    for (const quem of [gerente, caixa]) {
      await expect(cadastrarTotem(app, quem, { nome: nome("Negado") })).rejects.toThrow(/não permite/);
      await expect(listarTotens(app, quem)).rejects.toThrow(/não permite/);
      await expect(gerarCodigoDoTotem(app, quem, g.totemId)).rejects.toThrow(/não permite/);
      await expect(revogarTotem(app, quem, g.totemId)).rejects.toThrow(/não permite/);
      const r = await auditoria("totens.gerenciar", g.totemId);
      expect(r.filter((a) => a.usuario_id === quem.usuarioId).map((a) => [a.resultado, a.detalhes.motivo])).toEqual([
        ["recusado", "cargo"],
        ["recusado", "cargo"],
      ]);
    }
    await expect(cadastrarTotem(app, null, { nome: nome("Sem sessão") })).rejects.toThrow(/Entre com seu usuário/);
    // No tablet da cozinha, não (precisa ser a sessão da própria pessoa).
    await expect(listarTotens(app, { ...socio, estacaoId: 1 })).rejects.toThrow(/não no tablet da cozinha/);
    for (const cargo of ["dono", "programador"]) {
      const a = await atorDoCargo(db, cargo);
      expect((await listarTotens(app, a)).some((t) => t.id === g.totemId)).toBe(true);
    }
  });
});

describe("limite de tentativas do pareamento", () => {
  it("por IP: 10 a cada 10 minutos; a 11ª nem chega ao banco", async () => {
    const desde = await ultimaTentativa();
    for (let i = 0; i < LIMITE_DO_PAREAMENTO.porIp10min; i++)
      await expect(parearTotem(totemDb, { codigo: sortearCodigoDoTotem() }, { ip: "198.51.100.9" })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    await expect(parearTotem(totemDb, { codigo: sortearCodigoDoTotem() }, { ip: "198.51.100.9" })).rejects.toThrow(PAREAMENTO_BLOQUEADO);
    expect(await tentativas(desde)).toHaveLength(LIMITE_DO_PAREAMENTO.porIp10min);
    // As que não bateram com código nenhum têm o autor técnico do totem na auditoria.
    const tecnico = await idDoTecnico();
    const r = (await sql<{ usuario_id: number }>`SELECT usuario_id FROM auditoria WHERE acao = 'totem.parear' AND (detalhes->>'tentativa')::bigint > ${desde}`.execute(db)).rows;
    expect(r.map((x) => x.usuario_id)).toEqual(Array(LIMITE_DO_PAREAMENTO.porIp10min).fill(tecnico));
  });

  it("no total: 20 erros em 15 minutos bloqueiam todos (até o código certo) e avisam quem gerencia, uma vez", { timeout: 60_000 }, async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Limite") });
    const desde = await ultimaTentativa();
    const avisosAntes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'totem.pareamento_limite'`.execute(db)).rows[0]!.n;
    for (let i = 0; i < LIMITE_DO_PAREAMENTO.total; i++) await expect(parearTotem(totemDb, { codigo: sortearCodigoDoTotem() }, { ip: null })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: null })).rejects.toThrow(PAREAMENTO_BLOQUEADO);
    await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: null })).rejects.toThrow(PAREAMENTO_BLOQUEADO);
    const t = await tentativas(desde);
    expect(t.filter((x) => x.resultado === "errado")).toHaveLength(LIMITE_DO_PAREAMENTO.total);
    // Bloqueada: uma linha só na janela.
    expect(t.filter((x) => x.resultado === "bloqueado")).toHaveLength(1);
    const avisos = (await sql<{ unidade_id: number; para_cargos: string[]; prioridade: string }>`SELECT unidade_id, para_cargos, prioridade FROM aviso WHERE tipo = 'totem.pareamento_limite' ORDER BY id`.execute(db)).rows;
    expect(avisos.length - avisosAntes).toBe(1);
    expect(avisos.at(-1)).toEqual({ unidade_id: unidadeId, para_cargos: ["dono", "administrador", "gerente_geral", "programador"], prioridade: "urgente" });
    // Passada a janela, o código certo (ainda valendo) serve.
    await zerarJanelaDoTotem(db);
    expect((await parearTotem(totemDb, { codigo: g.codigo }, { ip: null })).totem.id).toBe(g.totemId);
  });
});

describe("as duas etapas no banco e as travas", () => {
  it("desfazer a transação não apaga tentativa que valha: a segunda etapa só aceita tentativa já gravada de vez", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Etapas") });
    const resumo = hashToken(randomUUID());
    // Tentar e usar na MESMA transação: a segunda etapa diz não, e o código continua aberto.
    const mesma = await totemDb.transaction().execute(async (trx) => {
      const id = (await sql<{ id: string }>`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo}) AS id`.execute(trx)).rows[0]!.id;
      return (await sql<{ id: number | null }>`SELECT totem_pareamento_usar(${id}) AS id`.execute(trx)).rows[0]!.id;
    });
    expect(mesma).toBeNull();
    // Duas tentativas na mesma transação: recusado.
    await expect(
      totemDb.transaction().execute(async (trx) => {
        await sql`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo})`.execute(trx);
        await sql`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo})`.execute(trx);
      }),
    ).rejects.toThrow(/Uma tentativa de pareamento por transação/);
    // Fora de READ COMMITTED: recusado.
    await expect(
      totemDb.transaction().setIsolationLevel("repeatable read").execute(async (trx) => {
        await sql`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo})`.execute(trx);
      }),
    ).rejects.toThrow(/READ COMMITTED/);
    // Usar a mesma tentativa duas vezes: a segunda diz não.
    const id = (await sql<{ id: string }>`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo}) AS id`.execute(totemDb)).rows[0]!.id;
    expect((await sql<{ id: number | null }>`SELECT totem_pareamento_usar(${id}) AS id`.execute(totemDb)).rows[0]!.id).toBe(g.totemId);
    expect((await sql<{ id: number | null }>`SELECT totem_pareamento_usar(${id}) AS id`.execute(totemDb)).rows[0]!.id).toBeNull();
    expect((await sql<{ id: number }>`SELECT id FROM totem_do_token(${resumo})`.execute(totemDb)).rows).toEqual([{ id: g.totemId }]);
  });

  it("nada se apaga e o cadastro não muda; pareado uma vez; revogado não muda mais", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Travas") });
    await expect(sql`UPDATE totem SET nome = 'Outro nome' WHERE id = ${g.totemId}`.execute(db)).rejects.toThrow(/não muda/);
    await expect(sql`DELETE FROM totem WHERE id = ${g.totemId}`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`DELETE FROM totem_codigo WHERE totem_id = ${g.totemId}`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`DELETE FROM totem_tentativa`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`TRUNCATE totem_tentativa`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE totem_codigo SET expira_em = expira_em + interval '1 hour' WHERE totem_id = ${g.totemId}`.execute(db)).rejects.toThrow(/só é encerrado/);
    const p = await parearTotem(totemDb, { codigo: g.codigo }, { ip: null });
    await expect(sql`UPDATE totem SET token_resumo = ${hashToken("outro")} WHERE id = ${g.totemId}`.execute(db)).rejects.toThrow(/pareado uma vez só/);
    await revogarTotem(app, socio, g.totemId);
    await expect(sql`UPDATE totem SET revogado_em = now() WHERE id = ${g.totemId}`.execute(db)).rejects.toThrow(/revogado não muda mais/);
    expect(p.totem.id).toBe(g.totemId);
  });
});

describe("papel do totem (erp_totem): só o mínimo", () => {
  it("não lê nem muda tabela nenhuma do sistema; só as três funções do aparelho, a auditoria (só inserir) e o contador", async () => {
    for (const t of ["totem", "totem_codigo", "totem_tentativa", "usuario", "sessao", "pedido", "produto", "auditoria", "aviso", "estacao", "loja_pagamento", "fin_lancamento"])
      await expect(sql.raw(`SELECT 1 FROM ${t} LIMIT 1`).execute(totemDb), t).rejects.toThrow(negado);
    await expect(sql`UPDATE totem SET revogado_em = now()`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO totem (unidade_id, nome, criado_por) VALUES (${unidadeId}, 'Invasor', 1)`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`UPDATE auditoria SET resultado = 'permitido'`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT loja_codigo_tentar(1, 'ABCDEFGHJK')`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT hoje_na_loja()`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`CREATE TEMP TABLE x (a int)`.execute(totemDb)).rejects.toThrow(negado);
    // A gestão (erp_app) não chama as funções do aparelho nem lê o resumo do token ou do código.
    await expect(sql`SELECT totem_pareamento_tentar('ABCDEFGHJK', ${hashToken("x")})`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT id FROM totem_do_token(${hashToken("x")})`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT token_resumo FROM totem LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT resumo FROM totem_codigo LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT 1 FROM totem_tentativa LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`UPDATE totem SET token_resumo = NULL WHERE false`.execute(app)).rejects.toThrow(negado);
  });
});
