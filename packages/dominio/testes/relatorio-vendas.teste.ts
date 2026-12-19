/**
 * Relatório de vendas (decisão 0042, parte 10), contra PostgreSQL real: somas do período e do anterior,
 * item e pedido cancelados fora, vendas por canal (participação e tíquete), mais vendidos, linha por hora
 * e por dia, fuso de São Paulo perto da meia-noite, período personalizado (limites e validação), o mesmo
 * número da tela Hoje e a permissão de cada parte por cargo (sócios e financeiro veem tudo; o gerente fica
 * sem Mês e Personalizado; supervisor, caixa e atendente são recusados, com a recusa na auditoria).
 *
 * Cada bloco usa uma loja própria (as vendas de outros arquivos não entram nas somas).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  PERMISSOES,
  centavosNaPlanilha,
  decimosNaPlanilha,
  CARGOS,
  painelDeHoje,
  participacaoEmDecimos,
  periodosDoRelatorio,
  podeVerLucroBruto,
  relatorioDeVendas,
  salvarCategoria,
  salvarProduto,
  textoDecimos,
  variacaoEmDecimos,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let dono: Ator;
let socioGerente: Ator;
let admin: Ator;
let gerente: Ator;
let financeiro: Ator;
let supervisor: Ator;
let caixa: Ator;
let atendente: Ator;
let cafe: number;
let pao: number;
let lanche: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const ch = () => `teste-relatorio-${sufixo}-${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  dono = await atorDoCargo(db, "dono");
  socioGerente = await atorDoCargo(db, "gerente_geral");
  admin = await atorDoCargo(db, "administrador");
  gerente = await atorDoCargo(db, "gerente");
  financeiro = await atorDoCargo(db, "financeiro");
  supervisor = await atorDoCargo(db, "supervisor");
  caixa = await atorDoCargo(db, "caixa");
  atendente = await atorDoCargo(db, "atendente");
  const cat = (await salvarCategoria(db, socioGerente, { nome: nome("Relatório") })).id;
  const tp = (await sql<{ id: number }>`SELECT id FROM tipo_producao ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
  const produto = async (base: string) =>
    (await salvarProduto(db, socioGerente, { nome: nome(base), categoriaId: cat, tipoProducaoId: tp, precoCentavos: 1000, tempoPreparoMin: 5 })).id;
  cafe = await produto("Café");
  pao = await produto("Pão de queijo");
  lanche = await produto("X-Salada");
});
afterAll(async () => {
  await db.destroy();
});

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

async function loja(): Promise<number> {
  return (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja relatório")} FROM unidade WHERE id = ${dono.unidadeId} RETURNING id`.execute(db)).rows[0]!
    .id;
}
const na = (a: Ator, u: number): Ator => ({ ...a, unidadeId: u });

type Tipo = "mesa" | "balcao" | "retirada" | "delivery";

/**
 * Só no teste: uma venda enviada à produção num instante escolhido, gravada como o envio grava (rodada
 * aberta com os itens e o preço aplicado; depois enviada). `cancelados`: unidades canceladas do item.
 */
async function venda(u: number, em: string, itens: { produto?: number; centavos: number; qtd?: number; cancelados?: number }[], o: { tipo?: Tipo; pedidoCancelado?: boolean } = {}) {
  const autor = socioGerente.usuarioId;
  const tipo = o.tipo ?? "balcao";
  const p = (
    await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, nome, canal, aberto_por, aberto_em)
      VALUES (${u}, ${tipo === "delivery" ? "retirada" : tipo}, ${tipo === "mesa" ? "m1" : null}, ${tipo === "mesa" ? null : "Cliente Teste"},
        ${tipo === "delivery" ? "delivery" : "loja"}, ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)
  ).rows[0]!.id;
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${p}, 1, ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)).rows[0]!.id;
  const cancelar: { item: number; quantidade: number }[] = [];
  for (const i of itens) {
    const q = i.qtd ?? 1;
    const item = (
      await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
        VALUES (${r}, ${i.produto ?? cafe}, ${q}, ${autor}, ${em}::timestamptz, ${i.centavos}, ${i.centavos * q}, '{}'::jsonb) RETURNING id`.execute(db)
    ).rows[0]!.id;
    if (i.cancelados) cancelar.push({ item, quantidade: i.cancelados });
  }
  await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = ${em}::timestamptz WHERE id = ${r}`.execute(db);
  for (const c of cancelar)
    await sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, chave, por, em)
      VALUES (${c.item}, ${c.quantidade}, false, 'Cancelado no teste', ${ch()}, ${autor}, ${em}::timestamptz)`.execute(db);
  if (o.pedidoCancelado) await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p}, 'cancelado', ${autor})`.execute(db);
  return p;
}

/** Rodada ainda aberta (não enviada): não é venda. */
async function rascunho(u: number, em: string) {
  const autor = socioGerente.usuarioId;
  const p = (
    await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em) VALUES (${u}, 'balcao', 'Rascunho', 'loja', ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)
  ).rows[0]!.id;
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${p}, 1, ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em) VALUES (${r}, ${cafe}, 1, ${autor}, ${em}::timestamptz)`.execute(db);
}

// Sábado, 14/11/2026, 13h em São Paulo (16h UTC). Sábado passado: 07/11.
const SABADO_13H = new Date("2026-11-14T16:00:00Z");

describe("somas, canais e mais vendidos", () => {
  let u: number;
  beforeAll(async () => {
    u = await loja();
    // Hoje (14/11), antes das 13h: mesa, balcão, retirada e delivery.
    await venda(u, "2026-11-14T14:00:00Z", [{ produto: lanche, centavos: 2590, qtd: 2 }, { produto: cafe, centavos: 600 }], { tipo: "mesa" }); // 5780
    await venda(u, "2026-11-14T14:30:00Z", [{ produto: pao, centavos: 550, qtd: 4, cancelados: 1 }]); // balcão: 3 x 550 = 1650
    await venda(u, "2026-11-14T15:00:00Z", [{ produto: cafe, centavos: 600, qtd: 3 }], { tipo: "retirada" }); // 1800
    await venda(u, "2026-11-14T15:20:00Z", [{ produto: lanche, centavos: 2990 }], { tipo: "delivery" }); // 2990
    // Fora: pedido cancelado, item cancelado por inteiro, rodada não enviada e venda depois de agora.
    await venda(u, "2026-11-14T15:30:00Z", [{ produto: lanche, centavos: 9999 }], { pedidoCancelado: true });
    await venda(u, "2026-11-14T15:40:00Z", [{ produto: pao, centavos: 550, qtd: 2, cancelados: 2 }]);
    await rascunho(u, "2026-11-14T15:45:00Z");
    await venda(u, "2026-11-14T18:00:00Z", [{ produto: cafe, centavos: 7777 }]);
    // Sábado passado (07/11): antes das 13h e depois (só no gráfico).
    await venda(u, "2026-11-07T14:00:00Z", [{ produto: cafe, centavos: 4000 }]);
    await venda(u, "2026-11-07T18:00:00Z", [{ produto: cafe, centavos: 1000 }]);
    // Dias anteriores da semana (7 dias) e do mês.
    await venda(u, "2026-11-10T15:00:00Z", [{ produto: pao, centavos: 550, qtd: 10 }], { tipo: "mesa" }); // 5500
    await venda(u, "2026-11-02T15:00:00Z", [{ produto: cafe, centavos: 600 }]); // 600 (mês, fora dos 7 dias)
    // Mês passado, até o dia 14 às 13h.
    await venda(u, "2026-10-05T15:00:00Z", [{ produto: cafe, centavos: 3000 }]);
  });

  it("hoje: vendas, pedidos e tíquete, sem cancelado, sem rascunho e só até agora", async () => {
    const r = await relatorioDeVendas(db, na(dono, u), {}, { agora: SABADO_13H });
    expect(r.periodo).toBe("hoje");
    expect(r.fuso).toBe("America/Sao_Paulo");
    expect([r.de, r.ate, r.anteriorDe, r.anteriorAte, r.hoje]).toEqual(["2026-11-14", "2026-11-14", "2026-11-07", "2026-11-07", "2026-11-14"]);
    expect(r.comparacao).toBe("sábado passado");
    expect(r.vendasCentavos).toEqual({ atual: 5780 + 1650 + 1800 + 2990, anterior: 4000 });
    expect(r.pedidos).toEqual({ atual: 4, anterior: 1 });
    expect(r.ticketCentavos).toEqual({ atual: Math.round(12220 / 4), anterior: 4000 });
    for (const v of [r.vendasCentavos.atual, r.ticketCentavos!.atual, ...r.canais.map((c) => c.valorCentavos)]) expect(Number.isInteger(v)).toBe(true);
  });

  it("vendas por canal: pedidos, valor, participação em décimos de ponto e tíquete", async () => {
    const r = await relatorioDeVendas(db, na(dono, u), {}, { agora: SABADO_13H });
    expect(r.canais).toEqual([
      { canal: "mesa", nome: "Mesa", pedidos: 1, valorCentavos: 5780, participacaoDecimos: 473, ticketCentavos: 5780 },
      { canal: "balcao", nome: "Balcão", pedidos: 1, valorCentavos: 1650, participacaoDecimos: 135, ticketCentavos: 1650 },
      { canal: "retirada", nome: "Retirada", pedidos: 1, valorCentavos: 1800, participacaoDecimos: 147, ticketCentavos: 1800 },
      { canal: "delivery", nome: "Delivery", pedidos: 1, valorCentavos: 2990, participacaoDecimos: 245, ticketCentavos: 2990 },
    ]);
    // A soma dos canais fecha com o total.
    expect(r.canais.reduce((t, c) => t + c.valorCentavos, 0)).toBe(r.vendasCentavos.atual);
    expect(r.canais.reduce((t, c) => t + c.pedidos!, 0)).toBe(r.pedidos!.atual);
  });

  it("mais vendidos: unidades sem as canceladas, do maior para o menor", async () => {
    const r = await relatorioDeVendas(db, na(dono, u), {}, { agora: SABADO_13H });
    expect(r.maisVendidos!.map((p) => [p.produtoId, p.quantidade, p.valorCentavos])).toEqual([
      [cafe, 4, 600 + 1800],
      [lanche, 3, 5180 + 2990],
      [pao, 3, 1650],
    ]);
    expect(r.maisVendidos![0]!.nome).toContain("Café");
    expect(r.maisVendidos![0]!.categoria).toContain("Relatório");
  });

  it("linha por hora em Hoje: as horas que ainda não chegaram só com a semana passada", async () => {
    const r = await relatorioDeVendas(db, na(dono, u), {}, { agora: SABADO_13H });
    expect(r.grafico.tipo).toBe("hora");
    const p = (h: string) => r.grafico.pontos.find((x) => x.rotulo === h);
    expect(p("11h")).toEqual({ rotulo: "11h", atual: 5780 + 1650, anterior: 4000 });
    expect(p("12h")).toEqual({ rotulo: "12h", atual: 1800 + 2990, anterior: 0 });
    expect(p("15h")).toEqual({ rotulo: "15h", atual: null, anterior: 1000 });
  });

  it("7 dias: por dia, contra os 7 dias antes", async () => {
    const r = await relatorioDeVendas(db, na(dono, u), { periodo: "7dias" }, { agora: SABADO_13H });
    expect([r.de, r.ate, r.anteriorDe, r.anteriorAte]).toEqual(["2026-11-08", "2026-11-14", "2026-11-01", "2026-11-07"]);
    expect(r.grafico.tipo).toBe("dia");
    expect(r.grafico.pontos.map((x) => x.rotulo)).toEqual(["08/11", "09/11", "10/11", "11/11", "12/11", "13/11", "14/11"]);
    expect(r.vendasCentavos).toEqual({ atual: 12220 + 5500, anterior: 600 + 4000 });
    expect(r.grafico.pontos.find((x) => x.rotulo === "10/11")).toEqual({ rotulo: "10/11", atual: 5500, anterior: 0 });
    // O anterior de 10/11 é 03/11; o de 08/11 é 01/11 (o dia 02/11 é o segundo ponto).
    expect(r.grafico.pontos[1]!.anterior).toBe(600);
  });

  it("mês: do dia 1 até agora, contra o mesmo trecho do mês passado", async () => {
    const r = await relatorioDeVendas(db, na(dono, u), { periodo: "mes" }, { agora: SABADO_13H });
    expect([r.de, r.ate, r.anteriorDe]).toEqual(["2026-11-01", "2026-11-14", "2026-10-01"]);
    expect(r.vendasCentavos).toEqual({ atual: 12220 + 5500 + 600 + 4000 + 1000, anterior: 3000 });
    expect(r.comparacao).toBe("mês passado");
  });

  it("personalizado: dias inteiros, contra os mesmos tantos dias logo antes", async () => {
    const r = await relatorioDeVendas(db, na(financeiro, u), { periodo: "personalizado", de: "2026-11-07", ate: "2026-11-10" }, { agora: SABADO_13H });
    expect([r.de, r.ate, r.anteriorDe, r.anteriorAte]).toEqual(["2026-11-07", "2026-11-10", "2026-11-03", "2026-11-06"]);
    expect(r.comparacao).toBe("os 4 dias antes");
    expect(r.vendasCentavos).toEqual({ atual: 4000 + 1000 + 5500, anterior: 0 });
    expect(r.grafico.pontos).toHaveLength(4);
    // Um dia só: por hora, o dia inteiro.
    const um = await relatorioDeVendas(db, na(dono, u), { periodo: "personalizado", de: "2026-11-07", ate: "2026-11-07" }, { agora: SABADO_13H });
    expect(um.grafico.tipo).toBe("hora");
    expect(um.vendasCentavos.atual).toBe(5000);
    expect(um.comparacao).toBe("o dia antes");
  });

  it("bate com a tela Hoje em Hoje, Ontem, 7 dias e Mês", async () => {
    for (const periodo of ["hoje", "ontem", "7dias", "mes"] as const) {
      const r = await relatorioDeVendas(db, na(dono, u), periodo === "hoje" ? {} : { periodo }, { agora: SABADO_13H });
      const h = await painelDeHoje(db, na(dono, u), periodo === "hoje" ? {} : { periodo }, { agora: SABADO_13H });
      expect(r.vendasCentavos, periodo).toEqual(h.vendas!.totalCentavos);
      expect(r.ticketCentavos, periodo).toEqual(h.vendas!.ticketMedioCentavos);
      expect({ atual: r.pedidos!.atual, anterior: r.pedidos!.anterior }, periodo).toEqual({ atual: h.pedidos!.atual, anterior: h.pedidos!.anterior });
      expect(r.comparacao, periodo).toBe(h.comparacao);
      // A mesma linha do gráfico, ponto a ponto.
      expect(r.grafico.pontos.map((x) => [x.atual, x.anterior]), periodo).toEqual(h.grafico!.barras.map((x) => [x.atual, x.anterior]));
    }
  });
});

describe("fuso da loja perto da meia-noite", () => {
  let u: number;
  beforeAll(async () => {
    u = await loja();
    // 23h59 de sexta, 13/11, em São Paulo = 02h59 UTC de 14/11; 00h01 de sábado, 14/11 = 03h01 UTC.
    await venda(u, "2026-11-14T02:59:00Z", [{ centavos: 1111 }]);
    await venda(u, "2026-11-14T03:01:00Z", [{ centavos: 2222 }]);
  });

  it("às 00h30 de sábado, hoje só tem a venda de 00h01; a de 23h59 é de ontem", async () => {
    const agora = new Date("2026-11-14T03:30:00Z");
    const hoje = await relatorioDeVendas(db, na(dono, u), {}, { agora });
    expect(hoje.de).toBe("2026-11-14");
    expect(hoje.vendasCentavos.atual).toBe(2222);
    expect(hoje.grafico.pontos.find((x) => x.rotulo === "0h")?.atual).toBe(2222);
    const ontem = await relatorioDeVendas(db, na(dono, u), { periodo: "ontem" }, { agora });
    expect(ontem.de).toBe("2026-11-13");
    expect(ontem.vendasCentavos.atual).toBe(1111);
    expect(ontem.grafico.pontos.find((x) => x.rotulo === "23h")?.atual).toBe(1111);
  });

  it("no personalizado, cada venda cai no dia da loja (não no dia UTC)", async () => {
    const agora = new Date("2026-11-20T15:00:00Z");
    const sexta = await relatorioDeVendas(db, na(dono, u), { periodo: "personalizado", de: "2026-11-13", ate: "2026-11-13" }, { agora });
    expect(sexta.vendasCentavos.atual).toBe(1111);
    const dois = await relatorioDeVendas(db, na(dono, u), { periodo: "personalizado", de: "2026-11-13", ate: "2026-11-14" }, { agora });
    expect(dois.grafico.pontos).toEqual([
      { rotulo: "13/11", atual: 1111, anterior: 0 },
      { rotulo: "14/11", atual: 2222, anterior: 0 },
    ]);
  });

  it("às 23h50 de sábado (02h50 UTC de domingo), hoje ainda é sábado", async () => {
    const r = await relatorioDeVendas(db, na(dono, u), {}, { agora: new Date("2026-11-15T02:50:00Z") });
    expect(r.de).toBe("2026-11-14");
    expect(r.hoje).toBe("2026-11-14");
    expect(r.vendasCentavos.atual).toBe(2222);
  });
});

describe("período inválido é recusado no servidor", () => {
  const casos: [string, unknown][] = [
    ["período que não existe", { periodo: "semana" }],
    ["campo a mais", { periodo: "hoje", loja: 2 }],
    ["datas fora do personalizado", { periodo: "7dias", de: "2026-11-01", ate: "2026-11-02" }],
    ["personalizado sem datas", { periodo: "personalizado" }],
    ["personalizado sem a data final", { periodo: "personalizado", de: "2026-11-01" }],
    ["data que não existe", { periodo: "personalizado", de: "2026-02-30", ate: "2026-03-02" }],
    ["data em outro formato", { periodo: "personalizado", de: "01/11/2026", ate: "2026-11-02" }],
    ["inicial depois da final", { periodo: "personalizado", de: "2026-11-10", ate: "2026-11-01" }],
    ["mais de 366 dias", { periodo: "personalizado", de: "2025-11-01", ate: "2026-11-02" }],
    ["final depois de hoje", { periodo: "personalizado", de: "2026-11-10", ate: "2026-11-15" }],
    ["ano zero (antes derrubava a página)", { periodo: "personalizado", de: "0000-01-01", ate: "0000-12-31" }],
    ["antes da data mínima", { periodo: "personalizado", de: "2019-12-31", ate: "2020-01-05" }],
    ["não é objeto", "hoje"],
  ];
  for (const [caso, dados] of casos)
    it(caso, async () => {
      const e = await erroDe(relatorioDeVendas(db, dono, dados, { agora: SABADO_13H }));
      expect(e.codigo).toBe("dados_invalidos");
    });

  it("a data mínima tem mensagem clara e 01/01/2020 passa", async () => {
    const e = await erroDe(relatorioDeVendas(db, dono, { periodo: "personalizado", de: "0000-01-01", ate: "0000-01-02" }, { agora: SABADO_13H }));
    expect(e.message).toBe("A data inicial não pode ser antes de 01/01/2020.");
    const r = await relatorioDeVendas(db, dono, { periodo: "personalizado", de: "2020-01-01", ate: "2020-01-31" }, { agora: SABADO_13H });
    expect(r.anteriorDe).toBe("2019-12-01");
  });

  it("366 dias é o limite e passa", async () => {
    const r = await relatorioDeVendas(db, dono, { periodo: "personalizado", de: "2025-11-14", ate: "2026-11-14" }, { agora: SABADO_13H });
    expect(r.grafico.pontos).toHaveLength(366);
    expect(r.anteriorAte).toBe("2025-11-13");
  });
});

describe("permissão por bloco e por cargo (decisões 0041 e 0042)", () => {
  const recusas = async (usuarioId: number, acao: string) =>
    (
      await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${usuarioId} AND acao = ${acao} AND resultado = 'recusado' AND alvo_tipo = 'relatorio_vendas'`.execute(
        db,
      )
    ).rows[0]!.n;

  it("sócios, administrador e financeiro: todos os períodos", async () => {
    for (const a of [dono, socioGerente, admin, financeiro]) {
      expect(periodosDoRelatorio(a.cargoAtivo)).toEqual(["hoje", "ontem", "7dias", "mes", "personalizado"]);
      const r = await relatorioDeVendas(db, a, { periodo: "mes" }, { agora: SABADO_13H });
      expect(r.periodos).toContain("personalizado");
      await relatorioDeVendas(db, a, { periodo: "personalizado", de: "2026-11-01", ate: "2026-11-14" }, { agora: SABADO_13H });
    }
  });

  it("gerente: Hoje, Ontem e 7 dias; Mês e Personalizado recusados e na auditoria", async () => {
    expect(periodosDoRelatorio("gerente")).toEqual(["hoje", "ontem", "7dias"]);
    const r = await relatorioDeVendas(db, gerente, { periodo: "7dias" }, { agora: SABADO_13H });
    expect(r.periodos).toEqual(["hoje", "ontem", "7dias"]);
    const antes = await recusas(gerente.usuarioId, "faturamento.ver");
    expect((await erroDe(relatorioDeVendas(db, gerente, { periodo: "mes" }, { agora: SABADO_13H }))).codigo).toBe("sem_permissao");
    expect((await erroDe(relatorioDeVendas(db, gerente, { periodo: "personalizado", de: "2026-11-01", ate: "2026-11-02" }, { agora: SABADO_13H }))).codigo).toBe("sem_permissao");
    expect(await recusas(gerente.usuarioId, "faturamento.ver")).toBe(antes + 2);
  });

  it("supervisor, caixa e atendente não abrem a tela (recusa na auditoria)", async () => {
    for (const a of [supervisor, caixa, atendente]) {
      expect(periodosDoRelatorio(a.cargoAtivo)).toEqual([]);
      const antes = await recusas(a.usuarioId, "caixa.fechamentos_ver");
      expect((await erroDe(relatorioDeVendas(db, a, {}, { agora: SABADO_13H }))).codigo).toBe("sem_permissao");
      expect(await recusas(a.usuarioId, "caixa.fechamentos_ver")).toBe(antes + 1);
    }
    expect((await erroDe(relatorioDeVendas(db, null, {}))).codigo).toBe("nao_autenticado");
  });

  it("lucro bruto e margem: só quem tem custos.ver E faturamento.ver (o gerente fica de fora); nenhuma permissão mudou", () => {
    const veem = CARGOS.filter((c) => podeVerLucroBruto(c));
    expect(veem).toEqual(["dono", "administrador", "gerente_geral", "financeiro", "programador"]);
    expect(podeVerLucroBruto("gerente")).toBe(false);
    // O gerente tem custos.ver (custo do prato da área dele), mas não o faturamento.
    expect(PERMISSOES.gerente).toContain("custos.ver");
    expect(PERMISSOES.gerente).not.toContain("faturamento.ver");
  });

  it("nenhum dado de custo, margem ou lucro vai na resposta (a regra do custo ainda não existe)", async () => {
    const r = await relatorioDeVendas(db, gerente, {}, { agora: SABADO_13H });
    const chaves = JSON.stringify(r);
    expect(chaves).not.toMatch(/custo|margem|lucro/i);
    const s = await relatorioDeVendas(db, dono, {}, { agora: SABADO_13H });
    expect(Object.keys(s).sort()).toEqual(Object.keys(r).sort());
  });
});

describe("quantidades só com pedidos.ver_todos (a regra da tela Hoje)", () => {
  let u: number;
  beforeAll(async () => {
    u = await loja();
    await venda(u, "2026-11-14T14:00:00Z", [{ produto: lanche, centavos: 2590, qtd: 2 }], { tipo: "mesa" });
    await venda(u, "2026-11-14T15:00:00Z", [{ produto: cafe, centavos: 600 }], { tipo: "delivery" });
  });

  it("o financeiro vê o dinheiro, sem pedidos, tíquete, mais vendidos nem pedidos por canal", async () => {
    expect(PERMISSOES.financeiro).toContain("caixa.fechamentos_ver");
    expect(PERMISSOES.financeiro).not.toContain("pedidos.ver_todos");
    const r = await relatorioDeVendas(db, na(financeiro, u), { periodo: "personalizado", de: "2026-11-14", ate: "2026-11-14" }, { agora: SABADO_13H });
    expect(r.vendasCentavos.atual).toBe(5180 + 600);
    expect(r.pedidos).toBeNull();
    expect(r.ticketCentavos).toBeNull();
    expect(r.maisVendidos).toBeNull();
    expect(r.canais).toEqual([
      { canal: "mesa", nome: "Mesa", pedidos: null, valorCentavos: 5180, participacaoDecimos: 896, ticketCentavos: null },
      { canal: "delivery", nome: "Delivery", pedidos: null, valorCentavos: 600, participacaoDecimos: 104, ticketCentavos: null },
    ]);
    // Nada de quantidade escondido em outro lugar da resposta (nem o nome dos produtos).
    expect(JSON.stringify(r)).not.toMatch(/Café|X-Salada/);
  });

  it("os sócios, o administrador e o gerente veem as quantidades", async () => {
    for (const a of [dono, socioGerente, admin, gerente]) {
      const r = await relatorioDeVendas(db, na(a, u), {}, { agora: SABADO_13H });
      expect(r.pedidos, a.cargoAtivo!).toEqual({ atual: 2, anterior: 0 });
      expect(r.ticketCentavos!.atual).toBe(Math.round(5780 / 2));
      expect(r.maisVendidos!.length).toBe(2);
      expect(r.canais.every((c) => c.pedidos !== null && c.ticketCentavos !== null)).toBe(true);
    }
  });
});

describe("tempo máximo da consulta", () => {
  it("consulta que passa do tempo vira o aviso de período grande (sem erro 500) e nada fica preso", async () => {
    const u = await loja();
    await venda(u, "2026-11-14T14:00:00Z", [{ centavos: 1000 }]);
    // Outra conexão segura a tabela das rodadas: a leitura do relatório espera e o tempo máximo a cancela.
    const outro = bancoDeTeste();
    try {
      let soltar!: () => void;
      const solto = new Promise<void>((ok) => (soltar = ok));
      let travou!: () => void;
      const travada = new Promise<void>((ok) => (travou = ok));
      const trava = outro.transaction().execute(async (trx) => {
        await sql`LOCK TABLE pedido_rodada IN ACCESS EXCLUSIVE MODE`.execute(trx);
        travou();
        await solto;
      });
      await travada;
      const e = await erroDe(relatorioDeVendas(db, na(dono, u), {}, { agora: SABADO_13H, tempoMaximoMs: 300 }));
      expect(e.codigo).toBe("dados_invalidos");
      expect(e.message).toBe("O período é grande demais para ler agora. Tente um período menor.");
      soltar();
      await trava;
    } finally {
      await outro.destroy();
    }
    // Depois, a mesma leitura funciona (a transação só de leitura não deixou nada preso).
    const r = await relatorioDeVendas(db, na(dono, u), {}, { agora: SABADO_13H });
    expect(r.vendasCentavos.atual).toBe(1000);
  });

  it("o tempo máximo vale só dentro da leitura: não fica nas conexões depois", async () => {
    await relatorioDeVendas(db, dono, {}, { agora: SABADO_13H, tempoMaximoMs: 5000 });
    // Várias ao mesmo tempo: passa por mais de uma conexão do grupo.
    const t = await Promise.all(Array.from({ length: 5 }, () => sql<{ t: string }>`SELECT current_setting('statement_timeout') AS t, pg_sleep(0.05)`.execute(db)));
    for (const x of t) expect(x.rows[0]!.t).toBe("0");
  });
});

describe("contas pequenas da tela", () => {
  it("variação e participação em décimos de ponto, sem float no resultado", () => {
    expect(variacaoEmDecimos({ atual: 3037925, anterior: 2860565 })).toBe(62);
    expect(variacaoEmDecimos({ atual: 3647, anterior: 3695 })).toBe(-13);
    expect(variacaoEmDecimos({ atual: 5, anterior: 0 })).toBeNull();
    expect(variacaoEmDecimos({ atual: 1005, anterior: 1000 })).toBe(5);
    expect(variacaoEmDecimos({ atual: 995, anterior: 1000 })).toBe(-5);
    expect(participacaoEmDecimos(1193920, 3037925)).toBe(393);
    expect(participacaoEmDecimos(1, 0)).toBe(0);
    expect(textoDecimos(62, true)).toBe("+6,2%");
    expect(textoDecimos(-13, true)).toBe("−1,3%");
    expect(textoDecimos(1000)).toBe("100,0%");
  });

  it("planilha: centavos e décimos com divisão inteira, negativos com o sinal na frente", () => {
    expect(centavosNaPlanilha(1250)).toBe("12,50");
    expect(centavosNaPlanilha(5)).toBe("0,05");
    expect(centavosNaPlanilha(0)).toBe("0,00");
    expect(centavosNaPlanilha(-5)).toBe("-0,05");
    expect(centavosNaPlanilha(-123456)).toBe("-1234,56");
    // Valor que dá errado com (c / 100).toFixed(2) não existe aqui; o maior inteiro seguro também sai certo.
    expect(centavosNaPlanilha(Number.MAX_SAFE_INTEGER)).toBe("90071992547409,91");
    expect(decimosNaPlanilha(395)).toBe("39,5");
    expect(decimosNaPlanilha(-13)).toBe("-1,3");
    expect(decimosNaPlanilha(-3)).toBe("-0,3");
  });
});
