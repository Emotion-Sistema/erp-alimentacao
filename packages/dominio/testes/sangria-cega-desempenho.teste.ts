/**
 * Desempenho da cadeia do terminal (decisão 0069, rodada 5 da revisão do PR 352), contra PostgreSQL real.
 * Um terminal que fecha sempre sem envelope (só cartão e Pix, ou o troco todo na gaveta), com 365 caixas de histórico,
 * numa loja só deste teste (a lista dos fechamentos é por loja):
 *   - fechar o caixa seguinte leva menos de 100 ms; listar os fechamentos (todos e "para conferir") e abrir o Hoje, menos
 *     de 500 ms (mediana de 5 medidas);
 *   - com um caixa aberto, nada fica cego além dele e do imediatamente anterior (sonda G, rodada 3): antes, a cadeia
 *     deixava cegos todos os anteriores (até 100), e o fechamento travava até 101 linhas.
 * Os tempos medidos saem no relato do teste. CAIXAS_NO_TERMINAL troca o tamanho do histórico (só para medir à mão).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import { SENHA_DE_TESTE, abrirCaixa, cpfFicticio, criarTerminal, criarUsuario, fecharCaixa, lancarFechamentosConferidos, listarFechamentos, painelDeHoje, situacaoDoCaixa, type Ator } from "../src/index";
import { turnosDoDiaTodo } from "../src/semente";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

const N = Number(process.env.CAIXAS_NO_TERMINAL ?? 365);
let db: Banco;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `teste-desemp-${sufixo}-${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
});
afterAll(async () => {
  await db.destroy();
});

const mediana = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
async function medir(fn: () => Promise<unknown>, vezes = 5): Promise<number> {
  const t: number[] = [];
  for (let i = 0; i < vezes; i++) {
    const t0 = performance.now();
    await fn();
    t.push(performance.now() - t0);
  }
  return mediana(t);
}

describe("desempenho da cadeia do terminal (decisão 0069, rodada 5)", () => {
  it(`terminal sem envelope com ${N} caixas de histórico: fechar < 100 ms, listar e Hoje < 500 ms; só o aberto e o anterior ficam cegos`, { timeout: 900_000 }, async () => {
    const admin = await atorDoCargo(db, "administrador");
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${"Loja desempenho " + sufixo} FROM unidade WHERE id = ${admin.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await turnosDoDiaTodo(db, u);
    const adminU = { ...admin, unidadeId: u };
    const naLoja = async (cargo: "caixa" | "gerente" | "gerente_geral", apelido: string): Promise<Ator> => {
      const login = `desemp.${apelido}.${sufixo}`;
      await criarUsuario(db, adminU, { cpf: cpfFicticio(), nome: `Desempenho ${apelido} ${sufixo}`, login, senha: SENHA_DE_TESTE, cargo, unidadeId: u });
      return atorDoCargo(db, cargo, login);
    };
    const [cx, gerenteU, socioU] = [await naLoja("caixa", "cx"), await naLoja("gerente", "ger"), await naLoja("gerente_geral", "socio")];
    const terminalId = (await criarTerminal(db, adminU, { nome: `Desempenho ${sufixo}` })).id;
    const abrir = async () =>
      (await abrirCaixa(db, cx, { terminalId, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, cx)).checklist, justificativa: "Teste de desempenho", chave: ch() })).sessao!.id;
    const fechar = () => fecharCaixa(db, cx, { contado: { "5000": 2 }, deixado: { "5000": 2 }, chave: ch() });

    // O histórico: N caixas seguidos, todos sem envelope (o troco todo fica na gaveta).
    const t0 = performance.now();
    const tempos: number[] = [];
    for (let i = 0; i < N; i++) {
      await abrir();
      const t = performance.now();
      await fechar();
      tempos.push(performance.now() - t);
    }
    const montar = performance.now() - t0;
    const cegos = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM caixa_sessao WHERE terminal_id = ${terminalId} AND caixa_cego(id)`.execute(db)).rows[0]!.n;
    expect(await cegos()).toBe(0);

    // Com um caixa aberto: cegos só ele e o imediatamente anterior (o troco daquele é o fundo deste).
    const aberto = await abrir();
    expect(await cegos()).toBe(2);
    const anterior = (await sql<{ id: number | null }>`SELECT caixa_sessao_anterior(${aberto}) AS id`.execute(db)).rows[0]!.id;
    expect((await sql<{ m: string | null }>`SELECT caixa_motivo_cego(${anterior}) AS m`.execute(db)).rows[0]!.m).toBe("seguinte_aberto");
    // A cadeia de trás do caixa aberto para no anterior (já conferido): o fechamento trava duas linhas, não 101.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM caixa_cadeia_atras(${aberto})`.execute(db)).rows[0]!.n).toBe(1);

    const listarTodos = await medir(() => listarFechamentos(db, gerenteU, { situacao: "todos" }));
    const listarParaConferir = await medir(() => listarFechamentos(db, gerenteU, { situacao: "para_conferir" }));
    const hojeGerente = await medir(() => painelDeHoje(db, gerenteU, {}));
    const hojeSocio = await medir(() => painelDeHoje(db, socioU, {}));
    const lista = await listarFechamentos(db, gerenteU, { situacao: "todos" });
    expect(lista).toHaveLength(100);
    expect(lista.filter((f) => f.diferencaCentavos === null)).toHaveLength(1);

    // O fechamento com o histórico inteiro (mediana de 5: fecha, abre de novo e fecha).
    const fecharAgora: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = performance.now();
      await fechar();
      fecharAgora.push(performance.now() - t);
      if (i < 4) await abrir();
    }
    const relato = {
      caixas: N,
      montarHistoricoMs: Math.round(montar),
      fecharPrimeirosMs: Math.round(mediana(tempos.slice(0, 10))),
      fecharUltimosMs: Math.round(mediana(tempos.slice(-10))),
      fecharComHistoricoMs: Math.round(mediana(fecharAgora)),
      listarTodosMs: Math.round(listarTodos),
      listarParaConferirMs: Math.round(listarParaConferir),
      hojeGerenteMs: Math.round(hojeGerente),
      hojeSocioMs: Math.round(hojeSocio),
    };
    console.log("desempenho da cadeia do terminal:", JSON.stringify(relato));
    expect(relato.fecharComHistoricoMs, JSON.stringify(relato)).toBeLessThan(100);
    expect(relato.listarTodosMs, JSON.stringify(relato)).toBeLessThan(500);
    expect(relato.listarParaConferirMs, JSON.stringify(relato)).toBeLessThan(500);
    expect(relato.hojeGerenteMs, JSON.stringify(relato)).toBeLessThan(500);
    expect(relato.hojeSocioMs, JSON.stringify(relato)).toBeLessThan(500);
    expect(await cegos()).toBe(0);
    // Lança no financeiro os fechamentos conferidos deste teste (o worker lança até 200 por volta): sem isso, a fila de
    // centenas de eventos ficaria para os testes seguintes, que esperam o lançamento do próprio fechamento numa volta só.
    for (let i = 0; i < 10 && (await lancarFechamentosConferidos(db)).lancados > 0; i++);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM outbox_evento e JOIN caixa_sessao s ON s.id::text = e.agregado_id
      WHERE e.tipo = 'caixa.fechamento_conferido' AND s.unidade_id = ${u}
        AND NOT EXISTS (SELECT 1 FROM fin_lancamento l WHERE l.origem_tipo = 'caixa_fechamento' AND l.origem_id = e.agregado_id)`.execute(db)).rows[0]!.n).toBe(0);
  });
});
