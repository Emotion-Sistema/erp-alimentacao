/**
 * Comanda no aparelho do atendente (E13 parte 1; decisão 0034). Contra PostgreSQL real, só dados
 * fictícios. Critério da E13: pedido lançado no aparelho chega ao servidor uma única vez.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  cancelarItemEnviado,
  conferirEstoque,
  definirTaxaDeServico,
  enviarRodada,
  ErroDeRegra,
  estoqueDoItem,
  lancarItem,
  listarPedidosAbertos,
  marcarAcabou,
  marcarVoltou,
  mesasOcupadas,
  mudarItem,
  pedidoDaMesa,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tirarItem,
  verPedido,
  verTaxaDeServico,
  criarUsuario,
  cpfFicticio,
  SENHA_DE_TESTE,
  type Ator,
} from "../src/index";
import { erroDe } from "./ajudas";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let supervisor: Ator;
let cozinheira: Ator;
let dono: Ator;
let cat: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  cozinheira = await atorDoCargo(db, "cozinheira");
  dono = await atorDoCargo(db, "dono");
  cat = (await salvarCategoria(db, gerente, { nome: `Comanda ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa C ${sufixo}`, area: "cozinha" })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // A taxa volta a 0 para não mudar os outros testes que abrem mesa.
  await definirTaxaDeServico(db, dono, { porcento: 0 });
  await db.destroy();
});

const ingrediente = async (base: string) => (await salvarIngrediente(db, gerente, { nome: nome(base), unidadeBase: "g", area: "cozinha" })).id;
const entrada = (ingredienteId: number, quantidade: string) =>
  registrarEntrada(db, gerente, { itens: [{ ingredienteId, quantidade, local: "em_uso", valorCentavos: 1000 }] });
const produto = async (preco: number, extra: Record<string, unknown> = {}) =>
  salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: cat, precoCentavos: preco, tipoProducaoId: chapa, tempoPreparoMin: 10, ...extra });
const total = async (ingredienteId: number) => (await estoqueDoItem(db, gerente, { ingredienteId })).total;
const balcao = async (ator: Ator = atendente) => (await abrirPedido(db, ator, { tipo: "balcao" })).pedidoId;
/** Produto com ficha de 100 g de um ingrediente com `estoque` g. */
async function pratoComEstoque(preco: number, estoque: string) {
  const ing = await ingrediente("Carne");
  await entrada(ing, estoque);
  const p = await produto(preco);
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: p.id, receita: { rende: "1", itens: [{ ingredienteId: ing, quantidade: "100" }] } });
  return { ing, id: p.id };
}
/** Uma mesa livre do mapa (fecha o que estiver aberto nela antes, como o caixa faria). */
async function mesaLivre(codigo: string) {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = ${codigo} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
  return codigo;
}

describe("o aparelho repete, o servidor grava uma vez (critério da E13)", () => {
  it("abrir e lançar com a mesma chave, ao mesmo tempo e de novo: um pedido e um item", async () => {
    const prato = await produto(1500);
    const chaveAbrir = `abrir-${randomUUID()}`;
    const abertos = await Promise.all([1, 2, 3].map(() => abrirPedido(db, atendente, { chave: chaveAbrir, tipo: "balcao" })));
    expect(new Set(abertos.map((a) => a.pedidoId)).size).toBe(1);
    const pedidoId = abertos[0]!.pedidoId;
    const chave = `item-${randomUUID()}`;
    const lancados = await Promise.all([1, 2, 3, 4].map(() => lancarItem(db, atendente, { chave, pedidoId, produtoId: prato.id, quantidade: 2 })));
    expect(new Set(lancados.map((l) => l.itemId)).size).toBe(1);
    expect(lancados.filter((l) => !l.repetido)).toHaveLength(1);
    const c = await verPedido(db, atendente, pedidoId);
    expect(c.rodadas).toHaveLength(1);
    expect(c.rodadas[0]!.itens.map((i) => i.quantidade)).toEqual([2]);
    expect(c.contas).toMatchObject({ itens: 3000, total: 3000, quantidade: 2 });
  });

  it("mudar a quantidade é absoluto: repetir não soma; observação some com nulo; enviado não muda", async () => {
    const prato = await produto(1000);
    const pedidoId = await balcao();
    const { itemId, rodadaId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato.id, quantidade: 1 });
    await Promise.all([1, 2, 3].map(() => mudarItem(db, atendente, { pedidoId, itemId, quantidade: 3 })));
    expect(await mudarItem(db, atendente, { pedidoId, itemId, observacao: "Sem sal" })).toEqual({ itemId, quantidade: 3, observacao: "Sem sal" });
    expect((await mudarItem(db, atendente, { pedidoId, itemId, observacao: null })).observacao).toBeNull();
    expect((await erroDe(mudarItem(db, atendente, { pedidoId, itemId }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(mudarItem(db, atendente, { pedidoId, itemId, quantidade: 0 }))).codigo).toBe("dados_invalidos");
    // Quem não lança pedido não muda nada.
    expect((await erroDe(mudarItem(db, cozinheira, { pedidoId, itemId, quantidade: 5 }))).codigo).toBe("sem_permissao");
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    expect((await erroDe(mudarItem(db, atendente, { pedidoId, itemId, quantidade: 1 }))).codigo).toBe("conflito");
    const r = await sql<{ quantidade: number; total_centavos: number }>`SELECT quantidade, total_centavos FROM pedido_item WHERE id = ${itemId}`.execute(db);
    expect(r.rows[0]).toEqual({ quantidade: 3, total_centavos: 3000 });
  });

  it("item tirado não muda mais", async () => {
    const prato = await produto(1000);
    const pedidoId = await balcao();
    const { itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: prato.id, quantidade: 1 });
    await tirarItem(db, atendente, { pedidoId, itemId });
    expect((await erroDe(mudarItem(db, atendente, { pedidoId, itemId, quantidade: 2 }))).codigo).toBe("conflito");
  });
});

describe("enviar por partes", () => {
  it("vai só o escolhido; o resto passa igual para a rodada seguinte e vai depois; reenvio não repete", async () => {
    const a = await pratoComEstoque(2000, "1000");
    const b = await pratoComEstoque(1500, "1000");
    const pedidoId = await balcao();
    const ia = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    const ib = await lancarItem(db, supervisor, { pedidoId, produtoId: b.id, quantidade: 2, observacao: "Depois da bebida", cliente: "Ana" });
    const envio = { pedidoId, rodadaId: ia.rodadaId, itens: [ia.itemId] };
    const r = await enviarRodada(db, atendente, envio);
    expect(r.totalCentavos).toBe(2000);
    expect(r.tickets.flatMap((t) => t.itens.map((i) => i.pedidoItemId))).toEqual([ia.itemId]);
    expect([await total(a.ing), await total(b.ing)]).toEqual(["900", "1000"]);
    // Reenvio (internet caiu): mesmo resultado, nenhuma rodada nova.
    expect((await enviarRodada(db, atendente, envio)).repetido).toBe(true);
    const c = await verPedido(db, atendente, pedidoId);
    expect(c.rodadas.map((x) => x.estado)).toEqual(["enviada", "aberta"]);
    const copia = c.rodadas[1]!.itens;
    expect(copia).toHaveLength(1);
    expect(copia[0]).toMatchObject({ produtoId: b.id, quantidade: 2, observacao: "Depois da bebida", cliente: "Ana", lancadoPor: expect.any(String) });
    const orig = await sql<{ veio_de: number; lancado_por: number; lancado_em_igual: boolean }>`
      SELECT n.veio_de, n.lancado_por, n.lancado_em = o.lancado_em AS lancado_em_igual FROM pedido_item n JOIN pedido_item o ON o.id = n.veio_de WHERE n.id = ${copia[0]!.id}`.execute(db);
    expect(orig.rows[0]).toEqual({ veio_de: ib.itemId, lancado_por: supervisor.usuarioId, lancado_em_igual: true });
    // A cópia vai depois, normalmente.
    const r2 = await enviarRodada(db, atendente, { pedidoId, rodadaId: c.rodadas[1]!.id });
    expect(r2.totalCentavos).toBe(3000);
    expect(await total(b.ing)).toBe("800");
    expect((await verPedido(db, atendente, pedidoId)).contas.itens).toBe(5000);
  });

  it("item escolhido que não está na rodada, repetido ou vazio: recusa e nada muda", async () => {
    const a = await produto(1000);
    const pedidoId = await balcao();
    const ia = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    const ib = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    await tirarItem(db, atendente, { pedidoId, itemId: ib.itemId });
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId: ia.rodadaId, itens: [ib.itemId] }))).codigo).toBe("conflito");
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId: ia.rodadaId, itens: [ia.itemId, ia.itemId] }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId: ia.rodadaId, itens: [] }))).codigo).toBe("dados_invalidos");
    const c = await verPedido(db, atendente, pedidoId);
    expect(c.rodadas.map((x) => [x.estado, x.itens.map((i) => i.id)])).toEqual([["aberta", [ia.itemId]]]);
  });

  it("falta saldo para o escolhido: não envia e os outros continuam na mesma rodada", async () => {
    const a = await pratoComEstoque(2000, "50");
    const b = await produto(1000);
    const pedidoId = await balcao();
    const ia = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    const ib = await lancarItem(db, atendente, { pedidoId, produtoId: b.id, quantidade: 1 });
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId: ia.rodadaId, itens: [ia.itemId] }))).message).toMatch(/Não dá para enviar/);
    const c = await verPedido(db, atendente, pedidoId);
    expect(c.rodadas.map((x) => [x.estado, x.itens.map((i) => i.id).sort()])).toEqual([["aberta", [ia.itemId, ib.itemId].sort()]]);
    expect(await total(a.ing)).toBe("50");
  });
});

describe("dois aparelhos na mesma comanda (revisão da parte 1)", () => {
  it("envios de partes diferentes ao mesmo tempo: um envia, o outro ouve que a comanda mudou; nada se perde", async () => {
    const a = await pratoComEstoque(1000, "1000");
    const b = await pratoComEstoque(1000, "1000");
    const pedidoId = await balcao();
    const ia = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    const ib = await lancarItem(db, atendente, { pedidoId, produtoId: b.id, quantidade: 1 });
    const res = await Promise.allSettled([
      enviarRodada(db, atendente, { pedidoId, rodadaId: ia.rodadaId, itens: [ia.itemId] }),
      enviarRodada(db, supervisor, { pedidoId, rodadaId: ia.rodadaId, itens: [ib.itemId] }),
    ]);
    const certo = res.filter((x) => x.status === "fulfilled");
    const errado = res.filter((x): x is PromiseRejectedResult => x.status === "rejected");
    expect(certo).toHaveLength(1);
    expect(errado).toHaveLength(1);
    expect(errado[0]!.reason).toBeInstanceOf(ErroDeRegra);
    expect((errado[0]!.reason as ErroDeRegra).codigo).toBe("conflito");
    expect((errado[0]!.reason as ErroDeRegra).message).toMatch(/comanda mudou/);
    // O que ficou para depois está na rodada aberta, inteiro; baixou só o que foi.
    const c = await verPedido(db, atendente, pedidoId);
    expect(c.rodadas.map((x) => [x.estado, x.itens.length])).toEqual([["enviada", 1], ["aberta", 1]]);
    expect([await total(a.ing), await total(b.ing)].sort()).toEqual(["1000", "900"]);
    // A tela antiga mandando "tudo" o que via também ouve que mudou (não "enviado").
    expect((await erroDe(enviarRodada(db, atendente, { pedidoId, rodadaId: ia.rodadaId, itens: [ia.itemId, ib.itemId] }))).message).toMatch(/comanda mudou/);
  });

  it("mexer pelo id antigo do item que ficou para depois mexe na cópia; tirar de novo não falha", async () => {
    const a = await produto(1000);
    const pedidoId = await balcao();
    const ia = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    const ib = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1, observacao: "Sem cebola" });
    await enviarRodada(db, atendente, { pedidoId, rodadaId: ia.rodadaId, itens: [ia.itemId] });
    const copia = (await verPedido(db, atendente, pedidoId)).rodadas[1]!.itens[0]!;
    expect(await mudarItem(db, atendente, { pedidoId, itemId: ib.itemId, quantidade: 4 })).toEqual({ itemId: copia.id, quantidade: 4, observacao: "Sem cebola" });
    expect(await tirarItem(db, atendente, { pedidoId, itemId: ib.itemId })).toEqual({ itemId: copia.id });
    expect(await tirarItem(db, atendente, { pedidoId, itemId: ib.itemId })).toEqual({ itemId: copia.id });
    // Item tirado antes de a rodada ir: repetir o "tirar" continua dando certo (não diz "foi para a produção").
    const ic = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    const id2 = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 2 });
    await tirarItem(db, atendente, { pedidoId, itemId: ic.itemId });
    await enviarRodada(db, atendente, { pedidoId, rodadaId: id2.rodadaId, itens: [id2.itemId] });
    expect(await tirarItem(db, atendente, { pedidoId, itemId: ic.itemId })).toEqual({ itemId: ic.itemId });
    expect((await erroDe(mudarItem(db, atendente, { pedidoId, itemId: ic.itemId, quantidade: 2 }))).message).toMatch(/já foi tirado/);
  });

  it("aumentar a quantidade passa pela conferência de venda; diminuir não", async () => {
    const a = await produto(1000);
    const pedidoId = await balcao();
    const { itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 3 });
    await marcarAcabou(db, cozinheira, { produtoId: a.id });
    expect((await erroDe(mudarItem(db, atendente, { pedidoId, itemId, quantidade: 9 }))).codigo).toBe("conflito");
    expect((await mudarItem(db, atendente, { pedidoId, itemId, quantidade: 1 })).quantidade).toBe(1);
    expect((await mudarItem(db, atendente, { pedidoId, itemId, observacao: "Pouco sal" })).observacao).toBe("Pouco sal");
    await marcarVoltou(db, cozinheira, { produtoId: a.id });
    expect((await mudarItem(db, atendente, { pedidoId, itemId, quantidade: 2 })).quantidade).toBe(2);
  });

  it("dois toques em \"+\" de aparelhos diferentes: o segundo é avisado; o mesmo toque repetido não", async () => {
    const a = await produto(1000);
    const pedidoId = await balcao();
    const { itemId } = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    expect((await mudarItem(db, atendente, { pedidoId, itemId, quantidade: 2, de: 1 })).quantidade).toBe(2);
    // Repetição do mesmo toque (internet caiu): já está em 2, dá certo.
    expect((await mudarItem(db, atendente, { pedidoId, itemId, quantidade: 2, de: 1 })).quantidade).toBe(2);
    // Outro aparelho que também via 1 e quer 2: o item já é 2, mas ele quer o mesmo valor; cai na repetição.
    // Outro que via 1 e quer 3 (duas vezes "+" lá): recusa, para conferir.
    expect((await erroDe(mudarItem(db, supervisor, { pedidoId, itemId, quantidade: 3, de: 1 }))).message).toMatch(/Outro aparelho/);
    expect((await mudarItem(db, supervisor, { pedidoId, itemId, quantidade: 3, de: 2 })).quantidade).toBe(3);
    // "–" no último com a tela vendo 1, mas o item já é 3: recusa (não some com o que o cliente pediu).
    expect((await erroDe(tirarItem(db, atendente, { pedidoId, itemId, de: 1 }))).message).toMatch(/Outro aparelho/);
    expect(await tirarItem(db, atendente, { pedidoId, itemId, de: 3 })).toEqual({ itemId });
    // Repetir o mesmo "–" (internet caiu) continua dando certo.
    expect(await tirarItem(db, atendente, { pedidoId, itemId, de: 3 })).toEqual({ itemId });
  });

  it("a lista e o mapa descontam o que foi cancelado depois de enviado", async () => {
    // Um atendente só deste teste: a lista mostra os 300 abertos mais antigos da unidade que ele vê (os que abriu ou em que
    // lançou), e a suíte inteira deixa mais de 300 balcões abertos do atendente da semente (dependendo da ordem dos arquivos,
    // o pedido deste teste ficava de fora e a linha vinha vazia). Com um atendente novo, só os pedidos dele entram na lista.
    const login = `atendente.lista.${sufixo}`;
    await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: "Atendente da Lista", login, senha: SENHA_DE_TESTE, cargo: "atendente", unidadeId: gerente.unidadeId });
    const meu = await atorDoCargo(db, "atendente", login);
    const a = await produto(1000);
    const pedidoId = await balcao(meu);
    const { itemId, rodadaId } = await lancarItem(db, meu, { pedidoId, produtoId: a.id, quantidade: 3 });
    await enviarRodada(db, meu, { pedidoId, rodadaId });
    await cancelarItemEnviado(db, meu, { pedidoId, pedidoItemId: itemId, quantidade: 2, materialServe: true, motivoTipo: "outro", motivo: "Lançado a mais", chave: `c-${randomUUID()}` });
    const linha = (await listarPedidosAbertos(db, meu)).find((x) => x.id === pedidoId);
    expect(linha).toMatchObject({ enviados: 1, enviadoCentavos: 1000 });
    expect((await verPedido(db, meu, pedidoId)).contas.itens).toBe(1000);
  });
});

describe("ver a comanda, a lista e as mesas", () => {
  it("a comanda mostra o enviado pelo preço aplicado, o aberto pela estimativa e o que impede o envio", async () => {
    const a = await produto(1200);
    const b = await produto(800);
    const pedidoId = await balcao();
    const ia = await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 2 });
    await enviarRodada(db, atendente, { pedidoId, rodadaId: ia.rodadaId });
    // O preço muda depois do envio: o enviado continua pelo aplicado; o aberto usa o de agora.
    await salvarProduto(db, gerente, { id: a.id, nome: a.nome, categoriaId: cat, precoCentavos: 9999, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    await lancarItem(db, atendente, { pedidoId, produtoId: b.id, quantidade: 1 });
    await marcarAcabou(db, cozinheira, { produtoId: b.id });
    const c = await verPedido(db, atendente, pedidoId);
    expect(c.rodadas[0]!.itens[0]).toMatchObject({ unitarioCentavos: 1200, totalCentavos: 2400, problema: null });
    expect(c.rodadas[1]!.itens[0]).toMatchObject({ unitarioCentavos: 800, totalCentavos: 800 });
    expect(c.rodadas[1]!.itens[0]!.problema).toMatch(/acabou/);
    expect(c.contas).toMatchObject({ itens: 3200, servico: 0, total: 3200 });
    await marcarVoltou(db, cozinheira, { produtoId: b.id });
  });

  it("fechado: o atendente não vê mais; o supervisor vê. Quem não lança nem vê todos é recusado", async () => {
    const a = await produto(1000);
    const pedidoId = await balcao();
    await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'fechado', ${gerente.usuarioId})`.execute(db);
    expect((await erroDe(verPedido(db, atendente, pedidoId))).codigo).toBe("nao_encontrado");
    expect((await verPedido(db, supervisor, pedidoId)).fechado).toBe(true);
    expect((await erroDe(verPedido(db, cozinheira, pedidoId))).codigo).toBe("sem_permissao");
    expect((await erroDe(verPedido(db, supervisor, "1 OR 1=1"))).codigo).toBe("nao_encontrado");
  });

  it("lista: o atendente vê os que abriu ou em que lançou; o supervisor vê todos", async () => {
    // Numa unidade só deste teste: a lista mostra os 300 abertos mais antigos da unidade, e a suíte inteira deixa mais de
    // 300 pedidos de balcão abertos na unidade dividida (dependendo da ordem dos arquivos, os deste teste ficavam de fora;
    // CI do PR 381, semente 1797968610044). Aberta o dia todo, com um turno de 24 h: roda a qualquer hora.
    const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja lista")} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO horario_unidade (unidade_id, dia, aberta, abre, ultimo_pedido, fecha)
      SELECT ${u}, d, true, '00:00', '24:00', '24:00' FROM generate_series(1, 7) d
      ON CONFLICT (unidade_id, dia) DO UPDATE SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
    await sql`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${u}, 'Dia todo', '00:00', '24:00')`.execute(db);
    const at: Ator = { ...atendente, unidadeId: u };
    const sup: Ator = { ...supervisor, unidadeId: u };
    const a = await produto(1000);
    const doSupervisor = await balcao(sup);
    const doAtendente = await balcao(at);
    const ajudou = await balcao(sup);
    await lancarItem(db, at, { pedidoId: ajudou, produtoId: a.id, quantidade: 3 });
    const meus = (await listarPedidosAbertos(db, at)).map((p) => p.id);
    expect(meus.sort((x, y) => x - y)).toEqual([doAtendente, ajudou].sort((x, y) => x - y));
    const todos = await listarPedidosAbertos(db, sup);
    expect(todos.map((p) => p.id).sort((x, y) => x - y)).toEqual([doSupervisor, doAtendente, ajudou].sort((x, y) => x - y));
    expect(todos.find((p) => p.id === ajudou)).toMatchObject({ enviados: 0, esperando: 3, enviadoCentavos: 0 });
    expect((await erroDe(listarPedidosAbertos(db, cozinheira))).codigo).toBe("sem_permissao");
  });

  it("mesas: abrir a mesma mesa duas vezes cai na mesma comanda; o mapa mostra a ocupada", async () => {
    const codigo = await mesaLivre("m7");
    const [x, y] = await Promise.all([abrirPedido(db, atendente, { tipo: "mesa", mesa: codigo }), abrirPedido(db, supervisor, { tipo: "mesa", mesa: codigo })]);
    expect(x.pedidoId).toBe(y.pedidoId);
    expect(await pedidoDaMesa(db, atendente, codigo)).toEqual({ pedidoId: x.pedidoId });
    expect((await mesasOcupadas(db, atendente)).find((m) => m.codigo === codigo)).toMatchObject({ pedidoId: x.pedidoId, enviados: 0, esperando: 0 });
    expect((await verPedido(db, atendente, x.pedidoId)).mesa).toMatchObject({ codigo, nome: expect.stringMatching(/Mesa/) });
    await mesaLivre(codigo);
    expect(await pedidoDaMesa(db, atendente, codigo)).toEqual({ pedidoId: null });
    expect((await erroDe(pedidoDaMesa(db, atendente, "../m1"))).codigo).toBe("dados_invalidos");
  });

  it("abrir: retirada pede o nome; mesa não leva nome", async () => {
    expect((await erroDe(abrirPedido(db, atendente, { tipo: "retirada" }))).message).toMatch(/nome/);
    expect((await erroDe(abrirPedido(db, atendente, { tipo: "mesa", mesa: "m1", nome: "Ana" }))).codigo).toBe("dados_invalidos");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "retirada", nome: "  João  " });
    expect((await verPedido(db, atendente, pedidoId)).nome).toBe("João");
  });
});

describe("taxa de serviço (decisão 0034)", () => {
  it("só os sócios ou o administrador mudam; vale para a mesa aberta depois; o pedido guarda a taxa de quando abriu", async () => {
    expect((await erroDe(definirTaxaDeServico(db, await atorDoCargo(db, "gerente"), { porcento: 10 }))).codigo).toBe("sem_permissao");
    expect((await erroDe(definirTaxaDeServico(db, dono, { porcento: 25 }))).codigo).toBe("dados_invalidos");
    const antes = await abrirPedido(db, atendente, { tipo: "mesa", mesa: await mesaLivre("m8") });
    await definirTaxaDeServico(db, dono, { porcento: 10 });
    expect(await verTaxaDeServico(db, atendente)).toEqual({ porcento: 10, podeMudar: false });
    const depois = await abrirPedido(db, atendente, { tipo: "mesa", mesa: await mesaLivre("m10") });
    const noBalcao = await balcao();
    const a = await produto(1999);
    for (const pedidoId of [antes.pedidoId, depois.pedidoId, noBalcao]) await lancarItem(db, atendente, { pedidoId, produtoId: a.id, quantidade: 1 });
    expect((await verPedido(db, atendente, antes.pedidoId)).contas).toMatchObject({ servico: 0, total: 1999 });
    // 10% de 19,99 = 2,00 (arredondado ao centavo).
    expect((await verPedido(db, atendente, depois.pedidoId)).contas).toMatchObject({ itens: 1999, servico: 200, total: 2199 });
    expect((await verPedido(db, atendente, noBalcao)).contas.servico).toBe(0);
    await definirTaxaDeServico(db, dono, { porcento: 0 });
    const reg = await sql<{ n: number }>`SELECT count(*)::int AS n FROM auditoria WHERE acao = 'configuracao.gerenciar' AND alvo_tipo = 'servico'`.execute(db);
    expect(reg.rows[0]!.n).toBeGreaterThanOrEqual(2);
    await mesaLivre("m8");
    await mesaLivre("m10");
  });
});
