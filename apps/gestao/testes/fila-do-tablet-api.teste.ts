/**
 * O que o tablet da produção recebe a cada 2 segundos (GET /api/estacao/producao), contra PostgreSQL real: os cartões de
 * cada tela (Geral, Tudo, por tipo e Elevador) e, na Geral e na Tudo, o gargalo (a fila de cada tipo da cozinha). O gargalo
 * tem de ser o mesmo que a gestão calcula lendo a unidade inteira. Uma loja só deste teste; só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import {
  abrirPedido,
  cadastrarEstacao,
  enviarRodada,
  escolherTelaDaEstacao,
  lancarItem,
  revogarEstacao,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  semear,
  verFilaAgora,
  type Ator,
} from "@erp/dominio";
import type { FilaDaTela } from "@erp/dominio/producao";
import { abrirSempre, atorDoCargo } from "../../../packages/dominio/testes/apoio";
import { COOKIE_ESTACAO } from "../src/servidor/http";
import * as r from "../src/servidor/rotas";

const S = randomUUID().slice(0, 6);
let db: Banco;
let gerente: Ator;
let atendente: Ator;
let cozinheira: number;
let categoria: number;
let tipos: { chapa: number; fritura: number; cafe: number; parado: number };
let burger: number;
let batata: number;
let cafe: number;
let salada: number;
let tablet: { id: number; token: string };

const pedirFila = (token?: string) =>
  r.producaoDaEstacao(new Request("http://gestao.teste/api/estacao/producao", { headers: token ? { cookie: `${COOKIE_ESTACAO}=${encodeURIComponent(token)}` } : {} }));

async function verNaTela(tela: "geral" | "tudo" | "elevador" | "tipos", quais: number[] = []): Promise<FilaDaTela> {
  await escolherTelaDaEstacao(db, gerente, { estacaoId: tablet.id, tela, tipos: quais });
  const resposta = await pedirFila(tablet.token);
  expect(resposta.status).toBe(200);
  return (await resposta.json()) as FilaDaTela;
}

/** Os cartões em uma linha por item: "pedido | tipo | quantidade x descrição | situação". */
const emLinhas = (f: FilaDaTela) =>
  f.cartoes.flatMap((c) => c.itens.map((i) => `${c.rotulo} | ${c.tipoProducao} | ${i.quantidade} x ${i.descricao} | ${i.situacao}${i.cancelado ? " cancelado" : ""}`));

async function loja(nome: string): Promise<number> {
  const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`${nome} ${S}`} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  await sql`INSERT INTO horario_unidade (unidade_id, dia, aberta, abre, ultimo_pedido, fecha)
    SELECT ${u}, d, true, '00:00', '24:00', '24:00' FROM generate_series(1, 7) d
    ON CONFLICT (unidade_id, dia) DO UPDATE SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
  return u;
}

/** Um pedido enviado; devolve os itens do ticket pelo produto. */
async function enviar(quem: Ator, nome: string, itens: [produtoId: number, quantidade: number][]) {
  const { pedidoId } = await abrirPedido(db, quem, { tipo: "balcao", nome });
  let rodadaId = 0;
  for (const [produtoId, quantidade] of itens) rodadaId = (await lancarItem(db, quem, { pedidoId, produtoId, quantidade })).rodadaId;
  await enviarRodada(db, quem, { pedidoId, rodadaId });
  const linhas = await sql<{ id: number; produto_id: number; pedido_item_id: number }>`
    SELECT i.id::int AS id, i.produto_id, i.pedido_item_id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId}`.execute(db);
  return (produtoId: number) => linhas.rows.find((l) => l.produto_id === produtoId)!;
}

/** O toque como o tablet grava, com a hora escolhida (há quantos segundos). */
const tocar = (itemId: number, situacao: "fila" | "preparo" | "pronto", haSegundos: number, prazoS: number | null = null) =>
  sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id, em)
    VALUES (${itemId}, ${situacao}, ${prazoS}, ${cozinheira}, ${tablet.id}, now() - make_interval(secs => ${haSegundos}))`.execute(db);

const cancelar = (pedidoItemId: number, quantidade: number) =>
  sql`INSERT INTO pedido_item_cancelamento (pedido_item_id, quantidade, material_serve, motivo, chave, por)
    VALUES (${pedidoItemId}, ${quantidade}, false, 'teste da fila', ${randomUUID()}, ${gerente.usuarioId})`.execute(db);

beforeAll(async () => {
  db = criarBanco(urlDoBancoDeTeste(), 5);
  r.usarBanco(() => db);
  await semear(db);
  await abrirSempre(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  cozinheira = (await atorDoCargo(db, "cozinheira")).usuarioId;
  const daqui = await loja("Loja fila");
  const outra = { ...atendente, unidadeId: await loja("Outra loja fila") };
  gerente = { ...gerente, unidadeId: daqui };
  atendente = { ...atendente, unidadeId: daqui };
  categoria = (await salvarCategoria(db, gerente, { nome: `Fila ${S}` })).id;
  const tipo = async (nome: string, area: "cozinha" | "cafeteria", capacidade: number) => (await salvarTipoDeProducao(db, gerente, { nome: `${nome} ${S}`, area, capacidade })).id;
  tipos = { chapa: await tipo("Chapa", "cozinha", 2), fritura: await tipo("Fritura", "cozinha", 1), cafe: await tipo("Cafés", "cafeteria", 1), parado: await tipo("Saladas", "cozinha", 1) };
  const produto = async (nome: string, tipoProducaoId: number, tempoPreparoMin: number) =>
    (await salvarProduto(db, gerente, { nome: `${nome} ${S}`, categoriaId: categoria, precoCentavos: 1000, tipoProducaoId, tempoPreparoMin })).id;
  burger = await produto("Burger", tipos.chapa, 10);
  batata = await produto("Batata", tipos.fritura, 6);
  cafe = await produto("Café", tipos.cafe, 3);
  salada = await produto("Salada", tipos.parado, 5);
  tablet = await cadastrarEstacao(db, gerente, { nome: `Tablet fila ${S}` });

  await enviar(atendente, "Um", [[burger, 3], [cafe, 2]]);
  // Em preparo há 1 hora com prazo de 10 minutos: atrasado conta 1 minuto por unidade, sem depender do relógio.
  await tocar((await enviar(atendente, "Dois", [[burger, 2]]))(burger).id, "preparo", 3600, 600);
  // Pronto da cozinha: fora do gargalo, mas na tela Geral (espera o elevador).
  await tocar((await enviar(atendente, "Tres", [[batata, 1]]))(batata).id, "pronto", 3600);
  // Metade tirada do pedido: conta só o que ainda vale.
  const quatro = (await enviar(atendente, "Quatro", [[batata, 2]]))(batata);
  await tocar(quatro.id, "fila", 10);
  await cancelar(quatro.pedido_item_id, 1);
  // Tirado inteiro: não conta nem aparece.
  await cancelar((await enviar(atendente, "Cinco", [[burger, 1]]))(burger).pedido_item_id, 1);
  // Tipo desativado com item ainda na fila: continua contando.
  await enviar(atendente, "Seis", [[salada, 1]]);
  await salvarTipoDeProducao(db, gerente, { id: tipos.parado, ativo: false });
  // Outra loja: nada dela entra aqui.
  await enviar(outra, "De fora", [[burger, 9], [cafe, 9]]);
});
afterAll(() => db.destroy());

const daCozinha = () => [
  `Balcão: Um | Chapa ${S} | 3 x Burger ${S} | novo`,
  `Balcão: Dois | Chapa ${S} | 2 x Burger ${S} | preparo`,
  `Balcão: Tres | Fritura ${S} | 1 x Batata ${S} | pronto`,
  `Balcão: Quatro | Fritura ${S} | 1 x Batata ${S} | fila`,
  `Balcão: Seis | Saladas ${S} | 1 x Salada ${S} | novo`,
];
const daCafeteria = () => [`Balcão: Um | Cafés ${S} | 2 x Café ${S} | novo`];

/** O gargalo dos tipos deste teste (a semente tem outros, sem fila nesta loja). */
const gargaloEsperado = () => [
  { tipoId: tipos.chapa, nome: `Chapa ${S}`, esperaS: (3 * 600 + 2 * 60) / 2, pedidos: 2, capacidade: 2 },
  { tipoId: tipos.fritura, nome: `Fritura ${S}`, esperaS: 360, pedidos: 1, capacidade: 1 },
  { tipoId: tipos.parado, nome: `Saladas ${S}`, esperaS: 300, pedidos: 1, capacidade: 1 },
];
const porTipo = <T extends { tipoId: number }>(l: T[]) => [...l].sort((a, b) => a.tipoId - b.tipoId);

/** A mesma conta feita à parte, lendo a unidade inteira (a fila de agora da gestão). */
const gargaloDaUnidadeInteira = async () =>
  (await verFilaAgora(db, gerente)).tipos.filter((t) => t.area === "cozinha").map(({ tipoId, nome, esperaS, pedidos, capacidade }) => ({ tipoId, nome, esperaS, pedidos, capacidade }));

describe("a fila do tablet da produção", () => {
  it.each(["geral", "tudo"] as const)("tela %s: os cartões da tela e o gargalo da cozinha, igual ao da unidade inteira", async (tela) => {
    const f = await verNaTela(tela);
    expect(Object.keys(f)).toEqual(["agora", "tela", "tipos", "cartoes", "gargalo"]);
    expect(f.tela).toBe(tela);
    expect(f.tipos).toEqual([]);
    expect(emLinhas(f).sort()).toEqual([...daCozinha(), ...(tela === "tudo" ? daCafeteria() : [])].sort());
    const meus = f.gargalo!.filter((t) => (Object.values(tipos) as number[]).includes(t.tipoId));
    expect(porTipo(meus)).toEqual(gargaloEsperado());
    // Inclusive os tipos sem fila e a ordem da lista.
    expect(f.gargalo).toEqual(await gargaloDaUnidadeInteira());
    expect(f.gargalo!.length).toBeGreaterThan(meus.length);
  });

  it("telas por tipo e Elevador: só os cartões delas, sem gargalo", async () => {
    const chapa = await verNaTela("tipos", [tipos.chapa]);
    expect(Object.keys(chapa)).toEqual(["agora", "tela", "tipos", "cartoes"]);
    expect(chapa.tipos).toEqual([{ id: tipos.chapa, nome: `Chapa ${S}` }]);
    expect(emLinhas(chapa).sort()).toEqual(daCozinha().filter((l) => l.includes("Chapa")).sort());
    const doCafe = await verNaTela("tipos", [tipos.cafe]);
    expect(Object.keys(doCafe)).toEqual(["agora", "tela", "tipos", "cartoes"]);
    expect(emLinhas(doCafe)).toEqual(daCafeteria());
    const elevador = await verNaTela("elevador");
    expect(Object.keys(elevador)).toEqual(["agora", "tela", "tipos", "cartoes"]);
    expect(emLinhas(elevador).sort()).toEqual(daCozinha().sort());
  });

  it("em preparo dentro do prazo: o gargalo desconta o tempo que já passou, com o relógio do banco", async () => {
    const item = (await enviar(atendente, "Sete", [[batata, 1]]))(batata);
    await tocar(item.id, "preparo", 120, 360);
    const espera = (l: { tipoId: number; esperaS: number }[]) => l.find((t) => t.tipoId === tipos.fritura)!.esperaS;
    // A conta da gestão antes e depois cerca a do tablet: o tempo só passa para um lado.
    const antes = espera(await gargaloDaUnidadeInteira());
    const noTablet = espera((await verNaTela("geral")).gargalo!);
    const depois = espera(await gargaloDaUnidadeInteira());
    expect(antes).toBeLessThanOrEqual(360 + 240);
    expect(noTablet).toBeLessThanOrEqual(antes);
    expect(noTablet).toBeGreaterThanOrEqual(depois);
    await tocar(item.id, "pronto", 0);
  });

  it("a fila é lida uma vez só em cada atualização, em qualquer tela", async () => {
    let leituras = 0;
    const contando = db.withPlugin({
      transformQuery: (a) => {
        // A consulta da fila é a que parte dos itens dos tickets.
        if (JSON.stringify(a.node).includes("FROM producao_ticket_item i")) leituras++;
        return a.node;
      },
      transformResult: async (a) => a.result,
    });
    r.usarBanco(() => contando);
    try {
      for (const [tela, quais] of [["geral", []], ["tudo", []], ["tipos", [tipos.chapa]], ["elevador", []]] as const) {
        leituras = 0;
        await verNaTela(tela, [...quais]);
        expect(leituras, tela).toBe(1);
      }
    } finally {
      r.usarBanco(() => db);
    }
  });

  it("aparelho desconhecido, sem cadastro ou desligado: recusado, sem fila nenhuma", async () => {
    const desligado = await cadastrarEstacao(db, gerente, { nome: `Tablet desligado ${S}` });
    expect((await pedirFila(desligado.token)).status).toBe(200);
    await revogarEstacao(db, gerente, desligado.id);
    for (const token of [undefined, "token-que-nao-existe", desligado.token]) {
      const resposta = await pedirFila(token);
      expect(resposta.status).toBe(401);
      const corpo = await resposta.text();
      expect(corpo).toContain("Este aparelho não está cadastrado como estação.");
      expect(corpo).not.toContain("cartoes");
    }
  });
});
