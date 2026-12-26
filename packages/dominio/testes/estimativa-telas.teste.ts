/**
 * E16 parte 2 (decisão 0037): o que as telas recebem da estimativa. Comanda do atendente (previsão de
 * cada envio, "se enviar agora", piora), página da mesa pelo QR (sem nomes nem dados internos), gargalo
 * no tablet da tela Geral e o relatório "Prometido x realizado". PostgreSQL real; cada teste numa
 * unidade própria (a fila de outra loja não interfere).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  ErroDeRegra,
  abrirPedido,
  acompanharEstimativas,
  cadastrarEstacao,
  enviarRodada,
  entrarNaMesa,
  escolherTelaDaEstacao,
  filaDaTelaComGargalo,
  gerarQrDaMesa,
  lancarItem,
  relatorioDosTempos,
  montarEstimativa,
  previsaoNaTela,
  salvarCategoria,
  salvarProduto,
  salvarTipoDeProducao,
  verMesaPublica,
  verPedido,
  type Ator,
} from "../src/index";
import { abrirSempre, atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let supervisor: Ator;
let cat: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  supervisor = await atorDoCargo(db, "supervisor");
  cat = (await salvarCategoria(db, gerente, { nome: `Estimativa telas ${sufixo}` })).id;
  // Vende a qualquer hora (como os outros testes de pedido): sem isso, depois das 23h dava "fora do horário".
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

/** Uma loja só deste teste: os mesmos funcionários fictícios, trabalhando nela. */
async function loja() {
  const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja telas")} FROM unidade WHERE id = ${gerente.unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
  // A loja nova abre o dia todo: sem isso, rodar o teste depois das 23h dava "fora do horário de venda".
  await sql`INSERT INTO horario_unidade (unidade_id, dia, aberta, abre, ultimo_pedido, fecha)
    SELECT ${u}, d, true, '00:00', '24:00', '24:00' FROM generate_series(1, 7) d
    ON CONFLICT (unidade_id, dia) DO UPDATE SET aberta = true, abre = '00:00', ultimo_pedido = '24:00', fecha = '24:00'`.execute(db);
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa T"), area: "cozinha", capacidade: 1 })).id;
  const burger = (await salvarProduto(db, gerente, { nome: nome("Burger T"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  return { u, chapa, burger, atendente: { ...atendente, unidadeId: u }, gerente: { ...gerente, unidadeId: u }, supervisor: { ...supervisor, unidadeId: u } };
}

async function enviar(at: Ator, pedidoId: number, itens: { produtoId: number; quantidade: number }[]) {
  let rodadaId = 0;
  for (const i of itens) rodadaId = (await lancarItem(db, at, { pedidoId, ...i })).rodadaId;
  await enviarRodada(db, at, { pedidoId, rodadaId });
  return rodadaId;
}

const itensDaRodada = async (rodadaId: number) =>
  (await sql<{ id: number }>`SELECT i.id::int AS id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId} ORDER BY i.id`.execute(db)).rows;

/** Tablet da tela Geral da loja (sem ninguém entrar: a cozinheira fictícia é da loja principal). */
async function tabletGeral(l: Awaited<ReturnType<typeof loja>>) {
  const t = await cadastrarEstacao(db, l.gerente, { nome: nome("Tablet T") });
  await escolherTelaDaEstacao(db, l.gerente, { estacaoId: t.id, tela: "geral" });
  return t;
}

async function pronto(estacaoId: number, ticketItemId: number, em: string) {
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, por, estacao_id, em) VALUES (${ticketItemId}, 'pronto', ${coz}, ${estacaoId}, ${em}::timestamptz)`.execute(db);
}

describe("comanda do atendente", () => {
  it("cada envio na produção tem previsão com o prometido; a rodada aberta mostra 'se enviar agora'; piora aparece", async () => {
    const l = await loja();
    const { pedidoId } = await abrirPedido(db, l.atendente, { tipo: "balcao", nome: "Cliente Teste" });
    const r1 = await enviar(l.atendente, pedidoId, [{ produtoId: l.burger, quantidade: 1 }]);
    await acompanharEstimativas(db, { rodadaIds: [r1], soPrometido: true });
    await lancarItem(db, l.atendente, { pedidoId, produtoId: l.burger, quantidade: 1 });
    const c = await verPedido(db, l.atendente, pedidoId);
    const envio = c.rodadas.find((r) => r.id === r1)!;
    // 10 min + 2 de elevador = 12 min: "10 a 15 min".
    expect(envio.previsao).toMatchObject({ texto: "10 a 15 min", pedidosAFrente: 0, pronta: false, piorou: false });
    // O prometido foi calculado no envio e o previsto agora, um pouco depois; os dois arredondam para cima no minuto.
    // Se uma virada de minuto cai entre os dois cálculos, o previsto fica 1 minuto à frente (a fila não mudou).
    const diferenca = Date.parse(envio.previsao!.previstoPara) - Date.parse(envio.previsao!.prometidoPara!);
    expect([0, 60_000]).toContain(diferenca);
    // Se enviar agora: atrás do primeiro (capacidade 1): 10 + 10 + 2 = 22 min.
    expect(c.seEnviarAgora).toMatchObject({ texto: "15 a 25 min", pedidosAFrente: 1 });
    // Outro pedido passa na frente por prioridade: +10 min além do limite de 5: piorou.
    const outro = await abrirPedido(db, l.atendente, { tipo: "balcao", nome: "Cliente Teste" });
    await enviar(l.atendente, outro.pedidoId, [{ produtoId: l.burger, quantidade: 1 }]);
    // (A prioridade pelo tablet já é testada em estimativa.teste.ts; aqui, gravada como o tablet grava.)
    const tablet = await tabletGeral(l);
    await sql`INSERT INTO pedido_prioridade (pedido_id, ligada, por, estacao_id) VALUES (${outro.pedidoId}, true, ${(await atorDoCargo(db, "cozinheira")).usuarioId}, ${tablet.id})`.execute(db);
    const depois = (await verPedido(db, l.atendente, pedidoId)).rodadas.find((r) => r.id === r1)!;
    expect(depois.previsao).toMatchObject({ piorou: true, pedidosAFrente: 1 });
  });
});

describe("piorou: pelo tempo real, não pela faixa arredondada", () => {
  it("a faixa sobe 5 min mas o tempo sobe 4: não piorou; sobe 5 de verdade: piorou", () => {
    const envio = new Date("2026-12-04T20:00:00Z");
    const conta = (s: number) => ({ tipos: [], areas: [{ area: "cozinha" as const, prontoS: s, etapaS: 0, totalS: s }], embalagemS: 0, prontoS: s });
    // Prometido no envio: pronto em 12 min (faixa até 15).
    const prometido = { previstoPara: new Date(envio.getTime() + 15 * 60_000).toISOString(), prontaEm: new Date(envio.getTime() + 12 * 60_000).toISOString() };
    // Agora (envio): 16 min, faixa até 20 (subiu 5), tempo real subiu 4.
    const quase = previsaoNaTela(montarEstimativa(envio, conta(16 * 60), 0), prometido, 300);
    expect(quase.texto).toBe("10 a 20 min");
    expect(quase.piorou).toBe(false);
    const piorou = previsaoNaTela(montarEstimativa(envio, conta(17 * 60), 0), prometido, 300);
    expect(piorou.piorou).toBe(true);
    // Pronta não piora.
    expect(previsaoNaTela(montarEstimativa(envio, { tipos: [], areas: [], embalagemS: 0, prontoS: 0 }, 0), prometido, 300).piorou).toBe(false);
  });
});

describe("página da mesa (QR)", () => {
  it("o cliente vê faixa, horário e quantos pedidos na frente, e a etapa de cada item; sem nomes nem dados internos", async () => {
    const l = await loja();
    const mesa = "m4";
    const codigo = (await gerarQrDaMesa(db, l.supervisor, { mesa })).codigo;
    const { pedidoId } = await abrirPedido(db, l.atendente, { tipo: "mesa", mesa });
    const { segredo } = await entrarNaMesa(db, codigo, { nome: "Ana" });
    // Um pedido de outra mesa já está na frente.
    const antes = await abrirPedido(db, l.atendente, { tipo: "balcao", nome: "Cliente Teste" });
    await enviar(l.atendente, antes.pedidoId, [{ produtoId: l.burger, quantidade: 1 }]);
    const r = await enviar(l.atendente, pedidoId, [{ produtoId: l.burger, quantidade: 1 }]);
    await acompanharEstimativas(db, { rodadaIds: [r], soPrometido: true });
    const v = await verMesaPublica(db, codigo, segredo);
    expect(v.previsoes).toEqual([{ rodadaId: r, desde: expect.any(String), texto: "15 a 25 min", previstoPara: expect.any(String), pedidosAFrente: 1, pronta: false, mudou: false }]);
    expect(v.naCozinha.map((i) => i.rodadaId)).toEqual([r]);
    expect(v.naCozinha[0]!.etapa).toEqual(expect.any(String));
    // Nada interno: sem nome de tipo, capacidade, conta ou funcionário.
    const texto = JSON.stringify(v.previsoes);
    for (const proibido of ["Chapa", "capacidade", "conta", "areas", atendente.nome ?? "§"]) expect(texto).not.toContain(proibido);
    // Outro pedido passa na frente por prioridade: a previsão da mesa mudou.
    const urg = await abrirPedido(db, l.atendente, { tipo: "balcao", nome: "Cliente Teste" });
    await enviar(l.atendente, urg.pedidoId, [{ produtoId: l.burger, quantidade: 1 }]);
    const tablet = await tabletGeral(l);
    await sql`INSERT INTO pedido_prioridade (pedido_id, ligada, por, estacao_id) VALUES (${urg.pedidoId}, true, ${(await atorDoCargo(db, "cozinheira")).usuarioId}, ${tablet.id})`.execute(db);
    expect((await verMesaPublica(db, codigo, segredo)).previsoes[0]!.mudou).toBe(true);
    // Sem o segredo do celular, nada de previsão.
    expect((await verMesaPublica(db, codigo, null)).previsoes).toEqual([]);
  });
});

describe("gargalo no tablet", () => {
  it("a tela Geral recebe a espera de cada tipo da cozinha desta loja", async () => {
    const l = await loja();
    const tablet = await tabletGeral(l);
    const { pedidoId } = await abrirPedido(db, l.atendente, { tipo: "balcao", nome: "Cliente Teste" });
    await enviar(l.atendente, pedidoId, [{ produtoId: l.burger, quantidade: 3 }]);
    const g = (await filaDaTelaComGargalo(db, tablet.token)).gargalo!;
    expect(g.find((t) => t.tipoId === l.chapa)).toEqual({ tipoId: l.chapa, nome: expect.stringContaining("Chapa T"), esperaS: 1800, pedidos: 1, capacidade: 1 });
    expect(g.every((t) => typeof t.esperaS === "number")).toBe(true);
    expect((await erroDe(filaDaTelaComGargalo(db, "token-que-nao-existe"))).codigo).toBe("nao_autenticado");
  });
});

describe("prometido x realizado", () => {
  it("conta no prazo, atrasadas e ainda na produção; mostra as piores sem nomes de pessoas; só quem vê a produção", async () => {
    const l = await loja();
    const tablet = await tabletGeral(l);
    const rodadas: number[] = [];
    for (let i = 0; i < 3; i++) {
      const { pedidoId } = await abrirPedido(db, l.atendente, { tipo: "balcao", nome: "Cliente Teste" });
      const r = await enviar(l.atendente, pedidoId, [{ produtoId: l.burger, quantidade: 1 }]);
      await acompanharEstimativas(db, { rodadaIds: [r], soPrometido: true });
      rodadas.push(r);
    }
    const prometido = async (r: number) => (await sql<{ p: Date }>`SELECT previsto_para AS p FROM rodada_estimativa WHERE rodada_id = ${r} AND motivo = 'envio'`.execute(db)).rows[0]!.p;
    // 1ª pronta 1 min antes do prometido; 2ª 12 min depois; 3ª ainda na produção.
    await pronto(tablet.id, (await itensDaRodada(rodadas[0]!))[0]!.id, new Date((await prometido(rodadas[0]!)).getTime() - 60_000).toISOString());
    await pronto(tablet.id, (await itensDaRodada(rodadas[1]!))[0]!.id, new Date((await prometido(rodadas[1]!)).getTime() + 12 * 60_000).toISOString());
    const rel = await relatorioDosTempos(db, l.gerente, { dias: 1 });
    expect(rel).toMatchObject({ dias: 1, total: 3, noPrazo: 1, atrasadas: 1, pendentes: 1, atrasoMedioMin: 12, maiorAtrasoMin: 12 });
    expect(rel.piores).toHaveLength(1);
    expect(rel.piores[0]!.atrasoMin).toBe(12);
    expect(rel.piores[0]!.rotulo).not.toContain(atendente.nome ?? "§");
    // Sugestão para o cadastro: só com o tempo medido desta loja (outra loja mediu 25 min, aqui nada).
    const outra = await loja();
    await sql`INSERT INTO produto_tempo_medido (unidade_id, produto_id, segundos, amostras) VALUES (${outra.u}, ${l.burger}, 1500, 25)`.execute(db);
    expect((await relatorioDosTempos(db, l.gerente, { dias: 1 })).sugestoes.map((x) => x.produtoId)).not.toContain(l.burger);
    expect((await relatorioDosTempos(db, outra.gerente, { dias: 1 })).sugestoes.find((x) => x.produtoId === l.burger)).toMatchObject({ cadastroMin: 10, medidoS: 1500, amostras: 25 });
    expect((await erroDe(relatorioDosTempos(db, l.atendente, { dias: 1 }))).codigo).toBe("sem_permissao");
    expect((await erroDe(relatorioDosTempos(db, l.gerente, { dias: 0 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(relatorioDosTempos(db, l.gerente, { dias: 7, extra: 1 }))).codigo).toBe("dados_invalidos");
  });
});
