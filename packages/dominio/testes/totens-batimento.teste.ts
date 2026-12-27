/**
 * Totem de autoatendimento, o batimento e o alerta "totem sem sinal" (decisão 0066, PR T1b; migração 0121), contra o
 * PostgreSQL de verdade e com os papéis de verdade: o aparelho como `erp_totem` (permissoesDoTotem), a gestão como `erp_app`
 * e a vigia sem instante como `erp_worker` (as permissões de cada implantação; a regra com instante fixo, só como dono). Batida do totem revogado, inventada ou de outra unidade
 * recusada; o limite de uma gravação a cada 20 s; o alerta uma vez por episódio (também com duas vigias juntas), nada fora do
 * horário da loja nem logo depois de abrir, o "voltou", o revogado no meio do episódio, o totem que nunca bateu; a lista da
 * gestão com o sinal e a última conexão; cada papel só com o que precisa. As vigias usam instantes fixos (`agora`) para não
 * depender da hora do dia. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  BATIMENTO_DO_TOTEM_A_CADA_SEGUNDOS,
  cadastrarTotem,
  caixaDeAvisos,
  centralDeAlertas,
  listarTotens,
  PARA_O_SINAL_DO_TOTEM,
  parearTotem,
  quandoNaLoja,
  registrarBatimentoDoTotem,
  revogarTotem,
  textoDaUltimaConexao,
  TOTEM_NAO_PAREADO,
  vigiarSinalDosTotens,
  type Ator,
} from "../src/index";
import { hashToken } from "../src/sessao";
import { atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let worker: Banco;
let totemDb: Banco;
let socio: Ator;
let unidadeId: number;
let outraUnidade: number;
const s = randomUUID().slice(0, 6);
let n = 0;
let ips = 0;
const ip = () => `10.77.${(ips >> 8) & 255}.${ips++ & 255}`;
const negado = /permission denied|permissão negada/;
/** Fusos de verdade espalhados pelo dia (no máximo 5 h entre um e o seguinte): a qualquer hora, um deles marca entre 6h e 18h. */
const FUSOS_ESPALHADOS = ["Pacific/Kiritimati", "Asia/Tokyo", "Asia/Kolkata", "Europe/Berlin", "America/Sao_Paulo", "America/Chicago", "Pacific/Honolulu"];
const datasEspeciais: number[] = [];

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}

/**
 * O limite de 20 códigos por hora da mesma pessoa (H37) vale para o sócio de teste em toda a suíte: este arquivo devolve a
 * conta que usou (o contador não é histórico), para não esgotar o dos outros arquivos (ex.: totens.teste.ts).
 */
const zerarCodigosDoSocio = () => sql`DELETE FROM limite_tentativa WHERE chave = ${`totem_codigo:gerar:${socio.usuarioId}`}`.execute(db);

/** Um totem novo da unidade do sócio, já pareado pelo caminho de verdade (gestão como erp_app, aparelho como erp_totem). */
async function totemPareado(): Promise<{ id: number; nome: string; token: string }> {
  await zerarCodigosDoSocio();
  const g = await cadastrarTotem(app, socio, { nome: `Totem ${s} ${++n}` });
  const p = await parearTotem(totemDb, { codigo: g.codigo }, { ip: ip() });
  return { id: p.totem.id, nome: p.totem.nome, token: p.token };
}

/** Só no banco de teste (superusuário, gatilhos desligados nesta transação): põe a última conexão num instante. */
async function conexaoEm(totemId: number, quando: Date) {
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`UPDATE totem_conexao SET ultima_em = ${quando} WHERE totem_id = ${totemId}`.execute(trx);
  });
}

const conexao = async (totemId: number) => (await sql<{ ultima_em: Date }>`SELECT ultima_em FROM totem_conexao WHERE totem_id = ${totemId}`.execute(db)).rows[0]?.ultima_em ?? null;
const avisos = async (totemId: number) =>
  (
    await sql<{ tipo: string; prioridade: string; natureza: string; para_cargos: string[]; texto: string; unidade_id: number; dados: Record<string, unknown> }>`
      SELECT tipo, prioridade, natureza, para_cargos, texto, unidade_id, dados FROM aviso
      WHERE tipo IN ('totem.sem_sinal', 'totem.voltou') AND dados->>'totemId' = ${String(totemId)} ORDER BY id`.execute(db)
  ).rows;
const episodios = async (totemId: number) =>
  (
    await sql<{ ultimo_sinal_em: Date; aberto_em: Date; fim_em: Date | null; fim: string | null; sinal_de_volta_em: Date | null }>`
      SELECT ultimo_sinal_em, aberto_em, fim_em, fim, sinal_de_volta_em FROM totem_sem_sinal WHERE totem_id = ${totemId} ORDER BY id`.execute(db)
  ).rows;

/** Um dia especial da unidade (só para estes testes; desligado no fim). */
async function diaEspecial(data: string, horario: { abre: string; ultimo: string; fecha: string } | null) {
  const r = await sql<{ id: number }>`
    INSERT INTO horario_unidade_data (unidade_id, data, aberta, abre, ultimo_pedido, fecha, motivo)
    VALUES (${unidadeId}, ${data}::date, ${horario !== null}, ${horario?.abre ?? null}::time, ${horario?.ultimo ?? null}::time, ${horario?.fecha ?? null}::time, 'Teste do totem')
    RETURNING id`.execute(db);
  datasEspeciais.push(r.rows[0]!.id);
}

/** Um instante fixo (hora de Brasília) e mais tantos minutos. */
const em = (dataHora: string, minutos = 0) => new Date(new Date(`${dataHora}:00-03:00`).getTime() + minutos * 60_000);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_loja') THEN CREATE ROLE erp_loja NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  app = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  totemDb = await bancoDoTotem(db);
  socio = await atorDoCargo(db, "gerente_geral");
  unidadeId = socio.unidadeId!;
  outraUnidade = (
    await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Outra unidade ${s}`} FROM unidade WHERE id = ${unidadeId} RETURNING id`.execute(db)
  ).rows[0]!.id;
});

afterAll(async () => {
  if (socio) await zerarCodigosDoSocio();
  if (datasEspeciais.length) await sql`UPDATE horario_unidade_data SET ativo = false WHERE id = ANY(${datasEspeciais}::int[])`.execute(db);
  await app?.destroy();
  await worker?.destroy();
  await totemDb?.destroy();
  await db?.destroy();
});

beforeEach(async () => {
  await zerarJanelaDoTotem(db);
});

describe("batida do totem (papel erp_totem)", () => {
  it("grava a última conexão; a batida antes de 20 s não grava; depois de 20 s grava de novo", async () => {
    const t = await totemPareado();
    expect(await conexao(t.id)).toBeNull();
    const b1 = await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    expect(b1).toMatchObject({ gravado: true, proximaEmSegundos: BATIMENTO_DO_TOTEM_A_CADA_SEGUNDOS });
    const primeira = await conexao(t.id);
    expect(primeira?.toISOString()).toBe(b1.ultimaEm);
    // Cedo demais (o aparelho com defeito ou alguém repetindo): nada grava, nem pelo domínio nem direto pela função.
    for (let i = 0; i < 5; i++) expect(await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId })).toMatchObject({ gravado: false, ultimaEm: b1.ultimaEm });
    const direto = await sql<{ gravado: boolean }>`SELECT gravado FROM totem_batimento(${hashToken(t.token)})`.execute(totemDb);
    expect(direto.rows).toEqual([{ gravado: false }]);
    expect((await conexao(t.id))?.toISOString()).toBe(b1.ultimaEm);
    // 21 segundos depois, grava.
    await conexaoEm(t.id, new Date(primeira!.getTime() - 21_000));
    const b2 = await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    expect(b2.gravado).toBe(true);
    expect(new Date(b2.ultimaEm).getTime()).toBeGreaterThan(primeira!.getTime() - 21_000);
    // Uma linha por totem, sempre.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM totem_conexao WHERE totem_id = ${t.id}`.execute(db)).rows[0]!.n).toBe(1);
  });

  it("o estado do papel, da impressora e da maquininha é aceito e ignorado (H53): nada se grava dele", async () => {
    const t = await totemPareado();
    const b = await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId, estado: { papel: "acabando", impressora: "parada", maquininha: "desligada" } });
    expect(b.gravado).toBe(true);
    const colunas = (await sql<{ c: string }>`SELECT column_name AS c FROM information_schema.columns WHERE table_name = 'totem_conexao' ORDER BY 1`.execute(db)).rows.map((x) => x.c);
    expect(colunas).toEqual(["totem_id", "ultima_em"]);
  });

  it("totem revogado: a batida é recusada e registrada, e nada grava (nem direto pela função)", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    const antes = await conexao(t.id);
    await conexaoEm(t.id, new Date(antes!.getTime() - 60_000));
    await revogarTotem(app, socio, t.id);
    await expect(registrarBatimentoDoTotem(totemDb, t.token, { unidadeId, ip: "203.0.113.9" })).rejects.toMatchObject({ codigo: "nao_autenticado", message: TOTEM_NAO_PAREADO });
    expect((await sql`SELECT * FROM totem_batimento(${hashToken(t.token)})`.execute(totemDb)).rows).toEqual([]);
    expect((await conexao(t.id))?.getTime()).toBe(antes!.getTime() - 60_000);
    const recusa = (
      await sql<{ detalhes: { motivo: string }; ip: string | null }>`
        SELECT detalhes, ip FROM auditoria WHERE acao = 'totem.acesso' AND ip = '203.0.113.9' ORDER BY id DESC LIMIT 1`.execute(db)
    ).rows[0];
    expect(recusa?.detalhes.motivo).toBe("token_invalido");
  });

  it("token de outra unidade, inventado ou vazio: recusado, e nada grava", async () => {
    const t = await totemPareado();
    await expect(registrarBatimentoDoTotem(totemDb, t.token, { unidadeId: outraUnidade })).rejects.toMatchObject({ codigo: "sem_permissao" });
    expect(await conexao(t.id)).toBeNull();
    await expect(registrarBatimentoDoTotem(totemDb, "token-inventado-" + s, { unidadeId })).rejects.toMatchObject({ codigo: "nao_autenticado" });
    await expect(registrarBatimentoDoTotem(totemDb, "", { unidadeId })).rejects.toMatchObject({ codigo: "nao_autenticado" });
    expect((await sql`SELECT * FROM totem_batimento(${"f".repeat(64)})`.execute(totemDb)).rows).toEqual([]);
    expect((await sql`SELECT * FROM totem_batimento(${"não é resumo"})`.execute(totemDb)).rows).toEqual([]);
  });
});

describe("alerta \"totem sem sinal\" (vigia: a regra num instante fixo, como dono; o worker sem instante)", () => {
  it("sem batida há 3 minutos com a loja aberta: UM alerta por episódio, não a cada minuto; depois o \"voltou\", uma vez", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    const A = em("2027-01-06T12:00");
    await conexaoEm(t.id, em("2027-01-06T12:00", -2));
    // 2 minutos sem batida: ainda nada.
    await vigiarSinalDosTotens(db, { agora: A });
    expect(await avisos(t.id)).toEqual([]);
    // Mais de 3 minutos (às 12h02): o alerta; nos minutos seguintes, nada de novo.
    for (let m = 1; m <= 6; m++) await vigiarSinalDosTotens(db, { agora: em("2027-01-06T12:00", m) });
    const a = await avisos(t.id);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ tipo: "totem.sem_sinal", prioridade: "urgente", natureza: "alerta", unidade_id: unidadeId });
    expect(a[0]!.texto).toContain(`${t.nome} está sem sinal: o último contato foi às 11:58.`);
    expect([...a[0]!.para_cargos].sort()).toEqual([...PARA_O_SINAL_DO_TOTEM].sort());
    expect([...PARA_O_SINAL_DO_TOTEM].sort()).toEqual(["administrador", "dono", "gerente", "gerente_geral", "programador"]);
    const e = await episodios(t.id);
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ fim: null, fim_em: null });
    expect(e[0]!.ultimo_sinal_em.getTime()).toBe(em("2027-01-06T12:00", -2).getTime());
    expect(e[0]!.aberto_em.getTime()).toBe(em("2027-01-06T12:00", 2).getTime());

    // Voltou às 12:10: o aviso "voltou" sai uma vez; o episódio fica encerrado com a hora da batida de volta.
    await conexaoEm(t.id, em("2027-01-06T12:10"));
    for (let m = 11; m <= 13; m++) await vigiarSinalDosTotens(db, { agora: em("2027-01-06T12:00", m) });
    const b = await avisos(t.id);
    expect(b.map((x) => x.tipo)).toEqual(["totem.sem_sinal", "totem.voltou"]);
    expect(b[1]).toMatchObject({ prioridade: "informativo", texto: `${t.nome} voltou a ter sinal às 12:10.` });
    const e2 = await episodios(t.id);
    expect(e2).toHaveLength(1);
    expect(e2[0]).toMatchObject({ fim: "voltou" });
    expect(e2[0]!.sinal_de_volta_em!.getTime()).toBe(em("2027-01-06T12:10").getTime());

    // Some de novo (sem batida desde 12h10): às 12h14 é outro episódio, com um alerta novo.
    await vigiarSinalDosTotens(db, { agora: em("2027-01-06T12:14") });
    expect(await avisos(t.id)).toHaveLength(3);
    expect((await episodios(t.id)).map((x) => x.fim)).toEqual(["voltou", null]);
  });

  it("duas vigias ao mesmo tempo: a segunda ESPERA a trava da primeira e não acha nada; um episódio só", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    await conexaoEm(t.id, em("2027-01-07T15:00"));
    const X = em("2027-01-07T15:05");
    type Linha = { evento: string; totem_id: number };
    let soltarA: () => void = () => undefined;
    const portao = new Promise<void>((r) => (soltarA = r));
    let avisarA: () => void = () => undefined;
    const aRodou = new Promise<void>((r) => (avisarA = r));
    // A: roda a vigia e segura a transação aberta (com a trava) até o teste soltar.
    const A = db.transaction().execute(async (trx) => {
      const f = (await sql<Linha>`SELECT evento, totem_id FROM totem_sinal_vigiar_em(${X}::timestamptz)`.execute(trx)).rows;
      avisarA();
      await portao;
      return f;
    });
    await aRodou;
    // B: a mesma vigia, outra conexão, ao mesmo tempo.
    const B = db.transaction().execute(async (trx) => (await sql<Linha>`SELECT evento, totem_id FROM totem_sinal_vigiar_em(${X}::timestamptz)`.execute(trx)).rows);
    // B fica ESPERANDO uma trava (a da vigia), enquanto A não termina.
    let esperando = false;
    for (let i = 0; i < 100 && !esperando; i++) {
      esperando = (
        await sql<{ n: number }>`SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%totem_sinal_vigiar_em%'`.execute(db)
      ).rows[0]!.n > 0;
      if (!esperando) await new Promise((r) => setTimeout(r, 50));
    }
    soltarA();
    const [fa, fb] = await Promise.all([A, B]);
    expect(esperando).toBe(true);
    expect(fa.filter((f) => f.totem_id === t.id)).toEqual([{ evento: "sem_sinal", totem_id: t.id }]);
    expect(fb.filter((f) => f.totem_id === t.id)).toEqual([]);
    expect(await episodios(t.id)).toHaveLength(1);
  });

  it("um episódio aberto por totem: o banco recusa o segundo (índice único)", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    await conexaoEm(t.id, em("2027-01-08T15:00"));
    await vigiarSinalDosTotens(db, { agora: em("2027-01-08T15:05") });
    await expect(
      sql`INSERT INTO totem_sem_sinal (totem_id, ultimo_sinal_em, aberto_em) VALUES (${t.id}, ${em("2027-01-08T15:00")}, ${em("2027-01-08T15:06")})`.execute(db),
    ).rejects.toMatchObject({ code: "23505" });
    expect(await episodios(t.id)).toHaveLength(1);
  });

  it("o worker (papel erp_worker) roda a vigia sem instante, pela hora do banco", async () => {
    // A vigia sem instante usa a hora do banco, e o pareamento fica 5 minutos antes. Com o fuso de verdade, nos 5 primeiros minutos
    // depois da meia-noite da loja o pareamento caía no dia anterior e o texto dizia "ontem às 23:59" (o CI do PR 651 ficou vermelho
    // às 00h04 de 27/12/2026). O teste põe a unidade, só enquanto dura, num fuso de verdade em que agora é entre 6h e 18h (como o
    // PR 648 fez no carrinho): longe da meia-noite, a qualquer hora, e o texto tem de ser "às HH:MM" do mesmo dia.
    const agora = new Date();
    const horaEm = (f: string) => Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hourCycle: "h23", timeZone: f }).format(agora));
    const fusoDoTeste = FUSOS_ESPALHADOS.find((f) => horaEm(f) >= 6 && horaEm(f) < 18)!;
    const fusoAntes = (await sql<{ fuso: string }>`SELECT fuso_horario AS fuso FROM unidade WHERE id = ${unidadeId}`.execute(db)).rows[0]!.fuso;
    await sql`UPDATE unidade SET fuso_horario = ${fusoDoTeste} WHERE id = ${unidadeId}`.execute(db);
    try {
      const t = await totemPareado();
      // Pareado há 5 minutos e nunca bateu (só no banco de teste, com os gatilhos desligados nesta transação).
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE totem SET criado_em = criado_em - interval '5 minutes', pareado_em = pareado_em - interval '5 minutes' WHERE id = ${t.id}`.execute(trx);
      });
      const pareado = (await sql<{ em: Date }>`SELECT pareado_em AS em FROM totem WHERE id = ${t.id}`.execute(db)).rows[0]!.em;
      const hora = new Date(pareado).toLocaleTimeString("pt-BR", { timeZone: fusoDoTeste, hour: "2-digit", minute: "2-digit" });
      const r = await vigiarSinalDosTotens(worker);
      expect(r.semSinal).toBeGreaterThanOrEqual(1);
      const a = await avisos(t.id);
      expect(a).toHaveLength(1);
      expect(a[0]!.texto).toContain(`${t.nome} está sem sinal: não se conectou nenhuma vez desde o pareamento, às ${hora}. `);
      // O worker não executa a regra com instante (revisão do PR 440, B1).
      await expect(vigiarSinalDosTotens(worker, { agora: new Date(Date.now() + 86_400_000) })).rejects.toThrow(negado);
    } finally {
      await sql`UPDATE unidade SET fuso_horario = ${fusoAntes} WHERE id = ${unidadeId}`.execute(db);
    }
  });

  it("fora do horário da loja: nenhum alerta nem episódio; logo depois de abrir (menos de 3 minutos), também não", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    // Dia fechado (data especial): o totem desligado de véspera não alerta.
    await diaEspecial("2027-01-11", null);
    await conexaoEm(t.id, em("2027-01-10T23:00"));
    for (const h of ["08:00", "12:00", "19:30"]) await vigiarSinalDosTotens(db, { agora: em(`2027-01-11T${h}`) });
    expect(await avisos(t.id)).toEqual([]);
    expect(await episodios(t.id)).toEqual([]);
    // Dia que abre às 10h: às 9h59 e às 10h02 nada (fora do horário, e a loja aberta há menos de 3 minutos); às 10h03, o alerta.
    await diaEspecial("2027-01-12", { abre: "10:00", ultimo: "22:00", fecha: "22:30" });
    await vigiarSinalDosTotens(db, { agora: em("2027-01-12T09:59") });
    await vigiarSinalDosTotens(db, { agora: em("2027-01-12T10:02") });
    expect(await avisos(t.id)).toEqual([]);
    await vigiarSinalDosTotens(db, { agora: em("2027-01-12T10:03") });
    expect((await avisos(t.id)).map((x) => x.tipo)).toEqual(["totem.sem_sinal"]);
    // O último contato não foi hoje: o texto diz o dia (revisão do PR 440, B4).
    expect((await avisos(t.id))[0]!.texto).toContain(`${t.nome} está sem sinal: o último contato foi 10/01 às 23:00.`);
    // Depois de fechar: o episódio continua aberto (sem alerta novo); a batida de volta, mesmo fora do horário, manda o
    // "voltou" (fecha o alerta que já saiu).
    await vigiarSinalDosTotens(db, { agora: em("2027-01-12T23:00") });
    expect(await avisos(t.id)).toHaveLength(1);
    await conexaoEm(t.id, em("2027-01-12T23:10"));
    await vigiarSinalDosTotens(db, { agora: em("2027-01-12T23:11") });
    expect((await avisos(t.id)).map((x) => x.tipo)).toEqual(["totem.sem_sinal", "totem.voltou"]);
    // E não abre outro com a loja fechada.
    await vigiarSinalDosTotens(db, { agora: em("2027-01-12T23:20") });
    expect(await avisos(t.id)).toHaveLength(2);
    expect((await episodios(t.id)).map((x) => x.fim)).toEqual(["voltou"]);
  });

  it("totem revogado no meio do episódio: o episódio acaba como revogado, sem \"voltou\" e sem alerta novo", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    await conexaoEm(t.id, em("2027-01-13T12:00"));
    await vigiarSinalDosTotens(db, { agora: em("2027-01-13T12:05") });
    expect(await avisos(t.id)).toHaveLength(1);
    await revogarTotem(app, socio, t.id);
    await vigiarSinalDosTotens(db, { agora: em("2027-01-13T12:06") });
    await vigiarSinalDosTotens(db, { agora: em("2027-01-13T12:30") });
    expect(await avisos(t.id)).toHaveLength(1);
    expect((await episodios(t.id)).map((x) => x.fim)).toEqual(["revogado"]);
  });

  it("totem pareado que nunca bateu conta do pareamento", async () => {
    const t = await totemPareado();
    const pareado = (await sql<{ pareado_em: Date }>`SELECT pareado_em FROM totem WHERE id = ${t.id}`.execute(db)).rows[0]!.pareado_em;
    await vigiarSinalDosTotens(db, { agora: new Date(pareado.getTime() + 2 * 60_000) });
    expect(await avisos(t.id)).toEqual([]);
    await vigiarSinalDosTotens(db, { agora: new Date(pareado.getTime() + 3 * 60_000 + 1000) });
    expect((await avisos(t.id)).map((x) => x.tipo)).toEqual(["totem.sem_sinal"]);
    expect((await episodios(t.id))[0]!.ultimo_sinal_em.getTime()).toBe(pareado.getTime());
  });

  it("o episódio só é encerrado uma vez; nada se apaga (RC-17)", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    await conexaoEm(t.id, em("2027-01-14T12:00"));
    await vigiarSinalDosTotens(db, { agora: em("2027-01-14T12:05") });
    await expect(sql`DELETE FROM totem_sem_sinal WHERE totem_id = ${t.id}`.execute(db)).rejects.toThrow(/só de inserção/);
    await expect(sql`UPDATE totem_sem_sinal SET aberto_em = aberto_em + interval '1 minute' WHERE totem_id = ${t.id}`.execute(db)).rejects.toThrow(/só é encerrado/);
    await expect(sql`DELETE FROM totem_conexao WHERE totem_id = ${t.id}`.execute(db)).rejects.toThrow(/não se apaga/);
    await expect(sql`UPDATE totem_conexao SET ultima_em = ultima_em - interval '1 minute' WHERE totem_id = ${t.id}`.execute(db)).rejects.toThrow(/só anda para a frente/);
  });
});

describe("alertas de sinal: resolvidos pelo sistema, lembrete do dia e o dia no texto", () => {
  /** O cartão da central de alertas do sócio (papel erp_app), pelo texto. */
  const cartoes = async (nome: string) => (await centralDeAlertas(app, socio)).cartoes.filter((c) => c.texto.includes(nome));

  it("o totem volta: o alerta \"sem sinal\" sai da lista em aberto, resolvido pelo sistema (na central e no sino)", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    // A vigia com instantes perto de agora (a central só mostra os alertas que valem: 12 horas).
    const agora = new Date();
    await conexaoEm(t.id, new Date(agora.getTime() - 10 * 60_000));
    await vigiarSinalDosTotens(db, { agora });
    let c = await cartoes(`${t.nome} está sem sinal`);
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ tipo: "totem.sem_sinal", estado: "aberto", resolvidoPor: null });
    await conexaoEm(t.id, new Date(agora.getTime() + 30_000));
    await vigiarSinalDosTotens(db, { agora: new Date(agora.getTime() + 60_000) });
    c = await cartoes(`${t.nome} está sem sinal`);
    expect(c[0]).toMatchObject({ estado: "resolvido", resolvidoPor: "o sistema" });
    expect(c[0]!.resolvidoEm).toBe(new Date(agora.getTime() + 60_000).toISOString());
    const sino = (await caixaDeAvisos(app, socio)).filter((x) => x.texto.includes(`${t.nome} está sem sinal`));
    expect(sino[0]).toMatchObject({ situacao: "resolvido" });
    // Nada se apagou: o alerta e o episódio continuam lá.
    expect((await avisos(t.id)).map((x) => x.tipo)).toEqual(["totem.sem_sinal", "totem.voltou"]);
    expect((await episodios(t.id))[0]).toMatchObject({ fim: "voltou" });
  });

  it("o totem é revogado no meio do episódio: o alerta também fica resolvido pelo sistema", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    const agora = new Date();
    await conexaoEm(t.id, new Date(agora.getTime() - 10 * 60_000));
    await vigiarSinalDosTotens(db, { agora });
    expect((await cartoes(`${t.nome} está sem sinal`))[0]).toMatchObject({ estado: "aberto" });
    await revogarTotem(app, socio, t.id);
    await vigiarSinalDosTotens(db, { agora: new Date(agora.getTime() + 60_000) });
    expect((await cartoes(`${t.nome} está sem sinal`))[0]).toMatchObject({ estado: "resolvido", resolvidoPor: "o sistema" });
  });

  it("H55: episódio ainda aberto na abertura seguinte da loja manda um lembrete por dia; com \"ontem\" e a data no texto", async () => {
    const t = await totemPareado();
    await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    await diaEspecial("2027-01-15", { abre: "10:00", ultimo: "22:00", fecha: "22:30" });
    await diaEspecial("2027-01-16", { abre: "10:00", ultimo: "22:00", fecha: "22:30" });
    await diaEspecial("2027-01-17", { abre: "09:00", ultimo: "22:00", fecha: "22:30" });
    await conexaoEm(t.id, em("2027-01-15T21:00"));
    await vigiarSinalDosTotens(db, { agora: em("2027-01-15T21:04") });
    expect((await avisos(t.id)).map((x) => x.tipo)).toEqual(["totem.sem_sinal"]);
    // Na mesma noite e antes de abrir no dia seguinte: nada. Aberta há menos de 3 minutos: nada.
    for (const q of ["2027-01-15T22:00", "2027-01-16T08:00", "2027-01-16T10:02"]) await vigiarSinalDosTotens(db, { agora: em(q) });
    expect(await avisos(t.id)).toHaveLength(1);
    // 10h03: o lembrete, uma vez só no dia.
    for (const q of ["2027-01-16T10:03", "2027-01-16T10:04", "2027-01-16T15:00"]) await vigiarSinalDosTotens(db, { agora: em(q) });
    let a = await avisos(t.id);
    expect(a).toHaveLength(2);
    expect(a[1]).toMatchObject({ tipo: "totem.sem_sinal", prioridade: "urgente" });
    expect(a[1]!.texto).toContain(`${t.nome} continua sem sinal: o último contato foi ontem às 21:00.`);
    expect([...a[1]!.para_cargos].sort()).toEqual([...PARA_O_SINAL_DO_TOTEM].sort());
    expect(a[1]!.dados).toMatchObject({ lembrete: "2027-01-16" });
    // No outro dia, outro lembrete (com a data).
    await vigiarSinalDosTotens(db, { agora: em("2027-01-17T09:03") });
    await vigiarSinalDosTotens(db, { agora: em("2027-01-17T09:30") });
    a = await avisos(t.id);
    expect(a).toHaveLength(3);
    expect(a[2]!.texto).toContain("o último contato foi 15/01 às 21:00.");
    // Um episódio só, com os dois lembretes.
    expect(await episodios(t.id)).toHaveLength(1);
    const lembretes = (await sql<{ dia: string }>`SELECT to_char(dia, 'YYYY-MM-DD') AS dia FROM totem_sem_sinal_lembrete l JOIN totem_sem_sinal e ON e.id = l.episodio_id WHERE e.totem_id = ${t.id} ORDER BY dia`.execute(db)).rows;
    expect(lembretes.map((x) => x.dia)).toEqual(["2027-01-16", "2027-01-17"]);
  });

  it("quando, no texto: hoje, ontem ou a data (pelo dia da loja)", () => {
    const fuso = "America/Sao_Paulo";
    const agora = em("2027-01-16T00:30");
    expect(quandoNaLoja(em("2027-01-16T00:10"), agora, fuso)).toBe("às 00:10");
    expect(quandoNaLoja(em("2027-01-15T23:50"), agora, fuso)).toBe("ontem às 23:50");
    expect(quandoNaLoja(em("2027-01-14T22:15"), agora, fuso)).toBe("14/01 às 22:15");
    expect(quandoNaLoja(em("2026-12-31T22:15"), em("2027-01-01T08:00"), fuso)).toBe("ontem às 22:15");
  });
});

describe("gestão: o sinal e a última conexão na lista (papel erp_app)", () => {
  it("esperando, com sinal, sem sinal; \"há X min\" pelo relógio do banco", async () => {
    const t = await totemPareado();
    const achar = async () => (await listarTotens(app, socio)).find((x) => x.id === t.id)!;
    expect(await achar()).toMatchObject({ situacao: "pareado", sinal: "esperando", ultimaConexaoEm: null, ultimaConexaoHaMinutos: null });
    const b = await registrarBatimentoDoTotem(totemDb, t.token, { unidadeId });
    expect(await achar()).toMatchObject({ sinal: "conectado", ultimaConexaoEm: b.ultimaEm, ultimaConexaoHaMinutos: 0 });
    await conexaoEm(t.id, new Date(Date.now() - 10 * 60_000 - 5000));
    expect(await achar()).toMatchObject({ sinal: "sem_sinal", ultimaConexaoHaMinutos: 10 });
    await revogarTotem(app, socio, t.id);
    expect(await achar()).toMatchObject({ situacao: "revogado", sinal: null });
  });

  it("o texto da última conexão", () => {
    expect(textoDaUltimaConexao(null)).toBe("Ainda não se conectou.");
    expect(textoDaUltimaConexao(0)).toBe("Última conexão: há menos de 1 min.");
    expect(textoDaUltimaConexao(7)).toBe("Última conexão: há 7 min.");
    expect(textoDaUltimaConexao(125)).toBe("Última conexão: há 2 h.");
    expect(textoDaUltimaConexao(3 * 24 * 60)).toBe("Última conexão: há 3 dias.");
  });
});

describe("cada papel só com o que precisa (migração 0121)", () => {
  const funcao = async (papel: string, f: string) => (await sql<{ ok: boolean }>`SELECT has_function_privilege(${papel}, ${f}::regprocedure, 'EXECUTE') AS ok`.execute(db)).rows[0]!.ok;
  const tabela = async (papel: string, t: string, priv: string) => (await sql<{ ok: boolean }>`SELECT has_table_privilege(${papel}, ${t}, ${priv}) AS ok`.execute(db)).rows[0]!.ok;
  const coluna = async (papel: string, t: string, c: string, priv: string) =>
    (await sql<{ ok: boolean }>`SELECT has_column_privilege(${papel}, ${t}, ${c}, ${priv}) AS ok`.execute(db)).rows[0]!.ok;

  it("worker: só a vigia sem instante (nenhuma tabela do totem, nem a batida, nem a regra com instante)", async () => {
    expect(await funcao("erp_worker", "totem_sinal_vigiar()")).toBe(true);
    expect(await funcao("erp_worker", "totem_sinal_vigiar_em(timestamptz)")).toBe(false);
    expect(await funcao("erp_worker", "totem_batimento(text)")).toBe(false);
    for (const t of ["totem", "totem_codigo", "totem_tentativa", "totem_conexao", "totem_sem_sinal", "totem_sem_sinal_lembrete"])
      for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await tabela("erp_worker", t, p), `${t} ${p}`).toBe(false);
    await expect(sql`SELECT * FROM totem_conexao`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_sem_sinal`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_batimento(${"a".repeat(64)})`.execute(worker)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_sinal_vigiar_em(now() + interval '1 day')`.execute(worker)).rejects.toThrow(negado);
  });

  it("totem: só a batida (e as do pareamento); nenhuma tabela, nem a vigia", async () => {
    expect(await funcao("erp_totem", "totem_batimento(text)")).toBe(true);
    expect(await funcao("erp_totem", "totem_sinal_vigiar()")).toBe(false);
    expect(await funcao("erp_totem", "totem_sinal_vigiar_em(timestamptz)")).toBe(false);
    for (const t of ["totem_conexao", "totem_sem_sinal", "totem_sem_sinal_lembrete"]) for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await tabela("erp_totem", t, p), `${t} ${p}`).toBe(false);
    await expect(sql`SELECT * FROM totem_sinal_vigiar()`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_conexao`.execute(totemDb)).rejects.toThrow(negado);
  });

  it("gestão: só LÊ a última conexão e, dos episódios, o número e o fim; não grava nem executa as funções", async () => {
    expect(await coluna("erp_app", "totem_conexao", "ultima_em", "SELECT")).toBe(true);
    for (const p of ["INSERT", "UPDATE", "DELETE"]) expect(await tabela("erp_app", "totem_conexao", p), p).toBe(false);
    expect(await coluna("erp_app", "totem_sem_sinal", "id", "SELECT")).toBe(true);
    expect(await coluna("erp_app", "totem_sem_sinal", "fim_em", "SELECT")).toBe(true);
    for (const c of ["totem_id", "ultimo_sinal_em", "aberto_em", "fim", "sinal_de_volta_em"]) expect(await coluna("erp_app", "totem_sem_sinal", c, "SELECT"), c).toBe(false);
    for (const p of ["INSERT", "UPDATE", "DELETE"]) expect(await tabela("erp_app", "totem_sem_sinal", p), p).toBe(false);
    for (const p of ["SELECT", "INSERT", "UPDATE", "DELETE"]) expect(await tabela("erp_app", "totem_sem_sinal_lembrete", p), p).toBe(false);
    for (const f of ["totem_batimento(text)", "totem_sinal_vigiar()", "totem_sinal_vigiar_em(timestamptz)"]) expect(await funcao("erp_app", f), f).toBe(false);
    await expect(sql`INSERT INTO totem_conexao (totem_id, ultima_em) VALUES (1, now())`.execute(app)).rejects.toThrow(negado);
    await expect(sql`SELECT * FROM totem_sinal_vigiar()`.execute(app)).rejects.toThrow(negado);
  });

  it("as funções: a batida e a vigia SECURITY DEFINER; a regra com instante não; caminho de busca fixo; nenhuma para PUBLIC nem para a loja", async () => {
    const r = (
      await sql<{ f: string; definer: boolean; config: string[]; publico: boolean; loja: boolean }>`
        SELECT p.proname AS f, p.prosecdef AS definer, p.proconfig AS config, has_function_privilege('public', p.oid, 'EXECUTE') AS publico,
          has_function_privilege('erp_loja', p.oid, 'EXECUTE') AS loja
        FROM pg_proc p WHERE p.oid IN ('totem_batimento(text)'::regprocedure, 'totem_sinal_vigiar()'::regprocedure, 'totem_sinal_vigiar_em(timestamptz)'::regprocedure)
        ORDER BY 1`.execute(db)
    ).rows;
    const fixo = ["search_path=pg_catalog, public, pg_temp"];
    expect(r).toEqual([
      { f: "totem_batimento", definer: true, config: fixo, publico: false, loja: false },
      { f: "totem_sinal_vigiar", definer: true, config: fixo, publico: false, loja: false },
      { f: "totem_sinal_vigiar_em", definer: false, config: fixo, publico: false, loja: false },
    ]);
  });
});
