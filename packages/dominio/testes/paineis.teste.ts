/**
 * Painéis (E33, decisão 0081), contra PostgreSQL real: cada número dos painéis é a soma da lista que ele abre ("o número
 * abre a origem"), no período e no anterior, em todas as páginas; o filtro de canal; o mesmo número do Relatório de vendas;
 * e quem vê o quê (H1): sócios, administrador e programador tudo; gerente sem Mês e Personalizado e sem margem; financeiro
 * com o dinheiro sem os pedidos (a origem vira a soma por dia); supervisor só o salão, em quantidade, sem R$; caixa,
 * atendente, cozinha, motoboy e contador recusados. Toda recusa fica na auditoria. Nenhum dado de cliente na lista (H9).
 *
 * Cada bloco usa uma loja própria (as vendas de outros arquivos não entram nas somas).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  CARGOS,
  enderecoDaOrigem,
  enderecoDosPaineis,
  origemDoNumero,
  paineisDeVendas,
  pedidoDoEndereco,
  relatorioDeVendas,
  salvarCategoria,
  salvarProduto,
  ticketMedio,
  vistaDosPaineis,
  type Ator,
  type FiltroDosPaineis,
  type ListaDeOrigem,
  type PaineisDeVendas,
  type PedidoDaOrigem,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let dono: Ator;
let socioGerente: Ator;
let admin: Ator;
let programador: Ator;
let gerente: Ator;
let financeiro: Ator;
let supervisor: Ator;
let caixa: Ator;
let atendente: Ator;
let cozinheira: Ator;
let motoboy: Ator;
let contador: Ator;
let cafe: number;
let pao: number;
let lanche: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  dono = await atorDoCargo(db, "dono");
  socioGerente = await atorDoCargo(db, "gerente_geral");
  admin = await atorDoCargo(db, "administrador");
  programador = await atorDoCargo(db, "programador");
  gerente = await atorDoCargo(db, "gerente");
  financeiro = await atorDoCargo(db, "financeiro");
  supervisor = await atorDoCargo(db, "supervisor");
  caixa = await atorDoCargo(db, "caixa");
  atendente = await atorDoCargo(db, "atendente");
  cozinheira = await atorDoCargo(db, "cozinheira");
  motoboy = await atorDoCargo(db, "motoboy");
  contador = await atorDoCargo(db, "contador");
  const cat = (await salvarCategoria(db, socioGerente, { nome: nome("Painéis") })).id;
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

async function loja(): Promise<number> {
  return (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja painéis")} FROM unidade WHERE id = ${dono.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
}
const na = (a: Ator, u: number): Ator => ({ ...a, unidadeId: u });

type Tipo = "mesa" | "balcao" | "retirada" | "delivery";
type Item = { produto?: number; centavos: number; qtd?: number; cancelados?: number };

/**
 * Só no teste: um pedido com uma ou mais rodadas enviadas à produção em instantes escolhidos, gravadas como o envio grava.
 * O nome do cliente é fictício ("Cliente Fictício"): o teste confere que ele nunca aparece na lista da origem (H9).
 */
async function pedido(u: number, rodadas: { em: string; itens: Item[] }[], o: { tipo?: Tipo; cancelado?: boolean } = {}) {
  const autor = socioGerente.usuarioId;
  const tipo = o.tipo ?? "balcao";
  const p = (
    await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, nome, canal, aberto_por, aberto_em)
      VALUES (${u}, ${tipo === "delivery" ? "retirada" : tipo}, ${tipo === "mesa" ? "m1" : null}, ${tipo === "mesa" ? null : "Cliente Fictício"},
        ${tipo === "delivery" ? "delivery" : "loja"}, ${autor}, ${rodadas[0]!.em}::timestamptz) RETURNING id`.execute(db)
  ).rows[0]!.id;
  let k = 0;
  for (const rd of rodadas) {
    const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${p}, ${++k}, ${autor}, ${rd.em}::timestamptz) RETURNING id`.execute(db)).rows[0]!.id;
    const cancelar: { item: number; quantidade: number }[] = [];
    for (const i of rd.itens) {
      const q = i.qtd ?? 1;
      const item = (
        await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
          VALUES (${r}, ${i.produto ?? cafe}, ${q}, ${autor}, ${rd.em}::timestamptz, ${i.centavos}, ${i.centavos * q}, '{}'::jsonb) RETURNING id`.execute(db)
      ).rows[0]!.id;
      if (i.cancelados) cancelar.push({ item, quantidade: i.cancelados });
    }
    await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = ${rd.em}::timestamptz WHERE id = ${r}`.execute(db);
    for (const c of cancelar)
      await sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, chave, por, em)
        VALUES (${c.item}, ${c.quantidade}, false, 'Cancelado no teste', ${`teste-paineis-${sufixo}-${++n}`}, ${autor}, ${rd.em}::timestamptz)`.execute(db);
  }
  if (o.cancelado) await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES (${p}, 'cancelado', ${autor}, ${rodadas.at(-1)!.em}::timestamptz)`.execute(db);
  return p;
}
const venda = (u: number, em: string, itens: Item[], o: { tipo?: Tipo; cancelado?: boolean } = {}) => pedido(u, [{ em, itens }], o);

// Sábado, 14/11/2026, 13h em São Paulo (16h UTC). Sábado passado: 07/11.
const SABADO_13H = new Date("2026-11-14T16:00:00Z");
const agora = { agora: SABADO_13H };

/** Todas as páginas da origem de um número (a soma e as linhas inteiras). `quando`: o relógio do servidor na hora da leitura. */
async function origemInteira(a: Ator, pedido: PedidoDaOrigem, quando: { agora: Date } = agora): Promise<{ primeira: ListaDeOrigem; linhas: ListaDeOrigem["linhas"] }> {
  const primeira = await origemDoNumero(db, a, pedido, quando);
  const linhas = [...primeira.linhas];
  for (let p = 2; p <= primeira.paginas; p++) linhas.push(...(await origemDoNumero(db, a, { ...pedido, pagina: p }, quando)).linhas);
  return { primeira, linhas };
}
const somaDosValores = (linhas: ListaDeOrigem["linhas"]) => linhas.reduce((t, l) => t + ("valorCentavos" in l ? (l.valorCentavos ?? 0) : 0), 0);
const quantidadeDasLinhas = (linhas: ListaDeOrigem["linhas"]) => linhas.reduce((t, l) => t + (l.tipo === "pedido" ? l.quantidade : 0), 0);

/**
 * O critério do PR 1: cada número do painel abre a lista que o forma, e a lista soma o número (período e anterior). Para
 * quem vê os pedidos, a lista é de pedidos (um por linha, sem repetir); para quem só vê o dinheiro, é por dia.
 */
async function conferirTodosOsNumeros(a: Ator, p: PaineisDeVendas, leituraEm: Date = new Date(p.agora)) {
  // Como a tela: a gaveta manda o instante do painel; a leitura pode ser depois (`leituraEm`), com a loja vendendo.
  const f: FiltroDosPaineis & { instante: string } = { ...p.filtro, instante: p.agora };
  const origemInteira_ = (pedido: PedidoDaOrigem) => origemInteira(a, pedido, { agora: leituraEm });
  for (const serie of ["atual", "anterior"] as const) {
    if (p.vendasCentavos) {
      const { primeira, linhas } = await origemInteira_({ ...f, alvo: "vendas", serie });
      expect(primeira.soma.centavos, `vendas ${serie}`).toBe(p.vendasCentavos[serie]);
      expect(somaDosValores(linhas), `linhas de vendas ${serie}`).toBe(p.vendasCentavos[serie]);
    }
    if (p.pedidos) {
      const { primeira, linhas } = await origemInteira_({ ...f, alvo: "pedidos", serie });
      expect(primeira.soma.pedidos, `pedidos ${serie}`).toBe(p.pedidos[serie]);
      expect(linhas, `linhas de pedidos ${serie}`).toHaveLength(p.pedidos[serie]);
      expect(new Set(linhas.map((l) => (l.tipo === "pedido" ? l.pedidoId : 0))).size).toBe(linhas.length);
    }
    if (p.ticketCentavos) {
      const { primeira } = await origemInteira_({ ...f, alvo: "ticket", serie });
      expect(ticketMedio(primeira.soma.centavos!, primeira.soma.pedidos!), `tíquete ${serie}`).toBe(p.ticketCentavos[serie]);
    }
    for (const h of p.porHora) {
      // Em Hoje, a hora que ainda não chegou vem nula (e a lista dela, vazia).
      if (h.atual === null) expect(p.filtro.periodo).toBe("hoje");
      const { primeira, linhas } = await origemInteira_({ ...f, alvo: "hora", hora: h.hora, serie });
      if (p.porHoraEm === "centavos") {
        expect(primeira.soma.centavos, `${h.hora}h ${serie}`).toBe(h[serie] ?? 0);
        expect(somaDosValores(linhas)).toBe(h[serie] ?? 0);
      } else {
        expect(primeira.soma.pedidos, `${h.hora}h ${serie}`).toBe(h[serie] ?? 0);
        expect(linhas).toHaveLength(h[serie] ?? 0);
      }
    }
  }
  for (const m of p.maisVendidos ?? []) {
    const { primeira, linhas } = await origemInteira_({ ...f, alvo: "produto", produtoId: m.produtoId });
    expect(primeira.soma.quantidade, `produto ${m.nome}`).toBe(m.quantidade);
    expect(quantidadeDasLinhas(linhas)).toBe(m.quantidade);
    if (m.valorCentavos !== null) expect(primeira.soma.centavos).toBe(m.valorCentavos);
    const anterior = await origemInteira_({ ...f, alvo: "produto", produtoId: m.produtoId, serie: "anterior" });
    expect(anterior.primeira.soma.quantidade, `produto ${m.nome} anterior`).toBe(m.anterior);
  }
}

describe("o número abre a origem (a lista soma o número)", () => {
  let u: number;
  let p7: number;
  beforeAll(async () => {
    u = await loja();
    // Hoje (14/11), antes das 13h: mesa, balcão, retirada, delivery e uma mesa com duas rodadas (10h e 12h).
    await venda(u, "2026-11-14T14:00:00Z", [{ produto: lanche, centavos: 2590, qtd: 2 }, { produto: cafe, centavos: 600 }], { tipo: "mesa" }); // 11h: 5780
    await venda(u, "2026-11-14T14:30:00Z", [{ produto: pao, centavos: 550, qtd: 4, cancelados: 1 }]); // 11h: 3 x 550 = 1650
    await venda(u, "2026-11-14T15:00:00Z", [{ produto: cafe, centavos: 600, qtd: 3 }], { tipo: "retirada" }); // 12h: 1800
    await venda(u, "2026-11-14T15:20:00Z", [{ produto: lanche, centavos: 2990 }], { tipo: "delivery" }); // 12h: 2990
    p7 = await pedido(u, [{ em: "2026-11-14T13:10:00Z", itens: [{ produto: cafe, centavos: 600 }] }, { em: "2026-11-14T15:10:00Z", itens: [{ produto: pao, centavos: 550, qtd: 2 }] }], { tipo: "mesa" }); // 10h: 600; 12h: 1100
    // Fora: pedido cancelado e venda depois de agora.
    await venda(u, "2026-11-14T15:30:00Z", [{ produto: lanche, centavos: 9999 }], { cancelado: true });
    await venda(u, "2026-11-14T18:00:00Z", [{ produto: cafe, centavos: 7777 }]);
    // Sábado passado (07/11): antes das 13h e depois (só no "por hora", que vai até o fim do dia comparado).
    await venda(u, "2026-11-07T14:00:00Z", [{ produto: cafe, centavos: 4000 }]);
    await venda(u, "2026-11-07T18:00:00Z", [{ produto: cafe, centavos: 1000 }]);
    // Terça, 10/11 (entra nos 7 dias).
    await venda(u, "2026-11-10T15:00:00Z", [{ produto: pao, centavos: 550, qtd: 10 }], { tipo: "mesa" }); // 5500
  });

  it("hoje: vendas, pedidos e tíquete contra o mesmo dia da semana passada", async () => {
    const p = await paineisDeVendas(db, na(dono, u), {}, agora);
    expect([p.de, p.ate, p.anteriorDe, p.anteriorAte, p.hoje]).toEqual(["2026-11-14", "2026-11-14", "2026-11-07", "2026-11-07", "2026-11-14"]);
    expect(p.comparacao).toBe("sábado passado");
    expect(p.vendasCentavos).toEqual({ atual: 5780 + 1650 + 1800 + 2990 + 1700, anterior: 4000 });
    expect(p.pedidos).toEqual({ atual: 5, anterior: 1 });
    expect(p.ticketCentavos).toEqual({ atual: Math.round(13920 / 5), anterior: 4000 });
  });

  it("por hora do dia: a rodada conta na hora do envio (o pedido de duas rodadas aparece em duas horas)", async () => {
    const p = await paineisDeVendas(db, na(dono, u), {}, agora);
    expect(p.porHoraEm).toBe("centavos");
    expect(p.porHora).toEqual([
      { hora: 10, atual: 600, anterior: 0 },
      { hora: 11, atual: 5780 + 1650, anterior: 4000 },
      { hora: 12, atual: 1800 + 2990 + 1100, anterior: 0 },
      { hora: 15, atual: null, anterior: 1000 }, // ainda não chegou (Hoje, 13h)
    ]);
    const as12 = await origemDoNumero(db, na(dono, u), { alvo: "hora", hora: 12 }, agora);
    expect(as12.titulo).toBe("Às 12h");
    const doP7 = as12.linhas.find((l) => l.tipo === "pedido" && l.pedidoId === p7);
    expect(doP7).toMatchObject({ quantidade: 2, valorCentavos: 1100 });
  });

  it("mais vendidos: unidades sem as canceladas, com o anterior", async () => {
    const p = await paineisDeVendas(db, na(dono, u), {}, agora);
    expect(p.maisVendidos!.map((m) => [m.produtoId, m.quantidade, m.anterior, m.valorCentavos])).toEqual([
      [cafe, 5, 1, 600 + 1800 + 600],
      [pao, 5, 0, 1650 + 1100],
      [lanche, 3, 0, 5180 + 2990],
    ]);
  });

  it("dono, hoje: cada número é a soma da lista que ele abre (período e anterior)", async () => {
    await conferirTodosOsNumeros(na(dono, u), await paineisDeVendas(db, na(dono, u), {}, agora));
  });

  it("7 dias, ontem, mês e personalizado: cada número é a soma da lista", async () => {
    for (const f of [{ periodo: "7dias" }, { periodo: "ontem" }, { periodo: "mes" }, { periodo: "personalizado", de: "2026-11-07", ate: "2026-11-14" }] as const) {
      const p = await paineisDeVendas(db, na(socioGerente, u), f, agora);
      await conferirTodosOsNumeros(na(socioGerente, u), p);
    }
    const p = await paineisDeVendas(db, na(dono, u), { periodo: "7dias" }, agora);
    expect(p.vendasCentavos!.atual).toBe(13920 + 5500);
  });

  it("o mesmo número do Relatório de vendas (uma definição de venda só)", async () => {
    for (const periodo of ["hoje", "ontem", "7dias", "mes"] as const) {
      const p = await paineisDeVendas(db, na(dono, u), { periodo }, agora);
      const r = await relatorioDeVendas(db, na(dono, u), { periodo }, agora);
      expect(p.vendasCentavos, periodo).toEqual(r.vendasCentavos);
      expect(p.pedidos, periodo).toEqual(r.pedidos);
      expect(p.ticketCentavos, periodo).toEqual(r.ticketCentavos);
    }
  });

  it("filtro de canal: os números e a lista só do canal escolhido", async () => {
    const p = await paineisDeVendas(db, na(dono, u), { canal: "mesa" }, agora);
    expect(p.filtro).toEqual({ periodo: "hoje", canal: "mesa" });
    expect(p.vendasCentavos!.atual).toBe(5780 + 1700);
    expect(p.pedidos!.atual).toBe(2);
    const o = await origemDoNumero(db, na(dono, u), { canal: "mesa", alvo: "pedidos" }, agora);
    expect(o.linhas.map((l) => (l.tipo === "pedido" ? l.canal : "?"))).toEqual(["mesa", "mesa"]);
    await conferirTodosOsNumeros(na(dono, u), p);
    const delivery = await paineisDeVendas(db, na(dono, u), { canal: "delivery", periodo: "7dias" }, agora);
    expect(delivery.vendasCentavos!.atual).toBe(2990);
    await conferirTodosOsNumeros(na(dono, u), delivery);
  });

  it("a lista não traz dado de cliente (H9): só o pedido, a hora, o canal, as unidades e o valor", async () => {
    const o = await origemDoNumero(db, na(dono, u), { alvo: "vendas" }, agora);
    expect(JSON.stringify(o)).not.toContain("Cliente Fictício");
    for (const l of o.linhas) expect(Object.keys(l).sort()).toEqual(["canal", "nomeDoCanal", "pedidoId", "quando", "quantidade", "tipo", "valorCentavos"]);
  });

  it("pedido inválido: hora sem a hora, hora fora do dia, produto sem o produto, datas fora do personalizado", async () => {
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "hora" }, agora))).message).toBe("Escolha a hora.");
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "hora", hora: 24 }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "produto" }, agora))).message).toBe("Escolha o produto.");
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "vendas", hora: 3 }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "lucro" }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(paineisDeVendas(db, na(dono, u), { de: "2026-11-01" }, agora))).message).toBe("Datas só no período personalizado.");
    expect((await erroDe(paineisDeVendas(db, na(dono, u), { canal: "drive" }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(paineisDeVendas(db, na(dono, u), { periodo: "personalizado", de: "2026-11-10", ate: "2026-11-20" }, agora))).message).toBe("A data final não pode passar de hoje.");
  });

  it("o endereço leva o filtro do painel à origem, ida e volta", () => {
    const f: FiltroDosPaineis = { periodo: "personalizado", de: "2026-11-01", ate: "2026-11-14", canal: "totem" };
    expect(enderecoDosPaineis(f)).toBe("/relatorios/paineis?periodo=personalizado&de=2026-11-01&ate=2026-11-14&canal=totem");
    expect(enderecoDosPaineis({ periodo: "hoje" })).toBe("/relatorios/paineis");
    const e = enderecoDaOrigem(f, { alvo: "hora", hora: 9, serie: "anterior", pagina: 2 });
    expect(pedidoDoEndereco(new URL(e, "http://x").searchParams)).toEqual({ ...f, alvo: "hora", hora: 9, serie: "anterior", pagina: 2 });
  });
});

describe("a lista em páginas soma o número inteiro", () => {
  it("55 pedidos: 2 páginas, a soma é de todas", async () => {
    const u = await loja();
    for (let k = 0; k < 55; k++) await venda(u, `2026-11-14T13:${String(k % 60).padStart(2, "0")}:00Z`, [{ produto: cafe, centavos: 100 + k }]);
    const p = await paineisDeVendas(db, na(dono, u), {}, agora);
    expect(p.pedidos!.atual).toBe(55);
    const o1 = await origemDoNumero(db, na(dono, u), { alvo: "vendas" }, agora);
    expect([o1.pagina, o1.paginas, o1.linhas.length]).toEqual([1, 2, 50]);
    expect(o1.soma.centavos).toBe(p.vendasCentavos!.atual);
    const o2 = await origemDoNumero(db, na(dono, u), { alvo: "vendas", pagina: 2 }, agora);
    expect(o2.linhas).toHaveLength(5);
    expect(o2.soma).toEqual(o1.soma);
    const vazia = await origemDoNumero(db, na(dono, u), { alvo: "vendas", pagina: 3 }, agora);
    expect(vazia.linhas).toEqual([]);
    await conferirTodosOsNumeros(na(dono, u), p);
  });
});

describe("quem vê o quê (H1 da decisão 0081)", () => {
  let u: number;
  beforeAll(async () => {
    u = await loja();
    await venda(u, "2026-11-14T14:00:00Z", [{ produto: lanche, centavos: 2590, qtd: 2 }], { tipo: "mesa" }); // 11h salão: 5180
    await venda(u, "2026-11-14T14:30:00Z", [{ produto: pao, centavos: 550, qtd: 2 }]); // 11h salão: 1100
    await venda(u, "2026-11-14T15:00:00Z", [{ produto: lanche, centavos: 2990 }], { tipo: "delivery" }); // 12h delivery: 2990
    await venda(u, "2026-11-13T15:00:00Z", [{ produto: cafe, centavos: 700 }]); // ontem
  });
  const recusas = async (usuarioId: number, acao: string) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${usuarioId} AND acao = ${acao} AND resultado = 'recusado' AND alvo_tipo = 'paineis'`.execute(db)).rows[0]!.n;

  it("a vista de cada cargo (a tabela H1, escrita à parte)", () => {
    const tudo = { dinheiro: true, pedidos: true, soSalao: false, margem: true, equipe: true, periodos: ["hoje", "ontem", "7dias", "mes", "personalizado"], canais: ["mesa", "balcao", "retirada", "totem", "delivery"] };
    const esperado: Record<string, unknown> = {
      dono: tudo,
      administrador: tudo,
      gerente_geral: tudo,
      programador: tudo,
      gerente: { ...tudo, margem: false, periodos: ["hoje", "ontem", "7dias"] },
      financeiro: { ...tudo, pedidos: false, equipe: false },
      supervisor: { dinheiro: false, pedidos: true, soSalao: true, margem: false, equipe: false, periodos: ["hoje", "ontem", "7dias"], canais: ["mesa", "balcao", "retirada", "totem"] },
      atendente: null,
      caixa: null,
      cozinheira: null,
      auxiliar_cozinha: null,
      motoboy: null,
      contador: null,
    };
    for (const c of CARGOS) expect(vistaDosPaineis(c), c).toEqual(esperado[c]);
  });

  it("sócios, administrador e programador: tudo, e cada número abre a lista", async () => {
    for (const a of [dono, socioGerente, admin, programador]) {
      const p = await paineisDeVendas(db, na(a, u), { periodo: "mes" }, agora);
      expect(p.vendasCentavos!.atual).toBe(5180 + 1100 + 2990 + 700);
      expect(p.maisVendidos![0]!.valorCentavos).not.toBeNull();
      await conferirTodosOsNumeros(na(a, u), p);
    }
  });

  it("gerente: vendas e pedidos do dia, sem margem; Mês e Personalizado recusados (auditoria)", async () => {
    const p = await paineisDeVendas(db, na(gerente, u), {}, agora);
    expect(p.vista.margem).toBe(false);
    expect(p.vendasCentavos!.atual).toBe(5180 + 1100 + 2990);
    await conferirTodosOsNumeros(na(gerente, u), p);
    const antes = await recusas(gerente.usuarioId, "faturamento.ver");
    expect((await erroDe(paineisDeVendas(db, na(gerente, u), { periodo: "mes" }, agora))).codigo).toBe("sem_permissao");
    expect((await erroDe(origemDoNumero(db, na(gerente, u), { periodo: "personalizado", de: "2026-11-01", ate: "2026-11-02", alvo: "vendas" }, agora))).codigo).toBe("sem_permissao");
    expect(await recusas(gerente.usuarioId, "faturamento.ver")).toBe(antes + 2);
  });

  it("financeiro: o dinheiro sem os pedidos; o número abre a soma por dia; pedidos, tíquete e produto recusados (auditoria)", async () => {
    const p = await paineisDeVendas(db, na(financeiro, u), { periodo: "7dias" }, agora);
    expect(p.vendasCentavos!.atual).toBe(5180 + 1100 + 2990 + 700);
    expect([p.pedidos, p.ticketCentavos, p.maisVendidos]).toEqual([null, null, null]);
    expect(p.porHoraEm).toBe("centavos");
    const o = await origemDoNumero(db, na(financeiro, u), { periodo: "7dias", alvo: "vendas" }, agora);
    expect(o.forma).toBe("dias");
    expect(o.soma).toEqual({ centavos: 5180 + 1100 + 2990 + 700, pedidos: null, quantidade: null, eventos: null });
    expect(o.linhas).toEqual([
      { tipo: "dia", dia: "2026-11-13", valorCentavos: 700 },
      { tipo: "dia", dia: "2026-11-14", valorCentavos: 5180 + 1100 + 2990 },
    ]);
    await conferirTodosOsNumeros(na(financeiro, u), p);
    const antes = await recusas(financeiro.usuarioId, "pedidos.ver_todos");
    for (const alvo of [{ alvo: "pedidos" }, { alvo: "ticket" }, { alvo: "produto", produtoId: cafe }] as const)
      expect((await erroDe(origemDoNumero(db, na(financeiro, u), { periodo: "7dias", ...alvo }, agora))).codigo, alvo.alvo).toBe("sem_permissao");
    expect(await recusas(financeiro.usuarioId, "pedidos.ver_todos")).toBe(antes + 3);
  });

  it("supervisor: só o salão, em quantidade, sem R$; vendas e tíquete recusados; delivery recusado (auditoria)", async () => {
    const p = await paineisDeVendas(db, na(supervisor, u), {}, agora);
    expect([p.vendasCentavos, p.ticketCentavos]).toEqual([null, null]);
    expect(p.pedidos).toEqual({ atual: 2, anterior: 0 });
    expect(p.porHoraEm).toBe("pedidos");
    expect(p.porHora).toEqual([{ hora: 11, atual: 2, anterior: 0 }]);
    expect(p.maisVendidos!.map((m) => [m.produtoId, m.quantidade, m.valorCentavos])).toEqual([
      // Empate em unidades: para quem não vê R$, o desempate é pelo produto (nunca pelo valor, que nem é somado).
      [pao, 2, null],
      [lanche, 2, null],
    ]);
    await conferirTodosOsNumeros(na(supervisor, u), p);
    const o = await origemDoNumero(db, na(supervisor, u), { alvo: "pedidos" }, agora);
    expect(o.soma).toEqual({ centavos: null, pedidos: 2, quantidade: 4, eventos: null });
    expect(o.linhas.every((l) => l.tipo === "pedido" && l.valorCentavos === null && l.canal !== "delivery")).toBe(true);
    // Nenhum valor em R$ na resposta.
    expect(JSON.stringify([p, o])).not.toMatch(/"valorCentavos":\d|"centavos":\d|"vendasCentavos":\{/);

    const antes = await recusas(supervisor.usuarioId, "caixa.fechamentos_ver");
    for (const alvo of ["vendas", "ticket"] as const) expect((await erroDe(origemDoNumero(db, na(supervisor, u), { alvo }, agora))).codigo, alvo).toBe("sem_permissao");
    expect(await recusas(supervisor.usuarioId, "caixa.fechamentos_ver")).toBe(antes + 2);

    const antesDoCanal = await recusas(supervisor.usuarioId, "paineis.ver");
    expect((await erroDe(paineisDeVendas(db, na(supervisor, u), { canal: "delivery" }, agora))).message).toBe("Seu cargo vê só os pedidos do salão.");
    expect((await erroDe(origemDoNumero(db, na(supervisor, u), { canal: "delivery", alvo: "pedidos" }, agora))).codigo).toBe("sem_permissao");
    expect(await recusas(supervisor.usuarioId, "paineis.ver")).toBe(antesDoCanal + 2);
    expect((await erroDe(paineisDeVendas(db, na(supervisor, u), { periodo: "mes" }, agora))).codigo).toBe("sem_permissao");
  });

  it("caixa, atendente, cozinheira, motoboy e contador não abrem os painéis nem a origem (auditoria); sem sessão também não", async () => {
    for (const a of [caixa, atendente, cozinheira, motoboy, contador]) {
      const antes = await recusas(a.usuarioId, "paineis.ver");
      expect((await erroDe(paineisDeVendas(db, na(a, u), {}, agora))).codigo, a.cargoAtivo!).toBe("sem_permissao");
      expect((await erroDe(origemDoNumero(db, na(a, u), { alvo: "hora", hora: 11 }, agora))).codigo, a.cargoAtivo!).toBe("sem_permissao");
      // Pedido malformado também: a recusa da área vem antes da validação.
      expect((await erroDe(origemDoNumero(db, na(a, u), { alvo: "lucro" }, agora))).codigo, a.cargoAtivo!).toBe("sem_permissao");
      expect(await recusas(a.usuarioId, "paineis.ver")).toBe(antes + 3);
    }
    expect((await erroDe(paineisDeVendas(db, null, {}))).codigo).toBe("nao_autenticado");
    expect((await erroDe(origemDoNumero(db, null, { alvo: "vendas" }))).codigo).toBe("nao_autenticado");
  });

  it("nenhum dado de custo, margem ou lucro vai na resposta (a margem é do PR 5, com a E32)", async () => {
    const p = await paineisDeVendas(db, na(dono, u), {}, agora);
    expect(JSON.stringify(p)).not.toMatch(/custo|lucro|"margem[A-Z]/i);
  });
});

describe("o instante do painel: com a loja vendendo, a lista continua sendo a do número (B1 da revisão)", () => {
  let u: number;
  let pedidoA: number;
  const T1 = new Date("2026-11-14T16:00:00Z"); // 13h em São Paulo: o painel é calculado
  const T2 = new Date("2026-11-14T16:05:00Z"); // 13h05: a gaveta é aberta
  const recusasDoGerente = async () =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${gerente.usuarioId} AND resultado = 'recusado' AND alvo_tipo = 'paineis'`.execute(db)).rows[0]!.n;
  beforeAll(async () => {
    u = await loja();
    pedidoA = await venda(u, "2026-11-14T14:00:00Z", [{ produto: lanche, centavos: 2590 }, { produto: cafe, centavos: 600, qtd: 2 }], { tipo: "mesa" }); // 11h: 3790
    await venda(u, "2026-11-14T15:00:00Z", [{ produto: pao, centavos: 550, qtd: 2 }]); // 12h: 1100 (cancelado às 13h03)
    await venda(u, "2026-11-07T14:00:00Z", [{ produto: cafe, centavos: 700 }]); // sábado passado, 11h
  });

  it("venda e cancelamentos depois do instante não mudam a lista daquele instante", async () => {
    const p1 = await paineisDeVendas(db, na(gerente, u), {}, { agora: T1 });
    expect(p1.agora).toBe(T1.toISOString());
    expect(p1.vendasCentavos).toEqual({ atual: 3790 + 1100, anterior: 700 });
    // Depois de T1: uma venda (13h01), um item cancelado no pedido A (13h02) e o pedido B cancelado (13h03).
    await venda(u, "2026-11-14T16:01:00Z", [{ produto: lanche, centavos: 2990 }]);
    const itemDoCafe = (await sql<{ id: number }>`SELECT i.id FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${pedidoA} AND i.produto_id = ${cafe}`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, chave, por, em)
      VALUES (${itemDoCafe}, 1, false, 'Cancelado no teste', ${`teste-paineis-${sufixo}-instante`}, ${socioGerente.usuarioId}, '2026-11-14T16:02:00Z')`.execute(db);
    const pedidoB = (await sql<{ id: number }>`SELECT id FROM pedido WHERE unidade_id = ${u} AND tipo = 'balcao' ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES (${pedidoB}, 'cancelado', ${socioGerente.usuarioId}, '2026-11-14T16:03:00Z')`.execute(db);

    // A gaveta aberta às 13h05 com o instante do painel: cada número ainda é a soma da lista.
    await conferirTodosOsNumeros(na(gerente, u), p1, T2);
    const o = await origemDoNumero(db, na(gerente, u), { alvo: "vendas", instante: p1.agora }, { agora: T2 });
    expect(o.instante).toBe(T1.toISOString());
    expect(o.ateAs).toBe("13:00");
    expect(o.soma.centavos).toBe(3790 + 1100);

    // O painel de agora (13h05) é outro, e a lista sem instante (ou com o novo) é a dele.
    const p2 = await paineisDeVendas(db, na(gerente, u), {}, { agora: T2 });
    expect(p2.vendasCentavos!.atual).toBe(2590 + 600 + 2990);
    expect((await origemDoNumero(db, na(gerente, u), { alvo: "vendas" }, { agora: T2 })).soma.centavos).toBe(p2.vendasCentavos!.atual);
    await conferirTodosOsNumeros(na(gerente, u), p2, T2);
  });

  it("Personalizado que termina hoje vai só até o instante do painel (venda depois dele fica de fora)", async () => {
    const v = await loja();
    await venda(v, "2026-11-13T15:00:00Z", [{ produto: cafe, centavos: 900 }]); // ontem
    await venda(v, "2026-11-14T15:00:00Z", [{ produto: pao, centavos: 550 }]); // hoje, 12h
    const f = { periodo: "personalizado", de: "2026-11-13", ate: "2026-11-14" } as const;
    const p1 = await paineisDeVendas(db, na(dono, v), f, { agora: T1 });
    expect(p1.vendasCentavos!.atual).toBe(900 + 550);
    // Venda às 13h02, entre o painel (13h) e a gaveta (13h05): não entra na lista do painel das 13h.
    await venda(v, "2026-11-14T16:02:00Z", [{ produto: lanche, centavos: 2990 }]);
    const o = await origemDoNumero(db, na(dono, v), { ...f, alvo: "vendas", instante: p1.agora }, { agora: T2 });
    expect([o.soma.centavos, o.ateAs]).toEqual([900 + 550, "13:00"]);
    await conferirTodosOsNumeros(na(dono, v), p1, T2);
    // O painel de 13h05 já tem a venda nova, e a lista dele também.
    const p2 = await paineisDeVendas(db, na(dono, v), f, { agora: T2 });
    expect(p2.vendasCentavos!.atual).toBe(900 + 550 + 2990);
    await conferirTodosOsNumeros(na(dono, v), p2, T2);
  });

  it("a comparação de Hoje vai até a mesma hora da semana passada; o \"por hora\" dela, até o fim do dia", async () => {
    const p = await paineisDeVendas(db, na(gerente, u), {}, { agora: T1 });
    const comparacao = await origemDoNumero(db, na(gerente, u), { alvo: "vendas", serie: "anterior", instante: p.agora }, { agora: T1 });
    expect([comparacao.de, comparacao.ate, comparacao.ateAs]).toEqual(["2026-11-07", "2026-11-07", "13:00"]);
    const daHora = await origemDoNumero(db, na(gerente, u), { alvo: "hora", hora: 11, serie: "anterior", instante: p.agora }, { agora: T1 });
    expect(daHora.ateAs).toBeNull();
    const ontem = await origemDoNumero(db, na(gerente, u), { periodo: "ontem", alvo: "vendas", instante: p.agora }, { agora: T1 });
    expect(ontem.ateAs).toBeNull();
  });

  it("instante do futuro, de outro dia da loja (virada da meia-noite) ou malformado: recusado como desatualizado, sem auditoria de cargo", async () => {
    const antes = await recusasDoGerente();
    const futuro = await erroDe(origemDoNumero(db, na(gerente, u), { alvo: "vendas", instante: new Date(T2.getTime() + 60_000).toISOString() }, { agora: T2 }));
    expect([futuro.codigo, futuro.dados]).toEqual(["desatualizado", { motivo: "painel_desatualizado" }]);
    // Tela aberta às 23h59 de sábado e tocada às 00h05 de domingo (São Paulo): o "Hoje" do painel era outro dia.
    const p = await paineisDeVendas(db, na(gerente, u), {}, { agora: new Date("2026-11-15T02:59:00Z") });
    expect(p.de).toBe("2026-11-14");
    const virada = await erroDe(origemDoNumero(db, na(gerente, u), { alvo: "vendas", instante: p.agora }, { agora: new Date("2026-11-15T03:05:00Z") }));
    expect(virada.codigo).toBe("desatualizado");
    // Um dia antigo nunca passa por "Hoje" (o Mês e o Personalizado seguem pedindo o faturamento).
    const antigo = await erroDe(origemDoNumero(db, na(gerente, u), { alvo: "vendas", instante: "2026-10-01T15:00:00.000Z" }, { agora: T2 }));
    expect(antigo.codigo).toBe("desatualizado");
    expect((await erroDe(origemDoNumero(db, na(gerente, u), { alvo: "vendas", instante: "ontem" }, { agora: T2 }))).codigo).toBe("dados_invalidos");
    expect(await recusasDoGerente()).toBe(antes);
    // O mesmo instante, ainda no mesmo dia: aceito.
    const mesmoDia = await origemDoNumero(db, na(gerente, u), { alvo: "vendas", instante: p.agora }, { agora: new Date("2026-11-15T02:59:30Z") });
    expect(mesmoDia.de).toBe("2026-11-14");
  });
});

describe("a ordem dos mais vendidos e a ordem das conferências", () => {
  it("empate em unidades: quem vê R$ desempata pelo valor; quem não vê, pelo produto", async () => {
    const u = await loja();
    await venda(u, "2026-11-14T14:00:00Z", [{ produto: lanche, centavos: 2590, qtd: 2 }], { tipo: "mesa" });
    await venda(u, "2026-11-14T14:30:00Z", [{ produto: pao, centavos: 550, qtd: 2 }]);
    const g = await paineisDeVendas(db, na(gerente, u), {}, agora);
    expect(g.maisVendidos!.map((m) => m.produtoId)).toEqual([lanche, pao]);
    const s = await paineisDeVendas(db, na(supervisor, u), {}, agora);
    expect(s.maisVendidos!.map((m) => m.produtoId)).toEqual([pao, lanche].sort((a, b) => a - b));
  });

  it("caixa com filtro malformado: recusado pela área (e na auditoria), não pelo filtro", async () => {
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${caixa.usuarioId} AND acao = 'paineis.ver' AND resultado = 'recusado'`.execute(db)).rows[0]!.n;
    expect((await erroDe(paineisDeVendas(db, caixa, { canal: "x" }, agora))).codigo).toBe("sem_permissao");
    const depois = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${caixa.usuarioId} AND acao = 'paineis.ver' AND resultado = 'recusado'`.execute(db)).rows[0]!.n;
    expect(depois).toBe(antes + 1);
  });
});

describe("os mesmos números do Relatório de vendas, também na virada do dia e do mês", () => {
  /** Painéis x Relatório: os números, o "por hora" (num dia só) e os mais vendidos. */
  async function igualAoRelatorio(u: number, filtro: Record<string, string | undefined>, quando: { agora: Date }) {
    const p = await paineisDeVendas(db, na(dono, u), filtro, quando);
    const r = await relatorioDeVendas(db, na(dono, u), filtro, quando);
    const rotulo = JSON.stringify(filtro);
    expect([p.de, p.ate, p.anteriorDe, p.anteriorAte], rotulo).toEqual([r.de, r.ate, r.anteriorDe, r.anteriorAte]);
    expect(p.vendasCentavos, rotulo).toEqual(r.vendasCentavos);
    expect(p.pedidos, rotulo).toEqual(r.pedidos);
    expect(p.ticketCentavos, rotulo).toEqual(r.ticketCentavos);
    if (r.grafico.tipo === "hora")
      for (const h of p.porHora) {
        const ponto = r.grafico.pontos.find((x) => x.rotulo === `${h.hora}h`)!;
        expect({ atual: h.atual, anterior: h.anterior }, `${rotulo} ${h.hora}h`).toEqual({ atual: ponto.atual, anterior: ponto.anterior });
      }
    const doRelatorio = r.maisVendidos!.slice(0, p.maisVendidos!.length).map((m) => [m.produtoId, m.quantidade, m.valorCentavos]);
    expect(p.maisVendidos!.map((m) => [m.produtoId, m.quantidade, m.valorCentavos]), rotulo).toEqual(doRelatorio);
    await conferirTodosOsNumeros(na(dono, u), p);
    return p;
  }

  it("sábado 13h: Hoje, Ontem, 7 dias, Mês e Personalizado (sem hoje)", async () => {
    const u = await loja();
    await venda(u, "2026-11-14T14:00:00Z", [{ produto: lanche, centavos: 2590, qtd: 2 }, { produto: cafe, centavos: 600 }], { tipo: "mesa" });
    await venda(u, "2026-11-14T15:20:00Z", [{ produto: pao, centavos: 550, qtd: 3, cancelados: 1 }], { tipo: "delivery" });
    await venda(u, "2026-11-13T13:00:00Z", [{ produto: cafe, centavos: 650, qtd: 2 }]);
    await venda(u, "2026-11-07T14:10:00Z", [{ produto: cafe, centavos: 700 }]);
    await venda(u, "2026-11-07T19:00:00Z", [{ produto: lanche, centavos: 2990 }]);
    await venda(u, "2026-10-20T15:00:00Z", [{ produto: pao, centavos: 550 }]);
    for (const f of [{}, { periodo: "ontem" }, { periodo: "7dias" }, { periodo: "mes" }, { periodo: "personalizado", de: "2026-11-01", ate: "2026-11-13" }, { periodo: "personalizado", de: "2026-11-07", ate: "2026-11-07" }])
      await igualAoRelatorio(u, f, agora);
  });

  it("00h30 de 1º de dezembro (São Paulo): Hoje é só depois da meia-noite, Ontem é 30/11, Mês é só dezembro", async () => {
    const u = await loja();
    const quando = { agora: new Date("2026-12-01T03:30:00Z") }; // terça, 01/12, 00h30
    await venda(u, "2026-12-01T02:50:00Z", [{ produto: cafe, centavos: 600 }]); // 30/11, 23h50
    await venda(u, "2026-12-01T03:10:00Z", [{ produto: pao, centavos: 550, qtd: 2 }]); // 01/12, 00h10
    await venda(u, "2026-11-24T03:05:00Z", [{ produto: lanche, centavos: 2590 }]); // terça passada, 00h05
    await venda(u, "2026-11-01T03:10:00Z", [{ produto: cafe, centavos: 800 }]); // 01/11, 00h10 (o mês passado até a mesma hora)
    const hoje = await igualAoRelatorio(u, {}, quando);
    expect([hoje.de, hoje.vendasCentavos!.atual, hoje.vendasCentavos!.anterior]).toEqual(["2026-12-01", 1100, 2590]);
    const ontem = await igualAoRelatorio(u, { periodo: "ontem" }, quando);
    expect([ontem.de, ontem.vendasCentavos!.atual]).toEqual(["2026-11-30", 600]);
    const mes = await igualAoRelatorio(u, { periodo: "mes" }, quando);
    expect([mes.de, mes.vendasCentavos!.atual, mes.vendasCentavos!.anterior]).toEqual(["2026-12-01", 1100, 800]);
    await igualAoRelatorio(u, { periodo: "7dias" }, quando);
  });
});
