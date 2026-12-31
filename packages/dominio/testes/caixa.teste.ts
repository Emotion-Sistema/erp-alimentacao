/**
 * Sessão de caixa (E17 parte 1; RC-13 §1 e §4; decisão 0038), contra PostgreSQL real: abrir com o fundo
 * contado por cédula, uma sessão por operador e por terminal (também ao mesmo tempo), lista do início do
 * turno, diferença para o último fechamento, sangria e suprimento autorizados, gaveta cheia, fechamento às
 * cegas e nada apagado.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  SENHA_DE_TESTE,
  abrirCaixa,
  criarTerminal,
  ativarTerminal,
  cpfFicticio, criarUsuario,
  fecharCaixa,
  lancarMovimentoDoCaixa,
  lerAjustesDoCaixa,
  salvarAjustesDoCaixa,
  situacaoDoCaixa,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
/** Número de envelope novo (o número não se repete na loja). */
const env = () => `E${Date.now().toString(36)}${++n}`.slice(-20);
const ch = () => `teste-caixa-${sufixo}-${++n}`;
const sup = { login: `cx.sup.${sufixo}`, senha: SENHA_DE_TESTE };

/** Um operador de caixa novo (cada teste com o seu: a sessão é por operador). */
async function novoCaixa(): Promise<Ator> {
  const login = `cx.${sufixo}.${++n}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa ${sufixo} ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  return atorDoCargo(db, "caixa", login);
}
/** Um terminal novo da loja (cada teste com o seu); no fim do arquivo todos são desativados. */
const criados: number[] = [];
const novoTerminal = async () => {
  const id = (await criarTerminal(db, gerente, { nome: `T ${sufixo} ${++n}` })).id;
  criados.push(id);
  return id;
};
const lista = async (quem: Ator) => (await situacaoDoCaixa(db, quem)).checklist;
/** Uma loja nova, só deste arquivo; no fim do arquivo ela é apagada (com os terminais e os horários dela). */
const lojasDoTeste: number[] = [];
async function novaLoja(nome: string): Promise<number> {
  const empresa = (await sql<{ id: number }>`SELECT id FROM empresa LIMIT 1`.execute(db)).rows[0]!.id;
  const id = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) VALUES (${empresa}, ${nome}) RETURNING id`.execute(db)).rows[0]!.id;
  lojasDoTeste.push(id);
  return id;
}
async function abrir(quem: Ator, terminalId: number, fundo: Record<string, number> = { "5000": 2, "1000": 5 }, extra: Record<string, unknown> = {}) {
  return abrirCaixa(db, quem, { terminalId, fundo, checklist: await lista(quem), chave: ch(), ...extra });
}

/**
 * Apaga só as lojas que este arquivo criou (nenhuma outra). Terminal e estado do terminal não se apagam no sistema
 * (RC-17): aqui, só no banco de teste, os gatilhos ficam desligados na transação para apagá-los. Depois os gatilhos
 * voltam, e a loja só se apaga se nada mais apontar para ela (uma sessão de caixa, por exemplo, faz a limpeza falhar).
 */
async function apagarLojasDoTeste() {
  if (!lojasDoTeste.length) return;
  await db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    await sql`DELETE FROM caixa_terminal_estado WHERE terminal_id IN (SELECT id FROM caixa_terminal WHERE unidade_id = ANY(${lojasDoTeste}::int[]))`.execute(trx);
    await sql`DELETE FROM caixa_terminal WHERE unidade_id = ANY(${lojasDoTeste}::int[])`.execute(trx);
    await sql`SET LOCAL session_replication_role = origin`.execute(trx);
    await sql`DELETE FROM usuario_perfil WHERE unidade_id = ANY(${lojasDoTeste}::int[])`.execute(trx);
    await sql`DELETE FROM horario_unidade WHERE unidade_id = ANY(${lojasDoTeste}::int[])`.execute(trx);
    const apagadas = await sql`DELETE FROM unidade WHERE id = ANY(${lojasDoTeste}::int[])`.execute(trx);
    if (Number(apagadas.numAffectedRows) !== lojasDoTeste.length) throw new Error("A limpeza não achou todas as lojas do teste.");
  });
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente");
  atendente = await atorDoCargo(db, "atendente");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup Cx ${sufixo}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
});
afterAll(async () => {
  // Fecha o que ficou aberto e desativa os terminais do teste (a tela de abertura não acumula).
  await sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por)
    SELECT s.id, 0, '{}', 0, '{}', 'fim-teste-' || s.id, s.operador_id FROM caixa_sessao s WHERE s.fechada_em IS NULL AND s.terminal_id = ANY(${criados}::int[])`.execute(db);
  await sql`UPDATE caixa_sessao SET fechada_em = clock_timestamp() WHERE fechada_em IS NULL AND terminal_id = ANY(${criados}::int[])`.execute(db);
  for (const t of criados) await ativarTerminal(db, gerente, { terminalId: t, ativo: false });
  await apagarLojasDoTeste();
  await db.destroy();
});

describe("abrir o caixa", () => {
  it("soma o fundo contado por cédula, registra operador, terminal e lista; só o caixa opera", async () => {
    const caixa = await novoCaixa();
    const t = await novoTerminal();
    const s = await abrir(caixa, t, { "20000": 1, "5000": 1, "25": 4 });
    expect(s.sessao).toMatchObject({ terminal: { id: t }, movimentos: [], gavetaCheia: false });
    const linha = (await sql<{ operador_id: number; fundo_centavos: number; fundo_detalhe: unknown; checklist: unknown }>`SELECT operador_id, fundo_centavos, fundo_detalhe, checklist FROM caixa_sessao WHERE id = ${s.sessao!.id}`.execute(db)).rows[0]!;
    expect(linha).toEqual({ operador_id: caixa.usuarioId, fundo_centavos: 25100, fundo_detalhe: { "20000": 1, "5000": 1, "25": 4 }, checklist: s.checklist });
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
    const mov = (extra: Record<string, unknown>) => lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 5000, motivo: "Gaveta cheia", envelope: env(), chave: ch(), ...extra });
    expect((await erroDe(mov({ autorizacao: { login: sup.login, senha: "errada-123456" } }))).message).toMatch(/incorretos/);
    expect((await erroDe(mov({ autorizacao: { login: "atendente", senha: SENHA_DE_TESTE } }))).message).toMatch(/Só o supervisor ou o gerente/);
    expect((await erroDe(mov({ autorizacao: { login: caixa.login, senha: SENHA_DE_TESTE } }))).message).toMatch(/outra pessoa/);
    const s = await mov({ autorizacao: sup });
    expect(s.sessao!.movimentos).toEqual([expect.objectContaining({ tipo: "sangria", motivo: "Gaveta cheia", autorizadoPor: `Sup Cx ${sufixo}` })]);
    const sup2 = await lancarMovimentoDoCaixa(db, caixa, { tipo: "suprimento", valorCentavos: 2000, motivo: "Troco miúdo", autorizacao: { login: "gerente", senha: SENHA_DE_TESTE }, chave: ch() });
    expect(sup2.sessao!.movimentos.map((m) => m.tipo)).toEqual(["sangria", "suprimento"]);
    // O sócio gerente entra com segundo fator: só a senha dele não autoriza (decisão 0041); aprova pelo celular.
    expect((await erroDe(mov({ autorizacao: { login: "gerente.geral", senha: SENHA_DE_TESTE } }))).message).toMatch(/segundo fator/);
    const rec = await sql<{ n: string }>`SELECT count(*)::text AS n FROM auditoria WHERE acao = 'caixa.autorizar' AND resultado = 'recusado' AND detalhes->>'pedidoPor' = ${String(caixa.usuarioId)}`.execute(db);
    expect(Number(rec.rows[0]!.n)).toBeGreaterThanOrEqual(2);
  });

  it("sangria pede envelope de número novo; maior do que a gaveta entra e alerta o gerente; repetir a chave não lança de novo", async () => {
    const caixa = await novoCaixa();
    const sessao = (await abrir(caixa, await novoTerminal(), { "5000": 1 })).sessao!.id;
    expect((await erroDe(lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 100, motivo: "Teste", autorizacao: sup, chave: ch() }))).message).toMatch(/número do envelope/);
    // Maior do que a gaveta: não recusa (a recusa contaria ao operador quanto há); vira alerta.
    const num = env();
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 5001, motivo: "Teste", autorizacao: sup, envelope: num, chave: ch() });
    const alerta = (await sql<{ natureza: string }>`SELECT natureza FROM aviso WHERE tipo = 'caixa.sangria_alem' AND dados->>'sessaoId' = ${String(sessao)}`.execute(db)).rows;
    expect(alerta).toEqual([{ natureza: "alerta" }]);
    // Envelope repetido (mesmo número, maiúscula ou minúscula) é recusado.
    const repetido = await erroDe(lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 1, motivo: "Teste", autorizacao: sup, envelope: num.toLowerCase(), chave: ch() }));
    expect(repetido.message).toMatch(/envelope já foi usado/);
    // Com o código explícito (revisão do PR 784, L1): recusa clara, nada entrou; a tela diz para usar outro envelope.
    expect(repetido.dados).toEqual({ codigo: "envelope_repetido" });
    // Suprimento não tem envelope.
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "suprimento", valorCentavos: 10000, motivo: "Troco", autorizacao: sup, chave: ch() });
    const d = { tipo: "sangria", valorCentavos: 3000, motivo: "Cofre", autorizacao: sup, envelope: env(), chave: ch() };
    const juntos = await Promise.all([lancarMovimentoDoCaixa(db, caixa, d), lancarMovimentoDoCaixa(db, caixa, d)]);
    // Um lançou, o outro diz que já estava lançado (e depois também).
    expect(juntos.filter((x) => x.repetido)).toHaveLength(1);
    expect((await lancarMovimentoDoCaixa(db, caixa, d)).repetido).toBe(true);
    const s = await situacaoDoCaixa(db, caixa);
    expect(s.sessao!.movimentos).toHaveLength(3);
    // A mesma chave com outro valor não diz "lançado" para o que não entrou (a resposta se perdeu e a pessoa mudou o valor).
    expect((await erroDe(lancarMovimentoDoCaixa(db, caixa, { ...d, valorCentavos: 3001 }))).message).toMatch(/já tinha entrado, com outro valor, motivo ou envelope/);
    // Nem com outro motivo.
    expect((await erroDe(lancarMovimentoDoCaixa(db, caixa, { ...d, motivo: "Outro motivo" }))).message).toMatch(/já tinha entrado, com outro valor, motivo ou envelope/);
    // Nem com outro tipo.
    const outroTipo = await erroDe(lancarMovimentoDoCaixa(db, caixa, { tipo: "suprimento", valorCentavos: 3000, motivo: "Cofre", autorizacao: sup, chave: d.chave }));
    expect(outroTipo.message).toMatch(/Chave já usada/);
    // O código explícito "ja_lancado" (a tela só apaga a pendência com ele) vai só no 409 em que a chave já lançou para este
    // operador; o "Chave já usada." não o leva.
    expect((await erroDe(lancarMovimentoDoCaixa(db, caixa, { ...d, valorCentavos: 3001 }))).dados).toEqual({ codigo: "ja_lancado" });
    expect(outroTipo.dados).toBeUndefined();
    expect((await situacaoDoCaixa(db, caixa)).sessao!.movimentos).toHaveLength(3);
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
      // O operador nunca vê o total que deveria haver na gaveta, nem o fundo e os valores depois de lançados (E18).
      // pixAguardando (E19): só quantos Pix esperam pagamento, nenhum valor.
      expect(Object.keys(s2.sessao!).sort()).toEqual(["abertaEm", "gavetaCheia", "id", "movimentos", "pixAguardando", "terminal"]);
      expect(Object.keys(s2.sessao!.movimentos[0]!).sort()).toEqual(["autorizadoPor", "em", "id", "motivo", "tipo"]);
      // operadorId: só o id de quem pede (a tela do caixa guarda as pendências por operador), nenhum valor.
      expect(Object.keys(s2).sort()).toEqual(["checklist", "limiteGavetaCentavos", "operadorId", "sessao", "terminais"]);
      expect(s2.operadorId).toBe(caixa.usuarioId);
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
    expect((await erroDe(fecharCaixa(db, caixa, { contado: { "5000": 1 }, deixado: { "5000": 2 }, envelope: env(), chave: ch() }))).message).toMatch(/troco que fica/);
    const fim = await fecharCaixa(db, caixa, { contado: { "5000": 3, "1000": 2 }, deixado: { "5000": 1, "1000": 2 }, envelope: env(), chave: ch() });
    // pixCancelados (E19): só quantos Pix esperando foram cancelados, nenhum valor.
    expect(fim).toEqual({ sessaoId: fim.sessaoId, pixCancelados: 0 });
    expect((await situacaoDoCaixa(db, caixa)).sessao).toBeNull();
    // Próxima abertura do terminal: fundo diferente do deixado (R$ 70,00) pede o motivo.
    const outro = await novoCaixa();
    const e = await erroDe(abrir(outro, t, { "5000": 1 }));
    expect(e.message).toMatch(/faltam R\$ 20,00/);
    const s = await abrir(outro, t, { "5000": 1 }, { justificativa: "Troco usado na padaria" });
    expect((await sql<{ fundo_centavos: number }>`SELECT fundo_centavos FROM caixa_sessao WHERE id = ${s.sessao!.id}`.execute(db)).rows[0]!.fundo_centavos).toBe(5000);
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
    expect((await erroDe(fecharCaixa(db, await novoCaixa(), { contado: {}, deixado: {}, envelope: env(), chave: ch() }))).message).toMatch(/Não há caixa aberto/);
  });

  it("nada se apaga: a sessão só muda ao fechar, uma vez", async () => {
    const caixa = await novoCaixa();
    const s = await abrir(caixa, await novoTerminal());
    const id = s.sessao!.id;
    await expect(sql`UPDATE caixa_sessao SET fundo_centavos = 1 WHERE id = ${id}`.execute(db)).rejects.toThrow(/só muda uma vez/);
    await expect(sql`DELETE FROM caixa_sessao WHERE id = ${id}`.execute(db)).rejects.toThrow(/não pode ser apagada/);
    await fecharCaixa(db, caixa, { contado: {}, deixado: {}, envelope: env(), chave: ch() });
    await expect(sql`UPDATE caixa_sessao SET fechada_em = now() WHERE id = ${id}`.execute(db)).rejects.toThrow(/só muda uma vez/);
    await expect(sql`DELETE FROM caixa_fechamento WHERE sessao_id = ${id}`.execute(db)).rejects.toThrow();
    // Fechar por fora, sem a contagem, é recusado pelo banco.
    const c2 = await novoCaixa();
    const s2 = await abrir(c2, await novoTerminal());
    await expect(sql`UPDATE caixa_sessao SET fechada_em = now() WHERE id = ${s2.sessao!.id}`.execute(db)).rejects.toThrow(/contagem do fechamento/);
    // Sangria em sessão fechada e fechamento por outra pessoa: o banco recusa.
    await expect(
      sql`INSERT INTO caixa_movimento (sessao_id, tipo, valor_centavos, motivo, autorizado_por, chave, por) VALUES (${id}, 'suprimento', 1, 'Teste', ${gerente.usuarioId}, ${ch()}, ${caixa.usuarioId})`.execute(db),
    ).rejects.toThrow(/já foi fechado/);
    await expect(
      sql`INSERT INTO caixa_fechamento (sessao_id, contado_centavos, contado_detalhe, deixado_centavos, deixado_detalhe, chave, por) VALUES (${s2.sessao!.id}, 0, '{}', 0, '{}', ${ch()}, ${caixa.usuarioId})`.execute(db),
    ).rejects.toThrow(/Só o operador/);
    // Terminal, ajustes e movimento: nada muda, nada se apaga.
    await lancarMovimentoDoCaixa(db, c2, { tipo: "suprimento", valorCentavos: 100, motivo: "Moeda", autorizacao: sup, chave: ch() });
    await ativarTerminal(db, gerente, { terminalId: await novoTerminal(), ativo: false });
    for (const t of ["caixa_movimento", "caixa_terminal", "caixa_terminal_estado", "caixa_config", "caixa_fechamento", "caixa_sessao"]) {
      await expect(sql`DELETE FROM ${sql.table(t)}`.execute(db)).rejects.toThrow();
      await expect(sql`TRUNCATE ${sql.table(t)} CASCADE`.execute(db)).rejects.toThrow();
    }
    await expect(sql`UPDATE caixa_movimento SET valor_centavos = 1`.execute(db)).rejects.toThrow();
    await expect(sql`UPDATE caixa_terminal SET nome = 'X'`.execute(db)).rejects.toThrow();
  });
});

describe("concorrência, chaves e outra loja", () => {
  it("sangria ao mesmo tempo que o fechamento: entra antes ou é recusada", async () => {
    const caixa = await novoCaixa();
    const s = await abrir(caixa, await novoTerminal(), { "5000": 1 });
    const [sang, fim] = await Promise.allSettled([
      lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 1000, motivo: "Cofre", autorizacao: sup, envelope: env(), chave: ch() }),
      fecharCaixa(db, caixa, { contado: { "5000": 1 }, deixado: {}, envelope: env(), chave: ch() }),
    ]);
    expect(fim.status).toBe("fulfilled");
    const mov = (await sql<{ em: Date }>`SELECT em FROM caixa_movimento WHERE sessao_id = ${s.sessao!.id}`.execute(db)).rows;
    const fechou = (await sql<{ em: Date }>`SELECT em FROM caixa_fechamento WHERE sessao_id = ${s.sessao!.id}`.execute(db)).rows[0]!.em;
    if (sang.status === "fulfilled") expect(mov[0]!.em.getTime()).toBeLessThanOrEqual(fechou.getTime());
    else {
      expect((sang.reason as Error).message).toMatch(/já foi fechado|Abra o caixa/);
      expect(mov).toHaveLength(0);
    }
  });

  it("duas sangrias ao mesmo tempo além da gaveta: as duas entram e a segunda vira alerta (uma de cada vez)", async () => {
    const caixa = await novoCaixa();
    const s = await abrir(caixa, await novoTerminal(), { "5000": 1 });
    const r = await Promise.allSettled([
      lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 3000, motivo: "Cofre", autorizacao: sup, envelope: env(), chave: ch() }),
      lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 3000, motivo: "Cofre", autorizacao: sup, envelope: env(), chave: ch() }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(2);
    const a = await sql<{ n: string }>`SELECT count(*)::text AS n FROM aviso WHERE tipo = 'caixa.sangria_alem' AND dados->>'sessaoId' = ${String(s.sessao!.id)}`.execute(db);
    expect(a.rows[0]!.n).toBe("1");
  });

  it("repetir a chave com outro conteúdo não responde feito: abertura (terminal, troco) e fechamento (contagem, troco, envelope)", async () => {
    const caixa = await novoCaixa();
    const t = await novoTerminal();
    const abertura = { terminalId: t, fundo: { "1000": 3 }, checklist: await lista(caixa), chave: ch() };
    const { sessao } = await abrirCaixa(db, caixa, abertura);
    for (const mudou of [{ fundo: { "1000": 4 } }, { fundo: { "5000": 1 } }, { fundo: { "500": 6 } }, { terminalId: await novoTerminal() }])
      expect((await erroDe(abrirCaixa(db, caixa, { ...abertura, ...mudou }))).message, JSON.stringify(mudou)).toMatch(/já tinha sido aberto na primeira tentativa/);
    // Igual (com a cédula zerada escrita): a mesma sessão.
    expect((await abrirCaixa(db, caixa, { ...abertura, fundo: { "1000": 3, "500": 0 } })).sessao!.id).toBe(sessao!.id);

    const num = env();
    const fechamento = { contado: { "1000": 3, "500": 2 }, deixado: { "1000": 1 }, envelope: num, chave: ch() };
    const mudancas = [
      { contado: { "1000": 4, "500": 2 } }, // recontou
      { contado: { "1000": 4 } }, // o mesmo total, em outras cédulas
      { deixado: { "1000": 2 } },
      { envelope: env() },
    ];
    await fecharCaixa(db, caixa, fechamento);
    for (const m of mudancas) {
      const erro = await erroDe(fecharCaixa(db, caixa, { ...fechamento, ...m }));
      expect(erro.message, JSON.stringify(m)).toMatch(/já tinha sido fechado na primeira tentativa/);
      // Contagem cega: nenhum valor na recusa.
      expect(erro.message).not.toMatch(/R\$|\d/);
    }
    // Igual (o envelope em minúsculas é o mesmo): o mesmo fechamento.
    expect((await fecharCaixa(db, caixa, { ...fechamento, envelope: num.toLowerCase() })).sessaoId).toBe(sessao!.id);
    expect((await sql<{ contado: unknown }>`SELECT contado_detalhe AS contado FROM caixa_fechamento WHERE sessao_id = ${sessao!.id}`.execute(db)).rows).toEqual([{ contado: { "1000": 3, "500": 2 } }]);
  });

  it("a chave de um lançamento não vale no turno seguinte: o suprimento de verdade não some", async () => {
    const caixa = await novoCaixa();
    const t = await novoTerminal();
    await abrir(caixa, t, { "1000": 3 });
    const d = { tipo: "suprimento", valorCentavos: 7000, motivo: "Moedas", autorizacao: sup, chave: ch() };
    await lancarMovimentoDoCaixa(db, caixa, d);
    await fecharCaixa(db, caixa, { contado: { "1000": 3 }, deixado: { "1000": 3 }, chave: ch() });
    await abrir(caixa, t, { "1000": 3 });
    const passado = await erroDe(lancarMovimentoDoCaixa(db, caixa, d));
    expect(passado.message).toMatch(/entrou no turno passado\. Confira o valor e lance de novo, se precisar/);
    // O código próprio (revisão do PR 784, B1): a tela apaga a pendência e troca a chave (senão o operador ficaria preso).
    expect(passado.dados).toEqual({ codigo: "ja_lancado_outro_turno" });
    expect((await situacaoDoCaixa(db, caixa)).sessao!.movimentos).toHaveLength(0);
    expect((await lancarMovimentoDoCaixa(db, caixa, { ...d, chave: ch() })).sessao!.movimentos).toHaveLength(1);
  });

  it("duas contagens diferentes com a mesma chave, ao mesmo tempo: uma fecha e a outra é recusada", async () => {
    const caixa = await novoCaixa();
    await abrir(caixa, await novoTerminal(), { "1000": 3 });
    const chave = ch();
    const r = await Promise.allSettled([3, 4].map((n) => fecharCaixa(db, caixa, { contado: { "1000": n }, deixado: { "1000": n }, chave })));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason.message).toMatch(/já tinha sido fechado na primeira tentativa/);
  });

  it("a chave de outra pessoa não vale para abrir, lançar nem fechar", async () => {
    const [c1, c2] = [await novoCaixa(), await novoCaixa()];
    const k = ch();
    await abrirCaixa(db, c1, { terminalId: await novoTerminal(), fundo: { "1000": 1 }, checklist: await lista(c1), chave: k });
    expect((await erroDe(abrirCaixa(db, c2, { terminalId: await novoTerminal(), fundo: {}, checklist: await lista(c2), chave: k }))).message).toMatch(/Chave já usada/);
    await abrir(c2, await novoTerminal());
    const km = ch();
    await lancarMovimentoDoCaixa(db, c1, { tipo: "suprimento", valorCentavos: 100, motivo: "Moeda", autorizacao: sup, chave: km });
    expect((await erroDe(lancarMovimentoDoCaixa(db, c2, { tipo: "suprimento", valorCentavos: 100, motivo: "Moeda", autorizacao: sup, chave: km }))).message).toMatch(/Chave já usada/);
    const kf = ch();
    await fecharCaixa(db, c1, { contado: {}, deixado: {}, chave: kf });
    expect((await erroDe(fecharCaixa(db, c2, { contado: {}, deixado: {}, chave: kf }))).message).toMatch(/Chave já usada/);
  });

  it("supervisor de outra loja não autoriza", async () => {
    const outra = await novaLoja(`Outra cx ${sufixo}`);
    const login = `cx.supout.${sufixo}`;
    const u = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup outra ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
    await sql`UPDATE usuario_perfil SET unidade_id = ${outra} WHERE usuario_id = ${u.id}`.execute(db);
    const caixa = await novoCaixa();
    await abrir(caixa, await novoTerminal(), { "5000": 1 });
    const e = await erroDe(lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 100, motivo: "Cofre", autorizacao: { login, senha: SENHA_DE_TESTE }, envelope: env(), chave: ch() }));
    expect(e.message).toMatch(/Só o supervisor ou o gerente desta loja/);
  });
});

describe("o turno da tela (revisão do PR 784, L1 a L3)", () => {
  /** O pedido de A sai com o login de B (B entrou em outra aba do mesmo navegador): o turno que vai é o da tela de A. */
  it("sangria e suprimento com o turno de outra pessoa ou de outro turno: recusa com turno_outro, nada entra", async () => {
    const [a, b] = [await novoCaixa(), await novoCaixa()];
    const turnoDeA = (await abrir(a, await novoTerminal(), { "5000": 1 })).sessao!.id;
    const d = { tipo: "suprimento", valorCentavos: 500, motivo: "Troco", autorizacao: sup, chave: ch(), turno: turnoDeA };
    // B sem caixa: não é "Abra o caixa antes.", é o turno que não é dele.
    const semCaixa = await erroDe(lancarMovimentoDoCaixa(db, b, d));
    expect(semCaixa.codigo).toBe("conflito");
    expect(semCaixa.dados).toEqual({ codigo: "turno_outro" });
    expect(semCaixa.message).toMatch(/O caixa mudou desde que esta tela abriu/);
    // B com o caixa dele aberto: também recusa (nada no caixa de B).
    const turnoDeB = (await abrir(b, await novoTerminal(), { "5000": 1 })).sessao!.id;
    expect((await erroDe(lancarMovimentoDoCaixa(db, b, d))).dados).toEqual({ codigo: "turno_outro" });
    expect((await erroDe(lancarMovimentoDoCaixa(db, b, { ...d, tipo: "sangria", envelope: env() }))).dados).toEqual({ codigo: "turno_outro" });
    expect((await situacaoDoCaixa(db, b)).sessao!.movimentos).toHaveLength(0);
    // O turno certo entra; repetir com ele devolve o já lançado; sem turno (quem não manda), segue como antes.
    expect((await lancarMovimentoDoCaixa(db, a, d)).sessao!.movimentos).toHaveLength(1);
    expect((await lancarMovimentoDoCaixa(db, a, d)).repetido).toBe(true);
    expect((await lancarMovimentoDoCaixa(db, b, { ...d, chave: ch(), turno: turnoDeB })).sessao!.movimentos).toHaveLength(1);
    expect((await lancarMovimentoDoCaixa(db, b, { tipo: "suprimento", valorCentavos: 1, motivo: "Moeda", autorizacao: sup, chave: ch() })).sessao!.movimentos).toHaveLength(2);
  });

  it("L2: A com a janela de fechar aberta, B entra em outra aba e A confirma: recusado, o caixa de B não fecha com a contagem de A", async () => {
    const [a, b] = [await novoCaixa(), await novoCaixa()];
    const turnoDeA = (await abrir(a, await novoTerminal(), { "1000": 3 })).sessao!.id;
    const contagemDeA = { contado: { "1000": 3 }, deixado: { "1000": 3 }, chave: ch(), turno: turnoDeA };
    // B sem caixa: turno_outro (e não "Não há caixa aberto").
    expect((await erroDe(fecharCaixa(db, b, contagemDeA))).dados).toEqual({ codigo: "turno_outro" });
    const turnoDeB = (await abrir(b, await novoTerminal(), { "1000": 3 })).sessao!.id;
    const recusa = await erroDe(fecharCaixa(db, b, contagemDeA));
    expect(recusa.dados).toEqual({ codigo: "turno_outro" });
    // Nada fechou: B e A seguem abertos, sem fechamento.
    expect((await situacaoDoCaixa(db, b)).sessao!.id).toBe(turnoDeB);
    expect((await situacaoDoCaixa(db, a)).sessao!.id).toBe(turnoDeA);
    expect((await sql<{ n: string }>`SELECT count(*)::text AS n FROM caixa_fechamento WHERE sessao_id IN (${turnoDeA}, ${turnoDeB})`.execute(db)).rows[0]!.n).toBe("0");
    // A fecha o dele; o toque duplo (o turno já fechado) devolve o mesmo fechamento, com o turno da tela.
    const fim = await fecharCaixa(db, a, contagemDeA);
    expect(fim.sessaoId).toBe(turnoDeA);
    expect((await fecharCaixa(db, a, contagemDeA)).sessaoId).toBe(turnoDeA);
    // Com A fechado e aberto de novo, a janela antiga (turno passado) não fecha o turno novo.
    await abrir(a, await novoTerminal(), { "1000": 3 });
    expect((await erroDe(fecharCaixa(db, a, { ...contagemDeA, chave: ch() }))).dados).toEqual({ codigo: "turno_outro" });
  });

  it("pela API o turno é obrigatório: a aba antiga (JavaScript de antes, sem o turno) recebe turno_outro; sem caixa aberto, a recusa de sempre", async () => {
    const API = { exigirTurno: true };
    const caixa = await novoCaixa();
    // Sem caixa aberto e sem turno: "Abra o caixa antes." (nada mexeria em caixa nenhum).
    expect((await erroDe(lancarMovimentoDoCaixa(db, caixa, { tipo: "suprimento", valorCentavos: 1, motivo: "Moeda", autorizacao: sup, chave: ch() }, API))).message).toMatch(/Abra o caixa/);
    const turno = (await abrir(caixa, await novoTerminal(), { "1000": 3 })).sessao!.id;
    const sup1 = { tipo: "suprimento", valorCentavos: 100, motivo: "Moeda", autorizacao: sup, chave: ch() };
    for (const e of [
      await erroDe(lancarMovimentoDoCaixa(db, caixa, sup1, API)),
      await erroDe(lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 100, motivo: "Cofre", autorizacao: sup, envelope: env(), chave: ch() }, API)),
      await erroDe(fecharCaixa(db, caixa, { contado: { "1000": 3 }, deixado: { "1000": 3 }, chave: ch() }, API)),
    ])
      expect(e.dados).toEqual({ codigo: "turno_outro" });
    expect((await situacaoDoCaixa(db, caixa)).sessao!.movimentos).toHaveLength(0);
    // Com o turno, entra; e dentro do servidor (sem a API) segue aceitando sem ele.
    expect((await lancarMovimentoDoCaixa(db, caixa, { ...sup1, turno }, API)).sessao!.movimentos).toHaveLength(1);
    expect((await lancarMovimentoDoCaixa(db, caixa, { ...sup1, chave: ch() })).sessao!.movimentos).toHaveLength(2);
    expect((await fecharCaixa(db, caixa, { contado: { "1000": 3 }, deixado: { "1000": 3 }, chave: ch(), turno }, API)).sessaoId).toBe(turno);
  });

  it("L1: o envelope já usado no fechamento também vem com envelope_repetido", async () => {
    const caixa = await novoCaixa();
    await abrir(caixa, await novoTerminal(), { "5000": 1 });
    const num = env();
    await lancarMovimentoDoCaixa(db, caixa, { tipo: "sangria", valorCentavos: 100, motivo: "Cofre", autorizacao: sup, envelope: num, chave: ch() });
    const e = await erroDe(fecharCaixa(db, caixa, { contado: { "5000": 1 }, deixado: {}, envelope: num.toLowerCase(), chave: ch() }));
    expect(e.message).toMatch(/envelope já foi usado/);
    expect(e.dados).toEqual({ codigo: "envelope_repetido" });
    expect((await situacaoDoCaixa(db, caixa)).sessao).not.toBeNull();
  });
});

describe("o primeiro terminal da loja", () => {
  // Duas telas do caixa abertas juntas pela primeira vez (loja sem terminal): uma criava o "Caixa 1" e a outra devolvia a
  // lista vazia que tinha lido antes ("nenhum terminal"). Visto no teste de tela clube-comanda (CI do PR 516); numa
  // repetição, 2 em 60. Várias telas ao mesmo tempo, em lojas novas: todas veem o mesmo Caixa 1, criado uma vez só.
  it("várias telas do caixa ao mesmo tempo, numa loja sem terminal: todas veem o Caixa 1, criado uma vez só", async () => {
    const bancos = [criarBanco(urlDoBancoDeTeste(), 4), criarBanco(urlDoBancoDeTeste(), 4)];
    try {
      for (let volta = 0; volta < 5; volta++) {
        const loja = await novaLoja(`Loja sem terminal ${sufixo} ${volta}`);
        const login = `cx.primeiro.${sufixo}.${volta}`;
        const u = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa primeiro ${sufixo} ${volta}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
        await sql`UPDATE usuario_perfil SET unidade_id = ${loja} WHERE usuario_id = ${u.id}`.execute(db);
        const quem = await atorDoCargo(db, "caixa", login);
        expect(quem.unidadeId).toBe(loja);
        const telas = await Promise.all(Array.from({ length: 16 }, (_, i) => situacaoDoCaixa(bancos[i % bancos.length]!, quem)));
        expect(telas.map((t) => t.terminais.map((x) => x.nome)), `volta ${volta}`).toEqual(telas.map(() => ["Caixa 1"]));
        expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM caixa_terminal WHERE unidade_id = ${loja}`.execute(db)).rows[0]!.n).toBe(1);
      }
    } finally {
      for (const b of bancos) await b.destroy();
    }
  });
});

describe("a loja desativou todos os terminais", () => {
  // Se a loja desativou todos, a tela do caixa mostra a lista vazia até o gerente criar ou reativar um. Ela não pode
  // criar o "Caixa 1" de novo, nem reativá-lo (revisão do PR 516: apagar a conferência "já existe terminal" passava).
  /** Um caixa novo, numa loja nova deste arquivo. */
  async function caixaDaLoja(loja: number, rotulo: string): Promise<Ator> {
    const login = `cx.desat.${sufixo}.${rotulo}`;
    const u = await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa desat ${sufixo} ${rotulo}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
    await sql`UPDATE usuario_perfil SET unidade_id = ${loja} WHERE usuario_id = ${u.id}`.execute(db);
    const quem = await atorDoCargo(db, "caixa", login);
    expect(quem.unidadeId).toBe(loja);
    return quem;
  }
  /** Desliga o terminal, como o gerente faz em Ajustes (vale o último evento). */
  const desligar = (terminalId: number) =>
    sql`INSERT INTO caixa_terminal_estado (terminal_id, ativo, por) VALUES (${terminalId}, false, ${gerente.usuarioId})`.execute(db);
  /** Os terminais da loja, ativos ou não, com o último estado de cada um; e quantos eventos de estado ela tem. */
  async function retrato(loja: number) {
    const terminais = (
      await sql<{ id: number; nome: string; ativo: boolean | null }>`SELECT t.id, t.nome,
        (SELECT e.ativo FROM caixa_terminal_estado e WHERE e.terminal_id = t.id ORDER BY e.id DESC LIMIT 1) AS ativo
        FROM caixa_terminal t WHERE t.unidade_id = ${loja} ORDER BY t.id`.execute(db)
    ).rows;
    const eventos = (
      await sql<{ n: number }>`SELECT count(*)::int AS n FROM caixa_terminal_estado e JOIN caixa_terminal t ON t.id = e.terminal_id WHERE t.unidade_id = ${loja}`.execute(db)
    ).rows[0]!.n;
    return { terminais, eventos };
  }
  /** Loja com dois terminais de outros nomes (nenhum "Caixa 1"), os dois desativados. */
  async function lojaSemCaixa1(rotulo: string) {
    const loja = await novaLoja(`Loja desativada ${sufixo} ${rotulo}`);
    for (const nome of ["Balcão", "Varanda"]) {
      const t = (await sql<{ id: number }>`INSERT INTO caixa_terminal (unidade_id, nome, por) VALUES (${loja}, ${nome}, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
      await desligar(t);
    }
    const quem = await caixaDaLoja(loja, rotulo);
    const antes = await retrato(loja);
    expect(antes.terminais.map((t) => [t.nome, t.ativo])).toEqual([["Balcão", false], ["Varanda", false]]);
    return { loja, quem, antes };
  }
  /** Loja em que a tela criou o "Caixa 1" e o gerente o desativou depois. */
  async function lojaComCaixa1Desativado(rotulo: string) {
    const loja = await novaLoja(`Loja Caixa 1 desligado ${sufixo} ${rotulo}`);
    const quem = await caixaDaLoja(loja, rotulo);
    const [c1] = (await situacaoDoCaixa(db, quem)).terminais;
    expect(c1?.nome).toBe("Caixa 1");
    await desligar(c1!.id);
    const antes = await retrato(loja);
    expect(antes.terminais.map((t) => [t.nome, t.ativo])).toEqual([["Caixa 1", false]]);
    return { loja, quem, antes };
  }

  it("só com terminais de outros nomes, todos desativados: a tela não cria nenhum e mostra a lista vazia", async () => {
    const { loja, quem, antes } = await lojaSemCaixa1("a");
    expect((await situacaoDoCaixa(db, quem)).terminais).toEqual([]);
    expect((await situacaoDoCaixa(db, quem)).terminais).toEqual([]);
    expect(await retrato(loja)).toEqual(antes);
  });

  it("com o Caixa 1 desativado: a tela não o recria nem o reativa", async () => {
    const { loja, quem, antes } = await lojaComCaixa1Desativado("b");
    expect((await situacaoDoCaixa(db, quem)).terminais).toEqual([]);
    expect((await situacaoDoCaixa(db, quem)).terminais).toEqual([]);
    expect(await retrato(loja)).toEqual(antes);
  });

  it("várias telas ao mesmo tempo, nos dois casos: nenhuma cria terminal", async () => {
    const bancos = [criarBanco(urlDoBancoDeTeste(), 4), criarBanco(urlDoBancoDeTeste(), 4)];
    try {
      for (let volta = 0; volta < 3; volta++) {
        const lojas = [await lojaSemCaixa1(`c${volta}`), await lojaComCaixa1Desativado(`d${volta}`)];
        const telas = await Promise.all(
          lojas.flatMap(({ quem }) => Array.from({ length: 16 }, (_, i) => situacaoDoCaixa(bancos[i % bancos.length]!, quem))),
        );
        expect(telas.map((t) => t.terminais), `volta ${volta}`).toEqual(telas.map(() => []));
        for (const { loja, antes } of lojas) expect(await retrato(loja), `volta ${volta}, loja ${loja}`).toEqual(antes);
      }
    } finally {
      for (const b of bancos) await b.destroy();
    }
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
    // Terminal desativado some da abertura e não abre; com caixa aberto não desativa.
    const t = await novoTerminal();
    const caixa = await novoCaixa();
    await abrir(caixa, t);
    expect((await erroDe(ativarTerminal(db, gerente, { terminalId: t, ativo: false }))).message).toMatch(/caixa aberto/);
    await fecharCaixa(db, caixa, { contado: {}, deixado: {}, envelope: env(), chave: ch() });
    const aj = await ativarTerminal(db, gerente, { terminalId: t, ativo: false });
    expect(aj.terminais.map((x) => x.id)).not.toContain(t);
    expect((await erroDe(abrir(caixa, t))).message).toMatch(/desativado/);
    // Desfazer: volta a aparecer e abre de novo.
    expect((await ativarTerminal(db, gerente, { terminalId: t, ativo: true })).terminais.map((x) => x.id)).toContain(t);
    await abrir(caixa, t, {});
  });
});
