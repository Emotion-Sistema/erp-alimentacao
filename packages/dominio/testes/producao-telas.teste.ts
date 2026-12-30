/**
 * Telas da produção (E14; RC-10 critérios 1 a 3, 6 e 10; decisão 0035). Contra PostgreSQL real.
 * Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  avisarParados,
  cadastrarEstacao,
  cancelarItemEnviado,
  cpfFicticio, criarUsuario,
  definirCodigo,
  CODIGO_DE_TESTE,
  desfazerToque,
  enviarPeloElevador,
  enviarRodada,
  escolherTelaDaEstacao,
  filaDaTela,
  lancarItem,
  painelDaProducao,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  telasDasEstacoes,
  tocarItens,
  verPedido,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, contandoLeituras, ninguemNosTablets, prepararDados } from "./apoio";
import { entrarNaEstacao } from "../src/estacao";
import { hashToken } from "../src/sessao";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let supervisor: Ator;
let cat: number;
let chapa: number;
let cafe: number;
let carne: number;
let coz: number;
let aux: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  aux = (await atorDoCargo(db, "auxiliar_cozinha", "auxiliar.cozinha")).usuarioId;
  cat = (await salvarCategoria(db, gerente, { nome: `Telas ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa T ${sufixo}`, area: "cozinha" })).id;
  cafe = (await salvarTipoDeProducao(db, gerente, { nome: `Cafeteria T ${sufixo}`, area: "cafeteria" })).id;
  carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "100000", local: "em_uso", valorCentavos: 1000 }] });
});
afterAll(async () => {
  // Ninguém fica entrado nos tablets deste arquivo (inclusive os de tela "Tudo" e o da unidade B): a previsão dos outros
  // arquivos contaria essas pessoas na capacidade (decisão 0065; revisão do PR 568).
  for (const u of (await sql<{ id: number }>`SELECT id FROM unidade`.execute(db)).rows) await ninguemNosTablets(db, u.id);
  // E nenhum tablet deste arquivo fica valendo (todos têm o sufixo no nome): um Elevador esquecido muda o Pronto da cozinha dos
  // outros arquivos (com ele, o pronto só abre a retirada depois do Enviar). CI do PR 740: acompanhe.teste.ts, rodado depois
  // deste, não achou a retirada.
  await sql`UPDATE estacao SET revogada_em = now(), revogada_por = ${gerente.usuarioId} WHERE nome LIKE ${`% ${sufixo} %`} AND revogada_em IS NULL`.execute(db);
  await db.destroy();
});

/** Um tablet novo com a tela escolhida e uma pessoa ativa (a cozinheira, salvo outra). */
async function tablet(tela: "tudo" | "geral" | "tipos" | "elevador", tipos: number[] = [], quem: number | null = coz) {
  const e = await cadastrarEstacao(db, gerente, { nome: nome("Tablet") });
  if (tela !== "tudo") await escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela, tipos });
  if (quem) await entrarNaEstacao(db, e.token, { usuarioId: quem, codigo: CODIGO_DE_TESTE });
  return e;
}

/** Um pedido de mesa enviado: 2 hambúrgueres (chapa, 10 min) e 1 café (cafeteria). */
async function enviarPedido() {
  const burger = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 });
  const cafezinho = await salvarProduto(db, gerente, { nome: nome("Café"), categoriaId: cat, precoCentavos: 500, tipoProducaoId: cafe, tempoPreparoMin: 2 });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: burger.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Teste" });
  const a = await lancarItem(db, atendente, { pedidoId, produtoId: burger.id, quantidade: 2 });
  const b = await lancarItem(db, atendente, { pedidoId, produtoId: cafezinho.id, quantidade: 1 });
  const r = await enviarRodada(db, atendente, { pedidoId, rodadaId: b.rodadaId });
  const itens = (
    await sql<{ id: string; tipo: number; pedido_item_id: number }>`
      SELECT i.id::text AS id, t.tipo_producao_id AS tipo, i.pedido_item_id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id
      WHERE t.id = ANY(${r.tickets.map((t) => t.ticketId)}::int[]) ORDER BY i.id`.execute(db)
  ).rows;
  const burgerItem = Number(itens.find((i) => i.tipo === chapa)!.id);
  const cafeItem = Number(itens.find((i) => i.tipo === cafe)!.id);
  return { ...r, pedidoId, burgerItem, cafeItem, burgerPedidoItem: a.itemId };
}

const itemNaTela = async (token: string, id: number) => (await filaDaTela(db, token)).cartoes.flatMap((c) => c.itens).find((i) => i.id === id);
const eventos = async (id: number) => (await sql<{ situacao: string; por: number; estacao_id: number; prazo_s: number | null }>`SELECT situacao, por, estacao_id, prazo_s FROM producao_item_evento WHERE ticket_item_id = ${id} ORDER BY id`.execute(db)).rows;
const baixasDoPedido = async (pedidoId: number) =>
  Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}`.execute(db)).rows[0]!.n);
const ticketsDoPedido = async (pedidoId: number) =>
  Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}`.execute(db)).rows[0]!.n);

describe("telas por tipo (critério 1)", () => {
  it("cada tablet mostra só o que é da tela dele; a tela é escolhida sem programação e fica registrada", async () => {
    const p = await enviarPedido();
    const soChapa = await tablet("tipos", [chapa], null);
    const soCafe = await tablet("tipos", [cafe], null);
    const geral = await tablet("geral", [], null);
    const semTela = await tablet("tudo", [], null);
    const ids = async (t: string) => (await filaDaTela(db, t)).cartoes.flatMap((c) => c.itens.map((i) => i.id));
    expect(await ids(soChapa.token)).toContain(p.burgerItem);
    expect(await ids(soChapa.token)).not.toContain(p.cafeItem);
    expect(await ids(soCafe.token)).toEqual(expect.arrayContaining([p.cafeItem]));
    expect(await ids(soCafe.token)).not.toContain(p.burgerItem);
    expect(await ids(geral.token)).toContain(p.burgerItem);
    expect(await ids(geral.token)).not.toContain(p.cafeItem); // geral = cozinha; a cafeteria tem a dela
    expect(await ids(semTela.token)).toEqual(expect.arrayContaining([p.burgerItem, p.cafeItem])); // não escolhida: tudo
    const f = await filaDaTela(db, soCafe.token);
    expect([f.tela, f.tipos.map((t) => t.id)]).toEqual(["tipos", [cafe]]);
    const cartao = f.cartoes.find((c) => c.pedidoId === p.pedidoId)!;
    expect([cartao.rotulo, cartao.area, cartao.tipoPedido]).toEqual(["Balcão: Cliente Teste", "cafeteria", "balcao"]);
    // Registro: a escolha fica na tabela (não se apaga) e na lista das estações.
    expect((await telasDasEstacoes(db, gerente)).find((x) => x.estacaoId === soChapa.id)).toEqual({ estacaoId: soChapa.id, tela: "tipos", tipos: [chapa] });
    await expect(sql`UPDATE estacao_tela SET tela = 'tudo' WHERE estacao_id = ${soChapa.id}`.execute(db)).rejects.toThrow(/RC-17/);
  });

  it("escolher a tela: só quem cuida das estações; tipo inexistente, tela por tipo sem tipo e estação de fora são recusados", async () => {
    const e = await cadastrarEstacao(db, gerente, { nome: nome("Tablet") });
    expect((await erroDe(escolherTelaDaEstacao(db, atendente, { estacaoId: e.id, tela: "geral" }))).codigo).toBe("sem_permissao");
    expect((await erroDe(escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: "tipos", tipos: [] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: "geral", tipos: [chapa] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: "tipos", tipos: [2_000_000_000] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(escolherTelaDaEstacao(db, gerente, { estacaoId: 2_000_000_000, tela: "geral" }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: "outra" }))).codigo).toBe("dados_invalidos");
    // Escolher a mesma de novo não grava outra linha.
    await escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: "elevador" });
    await escolherTelaDaEstacao(db, gerente, { estacaoId: e.id, tela: "elevador" });
    const linhas = await sql`SELECT 1 FROM estacao_tela WHERE estacao_id = ${e.id}`.execute(db);
    expect(linhas.rows).toHaveLength(1);
  });
});

describe("situações do item (critérios 2, 3 e 10)", () => {
  it("Novo → Na fila → Em preparo → Pronto, cada toque com quem, o tablet e o prazo do produto gravado", async () => {
    const p = await enviarPedido();
    const t = await tablet("tipos", [chapa]);
    expect((await itemNaTela(t.token, p.burgerItem))!.situacao).toBe("novo");
    await tocarItens(db, t.token, { ticketItemIds: [p.burgerItem], para: "fila" });
    expect((await itemNaTela(t.token, p.burgerItem))!.situacao).toBe("fila");
    await tocarItens(db, t.token, { ticketItemIds: [p.burgerItem], para: "preparo" });
    const emPreparo = (await itemNaTela(t.token, p.burgerItem))!;
    expect([emPreparo.situacao, emPreparo.prazoS]).toEqual(["preparo", 600]);
    await tocarItens(db, t.token, { ticketItemIds: [p.burgerItem], para: "pronto" });
    expect((await itemNaTela(t.token, p.burgerItem))!.situacao).toBe("pronto");
    expect(await eventos(p.burgerItem)).toEqual([
      { situacao: "fila", por: coz, estacao_id: t.id, prazo_s: null },
      { situacao: "preparo", por: coz, estacao_id: t.id, prazo_s: 600 },
      { situacao: "pronto", por: coz, estacao_id: t.id, prazo_s: null },
    ]);
  });

  it("o cartão diz a mesa pelo número que a loja deu (e o apelido); balcão e retirada, pelo nome", async () => {
    // Uma unidade só deste teste: as mesas da loja podem estar ocupadas por outros arquivos.
    const empresa = await db.selectFrom("empresa").select("id").executeTakeFirstOrThrow();
    const unidade = (await db.insertInto("unidade").values({ empresa_id: empresa.id, nome: `Mesas ${sufixo}` }).returning("id").executeTakeFirstOrThrow()).id;
    const token = `token-mesas-${sufixo}-${randomUUID()}`;
    await db.insertInto("estacao").values({ unidade_id: unidade, nome: nome("Tablet M"), token_hash: hashToken(token), criada_por: gerente.usuarioId }).execute();
    await db.insertInto("mesa_numero").values({ unidade_id: unidade, codigo: "m7", numero: 42, atualizado_por: gerente.usuarioId }).execute();
    const produto = (await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
    // Direto no banco: a abertura pela tela é da unidade de quem está dentro.
    for (const [tipo, mesa, quem] of [["mesa", "m7", null], ["mesa", "m9", null], ["balcao", null, "Ana Teste"], ["retirada", null, null]] as const) {
      const pedido = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, mesa, nome, aberto_por) VALUES (${unidade}, ${tipo}, ${mesa}, ${quem}, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
      const rodada = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedido}, 1, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
      const item = (await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, lancado_por) VALUES (${rodada}, ${produto}, 1, ${gerente.usuarioId}) RETURNING id`.execute(db)).rows[0]!.id;
      const ticket = (await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (${rodada}, ${chapa}) RETURNING id`.execute(db)).rows[0]!.id;
      await sql`INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao) VALUES (${ticket}, ${item}, ${produto}, 1, 'Burger')`.execute(db);
      // A rodada enviada (as telas só mostram ticket de rodada enviada desde a 0182): direto, sem os gatilhos do envio (a senha
      // do balcão), porque este teste confere só o rótulo do cartão. Só no banco de teste, pelo usuário dos testes.
      await db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE pedido_rodada SET estado = 'enviada', enviada_por = ${gerente.usuarioId}, enviada_em = now() WHERE id = ${rodada}`.execute(trx);
      });
    }
    const cartoes = (await filaDaTela(db, token)).cartoes;
    const retirada = cartoes.at(-1)!.pedidoId;
    expect(cartoes.map((c) => c.rotulo)).toEqual(["Mesa 42", "Mesa 9 (Mesão)", "Balcão: Ana Teste", `Retirada ${retirada}`]);
  });

  it("tablet que desliga e volta: o relógio do preparo continua de onde estava (hora e prazo do banco)", async () => {
    const p = await enviarPedido();
    const t = await tablet("tipos", [chapa]);
    // Início do preparo há 4 minutos (gravado direto, como se o tablet tivesse ficado desligado).
    await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id, em) VALUES (${p.burgerItem}, 'preparo', 600, ${coz}, ${t.id}, now() - interval '4 minutes')`.execute(db);
    // Mudar o tempo do produto depois não muda o prazo de quem já começou.
    await sql`UPDATE produto SET tempo_preparo_min = 30 WHERE id = (SELECT produto_id FROM producao_ticket_item WHERE id = ${p.burgerItem})`.execute(db);
    const f = await filaDaTela(db, t.token);
    const i = f.cartoes.flatMap((c) => c.itens).find((x) => x.id === p.burgerItem)!;
    const passou = (Date.parse(f.agora) - Date.parse(i.desde)) / 1000;
    expect([i.situacao, i.prazoS]).toEqual(["preparo", 600]);
    expect(passou).toBeGreaterThan(235);
    expect(passou).toBeLessThan(250);
  });

  it("toque duplo e dois tablets ao mesmo tempo: um toque só é gravado; voltar atrás é recusado sem erro", async () => {
    const p = await enviarPedido();
    const t1 = await tablet("tipos", [chapa], coz);
    const t2 = await tablet("geral", [], aux);
    const rs = await Promise.all([
      tocarItens(db, t1.token, { ticketItemIds: [p.burgerItem], para: "preparo" }),
      tocarItens(db, t2.token, { ticketItemIds: [p.burgerItem], para: "preparo" }),
      tocarItens(db, t1.token, { ticketItemIds: [p.burgerItem], para: "preparo" }),
    ]);
    expect(rs.flatMap((r) => r.mudados)).toEqual([p.burgerItem]);
    expect((await eventos(p.burgerItem)).map((e) => e.situacao)).toEqual(["preparo"]);
    // "Na fila" depois de "Em preparo" (tablet atrasado): não muda nada.
    expect(await tocarItens(db, t2.token, { ticketItemIds: [p.burgerItem], para: "fila" })).toEqual({ mudados: [], iguais: [p.burgerItem] });
    expect((await eventos(p.burgerItem)).map((e) => e.situacao)).toEqual(["preparo"]);
  });

  it("Tudo pronto do cartão de uma vez; nada disso baixa estoque nem cria ticket (RC-01)", async () => {
    const p = await enviarPedido();
    const baixas = await baixasDoPedido(p.pedidoId);
    const tickets = await ticketsDoPedido(p.pedidoId);
    const t = await tablet("tudo");
    expect((await tocarItens(db, t.token, { ticketItemIds: [p.burgerItem, p.cafeItem, p.burgerItem], para: "pronto" })).mudados).toEqual([p.burgerItem, p.cafeItem].sort((a, b) => a - b));
    await desfazerToque(db, t.token, { eventoId: (await itemNaTela(t.token, p.cafeItem))!.desfazer!.eventoId });
    await tocarItens(db, t.token, { ticketItemIds: [p.cafeItem], para: "preparo" });
    const elevador = await tablet("elevador", [], aux);
    expect((await enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId })).enviados).toEqual([p.burgerItem]);
    expect([await baixasDoPedido(p.pedidoId), await ticketsDoPedido(p.pedidoId)]).toEqual([baixas, tickets]);
  });

  it("só quem é da cozinha, ativo no tablet, toca; tablet sem ninguém, revogado ou de item de fora da tela é recusado", async () => {
    const p = await enviarPedido();
    const vazio = await tablet("tipos", [chapa], null);
    expect((await erroDe(tocarItens(db, vazio.token, { ticketItemIds: [p.burgerItem], para: "fila" }))).codigo).toBe("nao_autenticado");
    expect((await erroDe(tocarItens(db, "token-inventado", { ticketItemIds: [p.burgerItem], para: "fila" }))).codigo).toBe("nao_autenticado");
    const soChapa = await tablet("tipos", [chapa]);
    expect((await erroDe(tocarItens(db, soChapa.token, { ticketItemIds: [p.cafeItem], para: "fila" }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(tocarItens(db, soChapa.token, { ticketItemIds: [p.burgerItem], para: "enviado" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(tocarItens(db, soChapa.token, { ticketItemIds: [], para: "fila" }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(tocarItens(db, soChapa.token, { ticketItemIds: [p.burgerItem], para: "fila", extra: 1 }))).codigo).toBe("dados_invalidos");
    // O supervisor vê a produção na gestão, mas não toca (nem consegue entrar no tablet).
    expect((await painelDaProducao(db, supervisor)).cartoes.some((c) => c.pedidoId === p.pedidoId)).toBe(true);
    expect((await erroDe(painelDaProducao(db, atendente))).codigo).toBe("sem_permissao");
    expect((await erroDe(entrarNaEstacao(db, soChapa.token, { usuarioId: supervisor.usuarioId, codigo: CODIGO_DE_TESTE }))).codigo).toBe("nao_encontrado");
    expect(await eventos(p.burgerItem)).toEqual([]);
  });

  it("item tirado do pedido depois do envio: quantidade nova e destaque; tirado por inteiro fica Cancelado e não aceita toque", async () => {
    const p = await enviarPedido();
    const t = await tablet("tipos", [chapa]);
    const base = { pedidoId: p.pedidoId, pedidoItemId: p.burgerPedidoItem, materialServe: true, motivoTipo: "cliente_trocou", motivo: "Trocou de ideia" };
    await cancelarItemEnviado(db, atendente, { ...base, quantidade: 1, chave: randomUUID() });
    let i = (await itemNaTela(t.token, p.burgerItem))!;
    expect([i.quantidade, i.tiradas, i.cancelado]).toEqual([1, 1, false]);
    await cancelarItemEnviado(db, atendente, { ...base, quantidade: 1, chave: randomUUID() });
    // Cancelado por inteiro: o cartão some da tela (nada a fazer) e o toque é recusado.
    expect(await itemNaTela(t.token, p.burgerItem)).toBeUndefined();
    expect((await erroDe(tocarItens(db, t.token, { ticketItemIds: [p.burgerItem], para: "preparo" }))).message).toBe("Este item foi tirado do pedido.");
    i = (await painelDaProducao(db, supervisor)).cartoes.flatMap((c) => c.itens).find((x) => x.id === p.burgerItem) ?? i;
    expect(i.situacao).toBe("novo");
  });
});

describe("pedido encerrado", () => {
  it("pedido fechado ou cancelado sai das telas e não aceita toque", async () => {
    const p = await enviarPedido();
    const t = await tablet("tudo");
    expect(await itemNaTela(t.token, p.burgerItem)).toBeDefined();
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    expect(await itemNaTela(t.token, p.burgerItem)).toBeUndefined();
    expect((await erroDe(tocarItens(db, t.token, { ticketItemIds: [p.burgerItem], para: "preparo" }))).codigo).toBe("nao_encontrado");
  });
});

describe("desfazer", () => {
  it("o último toque, no mesmo tablet, em até 30 s; repetir não desfaz duas vezes; outro tablet, vencido ou com toque depois: recusado", async () => {
    const p = await enviarPedido();
    const t1 = await tablet("tipos", [chapa], coz);
    const t2 = await tablet("geral", [], aux);
    await tocarItens(db, t1.token, { ticketItemIds: [p.burgerItem], para: "preparo" });
    const d = (await itemNaTela(t1.token, p.burgerItem))!.desfazer!;
    expect(d).not.toBeNull();
    expect((await itemNaTela(t2.token, p.burgerItem))!.desfazer).toBeNull(); // o outro tablet não vê o Desfazer
    expect((await erroDe(desfazerToque(db, t2.token, { eventoId: d.eventoId }))).codigo).toBe("conflito");
    await desfazerToque(db, t1.token, { eventoId: d.eventoId });
    expect(await desfazerToque(db, t1.token, { eventoId: d.eventoId })).toEqual({ desfeito: d.eventoId });
    expect((await itemNaTela(t1.token, p.burgerItem))!.situacao).toBe("novo");
    expect((await eventos(p.burgerItem)).map((e) => e.situacao)).toEqual(["preparo", "desfeito"]); // nada é apagado

    // Toque depois: o anterior não se desfaz mais.
    await tocarItens(db, t1.token, { ticketItemIds: [p.burgerItem], para: "fila" });
    const fila = (await itemNaTela(t1.token, p.burgerItem))!.desfazer!.eventoId;
    await tocarItens(db, t2.token, { ticketItemIds: [p.burgerItem], para: "preparo" });
    expect((await erroDe(desfazerToque(db, t1.token, { eventoId: fila }))).message).toMatch(/Outro toque veio depois/);

    // Vencido (toque de 31 s atrás).
    const velho = (
      await sql<{ id: string }>`INSERT INTO producao_item_evento (ticket_item_id, situacao, por, estacao_id, em) VALUES (${p.cafeItem}, 'fila', ${coz}, ${t1.id}, now() - interval '31 seconds') RETURNING id::text AS id`.execute(db)
    ).rows[0]!.id;
    expect((await erroDe(desfazerToque(db, t1.token, { eventoId: Number(velho) }))).message).toBe("Passou o tempo de desfazer.");
    expect((await erroDe(desfazerToque(db, t1.token, { eventoId: 2_000_000_000 }))).codigo).toBe("nao_encontrado");
  });
});

describe("elevador e geral (critério 6)", () => {
  it("a tela do elevador não toca Fila/Iniciar/Pronto; Enviar leva só o que está pronto e repetir não faz nada", async () => {
    const p = await enviarPedido();
    const chapaT = await tablet("tipos", [chapa], coz);
    const elevador = await tablet("elevador", [], aux);
    expect((await erroDe(tocarItens(db, elevador.token, { ticketItemIds: [p.burgerItem], para: "pronto" }))).codigo).toBe("conflito");
    expect(await enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId })).toEqual({ enviados: [] }); // nada pronto ainda
    await tocarItens(db, chapaT.token, { ticketItemIds: [p.burgerItem], para: "pronto" });
    // Pronto da cozinha continua no elevador até Enviar; café (cafeteria) não aparece no elevador.
    const noElevador = (await filaDaTela(db, elevador.token)).cartoes.filter((c) => c.pedidoId === p.pedidoId);
    expect(noElevador.flatMap((c) => c.itens.map((i) => [i.id, i.situacao]))).toEqual([[p.burgerItem, "pronto"]]);
    expect(await enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId })).toEqual({ enviados: [p.burgerItem] });
    expect(await enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId })).toEqual({ enviados: [] });
    expect((await eventos(p.burgerItem)).map((e) => e.situacao)).toEqual(["pronto", "enviado"]);
    // Só a tela do Elevador manda (nem a por tipo, nem a Geral).
    expect((await erroDe(enviarPeloElevador(db, chapaT.token, { pedidoId: p.pedidoId }))).codigo).toBe("conflito");
    const geral = await tablet("geral", [], coz);
    expect((await erroDe(enviarPeloElevador(db, geral.token, { pedidoId: p.pedidoId }))).codigo).toBe("conflito");
  });

  it("comanda do atendente mostra em que pé está cada item (a parte mais atrasada vale)", async () => {
    const p = await enviarPedido();
    const t = await tablet("tudo");
    const situacao = async () => {
      const c = await verPedido(db, atendente, p.pedidoId);
      return c.rodadas.flatMap((r) => r.itens).map((i) => i.producao?.texto ?? null);
    };
    expect(await situacao()).toEqual(["Enviado à cozinha", "Enviado à cozinha"]);
    await tocarItens(db, t.token, { ticketItemIds: [p.burgerItem], para: "preparo" });
    await tocarItens(db, t.token, { ticketItemIds: [p.cafeItem], para: "pronto" });
    expect(await situacao()).toEqual(["Em preparo", "Pronto"]);
  });
});

describe("pedido parado (aviso ao supervisor)", () => {
  it("ticket com item em Novo há mais de 5 minutos avisa o supervisor uma vez; tocado ou tirado do pedido não avisa", async () => {
    // Isola o teste: os tickets que outros arquivos deixaram parados (o banco de teste é o mesmo; o Pix, por exemplo,
    // deixa centenas de pedidos enviados) são avisados antes, para os deste teste caberem na volta de 200 do worker.
    // A regra de produção não muda.
    const daquiA6min = () => new Date(Date.now() + 6 * 60_000);
    for (let i = 0; i < 100 && (await avisarParados(db, { agora: daquiA6min() })).avisados > 0; i++);
    const parado = await enviarPedido();
    const andando = await enviarPedido();
    const tirado = await enviarPedido();
    const t = await tablet("tudo");
    await tocarItens(db, t.token, { ticketItemIds: [andando.burgerItem, andando.cafeItem], para: "fila" });
    const base = { pedidoId: tirado.pedidoId, materialServe: true, motivoTipo: "cliente_trocou", motivo: "Desistiu" };
    await cancelarItemEnviado(db, atendente, { ...base, pedidoItemId: tirado.burgerPedidoItem, chave: randomUUID() });
    await tocarItens(db, t.token, { ticketItemIds: [tirado.cafeItem], para: "pronto" });
    const avisados = async (tk: number) =>
      Number((await sql<{ n: string }>`SELECT count(*)::text AS n FROM aviso WHERE tipo = 'producao.pedido_parado' AND dados->'ticketIds' @> to_jsonb(${tk}::int)`.execute(db)).rows[0]!.n);
    const tks = (p: { tickets: { ticketId: number }[] }) => p.tickets.map((x) => x.ticketId);
    await avisarParados(db); // agora: ainda não passou o tempo
    for (const tk of [...tks(parado), ...tks(andando), ...tks(tirado)]) expect(await avisados(tk)).toBe(0);
    const daqui6min = new Date(Date.now() + 6 * 60_000);
    await avisarParados(db, { agora: daqui6min });
    for (const tk of tks(parado)) expect(await avisados(tk)).toBe(1);
    for (const tk of [...tks(andando), ...tks(tirado)]) expect(await avisados(tk)).toBe(0);
    const aviso = (await sql<{ para_cargos: string[]; prioridade: string; texto: string }>`SELECT para_cargos, prioridade, texto FROM aviso WHERE tipo = 'producao.pedido_parado' AND dados->'ticketIds' @> to_jsonb(${tks(parado)[0]!}::int)`.execute(db)).rows[0]!;
    expect([aviso.para_cargos, aviso.prioridade]).toEqual([["supervisor"], "urgente"]);
    expect(aviso.texto).toMatch(/^Pedido parado há mais de 5 minutos/); // os nomes: até 5 (outros testes também deixam tickets)
    // Duas voltas do worker ao mesmo tempo: não avisa de novo.
    await Promise.all([avisarParados(db, { agora: daqui6min }), avisarParados(db, { agora: daqui6min })]);
    for (const tk of tks(parado)) expect(await avisados(tk)).toBe(1);
  });
});

describe("concorrência, unidade e volume", () => {
  it("dois Desfazer do mesmo toque e dois Enviar do mesmo pedido ao mesmo tempo: uma linha só de cada", async () => {
    const p = await enviarPedido();
    const t = await tablet("tipos", [chapa], coz);
    const elevador = await tablet("elevador", [], aux);
    await tocarItens(db, t.token, { ticketItemIds: [p.burgerItem], para: "preparo" });
    const ev = (await itemNaTela(t.token, p.burgerItem))!.desfazer!.eventoId;
    const rs = await Promise.allSettled([desfazerToque(db, t.token, { eventoId: ev }), desfazerToque(db, t.token, { eventoId: ev }), desfazerToque(db, t.token, { eventoId: ev })]);
    expect(rs.every((r) => r.status === "fulfilled")).toBe(true);
    expect((await eventos(p.burgerItem)).map((e) => e.situacao)).toEqual(["preparo", "desfeito"]);
    // Desfazer contra um toque de outro tablet ao mesmo tempo: ou desfaz antes, ou é recusado; nunca os dois.
    await tocarItens(db, t.token, { ticketItemIds: [p.burgerItem], para: "pronto" });
    const pronto = (await itemNaTela(t.token, p.burgerItem))!.desfazer!.eventoId;
    const [d] = await Promise.allSettled([desfazerToque(db, t.token, { eventoId: pronto }), enviarPeloElevador(db, elevador.token, { pedidoId: p.pedidoId })]);
    const sits = (await eventos(p.burgerItem)).map((e) => e.situacao);
    if (d.status === "fulfilled") expect(sits.slice(2)).toEqual(["pronto", "desfeito"]);
    else expect(sits.slice(2)).toEqual(["pronto", "enviado"]);
    // Dois Enviar do mesmo pedido ao mesmo tempo.
    const q = await enviarPedido();
    await tocarItens(db, t.token, { ticketItemIds: [q.burgerItem], para: "pronto" });
    const envios = await Promise.all([enviarPeloElevador(db, elevador.token, { pedidoId: q.pedidoId }), enviarPeloElevador(db, elevador.token, { pedidoId: q.pedidoId })]);
    expect(envios.flatMap((e) => e.enviados)).toEqual([q.burgerItem]);
    expect((await eventos(q.burgerItem)).map((e) => e.situacao)).toEqual(["pronto", "enviado"]);
  });

  it("tablet de outra unidade não vê nem toca os pedidos desta", async () => {
    const p = await enviarPedido();
    const empresa = await db.selectFrom("empresa").select("id").executeTakeFirstOrThrow();
    const outra = (await db.insertInto("unidade").values({ empresa_id: empresa.id, nome: `Outra ${sufixo}` }).returning("id").executeTakeFirstOrThrow()).id;
    const token = `token-outra-${sufixo}-${randomUUID()}`;
    await db.insertInto("estacao").values({ unidade_id: outra, nome: nome("Tablet B"), token_hash: hashToken(token), criada_por: gerente.usuarioId }).execute();
    const f = await filaDaTela(db, token);
    expect(f.cartoes.some((c) => c.pedidoId === p.pedidoId)).toBe(false);
    expect((await erroDe(tocarItens(db, token, { ticketItemIds: [p.burgerItem], para: "fila" }))).codigo).toBe("nao_autenticado");
    // Com uma cozinheira da unidade B ativa no tablet B: o toque, o desfazer e o enviar não acham nada da A.
    const adm = await atorDoCargo(db, "administrador");
    const login = `e14.coz.${sufixo}`;
    const pessoa = await criarUsuario(db, adm, { cpf: cpfFicticio(), nome: `Pessoa ${login}`, login, senha: "senha-de-teste-123", cargo: "cozinheira", unidadeId: adm.unidadeId });
    // O administrador só cadastra na unidade dele: o cargo na unidade B entra direto no banco.
    await sql`INSERT INTO usuario_perfil (usuario_id, perfil_codigo, unidade_id, criado_por) VALUES (${pessoa.id}, 'cozinheira', ${outra}, ${adm.usuarioId})`.execute(db);
    await definirCodigo(db, adm, pessoa.id, { codigo: "4826" });
    await entrarNaEstacao(db, token, { usuarioId: pessoa.id, codigo: "4826" });
    expect((await erroDe(tocarItens(db, token, { ticketItemIds: [p.burgerItem], para: "fila" }))).codigo).toBe("nao_encontrado");
    const t = await tablet("tipos", [chapa]);
    await tocarItens(db, t.token, { ticketItemIds: [p.burgerItem], para: "pronto" });
    const ev = (await itemNaTela(t.token, p.burgerItem))!.desfazer!.eventoId;
    expect((await erroDe(desfazerToque(db, token, { eventoId: ev }))).codigo).toBe("nao_encontrado");
    await sql`INSERT INTO estacao_tela (estacao_id, tela, tipos, por) SELECT id, 'elevador', '{}', ${gerente.usuarioId} FROM estacao WHERE token_hash = ${hashToken(token)}`.execute(db);
    expect((await erroDe(enviarPeloElevador(db, token, { pedidoId: p.pedidoId }))).codigo).toBe("nao_encontrado");
    expect((await eventos(p.burgerItem)).map((e) => e.situacao)).toEqual(["pronto"]);
  });

  // O limite de tempo maior é só da montagem (125 mil linhas): a regra medida é quantas linhas a consulta lê, não o tempo. Com a
  // máquina do CI carregada, a montagem passou dos 20 s padrão duas vezes (PR 623 e PR 769, 30/12/2026: 20 s no CI, 0,9 s aqui).
  it("histórico grande (100 mil toques em 25 mil itens antigos): a fila lê só o último toque de cada item, não o histórico", { timeout: 60_000 }, async () => {
    const p = await enviarPedido();
    const t = await tablet("tudo");
    // Meses de uso: 25 mil itens antigos (fora da janela de 12 h), 4 toques cada, gravados direto, sem os gatilhos (o teste
    // monta o passado; nada aqui é a regra medida). session_replication_role = replica só dentro desta transação: desliga
    // os gatilhos que só deixam gravar ticket no envio E as conferências das chaves estrangeiras, que custavam uma consulta
    // por linha (300 mil para os 100 mil toques). Medido em 26/12/2026 (máquina folgada): a montagem caiu de 2,4 s para
    // 0,6 s e o teste inteiro de 2,8 s para 1,0 s; no CI do PR 623, com a máquina carregada, a montagem antiga passou dos
    // 20 s do limite. As linhas apontam só para o que existe (o ticket, o item, a cozinheira e o tablet deste teste).
    const tipoVelho = (await salvarTipoDeProducao(db, gerente, { nome: nome("Tipo antigo"), area: "cozinha" })).id;
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const tk = (
        await sql<{ id: number }>`INSERT INTO producao_ticket (rodada_id, tipo_producao_id, criado_em)
          SELECT rodada_id, ${tipoVelho}, now() - interval '13 hours' FROM producao_ticket WHERE id = ${p.tickets[0]!.ticketId} RETURNING id`.execute(trx)
      ).rows[0]!.id;
      await sql`INSERT INTO producao_ticket_item (ticket_id, pedido_item_id, produto_id, quantidade, descricao)
        SELECT ${tk}, pedido_item_id, produto_id, quantidade, descricao FROM producao_ticket_item, generate_series(1, 25000) WHERE id = ${p.cafeItem}`.execute(trx);
      await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, por, estacao_id, em)
        SELECT i.id, 'fila', ${coz}, ${t.id}, now() - interval '13 hours' FROM producao_ticket_item i, generate_series(1, 4) WHERE i.ticket_id = ${tk}`.execute(trx);
    });
    await tocarItens(db, t.token, { ticketItemIds: [p.cafeItem], para: "fila" });
    await sql`ANALYZE producao_item_evento`.execute(db);
    await sql`ANALYZE producao_ticket_item`.execute(db);
    // Medida que não depende da carga da máquina: quantas linhas do histórico a consulta leu (só ela: contandoLeituras
    // desconta o que o tocarItens acima leu na mesma conexão e o PostgreSQL ainda não tinha passado adiante).
    const { lidas } = await contandoLeituras(db, ["producao_item_evento"], (trx) => filaDaTela(trx, t.token));
    expect(lidas.producao_item_evento!.seq).toBeLessThan(1000);
    expect(lidas.producao_item_evento!.idx).toBeLessThan(5000);
    expect((await itemNaTela(t.token, p.cafeItem))!.situacao).toBe("fila");
  });
});
