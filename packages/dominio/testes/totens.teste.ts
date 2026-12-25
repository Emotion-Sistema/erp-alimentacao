/**
 * Totem de autoatendimento, o aparelho (decisão 0066, PR T1a; migração 0118), contra o PostgreSQL de verdade e com os
 * papéis de verdade: a gestão como `erp_app` (as permissões de cada implantação) e o aparelho como `erp_totem`
 * (permissoesDoTotem). Pareamento uma vez só (código usado de novo recusado, também com dois pedidos ao mesmo tempo),
 * código vencido e trocado, token revogado e de outra unidade recusados, cargo sem permissão e gestor de outra unidade
 * recusados, a hora do código sempre do banco, a tentativa presa ao aparelho que a começou, os limites (por IP, sem IP,
 * aviso de muitos erros sem bloquear e o teto), o papel do totem sem acesso ao que não deve, e a auditoria com autor e
 * hora. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  cadastrarTotem,
  CODIGO_DO_TOTEM_NAO_SERVIU,
  CODIGOS_DO_TOTEM_POR_HORA,
  codigoDoTotemNaTela,
  cpfFicticio,
  criarUsuario,
  exigirTotem,
  gerarCodigoDoTotem,
  hashSenha,
  LIMITE_DO_PAREAMENTO,
  listarTotens,
  normalizarCodigoDoTotem,
  ORIGEM_DESCONHECIDA,
  parearTotem,
  PAREAMENTO_BLOQUEADO,
  resumoDaOrigemDoTotem,
  revogarTotem,
  SENHA_DE_TESTE,
  sortearCodigoDoTotem,
  type Ator,
} from "../src/index";
import { hashToken } from "../src/sessao";
import { atorDoCargo, bancoDeTeste, bancoDoTotem, naMesmaJanela, prepararDados, zerarJanelaDoTotem } from "./apoio";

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
/** Um IP fictício novo a cada chamada (o limite é por IP: cada teste escolhe quando repetir). */
let ips = 0;
const ip = () => `10.${(ips >> 16) & 255}.${(ips >> 8) & 255}.${ips++ & 255}`;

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
const avisosDeErros = async () =>
  (await sql<{ unidade_id: number; para_cargos: string[]; prioridade: string }>`SELECT unidade_id, para_cargos, prioridade FROM aviso WHERE tipo = 'totem.pareamento_erros' ORDER BY id`.execute(db)).rows;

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

    const desde = await ultimaTentativa();
    const p = await parearTotem(totemDb, { codigo: codigoDoTotemNaTela(g.codigo).toLowerCase() }, { ip: ip() });
    expect(p.totem).toEqual({ id: g.totemId, nome: g.nome, unidadeId });
    expect(p.token.length).toBeGreaterThan(30);
    // O banco guarda só o resumo do token.
    const linha = (await sql<{ token_resumo: string; pareado_por: number }>`SELECT token_resumo, pareado_por FROM totem WHERE id = ${g.totemId}`.execute(db)).rows[0]!;
    expect(linha).toEqual({ token_resumo: hashToken(p.token), pareado_por: socio.usuarioId });
    expect(await exigirTotem(totemDb, p.token, { unidadeId })).toEqual(p.totem);
    lista = await listarTotens(app, socio);
    expect(lista.find((t) => t.id === g.totemId)).toMatchObject({ situacao: "pareado", pareadoPor: socio.nome, codigoAte: null });

    // O mesmo código de novo: recusado, com a mesma mensagem; o totem continua com o primeiro token.
    await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await tentativas(desde)).map((t) => t.resultado)).toEqual(["pareou", "usado"]);
    expect(await exigirTotem(totemDb, p.token)).toEqual(p.totem);
    await expect(gerarCodigoDoTotem(app, socio, g.totemId)).rejects.toThrow(/já está pareado/);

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
    const tudo = JSON.stringify([...gestao, ...pareamento]);
    expect(tudo).not.toContain(g.codigo);
    expect(tudo).not.toContain(p.token);
  });

  it("dois pedidos ao mesmo tempo com o mesmo código: só um pareia", { timeout: 60_000 }, async () => {
    for (let rodada = 0; rodada < 5; rodada++) {
      const g = await cadastrarTotem(app, administrador, { nome: nome("Corrida") });
      const r = await Promise.allSettled([parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() }), parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() })]);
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
    await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await tentativas(desde)).map((t) => t.resultado)).toEqual(["vencido"]);
    expect((await sql<{ encerramento: string }>`SELECT encerramento FROM totem_codigo WHERE totem_id = ${g.totemId}`.execute(db)).rows).toEqual([{ encerramento: "vencido" }]);

    const segundo = await gerarCodigoDoTotem(app, socio, g.totemId);
    const terceiro = await gerarCodigoDoTotem(app, socio, g.totemId);
    await expect(parearTotem(totemDb, { codigo: segundo.codigo }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    const p = await parearTotem(totemDb, { codigo: terceiro.codigo }, { ip: ip() });
    expect(p.totem.id).toBe(g.totemId);
    expect((await tentativas(desde)).map((t) => t.resultado)).toEqual(["vencido", "substituido", "pareou"]);
    expect(
      (await sql<{ encerramento: string }>`SELECT encerramento FROM totem_codigo WHERE totem_id = ${g.totemId} ORDER BY id`.execute(db)).rows.map((x) => x.encerramento),
    ).toEqual(["vencido", "substituido", "usado"]);
    expect((await auditoria("totens.gerenciar", g.totemId)).map((a) => a.detalhes.operacao)).toEqual(["cadastrar", "gerar_codigo", "gerar_codigo", "codigo_substituido", "gerar_codigo"]);
  });

  it("a hora do código é sempre a do banco: a gestão não grava a hora nem o prazo, e um código 'do futuro' vira código de agora", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Hora") });
    const h = (await sql<{ criado_em: Date; expira_em: Date }>`SELECT criado_em, expira_em FROM totem_codigo WHERE totem_id = ${g.totemId}`.execute(db)).rows[0]!;
    expect(h.expira_em.getTime() - h.criado_em.getTime()).toBe(10 * 60_000);
    await sql`UPDATE totem_codigo SET encerrado_em = now(), encerramento = 'substituido' WHERE totem_id = ${g.totemId} AND encerrado_em IS NULL`.execute(db);
    const sal = Buffer.alloc(16, 1);
    const resumo = Buffer.alloc(32, 2);
    // Pelo papel da gestão: nem a hora nem o prazo (permissão de coluna).
    await expect(
      sql`INSERT INTO totem_codigo (totem_id, sal, resumo, criado_por, criado_em, expira_em) VALUES (${g.totemId}, ${sal}, ${resumo}, ${socio.usuarioId}, now() + interval '30 days', now() + interval '30 days 10 minutes')`.execute(app),
    ).rejects.toThrow(negado);
    // Mesmo quem pode gravar a hora (o dono das tabelas) não consegue: o gatilho põe a hora de agora e 10 minutos.
    const r = (
      await sql<{ criado_em: Date; expira_em: Date; agora: Date }>`
        INSERT INTO totem_codigo (totem_id, sal, resumo, criado_por, criado_em, expira_em)
        VALUES (${g.totemId}, ${sal}, ${resumo}, ${socio.usuarioId}, now() + interval '30 days', now() + interval '30 days 10 minutes')
        RETURNING criado_em, expira_em, clock_timestamp() AS agora`.execute(db)
    ).rows[0]!;
    expect(r.criado_em.getTime()).toBeLessThanOrEqual(r.agora.getTime());
    expect(r.agora.getTime() - r.criado_em.getTime()).toBeLessThan(60_000);
    expect(r.expira_em.getTime() - r.criado_em.getTime()).toBe(10 * 60_000);
  });

  it("revogar: o token deixa de valer na hora, o código aberto acaba, e revogado não volta", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Revogar") });
    const p = await parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() });
    expect(await exigirTotem(totemDb, p.token)).toEqual(p.totem);
    const r = await revogarTotem(app, administrador, g.totemId);
    expect(r.id).toBe(g.totemId);
    await expect(exigirTotem(totemDb, p.token, { ip: "203.0.113.9" })).rejects.toThrow(/não está pareado como totem/);
    // A recusa fica na auditoria com o autor técnico do totem.
    const recusas = (
      await sql<{ usuario_id: number | null; detalhes: { motivo: string }; ip: string }>`SELECT usuario_id, detalhes, ip FROM auditoria WHERE acao = 'totem.acesso' AND resultado = 'recusado' ORDER BY id DESC LIMIT 1`.execute(db)
    ).rows;
    expect(recusas).toEqual([{ usuario_id: await idDoTecnico(), detalhes: { motivo: "token_invalido" }, ip: "203.0.113.9" }]);
    expect((await listarTotens(app, socio)).find((t) => t.id === g.totemId)).toMatchObject({ situacao: "revogado", revogadoPor: administrador.nome });
    await expect(revogarTotem(app, socio, g.totemId)).rejects.toThrow(/não encontrado ou já revogado/);
    await expect(gerarCodigoDoTotem(app, socio, g.totemId)).rejects.toThrow(/foi revogado/);
    expect((await auditoria("totens.gerenciar", g.totemId)).at(-1)).toMatchObject({ usuario_id: administrador.usuarioId, resultado: "permitido", detalhes: { operacao: "revogar", estavaPareado: true } });

    // Um totem revogado antes de parear: o código aberto acaba ("revogado") e não serve mais.
    const h = await cadastrarTotem(app, socio, { nome: nome("Revogar antes") });
    await revogarTotem(app, socio, h.totemId);
    expect((await sql<{ encerramento: string }>`SELECT encerramento FROM totem_codigo WHERE totem_id = ${h.totemId}`.execute(db)).rows).toEqual([{ encerramento: "revogado" }]);
    const desde = await ultimaTentativa();
    await expect(parearTotem(totemDb, { codigo: h.codigo }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await tentativas(desde)).map((t) => t.resultado)).toEqual(["revogado"]);
    const outro = await cadastrarTotem(app, socio, { nome: h.nome });
    expect(outro.totemId).not.toBe(h.totemId);
  });

  it("revogado entre as duas etapas do pareamento: a segunda etapa não devolve totem (sem erro do servidor)", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("No meio") });
    const resumo = hashToken(randomUUID());
    const id = (await sql<{ id: string }>`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo}, ${resumoDaOrigemDoTotem(ip())}) AS id`.execute(totemDb)).rows[0]!.id;
    await revogarTotem(app, socio, g.totemId);
    expect((await sql`SELECT * FROM totem_pareamento_usar(${id}, ${resumo})`.execute(totemDb)).rows).toEqual([]);
    expect((await sql<{ resultado: string }>`SELECT resultado FROM totem_tentativa WHERE id = ${id}`.execute(db)).rows[0]!.resultado).toBe("revogado");
  });

  it("token de outra unidade, inventado ou vazio é recusado e registrado", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Unidade") });
    const p = await parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() });
    await expect(exigirTotem(totemDb, p.token, { unidadeId: unidadeId + 100000 })).rejects.toThrow(/outra unidade/);
    expect((await auditoria("totem.acesso", g.totemId)).map((a) => [a.usuario_id, a.resultado, a.detalhes.motivo])).toEqual([[await idDoTecnico(), "recusado", "outra_unidade"]]);
    for (const t of [undefined, "", "inventado-" + randomUUID(), "x".repeat(500), 42]) await expect(exigirTotem(totemDb, t)).rejects.toThrow(/não está pareado como totem/);
  });

  it("nome repetido entre os que valem e dados inválidos são recusados", async () => {
    const nomeFixo = nome("Repetido");
    await cadastrarTotem(app, socio, { nome: nomeFixo });
    await expect(cadastrarTotem(app, socio, { nome: nomeFixo.toUpperCase() })).rejects.toThrow(/Já existe um totem com esse nome/);
    await expect(cadastrarTotem(app, socio, { nome: "x" })).rejects.toThrow(/pelo menos 2/);
    await expect(cadastrarTotem(app, socio, { nome: "Totem", extra: 1 })).rejects.toThrow(/inválidos/);
    await expect(parearTotem(totemDb, { codigo: "123" }, { ip: ip() })).rejects.toThrow(/10 letras e números/);
    await expect(parearTotem(totemDb, { codigo: "ABCDE-FGHJK", outro: 1 }, { ip: ip() })).rejects.toThrow(/10 letras e números/);
  });
});

describe("permissão: só sócios, administrador e programador (H35), e só na própria unidade", () => {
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
    await expect(listarTotens(app, { ...socio, estacaoId: 1 })).rejects.toThrow(/não no tablet da cozinha/);
    for (const cargo of ["dono", "programador"]) {
      const a = await atorDoCargo(db, cargo);
      expect((await listarTotens(app, a)).some((t) => t.id === g.totemId)).toBe(true);
    }
  });

  it("o administrador de OUTRA unidade não vê, não gera código e não revoga o totem desta (não encontrado)", async () => {
    const empresa = (await sql<{ empresa_id: number }>`SELECT empresa_id FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.empresa_id;
    const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) VALUES (${empresa}, ${`Filial dos totens ${s}`}) RETURNING id`.execute(db)).rows[0]!.id;
    const login = `adm.filial.${s}`;
    const u = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES (${`Administrador da filial ${s}`}, ${login}, ${await hashSenha(SENHA_DE_TESTE)}) RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${u}, 'administrador', ${outra})`.execute(db);
    const daFilial = await atorDoCargo(db, "administrador", login);
    expect(daFilial.unidadeId).toBe(outra);

    const aguardando = await cadastrarTotem(app, socio, { nome: nome("Da matriz") });
    const pareado = await cadastrarTotem(app, socio, { nome: nome("Da matriz pareado") });
    await parearTotem(totemDb, { codigo: pareado.codigo }, { ip: ip() });
    const dela = await listarTotens(app, daFilial);
    expect(dela.some((t) => t.id === aguardando.totemId || t.id === pareado.totemId)).toBe(false);
    await expect(gerarCodigoDoTotem(app, daFilial, aguardando.totemId)).rejects.toThrow(/Totem não encontrado/);
    await expect(revogarTotem(app, daFilial, pareado.totemId)).rejects.toThrow(/não encontrado ou já revogado/);
    // Nada mudou nos totens desta unidade.
    expect((await listarTotens(app, socio)).filter((t) => t.id === aguardando.totemId || t.id === pareado.totemId).map((t) => t.situacao).sort()).toEqual(["aguardando", "pareado"]);
    // O totem que ela cadastra é da unidade dela, e o sócio desta não o vê.
    const daOutra = await cadastrarTotem(app, daFilial, { nome: nome("Da filial") });
    expect((await listarTotens(app, socio)).some((t) => t.id === daOutra.totemId)).toBe(false);
  });
});

describe("limites do pareamento (H37)", () => {
  it("por IP: 10 a cada 10 minutos; a 11ª é bloqueada, e outro IP continua pareando", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Por IP") });
    const desde = await ultimaTentativa();
    const mesmo = ip();
    for (let i = 0; i < LIMITE_DO_PAREAMENTO.porIp; i++)
      await expect(parearTotem(totemDb, { codigo: sortearCodigoDoTotem() }, { ip: mesmo })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: mesmo })).rejects.toThrow(PAREAMENTO_BLOQUEADO);
    await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: mesmo })).rejects.toThrow(PAREAMENTO_BLOQUEADO);
    const t = await tentativas(desde);
    expect(t.filter((x) => x.resultado === "errado")).toHaveLength(LIMITE_DO_PAREAMENTO.porIp);
    // Bloqueada: uma linha só por IP na janela.
    expect(t.filter((x) => x.resultado === "bloqueado")).toHaveLength(1);
    // As que não bateram com código nenhum têm o autor técnico do totem na auditoria.
    const tecnico = await idDoTecnico();
    const r = (await sql<{ usuario_id: number }>`SELECT usuario_id FROM auditoria WHERE acao = 'totem.parear' AND (detalhes->>'tentativa')::bigint > ${desde}`.execute(db)).rows;
    expect(r.map((x) => x.usuario_id)).toEqual(Array(LIMITE_DO_PAREAMENTO.porIp).fill(tecnico));
    expect((await parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() })).totem.id).toBe(g.totemId);
  });

  it("sem IP: recusado (origem desconhecida), no domínio e no banco", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Sem IP") });
    const desde = await ultimaTentativa();
    for (const semIp of [null, "", "  "]) await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: semIp })).rejects.toThrow(ORIGEM_DESCONHECIDA);
    await expect(sql`SELECT totem_pareamento_tentar(${g.codigo}, ${hashToken("x")}, NULL)`.execute(totemDb)).rejects.toThrow(/Origem desconhecida/);
    await expect(sql`SELECT totem_pareamento_tentar(${g.codigo}, ${hashToken("x")}, '1.2.3.4')`.execute(totemDb)).rejects.toThrow(/Origem desconhecida/);
    expect(await tentativas(desde)).toEqual([]);
  });

  it("muitos erros (20 em 15 minutos, de IPs diferentes) avisam quem gerencia, uma vez por hora, e NÃO bloqueiam o pareamento", { timeout: 60_000 }, async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Aviso") });
    // Um aviso por unidade com totem (a outra unidade de um teste anterior pode ter totem também).
    const unidades = (await sql<{ n: number }>`SELECT count(DISTINCT unidade_id)::int AS n FROM totem WHERE revogado_em IS NULL`.execute(db)).rows[0]!.n;
    const antes = await avisosDeErros();
    const daqui = (lista: { unidade_id: number }[]) => lista.filter((a) => a.unidade_id === unidadeId).length;
    for (let i = 0; i < LIMITE_DO_PAREAMENTO.avisoErros + 5; i++)
      await expect(parearTotem(totemDb, { codigo: sortearCodigoDoTotem() }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    const avisos = await avisosDeErros();
    expect(avisos.length - antes.length).toBe(unidades);
    expect(daqui(avisos) - daqui(antes)).toBe(1);
    expect(avisos.filter((a) => a.unidade_id === unidadeId).at(-1)).toEqual({ unidade_id: unidadeId, para_cargos: ["dono", "administrador", "gerente_geral", "programador"], prioridade: "urgente" });
    // O código certo continua servindo.
    expect((await parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() })).totem.id).toBe(g.totemId);
    // Mais erros dentro da hora: nenhum aviso a mais.
    for (let i = 0; i < 3; i++) await expect(parearTotem(totemDb, { codigo: sortearCodigoDoTotem() }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await avisosDeErros()).length - antes.length).toBe(unidades);
  });

  it("teto contra encher a tabela: 500 tentativas em 15 minutos, somando todas, bloqueiam até a janela passar", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Teto") });
    // 500 tentativas já gravadas, cada uma de um IP (direto no banco de teste, como se viessem de muitos lugares).
    await sql`INSERT INTO totem_tentativa (origem_resumo, token_resumo)
      SELECT encode(sha256(convert_to('teto-' || ${s} || '-' || i, 'UTF8')), 'hex'), encode(sha256(convert_to('token-' || ${s} || '-' || i, 'UTF8')), 'hex')
      FROM generate_series(1, ${LIMITE_DO_PAREAMENTO.teto}::int) i`.execute(db);
    await expect(parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() })).rejects.toThrow(PAREAMENTO_BLOQUEADO);
    await zerarJanelaDoTotem(db);
    expect((await parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() })).totem.id).toBe(g.totemId);
  });
});

describe("limite de códigos gerados por pessoa (H37, revisão do PR 439, B1)", () => {
  it("cada pessoa gera no máximo 20 códigos por hora: o 21º é recusado, nada é gravado nele, e a outra pessoa continua", async () => {
    // Uma pessoa só deste teste (administrador novo, criado pelo sócio investidor): não gasta o limite de quem os outros
    // testes usam, e os outros não gastam o dela.
    const dono = await atorDoCargo(db, "dono");
    const login = `adm.limite.${s}`;
    await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Administrador limite ${s}`, login, senha: SENHA_DE_TESTE, cargo: "administrador", unidadeId });
    const so = await atorDoCargo(db, "administrador", login);
    expect(CODIGOS_DO_TOTEM_POR_HORA).toBe(20);
    // A contagem é por hora cheia do relógio do banco: a rajada inteira na mesma hora (senão o 21º passaria).
    await naMesmaJanela(db, ["hora"], async () => {
      await zerarJanelaDoTotem(db);
      const g = await cadastrarTotem(app, so, { nome: nome("Limite") }); // o 1º código
      for (let i = 2; i <= CODIGOS_DO_TOTEM_POR_HORA; i++) await gerarCodigoDoTotem(app, so, g.totemId);
      const antes = Number((await sql<{ n: string }>`SELECT count(*) AS n FROM totem_codigo WHERE totem_id = ${g.totemId}`.execute(db)).rows[0]!.n);
      expect(antes).toBe(CODIGOS_DO_TOTEM_POR_HORA);
      await expect(gerarCodigoDoTotem(app, so, g.totemId)).rejects.toThrow(/Muitos códigos de totem nesta hora/);
      await expect(cadastrarTotem(app, so, { nome: nome("Limite 2") })).rejects.toThrow(/Muitos códigos de totem nesta hora/);
      const depois = Number((await sql<{ n: string }>`SELECT count(*) AS n FROM totem_codigo WHERE totem_id = ${g.totemId}`.execute(db)).rows[0]!.n);
      expect(depois).toBe(antes);
      // A outra pessoa não é afetada.
      await expect(gerarCodigoDoTotem(app, socio, (await cadastrarTotem(app, socio, { nome: nome("Outra pessoa") })).totemId)).resolves.toBeTruthy();
    });
  });
});

describe("as duas etapas no banco e as travas", () => {
  it("desfazer a transação não apaga tentativa que valha; a segunda etapa só aceita tentativa já gravada de vez e do mesmo aparelho", async () => {
    const g = await cadastrarTotem(app, socio, { nome: nome("Etapas") });
    const resumo = hashToken(randomUUID());
    const origem = resumoDaOrigemDoTotem(ip());
    // Tentar e usar na MESMA transação: a segunda etapa diz não, e o código continua aberto.
    const mesma = await totemDb.transaction().execute(async (trx) => {
      const id = (await sql<{ id: string }>`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo}, ${origem}) AS id`.execute(trx)).rows[0]!.id;
      return (await sql`SELECT * FROM totem_pareamento_usar(${id}, ${resumo})`.execute(trx)).rows;
    });
    expect(mesma).toEqual([]);
    await expect(
      totemDb.transaction().execute(async (trx) => {
        await sql`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo}, ${origem})`.execute(trx);
        await sql`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo}, ${origem})`.execute(trx);
      }),
    ).rejects.toThrow(/Uma tentativa de pareamento por transação/);
    await expect(
      totemDb.transaction().setIsolationLevel("repeatable read").execute(async (trx) => {
        await sql`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo}, ${origem})`.execute(trx);
      }),
    ).rejects.toThrow(/READ COMMITTED/);
    const id = (await sql<{ id: string }>`SELECT totem_pareamento_tentar(${g.codigo}, ${resumo}, ${origem}) AS id`.execute(totemDb)).rows[0]!.id;
    // Outro aparelho (outro token) com o número desta tentativa: nada acontece, e ela continua esperando o dono.
    expect((await sql`SELECT * FROM totem_pareamento_usar(${id}, ${hashToken("intruso")})`.execute(totemDb)).rows).toEqual([]);
    expect((await sql<{ resultado: string }>`SELECT resultado FROM totem_tentativa WHERE id = ${id}`.execute(db)).rows[0]!.resultado).toBe("pendente");
    expect((await sql<{ id: number }>`SELECT id FROM totem_pareamento_usar(${id}, ${resumo})`.execute(totemDb)).rows).toEqual([{ id: g.totemId }]);
    expect((await sql`SELECT * FROM totem_pareamento_usar(${id}, ${resumo})`.execute(totemDb)).rows).toEqual([]);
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
    const p = await parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() });
    await expect(sql`UPDATE totem SET token_resumo = ${hashToken("outro")} WHERE id = ${g.totemId}`.execute(db)).rejects.toThrow(/pareado uma vez só/);
    await revogarTotem(app, socio, g.totemId);
    await expect(sql`UPDATE totem SET revogado_em = now() WHERE id = ${g.totemId}`.execute(db)).rejects.toThrow(/revogado não muda mais/);
    expect(p.totem.id).toBe(g.totemId);
  });
});

describe("papel do totem (erp_totem): só o mínimo", () => {
  it("não lê, não grava e não apaga as tabelas do aparelho nem as da gestão; o pedido do totem (PR T2a) tem o teste dele", async () => {
    // O cardápio, o pedido e a cobrança do totem entraram no PR T2a (migração 0120; totem-pedido.teste.ts). O cadastro dos
    // totens, os códigos, as tentativas, as sessões, a auditoria e os avisos continuam fechados.
    for (const t of ["totem", "totem_codigo", "totem_tentativa", "sessao", "auditoria", "aviso", "estacao", "fin_lancamento", "limite_tentativa"])
      await expect(sql.raw(`SELECT 1 FROM ${t} LIMIT 1`).execute(totemDb), t).rejects.toThrow(negado);
    await expect(sql`UPDATE totem SET revogado_em = now()`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO totem (unidade_id, nome, criado_por) VALUES (${unidadeId}, 'Invasor', 1)`.execute(totemDb)).rejects.toThrow(negado);
    // Nem a auditoria direto (com qualquer autor), nem o contador de tentativas da gestão (o "entrar:" do login).
    await expect(sql`INSERT INTO auditoria (usuario_id, acao, resultado) VALUES (${socio.usuarioId}, 'falso', 'permitido')`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM limite_tentativa WHERE chave LIKE 'entrar:%'`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO limite_tentativa (chave, janela, contagem) VALUES ('entrar:x', now(), 1)`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT loja_codigo_tentar(1, 'ABCDEFGHJK')`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT login, senha_hash FROM usuario LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`CREATE TEMP TABLE x (a int)`.execute(totemDb)).rejects.toThrow(negado);
    // A recusa de acesso: só pela função, sempre com o autor técnico, só os motivos conhecidos e só totem que existe.
    await expect(sql`SELECT totem_acesso_recusado('qualquer', NULL, NULL)`.execute(totemDb)).rejects.toThrow(/Motivo de recusa/);
    await expect(sql`SELECT totem_acesso_recusado('sem_token', 999999999, NULL)`.execute(totemDb)).rejects.toThrow(/Totem desconhecido/);
    await sql`SELECT totem_acesso_recusado('sem_token', NULL, '203.0.113.50')`.execute(totemDb);
    expect(
      (await sql<{ usuario_id: number }>`SELECT usuario_id FROM auditoria WHERE acao = 'totem.acesso' AND ip = '203.0.113.50' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.usuario_id,
    ).toBe(await idDoTecnico());
    // A gestão (erp_app) não chama as funções do aparelho nem lê o resumo do token ou do código.
    await expect(sql`SELECT totem_pareamento_tentar('ABCDEFGHJK', ${hashToken("x")}, ${hashToken("y")})`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT id FROM totem_do_token(${hashToken("x")})`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT totem_acesso_recusado('sem_token', NULL, NULL)`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT token_resumo FROM totem LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT resumo FROM totem_codigo LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT 1 FROM totem_tentativa LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`UPDATE totem SET token_resumo = NULL WHERE false`.execute(app)).rejects.toThrow(negado);
  });
});
