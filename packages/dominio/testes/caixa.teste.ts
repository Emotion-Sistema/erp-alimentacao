/**
 * Sessão de caixa (E17 parte 1; RC-13 §1 e §4; decisão 0038), contra PostgreSQL real: abrir com o fundo
 * contado por cédula, uma sessão por operador e por terminal (também ao mesmo tempo), lista do início do
 * turno, diferença para o último fechamento, sangria e suprimento autorizados, gaveta cheia, fechamento às
 * cegas e nada apagado.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  SENHA_DE_TESTE,
  abrirCaixa,
  criarTerminal,
  criarUsuario,
  fecharCaixa,
  lancarMovimentoDoCaixa,
  lerAjustesDoCaixa,
  salvarAjustesDoCaixa,
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-caixa-${sufixo}-${++n}`;
const sup = { login: `cx.sup.${sufixo}`, senha: SENHA_DE_TESTE };

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

/** Um operador de caixa novo (cada teste com o seu: a sessão é por operador). */
async function novoCaixa(): Promise<Ator> {
  const login = `cx.${sufixo}.${++n}`;
  await criarUsuario(db, gerente, { nome: `Caixa ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  return atorDoCargo(db, "caixa", login);
}
/** Um terminal novo da loja (cada teste com o seu). */
const novoTerminal = async () => (await criarTerminal(db, gerente, { nome: `T ${sufixo} ${++n}` })).id;
const lista = async (quem: Ator) => (await situacaoDoCaixa(db, quem)).checklist;
async function abrir(quem: Ator, terminalId: number, fundo: Record<string, number> = { "5000": 2, "1000": 5 }, extra: Record<string, unknown> = {}) {
  return abrirCaixa(db, quem, { terminalId, fundo, checklist: await lista(quem), chave: ch(), ...extra });
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, gerente, { nome: `Sup Cx ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
});
afterAll(() => db.destroy());

describe("abrir o caixa", () => {
  it("soma o fundo contado por cédula, registra operador, terminal e lista; só o caixa opera", async () => {
    const caixa = await novoCaixa();
    const t = await novoTerminal();
    const s = await abrir(caixa, t, { "20000": 1, "5000": 1, "25": 4 });
    expect(s.sessao).toMatchObject({ terminal: { id: t }, fundoCentavos: 25100, movimentos: [], gavetaCheia: false });
    const linha = (await sql<{ operador_id: number; fundo_detalhe: unknown; checklist: unknown }>`SELECT operador_id, fundo_detalhe, checklist FROM caixa_sessao WHERE id = ${s.sessao!.id}`.execute(db)).rows[0]!;
    expect(linha).toEqual({ operador_id: caixa.usuarioId, fundo_detalhe: { "20000": 1, "5000": 1, "25": 4 }, checklist: s.checklist });
    expect((await situacaoDoCaixa(db, caixa)).terminais.find((x) => x.id === t)!.ocupadoPor).toBe(caixa.nome);
    // Atendente e gerente não operam o caixa (ação exclusiva do cargo de caixa).
    expect((await erroDe(situacaoDoCaixa(db, atendente))).codigo).toBe("sem_permissao");
    expect((await erroDe(abrir(gerente, t))).codigo).toBe("sem_permissao");
  });

  it("repetir com a mesma chave devolve a mesma sessão (toque duplo)", async () => {
    const caixa = await novoCaixa();
    const t = await novoTerminal();
    const dados = { terminalId: t, fundo: { "1000": 3 }, checklist: await lista(caixa), chave: ch() };
    const [a, b] = await Promise.all([abrirCaixa(db, caixa, dados), abrirCaixa(db, caixa, dados)]);
    expect(a.sessao!.id).toBe(b.sessao!.id);
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM caixa_sessao WHERE operador_id = ${caixa.usuarioId}`.execute(db)).rows[0]!.n).toBe("1");
  });

  it("um caixa por operador e um por terminal, também quando dois abrem ao mesmo tempo", async () => {
    const [c1, c2, c3] = [await novoCaixa(), await novoCaixa(), await novoCaixa()];
    const [t1, t2] = [await novoTerminal(), await novoTerminal()];
    await abrir(c1, t1);
    expect((await erroDe(abrir(c1, t2))).message).toMatch(/já tem um caixa aberto/);
    expect((await erroDe(abrir(c2, t1))).message).toMatch(/já está aberto por/);
    const lc = await lista(c2);
    const r = await Promise.allSettled([
      abrirCaixa(db, c2, { terminalId: t2, fundo: {}, checklist: lc, chave: ch() }),
      abrirCaixa(db, c3, { terminalId: t2, fundo: {}, checklist: lc, chave: ch() }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    const falhou = r.find((x) => x.status === "rejected") as PromiseRejectedResult;
    expect(falhou.reason).toBeInstanceOf(ErroDeRegra);
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM caixa_sessao WHERE terminal_id = ${t2} AND fechada_em IS NULL`.execute(db)).rows[0]!.n).toBe("1");
  });

  it("a lista do início do turno precisa ser a de agora; cédula que não existe é recusada", async () => {
    const caixa = await novoCaixa();
    const t = await novoTerminal();
    expect((await erroDe(abrirCaixa(db, caixa, { terminalId: t, fundo: {}, checklist: [], chave: ch() }))).message).toMatch(/lista do início do turno mudou/);
    expect((await erroDe(abrirCaixa(db, caixa, { terminalId: t, fundo: { "300": 1 }, checklist: await lista(caixa), chave: ch() }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(abrirCaixa(db, caixa, { terminalId: t, fundo: { "500": -1 }, checklist: await lista(caixa), chave: ch() }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(abrirCaixa(db, caixa, { terminalId: t, fundo: { "500": 1.5 }, checklist: await lista(caixa), chave: ch() }))).codigo).toBe("dados_invalidos");
  });
});

describe("sangria e suprimento", () => {
  it("pedem supervisor ou gerente da loja, outra pessoa, com a senha certa; ficam registrados", async () => {
    const caixa = await novoCaixa();
    await abrir(caixa, await novoTerminal(), { "5000": 4 });
    const mov = (extra: Record<string, unknown>) => lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 5000, motivo: "Gaveta cheia", chave: ch(), ...extra });
    expect((await erroDe(mov({ autorizacao: { login: sup.login, senha: "errada-123456" } }))).message).toMatch(/incorretos/);
    expect((await erroDe(mov({ autorizacao: { login: "atendente", senha: SENHA_DE_TESTE } }))).message).toMatch(/Só o supervisor ou o gerente/);
    expect((await erroDe(mov({ autorizacao: { login: caixa.login, senha: SENHA_DE_TESTE } }))).message).toMatch(/outra pessoa/);
    const s = await mov({ autorizacao: sup });
    expect(s.sessao!.movimentos).toEqual([expect.objectContaining({ tipo: "sangria", valorCentavos: 5000, motivo: "Gaveta cheia", autorizadoPor: `Sup Cx ${sufixo}` })]);
    const sup2 = await lancarMovimentoDoCaixa(db, caixa, { tipo: "suprimento", valorCentavos: 2000, motivo: "Troco miúdo", autorizacao: { login: "gerente.geral", senha: SENHA_DE_TESTE }, chave: ch() });
    expect(sup2.sessao!.movimentos.map((m) => m.tipo)).toEqual(["sangria", "suprimento"]);
    const rec = await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'caixa.autorizar' AND resultado = 'recusado' AND detalhes->>'pedidoPor' = ${String(caixa.usuarioId)}`.execute(db);
    expect(Number(rec.rows[0]!.n)).toBeGreaterThanOrEqual(2);
  });

  it("sangria maior do que a gaveta é recusada; repetir a mesma chave não lança de novo", async () => {
    const caixa = await novoCaixa();
    await abrir(caixa, await novoTerminal(), { "5000": 1 });
    expect((await erroDe(lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 5001, motivo: "Teste", autorizacao: sup, chave: ch() }))).message).toMatch(/maior do que o dinheiro/);
    const d = { tipo: "sangria", valorCentavos: 3000, motivo: "Cofre", autorizacao: sup, chave: ch() };
    await Promise.all([lancarMovimentoDoCaixa(db, caixa, d), lancarMovimentoDoCaixa(db, caixa, d)]);
    const s = await situacaoDoCaixa(db, caixa);
    expect(s.sessao!.movimentos).toHaveLength(1);
    // Sem caixa aberto não lança.
    expect((await erroDe(lancarMovimentoDoCaixa(db, await novoCaixa(), { ...d, chave: ch() }))).message).toMatch(/Abra o caixa/);
  });

  it("gaveta acima do limite da casa sugere sangria, sem dizer quanto há", async () => {
    const caixa = await novoCaixa();
    const antes = await lerAjustesDoCaixa(db, gerente);
    try {
      await salvarAjustesDoCaixa(db, gerente, { limiteGavetaCentavos: 10000, checklist: antes.checklist });
      const s = await abrir(caixa, await novoTerminal(), { "5000": 2 });
      expect(s.sessao!.gavetaCheia).toBe(false);
      const s2 = await lancarMovimentoDoCaixa(db, caixa, { tipo: "suprimento", valorCentavos: 1, motivo: "Moeda", autorizacao: sup, chave: ch() });
      expect(s2.sessao!.gavetaCheia).toBe(true);
      expect(JSON.stringify(s2)).not.toMatch(/10001/);
    } finally {
      await salvarAjustesDoCaixa(db, gerente, { limiteGavetaCentavos: antes.limiteGavetaCentavos, checklist: antes.checklist });
    }
  });
});

describe("fechar o caixa", () => {
  it("às cegas: não diz o esperado; o troco que fica vale para a próxima abertura do terminal", async () => {
    const caixa = await novoCaixa();
    const t = await novoTerminal();
    await abrir(caixa, t, { "5000": 2 });
    expect((await erroDe(fecharCaixa(db, caixa, { contado: { "5000": 1 }, deixado: { "5000": 2 }, chave: ch() }))).message).toMatch(/troco que fica/);
    const fim = await fecharCaixa(db, caixa, { contado: { "5000": 3, "1000": 2 }, deixado: { "5000": 1, "1000": 2 }, chave: ch() });
    expect(Object.keys(fim)).toEqual(["sessaoId"]);
    expect((await situacaoDoCaixa(db, caixa)).sessao).toBeNull();
    // Próxima abertura do terminal: fundo diferente do deixado (R$ 70,00) pede o motivo.
    const outro = await novoCaixa();
    const e = await erroDe(abrir(outro, t, { "5000": 1 }));
    expect(e.message).toMatch(/faltam R\$ 20,00/);
    const s = await abrir(outro, t, { "5000": 1 }, { justificativa: "Troco usado na padaria" });
    expect(s.sessao!.fundoCentavos).toBe(5000);
    const g = (await sql<{ anterior_centavos: number; justificativa: string }>`SELECT anterior_centavos, justificativa FROM caixa_sessao WHERE id = ${s.sessao!.id}`.execute(db)).rows[0]!;
    expect(g).toEqual({ anterior_centavos: 7000, justificativa: "Troco usado na padaria" });
  });

  it("fundo igual ao deixado abre sem motivo; fechar duas vezes com a mesma chave é uma vez só", async () => {
    const caixa = await novoCaixa();
    const t = await novoTerminal();
    await abrir(caixa, t, {});
    const d = { contado: { "1000": 4 }, deixado: { "1000": 4 }, chave: ch() };
    const [a, b] = await Promise.all([fecharCaixa(db, caixa, d), fecharCaixa(db, caixa, d)]);
    expect(a).toEqual(b);
    const s = await abrir(caixa, t, { "1000": 4 });
    expect(s.sessao).not.toBeNull();
    expect((await erroDe(fecharCaixa(db, await novoCaixa(), { contado: {}, deixado: {}, chave: ch() }))).message).toMatch(/Não há caixa aberto/);
  });

  it("nada se apaga: a sessão só muda ao fechar, uma vez", async () => {
    const caixa = await novoCaixa();
    const s = await abrir(caixa, await novoTerminal());
    const id = s.sessao!.id;
    await expect(sql`UPDATE caixa_sessao SET fundo_centavos = 1 WHERE id = ${id}`.execute(db)).rejects.toThrow(/só muda uma vez/);
    await expect(sql`DELETE FROM caixa_sessao WHERE id = ${id}`.execute(db)).rejects.toThrow(/não pode ser apagada/);
    await fecharCaixa(db, caixa, { contado: {}, deixado: {}, chave: ch() });
    await expect(sql`UPDATE caixa_sessao SET fechada_em = now() WHERE id = ${id}`.execute(db)).rejects.toThrow(/só muda uma vez/);
    await expect(sql`DELETE FROM caixa_fechamento WHERE sessao_id = ${id}`.execute(db)).rejects.toThrow();
  });
});

describe("ajustes do caixa", () => {
  it("só gerente, dono e administrador; terminal com nome repetido é recusado", async () => {
    const supervisor = await atorDoCargo(db, "supervisor", sup.login);
    expect((await erroDe(lerAjustesDoCaixa(db, supervisor))).codigo).toBe("sem_permissao");
    expect((await erroDe(salvarAjustesDoCaixa(db, await novoCaixa(), { limiteGavetaCentavos: 50000, checklist: [] }))).codigo).toBe("sem_permissao");
    const nome = `Rep ${sufixo}`;
    await criarTerminal(db, gerente, { nome });
    expect((await erroDe(criarTerminal(db, gerente, { nome: ` ${nome.toUpperCase()} ` }))).codigo).toBe("conflito");
    expect((await erroDe(salvarAjustesDoCaixa(db, gerente, { limiteGavetaCentavos: 999, checklist: [] }))).codigo).toBe("dados_invalidos");
  });
});
