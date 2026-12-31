/**
 * A compra recebida vira conta a pagar (E30 PR 6; critério 1 do RC-15; H11 e H12; decisão 0079), contra PostgreSQL real e só
 * com dados fictícios: a entrada com fornecedor e custo vira UMA conta (de novo, e com quatro voltas ao mesmo tempo, uma só);
 * o vencimento informado na entrada (ou o dia da entrada); sem fornecedor ou só com custo estimado, nada; o gerente (não sócio)
 * dá a entrada e não vê a conta (H12); a entrada desfeita cancela a conta sem pagamento e avisa a que já tem; o custo corrigido
 * dá a versão nova à conta como nasceu e avisa a mudada à mão; cada acerto uma vez só.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  aprovarContaAPagar,
  corrigirCustoDaEntrada,
  desfazerMovimento,
  lancarComprasRecebidas,
  listarContasAPagar,
  mudarContaAPagar,
  pagarContaAPagar,
  registrarFalhaDaCompra,
  registrarEntrada,
  registrarSaldoInicial,
  salvarContaFinanceira,
  salvarFornecedor,
  salvarIngrediente,
  textoDaConta,
  verContaAPagar,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, bancoDoPapel, prepararDados } from "./apoio";
import { aparenciaDoAviso, destinoDoAviso } from "../src/central-de-alertas-comum";
import { criarAlerta, RESOLVIDO_PELO_SISTEMA_EM } from "../src/avisos";

let db: Banco;
/** A gestão (`erp_app`) dá a entrada; o worker (`erp_worker`) lança a conta: com as permissões da implantação. */
let app: Banco;
let worker: Banco;
let gerente: Ator;
let socio: Ator;
let financeiro: Ator;
let adm: Ator;
let hoje: string;
let carne: number;
let fornecedor: number;
let banco: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `teste-compra-${sufixo}-${++n}-${randomUUID().slice(0, 8)}`;
const dia = (d: number) => new Date(Date.parse(`${hoje}T12:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);

/** Uma compra de carne (R$ `reais`), com fornecedor e o vencimento informado (se vier). */
async function compra(valorCentavos: number | undefined, extra: Record<string, unknown> = {}) {
  return registrarEntrada(app, gerente, { fornecedorId: fornecedor, notaNumero: `NF-${++n}`, itens: [{ ingredienteId: carne, quantidade: "1000", local: "guardado", ...(valorCentavos === undefined ? {} : { valorCentavos }) }], ...extra });
}
const contaDa = async (movimentoId: string) =>
  (await sql<{ conta_id: number }>`SELECT conta_id FROM fin_conta_pagar_compra WHERE movimento_id = ${movimentoId}::bigint`.execute(db)).rows.map((r) => r.conta_id);
const tentativas = async (movimentoId: string) =>
  (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_compra_tentativa WHERE movimento_id = ${movimentoId}::bigint`.execute(db)).rows[0]!.n;
const minutos = (m: number) => new Date(Date.now() + m * 60_000);
/** Um erro simulado no banco (gatilho só de teste, só para um movimento), desfeito no fim. */
async function comErroSimulado(tabela: string, movimentoId: string, codigo: string, fazer: () => Promise<void>) {
  const f = `teste_erro_${sufixo}_${++n}`;
  const coluna = tabela === "fin_conta_pagar_compra" ? "movimento_id" : "movimento_id";
  await sql.raw(`CREATE FUNCTION ${f}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
    IF NEW.${coluna} = ${Number(movimentoId)} THEN RAISE EXCEPTION 'erro simulado ${codigo}' USING ERRCODE = '${codigo}'; END IF; RETURN NEW; END $$`).execute(db);
  await sql.raw(`CREATE TRIGGER ${f} BEFORE INSERT ON ${tabela} FOR EACH ROW EXECUTE FUNCTION ${f}()`).execute(db);
  try {
    await fazer();
  } finally {
    await sql.raw(`DROP TRIGGER ${f} ON ${tabela}`).execute(db);
    await sql.raw(`DROP FUNCTION ${f}()`).execute(db);
  }
}
const acertos = async (contaId: number) => (await sql<{ acao: string }>`SELECT acao FROM fin_conta_pagar_compra_acerto WHERE conta_id = ${contaId} ORDER BY id`.execute(db)).rows.map((r) => r.acao);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  app = await bancoDoPapel(db, "erp_app");
  worker = await bancoDoPapel(db, "erp_worker");
  gerente = await atorDoCargo(db, "gerente");
  socio = await atorDoCargo(db, "gerente_geral");
  financeiro = await atorDoCargo(db, "financeiro");
  adm = await atorDoCargo(db, "administrador");
  hoje = (await sql<{ d: string }>`SELECT to_char(clock_timestamp() AT TIME ZONE fuso_horario, 'YYYY-MM-DD') AS d FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!.d;
  carne = (await salvarIngrediente(db, socio, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  fornecedor = (await salvarFornecedor(db, socio, { nome: nome("Frigorífico fictício") })).id;
  const b = nome("Banco compras");
  banco = (await salvarContaFinanceira(db, adm, { tipo: "banco", nome: b })).contas.find((c) => c.nome === b)!.id;
});
afterAll(async () => {
  await Promise.all([app.destroy(), worker.destroy()]);
  await db.destroy();
});

describe("a compra recebida vira conta a pagar (H11)", () => {
  it("uma conta por entrada, com o vencimento informado; de novo e com quatro voltas ao mesmo tempo, uma só", { timeout: 90_000 }, async () => {
    const e = await compra(25_000, { venceEm: dia(28) });
    await Promise.all([1, 2, 3, 4].map(() => lancarComprasRecebidas(worker)));
    await lancarComprasRecebidas(worker);
    const contas = await contaDa(e.movimentoId);
    expect(contas).toHaveLength(1);
    const c = await verContaAPagar(db, financeiro, { id: contas[0]! });
    expect(c).toMatchObject({ origem: "compra", entradaId: Number(e.movimentoId), situacao: "a_aprovar" });
    expect(c.atual).toMatchObject({ valorCentavos: 25_000, fornecedorId: fornecedor, competencia: hoje.slice(0, 7) });
    expect(c.atual.descricao).toContain("Compra de Frigorífico fictício");
    expect(c.atual.parcelas).toEqual([{ numero: 1, vencimento: dia(28), valorCentavos: 25_000, linhaDigitavel: null }]);
    expect(c.criadoPor).toBe(gerente.nome);
  });

  it("sem vencimento informado e sem prazo no fornecedor: vence 30 dias depois da entrada (D37; o prazo do fornecedor e o aviso em financeiro-compras-prazo.teste.ts); a competência é o mês da nota", { timeout: 60_000 }, async () => {
    const e = await compra(5_000, { notaData: "2026-11-20" });
    await lancarComprasRecebidas(worker);
    const c = await verContaAPagar(db, financeiro, { id: (await contaDa(e.movimentoId))[0]! });
    expect(c.atual.parcelas[0]!.vencimento).toBe(dia(30));
    expect(c.atual.competencia).toBe("2026-11");
  });

  it("nota com data antes de 2020: a competência é o mês da entrada (B1)", { timeout: 60_000 }, async () => {
    const e = await compra(5_000, { notaData: "2019-06-10" });
    await lancarComprasRecebidas(worker);
    const c = await verContaAPagar(db, financeiro, { id: (await contaDa(e.movimentoId))[0]! });
    expect(c.atual.competencia).toBe(hoje.slice(0, 7));
  });

  it("valor só em parte das linhas (L1): a conta nasce com o informado e o financeiro é avisado; o mesmo item em duas linhas leva a linha com valor", { timeout: 60_000 }, async () => {
    const feijao = (await salvarIngrediente(db, socio, { nome: nome("Feijão"), unidadeBase: "g", area: "cozinha" })).id;
    const e = await registrarEntrada(app, gerente, {
      fornecedorId: fornecedor,
      notaNumero: `NF-${++n}`,
      itens: [
        { ingredienteId: carne, quantidade: "1000", local: "guardado", valorCentavos: 3_000 },
        { ingredienteId: carne, quantidade: "500", local: "guardado" },
        { ingredienteId: feijao, quantidade: "1000", local: "guardado" },
      ],
    });
    await lancarComprasRecebidas(worker);
    const [conta] = await contaDa(e.movimentoId);
    expect((await verContaAPagar(db, financeiro, { id: conta! })).atual.valorCentavos).toBe(3_000);
    const avisos = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'fin.conta_pagar.compra_incompleta' AND (dados->>'contaId')::int = ${conta!}`.execute(db)).rows;
    expect(avisos).toHaveLength(1);
    expect(avisos[0]!.texto).toContain("valor incompleto: 2 de 3 linhas sem custo");
    // O aviso se resolve sozinho quando o custo fica completo (2ª rodada, L6): com só o feijão corrigido, ainda não.
    const resolvido = async () =>
      (await sql<{ r: Date | null }>`SELECT ${RESOLVIDO_PELO_SISTEMA_EM} AS r FROM aviso a WHERE a.tipo = 'fin.conta_pagar.compra_incompleta' AND (a.dados->>'contaId')::int = ${conta!}`.execute(db)).rows[0]!.r;
    expect(await resolvido()).toBeNull();
    await corrigirCustoDaEntrada(db, socio, { movimentoId: e.movimentoId, itens: [{ ingredienteId: feijao, valorCentavos: 900 }] });
    expect(await resolvido()).toBeNull();
    await corrigirCustoDaEntrada(db, socio, { movimentoId: e.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 4_500 }] });
    expect(await resolvido()).toBeInstanceOf(Date);
  });

  it("a conta cancelada também resolve o aviso de valor incompleto (L6)", { timeout: 60_000 }, async () => {
    const feijao = (await salvarIngrediente(db, socio, { nome: nome("Feijão"), unidadeBase: "g", area: "cozinha" })).id;
    const e = await registrarEntrada(app, gerente, { fornecedorId: fornecedor, notaNumero: `NF-${++n}`, itens: [
      { ingredienteId: carne, quantidade: "1000", local: "guardado", valorCentavos: 2_000 }, { ingredienteId: feijao, quantidade: "1000", local: "guardado" }] });
    await lancarComprasRecebidas(worker);
    const [conta] = await contaDa(e.movimentoId);
    await desfazerMovimento(db, socio, { movimentoId: e.movimentoId, observacao: "Nota errada" });
    await lancarComprasRecebidas(worker);
    const r = (await sql<{ r: Date | null }>`SELECT ${RESOLVIDO_PELO_SISTEMA_EM} AS r FROM aviso a WHERE a.tipo = 'fin.conta_pagar.compra_incompleta' AND (a.dados->>'contaId')::int = ${conta!}`.execute(db)).rows[0]!.r;
    expect(r).toBeInstanceOf(Date);
  });

  it("a fila não entope com compras sem custo (2ª rodada, B1): 250 só com custo estimado e a com custo no fim vira conta na 1ª volta", { timeout: 240_000 }, async () => {
    const semCusto: string[] = [];
    for (let lote = 0; lote < 25; lote++)
      semCusto.push(...(await Promise.all(Array.from({ length: 10 }, () => compra(undefined)))).map((x) => x.movimentoId));
    const boa = await compra(2_222);
    await lancarComprasRecebidas(worker);
    expect(await contaDa(boa.movimentoId)).toHaveLength(1);
    // A que recebe o custo depois (correção de custo) entra na fila e vira conta.
    const depois = semCusto[7]!;
    expect(await contaDa(depois)).toEqual([]);
    await corrigirCustoDaEntrada(db, socio, { movimentoId: depois, itens: [{ ingredienteId: carne, valorCentavos: 3_333 }] });
    await lancarComprasRecebidas(worker);
    const [c] = await contaDa(depois);
    expect((await verContaAPagar(db, financeiro, { id: c! })).atual.valorCentavos).toBe(3_333);
  });

  it("a compra que a conta recusa (B1): três tentativas espaçadas (30 min, 2 h), uma por volta, um aviso sem o erro técnico, e a fila continua", { timeout: 90_000 }, async () => {
    // R$ 110 milhões: o estoque aceita (cada linha até R$ 100 milhões), a conta recusa (até R$ 1 bilhão... por linha da conta, R$ 1 bi).
    const linhas = Array.from({ length: 11 }, () => ({ ingredienteId: carne, quantidade: "1", local: "guardado", valorCentavos: 10_000_000_000 }));
    const grande = await registrarEntrada(app, gerente, { fornecedorId: fornecedor, notaNumero: `NF-${++n}`, itens: linhas });
    const boa = await compra(1_234);
    const r1 = await lancarComprasRecebidas(worker);
    expect(r1.falhas).toBeGreaterThanOrEqual(1);
    expect(await contaDa(boa.movimentoId)).toHaveLength(1);
    expect(await tentativas(grande.movimentoId)).toBe(1);
    // Antes da espera (30 min depois da 1ª falha), nem tenta; duas voltas ao mesmo tempo depois dela contam uma falha só (L1).
    expect((await lancarComprasRecebidas(worker)).falhas).toBe(0);
    await lancarComprasRecebidas(worker, { agora: minutos(29) });
    expect(await tentativas(grande.movimentoId)).toBe(1);
    await Promise.all([1, 2, 3].map(() => lancarComprasRecebidas(worker, { agora: minutos(31) })));
    expect(await tentativas(grande.movimentoId)).toBe(2);
    // A 3ª, só 2 horas depois da 2ª.
    await lancarComprasRecebidas(worker, { agora: minutos(100) });
    expect(await tentativas(grande.movimentoId)).toBe(2);
    await lancarComprasRecebidas(worker, { agora: minutos(125) });
    await lancarComprasRecebidas(worker, { agora: minutos(600) });
    expect(await contaDa(grande.movimentoId)).toEqual([]);
    expect(await tentativas(grande.movimentoId)).toBe(3);
    const aviso = (await sql<{ texto: string; dia: string; dados: Record<string, unknown> }>`
      SELECT a.texto, a.dados, to_char((m.criado_em AT TIME ZONE u.fuso_horario)::date, 'DD/MM/YYYY') AS dia
      FROM fin_compra_falha_aviso f JOIN aviso a ON a.id = f.aviso_id JOIN estoque_movimento m ON m.id = f.movimento_id CROSS JOIN LATERAL (SELECT fuso_horario FROM unidade ORDER BY id LIMIT 1) u
      WHERE f.movimento_id = ${grande.movimentoId}::bigint`.execute(db)).rows;
    expect(aviso).toHaveLength(1);
    // Só o que fazer (L3): o erro técnico fica na tentativa.
    const nomeDoFornecedor = (await sql<{ nome: string }>`SELECT nome FROM fornecedor WHERE id = ${fornecedor}`.execute(db)).rows[0]!.nome;
    expect(aviso[0]!.texto).toBe(`A compra de ${nomeDoFornecedor} em ${aviso[0]!.dia} não virou conta a pagar. Lance à mão em Contas a pagar.`);
    expect(aviso[0]!.dados).toEqual({ entradaId: grande.movimentoId });
    const erro = (await sql<{ erro: string }>`SELECT erro FROM fin_compra_tentativa WHERE movimento_id = ${grande.movimentoId}::bigint ORDER BY id LIMIT 1`.execute(db)).rows[0]!.erro;
    expect(erro.length).toBeGreaterThan(5);
  });

  it("o erro passageiro (deadlock, serialização, trava, conexão) não gasta tentativa (L1)", { timeout: 60_000 }, async () => {
    const e = await compra(1_500);
    for (const codigo of ["40P01", "40001", "55P03", "08006"])
      await comErroSimulado("fin_conta_pagar_compra", e.movimentoId, codigo, async () => {
        const r = await lancarComprasRecebidas(worker);
        expect(r.passageiras, codigo).toBeGreaterThanOrEqual(1);
      });
    expect(await tentativas(e.movimentoId)).toBe(0);
    await lancarComprasRecebidas(worker);
    expect(await contaDa(e.movimentoId)).toHaveLength(1);
  });

  const avisosDeDemora = async (movimentoId: string) =>
    (
      await sql<{ texto: string; resolvido: Date | null }>`
        SELECT a.texto, ${RESOLVIDO_PELO_SISTEMA_EM} AS resolvido FROM fin_compra_demora_aviso f JOIN aviso a ON a.id = f.aviso_id WHERE f.movimento_id = ${movimentoId}::bigint`.execute(db)
    ).rows;
  const contasDaEntrada = async (movimentoId: string) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_conta_pagar_compra WHERE movimento_id = ${movimentoId}::bigint`.execute(db)).rows[0]!.n;

  it("24 horas com valor sem virar conta (40001 que não para): um aviso, a compra continua na fila, nunca uma 2ª conta, e o aviso some quando a conta nasce (PR 771, B1)", { timeout: 60_000 }, async () => {
    const e = await compra(1_700);
    await comErroSimulado("fin_conta_pagar_compra", e.movimentoId, "40001", async () => {
      await lancarComprasRecebidas(worker, { agora: minutos(23 * 60) });
      expect(await avisosDeDemora(e.movimentoId)).toEqual([]);
      const r = await lancarComprasRecebidas(worker, { agora: minutos(25 * 60) });
      expect(r.atrasadas).toBeGreaterThanOrEqual(1);
      await lancarComprasRecebidas(worker, { agora: minutos(48 * 60) });
    });
    expect(await tentativas(e.movimentoId)).toBe(0);
    const [aviso] = await avisosDeDemora(e.movimentoId);
    expect(aviso!.texto).toMatch(
      /^A compra de .+ em \d{2}\/\d{2}\/\d{4} ainda não virou conta a pagar\. O sistema continua tentando: não lance à mão\. Se o pagamento for urgente, avise o programador\.$/,
    );
    expect(aviso!.resolvido).toBeNull();
    // O aviso das 3 falhas (que tira da fila) não foi dado: a compra continua na fila.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM fin_compra_falha_aviso WHERE movimento_id = ${e.movimentoId}::bigint`.execute(db)).rows[0]!.n).toBe(0);
    await lancarComprasRecebidas(worker, { agora: minutos(49 * 60) });
    expect(await contasDaEntrada(e.movimentoId)).toBe(1);
    expect((await avisosDeDemora(e.movimentoId))[0]!.resolvido).toBeInstanceOf(Date);
    // Nunca uma 2ª conta, com mais voltas (também ao mesmo tempo).
    await Promise.all([1, 2, 3].map(() => lancarComprasRecebidas(worker, { agora: minutos(72 * 60) })));
    expect(await contasDaEntrada(e.movimentoId)).toBe(1);
    expect(await avisosDeDemora(e.movimentoId)).toHaveLength(1);
  });

  it("a entrada antiga que recebe custo hoje não é avisada na hora: as 24 horas contam de quando passou a ter valor (PR 771, B1)", { timeout: 60_000 }, async () => {
    const e = await compra(undefined);
    // A entrada (e o começo do financeiro) de 30 horas atrás, só no banco de teste.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await sql`UPDATE fin_compra_inicio SET desde = least(desde, clock_timestamp() - interval '3 days')`.execute(trx);
      await sql`UPDATE estoque_movimento SET criado_em = criado_em - interval '30 hours' WHERE id = ${e.movimentoId}::bigint`.execute(trx);
    });
    await lancarComprasRecebidas(worker);
    expect(await avisosDeDemora(e.movimentoId)).toEqual([]);
    await comErroSimulado("fin_conta_pagar_compra", e.movimentoId, "40001", async () => {
      await corrigirCustoDaEntrada(db, socio, { movimentoId: e.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 4_444 }] });
      await lancarComprasRecebidas(worker, { agora: minutos(60) });
      expect(await avisosDeDemora(e.movimentoId)).toEqual([]);
      await lancarComprasRecebidas(worker, { agora: minutos(25 * 60) });
      expect(await avisosDeDemora(e.movimentoId)).toHaveLength(1);
    });
  });

  it("o aviso das 24 horas e o das 3 falhas são separados: depois das 3 falhas, a compra sai da fila com o aviso de lançar à mão (PR 771, B1)", { timeout: 60_000 }, async () => {
    const e = await compra(1_800);
    await comErroSimulado("fin_conta_pagar_compra", e.movimentoId, "P0001", async () => {
      await lancarComprasRecebidas(worker);
      expect(await tentativas(e.movimentoId)).toBe(1);
      await lancarComprasRecebidas(worker, { agora: minutos(25 * 60) });
      expect(await tentativas(e.movimentoId)).toBe(2);
      expect(await avisosDeDemora(e.movimentoId)).toHaveLength(1);
      await lancarComprasRecebidas(worker, { agora: minutos(30 * 60) });
    });
    expect(await tentativas(e.movimentoId)).toBe(3);
    const tres = (await sql<{ texto: string }>`SELECT a.texto FROM fin_compra_falha_aviso f JOIN aviso a ON a.id = f.aviso_id WHERE f.movimento_id = ${e.movimentoId}::bigint`.execute(db)).rows;
    expect(tres).toHaveLength(1);
    expect(tres[0]!.texto).toContain("Lance à mão em Contas a pagar.");
    // O aviso de demora ("não lance à mão") se resolve sozinho quando vem o das 3 falhas (2ª rodada, L1).
    const demora = await avisosDeDemora(e.movimentoId);
    expect(demora).toHaveLength(1);
    expect(demora[0]!.resolvido).toBeInstanceOf(Date);
  });

  it("com o aviso das 3 falhas, a conta nunca nasce depois, nem com dois workers que tinham a compra na lista (2ª rodada, L2)", { timeout: 60_000 }, async () => {
    const e = await compra(1_900);
    // O aviso das 3 falhas já dado (como se outro worker tivesse acabado de dar a 3ª falha): a compra ainda está na lista
    // desta volta (nenhuma tentativa contada aqui), mas a trava confere de novo.
    const unidade = (await sql<{ id: number }>`SELECT id FROM unidade ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
    const aviso = await criarAlerta(db, { unidadeId: unidade, paraCargos: ["financeiro"], tipo: "fin.conta_pagar.compra_falhou", texto: "Teste: a compra não virou conta." });
    await sql`INSERT INTO fin_compra_falha_aviso (movimento_id, aviso_id) VALUES (${e.movimentoId}::bigint, ${aviso}::bigint)`.execute(db);
    await Promise.all([lancarComprasRecebidas(worker), lancarComprasRecebidas(worker)]);
    expect(await contasDaEntrada(e.movimentoId)).toBe(0);
    // Nem o aviso de demora vem depois do das 3 falhas.
    await lancarComprasRecebidas(worker, { agora: minutos(30 * 60) });
    expect(await contasDaEntrada(e.movimentoId)).toBe(0);
    expect(await avisosDeDemora(e.movimentoId)).toEqual([]);
  });

  it("antes de contar a falha, confere se a conta já existe, se a entrada foi desfeita ou se o acerto já entrou (L2)", { timeout: 60_000 }, async () => {
    const comConta = await compra(1_100);
    const desfeita = await compra(1_200);
    await lancarComprasRecebidas(worker);
    const [c] = await contaDa(comConta.movimentoId);
    await registrarFalhaDaCompra(worker, { tipo: "conta", entrada: comConta.movimentoId }, new Error("falhou"));
    expect(await tentativas(comConta.movimentoId)).toBe(0);
    const [cd] = await contaDa(desfeita.movimentoId);
    const desfez = await desfazerMovimento(db, socio, { movimentoId: desfeita.movimentoId, observacao: "Devolvida" });
    await lancarComprasRecebidas(worker);
    expect(await acertos(cd!)).toEqual(["cancelada"]);
    await registrarFalhaDaCompra(worker, { tipo: "estorno", entrada: desfeita.movimentoId, movimento: desfez.movimentoId, contaId: cd! }, new Error("falhou"));
    expect(await tentativas(desfez.movimentoId)).toBe(0);
    // A entrada desfeita antes de virar conta: a falha não conta.
    const semConta = await compra(1_300);
    await desfazerMovimento(db, socio, { movimentoId: semConta.movimentoId, observacao: "Errada" });
    await registrarFalhaDaCompra(worker, { tipo: "conta", entrada: semConta.movimentoId }, new Error("falhou"));
    expect(await tentativas(semConta.movimentoId)).toBe(0);
    expect(c).toBeGreaterThan(0);
  });

  it("o acerto que falha tem a mesma proteção (L4): tentativas espaçadas, aviso, e os outros acertos seguem", { timeout: 90_000 }, async () => {
    const ruim = await compra(5_000);
    const outra = await compra(5_100);
    await lancarComprasRecebidas(worker);
    const [cr] = await contaDa(ruim.movimentoId);
    const [co] = await contaDa(outra.movimentoId);
    const desfez = await desfazerMovimento(db, socio, { movimentoId: ruim.movimentoId, observacao: "Devolvida" });
    await desfazerMovimento(db, socio, { movimentoId: outra.movimentoId, observacao: "Devolvida" });
    await comErroSimulado("fin_conta_pagar_compra_acerto", desfez.movimentoId, "P0001", async () => {
      await lancarComprasRecebidas(worker);
      expect(await tentativas(desfez.movimentoId)).toBe(1);
      expect(await acertos(co!)).toEqual(["cancelada"]);
      expect((await lancarComprasRecebidas(worker)).falhas).toBe(0);
      expect(await tentativas(desfez.movimentoId)).toBe(1);
      await lancarComprasRecebidas(worker, { agora: minutos(31) });
      await lancarComprasRecebidas(worker, { agora: minutos(125) });
      await lancarComprasRecebidas(worker, { agora: minutos(600) });
    });
    expect(await tentativas(desfez.movimentoId)).toBe(3);
    expect(await acertos(cr!)).toEqual([]);
    const aviso = (await sql<{ texto: string }>`SELECT a.texto FROM fin_compra_falha_aviso f JOIN aviso a ON a.id = f.aviso_id WHERE f.movimento_id = ${desfez.movimentoId}::bigint`.execute(db)).rows;
    expect(aviso).toHaveLength(1);
    expect(aviso[0]!.texto).toMatch(/^A compra de .+ em \d{2}\/\d{2}\/\d{4} foi desfeita, mas a conta a pagar dela não foi cancelada\. Acerte à mão em Contas a pagar\.$/);
  });

  it("sem fornecedor, ou só com custo estimado: não vira conta (o aviso da compra sem valor em financeiro-compras-prazo.teste.ts); o vencimento só na compra e dentro do permitido", { timeout: 60_000 }, async () => {
    const semFornecedor = await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "1000", local: "guardado", valorCentavos: 1_000 }] });
    const estimado = await compra(undefined);
    await lancarComprasRecebidas(worker);
    expect(await contaDa(semFornecedor.movimentoId)).toEqual([]);
    expect(await contaDa(estimado.movimentoId)).toEqual([]);
    expect((await erroDe(registrarSaldoInicial(db, socio, { venceEm: dia(5), itens: [{ ingredienteId: carne, quantidade: "10", local: "guardado" }] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(compra(1_000, { venceEm: "2019-12-31" }))).codigo).toBe("dados_invalidos");
  });

  it("o gerente (não sócio) dá a entrada e informa o vencimento, mas não vê a conta (H12)", { timeout: 60_000 }, async () => {
    const e = await compra(3_000, { venceEm: dia(10) });
    await lancarComprasRecebidas(worker);
    expect(await contaDa(e.movimentoId)).toHaveLength(1);
    expect((await erroDe(listarContasAPagar(db, gerente))).codigo).toBe("sem_permissao");
    expect((await erroDe(verContaAPagar(db, gerente, { id: (await contaDa(e.movimentoId))[0]! }))).codigo).toBe("sem_permissao");
  });
});

describe("os acertos da conta da compra", () => {
  it("entrada desfeita: a conta sem pagamento é cancelada (uma vez só); a já paga gera aviso e não é cancelada", { timeout: 90_000 }, async () => {
    const semPagamento = await compra(4_000);
    const paga = await compra(6_000);
    await lancarComprasRecebidas(worker);
    const [c1] = await contaDa(semPagamento.movimentoId);
    const [c2] = await contaDa(paga.movimentoId);
    await aprovarContaAPagar(db, socio, { id: c2!, versao: 1 });
    await pagarContaAPagar(db, financeiro, { chave: chave(), id: c2!, versao: 1, parcela: 1, contaFinanceiraId: banco, dia: hoje, valorCentavos: 6_000 });
    // O motivo com quebra de linha e tabulação (o estoque aceita; o cancelamento da conta, não): vira espaço (B1).
    await desfazerMovimento(db, socio, { movimentoId: semPagamento.movimentoId, observacao: "Nota lançada\nerrada\tde novo" });
    await desfazerMovimento(db, socio, { movimentoId: paga.movimentoId, observacao: "Mercadoria devolvida" });
    await Promise.all([1, 2, 3].map(() => lancarComprasRecebidas(worker)));
    const v1 = await verContaAPagar(db, financeiro, { id: c1! });
    expect(v1.situacao).toBe("cancelada");
    expect(v1.cancelamento!.motivo).toBe("Entrada de mercadoria desfeita: Nota lançada errada de novo");
    expect(await acertos(c1!)).toEqual(["cancelada"]);
    expect((await verContaAPagar(db, financeiro, { id: c2! })).situacao).toBe("paga");
    expect(await acertos(c2!)).toEqual(["avisada"]);
    const aviso = (await sql<{ tipo: string; para: string[] }>`SELECT a.tipo, a.para_cargos AS para FROM fin_conta_pagar_compra_acerto k JOIN aviso a ON a.id = k.aviso_id WHERE k.conta_id = ${c2!}`.execute(db)).rows;
    expect(aviso).toEqual([{ tipo: "fin.conta_pagar.compra_desfeita", para: ["dono", "gerente_geral", "administrador", "financeiro", "programador"] }]);
    // A auditoria da conta lançada à mão (L5): lançar e cancelar, alvo fin_conta_pagar.
    const aud = (await sql<{ op: string }>`SELECT detalhes->>'operacao' AS op FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar' AND alvo_id = ${String(c1!)} ORDER BY id`.execute(db)).rows.map((x) => x.op);
    expect(aud).toEqual(["lancar_conta_a_pagar", "cancelar_conta_a_pagar"]);
  });

  it("custo corrigido: a conta como nasceu ganha a versão nova (a aprovar); o mesmo valor não muda nada; a mudada à mão gera aviso", { timeout: 90_000 }, async () => {
    const e = await compra(10_000);
    const mudada = await compra(8_000);
    await lancarComprasRecebidas(worker);
    const [c] = await contaDa(e.movimentoId);
    const [m] = await contaDa(mudada.movimentoId);
    await aprovarContaAPagar(db, socio, { id: c!, versao: 1 });
    // O financeiro divide a outra em duas parcelas (mudou à mão).
    const atual = (await verContaAPagar(db, financeiro, { id: m! })).atual;
    // O texto da conta cortado por caractere inteiro (L6) é conferido no teste de unidade abaixo.
    await mudarContaAPagar(db, financeiro, { chave: chave(), id: m!, versao: 1, motivo: "Duas parcelas", categoriaId: atual.categoriaId, descricao: atual.descricao, competencia: atual.competencia, fornecedorId: atual.fornecedorId,
      parcelas: [{ vencimento: dia(10), valorCentavos: 4_000 }, { vencimento: dia(40), valorCentavos: 4_000 }] });
    await corrigirCustoDaEntrada(db, socio, { movimentoId: e.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 12_500 }] });
    await corrigirCustoDaEntrada(db, socio, { movimentoId: e.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 12_500 }] });
    await corrigirCustoDaEntrada(db, socio, { movimentoId: mudada.movimentoId, itens: [{ ingredienteId: carne, valorCentavos: 9_000 }] });
    await lancarComprasRecebidas(worker);
    await lancarComprasRecebidas(worker);
    const v = await verContaAPagar(db, financeiro, { id: c! });
    expect(v.atual).toMatchObject({ versao: 2, valorCentavos: 12_500 });
    expect(v.atual.motivo).toContain("Custo da entrada de mercadoria corrigido");
    expect(v.situacao).toBe("a_aprovar");
    expect(await acertos(c!)).toEqual(["versao", "nada"]);
    // O sócio que corrigiu o custo é o autor da versão: não aprova esta conta (D14; L8).
    expect((await verContaAPagar(db, socio, { id: c! })).podeAprovar).toBe(false);
    const aud = (await sql<{ op: string }>`SELECT detalhes->>'operacao' AS op FROM auditoria WHERE alvo_tipo = 'fin_conta_pagar' AND alvo_id = ${String(c!)} ORDER BY id`.execute(db)).rows.map((x) => x.op);
    expect(aud).toEqual(["lancar_conta_a_pagar", "aprovar_conta_a_pagar", "mudar_conta_a_pagar"]);
    expect((await verContaAPagar(db, financeiro, { id: m! })).atual).toMatchObject({ versao: 2, valorCentavos: 8_000 });
    expect(await acertos(m!)).toEqual(["avisada"]);
  });
});

describe("a compra paga pelo sócio (revisão do PR 775, B1)", () => {
  it("a entrada desfeita com a conta paga pelo sócio: a conta não é cancelada; só avisa", { timeout: 60_000 }, async () => {
    const { lancarMovimentoDoSocio } = await import("../src/index");
    const e = await compra(4_200);
    await lancarComprasRecebidas(worker);
    const [c] = await contaDa(e.movimentoId);
    await lancarMovimentoDoSocio(db, socio, { chave: `aporte-compra-${randomUUID()}`, socioId: socio.usuarioId, tipo: "aporte", valorCentavos: 4_200, dia: hoje, contaPagarId: c!, descricao: "Compra paga pelo sócio" });
    await desfazerMovimento(db, socio, { movimentoId: e.movimentoId, observacao: "Mercadoria devolvida" });
    await lancarComprasRecebidas(worker);
    expect((await verContaAPagar(db, financeiro, { id: c! })).situacao).not.toBe("cancelada");
    expect(await acertos(c!)).toEqual(["avisada"]);
    const texto = (await sql<{ texto: string }>`SELECT a.texto FROM fin_conta_pagar_compra_acerto k JOIN aviso a ON a.id = k.aviso_id WHERE k.conta_id = ${c!}`.execute(db)).rows[0]!.texto;
    expect(texto).toContain(`Esta conta foi paga pelo sócio ${socio.nome}. Peça a um sócio para estornar o aporte e depois cancele esta mesma conta. Não lance outra.`);
  });
});

describe("textoDaConta (L6)", () => {
  it("troca quebras de linha e tabulações por espaço e corta por caractere inteiro (sem quebrar emoji nem acento)", () => {
    expect(textoDaConta("a\nb\tc\r\nd", 50)).toBe("a b c d");
    expect(textoDaConta("😀😀😀", 2)).toBe("😀😀");
    expect(Array.from(textoDaConta("x".repeat(199) + "😀😀", 200))).toHaveLength(200);
  });
});

describe("os avisos da compra no catálogo (L4)", () => {
  // A compra sem valor também vai ao gerente, com o botão das compras do estoque (revisão do PR 789, L5): o catálogo dela está em
  // financeiro-compras-prazo.teste.ts.
  it("título, ícone e o destino Contas a pagar, que exige financeiro.ver", () => {
    for (const tipo of ["fin.conta_pagar.compra_desfeita", "fin.conta_pagar.compra_corrigida", "fin.conta_pagar.compra_incompleta", "fin.conta_pagar.compra_falhou", "fin.conta_pagar.compra_demorando", "fin.conta_pagar.compra_sem_prazo"]) {
      expect(aparenciaDoAviso(tipo, "alerta").titulo, tipo).not.toBe("Aviso");
      expect(destinoDoAviso("financeiro", tipo, "alerta", {}).destino?.caminho, tipo).toBe("/financeiro/contas-a-pagar");
      expect(destinoDoAviso("gerente", tipo, "alerta", {}).visivel, tipo).toBe(false);
    }
  });
});
