/**
 * Clube E-MOTION, parte 2 (decisão 0072; adendo da 0024): só os sócios (sócio investidor e sócio gerente) e o programador
 * mudam o Clube; o administrador e o gerente (não sócio) só veem, e a recusa fica na auditoria. Uma troca das regras pode
 * ser agendada (de 5 minutos a 90 dias à frente, no relógio da loja) e cancelada antes de valer; uma por vez. Os pontos
 * começam desligados (respostas do responsável de 22/12/2026). Contra PostgreSQL real, só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  agendarCampanha,
  cancelarCampanha,
  cancelarTrocaAgendada,
  cpfFicticio,
  criarUsuario,
  ErroDeRegra,
  salvarPremio,
  salvarPresente,
  salvarRegrasDoClube,
  SENHA_DE_TESTE,
  verClube,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados, versaoDoClubeDaquiA } from "./apoio";

let db: Banco;
/** Outra conexão, para as disputas. */
let outroDb: Banco;
let dono: Ator;
let socio: Ator;
let programador: Ator;
let administrador: Ator;
let gerente: Ator;
const s = randomUUID().slice(0, 6);
const TODO_DIA = [1, 2, 3, 4, 5, 6, 7].map((dia) => ({ dia, modo: "todo_horario", inicio: null, fim: null }));
const REGRAS = { ligado: false, descontoPb: 1000, todasAsCategorias: true, categorias: [], tetoDescontoCentavos: null, horarios: TODO_DIA };

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}
const vigente = async () => (await sql<{ id: number; desconto_pb: number }>`SELECT id, desconto_pb FROM clube_regras_versao WHERE id = clube_versao_vigente()`.execute(db)).rows[0]!;
/** "AAAA-MM-DDTHH:MM" no relógio da loja, daqui a `minutos`. */
const daquiA = async (minutos: number) =>
  (await sql<{ v: string }>`SELECT to_char((clock_timestamp() + make_interval(mins => ${minutos})) AT TIME ZONE u.fuso_horario, 'YYYY-MM-DD"T"HH24:MI') AS v FROM site_unidade u`.execute(db)).rows[0]!.v;
/** Cancela, como sócio, a troca agendada que sobrou (os outros arquivos dividem o banco). */
async function semAgendada() {
  const a = (await verClube(db, socio)).agendada;
  if (a) await cancelarTrocaAgendada(db, socio, { versaoId: a.versaoId, motivo: "limpeza do teste" });
}

beforeAll(async () => {
  db = bancoDeTeste();
  outroDb = bancoDeTeste();
  await prepararDados(db);
  dono = await atorDoCargo(db, "dono");
  socio = await atorDoCargo(db, "gerente_geral");
  administrador = await atorDoCargo(db, "administrador");
  gerente = await atorDoCargo(db, "gerente");
  const login = `prog.clube.${s}`;
  await criarUsuario(db, dono, { cpf: cpfFicticio(), nome: `Programador Clube ${s}`, login, senha: SENHA_DE_TESTE, cargo: "programador" });
  programador = await atorDoCargo(db, "programador", login);
  await semAgendada();
});
afterAll(async () => {
  await semAgendada();
  await salvarRegrasDoClube(db, socio, REGRAS);
  await outroDb.destroy();
  await db.destroy();
});

describe("só os sócios (e o programador) mudam o Clube", () => {
  it("administrador e gerente veem e recebem 'sem permissão' em toda mudança, com a recusa na auditoria; nada muda", async () => {
    const antes = await vigente();
    for (const quem of [administrador, gerente]) {
      expect((await verClube(db, quem)).regras.horarios).toHaveLength(7);
      const daquiAUmaHora = await daquiA(60);
      // Uma de cada vez (a promessa só nasce quando vai ser esperada).
      for (const p of [
        () => salvarRegrasDoClube(db, quem, { descontoPb: 4000 }),
        () => salvarRegrasDoClube(db, quem, { descontoPb: 4000, valeAPartirDe: daquiAUmaHora }),
        () => cancelarTrocaAgendada(db, quem, { versaoId: antes.id, motivo: "tentativa" }),
        () => salvarPremio(db, quem, { nome: "X", pontos: 1 }),
        () => salvarPresente(db, quem, { tipo: "aniversario" }),
        () => agendarCampanha(db, quem, {}),
        () => cancelarCampanha(db, quem, {}),
      ])
        expect((await erroDe(p())).codigo).toBe("sem_permissao");
      const recusa = (
        await sql<{ acao: string; resultado: string }>`SELECT acao, resultado FROM auditoria WHERE usuario_id = ${quem.usuarioId} AND alvo_tipo = 'clube_regras' ORDER BY id DESC LIMIT 1`.execute(db)
      ).rows[0];
      expect(recusa).toEqual({ acao: "clube.gerenciar", resultado: "recusado" });
    }
    expect(await vigente()).toEqual(antes);
  });

  it("sócio investidor, sócio gerente e programador mudam; cada um grava uma versão nova", async () => {
    for (const [quem, pb] of [[dono, 1100], [socio, 1200], [programador, 1300]] as const) {
      await salvarRegrasDoClube(db, quem, { ...REGRAS, descontoPb: pb });
      expect((await vigente()).desconto_pb).toBe(pb);
    }
    await salvarRegrasDoClube(db, socio, REGRAS);
  });
});

describe("agendar a troca das regras", () => {
  it("vale só a partir da hora marcada; antes disso valem as regras de agora; uma por vez; cancelar volta a tela às regras de agora", async () => {
    await salvarRegrasDoClube(db, socio, REGRAS);
    const agora = await vigente();
    const quando = await daquiA(60);
    const r = await salvarRegrasDoClube(db, socio, { ...REGRAS, descontoPb: 2500, valeAPartirDe: quando });
    // O painel mostra separado o que vale agora (as abas) e a troca agendada (revisão do PR 371, item 4).
    expect(r.descontoPb).toBe(agora.desconto_pb);
    expect(await vigente()).toEqual(agora);
    const painel = await verClube(db, socio);
    expect(painel.regras.descontoPb).toBe(agora.desconto_pb);
    // A linha das regras também não recebe os valores da troca (revisão do PR 371, item 4).
    expect((await sql<{ d: number }>`SELECT desconto_pb AS d FROM clube_regras`.execute(db)).rows[0]!.d).toBe(agora.desconto_pb);
    expect(painel.agendada).toMatchObject({ numero: expect.any(Number), regras: { descontoPb: 2500, ligado: false, todasAsCategorias: true } });
    const agendada = (await sql<{ id: number; local: string }>`SELECT v.id, to_char(v.vale_desde AT TIME ZONE u.fuso_horario, 'YYYY-MM-DD"T"HH24:MI') AS local
      FROM clube_regras_versao v, site_unidade u WHERE v.id = ${painel.agendada!.versaoId}`.execute(db)).rows[0]!;
    expect(agendada.local).toBe(quando);
    // Outra troca com uma agendada esperando: recusada (agora ou agendada); o limite de campanhas segue livre.
    for (const d of [{ descontoPb: 3000 }, { descontoPb: 3000, valeAPartirDe: await daquiA(120) }])
      expect((await erroDe(salvarRegrasDoClube(db, socio, d))).message).toMatch(/^Já há uma troca agendada para \d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}\. Cancele/);
    expect((await salvarRegrasDoClube(db, socio, { campanhasPorSemana: 3 })).campanhasPorSemana).toBe(3);
    // Cancelar: motivo obrigatório; a troca nunca vale; a tela volta ao que vale agora; tudo na auditoria.
    expect((await erroDe(cancelarTrocaAgendada(db, socio, { versaoId: agendada.id }))).codigo).toBe("dados_invalidos");
    const volta = await cancelarTrocaAgendada(db, socio, { versaoId: agendada.id, motivo: "Promoção adiada" });
    expect(volta.descontoPb).toBe(agora.desconto_pb);
    expect((await verClube(db, socio)).agendada).toBeNull();
    expect((await erroDe(cancelarTrocaAgendada(db, socio, { versaoId: agendada.id, motivo: "de novo" }))).codigo).toBe("nao_encontrado");
    expect((await sql<{ motivo: string; por: number }>`SELECT motivo, por FROM clube_regras_versao_cancelada WHERE versao_id = ${agendada.id}`.execute(db)).rows).toEqual([{ motivo: "Promoção adiada", por: socio.usuarioId }]);
    const aud = (await sql<{ op: string }>`SELECT detalhes->>'operacao' AS op FROM auditoria WHERE usuario_id = ${socio.usuarioId} AND alvo_tipo = 'clube_regras' ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!;
    expect(aud.op).toBe("cancelar_troca_agendada");
    // Depois de cancelar, dá para salvar de novo.
    await salvarRegrasDoClube(db, socio, { ...REGRAS, descontoPb: 1500 });
    expect((await vigente()).desconto_pb).toBe(1500);
    await salvarRegrasDoClube(db, socio, REGRAS);
  });

  it("de 5 minutos a 90 dias à frente, num horário que existe no relógio da loja; só troca de desconto, pontos ou horário", async () => {
    const msg = async (d: Record<string, unknown>) => (await erroDe(salvarRegrasDoClube(db, socio, d))).message;
    expect(await msg({ descontoPb: 900, valeAPartirDe: await daquiA(2) })).toMatch(/pelo menos 5 minutos/);
    expect(await msg({ descontoPb: 900, valeAPartirDe: await daquiA(91 * 24 * 60) })).toMatch(/no máximo 90 dias/);
    expect(await msg({ descontoPb: 900, valeAPartirDe: "2026-02-30T10:00" })).toMatch(/inválidos/);
    expect(await msg({ campanhasPorSemana: 2, valeAPartirDe: await daquiA(60) })).toMatch(/Só dá para agendar/);
    // Agendar junto com o limite de campanhas: recusado, e nada muda (nem o limite, nem a auditoria, nem uma versão nova).
    const limite = (await verClube(db, socio)).regras.campanhasPorSemana;
    const versoes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_regras_versao`.execute(db)).rows[0]!.n;
    const auditoria = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'clube_regras'`.execute(db)).rows[0]!.n;
    expect(await msg({ descontoPb: 900, campanhasPorSemana: limite === 7 ? 6 : limite + 1, valeAPartirDe: await daquiA(60) })).toMatch(/O limite de campanhas não se agenda/);
    expect((await verClube(db, socio)).regras.campanhasPorSemana).toBe(limite);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_regras_versao`.execute(db)).rows[0]!.n).toBe(versoes);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE alvo_tipo = 'clube_regras'`.execute(db)).rows[0]!.n).toBe(auditoria);
    expect((await verClube(db, socio)).agendada).toBeNull();
  });

  it("quando chega a hora, a troca vale sozinha; o banco não deixa cancelar o que já começou nem mudar uma versão", async () => {
    const v = await versaoDoClubeDaquiA(db, 1, { ligado: false, descontoPb: 1700, horarios: TODO_DIA });
    expect((await vigente()).id).not.toBe(v);
    await new Promise((ok) => setTimeout(ok, 1300));
    expect((await vigente()).id).toBe(v);
    await expect(sql`INSERT INTO clube_regras_versao_cancelada (versao_id, por, motivo) VALUES (${v}, ${socio.usuarioId}, 'tarde demais')`.execute(db)).rejects.toThrow(/ainda não começou/);
    await expect(sql`UPDATE clube_regras_versao SET vale_desde = clock_timestamp() + interval '1 day' WHERE id = ${v}`.execute(db)).rejects.toThrow(/não pode ser/);
    await salvarRegrasDoClube(db, socio, REGRAS);
  });
});

describe("revisão do PR 371", () => {
  it("item 1: a troca cancelada nunca vale, nem quando chega a hora dela", async () => {
    await salvarRegrasDoClube(db, socio, REGRAS);
    const antes = await vigente();
    const v = await versaoDoClubeDaquiA(db, 2, { ligado: false, descontoPb: 4400, horarios: TODO_DIA });
    expect((await verClube(db, socio)).agendada?.versaoId).toBe(v);
    await cancelarTrocaAgendada(db, socio, { versaoId: v, motivo: "Desistimos" });
    await new Promise((ok) => setTimeout(ok, 2500));
    const depois = await vigente();
    expect(depois.id).not.toBe(v);
    expect(depois).toEqual(antes);
    expect((await verClube(db, socio)).regras.descontoPb).toBe(antes.desconto_pb);
  });

  it("item 4: quando a troca agendada começa a valer, as abas mostram ela; mudar só os pontos depois não desfaz a troca", async () => {
    await salvarRegrasDoClube(db, socio, REGRAS);
    const v = await versaoDoClubeDaquiA(db, 1, { ligado: false, descontoPb: 1900, horarios: TODO_DIA });
    await new Promise((ok) => setTimeout(ok, 1300));
    expect((await vigente()).id).toBe(v);
    expect((await verClube(db, socio)).regras.descontoPb).toBe(1900);
    await salvarRegrasDoClube(db, socio, { pontosPorReal: 2, pontosValidadeMeses: 12 });
    const r = (await sql<{ desconto_pb: number; pontos_por_real: number }>`SELECT desconto_pb, pontos_por_real FROM clube_regras_versao WHERE id = clube_versao_vigente()`.execute(db)).rows[0]!;
    expect(r).toEqual({ desconto_pb: 1900, pontos_por_real: 2 });
    await salvarRegrasDoClube(db, socio, { ...REGRAS, pontosPorReal: 0 });
  });

  it("item 6: o banco confere o agendamento: nada no passado, de 5 minutos a 90 dias, uma troca pendente por vez", async () => {
    await salvarRegrasDoClube(db, socio, REGRAS);
    const inserir = (quando: ReturnType<typeof sql>) =>
      sql`INSERT INTO clube_regras_versao (vale_desde, ligado, desconto_pb, todas_as_categorias, pontos_por_real, horarios)
        VALUES (${quando}, false, 800, true, 0, ${JSON.stringify(TODO_DIA)}::jsonb) RETURNING id`.execute(db);
    await expect(inserir(sql`now() - interval '1 minute'`)).rejects.toThrow(/no passado/);
    await expect(inserir(sql`clock_timestamp() + interval '2 minutes'`)).rejects.toThrow(/fora do prazo/);
    await expect(inserir(sql`clock_timestamp() + interval '91 days'`)).rejects.toThrow(/fora do prazo/);
    const ok = (await inserir(sql`clock_timestamp() + interval '1 hour'`)).rows[0] as { id: number };
    // Com uma esperando a hora: nenhuma outra, nem para já.
    await expect(inserir(sql`clock_timestamp()`)).rejects.toThrow(/Já há uma troca do Clube agendada/);
    await expect(inserir(sql`clock_timestamp() + interval '2 hours'`)).rejects.toThrow(/Já há uma troca do Clube agendada/);
    await cancelarTrocaAgendada(db, socio, { versaoId: ok.id, motivo: "fim do teste" });
    // Cancelada, dá para gravar de novo.
    await expect(inserir(sql`clock_timestamp()`)).resolves.toBeDefined();
    await salvarRegrasDoClube(db, socio, REGRAS);
  });

  it("item 8: duas trocas agendadas salvas ao mesmo tempo (duas conexões): uma entra, a outra é recusada; uma pendente só", async () => {
    await salvarRegrasDoClube(db, socio, REGRAS);
    const [a, b] = [await daquiA(60), await daquiA(90)];
    const r = await Promise.allSettled([
      salvarRegrasDoClube(db, socio, { ...REGRAS, descontoPb: 2100, valeAPartirDe: a }),
      salvarRegrasDoClube(outroDb, socio, { ...REGRAS, descontoPb: 2200, valeAPartirDe: b }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as Error).message).toMatch(/^Já há uma troca agendada para/);
    const pendentes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM clube_regras_versao v WHERE v.vale_desde > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM clube_regras_versao_cancelada c WHERE c.versao_id = v.id)`.execute(db)).rows[0]!.n;
    expect(pendentes).toBe(1);
    await semAgendada();
  });
});

describe("pontos desligados até os sócios definirem (H13 a H15, 22/12/2026)", () => {
  it("o padrão das regras é 0 ponto por real", async () => {
    expect((await sql<{ d: string }>`SELECT column_default AS d FROM information_schema.columns WHERE table_name = 'clube_regras' AND column_name = 'pontos_por_real'`.execute(db)).rows[0]!.d).toBe("0");
  });
});
