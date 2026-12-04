/**
 * Comanda pela mesa com o QR Code (E13 parte 3; RC-20; decisão 0034). Contra PostgreSQL real, só
 * dados fictícios. Critérios: o celular só marca com a comanda aberta, só mexe no que é dele, trava
 * no Encerrei, nunca envia; o envio do atendente baixa uma vez; código ou sessão inválidos não gravam.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  chamarPelaMesa,
  conferirEstoque,
  cuidarDoCelular,
  encerrarPelaMesa,
  entrarNaMesa,
  enviarRodada,
  ErroDeRegra,
  estoqueDoItem,
  gerarQrDaMesa,
  lancarItem,
  lancarPelaMesa,
  limitarRequisicoes,
  marcarAcabou,
  mudarPelaMesa,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  tirarPelaMesa,
  verMesaPublica,
  verPedido,
  type Ator,
} from "../src/index";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let supervisor: Ator;
let cozinheira: Ator;
let cat: number;
let chapa: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
const chave = () => `qr-${randomUUID()}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  cozinheira = await atorDoCargo(db, "cozinheira");
  cat = (await salvarCategoria(db, gerente, { nome: `QR ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa QR ${sufixo}`, area: "cozinha" })).id;
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(() => db.destroy());

async function erroDe(p: Promise<unknown>): Promise<ErroDeRegra> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroDeRegra) return e;
    throw e;
  }
  throw new Error("era esperado um erro e a ação foi aceita");
}

const produto = async (preco: number) =>
  (await salvarProduto(db, gerente, { nome: nome("Prato"), categoriaId: cat, precoCentavos: preco, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;

async function pratoComEstoque(preco: number, estoque: string) {
  const ing = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gerente, { itens: [{ ingredienteId: ing, quantidade: estoque, local: "em_uso", valorCentavos: 1000 }] });
  const id = await produto(preco);
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: id, receita: { rende: "1", itens: [{ ingredienteId: ing, quantidade: "100" }] } });
  return { id, ing };
}

/** Mesa livre (fecha o que estiver aberto, como o caixa faria) com QR novo. */
async function mesaComQr(mesa: string) {
  await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
    SELECT p.id, 'fechado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = ${mesa} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
  return (await gerarQrDaMesa(db, supervisor, { mesa })).codigo;
}
const ctx = { ip: "127.0.0.1" };

describe("QR da mesa", () => {
  it("supervisor gera; atendente não; gerar de novo troca o código e derruba o antigo e seus celulares", async () => {
    expect((await erroDe(gerarQrDaMesa(db, atendente, { mesa: "m3" }))).codigo).toBe("sem_permissao");
    expect((await erroDe(gerarQrDaMesa(db, supervisor, { mesa: "m999" }))).codigo).toBe("nao_encontrado");
    const codigo = await mesaComQr("m3");
    expect(codigo).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const guardado = await sql<{ n: number }>`SELECT count(*)::int AS n FROM mesa_qr WHERE resumo = convert_to(${codigo}, 'UTF8')`.execute(db);
    expect(guardado.rows[0]!.n).toBe(0); // só o resumo fica no banco
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m3" });
    const { segredo } = await entrarNaMesa(db, codigo, {}, ctx);
    expect((await verMesaPublica(db, codigo, segredo)).eu).not.toBeNull();
    const novo = (await gerarQrDaMesa(db, supervisor, { mesa: "m3" })).codigo;
    expect((await erroDe(verMesaPublica(db, codigo, segredo))).codigo).toBe("nao_encontrado");
    expect((await verMesaPublica(db, novo, segredo)).eu).toBeNull();
    expect((await erroDe(lancarPelaMesa(db, novo, segredo, { chave: chave(), produtoId: await produto(100), quantidade: 1 }))).codigo).toBe("nao_autenticado");
    expect(pedidoId).toBeGreaterThan(0);
  });

  it("código errado, mesa sem comanda: nada é gravado e a página diz o que fazer", async () => {
    for (const c of ["", "abc", "x".repeat(32), null, 5]) expect((await erroDe(verMesaPublica(db, c, null))).codigo).toBe("nao_encontrado");
    const codigo = await mesaComQr("m5");
    const v = await verMesaPublica(db, codigo, null);
    expect(v).toMatchObject({ mesa: "Mesa 5", aberta: false, eu: null, naComanda: [] });
    expect(v.cardapio.length).toBeGreaterThan(0);
    expect((await erroDe(entrarNaMesa(db, codigo, {}, ctx))).message).toMatch(/Chame o atendente/);
    // Chamar funciona sem comanda (avisa o atendente).
    await chamarPelaMesa(db, codigo, null, { motivo: "outro" });
    const a = await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'mesa.chamado' ORDER BY id DESC LIMIT 1`.execute(db);
    expect(a.rows[0]!.texto).toMatch(/Mesa 5: um cliente chamou o atendente/);
  });
});

describe("cada celular é um cliente", () => {
  it("marca, muda e tira só o que é dele; toque repetido grava uma vez; a página não mostra funcionário", async () => {
    const codigo = await mesaComQr("m6");
    const prato = await produto(1500);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m6" });
    const ana = await entrarNaMesa(db, codigo, { nome: "Ana" }, ctx);
    const outro = await entrarNaMesa(db, codigo, {}, ctx);
    expect([ana.numero, outro.numero]).toEqual([1, 2]);
    const k = chave();
    const r = await Promise.all([1, 2, 3].map(() => lancarPelaMesa(db, codigo, ana.segredo, { chave: k, produtoId: prato, quantidade: 2 })));
    expect(new Set(r.map((x) => x.itemId)).size).toBe(1);
    const item = r[0]!.itemId;
    const g = await sql<{ origem: string; lancado_por: number | null; cliente: string }>`SELECT origem, lancado_por, cliente FROM pedido_item WHERE id = ${item}`.execute(db);
    expect(g.rows[0]).toEqual({ origem: "cliente", lancado_por: null, cliente: "Ana" });
    await lancarItem(db, atendente, { pedidoId, produtoId: prato, quantidade: 1 });
    // O outro celular não mexe no item da Ana (responde como se não existisse).
    expect((await erroDe(mudarPelaMesa(db, codigo, outro.segredo, { itemId: item, quantidade: 5 }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(tirarPelaMesa(db, codigo, outro.segredo, { itemId: item }))).codigo).toBe("nao_encontrado");
    expect((await mudarPelaMesa(db, codigo, ana.segredo, { itemId: item, quantidade: 3, observacao: "Sem cebola" })).quantidade).toBe(3);
    const vista = await verMesaPublica(db, codigo, outro.segredo);
    expect(vista.eu).toMatchObject({ rotulo: "Cliente 2", encerrou: false });
    expect(vista.naComanda.map((i) => [i.de, i.quantidade, i.meu])).toEqual([["Ana", 3, false], ["Atendente", 1, false]]);
    const json = JSON.stringify(vista);
    expect(json).not.toContain(atendente.nome);
    for (const proibido of ["custo", "ficha", "porcoes", "lancadoPor", "usuario"]) expect(json).not.toContain(proibido);
    // A comanda do atendente mostra o celular e de quem é o item.
    const c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes.map((x) => x.rotulo)).toEqual(["Ana", "Cliente 2"]);
    expect(c.rodadas[0]!.itens.find((i) => i.id === item)).toMatchObject({ origem: "cliente", lancadoPor: "Ana" });
    await tirarPelaMesa(db, codigo, ana.segredo, { itemId: item });
    expect(await tirarPelaMesa(db, codigo, ana.segredo, { itemId: item })).toEqual({ itemId: item });
  });

  it("Encerrei trava o celular e avisa; Voltar destrava; o envio do atendente baixa uma vez e libera para pedir mais", async () => {
    const codigo = await mesaComQr("m9");
    const prato = await pratoComEstoque(2000, "1000");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m9" });
    const cel = await entrarNaMesa(db, codigo, {}, ctx);
    const out = await entrarNaMesa(db, codigo, { nome: "Bia" }, ctx);
    expect((await erroDe(encerrarPelaMesa(db, codigo, cel.segredo))).codigo).toBe("dados_invalidos");
    const { itemId, rodadaId } = await lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: prato.id, quantidade: 1 });
    const dela = await lancarPelaMesa(db, codigo, out.segredo, { chave: chave(), produtoId: prato.id, quantidade: 2 });
    await Promise.all([encerrarPelaMesa(db, codigo, cel.segredo), encerrarPelaMesa(db, codigo, cel.segredo)]);
    const avisos = await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.cliente_encerrou' AND (dados->>'pedidoId')::int = ${pedidoId}`.execute(db);
    expect(avisos.rows[0]!.n).toBe(1);
    expect((await erroDe(lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: prato.id, quantidade: 1 }))).message).toMatch(/Encerrei/);
    expect((await erroDe(mudarPelaMesa(db, codigo, cel.segredo, { itemId, quantidade: 4 }))).message).toMatch(/Encerrei/);
    expect((await erroDe(tirarPelaMesa(db, codigo, cel.segredo, { itemId }))).message).toMatch(/Encerrei/);
    let c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes.map((x) => [x.rotulo, x.encerrou])).toEqual([["Cliente 1", true], ["Bia", false]]);
    // Voltar ao cardápio: destrava só este celular.
    const s1 = c.clientes[0]!.sessaoId;
    await cuidarDoCelular(db, atendente, "voltou", { pedidoId, sessaoId: s1 });
    expect((await mudarPelaMesa(db, codigo, cel.segredo, { itemId, quantidade: 2 })).quantidade).toBe(2);
    await encerrarPelaMesa(db, codigo, cel.segredo);
    // O atendente envia só o cliente conferido (por partes), duas vezes: uma baixa.
    const envio = { pedidoId, rodadaId, itens: [itemId] };
    await Promise.all([enviarRodada(db, atendente, envio), enviarRodada(db, atendente, envio)]);
    expect((await estoqueDoItem(db, gerente, { ingredienteId: prato.ing })).total).toBe("800");
    c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes.map((x) => x.encerrou)).toEqual([false, false]);
    // O item da Bia ficou para depois e continua sendo dela.
    const copia = c.rodadas[1]!.itens[0]!;
    expect(copia).toMatchObject({ sessaoId: c.clientes[1]!.sessaoId, quantidade: 2 });
    expect((await mudarPelaMesa(db, codigo, out.segredo, { itemId: copia.id, quantidade: 1 })).quantidade).toBe(1);
    expect(dela.itemId).not.toBe(copia.id);
    // Enviado: o celular não muda mais (recusado no servidor).
    expect((await erroDe(mudarPelaMesa(db, codigo, cel.segredo, { itemId, quantidade: 1 }))).message).toMatch(/já foi para a cozinha/);
    const v = await verMesaPublica(db, codigo, cel.segredo);
    expect(v.naCozinha).toMatchObject([{ quantidade: 2, de: "Você", meu: true, totalCentavos: 4000 }]);
    expect(v.meuTotalCentavos).toBe(4000);
    // Pode pedir mais (nova rodada).
    await lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: prato.id, quantidade: 1 });
  });

  it("item que acabou não entra; mesa fechada, celular tirado ou fora da mesa: recusado", async () => {
    const codigo = await mesaComQr("m3");
    const prato = await produto(900);
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m3" });
    const cel = await entrarNaMesa(db, codigo, {}, ctx);
    const out = await entrarNaMesa(db, codigo, {}, ctx);
    await marcarAcabou(db, cozinheira, { produtoId: prato });
    expect((await erroDe(lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: prato, quantidade: 1 }))).codigo).toBe("conflito");
    const outro = await produto(500);
    for (const ruim of [null, "", "y".repeat(32)]) expect((await erroDe(lancarPelaMesa(db, codigo, ruim, { chave: chave(), produtoId: outro, quantidade: 1 }))).codigo).toBe("nao_autenticado");
    // Atendente tira um celular da mesa.
    const c = await verPedido(db, atendente, pedidoId);
    await cuidarDoCelular(db, atendente, "removida", { pedidoId, sessaoId: c.clientes[1]!.sessaoId });
    expect((await erroDe(lancarPelaMesa(db, codigo, out.segredo, { chave: chave(), produtoId: outro, quantidade: 1 }))).codigo).toBe("nao_autenticado");
    expect((await verPedido(db, atendente, pedidoId)).clientes).toHaveLength(1);
    // Caixa fecha a mesa: o celular sai.
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${pedidoId}, 'fechado', ${gerente.usuarioId})`.execute(db);
    expect((await erroDe(lancarPelaMesa(db, codigo, cel.segredo, { chave: chave(), produtoId: outro, quantidade: 1 }))).codigo).toBe("nao_autenticado");
    expect((await verMesaPublica(db, codigo, cel.segredo)).aberta).toBe(false);
    // Quem não lança pedido não cuida de celular.
    expect((await erroDe(cuidarDoCelular(db, cozinheira, "voltou", { pedidoId, sessaoId: c.clientes[0]!.sessaoId }))).codigo).toBe("sem_permissao");
  });

  it("chamar o atendente: um aviso por motivo até ser atendido", async () => {
    const codigo = await mesaComQr("m5");
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "mesa", mesa: "m5" });
    const cel = await entrarNaMesa(db, codigo, { nome: "Caio" }, ctx);
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado'`.execute(db)).rows[0]!.n;
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "conta" });
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "conta" });
    let c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes[0]!.chamou).toBe("conta");
    await cuidarDoCelular(db, atendente, "atendido", { pedidoId, sessaoId: c.clientes[0]!.sessaoId });
    c = await verPedido(db, atendente, pedidoId);
    expect(c.clientes[0]!.chamou).toBeNull();
    await chamarPelaMesa(db, codigo, cel.segredo, { motivo: "conta" });
    const depois = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM aviso WHERE tipo = 'mesa.chamado'`.execute(db)).rows[0]!.n;
    expect(depois - antes).toBe(2);
    expect((await erroDe(chamarPelaMesa(db, codigo, cel.segredo, { motivo: "x" }))).codigo).toBe("dados_invalidos");
  });
});

describe("limite de requisições", () => {
  it("acima do máximo na janela do minuto: bloqueado", async () => {
    const k = `teste:${randomUUID()}`;
    await limitarRequisicoes(db, [{ chave: k, maximo: 2 }]);
    await limitarRequisicoes(db, [{ chave: k, maximo: 2 }]);
    expect((await erroDe(limitarRequisicoes(db, [{ chave: k, maximo: 2 }]))).codigo).toBe("bloqueado");
  });
});
