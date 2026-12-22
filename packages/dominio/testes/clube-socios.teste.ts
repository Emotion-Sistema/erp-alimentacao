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
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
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
    // A tela (a linha das regras) mostra a troca salva; o que vale continua o de agora.
    expect(r.descontoPb).toBe(2500);
    expect(await vigente()).toEqual(agora);
    const painel = await verClube(db, socio);
    expect(painel.agendada).toMatchObject({ numero: expect.any(Number) });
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
    expect((await verClube(db, socio)).agendada).toBeNull();
  });

  it("quando chega a hora, a troca vale sozinha; o banco não deixa cancelar o que já começou nem mudar uma versão", async () => {
    const v = (await sql<{ id: number }>`INSERT INTO clube_regras_versao (vale_desde, ligado, desconto_pb, todas_as_categorias, pontos_por_real, horarios)
      VALUES (clock_timestamp() + interval '1 second', false, 1700, true, 0, ${JSON.stringify(TODO_DIA)}::jsonb) RETURNING id`.execute(db)).rows[0]!.id;
    expect((await vigente()).id).not.toBe(v);
    await new Promise((ok) => setTimeout(ok, 1300));
    expect((await vigente()).id).toBe(v);
    await expect(sql`INSERT INTO clube_regras_versao_cancelada (versao_id, por, motivo) VALUES (${v}, ${socio.usuarioId}, 'tarde demais')`.execute(db)).rejects.toThrow(/ainda não começou/);
    await expect(sql`UPDATE clube_regras_versao SET vale_desde = clock_timestamp() + interval '1 day' WHERE id = ${v}`.execute(db)).rejects.toThrow(/não pode ser/);
    await salvarRegrasDoClube(db, socio, REGRAS);
  });
});

describe("pontos desligados até os sócios definirem (H13 a H15, 22/12/2026)", () => {
  it("o padrão das regras é 0 ponto por real", async () => {
    expect((await sql<{ d: string }>`SELECT column_default AS d FROM information_schema.columns WHERE table_name = 'clube_regras' AND column_name = 'pontos_por_real'`.execute(db)).rows[0]!.d).toBe("0");
  });
});
