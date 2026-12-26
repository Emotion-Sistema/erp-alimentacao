/**
 * "Chamar atendente" do totem (decisão 0066, H25; migração 0159), contra o PostgreSQL de verdade e com os papéis de verdade:
 * o aparelho como `erp_totem` (permissoesDoTotem) e a gestão como `erp_app` (PERMISSOES_DAS_TABELAS). Cobre: o totem só cria
 * chamado (não lê nem grava a tabela nem os avisos; não marca "atendido"); o aviso vai ao atendente e ao supervisor da unidade
 * do totem, com o nome do totem, o horário e a tela, sem dado pessoal; um chamado aberto por totem (toque repetido e toques ao
 * mesmo tempo dão um só); um novo por minuto; o aberto há 5 minutos vira "sem resposta" e o toque abre outro; "atendido" pelo
 * "Resolver" do sino, com autor e horário, só de quem pode e da unidade certa, e aparece resolvido para os outros. Só dados
 * fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  atenderChamadoNaTrx,
  CHAMADO_DO_TOTEM_VENCIDO,
  cadastrarTotem,
  caixaDeAvisos,
  centralDeAlertas,
  chamarAtendenteNoTotem,
  exigirTotem,
  parearTotem,
  resolverAviso,
  revogarTotem,
  TOTEM_NAO_PAREADO,
  type Ator,
} from "../src/index";
import { hashToken } from "../src/sessao";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let totemDb: Banco;
let socio: Ator;
let atendente: Ator;
let supervisor: Ator;
let caixa: Ator;
let cozinheira: Ator;
let unidadeId: number;
const s = randomUUID().slice(0, 6);
let n = 0;
let ips = 0;
const ip = () => `10.79.${(ips >> 8) & 255}.${ips++ & 255}`;
const negado = /permission denied|permissão negada/;

function bancoDoPapel(papel: "erp_app"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}

const zerarCodigosDoSocio = () => sql`DELETE FROM limite_tentativa WHERE chave = ${`totem_codigo:gerar:${socio.usuarioId}`}`.execute(db);

type Pareado = { id: number; nome: string; token: string; resumo: string };
async function totemPareado(): Promise<Pareado> {
  await zerarCodigosDoSocio();
  const g = await cadastrarTotem(app, socio, { nome: `Totem chamado ${s} ${++n}` });
  const p = await parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() });
  return { id: p.totem.id, nome: p.totem.nome, token: p.token, resumo: hashToken(p.token) };
}

/** O totem chama, como a rota: exigirTotem e depois a função do domínio, no papel do totem. */
async function chamar(t: Pareado, corpo: unknown = { tela: "pagamento" }) {
  const totem = await exigirTotem(totemDb, t.token, { unidadeId });
  return chamarAtendenteNoTotem(totemDb, { id: totem.id, tokenResumo: t.resumo }, corpo);
}

const chamados = async (totemId: number) =>
  (
    await sql<{ id: string; tela: string | null; fim: string | null; fim_em: Date | null; atendido_por: number | null; criado_em: Date }>`
      SELECT c.id::text AS id, c.tela, c.fim, c.fim_em, c.atendido_por, c.criado_em FROM totem_chamado c WHERE c.totem_id = ${totemId} ORDER BY c.id`.execute(db)
  ).rows;
const avisos = async (totemId: number) =>
  (
    await sql<{ id: string; prioridade: string; natureza: string; para_cargos: string[]; texto: string; unidade_id: number; dados: Record<string, unknown> }>`
      SELECT a.id::text AS id, a.prioridade, a.natureza, a.para_cargos, a.texto, a.unidade_id, a.dados FROM aviso a
      WHERE a.tipo = 'totem.chamado' AND a.dados->>'totemId' = ${String(totemId)} ORDER BY a.id`.execute(db)
  ).rows;

/** Só no banco de teste (superusuário, gatilhos desligados nesta transação): o chamado ficou para trás tantos minutos. */
async function recuar(totemId: number, minutos: number) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE totem_chamado SET criado_em = criado_em - make_interval(mins => ${minutos}) WHERE totem_id = ${totemId}`.execute(trx);
  });
}

beforeAll(async () => {
  db = bancoDeTeste();
  ({ unidadeId } = await prepararDados(db));
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoPapel("erp_app");
  totemDb = await bancoDoTotem(db);
  socio = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  caixa = await atorDoCargo(db, "caixa");
  cozinheira = await atorDoCargo(db, "cozinheira");
});

afterAll(async () => {
  if (socio) await zerarCodigosDoSocio();
  await app?.destroy();
  await totemDb?.destroy();
  await db?.destroy();
});

beforeEach(async () => {
  await zerarJanelaDoTotem(db);
});

describe("o totem chama (papel erp_totem)", () => {
  it("o aviso vai ao atendente e ao supervisor da unidade do totem, com o totem, o horário e a tela, sem dado pessoal", async () => {
    const t = await totemPareado();
    const r = await chamar(t, { tela: "pagamento" });
    expect(r.situacao).toBe("chamado");
    const [c] = await chamados(t.id);
    expect(c).toMatchObject({ tela: "pagamento", fim: null, atendido_por: null });
    expect(c!.criado_em.toISOString()).toBe(r.chamadoEm);
    const [a] = await avisos(t.id);
    expect(a).toMatchObject({ prioridade: "urgente", natureza: "operacional", para_cargos: ["atendente", "supervisor"], unidade_id: unidadeId });
    expect(a!.dados).toEqual({ chamado: c!.id, totemId: t.id, tela: "pagamento" });
    expect(a!.texto).toMatch(new RegExp(`^${t.nome}: um cliente chamou o atendente às \\d{2}h\\d{2} \\(no pagamento\\)\\.$`));
    // Chega no sino de quem atende; não no de quem não atende.
    for (const quem of [atendente, supervisor]) expect((await caixaDeAvisos(app, quem)).some((x) => x.id === a!.id), quem.cargoAtivo!).toBe(true);
    for (const quem of [caixa, cozinheira, socio]) expect((await caixaDeAvisos(app, quem)).some((x) => x.id === a!.id), quem.cargoAtivo!).toBe(false);
  });

  it("sem tela ou com tela desconhecida: chama do mesmo jeito, sem dizer onde; corpo com outra chave ou texto longo é recusado", async () => {
    const t = await totemPareado();
    expect((await chamar(t, {})).situacao).toBe("chamado");
    const [a] = await avisos(t.id);
    expect(a!.texto).toMatch(/chamou o atendente às \d{2}h\d{2}\.$/);
    expect(a!.dados).not.toHaveProperty("tela");
    const t2 = await totemPareado();
    expect((await chamar(t2, { tela: "<script>" })).situacao).toBe("chamado");
    expect((await chamados(t2.id))[0]!.tela).toBeNull();
    const t3 = await totemPareado();
    expect((await erroDe(chamar(t3, { tela: "pagamento", nome: "Ana" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(chamar(t3, { tela: "x".repeat(41) }))).codigo).toBe("dados_invalidos");
    expect(await chamados(t3.id)).toEqual([]);
  });

  it("um chamado aberto por totem: tocar de novo responde 'já chamamos' e não manda outro aviso", async () => {
    const t = await totemPareado();
    const primeiro = await chamar(t);
    for (let i = 0; i < 4; i++) expect(await chamar(t, { tela: "cardapio" })).toEqual({ situacao: "ja_chamado", chamadoEm: primeiro.chamadoEm });
    expect(await chamados(t.id)).toHaveLength(1);
    expect(await avisos(t.id)).toHaveLength(1);
  });

  it("toques ao mesmo tempo dão um chamado só e um aviso só", async () => {
    const t = await totemPareado();
    const r = await Promise.all(Array.from({ length: 8 }, () => chamar(t)));
    expect(r.filter((x) => x.situacao === "chamado")).toHaveLength(1);
    expect(await chamados(t.id)).toHaveLength(1);
    expect(await avisos(t.id)).toHaveLength(1);
  });

  it("um toque no meio de outro (transação aberta) espera e responde 'já chamamos', sem erro e sem segundo aviso", async () => {
    const t = await totemPareado();
    let segundo: Promise<{ situacao: string }> | null = null;
    let terminou = false;
    await totemDb.transaction().execute(async (trx) => {
      expect((await chamarAtendenteNoTotem(trx, { id: t.id, tokenResumo: t.resumo }, { tela: "pix" })).situacao).toBe("chamado");
      segundo = chamar(t).finally(() => (terminou = true));
      await new Promise((r) => setTimeout(r, 300));
      expect(terminou).toBe(false); // espera a trava do totem
    });
    expect((await segundo!).situacao).toBe("ja_chamado");
    expect(await chamados(t.id)).toHaveLength(1);
    expect(await avisos(t.id)).toHaveLength(1);
  });

  it("um novo por minuto: atendido agora, o toque dentro do minuto é 'já chamamos'; depois do minuto, chamado novo", async () => {
    const t = await totemPareado();
    await chamar(t);
    const [a] = await avisos(t.id);
    await caixaDeAvisos(app, atendente); // chega ao sino de quem atende
    await resolverAviso(app, atendente, Number(a!.id));
    expect((await chamar(t)).situacao).toBe("ja_chamado");
    expect(await chamados(t.id)).toHaveLength(1);
    await recuar(t.id, 2);
    expect((await chamar(t)).situacao).toBe("chamado");
    expect(await chamados(t.id)).toHaveLength(2);
    expect(await avisos(t.id)).toHaveLength(2);
  });

  it("aberto há 5 minutos sem 'atendido': o toque fecha como sem resposta (pelo sistema) e abre outro, com aviso novo", async () => {
    const t = await totemPareado();
    await chamar(t);
    await recuar(t.id, 4);
    expect((await chamar(t)).situacao).toBe("ja_chamado");
    await recuar(t.id, 1);
    expect((await chamar(t)).situacao).toBe("chamado");
    const [velho, novo] = await chamados(t.id);
    expect(velho).toMatchObject({ fim: "sem_resposta", atendido_por: null });
    expect(velho!.fim_em).not.toBeNull();
    expect(novo).toMatchObject({ fim: null });
    expect(await avisos(t.id)).toHaveLength(2);
    // O aviso do chamado fechado aparece resolvido pelo sistema; o novo, aberto.
    const sino = await caixaDeAvisos(app, atendente);
    const [av, an] = await avisos(t.id);
    expect(sino.find((x) => x.id === av!.id)?.situacao).toBe("resolvido");
    expect(sino.find((x) => x.id === an!.id)?.situacao).not.toBe("resolvido");
  });

  it("totem revogado, token inventado ou chamado direto pela função com outro resumo: nada", async () => {
    const t = await totemPareado();
    await revogarTotem(app, socio, t.id);
    expect((await erroDe(chamar(t))).message).toBe(TOTEM_NAO_PAREADO);
    // Revogado entre o exigirTotem e o chamado: a função não acha o totem.
    expect((await erroDe(chamarAtendenteNoTotem(totemDb, { id: t.id, tokenResumo: t.resumo }, {}))).codigo).toBe("nao_autenticado");
    for (const resumo of ["a".repeat(64), "nao-e-resumo", ""])
      expect((await sql`SELECT * FROM totem_chamado_abrir(${resumo}, 'pagamento')`.execute(totemDb)).rows).toEqual([]);
    expect(await chamados(t.id)).toEqual([]);
  });

  it("o papel do totem só cria chamado: não lê nem grava os chamados e os avisos, nem marca 'atendido'", async () => {
    const t = await totemPareado();
    await chamar(t);
    await expect(sql`SELECT * FROM totem_chamado`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`UPDATE totem_chamado SET fim = 'atendido', atendido_por = 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO totem_chamado (totem_id, unidade_id) VALUES (${t.id}, ${unidadeId})`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM aviso`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO aviso (unidade_id, para_cargos, tipo, texto) VALUES (${unidadeId}, '{atendente}', 'totem.chamado', 'x')`.execute(totemDb)).rejects.toThrow(negado);
    // A gestão não chama no lugar do totem.
    await expect(sql`SELECT * FROM totem_chamado_abrir(${t.resumo}, 'pagamento')`.execute(app)).rejects.toThrow(negado);
    expect(await chamados(t.id)).toHaveLength(1);
  });
});

describe("'atendido' (gestão, erp_app)", () => {
  it("quem atende toca em Resolver no sino: o chamado fica atendido, com autor e horário, e resolvido para os outros", async () => {
    const t = await totemPareado();
    await chamar(t);
    const [a] = await avisos(t.id);
    await caixaDeAvisos(app, supervisor); // o supervisor também recebeu
    await caixaDeAvisos(app, atendente);
    await resolverAviso(app, atendente, Number(a!.id));
    const [c] = await chamados(t.id);
    expect(c).toMatchObject({ fim: "atendido", atendido_por: atendente.usuarioId });
    expect(Math.abs(c!.fim_em!.getTime() - Date.now())).toBeLessThan(60_000);
    // Para o supervisor, o aviso já aparece resolvido, com o nome de quem atendeu.
    expect((await caixaDeAvisos(app, supervisor)).find((x) => x.id === a!.id)?.situacao).toBe("resolvido");
    const cartao = (await centralDeAlertas(app, supervisor)).cartoes.find((x) => x.ids.includes(a!.id));
    expect(cartao).toMatchObject({ estado: "resolvido", titulo: "Totem chamou" });
    expect(cartao!.resolvidoPor).toBe(atendente.nome);
    // O supervisor resolver depois não muda quem atendeu (uma vez só).
    await resolverAviso(app, supervisor, Number(a!.id));
    expect((await chamados(t.id))[0]).toMatchObject({ fim: "atendido", atendido_por: atendente.usuarioId, fim_em: c!.fim_em });
  });

  it("cargo que não atende não marca (não recebe o aviso; e a regra do atendido confere o cargo e a unidade)", async () => {
    const t = await totemPareado();
    await chamar(t);
    const [a] = await avisos(t.id);
    for (const quem of [caixa, cozinheira]) {
      await caixaDeAvisos(app, quem); // abre o sino: o aviso não chega a esses cargos
      expect((await erroDe(resolverAviso(app, quem, Number(a!.id)))).codigo, quem.cargoAtivo!).toBe("nao_encontrado");
    }
    await app.transaction().execute(async (trx) => {
      expect(await atenderChamadoNaTrx(trx, caixa, a!.dados)).toBe(false);
      expect(await atenderChamadoNaTrx(trx, { ...atendente, unidadeId: unidadeId + 100_000 }, a!.dados)).toBe(false);
      expect(await atenderChamadoNaTrx(trx, atendente, { chamado: "1; DROP" })).toBe(false);
    });
    expect((await chamados(t.id))[0]).toMatchObject({ fim: null, atendido_por: null });
    // O atendente da unidade certa marca.
    await app.transaction().execute(async (trx) => expect(await atenderChamadoNaTrx(trx, atendente, a!.dados)).toBe(true));
    expect((await chamados(t.id))[0]).toMatchObject({ fim: "atendido", atendido_por: atendente.usuarioId });
  });

  it("'atendido' no meio do toque (transação aberta da gestão): o toque espera, sem erro; o chamado fica atendido e o toque abre outro", async () => {
    const t = await totemPareado();
    await chamar(t);
    await recuar(t.id, 6); // aberto há 6 minutos: o toque fecharia como "sem resposta"
    const [velho] = await chamados(t.id);
    let toque: Promise<{ situacao: string }> | null = null;
    let terminou = false;
    await app.transaction().execute(async (trx) => {
      expect(await atenderChamadoNaTrx(trx, atendente, { chamado: velho!.id })).toBe(true);
      toque = chamar(t).finally(() => (terminou = true));
      await new Promise((r) => setTimeout(r, 300));
      expect(terminou).toBe(false); // espera o "atendido"
    });
    expect((await toque!).situacao).toBe("chamado");
    const [v, novo] = await chamados(t.id);
    expect(v).toMatchObject({ fim: "atendido", atendido_por: atendente.usuarioId });
    expect(novo).toMatchObject({ fim: null });
  });

  it("o 'atendido' que chega no meio do toque: não acha o chamado aberto (nada muda, sem erro)", async () => {
    const t = await totemPareado();
    await chamar(t);
    await recuar(t.id, 6);
    const [velho] = await chamados(t.id);
    let atendeu: Promise<boolean> | null = null;
    await totemDb.transaction().execute(async (trx) => {
      expect((await chamarAtendenteNoTotem(trx, { id: t.id, tokenResumo: t.resumo }, {})).situacao).toBe("chamado");
      atendeu = app.transaction().execute((g) => atenderChamadoNaTrx(g, atendente, { chamado: velho!.id }));
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(await atendeu!).toBe(false);
    expect((await chamados(t.id))[0]).toMatchObject({ fim: "sem_resposta", atendido_por: null });
  });

  it("aviso vencido (o turno acabou): 'Resolver' é recusado com a frase clara e o chamado não muda", async () => {
    const t = await totemPareado();
    await chamar(t);
    const [a] = await avisos(t.id);
    await caixaDeAvisos(app, atendente);
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE aviso SET expira_em = now() - interval '1 minute' WHERE id = ${a!.id}::bigint`.execute(trx);
    });
    const e = await erroDe(resolverAviso(app, atendente, Number(a!.id)));
    expect([e.codigo, e.message]).toEqual(["conflito", CHAMADO_DO_TOTEM_VENCIDO]);
    expect((await chamados(t.id))[0]).toMatchObject({ fim: null, atendido_por: null });
  });

  it("a gestão não fecha o chamado como 'sem resposta' (só o sistema); só marca 'atendido'", async () => {
    const t = await totemPareado();
    await chamar(t);
    const [c] = await chamados(t.id);
    await expect(sql`UPDATE totem_chamado SET fim = 'sem_resposta' WHERE id = ${c!.id}::bigint`.execute(app)).rejects.toThrow(/só fica "sem resposta" pelo sistema/);
    expect((await chamados(t.id))[0]).toMatchObject({ fim: null });
  });

  it("nada se apaga e o horário é do banco: encerrar uma vez só, sem apagar nem mudar o que nasceu (RC-17)", async () => {
    const t = await totemPareado();
    await chamar(t);
    const [c] = await chamados(t.id);
    await expect(sql`DELETE FROM totem_chamado WHERE id = ${c!.id}::bigint`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`UPDATE totem_chamado SET tela = 'pix' WHERE id = ${c!.id}::bigint`.execute(db)).rejects.toThrow(/só é encerrado, uma vez/);
    await expect(sql`UPDATE totem_chamado SET fim = 'atendido' WHERE id = ${c!.id}::bigint`.execute(app)).rejects.toThrow(/totem_chamado_quem/);
    await sql`UPDATE totem_chamado SET fim = 'atendido', atendido_por = ${atendente.usuarioId} WHERE id = ${c!.id}::bigint`.execute(app);
    await expect(sql`UPDATE totem_chamado SET fim = 'sem_resposta', atendido_por = NULL WHERE id = ${c!.id}::bigint`.execute(app)).rejects.toThrow(/só é encerrado, uma vez/);
    await expect(sql`UPDATE totem_chamado SET fim_em = now() WHERE id = ${c!.id}::bigint`.execute(app)).rejects.toThrow(negado);
    await expect(sql`DELETE FROM totem_chamado`.execute(app)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO totem_chamado (totem_id, unidade_id) VALUES (${t.id}, ${unidadeId})`.execute(app)).rejects.toThrow(negado);
  });
});
