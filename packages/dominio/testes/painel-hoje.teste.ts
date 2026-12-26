/**
 * Tela Hoje (decisão 0042, parte 2), contra PostgreSQL real: somas e comparação com o período anterior
 * equivalente, pedido cancelado fora, fuso de São Paulo para o "hoje" e para a hora de cada venda,
 * período sem venda, pendências por cargo e o dinheiro só para quem tem a ação da matriz (o gerente,
 * que não é sócio, fica sem o faturamento do mês; o supervisor não vê valores de vendas nem de caixa,
 * só o valor da autorização que ele mesmo pode aprovar).
 *
 * Cada teste usa uma loja própria (as vendas de outros arquivos de teste não entram nas somas). O
 * histórico (semana passada, virada do dia) é gravado direto no banco, como o envio grava; um teste
 * passa pelo caminho real (abrir, lançar e enviar).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  acoesRapidasDoCargo,
  cadastrarEstacao,
  criarAlerta,
  criarTerminal,
  cpfFicticio, criarUsuario,
  definirLinhas,
  desistirDoPedido,
  enviarRodada,
  fecharCaixa,
  lancarItem,
  painelDeHoje,
  pedirAutorizacao,
  periodosDoCargo,
  registrarEntrada,
  salvarCategoria,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  seloDoAVenda,
  situacaoDoCaixa,
  variacaoPorcento,
  type Ator,
  type PainelDeHoje,
} from "../src/index";
import { turnosDoDiaTodo } from "../src/semente";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let dono: Ator;
let socioGerente: Ator;
let admin: Ator;
let gerente: Ator;
let supervisor: Ator;
let atendente: Ator;
let produtoId: number;
let cat: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const ch = () => `teste-painel-${sufixo}-${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  dono = await atorDoCargo(db, "dono");
  socioGerente = await atorDoCargo(db, "gerente_geral");
  admin = await atorDoCargo(db, "administrador");
  gerente = await atorDoCargo(db, "gerente");
  supervisor = await atorDoCargo(db, "supervisor");
  atendente = await atorDoCargo(db, "atendente");
  produtoId = (await sql<{ id: number }>`SELECT id FROM produto ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
  cat = (await salvarCategoria(db, socioGerente, { nome: nome("Painel") })).id;
  await abrirSempre(db);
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

/** Uma loja só deste teste, aberta o dia todo e com turnos o dia todo. */
async function loja(): Promise<number> {
  const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja painel")} FROM unidade WHERE id = ${dono.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO horario_unidade (unidade_id, dia, aberta, abre, ultimo_pedido, fecha)
    SELECT ${u}, d, true, '00:00', '24:00', '24:00' FROM generate_series(1, 7) d
    ON CONFLICT (unidade_id, dia) DO UPDATE SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
  await turnosDoDiaTodo(db, u);
  return u;
}
const na = (a: Ator, u: number): Ator => ({ ...a, unidadeId: u });

/**
 * Só no teste: uma venda enviada à produção num instante escolhido, gravada como o envio grava (rodada
 * aberta com os itens e o preço aplicado; depois enviada). `cancelados`: unidades canceladas do item.
 */
async function venda(u: number, em: string, itens: { centavos: number; qtd?: number; cancelados?: number }[], o: { canal?: "loja" | "delivery"; pedidoCancelado?: boolean } = {}) {
  const autor = socioGerente.usuarioId;
  const p = (
    await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, nome, canal, aberto_por, aberto_em)
      VALUES (${u}, 'balcao', 'Cliente Teste', ${o.canal ?? "loja"}, ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)
  ).rows[0]!.id;
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${p}, 1, ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)).rows[0]!.id;
  const cancelar: { item: number; quantidade: number }[] = [];
  for (const i of itens) {
    const q = i.qtd ?? 1;
    const item = (
      await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
        VALUES (${r}, ${produtoId}, ${q}, ${autor}, ${em}::timestamptz, ${i.centavos}, ${i.centavos * q}, '{}'::jsonb) RETURNING id`.execute(db)
    ).rows[0]!.id;
    if (i.cancelados) cancelar.push({ item, quantidade: i.cancelados });
  }
  await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = ${em}::timestamptz WHERE id = ${r}`.execute(db);
  // Só se cancela o que já foi enviado.
  for (const c of cancelar)
    await sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, chave, por, em)
      VALUES (${c.item}, ${c.quantidade}, false, 'Cancelado no teste', ${ch()}, ${autor}, ${em}::timestamptz)`.execute(db);
  if (o.pedidoCancelado) await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p}, 'cancelado', ${autor})`.execute(db);
  return p;
}

/** Só no teste: um caixa novo, com o caixa aberto num terminal novo da loja (fundo de R$ 100,00). */
async function caixaAberto(u: number): Promise<Ator> {
  const sg = na(socioGerente, u);
  const login = `painel.cx.${sufixo}.${++n}`;
  await criarUsuario(db, sg, { cpf: cpfFicticio(), nome: `Caixa painel ${n}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  const a = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, sg, { nome: `Painel ${sufixo} ${n}` })).id;
  await abrirCaixa(db, a, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, a)).checklist, chave: ch() });
  return a;
}

/** Todos os textos com "R$" que a pessoa recebe, com o caminho de onde estão. */
function textosComReais(v: unknown, onde = ""): { onde: string; texto: string }[] {
  if (typeof v === "string") return /R\$/.test(v) ? [{ onde, texto: v }] : [];
  if (Array.isArray(v)) return v.flatMap((x, k) => textosComReais(x, `${onde}[${k}]`));
  if (v && typeof v === "object") return Object.entries(v).flatMap(([k, x]) => textosComReais(x, `${onde}.${k}`));
  return [];
}

/** O único dinheiro que o supervisor recebe é o da autorização que ele mesmo pode aprovar. */
function soDinheiroDaAutorizacao(p: PainelDeHoje) {
  const reais = textosComReais(p);
  const daAutorizacao = new Set(p.precisa.filter((x) => x.chave.startsWith("autorizacao-") && x.botao === "Aprovar").map((x) => x.texto));
  expect(reais.length, "ele recebe a autorização com o valor").toBeGreaterThan(0);
  for (const r of reais) expect(daAutorizacao.has(r.texto), `${r.onde}: ${r.texto}`).toBe(true);
}

const barra = (pn: PainelDeHoje, rotulo: string) => pn.grafico!.barras.find((b) => b.rotulo === rotulo);

// Sábado, 14/11/2026, 13h em São Paulo (16h UTC). Sábado passado: 07/11.
const SABADO_13H = new Date("2026-11-14T16:00:00Z");

describe("somas e comparação com o período anterior", () => {
  let u: number;
  beforeAll(async () => {
    u = await loja();
    // Hoje (sábado 14/11): 11h30 e 12h10 em São Paulo; a das 14h ainda não aconteceu às 13h.
    await venda(u, "2026-11-14T14:30:00Z", [{ centavos: 2590, qtd: 2 }]);
    await venda(u, "2026-11-14T15:10:00Z", [{ centavos: 3490 }, { centavos: 600 }]);
    await venda(u, "2026-11-14T17:00:00Z", [{ centavos: 9900 }]);
    // Sábado passado (07/11): 11h, 12h30 e 15h (esta depois das 13h: fora da comparação dos números, dentro do gráfico).
    await venda(u, "2026-11-07T14:00:00Z", [{ centavos: 3290 }]);
    await venda(u, "2026-11-07T15:30:00Z", [{ centavos: 2590 }]);
    await venda(u, "2026-11-07T18:00:00Z", [{ centavos: 1000 }]);
  });

  it("hoje: vendas, pedidos e tíquete até agora, contra o mesmo dia da semana passada até a mesma hora", async () => {
    const p = await painelDeHoje(db, na(dono, u), {}, { agora: SABADO_13H });
    expect(p.periodo).toBe("hoje");
    expect(p.fuso).toBe("America/Sao_Paulo");
    expect(p.comparacao).toBe("sábado passado");
    expect(p.vendas).toEqual({ totalCentavos: { atual: 9270, anterior: 5880 }, ticketMedioCentavos: { atual: 4635, anterior: 2940 } });
    expect(p.pedidos).toEqual({ atual: 2, anterior: 2, soSalao: false });
    expect(variacaoPorcento(p.vendas!.totalCentavos)).toBe(58);
    // Dinheiro em centavos inteiros.
    for (const v of [p.vendas!.totalCentavos.atual, p.vendas!.ticketMedioCentavos.atual]) expect(Number.isInteger(v)).toBe(true);
  });

  it("gráfico por hora: hoje até a hora de agora; as horas que faltam só com a barra da semana passada", async () => {
    const p = await painelDeHoje(db, na(dono, u), {}, { agora: SABADO_13H });
    expect(p.grafico!.tipo).toBe("hora");
    expect(p.grafico!.barras.map((b) => b.rotulo)).toEqual(["11h", "12h", "13h", "14h", "15h"]);
    expect(barra(p, "11h")).toEqual({ rotulo: "11h", atual: 5180, anterior: 3290 });
    expect(barra(p, "12h")).toEqual({ rotulo: "12h", atual: 4090, anterior: 2590 });
    expect(barra(p, "13h")).toEqual({ rotulo: "13h", atual: 0, anterior: 0 });
    expect(barra(p, "15h")).toEqual({ rotulo: "15h", atual: null, anterior: 1000 });
  });

  it("ontem, 7 dias e mês: sempre contra o período anterior equivalente", async () => {
    const ontem = await painelDeHoje(db, na(dono, u), { periodo: "ontem" }, { agora: SABADO_13H });
    expect(ontem.comparacao).toBe("sexta passada");
    expect(ontem.vendas!.totalCentavos).toEqual({ atual: 0, anterior: 0 });

    // 7 dias: 08/11 00h até agora, contra 01/11 00h até 07/11 13h.
    const semana = await painelDeHoje(db, na(dono, u), { periodo: "7dias" }, { agora: SABADO_13H });
    expect(semana.comparacao).toBe("7 dias antes");
    expect(semana.vendas!.totalCentavos).toEqual({ atual: 9270, anterior: 5880 });
    expect(semana.grafico!.tipo).toBe("dia");
    expect(semana.grafico!.barras.map((b) => b.rotulo)).toEqual(["dom 8", "seg 9", "ter 10", "qua 11", "qui 12", "sex 13", "sáb 14"]);
    expect(semana.grafico!.barras.at(-1)).toEqual({ rotulo: "sáb 14", atual: 9270, anterior: 5880 });

    // Mês: 01/11 até agora (todo o dia 07 entra), contra 01/10 até 14/10 13h (sem venda: sem porcentagem).
    const mes = await painelDeHoje(db, na(dono, u), { periodo: "mes" }, { agora: SABADO_13H });
    expect(mes.vendas!.totalCentavos).toEqual({ atual: 16150, anterior: 0 });
    expect(mes.pedidos).toMatchObject({ atual: 5, anterior: 0 });
    expect(variacaoPorcento(mes.vendas!.totalCentavos)).toBeNull();
    expect(mes.grafico!.barras).toHaveLength(14);
    expect(mes.grafico!.barras[6]).toEqual({ rotulo: "7", atual: 6880, anterior: 0 });
  });
});

describe("o que não conta", () => {
  it("pedido cancelado e item cancelado não contam; cancelamento de parte do item tira só a parte", async () => {
    const u = await loja();
    await venda(u, "2026-11-14T14:00:00Z", [{ centavos: 1000 }]);
    // Pedido cancelado (mesmo com itens): fora.
    await venda(u, "2026-11-14T14:10:00Z", [{ centavos: 5000 }], { pedidoCancelado: true });
    // Pedido com o único item cancelado por inteiro: não é venda nem pedido.
    await venda(u, "2026-11-14T14:20:00Z", [{ centavos: 1000, qtd: 2, cancelados: 2 }]);
    // 3 de R$ 5,00 com 1 cancelado: conta R$ 10,00.
    await venda(u, "2026-11-14T14:30:00Z", [{ centavos: 500, qtd: 3, cancelados: 1 }]);
    const p = await painelDeHoje(db, na(dono, u), {}, { agora: SABADO_13H });
    expect(p.vendas!.totalCentavos.atual).toBe(2000);
    expect(p.pedidos!.atual).toBe(2);
    expect(p.vendas!.ticketMedioCentavos.atual).toBe(1000);
  });

  it("período sem venda: tudo zero, sem divisão por zero, gráfico das 9h às 22h zerado e sem tempo de preparo", async () => {
    const u = await loja();
    const p = await painelDeHoje(db, na(dono, u), {}, { agora: SABADO_13H });
    expect(p.vendas).toEqual({ totalCentavos: { atual: 0, anterior: 0 }, ticketMedioCentavos: { atual: 0, anterior: 0 } });
    expect(p.pedidos).toEqual({ atual: 0, anterior: 0, soSalao: false });
    expect(p.preparo).toEqual({ atual: null, anterior: null, medidos: 0 });
    expect(p.grafico!.barras).toHaveLength(14);
    expect(p.grafico!.barras.every((b) => (b.atual ?? 0) === 0 && b.anterior === 0)).toBe(true);
    expect(variacaoPorcento(p.vendas!.totalCentavos)).toBeNull();
    expect(p.caixas).toEqual([]);
  });
});

describe("fuso de São Paulo", () => {
  it("o 'hoje' e a hora de cada venda são os de São Paulo, não os do relógio UTC", async () => {
    const u = await loja();
    // Agora: segunda 07/12/2026, 23h30 em São Paulo (já é 08/12 em UTC).
    const agora = new Date("2026-12-08T02:30:00Z");
    const s22h = await venda(u, "2026-12-08T01:00:00Z", [{ centavos: 1100 }]); // 07/12 22h em SP (08/12 em UTC)
    await venda(u, "2026-12-07T03:00:00Z", [{ centavos: 700 }]); // 07/12 00h em SP
    await venda(u, "2026-12-07T02:59:00Z", [{ centavos: 300 }]); // 06/12 23h59 em SP: ontem
    expect(s22h).toBeGreaterThan(0);
    const hoje = await painelDeHoje(db, na(dono, u), {}, { agora });
    expect(hoje.comparacao).toBe("segunda passada");
    expect(hoje.vendas!.totalCentavos.atual).toBe(1800);
    expect(barra(hoje, "22h")).toMatchObject({ atual: 1100 });
    expect(barra(hoje, "0h")).toMatchObject({ atual: 700 });
    const ontem = await painelDeHoje(db, na(dono, u), { periodo: "ontem" }, { agora });
    expect(ontem.comparacao).toBe("domingo passado");
    expect(ontem.vendas!.totalCentavos.atual).toBe(300);
    expect(barra(ontem, "23h")).toMatchObject({ atual: 300 });
  });
});

describe("caminho real: abrir, lançar, enviar e a cozinha", () => {
  it("o envio conta na hora; desistir de comanda sem envio não conta; o tempo de preparo vem do Pronto", async () => {
    const u = await loja();
    const chapa = (await salvarTipoDeProducao(db, na(socioGerente, u), { nome: nome("Chapa P"), area: "cozinha", capacidade: 1 })).id;
    const burger = (await salvarProduto(db, na(socioGerente, u), { nome: nome("Burger P"), categoriaId: cat, precoCentavos: 2750, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
    const at = na(atendente, u);
    const antes = await painelDeHoje(db, na(gerente, u));
    expect(antes.vendas!.totalCentavos.atual).toBe(0);
    const { pedidoId } = await abrirPedido(db, at, { tipo: "balcao", nome: "Cliente Teste" });
    const { rodadaId } = await lancarItem(db, at, { pedidoId, produtoId: burger, quantidade: 2 });
    await enviarRodada(db, at, { pedidoId, rodadaId });
    const vazio = await abrirPedido(db, at, { tipo: "balcao", nome: "Cliente Teste" });
    await desistirDoPedido(db, at, { pedidoId: vazio.pedidoId });

    const depois = await painelDeHoje(db, na(gerente, u));
    expect(depois.vendas!.totalCentavos.atual).toBe(5500);
    expect(depois.pedidos!.atual).toBe(1);
    expect(depois.cozinha!.find((t) => t.tipoId === chapa)).toMatchObject({ pedidos: 1 });
    expect(depois.preparo).toMatchObject({ atual: null, medidos: 0 });

    // A cozinha marca Pronto 9 minutos depois do envio (gravado como o tablet grava).
    const estacao = await cadastrarEstacao(db, na(socioGerente, u), { nome: nome("Tablet P") });
    const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
    const marcarPronto = async (minutos: number) =>
      (
        await sql<{ id: string }>`INSERT INTO producao_item_evento (ticket_item_id, situacao, por, estacao_id, em)
          SELECT ti.id, 'pronto', ${coz}, ${estacao.id}, r.enviada_em + make_interval(mins => ${minutos})
          FROM producao_ticket_item ti JOIN producao_ticket t ON t.id = ti.ticket_id JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.id = ${rodadaId} RETURNING id::text`.execute(db)
      ).rows[0]!.id;
    // Um Pronto aos 3 minutos, desfeito em seguida, não conta.
    const engano = await marcarPronto(3);
    await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, desfaz, por, estacao_id)
      SELECT ticket_item_id, 'desfeito', id, por, estacao_id FROM producao_item_evento WHERE id = ${engano}::bigint`.execute(db);
    expect((await painelDeHoje(db, na(gerente, u))).preparo).toMatchObject({ atual: null, medidos: 0 });
    await marcarPronto(9);
    const pronto = await painelDeHoje(db, na(gerente, u));
    expect(pronto.preparo).toMatchObject({ atual: 540, medidos: 1 });
  });
});

describe("quem vê o quê (RC-12; decisões 0039, 0041 e 0042)", () => {
  it("sócios e administrador veem tudo, inclusive o Mês", async () => {
    const u = await loja();
    for (const a of [dono, socioGerente, admin]) {
      const p = await painelDeHoje(db, na(a, u));
      expect(p.periodos, a.cargoAtivo!).toEqual(["hoje", "ontem", "7dias", "mes"]);
      for (const bloco of ["vendas", "pedidos", "preparo", "aVenda", "grafico", "cozinha", "caixas", "equipe"] as const) expect(p[bloco], `${a.cargoAtivo} ${bloco}`).not.toBeNull();
      expect((await painelDeHoje(db, na(a, u), { periodo: "mes" })).vendas).not.toBeNull();
    }
  });

  it("o gerente (não sócio) não recebe o faturamento do mês: o Mês nem aparece e, pedido, é recusado e registrado", async () => {
    const u = await loja();
    await venda(u, new Date().toISOString(), [{ centavos: 1234 }]);
    const p = await painelDeHoje(db, na(gerente, u));
    expect(p.periodos).toEqual(["hoje", "ontem", "7dias"]);
    // O movimento do dia ele já vê nos Fechamentos do caixa (decisão 0039): aqui, o mesmo.
    expect(p.vendas!.totalCentavos.atual).toBe(1234);
    expect((await erroDe(painelDeHoje(db, na(gerente, u), { periodo: "mes" }))).codigo).toBe("sem_permissao");
    const recusa = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${gerente.usuarioId} AND acao = 'faturamento.ver' AND resultado = 'recusado'`.execute(db);
    expect(recusa.rows[0]!.n).toBeGreaterThan(0);
  });

  it("o supervisor não vê valores de vendas nem de caixa; vê só o valor da autorização que ele mesmo pode aprovar", async () => {
    const u = await loja();
    await venda(u, new Date().toISOString(), [{ centavos: 1000 }]);
    await venda(u, new Date().toISOString(), [{ centavos: 1000 }], { canal: "delivery" });
    // A loja tem dinheiro em todo lugar: um fechamento com falta, um caixa aberto e uma sangria esperando aprovação.
    const fechou = await caixaAberto(u);
    await fecharCaixa(db, fechou, { contado: { "5000": 1 }, deixado: {}, envelope: `S${Date.now().toString(36)}`.slice(-20), chave: ch() });
    const aberto = await caixaAberto(u);
    await pedirAutorizacao(db, aberto, { contexto: { operacao: "sangria", valorCentavos: 3500 }, chave: ch() });
    const p = await painelDeHoje(db, na(supervisor, u));
    expect(p.precisa.find((x) => x.chave.startsWith("autorizacao-"))).toMatchObject({ botao: "Aprovar", texto: expect.stringContaining("Sangria de R$ 35,00") });
    // Nada de vendas, tíquete, gráfico, caixas, fechamento ou envelope.
    soDinheiroDaAutorizacao(p);
    expect(p.precisa.some((x) => x.caminho === "/fechamentos-do-caixa" || x.caminho === "/cofre")).toBe(false);
    expect(p.periodos).toEqual(["hoje", "ontem", "7dias"]);
    expect(p.vendas).toBeNull();
    expect(p.grafico).toBeNull();
    expect(p.caixas).toBeNull();
    expect(p.pedidos).toEqual({ atual: 1, anterior: 0, soSalao: true });
    expect(p.preparo).not.toBeNull();
    expect(p.aVenda).not.toBeNull();
    expect(p.cozinha).not.toBeNull();
    expect(p.equipe).not.toBeNull();
    expect((await erroDe(painelDeHoje(db, na(supervisor, u), { periodo: "mes" }))).codigo).toBe("sem_permissao");
  });

  it("os cargos dos aplicativos de função, quem não entrou e o período inválido são recusados", async () => {
    for (const cargo of ["caixa", "atendente", "cozinheira", "motoboy", "financeiro", "contador"]) {
      const a = await atorDoCargo(db, cargo);
      expect((await erroDe(painelDeHoje(db, a))).codigo, cargo).toBe("sem_permissao");
    }
    const recusa = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${atendente.usuarioId} AND acao = 'painel.hoje' AND resultado = 'recusado'`.execute(db);
    expect(recusa.rows[0]!.n).toBeGreaterThan(0);
    expect((await erroDe(painelDeHoje(db, null))).codigo).toBe("nao_autenticado");
    expect((await erroDe(painelDeHoje(db, dono, { periodo: "ano" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(painelDeHoje(db, dono, { periodo: "hoje", extra: 1 }))).codigo).toBe("dados_invalidos");
  });

  it("períodos e ações rápidas por cargo: só telas que existem e que o cargo abre", () => {
    expect(periodosDoCargo("dono")).toContain("mes");
    expect(periodosDoCargo("gerente")).not.toContain("mes");
    expect(periodosDoCargo("supervisor")).not.toContain("mes");
    expect(acoesRapidasDoCargo("gerente_geral").map((a) => a.texto)).toEqual(["Pausar venda", "Mandar comunicado", "Novo pedido"]);
    expect(acoesRapidasDoCargo("supervisor").map((a) => a.caminho)).toEqual(["/atendimento/novo-pedido"]);
    expect(acoesRapidasDoCargo("caixa")).toEqual([]);
  });
});

describe("Precisa de você: pendências reais, cada uma só para quem tem a ação da tela de destino", () => {
  let u: number;
  let caixa2: Ator;
  beforeAll(async () => {
    u = await loja();
    const novoCaixa = () => caixaAberto(u);
    // Caixa 1 fecha com R$ 50,00 a menos, tudo de troco (sem envelope): fechamento para conferir.
    const caixa1 = await novoCaixa();
    await fecharCaixa(db, caixa1, { contado: { "5000": 1 }, deixado: { "5000": 1 }, chave: ch() });
    // Caixa 3 fecha certo, com o envelope para recontar. Decisão 0069: o fechamento dele espera a recontagem (sem a
    // diferença), e a linha dos envelopes pede a recontagem.
    const caixa3 = await novoCaixa();
    await fecharCaixa(db, caixa3, { contado: { "5000": 2 }, deixado: {}, envelope: `P${Date.now().toString(36)}`.slice(-20), chave: ch() });
    // Caixa 2 continua aberto e pede autorização de sangria.
    caixa2 = await novoCaixa();
    await pedirAutorizacao(db, caixa2, { contexto: { operacao: "sangria", valorCentavos: 2000 }, chave: ch() });
    await criarAlerta(db, { unidadeId: u, paraCargos: ["dono", "gerente_geral", "administrador", "gerente", "supervisor"], tipo: "teste.painel", texto: "Mesa 7 pediu a conta há 35 min" });
    // Um item do estoque abaixo do mínimo (o estado de reposição é da casa toda).
    const ing = (await salvarIngrediente(db, socioGerente, { nome: nome("Queijo painel"), unidadeBase: "g", area: "cozinha" })).id;
    await registrarEntrada(db, socioGerente, { itens: [{ ingredienteId: ing, quantidade: "50", local: "em_uso" }] });
    await definirLinhas(db, socioGerente, { ingredienteId: ing, emergencia: "100", saudavel: "1000" });
  });

  const precisa = async (a: Ator) => (await painelDeHoje(db, na(a, u))).precisa;

  it("gerente: fechamento, envelope, autorização, estoque e alerta, cada um com o botão para a tela certa", async () => {
    const p = await precisa(gerente);
    expect(p.find((x) => x.chave.startsWith("fechamento-"))).toMatchObject({ situacao: "urgente", selo: "Urgente", botao: "Conferir", caminho: "/fechamentos-do-caixa" });
    expect(p.find((x) => x.chave.startsWith("fechamento-"))!.texto).toMatch(/falta de R\$ 50,00$/);
    expect(p.find((x) => x.chave === "envelopes")).toMatchObject({ texto: "1 envelope para recontar", botao: "Recontar", caminho: "/cofre", situacao: "atencao" });
    expect(p.find((x) => x.chave.startsWith("autorizacao-"))).toMatchObject({ botao: "Aprovar", caminho: "/autorizacoes" });
    expect(p.find((x) => x.chave.startsWith("autorizacao-"))!.texto).toContain("Sangria de R$ 20,00");
    expect(p.some((x) => x.caminho === "/estoque/compras" && x.botao === "Repor")).toBe(true);
    expect(p.find((x) => x.texto === "Mesa 7 pediu a conta há 35 min")).toMatchObject({ situacao: "urgente", botao: "Ver", caminho: "/avisos" });
    // O alerta da diferença, o do pedido de autorização e os de reposição do estoque já têm a própria linha: não repetem.
    expect(p.some((x) => x.chave.startsWith("aviso-") && /tolerância|pede autorização|Queijo painel/.test(x.texto))).toBe(false);
    // Urgentes primeiro.
    const ordem = p.map((x) => x.situacao);
    expect(ordem.lastIndexOf("urgente")).toBeLessThan(ordem.indexOf("atencao"));
    // A recontagem é cega: o valor do envelope não aparece.
    expect(p.find((x) => x.chave === "envelopes")!.texto).not.toMatch(/R\$/);
    // Caixas abertos: o caixa 2.
    expect((await painelDeHoje(db, na(gerente, u))).caixas!.map((c) => c.operador)).toContain(caixa2.nome);
  });

  it("supervisor: só a autorização e o alerta (sem fechamento, envelope nem compras)", async () => {
    const p = await precisa(supervisor);
    expect(p.some((x) => x.caminho === "/fechamentos-do-caixa" || x.caminho === "/cofre" || x.caminho === "/estoque/compras")).toBe(false);
    expect(p.find((x) => x.chave.startsWith("autorizacao-"))).toMatchObject({ botao: "Aprovar" });
    expect(p.some((x) => x.texto === "Mesa 7 pediu a conta há 35 min")).toBe(true);
    // A loja tem fechamento com falta e caixa aberto: o único "R$" que ele recebe é o da autorização.
    soDinheiroDaAutorizacao(await painelDeHoje(db, na(supervisor, u)));
  });

  it("sócio investidor: vê a autorização, mas o botão é Ver (quem aprova é o supervisor ou a gerência)", async () => {
    const p = await precisa(dono);
    expect(p.find((x) => x.chave.startsWith("autorizacao-"))).toMatchObject({ botao: "Ver", caminho: "/autorizacoes" });
    expect(p.some((x) => x.chave.startsWith("fechamento-"))).toBe(true);
  });

  it("lista vazia quando não há nada para a pessoa", async () => {
    const vazia = await loja();
    const p = (await painelDeHoje(db, na(supervisor, vazia))).precisa;
    expect(p).toEqual([]);
  });
});

describe("quem está trabalhando", () => {
  it("quem entrou no turno aparece com o nome e o cargo; quem saiu, não", async () => {
    const p = await painelDeHoje(db, socioGerente);
    expect(p.equipe!.find((x) => x.usuarioId === atendente.usuarioId)).toMatchObject({ nome: atendente.nome, cargo: "Atendente", onde: "aparelho" });
    await sql`UPDATE sessao SET revogada_em = now() WHERE usuario_id = ${atendente.usuarioId} AND revogada_em IS NULL`.execute(db);
    const depois = await painelDeHoje(db, socioGerente);
    expect(depois.equipe!.some((x) => x.usuarioId === atendente.usuarioId)).toBe(false);
    atendente = await atorDoCargo(db, "atendente");
  });
});

describe("À venda: selo coerente com o motivo (decisão 0042, parte 3)", () => {
  const base = { aVenda: 9, total: 9, acabando: 0, semFicha: 0, foraDoHorario: 0, esgotados: 0 };
  it("\"Nada acabando\" só com produto à venda e todos com ficha técnica", () => {
    expect(seloDoAVenda(base)).toEqual({ situacao: "ok", texto: "Nada acabando", motivo: null });
    expect(seloDoAVenda({ ...base, semFicha: 9 })).toMatchObject({ situacao: "info", texto: "Sem ficha técnica", motivo: expect.stringContaining("ficha técnica") });
    expect(seloDoAVenda({ ...base, semFicha: 2 })).toMatchObject({ situacao: "info", texto: "2 sem ficha técnica" });
    expect(seloDoAVenda({ ...base, acabando: 1, semFicha: 2 })).toMatchObject({ situacao: "atencao", texto: "1 acabando" });
  });

  it("0 à venda nunca diz \"Nada acabando\": diz por quê", () => {
    expect(seloDoAVenda({ ...base, aVenda: 0, semFicha: 9, foraDoHorario: 9 })).toMatchObject({ situacao: "info", texto: "Fora do horário" });
    expect(seloDoAVenda({ ...base, aVenda: 0, esgotados: 3, foraDoHorario: 6 })).toMatchObject({ situacao: "urgente", texto: "Nada à venda", motivo: expect.stringContaining("3 produtos esgotados") });
    expect(seloDoAVenda({ ...base, aVenda: 0, total: 0 })).toMatchObject({ situacao: "inativo", texto: "Sem produtos" });
  });

  it("o painel conta os produtos sem ficha técnica (a semente não tem ficha)", async () => {
    const p = await painelDeHoje(db, socioGerente);
    const semFicha = await sql<{ n: number }>`SELECT count(*)::int AS n FROM produto p JOIN categoria c ON c.id = p.categoria_id
      WHERE p.ativo AND c.ativo AND NOT p.combo AND NOT EXISTS (SELECT 1 FROM ficha f WHERE f.ativo AND f.produto_id = p.id)
      AND NOT EXISTS (SELECT 1 FROM ficha f JOIN produto_tamanho t ON t.id = f.tamanho_id WHERE f.ativo AND t.produto_id = p.id)`.execute(db);
    expect(p.aVenda!.semFicha).toBe(semFicha.rows[0]!.n);
    expect(p.aVenda!.total).toBeGreaterThanOrEqual(p.aVenda!.semFicha);
    expect(p.aVenda!.foraDoHorario + p.aVenda!.esgotados + p.aVenda!.aVenda).toBeLessThanOrEqual(p.aVenda!.total);
  });
});

describe("Precisa de você: alerta solto só para quem abre a tela de destino (a mesma regra da central, parte 3)", () => {
  it("diferença num envelope: o gerente vê; o supervisor, para quem o alerta também nasceu, não", async () => {
    const u = await loja();
    await criarAlerta(db, { unidadeId: u, paraCargos: ["gerente", "supervisor"], tipo: "caixa.envelope", texto: "Envelope com falta no teste do painel" });
    expect((await painelDeHoje(db, na(gerente, u))).precisa.some((x) => x.texto === "Envelope com falta no teste do painel")).toBe(true);
    expect((await painelDeHoje(db, na(supervisor, u))).precisa.some((x) => x.texto === "Envelope com falta no teste do painel")).toBe(false);
  });
});
