/**
 * Painéis, PR 2 (E33, decisão 0081): vendas por canal e por dia da semana, desempenho por atendente, cancelamentos e
 * descontos por motivo e por pessoa, e os filtros de atendente e de categoria, contra PostgreSQL real. O critério é o do PR 1:
 * cada número é a soma da lista que ele abre, no mesmo instante, no período e no anterior. E quem vê o quê: o desempenho de
 * cada pessoa (por atendente, por pessoa, filtro de atendente) só com `usuarios.gerenciar` (sócios, administrador, gerente,
 * programador; H2); o supervisor vê cancelamentos e descontos do salão em quantidade, sem nomes; o financeiro não vê
 * cancelamentos nem descontos (são listas de pedidos). Recusas na auditoria.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cpfFicticio,
  criarUsuario,
  SENHA_DE_TESTE,
  origemDoNumero,
  paineisDeVendas,
  relatorioDeVendas,
  salvarCategoria,
  salvarProduto,
  ticketMedio,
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
let gerente: Ator;
let financeiro: Ator;
let supervisor: Ator;
let atendente: Ator;
let caixa: Ator;
let lojaOnline: number;
/** Duas atendentes só deste arquivo (com cargo também nas lojas de teste: o filtro de atendente confere a unidade). */
let ana: number;
let bia: number;
let cafe: number;
let pao: number;
let lanche: number;
let catBebida: number;
let catLanche: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `teste-paineis-equipe-${sufixo}-${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  dono = await atorDoCargo(db, "dono");
  gerente = await atorDoCargo(db, "gerente");
  financeiro = await atorDoCargo(db, "financeiro");
  supervisor = await atorDoCargo(db, "supervisor");
  atendente = await atorDoCargo(db, "atendente");
  caixa = await atorDoCargo(db, "caixa");
  lojaOnline = (await sql<{ id: number }>`SELECT id FROM usuario WHERE login = 'sistema.loja_online'`.execute(db)).rows[0]!.id;
  const adm = await atorDoCargo(db, "administrador");
  const pessoa = async (base: string) => (await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `${base} ${sufixo}`, login: `pe.${base.toLowerCase()}.${sufixo}`, senha: SENHA_DE_TESTE, cargo: "atendente" })).id;
  ana = await pessoa("Ana");
  bia = await pessoa("Bia");
  catBebida = (await salvarCategoria(db, dono, { nome: nome("Bebidas") })).id;
  catLanche = (await salvarCategoria(db, dono, { nome: nome("Lanches") })).id;
  const tp = (await sql<{ id: number }>`SELECT id FROM tipo_producao ORDER BY id LIMIT 1`.execute(db)).rows[0]!.id;
  const produto = async (base: string, cat: number) => (await salvarProduto(db, dono, { nome: nome(base), categoriaId: cat, tipoProducaoId: tp, precoCentavos: 1000, tempoPreparoMin: 5 })).id;
  cafe = await produto("Café", catBebida);
  pao = await produto("Pão de queijo", catLanche);
  lanche = await produto("X-Salada", catLanche);
});
afterAll(async () => {
  await db.destroy();
});

async function loja(): Promise<number> {
  const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja equipe")} FROM unidade WHERE id = ${dono.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  for (const id of [ana, bia]) await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id) VALUES (${id}, 'atendente', ${u})`.execute(db);
  return u;
}
const na = (a: Ator, u: number): Ator => ({ ...a, unidadeId: u });

type Tipo = "mesa" | "balcao" | "retirada" | "delivery";
type Item = { produto: number; centavos: number; qtd?: number; por?: number };

/** Só no teste: um pedido enviado num instante, com quem lançou cada item. Devolve o pedido e os itens. */
async function venda(u: number, em: string, itens: Item[], o: { tipo?: Tipo; abertoPor?: number } = {}): Promise<{ pedido: number; itens: number[] }> {
  const tipo = o.tipo ?? "balcao";
  const autor = o.abertoPor ?? itens[0]?.por ?? ana;
  const p = (
    await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, nome, canal, aberto_por, aberto_em)
      VALUES (${u}, ${tipo === "delivery" ? "retirada" : tipo}, ${tipo === "mesa" ? "m1" : null}, ${tipo === "mesa" ? null : "Cliente Fictício"},
        ${tipo === "delivery" ? "delivery" : "loja"}, ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)
  ).rows[0]!.id;
  const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${p}, 1, ${autor}, ${em}::timestamptz) RETURNING id`.execute(db)).rows[0]!.id;
  const ids: number[] = [];
  for (const i of itens) {
    const q = i.qtd ?? 1;
    ids.push(
      (
        await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
          VALUES (${r}, ${i.produto}, ${q}, ${i.por ?? ana}, ${em}::timestamptz, ${i.centavos}, ${i.centavos * q}, '{}'::jsonb) RETURNING id`.execute(db)
      ).rows[0]!.id,
    );
  }
  await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${autor}, enviada_em = ${em}::timestamptz WHERE id = ${r}`.execute(db);
  return { pedido: p, itens: ids };
}
async function cancelarItem(item: number, quantidade: number, em: string, por: number, motivoTipo: string | null) {
  await sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, motivo_tipo, chave, por, em)
    VALUES (${item}, ${quantidade}, false, 'Cancelado no teste', ${motivoTipo}, ${chave()}, ${por}, ${em}::timestamptz)`.execute(db);
}
async function cancelarPedido(pedido: number, em: string, por: number) {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por, em) VALUES (${pedido}, 'cancelado', ${por}, ${em}::timestamptz)`.execute(db);
}
async function desconto(pedido: number, em: string, tipo: "porcento" | "valor" | "nenhum", autorizou: number) {
  await sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, valor_centavos, motivo, autorizado_por, chave, por, em)
    VALUES (${pedido}, ${tipo}, ${tipo === "porcento" ? 10 : null}, ${tipo === "valor" ? 500 : null}, 'Desconto no teste', ${autorizou}, ${chave()}, ${caixa.usuarioId}, ${em}::timestamptz)`.execute(db);
}

// Sábado, 14/11/2026, 13h em São Paulo (16h UTC). Sábado passado: 07/11.
const T = new Date("2026-11-14T16:00:00Z");
const agora = { agora: T };

async function origemInteira(a: Ator, pedido: PedidoDaOrigem, quando: Date): Promise<{ primeira: ListaDeOrigem; linhas: ListaDeOrigem["linhas"] }> {
  const primeira = await origemDoNumero(db, a, pedido, { agora: quando });
  const linhas = [...primeira.linhas];
  for (let p = 2; p <= primeira.paginas; p++) linhas.push(...(await origemDoNumero(db, a, { ...pedido, pagina: p }, { agora: quando })).linhas);
  return { primeira, linhas };
}
const valorDasLinhas = (linhas: ListaDeOrigem["linhas"]) => linhas.reduce((t, l) => t + ("valorCentavos" in l ? (l.valorCentavos ?? 0) : 0), 0);
const unidadesDasLinhas = (linhas: ListaDeOrigem["linhas"]) => linhas.reduce((t, l) => t + ("quantidade" in l ? l.quantidade : 0), 0);

/** Cada número novo do PR 2 é a soma da lista que ele abre (com o instante do painel; a leitura pode ser depois). */
async function conferirNumerosDoPr2(a: Ator, p: PaineisDeVendas, leituraEm: Date = new Date(p.agora)) {
  const origem = (x: Omit<PedidoDaOrigem, keyof FiltroDosPaineis>, filtro: FiltroDosPaineis = p.filtro) => origemInteira(a, { ...filtro, instante: p.agora, ...x }, leituraEm);
  for (const c of p.porCanal) {
    const comCanal = { ...p.filtro, canal: c.canal };
    if (c.valorCentavos !== null) expect((await origem({ alvo: "vendas" }, comCanal)).primeira.soma.centavos, `canal ${c.canal}`).toBe(c.valorCentavos);
    if (c.pedidos !== null) expect((await origem({ alvo: "pedidos" }, comCanal)).linhas, `canal ${c.canal}`).toHaveLength(c.pedidos);
  }
  for (const serie of ["atual", "anterior"] as const) {
    for (const dia of p.porDiaDaSemana) {
      const { primeira, linhas } = await origem({ alvo: "diaDaSemana", diaDaSemana: dia.dia, serie });
      if (p.porHoraEm === "centavos") expect([primeira.soma.centavos, valorDasLinhas(linhas)], `${dia.nome} ${serie}`).toEqual([dia[serie], dia[serie]]);
      else expect([primeira.soma.pedidos, linhas.length], `${dia.nome} ${serie}`).toEqual([dia[serie], dia[serie]]);
    }
    if (p.cancelamentos) {
      const { primeira, linhas } = await origem({ alvo: "cancelamentos", serie });
      expect(primeira.soma.eventos, `cancelamentos ${serie}`).toBe(p.cancelamentos.eventos[serie]);
      expect(linhas).toHaveLength(p.cancelamentos.eventos[serie]);
      expect([primeira.soma.quantidade, unidadesDasLinhas(linhas)]).toEqual([p.cancelamentos.unidades[serie], p.cancelamentos.unidades[serie]]);
      if (p.cancelamentos.centavos) expect([primeira.soma.centavos, valorDasLinhas(linhas)]).toEqual([p.cancelamentos.centavos[serie], p.cancelamentos.centavos[serie]]);
    }
    if (p.descontos) {
      const { primeira, linhas } = await origem({ alvo: "descontos", serie });
      expect([primeira.soma.eventos, linhas.length], `descontos ${serie}`).toEqual([p.descontos.eventos[serie], p.descontos.eventos[serie]]);
    }
  }
  for (const g of p.cancelamentos?.porMotivo ?? []) {
    const { primeira, linhas } = await origem({ alvo: "cancelamentos", motivo: g.chave });
    expect([primeira.soma.eventos, linhas.length, primeira.soma.quantidade], `motivo ${g.chave}`).toEqual([g.eventos, g.eventos, g.unidades]);
    if (g.centavos !== null) expect(primeira.soma.centavos).toBe(g.centavos);
  }
  for (const g of p.cancelamentos?.porPessoa ?? []) {
    if (!g.pessoaId) continue;
    const { primeira } = await origem({ alvo: "cancelamentos", pessoaId: g.pessoaId });
    expect([primeira.soma.eventos, primeira.soma.quantidade, primeira.soma.centavos], `pessoa ${g.nome}`).toEqual([g.eventos, g.unidades, g.centavos]);
  }
  for (const g of p.descontos?.porTipo ?? []) expect((await origem({ alvo: "descontos", motivo: g.chave })).primeira.soma.eventos, `tipo ${g.chave}`).toBe(g.eventos);
  for (const g of p.descontos?.porPessoa ?? []) expect((await origem({ alvo: "descontos", pessoaId: g.pessoaId! })).primeira.soma.eventos, `autorizou ${g.nome}`).toBe(g.eventos);
  for (const at of p.porAtendente ?? []) {
    const doAtendente = { ...p.filtro, atendenteId: at.usuarioId };
    expect((await origem({ alvo: "vendas" }, doAtendente)).primeira.soma.centavos, `vendas de ${at.nome}`).toBe(at.valorCentavos);
    const ped = await origem({ alvo: "pedidos" }, doAtendente);
    expect(ped.linhas, `pedidos de ${at.nome}`).toHaveLength(at.pedidos);
    const t = await origem({ alvo: "ticket" }, doAtendente);
    expect(ticketMedio(t.primeira.soma.centavos!, t.primeira.soma.pedidos!)).toBe(at.ticketCentavos);
    const c = await origem({ alvo: "cancelamentos" }, doAtendente);
    expect([c.primeira.soma.eventos, c.primeira.soma.quantidade, c.primeira.soma.centavos], `cancelados de ${at.nome}`).toEqual([at.cancelamentos, at.unidadesCanceladas, at.canceladoCentavos]);
  }
}

describe("canal, dia da semana, atendente, cancelamentos e descontos: o número abre a lista", () => {
  let u: number;
  let p1: { pedido: number; itens: number[] };
  let p2: { pedido: number; itens: number[] };
  beforeAll(async () => {
    u = await loja();
    // Hoje (sábado 14/11): a Ana lança uma mesa (café e x-salada, este com 1 cancelado como "cliente trocou"); a Bia lança um
    // balcão; a loja online, um delivery. O pedido inteiro cancelado está em paineis-equipe-reais.teste.ts (com a função real).
    p1 = await venda(u, "2026-11-14T13:00:00Z", [{ produto: cafe, centavos: 600, qtd: 2 }, { produto: lanche, centavos: 2590, qtd: 2 }], { tipo: "mesa" });
    await cancelarItem(p1.itens[1]!, 1, "2026-11-14T13:10:00Z", supervisor.usuarioId, "cliente_trocou");
    p2 = await venda(u, "2026-11-14T14:00:00Z", [{ produto: pao, centavos: 550, qtd: 3, por: bia }]);
    await cancelarItem(p2.itens[0]!, 1, "2026-11-14T14:05:00Z", gerente.usuarioId, "lancado_errado");
    await venda(u, "2026-11-14T15:00:00Z", [{ produto: lanche, centavos: 2990, por: lojaOnline }], { tipo: "delivery" });
    await desconto(p1.pedido, "2026-11-14T13:30:00Z", "porcento", gerente.usuarioId);
    await desconto(p2.pedido, "2026-11-14T14:30:00Z", "valor", supervisor.usuarioId);
    await desconto(p2.pedido, "2026-11-14T14:31:00Z", "nenhum", supervisor.usuarioId); // tirar o desconto não conta
    // Sábado passado: um balcão do atendente, um item cancelado sem tipo (registro antigo) e um desconto.
    const antes = await venda(u, "2026-11-07T14:00:00Z", [{ produto: cafe, centavos: 700, qtd: 2 }]);
    await cancelarItem(antes.itens[0]!, 1, "2026-11-07T14:10:00Z", gerente.usuarioId, null);
    await desconto(antes.pedido, "2026-11-07T14:20:00Z", "valor", gerente.usuarioId);
    // Terça, 10/11 (7 dias): uma retirada do atendente.
    await venda(u, "2026-11-10T15:00:00Z", [{ produto: lanche, centavos: 2590 }], { tipo: "retirada" });
  });

  it("os números de hoje: canal, atendente, cancelamentos e descontos", async () => {
    const p = await paineisDeVendas(db, na(dono, u), {}, agora);
    // Vendas: 1200 + 2590 (o x-salada que ficou) + 1100 + 2990.
    expect(p.vendasCentavos!.atual).toBe(1200 + 2590 + 1100 + 2990);
    expect(p.porCanal.map((c) => [c.canal, c.valorCentavos, c.pedidos])).toEqual([
      ["mesa", 1200 + 2590, 1],
      ["balcao", 1100, 1],
      ["delivery", 2990, 1],
    ]);
    expect(p.porCanal.reduce((t, c) => t + c.valorCentavos!, 0)).toBe(p.vendasCentavos!.atual);
    expect(p.porDiaDaSemana).toEqual([{ dia: 6, nome: "Sábado", atual: 1200 + 2590 + 1100 + 2990, anterior: 700 }]);
    // Por atendente: sem a loja online; o cancelamento conta para quem lançou o item.
    expect(p.porAtendente!.map((a) => [a.usuarioId, a.valorCentavos, a.pedidos, a.cancelamentos, a.unidadesCanceladas, a.canceladoCentavos])).toEqual([
      [ana, 1200 + 2590, 1, 1, 1, 2590],
      [bia, 1100, 1, 1, 1, 550],
    ]);
    expect(p.porAtendente!.some((a) => a.usuarioId === lojaOnline)).toBe(false);
    // Cancelamentos: 2 de item.
    expect(p.cancelamentos!.eventos).toEqual({ atual: 2, anterior: 1 });
    expect(p.cancelamentos!.unidades).toEqual({ atual: 2, anterior: 1 });
    expect(p.cancelamentos!.centavos).toEqual({ atual: 2590 + 550, anterior: 700 });
    expect(p.cancelamentos!.porMotivo.map((g) => [g.chave, g.eventos, g.unidades, g.centavos])).toEqual([
      ["cliente_trocou", 1, 1, 2590],
      ["lancado_errado", 1, 1, 550],
    ]);
    expect(p.cancelamentos!.porPessoa!.map((g) => [g.pessoaId, g.eventos])).toEqual([
      [supervisor.usuarioId, 1],
      [gerente.usuarioId, 1],
    ]);
    // Descontos: 2 lançados hoje (o "nenhum" não conta), por tipo e por quem autorizou.
    expect(p.descontos!.eventos).toEqual({ atual: 2, anterior: 1 });
    expect(p.descontos!.porTipo.map((g) => [g.chave, g.eventos]).sort()).toEqual([["porcento", 1], ["valor", 1]]);
    expect(p.descontos!.porPessoa!.map((g) => g.pessoaId).sort()).toEqual([gerente.usuarioId, supervisor.usuarioId].sort());
    expect(p.opcoes.categorias.map((c) => c.id).sort()).toEqual([catBebida, catLanche].sort());
    expect(p.opcoes.atendentes!.map((a) => a.id).sort()).toEqual([ana, bia].sort());
  });

  it("dono e gerente, hoje e 7 dias: cada número novo é a soma da lista que ele abre", async () => {
    for (const a of [dono, gerente])
      for (const f of [{}, { periodo: "7dias" }] as const) {
        const p = await paineisDeVendas(db, na(a, u), f, agora);
        await conferirNumerosDoPr2(na(a, u), p);
      }
  });

  it("por canal é igual ao Relatório de vendas", async () => {
    for (const periodo of ["hoje", "7dias"] as const) {
      const p = await paineisDeVendas(db, na(dono, u), { periodo }, agora);
      const r = await relatorioDeVendas(db, na(dono, u), { periodo }, agora);
      expect(p.porCanal.map((c) => [c.canal, c.valorCentavos, c.pedidos, c.ticketCentavos, c.participacaoDecimos])).toEqual(
        r.canais.map((c) => [c.canal, c.valorCentavos, c.pedidos, c.ticketCentavos, c.participacaoDecimos]),
      );
    }
  });

  it("filtro de atendente: os números são os dele, e a lista também", async () => {
    const p = await paineisDeVendas(db, na(gerente, u), { atendenteId: ana }, agora);
    expect(p.filtro.atendenteId).toBe(ana);
    expect(p.nomesDoFiltro.atendente).toBe(`Ana ${sufixo}`);
    expect(p.vendasCentavos!.atual).toBe(1200 + 2590);
    expect(p.cancelamentos!.eventos.atual).toBe(1);
    // L6: com o filtro ligado, as opções continuam todas.
    expect(p.opcoes.atendentes!.map((a) => a.id).sort()).toEqual([ana, bia].sort());
    expect(p.descontos!.eventos.atual).toBe(1); // o desconto do pedido em que ele lançou item
    await conferirNumerosDoPr2(na(gerente, u), p);
  });

  it("filtro de categoria: vendas e cancelamentos só da categoria; os descontos (do pedido inteiro) somem", async () => {
    const p = await paineisDeVendas(db, na(dono, u), { categoriaId: catBebida }, agora);
    expect(p.vendasCentavos!.atual).toBe(1200);
    expect(p.cancelamentos!.unidades.atual).toBe(0);
    expect(p.opcoes.categorias.map((c) => c.id).sort()).toEqual([catBebida, catLanche].sort()); // L6
    expect(p.descontos).toBeNull();
    expect(p.nomesDoFiltro.categoria).toContain("Bebidas");
    await conferirNumerosDoPr2(na(dono, u), p);
    expect((await erroDe(origemDoNumero(db, na(dono, u), { categoriaId: catBebida, alvo: "descontos" }, agora))).codigo).toBe("dados_invalidos");
  });

  it("no instante do painel: cancelamento e desconto depois dele não mudam a lista daquele instante", async () => {
    const v = await loja();
    const x = await venda(v, "2026-11-14T15:00:00Z", [{ produto: lanche, centavos: 2590, qtd: 2 }]);
    const p = await paineisDeVendas(db, na(dono, v), {}, agora);
    expect([p.cancelamentos!.eventos.atual, p.descontos!.eventos.atual]).toEqual([0, 0]);
    await cancelarItem(x.itens[0]!, 1, "2026-11-14T16:02:00Z", gerente.usuarioId, "outro");
    await desconto(x.pedido, "2026-11-14T16:03:00Z", "valor", gerente.usuarioId);
    await conferirNumerosDoPr2(na(dono, v), p, new Date("2026-11-14T16:05:00Z"));
    const depois = await paineisDeVendas(db, na(dono, v), {}, { agora: new Date("2026-11-14T16:05:00Z") });
    expect([depois.cancelamentos!.eventos.atual, depois.descontos!.eventos.atual]).toEqual([1, 1]);
    await conferirNumerosDoPr2(na(dono, v), depois);
  });

  it("pedido inválido: dia fora da semana, motivo de outro alvo, motivo e pessoa fora de cancelamentos e descontos", async () => {
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "diaDaSemana" }, agora))).message).toBe("Escolha o dia da semana.");
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "diaDaSemana", diaDaSemana: 7 }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "cancelamentos", motivo: "valor" }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "descontos", motivo: "lancado_errado" }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "vendas", motivo: "outro" }, agora))).codigo).toBe("dados_invalidos");
    expect((await erroDe(origemDoNumero(db, na(dono, u), { alvo: "vendas", pessoaId: 1 }, agora))).codigo).toBe("dados_invalidos");
  });

  describe("quem vê o quê", () => {
    const recusas = async (usuarioId: number, acao: string) =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE usuario_id = ${usuarioId} AND acao = ${acao} AND resultado = 'recusado' AND alvo_tipo = 'paineis'`.execute(db)).rows[0]!.n;

    it("supervisor: canal e dia em pedidos do salão; cancelamentos e descontos do salão sem R$ e sem nomes; o desempenho dos colegas, não", async () => {
      const p = await paineisDeVendas(db, na(supervisor, u), {}, agora);
      expect(p.porCanal.map((c) => [c.canal, c.valorCentavos, c.pedidos])).toEqual([
        ["mesa", null, 1],
        ["balcao", null, 1],
      ]);
      expect(p.porAtendente).toBeNull();
      expect(p.opcoes.atendentes).toBeNull();
      expect(p.cancelamentos!.centavos).toBeNull();
      expect(p.cancelamentos!.porPessoa).toBeNull();
      expect(p.cancelamentos!.porMotivo.every((g) => g.centavos === null)).toBe(true);
      expect(p.descontos!.porPessoa).toBeNull();
      await conferirNumerosDoPr2(na(supervisor, u), p);
      const o = await origemDoNumero(db, na(supervisor, u), { alvo: "cancelamentos", instante: p.agora }, agora);
      expect(o.linhas.every((l) => l.tipo === "cancelamento" && l.pessoa === null && l.valorCentavos === null)).toBe(true);
      expect(JSON.stringify([p, o])).not.toMatch(/"valorCentavos":\d|"centavos":\d|"canceladoCentavos"/);
      // O desempenho de uma pessoa (filtro de atendente, cancelamentos por pessoa): recusado e na auditoria.
      const antes = await recusas(supervisor.usuarioId, "usuarios.gerenciar");
      expect((await erroDe(paineisDeVendas(db, na(supervisor, u), { atendenteId: ana }, agora))).codigo).toBe("sem_permissao");
      expect((await erroDe(origemDoNumero(db, na(supervisor, u), { alvo: "cancelamentos", pessoaId: gerente.usuarioId }, agora))).codigo).toBe("sem_permissao");
      expect((await erroDe(origemDoNumero(db, na(supervisor, u), { alvo: "vendas", atendenteId: ana }, agora))).codigo).toBe("sem_permissao");
      expect(await recusas(supervisor.usuarioId, "usuarios.gerenciar")).toBe(antes + 3);
    });

    it("financeiro: canal e dia em R$, sem pedidos; sem atendente, cancelamentos e descontos (recusados na origem)", async () => {
      const p = await paineisDeVendas(db, na(financeiro, u), {}, agora);
      expect(p.porCanal.every((c) => c.valorCentavos !== null && c.pedidos === null && c.ticketCentavos === null)).toBe(true);
      expect([p.porAtendente, p.cancelamentos, p.descontos, p.opcoes.atendentes]).toEqual([null, null, null, null]);
      await conferirNumerosDoPr2(na(financeiro, u), p);
      const antes = await recusas(financeiro.usuarioId, "pedidos.ver_todos");
      for (const alvo of ["cancelamentos", "descontos"] as const) expect((await erroDe(origemDoNumero(db, na(financeiro, u), { alvo }, agora))).codigo).toBe("sem_permissao");
      expect(await recusas(financeiro.usuarioId, "pedidos.ver_todos")).toBe(antes + 2);
      expect((await erroDe(paineisDeVendas(db, na(financeiro, u), { atendenteId: ana }, agora))).codigo).toBe("sem_permissao");
    });

    it("o atendente não abre os painéis (nem o próprio desempenho, nem o dos colegas)", async () => {
      expect((await erroDe(paineisDeVendas(db, na(atendente, u), { atendenteId: ana }, agora))).codigo).toBe("sem_permissao");
      expect((await erroDe(origemDoNumero(db, na(atendente, u), { alvo: "cancelamentos" }, agora))).codigo).toBe("sem_permissao");
    });

    it("gerente: vê o desempenho da equipe pelo nome (H2), sem margem", async () => {
      const p = await paineisDeVendas(db, na(gerente, u), {}, agora);
      expect(p.vista.equipe).toBe(true);
      expect(p.porAtendente!.length).toBe(2);
      expect(p.cancelamentos!.porPessoa!.length).toBe(2);
      const o = await origemDoNumero(db, na(gerente, u), { alvo: "cancelamentos", instante: p.agora }, agora);
      expect(o.linhas.every((l) => l.tipo === "cancelamento" && typeof l.pessoa === "string")).toBe(true);
      // H9: nada de cliente na lista.
      expect(JSON.stringify(o)).not.toContain("Cliente Fictício");
    });
  });
});

describe("o que as sabotagens da revisão mostraram (L1, L2, L4 e L5 da revisão do PR 730)", () => {
  const nomeDe = async (id: number) => (await sql<{ nome: string }>`SELECT nome FROM usuario WHERE id = ${id}`.execute(db)).rows[0]!.nome;

  it("caminho de defesa do pedido inteiro: a unidade já cancelada antes do fim não conta de novo", async () => {
    // Hoje nenhum caminho real grava o fim "cancelado" num pedido com itens enviados que ainda valem (o pedido online pago
    // cancela item por item antes; ver paineis-equipe-reais.teste.ts). Se um dia gravar, conta só o que ainda valia.
    const u = await loja();
    const x = await venda(u, "2026-11-14T14:00:00Z", [{ produto: lanche, centavos: 2590, qtd: 3 }]);
    await cancelarItem(x.itens[0]!, 1, "2026-11-14T14:10:00Z", gerente.usuarioId, "lancado_errado");
    await cancelarPedido(x.pedido, "2026-11-14T14:20:00Z", gerente.usuarioId);
    const p = await paineisDeVendas(db, na(dono, u), {}, agora);
    expect(p.cancelamentos!.porMotivo.map((g) => [g.chave, g.eventos, g.unidades, g.centavos])).toEqual([
      ["pedido_cancelado", 1, 2, 2 * 2590],
      ["lancado_errado", 1, 1, 2590],
    ]);
    expect(p.cancelamentos!.unidades.atual).toBe(3);
    await conferirNumerosDoPr2(na(dono, u), p);
  });

  it("o cancelamento conta no dia em que foi feito, não no dia da venda", async () => {
    const u = await loja();
    const x = await venda(u, "2026-11-13T14:00:00Z", [{ produto: cafe, centavos: 600, qtd: 2 }]);
    await cancelarItem(x.itens[0]!, 1, "2026-11-14T14:10:00Z", gerente.usuarioId, "outro");
    expect((await paineisDeVendas(db, na(dono, u), {}, agora)).cancelamentos!.eventos.atual).toBe(1);
    expect((await paineisDeVendas(db, na(dono, u), { periodo: "ontem" }, agora)).cancelamentos!.eventos.atual).toBe(0);
  });

  it("o atendente é quem lançou o item, não quem abriu o pedido", async () => {
    const u = await loja();
    await venda(u, "2026-11-14T14:00:00Z", [{ produto: cafe, centavos: 600, por: ana }], { abertoPor: bia });
    const p = await paineisDeVendas(db, na(gerente, u), {}, agora);
    expect(p.porAtendente!.map((a) => [a.usuarioId, a.valorCentavos])).toEqual([[ana, 600]]);
    expect((await paineisDeVendas(db, na(gerente, u), { atendenteId: bia }, agora)).vendasCentavos!.atual).toBe(0);
  });

  it("o supervisor não recebe o nome de quem autorizou nem o texto do motivo", async () => {
    const u = await loja();
    const x = await venda(u, "2026-11-14T14:00:00Z", [{ produto: cafe, centavos: 600 }]);
    await desconto(x.pedido, "2026-11-14T14:30:00Z", "valor", gerente.usuarioId);
    await cancelarItem(x.itens[0]!, 1, "2026-11-14T14:40:00Z", gerente.usuarioId, "outro");
    const p = await paineisDeVendas(db, na(supervisor, u), {}, agora);
    const d = await origemDoNumero(db, na(supervisor, u), { alvo: "descontos", instante: p.agora }, agora);
    const c = await origemDoNumero(db, na(supervisor, u), { alvo: "cancelamentos", instante: p.agora }, agora);
    const tudo = JSON.stringify([p, d, c]);
    expect(tudo).not.toContain(await nomeDe(gerente.usuarioId));
    expect(tudo).not.toContain("no teste");
    expect(d.linhas).toEqual([expect.objectContaining({ tipoDoDesconto: "Desconto em R$", motivo: "Desconto em R$", pessoa: null })]);
    expect(c.linhas).toEqual([expect.objectContaining({ motivo: "Outro motivo", texto: null, pessoa: null })]);
    // O gerente (equipe) vê o texto e quem autorizou.
    const g = await origemDoNumero(db, na(gerente, u), { alvo: "descontos", instante: p.agora }, agora);
    expect(g.linhas).toEqual([expect.objectContaining({ motivo: "Desconto no teste", pessoa: await nomeDe(gerente.usuarioId) })]);
  });

  it("por quem autorizou: o autor técnico vira \"Sistema\", sem abrir a lista por pessoa", async () => {
    const u = await loja();
    const x = await venda(u, "2026-11-14T14:00:00Z", [{ produto: cafe, centavos: 600 }]);
    await desconto(x.pedido, "2026-11-14T14:30:00Z", "valor", lojaOnline);
    const p = await paineisDeVendas(db, na(gerente, u), {}, agora);
    expect(p.descontos!.porPessoa).toEqual([expect.objectContaining({ nome: "Sistema (loja online ou totem)", eventos: 1, pessoaId: null })]);
    const o = await origemDoNumero(db, na(gerente, u), { alvo: "descontos", instante: p.agora }, agora);
    expect(o.linhas).toEqual([expect.objectContaining({ pessoa: "Sistema (loja online ou totem)" })]);
    expect((await origemDoNumero(db, na(gerente, u), { alvo: "descontos", pessoaId: lojaOnline, instante: p.agora }, agora)).soma.eventos).toBe(0);
  });

  it("filtro de atendente nos descontos: só com item dele que valeu no instante", async () => {
    const u = await loja();
    const x = await venda(u, "2026-11-14T12:00:00Z", [{ produto: cafe, centavos: 600 }, { produto: pao, centavos: 550, por: bia }]);
    await desconto(x.pedido, "2026-11-14T12:30:00Z", "valor", gerente.usuarioId);
    // Às 15h UTC o café da Ana é cancelado por inteiro: no painel das 16h o desconto já não é "do pedido da Ana"; no das 14h30
    // (antes do cancelamento) ainda era.
    await cancelarItem(x.itens[0]!, 1, "2026-11-14T15:00:00Z", gerente.usuarioId, "cliente_trocou");
    expect((await paineisDeVendas(db, na(gerente, u), { atendenteId: ana }, agora)).descontos!.eventos.atual).toBe(0);
    expect((await paineisDeVendas(db, na(gerente, u), { atendenteId: bia }, agora)).descontos!.eventos.atual).toBe(1);
    const antes = await paineisDeVendas(db, na(gerente, u), { atendenteId: ana }, { agora: new Date("2026-11-14T14:30:00Z") });
    expect(antes.descontos!.eventos.atual).toBe(1);
    // A lista do painel das 14h30, lida às 16h (com o cancelamento já feito), ainda é a daquele instante.
    await conferirNumerosDoPr2(na(gerente, u), antes, T);
  });

  it("o atendente do endereço: da unidade e nunca o autor técnico", async () => {
    const u = await loja();
    for (const id of [lojaOnline, supervisor.usuarioId, 2_000_000_000])
      expect((await erroDe(paineisDeVendas(db, na(gerente, u), { atendenteId: id }, agora))).message, String(id)).toBe("Atendente não encontrado nesta unidade.");
    expect((await erroDe(origemDoNumero(db, na(gerente, u), { alvo: "vendas", atendenteId: lojaOnline }, agora))).codigo).toBe("dados_invalidos");
  });
});

