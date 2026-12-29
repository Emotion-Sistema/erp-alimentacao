/** Relatórios do estoque (E09 parte 5; decisão 0027). Contra PostgreSQL real. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirContagem,
  consumirNaTransacao,
  desfazerMovimento,
  fecharContagem,
  registrarContagem,
  registrarEntrada,
  registrarPerda,
  relatorioDeContagens,
  relatorioDePerdas,
  salvarIngrediente,
  verContagem,
  valorDoEstoquePorArea,
  type Ator,
} from "../src/index";
import { linhasParaCsv } from "../src/importar-comum";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let cozinheira: Ator;
let supervisor: Ator;
let hoje: string;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  cozinheira = await atorDoCargo(db, "cozinheira");
  supervisor = await atorDoCargo(db, "supervisor");
  hoje = (await sql<{ d: string }>`SELECT to_char(hoje_na_loja(), 'YYYY-MM-DD') AS d`.execute(db)).rows[0]!.d;
});
afterAll(() => db.destroy());

describe("relatórios do estoque", () => {
  it("perdas por motivo, sem as desfeitas; valor só para quem vê custos de todas as áreas", async () => {
    const x = (await salvarIngrediente(db, gerente, { nome: nome("Alface"), unidadeBase: "un", area: "cozinha" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "10", local: "em_uso", valorCentavos: 1000 }] });
    const base = { ingredienteId: x, area: "cozinha", local: "em_uso" };
    await registrarPerda(db, cozinheira, { ...base, quantidade: "2", motivo: "estragou" });
    const p2 = await registrarPerda(db, cozinheira, { ...base, quantidade: "1", motivo: "caiu_ou_quebrou" });
    await desfazerMovimento(db, gerente, { movimentoId: p2.movimentoId, observacao: "não caiu" });
    const r = await relatorioDePerdas(db, gerente, { desde: hoje, ate: hoje });
    const meu = r.itens.filter((i) => i.itemId !== undefined && i.nome.includes(sufixo));
    expect(meu).toEqual([expect.objectContaining({ motivo: "estragou", vezes: 1, quantidade: "2", valorCentavos: "200" })]);
    const rc = await relatorioDePerdas(db, cozinheira, { desde: hoje, ate: hoje });
    expect(rc.totalCentavos).toBeNull();
    expect(rc.itens.filter((i) => i.nome.includes(sufixo))).toHaveLength(1);
    expect((await relatorioDePerdas(db, supervisor, { desde: hoje, ate: hoje })).itens.filter((i) => i.nome.includes(sufixo))).toHaveLength(0);
    expect((await erroDe(relatorioDePerdas(db, gerente, { desde: hoje, ate: "2000-01-01" }))).codigo).toBe("dados_invalidos");
  });

  it("diferenças das contagens e valor por área", async () => {
    const x = (await salvarIngrediente(db, gerente, { nome: nome("Copo"), unidadeBase: "un", area: "cafeteria" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "100", local: "guardado", area: "cafeteria", valorCentavos: 5000 }] });
    const c = await abrirContagem(db, supervisor, { tipo: "item", area: "cafeteria", itens: [{ ingredienteId: x, local: "guardado" }] });
    await registrarContagem(db, supervisor, { contagemId: c.id, contagemItemId: c.linhas[0]!.contagemItemId, quantidade: "90" });
    await fecharContagem(db, supervisor, { contagemId: c.id });
    const r = await relatorioDeContagens(db, gerente, { desde: hoje, ate: hoje, area: "cafeteria" });
    expect(r.linhas.find((l) => l.itemId && l.nome.includes(sufixo))).toMatchObject({ esperado: "100", contado: "90", diferenca: "-10", valorCentavos: "-500" });
    expect((await relatorioDeContagens(db, supervisor, { desde: hoje, ate: hoje })).faltaCentavos).toBeNull();
    const v = await valorDoEstoquePorArea(db, gerente);
    expect(BigInt(v.areas.find((a) => a.area === "cafeteria")!.valorCentavos)).toBeGreaterThanOrEqual(4500n);
    expect((await erroDe(valorDoEstoquePorArea(db, supervisor))).codigo).toBe("sem_permissao");
  });

  it("diferença vale o que o ajuste lançou (não muda com compra mais cara); ajuste desfeito sai; área alheia é recusada", async () => {
    const nomeTampa = nome("Tampa");
    const x = (await salvarIngrediente(db, gerente, { nome: nomeTampa, unidadeBase: "un", area: "cafeteria" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "100", local: "guardado", area: "cafeteria", valorCentavos: 1000 }] });
    const contar = async (q: string) => {
      const c = await abrirContagem(db, supervisor, { tipo: "item", area: "cafeteria", itens: [{ ingredienteId: x, local: "guardado" }] });
      await registrarContagem(db, supervisor, { contagemId: c.id, contagemItemId: c.linhas[0]!.contagemItemId, quantidade: q });
      await fecharContagem(db, supervisor, { contagemId: c.id });
      return c.id;
    };
    const c1 = await contar("90");
    const minha = async () => (await relatorioDeContagens(db, gerente, { desde: hoje, ate: hoje, area: "cafeteria" })).linhas.filter((l) => l.nome === nomeTampa);
    expect(await minha()).toEqual([expect.objectContaining({ contagemId: c1, diferenca: "-10", aplicado: "-10", valorCentavos: "-100" })]);
    // Compra bem mais cara depois: o valor lançado na contagem não muda.
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "10", local: "guardado", area: "cafeteria", valorCentavos: 10000 }] });
    expect((await minha())[0]!.valorCentavos).toBe("-100");
    const antes = await relatorioDeContagens(db, gerente, { desde: hoje, ate: hoje, area: "cafeteria" });
    expect(antes.cortado).toBe(false);
    // Desfeito o ajuste, a linha sai do relatório e dos totais.
    const fim = (await verContagem(db, gerente, { contagemId: c1 })).fim!;
    await desfazerMovimento(db, gerente, { movimentoId: fim.movimentoId!, observacao: "contei errado" });
    expect(await minha()).toEqual([]);
    const depois = await relatorioDeContagens(db, gerente, { desde: hoje, ate: hoje, area: "cafeteria" });
    expect(BigInt(antes.faltaCentavos!) - BigInt(depois.faltaCentavos!)).toBe(100n);
    // Quem não cuida da área não filtra por ela.
    expect((await erroDe(relatorioDeContagens(db, cozinheira, { desde: hoje, ate: hoje, area: "cafeteria" }))).codigo).toBe("sem_permissao");
    expect((await erroDe(relatorioDePerdas(db, cozinheira, { desde: hoje, ate: hoje, area: "cafeteria" }))).codigo).toBe("sem_permissao");
  });

  it("valor por área soma exatamente a entrada nova", async () => {
    const x = (await salvarIngrediente(db, gerente, { nome: nome("Guardanapo"), unidadeBase: "un", area: "cafeteria" })).id;
    const caf = async () => BigInt((await valorDoEstoquePorArea(db, gerente)).areas.find((a) => a.area === "cafeteria")?.valorCentavos ?? "0");
    const antes = await caf();
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "30", local: "guardado", area: "cafeteria", valorCentavos: 3333 }] });
    expect((await caf()) - antes).toBe(3333n);
  });

  it("falta limitada pelo que havia: o relatório traz a diferença contada e o que o ajuste lançou de fato", async () => {
    const nomePresunto = nome("Presunto");
    const x = (await salvarIngrediente(db, gerente, { nome: nomePresunto, unidadeBase: "un", area: "cozinha" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "5", local: "em_uso", valorCentavos: 500 }] });
    const c = await abrirContagem(db, cozinheira, { tipo: "item", area: "cozinha", itens: [{ ingredienteId: x, local: "em_uso" }] });
    await registrarContagem(db, cozinheira, { contagemId: c.id, contagemItemId: c.linhas[0]!.contagemItemId, quantidade: "0" });
    // Venda de 3 entre contar e fechar: a falta de 5 só tem 2 para tirar.
    await db.transaction().execute((trx) => consumirNaTransacao(trx, { autorId: gerente.usuarioId, chave: `teste-${randomUUID()}`, itens: [{ ingredienteId: x, quantidade: "3" }] }));
    await fecharContagem(db, cozinheira, { contagemId: c.id });
    const linhas = (await relatorioDeContagens(db, gerente, { desde: hoje, ate: hoje, area: "cozinha" })).linhas.filter((l) => l.nome === nomePresunto);
    expect(linhas).toEqual([expect.objectContaining({ contagemId: c.id, esperado: "5", contado: "0", diferenca: "-5", aplicado: "-2", valorCentavos: "-200" })]);
    // Quem conta (uma área só) vê a mesma linha, sem valor.
    const daCozinheira = (await relatorioDeContagens(db, cozinheira, { desde: hoje, ate: hoje })).linhas.filter((l) => l.nome === nomePresunto);
    expect(daCozinheira).toEqual([expect.objectContaining({ diferenca: "-5", aplicado: "-2", valorCentavos: null })]);
  });

  it("cargo com uma área só: relatórios sem valor e só da própria área; valor por área recusado", async () => {
    // Uma perda e uma diferença em cada lado (cozinha e cafeteria).
    const nomeCoz = nome("Farinha");
    const nomeCaf = nome("Canudo");
    const coz = (await salvarIngrediente(db, gerente, { nome: nomeCoz, unidadeBase: "g", area: "cozinha" })).id;
    const caf = (await salvarIngrediente(db, gerente, { nome: nomeCaf, unidadeBase: "un", area: "cafeteria" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: coz, quantidade: "100", local: "em_uso", valorCentavos: 1000 }] });
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: caf, quantidade: "100", local: "em_uso", area: "cafeteria", valorCentavos: 1000 }] });
    await registrarPerda(db, gerente, { ingredienteId: coz, quantidade: "10", area: "cozinha", local: "em_uso", motivo: "estragou" });
    await registrarPerda(db, gerente, { ingredienteId: caf, quantidade: "10", area: "cafeteria", local: "em_uso", motivo: "estragou" });
    const perdas = await relatorioDePerdas(db, cozinheira, { desde: hoje, ate: hoje });
    expect(perdas.totalCentavos).toBeNull();
    expect(perdas.porMotivo.every((x) => x.valorCentavos === null)).toBe(true);
    expect(perdas.itens.every((x) => x.valorCentavos === null)).toBe(true);
    const nomes = perdas.itens.map((x) => x.nome);
    expect(nomes).toContain(nomeCoz);
    expect(nomes).not.toContain(nomeCaf);
    // A gestão vê as duas, com valor.
    const daGestao = await relatorioDePerdas(db, gerente, { desde: hoje, ate: hoje });
    expect(daGestao.itens.filter((x) => x.nome === nomeCoz || x.nome === nomeCaf).map((x) => [x.nome, x.valorCentavos]).sort()).toEqual(
      [[nomeCoz, "100"], [nomeCaf, "100"]].sort(),
    );
    expect(daGestao.totalCentavos).not.toBeNull();
    const difs = await relatorioDeContagens(db, cozinheira, { desde: hoje, ate: hoje });
    expect(difs.linhas.every((l) => l.area === "cozinha" && l.valorCentavos === null)).toBe(true);
    expect([difs.faltaCentavos, difs.sobraCentavos]).toEqual([null, null]);
    // Pedir a área que não é dela e o valor do estoque: recusados.
    expect((await erroDe(relatorioDeContagens(db, cozinheira, { desde: hoje, ate: hoje, area: "cafeteria" }))).codigo).toBe("sem_permissao");
    expect((await erroDe(valorDoEstoquePorArea(db, cozinheira))).codigo).toBe("sem_permissao");
  });

  it("corte de 2.000 linhas: ficam as mais recentes, avisa que cortou e os totais contam o período inteiro", async () => {
    // 1.001 contagens fechadas num dia antigo (nenhum outro teste usa), 2 linhas com diferença cada: 2.002 linhas. Gravadas
    // direto no banco (o relatório só lê); a mais antiga tem valores grandes para o total provar que ela entrou.
    const x = (await salvarIngrediente(db, gerente, { nome: nome("Sal"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, gerente, { itens: [{ ingredienteId: x, quantidade: "1", local: "em_uso", valorCentavos: 1 }] });
    const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${x}`.execute(db)).rows[0]!.id;
    const u = gerente.usuarioId;
    const inicio = "2020-03-01 13:00:00+00";
    await db.transaction().execute(async (trx) => {
      await sql`INSERT INTO estoque_contagem (tipo, area, aberta_por, aberta_em)
        SELECT 'item', 'cozinha', ${u}, ${inicio}::timestamptz + g * interval '30 seconds' FROM generate_series(0, 1000) g ORDER BY g`.execute(trx);
      await sql`INSERT INTO estoque_contagem_item (contagem_id, item_id, local)
        SELECT c.id, ${item}, l FROM estoque_contagem c CROSS JOIN (VALUES ('em_uso'), ('guardado')) v(l)
        WHERE c.aberta_por = ${u} AND c.aberta_em BETWEEN ${inicio}::timestamptz AND ${inicio}::timestamptz + interval '1 day' AND c.tipo = 'item'
          AND NOT EXISTS (SELECT 1 FROM estoque_contagem_item ci WHERE ci.contagem_id = c.id)`.execute(trx);
      await sql`INSERT INTO estoque_contagem_registro (contagem_item_id, contado, esperado, contado_por, contado_em)
        SELECT ci.id, CASE ci.local WHEN 'em_uso' THEN 7 ELSE 12 END, 10, ${u}, c.aberta_em + interval '1 minute'
        FROM estoque_contagem_item ci JOIN estoque_contagem c ON c.id = ci.contagem_id
        WHERE ci.item_id = ${item} AND c.aberta_em BETWEEN ${inicio}::timestamptz AND ${inicio}::timestamptz + interval '1 day'`.execute(trx);
      await sql`INSERT INTO estoque_contagem_fim (contagem_id, situacao, por, em, valores)
        SELECT c.id, 'fechada', ${u}, c.aberta_em + interval '2 minutes',
          jsonb_object_agg(ci.id::text, CASE WHEN c.aberta_em = ${inicio}::timestamptz
            THEN CASE ci.local WHEN 'em_uso' THEN -100000 ELSE 70000 END
            ELSE CASE ci.local WHEN 'em_uso' THEN -300 ELSE 200 END END)
        FROM estoque_contagem c JOIN estoque_contagem_item ci ON ci.contagem_id = c.id
        WHERE ci.item_id = ${item} AND c.aberta_em BETWEEN ${inicio}::timestamptz AND ${inicio}::timestamptz + interval '1 day'
        GROUP BY c.id, c.aberta_em`.execute(trx);
    });
    const ids = (await sql<{ id: number }>`SELECT DISTINCT ci.contagem_id AS id FROM estoque_contagem_item ci WHERE ci.item_id = ${item} ORDER BY 1`.execute(db)).rows.map((r) => r.id);
    expect(ids).toHaveLength(1001);
    const maisAntiga = (await sql<{ id: number }>`SELECT id FROM estoque_contagem WHERE id = ANY(${ids}::int[]) ORDER BY aberta_em LIMIT 1`.execute(db)).rows[0]!.id;
    const r = await relatorioDeContagens(db, gerente, { desde: "2020-03-01", ate: "2020-03-02", area: "cozinha" });
    expect(r.cortado).toBe(true);
    expect(r.linhas).toHaveLength(2000);
    // As 2 linhas que sobraram são as da contagem mais antiga; as outras 1.000 contagens vêm inteiras.
    expect(r.linhas.some((l) => l.contagemId === maisAntiga)).toBe(false);
    expect(new Set(r.linhas.map((l) => l.contagemId)).size).toBe(1000);
    // Em ordem do fechamento mais recente para o mais antigo.
    const em = r.linhas.map((l) => l.fechadaEm);
    expect([...em].sort().reverse()).toEqual(em);
    // Totais do período inteiro: com a contagem cortada (soma das 2.000 mostradas daria 300.000 e 200.000).
    expect([r.faltaCentavos, r.sobraCentavos]).toEqual([String(1000 * 300 + 100000), String(1000 * 200 + 70000)]);
    const mostradas = r.linhas.reduce((t, l) => t + BigInt(l.valorCentavos!), 0n);
    expect(mostradas).toBe(BigInt(1000 * -300 + 1000 * 200));
    expect(r.linhas[0]).toMatchObject({ esperado: "10", diferenca: expect.stringMatching(/^(-3|2)$/) });
    // Quem tem uma área só também vê o corte, sem valor e sem totais.
    const daCozinheira = await relatorioDeContagens(db, cozinheira, { desde: "2020-03-01", ate: "2020-03-02" });
    expect([daCozinheira.cortado, daCozinheira.linhas.length, daCozinheira.faltaCentavos, daCozinheira.sobraCentavos]).toEqual([true, 2000, null, null]);
    expect(daCozinheira.linhas.every((l) => l.valorCentavos === null)).toBe(true);
    // Outro período (o dia seguinte, sem essas contagens): não avisa.
    const semCorte = await relatorioDeContagens(db, gerente, { desde: "2020-03-02", ate: "2020-03-02", area: "cozinha" });
    expect(semCorte.linhas.filter((l) => ids.includes(l.contagemId))).toEqual([]);
    expect(semCorte.cortado).toBe(false);
  });

  it("CSV: número negativo fica número; fórmula continua protegida", () => {
    expect(linhasParaCsv([["-10", "-12,50", "-1.234,5", "=1+1", "-1+2", "@x", "+5"]])).toBe("\ufeff-10;-12,50;-1.234,5;'=1+1;'-1+2;'@x;'+5\r\n");
  });
});
