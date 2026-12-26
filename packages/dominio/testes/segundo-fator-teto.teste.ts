/**
 * Segundo fator (Portão 3, revisão de segurança B, M5) contra PostgreSQL real: quem já tem a senha não tenta códigos para
 * sempre. Além dos 5 erros que bloqueiam 15 minutos, há o teto do dia (20 erros por pessoa, somando a entrada e o código no
 * caixa); passou dele, nem o código certo vale até amanhã ou até um sócio zerar o segundo fator. Cada bloqueio avisa os
 * sócios investidores e a pessoa (quem erra o código já acertou a senha). A recusa repetida vai uma vez por janela à
 * auditoria.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  chaveDoSegundoFatorDoDia,
  conferirCodigoDoAutenticador,
  confirmarSegundoFator,
  cpfFicticio,
  criarUsuario,
  entrar,
  ErroDeRegra,
  reiniciarSegundoFator,
  SEGUNDO_FATOR_MAX_ERROS_POR_DIA,
  TIPO_DO_AVISO_DO_SOCIO,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, codigoAgora, passarSegundoFator, prepararDados, segredoDoTeste } from "./apoio";

let db: Banco;
let unidadeId: number;
const origem = { ip: "127.0.0.1", agente: "teste" };
const SENHA = "uma-senha-longa-do-teto";

beforeAll(async () => {
  db = bancoDeTeste();
  ({ unidadeId } = await prepararDados(db));
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

let contador = 0;
/** Uma administradora com o segundo fator já configurado e uma sessão nova esperando o código. */
async function administradora(): Promise<{ id: number; login: string; pendente: Ator }> {
  const adm = await atorDoCargo(db, "administrador");
  const login = `teto.adm.${Date.now().toString(36)}.${++contador}`;
  const u = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Teto ${login}`, login, senha: SENHA, cargo: "administrador", unidadeId });
  await passarSegundoFator(db, (await entrar(db, { login, senha: SENHA }, origem)).ator);
  const pendente = (await entrar(db, { login, senha: SENHA }, origem)).ator;
  expect(pendente.segundoFator).toBe("pendente");
  return { id: u.id, login, pendente };
}
/** Passa o bloqueio de 15 minutos (o relógio do teste não espera). */
const passarOBloqueio = (id: number) => db.updateTable("usuario").set({ totp_bloqueado_ate: new Date(Date.now() - 1000), totp_ultimo_passo: null }).where("id", "=", id).execute();
const avisosDoSegundoFator = async (id: number, desde: string) =>
  (
    await sql<{ texto: string; motivo: string }>`
      SELECT texto, dados->>'motivo' AS motivo FROM aviso
      WHERE id > ${desde}::bigint AND tipo = ${TIPO_DO_AVISO_DO_SOCIO} AND dados->>'operacao' IN ('segundo_fator_bloqueado', 'segundo_fator_teto_do_dia')
        AND dados->'alvoId' = ${JSON.stringify(id)}::jsonb ORDER BY id`.execute(db)
  ).rows;
const ultimoAviso = async () => (await sql<{ id: string }>`SELECT coalesce(max(id), 0)::text AS id FROM aviso`.execute(db)).rows[0]!.id;

describe("segundo fator: teto do dia e aviso aos sócios (M5)", () => {
  it("o bloqueio de 15 minutos avisa os sócios investidores e a pessoa", async () => {
    const p = await administradora();
    const desde = await ultimoAviso();
    for (let i = 0; i < 4; i++) expect((await erroDe(confirmarSegundoFator(db, p.pendente, { codigo: "000000" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(confirmarSegundoFator(db, p.pendente, { codigo: "000000" }))).codigo).toBe("bloqueado");
    const avisos = await avisosDoSegundoFator(p.id, desde);
    // Um aviso por destinatário (os sócios investidores e a própria pessoa), todos do bloqueio.
    expect(avisos.length).toBeGreaterThanOrEqual(2);
    expect(new Set(avisos.map((a) => a.motivo))).toEqual(new Set(["bloqueio"]));
    expect(avisos[0]!.texto).toContain("já acertou a senha");
    const destinos = await sql<{ n: number }>`
      SELECT count(DISTINCT para_usuario_id)::int AS n FROM aviso WHERE id > ${desde}::bigint AND dados->>'operacao' = 'segundo_fator_bloqueado'
        AND dados->'alvoId' = ${JSON.stringify(p.id)}::jsonb AND para_usuario_id = ${p.id}`.execute(db);
    expect(destinos.rows[0]!.n).toBe(1);
  });

  it("20 erros no dia: tranca até amanhã (nem o código certo, nem pelo caixa); avisa; um sócio zera e volta a valer", async () => {
    const p = await administradora();
    const desde = await ultimoAviso();
    const rodadas = SEGUNDO_FATOR_MAX_ERROS_POR_DIA / 5;
    for (let rodada = 1; rodada <= rodadas; rodada++) {
      for (let i = 0; i < 4; i++) expect((await erroDe(confirmarSegundoFator(db, p.pendente, { codigo: "000000" }))).codigo).toBe("dados_invalidos");
      const e = await erroDe(confirmarSegundoFator(db, p.pendente, { codigo: "000000" }));
      expect(e.codigo).toBe("bloqueado");
      if (rodada < rodadas) expect(e.message).toMatch(/15 minutos/);
      else expect(e.message).toMatch(/hoje/);
      await passarOBloqueio(p.id);
    }
    // Passado o bloqueio de 15 minutos, o teto do dia continua: o código certo não é nem conferido.
    const segredo = segredoDoTeste(p.id)!;
    const sessaoNova = (await entrar(db, { login: p.login, senha: SENHA }, origem)).ator;
    const certo = await erroDe(confirmarSegundoFator(db, sessaoNova, { codigo: codigoAgora(segredo) }));
    expect([certo.codigo, certo.message]).toEqual(["bloqueado", expect.stringMatching(/hoje/)]);
    // O mesmo teto vale para o código digitado no aparelho do caixa (o desconto de funcionário, decisão 0062).
    const caixa = await erroDe(conferirCodigoDoAutenticador(db, p.id, codigoAgora(segredo), { contexto: {}, ip: null, pedidoPor: p.id }));
    expect([caixa.codigo, caixa.message]).toEqual(["bloqueado", expect.stringMatching(/hoje/)]);
    // Avisos: os bloqueios de 15 minutos (agrupados enquanto não vistos) e o teto do dia.
    const avisos = await avisosDoSegundoFator(p.id, desde);
    expect(avisos.map((a) => a.motivo)).toContain("teto_do_dia");
    expect(avisos.find((a) => a.motivo === "teto_do_dia")!.texto).toContain("20 códigos errados hoje");
    // A recusa repetida pelo teto vai uma vez por janela à auditoria.
    for (let i = 0; i < 5; i++) await erroDe(confirmarSegundoFator(db, sessaoNova, { codigo: "000000" }));
    const recusas = await sql<{ n: number }>`
      SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${p.id} AND acao = 'segundo_fator.confirmar' AND detalhes->>'motivo' = 'teto_do_dia'`.execute(db);
    expect(recusas.rows[0]!.n).toBe(1);
    // Um sócio investidor zera: o teto do dia volta a zero e, configurado de novo, o código vale.
    await reiniciarSegundoFator(db, await atorDoCargo(db, "dono"), p.id);
    const chave = await sql`SELECT 1 FROM limite_tentativa WHERE chave = ${chaveDoSegundoFatorDoDia(p.id)}`.execute(db);
    expect(chave.rows).toHaveLength(0);
    const depois = await passarSegundoFator(db, (await entrar(db, { login: p.login, senha: SENHA }, origem)).ator);
    expect(depois.segundoFator).toBe("ok");
  });

  it("o código certo não conta no teto do dia (só os erros)", async () => {
    const p = await administradora();
    const segredo = segredoDoTeste(p.id)!;
    for (let i = 0; i < 4; i++) await erroDe(confirmarSegundoFator(db, p.pendente, { codigo: "000000" }));
    await db.updateTable("usuario").set({ totp_ultimo_passo: null }).where("id", "=", p.id).execute();
    expect((await confirmarSegundoFator(db, p.pendente, { codigo: codigoAgora(segredo) })).segundoFator).toBe("ok");
    const linha = await sql<{ contagem: number }>`SELECT contagem FROM limite_tentativa WHERE chave = ${chaveDoSegundoFatorDoDia(p.id)}`.execute(db);
    expect(linha.rows.map((l) => l.contagem)).toEqual([4]);
  });

  it("30 códigos errados ao mesmo tempo: o teto do dia não passa (no máximo 5 conferidos, a contagem não se perde)", async () => {
    const p = await administradora();
    await Promise.allSettled(Array.from({ length: 30 }, () => confirmarSegundoFator(db, p.pendente, { codigo: "000000" })));
    const linha = await sql<{ contagem: number }>`SELECT contagem FROM limite_tentativa WHERE chave = ${chaveDoSegundoFatorDoDia(p.id)}`.execute(db);
    expect(linha.rows[0]!.contagem).toBeLessThanOrEqual(5);
    const conferidos = await sql<{ n: number }>`
      SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${p.id} AND acao = 'segundo_fator.confirmar' AND resultado = 'falhou'`.execute(db);
    expect(conferidos.rows[0]!.n).toBeLessThanOrEqual(5);
  });
});
