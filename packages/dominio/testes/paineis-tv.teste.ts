/**
 * A porta da TV de retirada (decisão 0077; migração 0157), contra o PostgreSQL de verdade e com os papéis de verdade: a gestão
 * como `erp_app` e a TV como `erp_totem` (o app da TV é o do totem). Cobre: o pareamento uma vez só (o mesmo código de novo e
 * cinco TVs ao mesmo tempo com o mesmo código: só uma pareia), quem pode (cada cargo da matriz), a TV revogada (também no meio
 * do caminho), a TV de outra unidade, o token do totem que não abre a TV e o da TV que não abre o totem, os limites do
 * pareamento, as permissões dos papéis e a forma da função `painel_fila` (só sete colunas: as cinco da senha e, desde a 0162, a
 * mesa e o número gravado dela). O conteúdo da fila (quem entra,
 * quem sai, a ordem) está em painel-fila.teste.ts. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  cadastrarTotem,
  cadastrarTv,
  CARGOS,
  CODIGO_DO_TOTEM_NAO_SERVIU,
  CODIGOS_DA_TV_POR_HORA,
  exigirTotem,
  exigirTv,
  filaDaTv,
  filaDaTvConferida,
  gerarCodigoDaTv,
  hashSenha,
  LIMITE_DO_PAREAMENTO,
  listarTvs,
  ORIGEM_DESCONHECIDA,
  PAREAMENTO_BLOQUEADO,
  parearTotem,
  parearTv,
  pode,
  resumoDaOrigemDaTv,
  revogarTv,
  SENHA_DE_TESTE,
  sortearCodigoDoTotem,
  TV_NAO_PAREADA,
  zerarRecusasDaTv,
  type Ator,
} from "../src/index";
import { hashToken } from "../src/sessao";
import { atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let totemDb: Banco;
let socio: Ator;
let unidadeId: number;
const s = randomUUID().slice(0, 6);
let n = 0;
const nome = (b = "TV") => `${b} ${s} ${++n}`;
const negado = /permission denied|permissão negada/;
let ips = 0;
const ip = () => `10.77.${(ips >> 8) & 255}.${ips++ & 255}`;

function bancoDoPapel(papel: "erp_app"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}

const auditoria = async (acao: string, alvoId: number | string | null) =>
  (
    await sql<{ usuario_id: number | null; resultado: string; detalhes: Record<string, unknown> }>`
      SELECT usuario_id, resultado, detalhes FROM auditoria WHERE acao = ${acao} AND alvo_id IS NOT DISTINCT FROM ${alvoId === null ? null : String(alvoId)} ORDER BY id`.execute(db)
  ).rows;
const idDoTecnico = async () => (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.totem'`.execute(db)).rows[0]!.id;
const ultimaTentativa = async () => Number((await sql<{ m: string | null }>`SELECT max(id) AS m FROM painel_tv_tentativa`.execute(db)).rows[0]!.m ?? 0);
const tentativas = async (desde: number) => (await sql<{ resultado: string }>`SELECT resultado FROM painel_tv_tentativa WHERE id > ${desde} ORDER BY id`.execute(db)).rows.map((t) => t.resultado);

/** Os limites do pareamento das TVs recomeçam (como zerarJanelaDoTotem): as tentativas passam para antes das janelas. */
async function zerarJanelaDaTv() {
  if (!/_teste(\?|$)/.test(urlDoBancoDeTeste())) throw new Error("Só no banco de teste.");
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE painel_tv_tentativa SET criada_em = criada_em - interval '16 minutes' WHERE criada_em > now() - interval '16 minutes'`.execute(trx);
    await sql`UPDATE aviso SET criado_em = criado_em - interval '61 minutes' WHERE tipo = 'painel.pareamento_erros' AND criado_em > now() - interval '61 minutes'`.execute(trx);
    await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'painel_codigo:gerar:%'`.execute(trx);
  });
}

/** Cadastra pela gestão e pareia pela função do aparelho (papel do totem). */
async function tvPareada(quem: Ator = socio) {
  const g = await cadastrarTv(app, quem, { nome: nome() });
  const p = await parearTv(totemDb, { codigo: g.codigo }, { ip: ip() });
  return { ...g, token: p.token, tv: p.tv };
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoPapel("erp_app");
  totemDb = await bancoDoTotem(db);
  socio = await atorDoCargo(db, "gerente_geral");
  unidadeId = socio.unidadeId!;
});

afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'painel_codigo:gerar:%'`.execute(db);
  await app?.destroy();
  await totemDb?.destroy();
  await db?.destroy();
});

beforeEach(async () => {
  await zerarJanelaDaTv();
  zerarRecusasDaTv();
});

describe("pareamento da TV (molde do totem)", () => {
  it("o sócio cadastra, a TV pareia uma vez só, o banco guarda só o resumo, e a auditoria tem autor e hora", async () => {
    const g = await cadastrarTv(app, socio, { nome: nome() });
    expect(g.codigo).toMatch(/^[2-9A-HJKMNP-Z]{10}$/);
    expect(new Date(g.expiraEm).getTime() - new Date(g.agora).getTime()).toBe(10 * 60_000);
    expect((await listarTvs(app, socio)).find((t) => t.id === g.tvId)).toMatchObject({ nome: g.nome, situacao: "aguardando", criadoPor: socio.nome, codigoAte: g.expiraEm });

    const desde = await ultimaTentativa();
    const p = await parearTv(totemDb, { codigo: `${g.codigo.slice(0, 5)}-${g.codigo.slice(5)}`.toLowerCase() }, { ip: ip() });
    expect(p.tv).toEqual({ id: g.tvId, nome: g.nome, unidadeId });
    const linha = (await sql<{ token_resumo: string; pareado_por: number }>`SELECT token_resumo, pareado_por FROM painel_tv WHERE id = ${g.tvId}`.execute(db)).rows[0]!;
    expect(linha).toEqual({ token_resumo: hashToken(p.token), pareado_por: socio.usuarioId });
    expect(await exigirTv(totemDb, p.token, { unidadeId })).toEqual(p.tv);
    expect((await listarTvs(app, socio)).find((t) => t.id === g.tvId)).toMatchObject({ situacao: "pareada", pareadoPor: socio.nome, codigoAte: null });

    // Idempotência: o mesmo código de novo é recusado com a mesma mensagem, e a TV continua com o primeiro token.
    await expect(parearTv(totemDb, { codigo: g.codigo }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect(await tentativas(desde)).toEqual(["pareou", "usado"]);
    expect(await exigirTv(totemDb, p.token)).toEqual(p.tv);
    await expect(gerarCodigoDaTv(app, socio, g.tvId)).rejects.toThrow(/já está pareada/);
    expect((await auditoria("tvs.gerenciar", g.tvId)).map((a) => [a.usuario_id, a.detalhes.operacao])).toEqual([
      [socio.usuarioId, "cadastrar"],
      [socio.usuarioId, "gerar_codigo"],
    ]);
    expect((await auditoria("painel.parear", g.tvId)).map((a) => [a.usuario_id, a.resultado, a.detalhes.resultado])).toEqual([
      [socio.usuarioId, "permitido", "pareou"],
      [socio.usuarioId, "falhou", "usado"],
    ]);
  });

  it("cinco TVs com o mesmo código ao mesmo tempo: só uma pareia; as outras recebem a mesma recusa", async () => {
    const g = await cadastrarTv(app, socio, { nome: nome() });
    const r = await Promise.allSettled(Array.from({ length: 5 }, () => parearTv(totemDb, { codigo: g.codigo }, { ip: ip() })));
    const certas = r.filter((x) => x.status === "fulfilled");
    expect(certas).toHaveLength(1);
    for (const x of r.filter((y) => y.status === "rejected")) expect(String((x as PromiseRejectedResult).reason)).toContain(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM painel_tv WHERE id = ${g.tvId} AND token_resumo IS NOT NULL`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("gerar outro código encerra o anterior; o código vencido não pareia; dados inválidos e sem IP são recusados", async () => {
    const g = await cadastrarTv(app, socio, { nome: nome() });
    const outro = await gerarCodigoDaTv(app, socio, g.tvId);
    await expect(parearTv(totemDb, { codigo: g.codigo }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    // Vencido: o prazo passa (como dono do banco, sem os gatilhos, só no teste).
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE painel_tv_codigo SET criado_em = criado_em - interval '11 minutes', expira_em = expira_em - interval '11 minutes' WHERE tv_id = ${g.tvId} AND encerrado_em IS NULL`.execute(trx);
    });
    await expect(parearTv(totemDb, { codigo: outro.codigo }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await sql<{ encerramento: string }>`SELECT encerramento FROM painel_tv_codigo WHERE tv_id = ${g.tvId} ORDER BY id`.execute(db)).rows.map((x) => x.encerramento)).toEqual(["substituido", "vencido"]);
    await expect(parearTv(totemDb, { codigo: "123" }, { ip: ip() })).rejects.toThrow(/10 letras e números/);
    await expect(parearTv(totemDb, { codigo: sortearCodigoDoTotem(), extra: 1 }, { ip: ip() })).rejects.toThrow(/10 letras e números/);
    await expect(parearTv(totemDb, { codigo: sortearCodigoDoTotem() }, { ip: null })).rejects.toThrow(ORIGEM_DESCONHECIDA);
    await expect(cadastrarTv(app, socio, { nome: "x" })).rejects.toThrow(/pelo menos 2/);
    await expect(cadastrarTv(app, socio, { nome: g.nome.toUpperCase() })).rejects.toThrow(/Já existe uma TV com esse nome/);
  });

  it("limite do pareamento: 10 por IP a cada 10 minutos; depois, bloqueado (uma linha só); outro IP continua", async () => {
    const g = await cadastrarTv(app, socio, { nome: nome() });
    const desde = await ultimaTentativa();
    const mesmo = ip();
    for (let i = 0; i < LIMITE_DO_PAREAMENTO.porIp; i++) await expect(parearTv(totemDb, { codigo: sortearCodigoDoTotem() }, { ip: mesmo })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    await expect(parearTv(totemDb, { codigo: g.codigo }, { ip: mesmo })).rejects.toThrow(PAREAMENTO_BLOQUEADO);
    await expect(parearTv(totemDb, { codigo: g.codigo }, { ip: mesmo })).rejects.toThrow(PAREAMENTO_BLOQUEADO);
    const t = await tentativas(desde);
    expect(t.filter((x) => x === "errado")).toHaveLength(LIMITE_DO_PAREAMENTO.porIp);
    expect(t.filter((x) => x === "bloqueado")).toHaveLength(1);
    // As que não bateram com código nenhum ficam com o autor técnico do totem.
    const tecnico = await idDoTecnico();
    const r = (await sql<{ usuario_id: number }>`SELECT usuario_id FROM auditoria WHERE acao = 'painel.parear' AND (detalhes->>'tentativa')::bigint > ${desde}`.execute(db)).rows;
    expect(r.length).toBe(LIMITE_DO_PAREAMENTO.porIp);
    expect(r.every((x) => x.usuario_id === tecnico)).toBe(true);
    expect((await parearTv(totemDb, { codigo: g.codigo }, { ip: ip() })).tv.id).toBe(g.tvId);
  });

  it("códigos por pessoa: no máximo 20 por hora", async () => {
    const g = await cadastrarTv(app, socio, { nome: nome() });
    for (let i = 1; i < CODIGOS_DA_TV_POR_HORA; i++) await gerarCodigoDaTv(app, socio, g.tvId);
    await expect(gerarCodigoDaTv(app, socio, g.tvId)).rejects.toThrow(/Muitos códigos de TV/);
  });

  it("a segunda etapa só serve ao aparelho que começou a tentativa (o mesmo resumo do token)", async () => {
    const g = await cadastrarTv(app, socio, { nome: nome() });
    const resumo = hashToken(randomUUID());
    const id = (await sql<{ id: string }>`SELECT painel_pareamento_tentar(${g.codigo}, ${resumo}, ${resumoDaOrigemDaTv(ip())}) AS id`.execute(totemDb)).rows[0]!.id;
    expect((await sql`SELECT * FROM painel_pareamento_usar(${id}, ${hashToken(randomUUID())})`.execute(totemDb)).rows).toEqual([]);
    expect((await sql`SELECT * FROM painel_pareamento_usar(${id}, ${resumo})`.execute(totemDb)).rows).toEqual([{ id: g.tvId, unidade_id: unidadeId, nome: g.nome }]);
  });
});

describe("quem pode: tvs.gerenciar (sócios, administrador e programador; H1 da 0077)", () => {
  it("cada cargo: quem tem a ação cadastra e lista; quem não tem é recusado e fica na auditoria", { timeout: 60_000 }, async () => {
    const g = await cadastrarTv(app, socio, { nome: nome() });
    const podem: string[] = [];
    for (const cargo of CARGOS) {
      const a = await atorDoCargo(db, cargo);
      if (pode(cargo, "tvs.gerenciar")) {
        podem.push(cargo);
        expect((await listarTvs(app, a)).some((t) => t.id === g.tvId), cargo).toBe(true);
        await zerarJanelaDaTv();
        await cadastrarTv(app, a, { nome: nome(`TV ${cargo}`) });
      } else {
        await expect(cadastrarTv(app, a, { nome: nome("Negada") }), cargo).rejects.toThrow(/não permite/);
        await expect(listarTvs(app, a), cargo).rejects.toThrow(/não permite/);
        await expect(gerarCodigoDaTv(app, a, g.tvId), cargo).rejects.toThrow(/não permite/);
        await expect(revogarTv(app, a, g.tvId), cargo).rejects.toThrow(/não permite/);
        const r = await auditoria("tvs.gerenciar", g.tvId);
        expect(r.filter((x) => x.usuario_id === a.usuarioId).map((x) => [x.resultado, x.detalhes.motivo]), cargo).toEqual([
          ["recusado", "cargo"],
          ["recusado", "cargo"],
        ]);
      }
    }
    expect(podem.sort()).toEqual(["administrador", "dono", "gerente_geral", "programador"]);
    await expect(cadastrarTv(app, null, { nome: nome() })).rejects.toThrow(/Entre com seu usuário/);
    await expect(listarTvs(app, { ...socio, estacaoId: 1 })).rejects.toThrow(/não no tablet da cozinha/);
    // A TV continua aguardando: ninguém sem a ação mudou nada.
    expect((await listarTvs(app, socio)).find((t) => t.id === g.tvId)!.situacao).toBe("aguardando");
  });

  it("o administrador de OUTRA unidade não vê, não gera código e não revoga a TV desta; a TV dela não serve aqui", async () => {
    const empresa = (await sql<{ empresa_id: number }>`SELECT empresa_id FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.empresa_id;
    const outra = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) VALUES (${empresa}, ${`Filial das TVs ${s}`}) RETURNING id`.execute(db)).rows[0]!.id;
    const login = `adm.tv.${s}`;
    const u = (await sql<{ id: number }>`INSERT INTO usuario (nome, login, senha_hash) VALUES (${`Administrador das TVs ${s}`}, ${login}, ${await hashSenha(SENHA_DE_TESTE)}) RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${u}, 'administrador', ${outra})`.execute(db);
    const daFilial = await atorDoCargo(db, "administrador", login);
    expect(daFilial.unidadeId).toBe(outra);

    const aqui = await tvPareada();
    expect((await listarTvs(app, daFilial)).some((t) => t.id === aqui.tvId)).toBe(false);
    await expect(gerarCodigoDaTv(app, daFilial, aqui.tvId)).rejects.toThrow(/TV não encontrada/);
    await expect(revogarTv(app, daFilial, aqui.tvId)).rejects.toThrow(/não encontrada ou já revogada/);
    expect(await exigirTv(totemDb, aqui.token)).toEqual(aqui.tv);

    // A TV da filial, no servidor desta unidade (ERP_TOTEM_UNIDADE): recusada e registrada, sem ler a fila.
    const dela = await tvPareada(daFilial);
    expect(dela.tv.unidadeId).toBe(outra);
    await expect(filaDaTv(totemDb, dela.token, { unidadeId })).rejects.toThrow(/outra unidade/);
    expect((await auditoria("painel.acesso", dela.tvId)).map((a) => [a.usuario_id, a.resultado, a.detalhes.motivo])).toEqual([[await idDoTecnico(), "recusado", "outra_unidade"]]);
    // E a fila de cada TV é a da unidade dela (a filial não tem senha nenhuma hoje).
    expect((await filaDaTv(totemDb, dela.token)).preparando).toEqual([]);
  });
});

describe("TV revogada, token inventado e o token do totem", () => {
  it("revogada: perde o acesso na hora (exigir e fila), não volta, e o código aberto acaba", async () => {
    const t = await tvPareada();
    expect(await filaDaTv(totemDb, t.token)).toMatchObject({ preparando: expect.any(Array), prontos: expect.any(Array) });
    const r = await revogarTv(app, socio, t.tvId);
    expect(r.id).toBe(t.tvId);
    await expect(exigirTv(totemDb, t.token)).rejects.toThrow(TV_NAO_PAREADA);
    await expect(filaDaTv(totemDb, t.token)).rejects.toThrow(TV_NAO_PAREADA);
    await expect(revogarTv(app, socio, t.tvId)).rejects.toThrow(/já revogada/);
    await expect(gerarCodigoDaTv(app, socio, t.tvId)).rejects.toThrow(/não encontrada|revogada/);
    expect((await listarTvs(app, socio)).find((x) => x.id === t.tvId)).toMatchObject({ situacao: "revogada", revogadoPor: socio.nome });
    // O banco não deixa "desrevogar" nem apagar, nem como dono.
    await expect(sql`UPDATE painel_tv SET revogado_em = NULL, revogado_por = NULL WHERE id = ${t.tvId}`.execute(db)).rejects.toThrow(/revogada não muda/);
    await expect(sql`DELETE FROM painel_tv WHERE id = ${t.tvId}`.execute(db)).rejects.toThrow(/só de inserção/);

    // A TV aguardando, revogada: o código aberto acaba como "revogado".
    const g = await cadastrarTv(app, socio, { nome: nome() });
    await revogarTv(app, socio, g.tvId);
    await expect(parearTv(totemDb, { codigo: g.codigo }, { ip: ip() })).rejects.toThrow(CODIGO_DO_TOTEM_NAO_SERVIU);
    expect((await sql<{ encerramento: string }>`SELECT encerramento FROM painel_tv_codigo WHERE tv_id = ${g.tvId}`.execute(db)).rows[0]!.encerramento).toBe("revogado");
  });

  it("revogada entre a conferência e a leitura da fila: o banco confere de novo e recusa", async () => {
    const t = await tvPareada();
    const tv = await exigirTv(totemDb, t.token);
    await revogarTv(app, socio, t.tvId);
    await expect(filaDaTvConferida(totemDb, tv, t.token)).rejects.toThrow(TV_NAO_PAREADA);
    // A função, chamada direto com o resumo de token revogado, inventado ou torto: erro de permissão, nada sai.
    for (const resumo of [hashToken(t.token), hashToken(randomUUID()), "torto", null])
      await expect(sql`SELECT * FROM painel_fila(${resumo}::text)`.execute(totemDb)).rejects.toThrow(/TV não pareada ou revogada/);
  });

  it("token vazio, inventado ou enorme: recusado e registrado com o autor técnico do totem (até o teto por janela)", async () => {
    const desde = Number((await sql<{ m: string | null }>`SELECT max(id) AS m FROM auditoria`.execute(db)).rows[0]!.m ?? 0);
    for (const tok of [undefined, "", `inventado-${randomUUID()}`, "x".repeat(500), 42]) await expect(exigirTv(totemDb, tok)).rejects.toThrow(TV_NAO_PAREADA);
    const r = (await sql<{ usuario_id: number; motivo: string }>`SELECT usuario_id, detalhes->>'motivo' AS motivo FROM auditoria WHERE acao = 'painel.acesso' AND id > ${desde} ORDER BY id`.execute(db)).rows;
    const tecnico = await idDoTecnico();
    expect(r.map((x) => [x.usuario_id === tecnico, x.motivo])).toEqual([
      [true, "sem_token"],
      [true, "sem_token"],
      [true, "token_invalido"],
      [true, "token_invalido"],
      [true, "sem_token"],
    ]);
    for (let i = 0; i < 40; i++) await expect(exigirTv(totemDb, `inventado-${i}`)).rejects.toThrow(TV_NAO_PAREADA);
    const depois = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'painel.acesso' AND id > ${desde} AND detalhes->>'motivo' = 'token_invalido'`.execute(db)).rows[0]!.n;
    expect(depois).toBe(20);
  });

  it("o token do totem não abre a TV, e o token da TV não abre o totem", async () => {
    await zerarJanelaDoTotem(db);
    const c = await cadastrarTotem(app, socio, { nome: nome("Totem da TV") });
    const totem = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
    const tv = await tvPareada();
    await expect(exigirTv(totemDb, totem.token)).rejects.toThrow(TV_NAO_PAREADA);
    await expect(filaDaTv(totemDb, totem.token)).rejects.toThrow(TV_NAO_PAREADA);
    await expect(sql`SELECT * FROM painel_fila(${hashToken(totem.token)})`.execute(totemDb)).rejects.toThrow(/TV não pareada/);
    await expect(exigirTotem(totemDb, tv.token)).rejects.toThrow(/não está pareado como totem/);
    expect((await sql`SELECT * FROM totem_do_token(${hashToken(tv.token)})`.execute(totemDb)).rows).toEqual([]);
    await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  });
});

describe("os papéis e a função da fila", () => {
  it("o papel do totem não lê nem grava as tabelas da TV; a gestão não lê sal, resumo, token nem tentativas; o worker, nada", async () => {
    for (const t of ["painel_tv", "painel_tv_codigo", "painel_tv_tentativa"]) {
      await expect(sql.raw(`SELECT 1 FROM ${t} LIMIT 1`).execute(totemDb), t).rejects.toThrow(negado);
      for (const papel of ["erp_worker", "erp_totem", "erp_loja"])
        expect((await sql<{ ok: boolean }>`SELECT has_table_privilege(${papel}, ${t}, 'SELECT') AS ok`.execute(db)).rows[0]!.ok, `${papel} ${t}`).toBe(false);
    }
    await expect(sql`SELECT token_resumo FROM painel_tv LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT sal FROM painel_tv_codigo LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT resumo FROM painel_tv_codigo LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT 1 FROM painel_tv_tentativa LIMIT 1`.execute(app)).rejects.toThrow(negado);
    await expect(sql`UPDATE painel_tv SET pareado_em = now() WHERE false`.execute(app)).rejects.toThrow(negado);
    // As funções da TV: só o papel do totem (a gestão e o worker não executam; ninguém pelo PUBLIC).
    for (const f of ["painel_pareamento_tentar(text, text, text)", "painel_pareamento_usar(bigint, text)", "painel_do_token(text)", "painel_acesso_recusado(text, integer, text)", "painel_fila(text)"]) {
      expect((await sql<{ ok: boolean }>`SELECT has_function_privilege('erp_totem', ${f}, 'EXECUTE') AS ok`.execute(db)).rows[0]!.ok, f).toBe(true);
      for (const papel of ["erp_app", "erp_worker", "erp_loja"])
        expect((await sql<{ ok: boolean }>`SELECT has_function_privilege(${papel}, ${f}, 'EXECUTE') AS ok`.execute(db)).rows[0]!.ok, `${papel} ${f}`).toBe(false);
      expect((await sql<{ ok: boolean }>`SELECT has_function_privilege('public', ${f}, 'EXECUTE') AS ok`.execute(db)).rows[0]!.ok, `public ${f}`).toBe(false);
    }
    // O papel do totem continua sem ler as senhas e os tickets da produção para isso: só pela função.
    for (const t of ["pedido_senha", "producao_item_evento", "retirada_evento", "pedido_rodada_entregue"])
      expect((await sql<{ ok: boolean }>`SELECT has_table_privilege('erp_totem', ${t}, 'SELECT') AS ok`.execute(db)).rows[0]!.ok, t).toBe(false);
  });

  it("painel_fila devolve só sete colunas: a senha, a situação, a hora do pronto, o modo, a origem e (0162) a mesa e o número dela", async () => {
    const r = (
      await sql<{ resultado: string; seguranca: boolean; caminho: string[] | null; volatil: string }>`
        SELECT pg_get_function_result(p.oid) AS resultado, p.prosecdef AS seguranca, p.proconfig AS caminho, p.provolatile AS volatil
        FROM pg_proc p WHERE p.oid = 'painel_fila(text)'::regprocedure`.execute(db)
    ).rows[0]!;
    expect(r.resultado).toBe("TABLE(senha integer, situacao text, pronto_em timestamp with time zone, modo text, origem text, mesa text, mesa_numero integer)");
    expect(r.seguranca).toBe(true);
    expect(r.caminho).toEqual(["search_path=pg_catalog, public, pg_temp"]);
    // Só lê (STABLE): a leitura da TV não grava nada, nem na auditoria.
    expect(r.volatil).toBe("s");
  });
});
