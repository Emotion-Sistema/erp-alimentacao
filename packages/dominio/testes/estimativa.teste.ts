/**
 * Estimativa de tempo (E16; RC-10 §7 e critério 7; decisão 0037). Contra PostgreSQL real. Só dados
 * fictícios. Cada teste usa tipos de produção próprios: a fila dos outros arquivos (que rodam ao mesmo
 * tempo no mesmo banco) não entra na conta.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  abrirPedido,
  acompanharEstimativas,
  avisarFilasLongas,
  cadastrarEstacao,
  calcularTemposMedidos,
  CODIGO_DE_TESTE,
  contaDoPedido,
  definirCapacidadeDoTurno,
  enviarRodada,
  ErroDeRegra,
  escolherComoReceber,
  escolherTelaDaEstacao,
  estimativasDoPedido,
  faixaDoTempo,
  lancarItem,
  marcarPrioridade,
  previstoPara,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarConfigDaEstimativa,
  salvarProduto,
  salvarTipoDeProducao,
  tempoDosProprios,
  temposSeguros,
  textoDaFaixa,
  tiposComCapacidade,
  verCapacidadesPorTurno,
  verConfigDaEstimativa,
  verEstimativaDoPedido,
  verFilaAgora,
  type Ator,
} from "../src/index";
import { entrarNaEstacao, sairDaEstacao } from "../src/estacao";
import { atorDoCargo, bancoDeTeste, prepararDados } from "./apoio";

let db: Banco;
let gerente: Ator;
let atendente: Ator;
let unidadeId: number;
let cat: number;
let geral: { id: number; token: string };
let coz: number;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const nome = (base: string) => `${base} ${sufixo} ${++n}`;
/** Outra unidade da mesma empresa (para conferir que nada vaza entre lojas). */
async function outraUnidade(): Promise<number> {
  return (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${nome("Loja E16")} FROM unidade WHERE id = ${unidadeId} RETURNING id`.execute(db)).rows[0]!.id;
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  unidadeId = gerente.unidadeId!;
  cat = (await salvarCategoria(db, gerente, { nome: `Estimativa ${sufixo}` })).id;
  // Ajustes conhecidos: conferência e elevador 2 min, embalagem 2 min.
  await salvarConfigDaEstimativa(db, gerente, { elevadorMin: 2, embalagemMin: 2, pioraMin: 5, filaAlertaMin: 60, areaAtrasoMin: 5 });
  geral = await cadastrarEstacao(db, gerente, { nome: nome("Tablet Geral") });
  await escolherTelaDaEstacao(db, gerente, { estacaoId: geral.id, tela: "geral" });
  coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  // Decisão 0065: com alguém nos tablets da loja, a capacidade passa a ser quem entrou. Estes testes conferem a conta com
  // a capacidade cadastrada (a reserva): começam sem ninguém nos tablets desta loja (outro arquivo pode ter deixado alguém).
  await sql`UPDATE estacao_presenca SET saiu_em = now(), motivo_saida = 'saiu', ativa_desde = NULL
    WHERE saiu_em IS NULL AND estacao_id IN (SELECT id FROM estacao WHERE unidade_id = ${unidadeId})`.execute(db);
});

/**
 * A cozinheira na tela Geral (para dar prioridade) só durante `fn`. Com ela no tablet, cada tipo da cozinha passa a ter
 * capacidade 1 (uma pessoa; decisão 0065): por isso os testes que dão prioridade usam o cenário de capacidade 1.
 */
async function comCozinheiraNaGeral<T>(fn: () => Promise<T>): Promise<T> {
  await entrarNaEstacao(db, geral.token, { usuarioId: coz, codigo: CODIGO_DE_TESTE });
  try {
    return await fn();
  } finally {
    await sairDaEstacao(db, geral.token, { usuarioId: coz });
  }
}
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

/** Um cenário próprio: chapa (cozinha, 2 ao mesmo tempo), cafeteria (1), hambúrguer 10 min, fritas 6, café 3. */
async function cenario(capacidadeChapa = 2) {
  const chapa = (await salvarTipoDeProducao(db, gerente, { nome: nome("Chapa E"), area: "cozinha", capacidade: capacidadeChapa })).id;
  const cafe = (await salvarTipoDeProducao(db, gerente, { nome: nome("Café E"), area: "cafeteria", capacidade: 1 })).id;
  const burger = (await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: chapa, tempoPreparoMin: 10 })).id;
  const fritas = (await salvarProduto(db, gerente, { nome: nome("Fritas"), categoriaId: cat, precoCentavos: 1500, tipoProducaoId: chapa, tempoPreparoMin: 6 })).id;
  const cafezinho = (await salvarProduto(db, gerente, { nome: nome("Café"), categoriaId: cat, precoCentavos: 500, tipoProducaoId: cafe, tempoPreparoMin: 3 })).id;
  const refri = (await salvarProduto(db, gerente, { nome: nome("Refri"), categoriaId: cat, precoCentavos: 600 })).id;
  return { chapa, cafe, burger, fritas, cafezinho, refri };
}

type Item = { produtoId: number; quantidade: number };
/** Abre um pedido de balcão (ou retirada), lança e, se `enviar`, envia. */
async function pedido(itens: Item[], opcoes: { enviar?: boolean; tipo?: "balcao" | "retirada"; modo?: "junto" | "partes" } = {}) {
  const { pedidoId } = await abrirPedido(db, atendente, { tipo: opcoes.tipo ?? "balcao", nome: "Cliente Teste" });
  let rodadaId = 0;
  for (const i of itens) rodadaId = (await lancarItem(db, atendente, { pedidoId, ...i })).rodadaId;
  if (opcoes.modo) await escolherComoReceber(db, atendente, { pedidoId, rodadaId, modo: opcoes.modo });
  if (opcoes.enviar !== false) await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, rodadaId };
}
const itensDaRodada = async (rodadaId: number) =>
  (
    await sql<{ id: number; produto_id: number }>`
      SELECT i.id::int AS id, i.produto_id FROM producao_ticket_item i JOIN producao_ticket t ON t.id = i.ticket_id WHERE t.rodada_id = ${rodadaId} ORDER BY i.id`.execute(db)
  ).rows;
const est = async (pedidoId: number) => estimativasDoPedido(db, unidadeId, pedidoId);
/** Toque com a hora escolhida: `haS` segundos antes de agora (ou de `base`, para medidas exatas). */
async function tocarHa(ticketItemId: number, situacao: "preparo" | "pronto", haS: number, prazoS: number | null = null, base: Date | null = null) {
  const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
  await sql`
    INSERT INTO producao_item_evento (ticket_item_id, situacao, prazo_s, por, estacao_id, em)
    VALUES (${ticketItemId}, ${situacao}, ${situacao === "preparo" ? (prazoS ?? 600) : null}, ${coz}, ${geral.id},
            coalesce(${base}::timestamptz, now()) - make_interval(secs => ${haS}))`.execute(db);
}

describe("a conta, sem banco", () => {
  it("itens até a capacidade saem juntos; passando dela, o maior primeiro no primeiro lugar livre", () => {
    expect(tempoDosProprios([600, 360], 2)).toBe(600);
    expect(tempoDosProprios([600, 600, 600], 2)).toBe(1200);
    expect(tempoDosProprios([600, 360, 300], 2)).toBe(660);
    expect(tempoDosProprios([300], 1)).toBe(300);
    expect(tempoDosProprios([], 3)).toBe(0);
  });

  it("espera = à frente ÷ capacidade; área = o tipo mais demorado + etapa; pedido = a área mais demorada + embalagem", () => {
    const tipos = [
      { id: 1, nome: "Chapa", area: "cozinha" as const, capacidade: 2 },
      { id: 2, nome: "Pratos", area: "cozinha" as const, capacidade: 1 },
      { id: 3, nome: "Café", area: "cafeteria" as const, capacidade: 1 },
    ];
    const filas = [
      { tipoId: 1, trabalhoS: 1200, pedidos: 1 },
      { tipoId: 3, trabalhoS: 900, pedidos: 2 },
    ];
    const proprios = [
      { tipoId: 1, segundos: 600 },
      { tipoId: 1, segundos: 360 },
      { tipoId: 2, segundos: 900 },
      { tipoId: 3, segundos: 180 },
    ];
    // Conta à mão: chapa 1200/2 = 600 + 600 = 1200; pratos 0 + 900 = 900; cozinha 1200 + 120 = 1320.
    // Café 900/1 + 180 = 1080. Pedido = 1320; na retirada + 120 = 1440.
    const c = contaDoPedido(tipos, filas, proprios, { elevadorS: 120, embalagemS: 120 }, false);
    expect(c.tipos.map((t) => [t.tipoId, t.esperaS, t.proprioS, t.prontoS])).toEqual([
      [1, 600, 600, 1200],
      [2, 0, 900, 900],
      [3, 900, 180, 1080],
    ]);
    expect(c.areas).toEqual([
      { area: "cozinha", prontoS: 1200, etapaS: 120, totalS: 1320 },
      { area: "cafeteria", prontoS: 1080, etapaS: 0, totalS: 1080 },
    ]);
    expect(c.prontoS).toBe(1320);
    expect(contaDoPedido(tipos, filas, proprios, { elevadorS: 120, embalagemS: 120 }, true).prontoS).toBe(1440);
    // Só bebida da geladeira (nenhum tipo): nada a esperar.
    expect(contaDoPedido(tipos, filas, [], { elevadorS: 120, embalagemS: 120 }, true).prontoS).toBe(0);
  });

  it("faixa e horário arredondados pelo lado seguro", () => {
    expect(faixaDoTempo(0)).toEqual({ de: 0, ate: 5 });
    expect(faixaDoTempo(4 * 60)).toEqual({ de: 0, ate: 5 });
    expect(faixaDoTempo(5 * 60 + 1)).toEqual({ de: 5, ate: 10 });
    expect(faixaDoTempo(14 * 60)).toEqual({ de: 10, ate: 15 });
    expect(faixaDoTempo(28 * 60)).toEqual({ de: 20, ate: 30 });
    expect(faixaDoTempo(30 * 60)).toEqual({ de: 20, ate: 30 });
    expect(faixaDoTempo(30 * 60 + 1)).toEqual({ de: 25, ate: 35 });
    expect(textoDaFaixa({ de: 0, ate: 5 })).toBe("até 5 min");
    expect(textoDaFaixa({ de: 25, ate: 35 })).toBe("25 a 35 min");
    expect(previstoPara(new Date("2026-12-04T22:40:30Z"), { de: 25, ate: 35 }).toISOString()).toBe("2026-12-04T23:16:00.000Z");
  });
});

describe("com o banco: o valor bate com a conta manual (critério 7)", () => {
  it("fila conhecida, tempos definidos: cada pedido espera o que está à frente", async () => {
    const s = await cenario();
    const a = await pedido([{ produtoId: s.burger, quantidade: 2 }]);
    // A: nada à frente; 2 hambúrgueres juntos (capacidade 2) = 600; + elevador 120 = 720.
    let ea = (await est(a.pedidoId)).rodadas[a.rodadaId]!;
    expect(ea.prontoS).toBe(720);
    expect(ea.pedidosAFrente).toBe(0);
    expect(ea.texto).toBe("10 a 15 min");

    const b = await pedido([
      { produtoId: s.burger, quantidade: 1 },
      { produtoId: s.fritas, quantidade: 1 },
      { produtoId: s.cafezinho, quantidade: 1 },
      { produtoId: s.refri, quantidade: 1 },
    ]);
    // B: chapa à frente 2 x 600 = 1200 / 2 = 600; próprios 600 e 360 juntos = 600 -> 1200 + 120 = 1320.
    // Café: 0 + 180 = 180. O refri não passa pela produção.
    const eb = (await est(b.pedidoId)).rodadas[b.rodadaId]!;
    expect(eb.conta.tipos.map((t) => [t.tipoId, t.esperaS, t.proprioS])).toEqual([
      [s.chapa, 600, 600],
      [s.cafe, 0, 180],
    ]);
    expect(eb.areas.map((x) => [x.area, x.texto])).toEqual([
      ["cozinha", "15 a 25 min"],
      ["cafeteria", "até 5 min"],
    ]);
    expect(eb.prontoS).toBe(1320);
    expect(eb.pedidosAFrente).toBe(1);
    // A não muda por causa de B (B chegou depois).
    ea = (await est(a.pedidoId)).rodadas[a.rodadaId]!;
    expect(ea.prontoS).toBe(720);

    // Antes de enviar C (1 fritas): atrás de tudo: chapa (1200 + 960) / 2 = 1080 + 360 = 1440 + 120 = 1560.
    const c = await pedido([{ produtoId: s.fritas, quantidade: 1 }], { enviar: false });
    const ec = await est(c.pedidoId);
    expect(ec.seEnviarAgora!.prontoS).toBe(1560);
    expect(ec.seEnviarAgora!.pedidosAFrente).toBe(2);
    expect(Object.keys(ec.rodadas)).toEqual([]);
    // Enviando, o prometido é o mesmo da previsão.
    await enviarRodada(db, atendente, { pedidoId: c.pedidoId, rodadaId: c.rodadaId });
    expect((await est(c.pedidoId)).rodadas[c.rodadaId]!.prontoS).toBe(1560);

    // Em preparo conta só o que falta no relógio: os dois de A (um item, quantidade 2) começaram há
    // 300 s (faltam 300 cada).
    const [a1] = await itensDaRodada(a.rodadaId);
    await tocarHa(a1!.id, "preparo", 300);
    let b2 = (await est(b.pedidoId)).rodadas[b.rodadaId]!;
    // Chapa à frente: 300 + 300 = 600 / 2 = 300 (pode variar 1 s pelo relógio) + 600 + 120.
    expect(Math.abs(b2.prontoS - 1020)).toBeLessThanOrEqual(1);
    // Item à frente concluído: muda (critério 7).
    await tocarHa(a1!.id, "pronto", 0);
    b2 = (await est(b.pedidoId)).rodadas[b.rodadaId]!;
    expect(b2.prontoS).toBe(720);
    const ea2 = (await est(a.pedidoId)).rodadas[a.rodadaId]!;
    expect(ea2.pronta).toBe(true);
    expect(ea2.areas).toEqual([expect.objectContaining({ area: "cozinha", pronta: true })]);

    // Atrasado conta 1 minuto (o relógio passou).
    const [b1] = await itensDaRodada(b.rodadaId);
    await tocarHa(b1!.id, "preparo", 700);
    const b3 = (await est(b.pedidoId)).rodadas[b.rodadaId]!;
    // Próprios na chapa: hambúrguer atrasado (60) e fritas (360) -> 360; café 180; cozinha 360 + 120.
    expect(b3.prontoS).toBe(480);
  });

  it("pedido que entra na frente por prioridade aumenta a espera de quem estava antes (critério 7)", async () => {
    await comCozinheiraNaGeral(async () => {
      const s = await cenario(1);
      const b = await pedido([{ produtoId: s.burger, quantidade: 1 }]);
      const d = await pedido([{ produtoId: s.fritas, quantidade: 2 }]);
      // B primeiro: 600 + 120. D: 600 à frente + 2 x 360 em fila de 1 = 720 -> 1320 + 120.
      expect((await est(b.pedidoId)).rodadas[b.rodadaId]!.prontoS).toBe(720);
      expect((await est(d.pedidoId)).rodadas[d.rodadaId]!.prontoS).toBe(1440);
      expect(await marcarPrioridade(db, geral.token, { pedidoId: d.pedidoId, ligada: true })).toEqual({ pedidoId: d.pedidoId, ligada: true });
      // Repetir não grava de novo.
      await marcarPrioridade(db, geral.token, { pedidoId: d.pedidoId, ligada: true });
      expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_prioridade WHERE pedido_id = ${d.pedidoId}`.execute(db)).rows[0]!.n).toBe(1);
      // Agora D passa à frente: B = 720 (de D) + 600 + 120; D = 720 + 120.
      expect((await est(b.pedidoId)).rodadas[b.rodadaId]!.prontoS).toBe(1440);
      expect((await est(d.pedidoId)).rodadas[d.rodadaId]!.prontoS).toBe(840);
      // O que já está Em preparo continua à frente, com ou sem prioridade.
      const [bi] = await itensDaRodada(b.rodadaId);
      await tocarHa(bi!.id, "preparo", 0);
      expect(Math.abs((await est(d.pedidoId)).rodadas[d.rodadaId]!.prontoS - 1440)).toBeLessThanOrEqual(1);
      // O tablet mostra a prioridade; tirar volta à ordem de chegada.
      await marcarPrioridade(db, geral.token, { pedidoId: d.pedidoId, ligada: false });
      const quem = (await sql<{ por: number; estacao_id: number }[]>`SELECT por, estacao_id FROM pedido_prioridade WHERE pedido_id = ${d.pedidoId} ORDER BY id`.execute(db)).rows;
      expect(quem).toHaveLength(2);
      expect(await sql`SELECT 1 FROM auditoria WHERE alvo_tipo = 'pedido' AND alvo_id = ${String(d.pedidoId)} AND detalhes->>'operacao' = 'prioridade'`.execute(db).then((r) => r.rows.length)).toBe(2);
    });
  });

  it("prioridade: só na tela Geral (ou Tudo), de pedido na produção desta unidade", async () => {
    await comCozinheiraNaGeral(async () => {
      const s = await cenario();
      const p = await pedido([{ produtoId: s.burger, quantidade: 1 }]);
      const porTipo = await cadastrarEstacao(db, gerente, { nome: nome("Tablet Chapa") });
      await escolherTelaDaEstacao(db, gerente, { estacaoId: porTipo.id, tela: "tipos", tipos: [s.chapa] });
      // Outra pessoa (a cozinheira continua ativa no tablet da Geral).
      const aux = (await atorDoCargo(db, "auxiliar_cozinha")).usuarioId;
      await entrarNaEstacao(db, porTipo.token, { usuarioId: aux, codigo: CODIGO_DE_TESTE });
      try {
        expect((await erroDe(marcarPrioridade(db, porTipo.token, { pedidoId: p.pedidoId, ligada: true }))).codigo).toBe("conflito");
        const aberto = await pedido([{ produtoId: s.burger, quantidade: 1 }], { enviar: false });
        expect((await erroDe(marcarPrioridade(db, geral.token, { pedidoId: aberto.pedidoId, ligada: true }))).codigo).toBe("nao_encontrado");
        expect((await erroDe(marcarPrioridade(db, geral.token, { pedidoId: 999999999, ligada: true }))).codigo).toBe("nao_encontrado");
        expect((await erroDe(marcarPrioridade(db, "token-que-nao-existe", { pedidoId: p.pedidoId, ligada: true }))).codigo).toBe("nao_autenticado");
        expect((await erroDe(marcarPrioridade(db, geral.token, { pedidoId: p.pedidoId }))).codigo).toBe("dados_invalidos");
      } finally {
        // A auxiliar sai do tablet mesmo se uma conferência falhar: senão ela contaria na capacidade dos próximos testes.
        await sairDaEstacao(db, porTipo.token, { usuarioId: aux });
      }
    });
  });

  it("retirada soma a embalagem; rodada sem produção não tem estimativa", async () => {
    const s = await cenario();
    const r = await pedido([{ produtoId: s.cafezinho, quantidade: 1 }], { tipo: "retirada" });
    // Café 180, sem elevador (cafeteria), + embalagem 120.
    expect((await est(r.pedidoId)).rodadas[r.rodadaId]!.prontoS).toBe(300);
    const so = await pedido([{ produtoId: s.refri, quantidade: 2 }]);
    const e = await est(so.pedidoId);
    expect(e.rodadas).toEqual({});
    expect(e.seEnviarAgora).toBeNull();
  });

  it("a fila de agora por tipo e por área", async () => {
    const s = await cenario();
    await pedido([{ produtoId: s.burger, quantidade: 3 }]);
    const f = await verFilaAgora(db, atendente);
    // 3 x 600 = 1800 / 2 = 900.
    expect(f.tipos.find((t) => t.tipoId === s.chapa)).toEqual(expect.objectContaining({ esperaS: 900, pedidos: 1, capacidade: 2 }));
    expect(f.tipos.find((t) => t.tipoId === s.cafe)).toEqual(expect.objectContaining({ esperaS: 0, pedidos: 0 }));
    expect(f.areas.find((a) => a.area === "cozinha")!.esperaS).toBeGreaterThanOrEqual(900);
  });
});

describe("capacidade por turno e ajustes", () => {
  it("o ajuste do turno vale no turno; sem ajuste, a do tipo; nulo volta à do tipo", async () => {
    const s = await cenario(2);
    const adm = await atorDoCargo(db, "administrador");
    // Unidade própria com um turno de 24 h: o ajuste vale a qualquer hora em que o teste rode.
    const u = await outraUnidade();
    const t = (await sql<{ id: number }>`INSERT INTO turno (unidade_id, nome, inicio, fim) VALUES (${u}, 'Dia todo', '00:00', '24:00') RETURNING id`.execute(db)).rows[0]!.id;
    expect((await tiposComCapacidade(db, u)).find((x) => x.id === s.chapa)!.capacidade).toBe(2);
    await sql`INSERT INTO tipo_producao_capacidade_turno (tipo_producao_id, turno_id, capacidade, por) VALUES (${s.chapa}, ${t}, 4, ${adm.usuarioId})`.execute(db);
    expect((await tiposComCapacidade(db, u)).find((x) => x.id === s.chapa)!.capacidade).toBe(4);
    // Outra unidade (outro turno) não é afetada.
    expect((await tiposComCapacidade(db, unidadeId)).find((x) => x.id === s.chapa)!.capacidade).toBe(2);
    await sql`INSERT INTO tipo_producao_capacidade_turno (tipo_producao_id, turno_id, capacidade, por) VALUES (${s.chapa}, ${t}, NULL, ${adm.usuarioId})`.execute(db);
    expect((await tiposComCapacidade(db, u)).find((x) => x.id === s.chapa)!.capacidade).toBe(2);
  });

  it("quem gerencia os cadastros ajusta por turno; fica registrado; repetir não grava; outros são recusados", async () => {
    const s = await cenario();
    const turno = (await verCapacidadesPorTurno(db, gerente)).turnos[0]!;
    expect(await definirCapacidadeDoTurno(db, gerente, { tipoId: s.chapa, turnoId: turno.id, capacidade: 3 })).toEqual({ tipoId: s.chapa, turnoId: turno.id, capacidade: 3 });
    await definirCapacidadeDoTurno(db, gerente, { tipoId: s.chapa, turnoId: turno.id, capacidade: 3 });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM tipo_producao_capacidade_turno WHERE tipo_producao_id = ${s.chapa}`.execute(db)).rows[0]!.n).toBe(1);
    const v = await verCapacidadesPorTurno(db, gerente);
    expect(v.tipos.find((x) => x.id === s.chapa)!.porTurno).toEqual({ [turno.id]: 3 });
    const aud = await sql<{ d: { antes: number | null; depois: number } }>`
      SELECT detalhes AS d FROM auditoria WHERE alvo_tipo = 'tipo_producao' AND alvo_id = ${String(s.chapa)} AND detalhes->>'operacao' = 'capacidade_turno'`.execute(db);
    expect(aud.rows.map((r) => [r.d.antes, r.d.depois])).toEqual([[null, 3]]);
    expect((await erroDe(definirCapacidadeDoTurno(db, atendente, { tipoId: s.chapa, turnoId: turno.id, capacidade: 1 }))).codigo).toBe("sem_permissao");
    const supervisor = await atorDoCargo(db, "supervisor");
    expect((await erroDe(definirCapacidadeDoTurno(db, supervisor, { tipoId: s.chapa, turnoId: turno.id, capacidade: 1 }))).codigo).toBe("sem_permissao");
    expect((await erroDe(definirCapacidadeDoTurno(db, gerente, { tipoId: s.chapa, turnoId: turno.id, capacidade: 0 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(definirCapacidadeDoTurno(db, gerente, { tipoId: s.chapa, turnoId: 999999999, capacidade: 2 }))).codigo).toBe("nao_encontrado");
  });

  it("ajustes da estimativa: em minutos, com limites, registrados; só quem gerencia os cadastros", async () => {
    const antes = await verConfigDaEstimativa(db, gerente);
    expect(antes).toEqual({ elevadorS: 120, embalagemS: 120, pioraS: 300, filaAlertaS: 3600, areaAtrasoS: 300 });
    expect((await erroDe(salvarConfigDaEstimativa(db, gerente, { elevadorMin: 2, embalagemMin: 2, pioraMin: 0, filaAlertaMin: 60, areaAtrasoMin: 5 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(salvarConfigDaEstimativa(db, gerente, { elevadorMin: 2 }))).codigo).toBe("dados_invalidos");
    expect((await erroDe(salvarConfigDaEstimativa(db, atendente, { elevadorMin: 2, embalagemMin: 2, pioraMin: 5, filaAlertaMin: 60, areaAtrasoMin: 5 }))).codigo).toBe("sem_permissao");
    // Igual ao que vale: não grava de novo.
    const n0 = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estimativa_config WHERE unidade_id = ${unidadeId}`.execute(db)).rows[0]!.n;
    await salvarConfigDaEstimativa(db, gerente, { elevadorMin: 2, embalagemMin: 2, pioraMin: 5, filaAlertaMin: 60, areaAtrasoMin: 5 });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM estimativa_config WHERE unidade_id = ${unidadeId}`.execute(db)).rows[0]!.n).toBe(n0);
  });
});

describe("tempos reais medidos", () => {
  it("com 20 medidas vale o tempo que a cozinha cumpre 9 de cada 10 vezes; com menos, o do cadastro", async () => {
    const s = await cenario(20);
    // 20 hambúrgueres de 5 min (cadastro 300 s), feitos em 100, 110, ..., 290 s.
    const lento = (await salvarProduto(db, gerente, { nome: nome("Burger medido"), categoriaId: cat, precoCentavos: 2500, tipoProducaoId: s.chapa, tempoPreparoMin: 5 })).id;
    const { pedidoId } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Cliente Teste" });
    let rodadaId = 0;
    for (let i = 0; i < 21; i++) rodadaId = (await lancarItem(db, atendente, { pedidoId, produtoId: lento, quantidade: 1, observacao: `nº ${i}` })).rodadaId;
    await enviarRodada(db, atendente, { pedidoId, rodadaId });
    const itens = await itensDaRodada(rodadaId);
    const base = new Date();
    for (let i = 0; i < 20; i++) {
      const dur = 100 + i * 10;
      await tocarHa(itens[i]!.id, "preparo", 2000, 300, base);
      await tocarHa(itens[i]!.id, "pronto", 2000 - dur, null, base);
    }
    // O 21º: Pronto esquecido (mais de 3 vezes o cadastro) não conta.
    await tocarHa(itens[20]!.id, "preparo", 5000, 300);
    await tocarHa(itens[20]!.id, "pronto", 0);
    // Um lote de 3 tocado de uma vez (800 s) não é o tempo de um: não conta.
    const lote = await pedido([{ produtoId: lento, quantidade: 3 }]);
    const li = (await itensDaRodada(lote.rodadaId))[0]!.id;
    await tocarHa(li, "preparo", 2000, 300, base);
    await tocarHa(li, "pronto", 1200, null, base);
    expect((await temposSeguros(db, unidadeId, [lento])).get(lento)).toEqual({ segundos: 300, fonte: "cadastro" });
    const r = await calcularTemposMedidos(db, { forcar: true });
    expect(r.calculou).toBe(true);
    // 9 de cada 10 vezes, de 20 medidas de 100 a 290: 271 s.
    const medido = await sql<{ segundos: number; amostras: number }>`
      SELECT segundos, amostras FROM produto_tempo_medido WHERE produto_id = ${lento} AND dia_semana IS NULL ORDER BY id DESC LIMIT 1`.execute(db);
    expect(medido.rows[0]).toEqual({ segundos: 271, amostras: 20 });
    const t = (await temposSeguros(db, unidadeId, [lento])).get(lento)!;
    expect(t.segundos).toBe(271);
    // O tempo é de cada loja: outra unidade continua com o cadastro.
    expect((await temposSeguros(db, await outraUnidade(), [lento])).get(lento)).toEqual({ segundos: 300, fonte: "cadastro" });
    // Dentro de um turno da loja vale o do dia e turno (as mesmas medidas); fora, o geral.
    expect(["turno", "geral"]).toContain(t.fonte);
    // Recalcular sem mudança não grava de novo; sem `forcar`, espera 6 horas.
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM produto_tempo_medido WHERE produto_id = ${lento}`.execute(db)).rows[0]!.n;
    await calcularTemposMedidos(db, { forcar: true });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM produto_tempo_medido WHERE produto_id = ${lento}`.execute(db)).rows[0]!.n).toBe(antes);
    expect((await calcularTemposMedidos(db)).calculou).toBe(false);
    // A estimativa usa o medido: um novo pedido com 1 deles = 271 + 120.
    const novo = await pedido([{ produtoId: lento, quantidade: 1 }], { enviar: false });
    expect((await est(novo.pedidoId)).seEnviarAgora!.prontoS).toBe(271 + 120);
    // Em preparo há 100 s: falta o medido (271) menos o que passou, não o prazo do cadastro (300).
    const emPreparo = await pedido([{ produtoId: lento, quantidade: 1 }]);
    await tocarHa((await itensDaRodada(emPreparo.rodadaId))[0]!.id, "preparo", 100, 300);
    const falta = (await est(emPreparo.pedidoId)).rodadas[emPreparo.rodadaId]!.prontoS - 120;
    expect(falta).toBeGreaterThanOrEqual(166);
    expect(falta).toBeLessThanOrEqual(171);
    // Um Pronto desfeito tira a medida: com 19, volta ao cadastro (grava a volta).
    const coz = (await atorDoCargo(db, "cozinheira")).usuarioId;
    const ev = (await sql<{ id: string }>`SELECT id::text FROM producao_item_evento WHERE ticket_item_id = ${itens[0]!.id} AND situacao = 'pronto'`.execute(db)).rows[0]!.id;
    await sql`INSERT INTO producao_item_evento (ticket_item_id, situacao, desfaz, por, estacao_id) VALUES (${itens[0]!.id}, 'desfeito', ${ev}::bigint, ${coz}, ${geral.id})`.execute(db);
    await calcularTemposMedidos(db, { forcar: true });
    expect((await temposSeguros(db, unidadeId, [lento])).get(lento)).toEqual({ segundos: 300, fonte: "cadastro" });
  });
});

describe("prometido, piora e avisos (worker)", () => {
  const avisos = async (tipo: string, pedidoId: number) =>
    (await sql<{ texto: string; para_usuario_id: number | null; para_cargos: string[] }>`
      SELECT texto, para_usuario_id, para_cargos FROM aviso WHERE tipo = ${tipo} AND dados->>'pedidoId' = ${String(pedidoId)} ORDER BY id`.execute(db)).rows;

  it("o prometido do envio é gravado uma vez; piorar além do limite avisa quem enviou, com a nova previsão", async () => {
    await comCozinheiraNaGeral(async () => {
      const s = await cenario(1);
      const b = await pedido([{ produtoId: s.burger, quantidade: 1 }]);
      await acompanharEstimativas(db, { rodadaIds: [b.rodadaId], soPrometido: true });
      await acompanharEstimativas(db, { rodadaIds: [b.rodadaId], soPrometido: true });
      const gravadas = async () => (await sql<{ motivo: string; pronto_s: number; faixa_de: number; faixa_ate: number }>`SELECT motivo, pronto_s, faixa_de, faixa_ate FROM rodada_estimativa WHERE rodada_id = ${b.rodadaId} ORDER BY id`.execute(db)).rows;
      expect(await gravadas()).toEqual([{ motivo: "envio", pronto_s: 720, faixa_de: 10, faixa_ate: 15 }]);
      const e = await est(b.pedidoId);
      expect(e.prometido[b.rodadaId]!.texto).toBe("10 a 15 min");
      // Sem mudança: nada.
      await acompanharEstimativas(db, { rodadaIds: [b.rodadaId] });
      expect(await avisos("estimativa.piorou", b.pedidoId)).toEqual([]);
      // Dois pedidos grandes entram na frente por prioridade: +20 min.
      const urg = await pedido([{ produtoId: s.burger, quantidade: 2 }]);
      await marcarPrioridade(db, geral.token, { pedidoId: urg.pedidoId, ligada: true });
      await acompanharEstimativas(db, { rodadaIds: [b.rodadaId] });
      await acompanharEstimativas(db, { rodadaIds: [b.rodadaId] });
      const av = await avisos("estimativa.piorou", b.pedidoId);
      expect(av).toHaveLength(1);
      expect(av[0]!.para_usuario_id).toBe(atendente.usuarioId);
      expect(av[0]!.texto).toMatch(/a previsão mudou para \d\d:\d\d \(antes \d\d:\d\d\)/);
      expect((await gravadas()).map((g) => [g.motivo, g.pronto_s])).toEqual([
        ["envio", 720],
        ["piora", 1920],
      ]);
    });
  });

  it("prometido: dois workers ao mesmo tempo gravam um só; rodada já pronta não ganha prometido", async () => {
    const s = await cenario(1);
    const b = await pedido([{ produtoId: s.burger, quantidade: 1 }]);
    await Promise.all([acompanharEstimativas(db, { rodadaIds: [b.rodadaId], soPrometido: true }), acompanharEstimativas(db, { rodadaIds: [b.rodadaId], soPrometido: true })]);
    const envios = async (rodadaId: number) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM rodada_estimativa WHERE rodada_id = ${rodadaId}`.execute(db)).rows[0]!.n;
    expect(await envios(b.rodadaId)).toBe(1);
    // Pronta antes de o worker passar (worker parado): não grava prometido falso.
    const p = await pedido([{ produtoId: s.burger, quantidade: 1 }]);
    await tocarHa((await itensDaRodada(p.rodadaId))[0]!.id, "pronto", 0);
    await acompanharEstimativas(db, { rodadaIds: [p.rodadaId] });
    expect(await envios(p.rodadaId)).toBe(0);
    // Enviada antes da janela do prometido (worker parado) e ainda não pronta: fica sem.
    const v = await pedido([{ produtoId: s.burger, quantidade: 1 }]);
    await acompanharEstimativas(db, { rodadaIds: [v.rodadaId], prometidoAteS: 0 });
    expect(await envios(v.rodadaId)).toBe(0);
  });

  it("piora: dois workers ao mesmo tempo avisam uma vez; no máximo 3 avisos por rodada", async () => {
    await comCozinheiraNaGeral(async () => {
      const s = await cenario(1);
      const b = await pedido([{ produtoId: s.burger, quantidade: 1 }]);
      await acompanharEstimativas(db, { rodadaIds: [b.rodadaId], soPrometido: true });
      for (let i = 0; i < 4; i++) {
        // Cada volta, um pedido de 2 hambúrgueres entra na frente por prioridade: +20 min.
        const urg = await pedido([{ produtoId: s.burger, quantidade: 2 }]);
        await marcarPrioridade(db, geral.token, { pedidoId: urg.pedidoId, ligada: true });
        await Promise.all([acompanharEstimativas(db, { rodadaIds: [b.rodadaId] }), acompanharEstimativas(db, { rodadaIds: [b.rodadaId] })]);
        expect(await avisos("estimativa.piorou", b.pedidoId)).toHaveLength(Math.min(i + 1, 3));
      }
    });
  });

  it("tudo junto: a parte pronta esperando a outra além do limite avisa quem enviou (uma vez)", async () => {
    const s = await cenario(1);
    const p = await pedido(
      [
        { produtoId: s.burger, quantidade: 1 },
        { produtoId: s.cafezinho, quantidade: 1 },
      ],
      { modo: "junto" },
    );
    // Sem prometido (worker parado no envio) o aviso da parte esperando vale igual.
    const so = { rodadaIds: [p.rodadaId], prometidoAteS: 0 };
    await acompanharEstimativas(db, so);
    const itens = await itensDaRodada(p.rodadaId);
    const cafeItem = itens.find((i) => i.produto_id === s.cafezinho)!.id;
    await tocarHa(cafeItem, "pronto", 60);
    await acompanharEstimativas(db, so);
    expect(await avisos("estimativa.parte_esperando", p.pedidoId)).toEqual([]);
    // Pronto há 6 min (o limite é 5).
    await tocarHa(cafeItem, "pronto", 360);
    await Promise.all([acompanharEstimativas(db, so), acompanharEstimativas(db, so)]);
    const av = await avisos("estimativa.parte_esperando", p.pedidoId);
    expect(av).toHaveLength(1);
    expect(av[0]!.texto).toMatch(/a cafeteria está pronta há \d+ min; a cozinha ainda leva/);
    // "Pode trazer": não avisa.
    const q = await pedido(
      [
        { produtoId: s.burger, quantidade: 1 },
        { produtoId: s.cafezinho, quantidade: 1 },
      ],
      { modo: "partes" },
    );
    const qi = await itensDaRodada(q.rodadaId);
    await acompanharEstimativas(db, { rodadaIds: [q.rodadaId] });
    await tocarHa(qi.find((i) => i.produto_id === s.cafezinho)!.id, "pronto", 600);
    await acompanharEstimativas(db, { rodadaIds: [q.rodadaId] });
    expect(await avisos("estimativa.parte_esperando", q.pedidoId)).toEqual([]);
  });

  it("fila longa avisa o gerente e o supervisor, no máximo uma vez a cada 30 minutos por área", async () => {
    const s = await cenario(1);
    // 7 hambúrgueres de 10 min em fila de 1 = 70 min (o limite é 60).
    await pedido([{ produtoId: s.burger, quantidade: 7 }]);
    const juntos = await Promise.all([avisarFilasLongas(db, unidadeId), avisarFilasLongas(db, unidadeId)]);
    expect(juntos.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1);
    expect(await avisarFilasLongas(db, unidadeId)).toBe(0);
    const r = await sql<{ n: number; para: string[] }>`
      SELECT count(*)::int AS n, max(a.para_cargos::text) AS para FROM estimativa_alerta e JOIN aviso a ON a.id = e.aviso_id
      WHERE e.unidade_id = ${unidadeId} AND e.tipo = 'fila_longa' AND e.area = 'cozinha' AND e.em > now() - interval '30 minutes'`.execute(db);
    expect(r.rows[0]!.n).toBe(1);
    expect(r.rows[0]!.para).toContain("gerente_geral");
  });

  it("nada disto mexe no estoque nem cria ticket (RC-01)", async () => {
    await comCozinheiraNaGeral(async () => {
      const s = await cenario();
      // Com ficha técnica e estoque: o envio baixa uma vez; a estimativa não mexe em nada.
      const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne E"), unidadeBase: "g", area: "cozinha" })).id;
      await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: "10000", local: "em_uso", valorCentavos: 1000 }] });
      await salvarFicha(db, gerente, { tipo: "produto", produtoId: s.burger, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "150" }] } });
      const p = await pedido([{ produtoId: s.burger, quantidade: 1 }]);
      const contar = async () =>
        (
          await sql<{ mov: number; tickets: number }>`
            SELECT (SELECT count(*)::int FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(p.pedidoId)}) AS mov,
                   (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${p.pedidoId}) AS tickets`.execute(db)
        ).rows[0]!;
      const antes = await contar();
      expect(antes.mov).toBeGreaterThan(0);
      expect(antes.tickets).toBe(1);
      await est(p.pedidoId);
      await marcarPrioridade(db, geral.token, { pedidoId: p.pedidoId, ligada: true });
      await acompanharEstimativas(db, { rodadaIds: [p.rodadaId] });
      await calcularTemposMedidos(db, { forcar: true });
      expect(await contar()).toEqual(antes);
    });
  });
});

describe("quem vê", () => {
  it("atendente e quem vê todos os pedidos; cozinha não; pedido de outra unidade não existe (nem para o tablet)", async () => {
    await comCozinheiraNaGeral(async () => {
      const s = await cenario();
      const p = await pedido([{ produtoId: s.burger, quantidade: 1 }]);
      expect((await verEstimativaDoPedido(db, atendente, { pedidoId: p.pedidoId })).rodadas[p.rodadaId]!.prontoS).toBeGreaterThan(0);
      expect((await verEstimativaDoPedido(db, await atorDoCargo(db, "caixa"), { pedidoId: p.pedidoId })).rodadas[p.rodadaId]).toBeTruthy();
      expect((await erroDe(verEstimativaDoPedido(db, await atorDoCargo(db, "cozinheira"), { pedidoId: p.pedidoId }))).codigo).toBe("sem_permissao");
      expect((await erroDe(verEstimativaDoPedido(db, atendente, { pedidoId: 999999999 }))).codigo).toBe("nao_encontrado");
      // Pedido de verdade de outra loja: para quem está nesta, não existe.
      const u = await outraUnidade();
      const deLa = await abrirPedido(db, { ...atendente, unidadeId: u }, { tipo: "balcao", nome: "Cliente Teste" });
      expect((await erroDe(verEstimativaDoPedido(db, atendente, { pedidoId: deLa.pedidoId }))).codigo).toBe("nao_encontrado");
      // Tablet desta loja não liga prioridade em pedido da outra.
      expect((await erroDe(marcarPrioridade(db, geral.token, { pedidoId: deLa.pedidoId, ligada: true }))).codigo).toBe("nao_encontrado");
      expect((await erroDe(verEstimativaDoPedido(db, atendente, { pedidoId: "1" }))).codigo).toBe("dados_invalidos");
      expect((await erroDe(verFilaAgora(db, await atorDoCargo(db, "financeiro")))).codigo).toBe("sem_permissao");
      expect((await verFilaAgora(db, await atorDoCargo(db, "cozinheira"))).areas).toHaveLength(2);
    });
  });
});
