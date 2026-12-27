/**
 * "Simular pagamento (teste)" do Pix do totem, na gestão (decisão 0066, H310 a H314; revisão do PR 639, M1), contra o PostgreSQL:
 * só com o simulador e nunca na produção; só quem gerencia os totens; só o Pix do totem esperando; a gestão paga no banco simulado e
 * PEDE a conferência, e quem confirma é o worker (o caminho de verdade); tudo na auditoria. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  cadastrarTotem,
  estoqueDoItem,
  pagarPedidoOnline,
  resumoDaChaveDoCarrinho,
  salvarConfigDaLojaOnline,
  conferirPagamentoPedido,
  conferirPagamentosPedidos,
  pagarNoTotem,
  parearTotem,
  pixDosTotensParaSimular,
  ProvedorPixSimulado,
  hashToken,
  registrarEntrada,
  salvarCategoria,
  salvarFicha,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  simularPagamentoPixDoTotem,
  situacaoNoTotem,
  type Ator,
  type ConferenciaPedida,
  type TotemNoServidor,
} from "../src/index";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDaLoja, bancoDeTeste, bancoDoPapel, bancoDoTotem, prepararDados, telefoneDeTeste, zerarJanelaDoTotem } from "./apoio";

let db: Banco;
let app: Banco;
let loja: Banco;
let carne: number;
let worker: Banco;
let totemDb: Banco;
let gestor: Ator;
let atendente: Ator;
let prato: number;
let totem: TotemNoServidor;
/** O Pix simulado de cada lado: o totem (gera), a gestão (paga no banco simulado) e o worker (confere). */
let pixDoTotem: ProvedorPixSimulado;
let pixDaGestao: ProvedorPixSimulado;
let pixDoWorker: ProvedorPixSimulado;
const sufixo = randomUUID().slice(0, 6);
let n = 0;
const HOMOLOGACAO = { ERP_AMBIENTE: "homologacao" };
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
/** O mesmo simulador com outro nome (como um provedor diferente, de outro servidor). */
function comNome<T extends object>(p: T, nomeDoProvedor: string): T {
  return Object.assign(Object.create(Object.getPrototypeOf(p) as object) as T, p, { nome: nomeDoProvedor });
}
/** O worker atende a conferência pedida (nos testes, direto, pela conexão do worker). */
const peloWorker: ConferenciaPedida = (id, espera) => conferirPagamentoPedido(worker, id, { pix: pixDoWorker }, espera);

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  totemDb = await bancoDoTotem(db);
  app = await bancoDoPapel(db, "erp_app");
  loja = await bancoDaLoja(db);
  worker = await bancoDoPapel(db, "erp_worker");
  gestor = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  pixDaGestao = new ProvedorPixSimulado(app);
  pixDoWorker = new ProvedorPixSimulado(worker);
  const cat = (await salvarCategoria(db, gestor, { nome: `Pix simulado ${sufixo}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gestor, { nome: `Chapa Pix simulado ${sufixo}`, area: "cozinha" })).id;
  carne = (await salvarIngrediente(db, gestor, { nome: `Carne Pix simulado ${sufixo}`, unidadeBase: "g", area: "cozinha" })).id;
  await registrarEntrada(db, gestor, { itens: [{ ingredienteId: carne, quantidade: "500", local: "em_uso", valorCentavos: 1000 }] });
  prato = (await salvarProduto(db, gestor, { nome: `Prato Pix simulado ${sufixo}`, categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 2900, tipoProducaoId: tipo, tempoPreparoMin: 10 })).id;
  await salvarFicha(db, gestor, { tipo: "produto", produtoId: prato, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
});
beforeEach(async () => {
  await zerarJanelaDoTotem(db);
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gestor, { nome: `Totem Pix simulado ${sufixo} ${++n}` });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: `203.0.113.${n % 250}` });
  totem = { ...r.totem, tokenResumo: hashToken(r.token) };
});
afterAll(async () => {
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await abrirSempre(db);
  await salvarConfigDaLojaOnline(db, gestor, { ...REGRAS, pagamentoOnline: false });
  await totemDb.destroy();
  await loja.destroy();
  await app.destroy();
  await worker.destroy();
  await db.destroy();
});

const novoPix = async () =>
  pagarNoTotem(totemDb, totem, { chave: `totem-${randomUUID()}`, modo: "levar", itens: [{ produtoId: prato, quantidade: 1 }], totalVistoCentavos: 2500 }, pixDoTotem);
const doBanco = async (id: number) =>
  (await sql<{ estado: string; txid: string; pedida: boolean }>`SELECT estado, txid, conferir_pedido_em IS NOT NULL AS pedida FROM loja_pagamento WHERE id = ${id}`.execute(db)).rows[0]!;
const pagoNoBancoSimulado = async (txid: string) => (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_simulador_pagamento WHERE txid = ${txid}`.execute(db)).rows[0]!.n;
const auditorias = async (cobrancaId: number) =>
  (
    await sql<{ usuario: number; resultado: string }>`SELECT usuario_id AS usuario, resultado FROM auditoria
      WHERE acao = 'totens.gerenciar' AND detalhes->>'operacao' = 'simular_pix_do_totem' AND (detalhes->>'cobrancaId')::int = ${cobrancaId}`.execute(db)
  ).rows;

describe("a lista dos Pix dos totens para simular", () => {
  it("homologação com o simulador: o Pix esperando aparece, com o totem e o valor; na produção ou sem o simulador, nada", async () => {
    const c = await novoPix();
    const lista = await pixDosTotensParaSimular(app, gestor, pixDaGestao, HOMOLOGACAO);
    expect(lista.simulacao).toBe(true);
    expect(lista.cobrancas.find((x) => x.cobrancaId === c.cobrancaId)).toMatchObject({ totemNome: expect.stringContaining("Totem Pix simulado"), valorCentavos: 2500 });
    expect(await pixDosTotensParaSimular(app, gestor, pixDaGestao, { ERP_AMBIENTE: "producao" })).toEqual({ simulacao: false, cobrancas: [] });
    expect(await pixDosTotensParaSimular(app, gestor, null, HOMOLOGACAO)).toEqual({ simulacao: false, cobrancas: [] });
  });

  it("quem não gerencia os totens não vê (403)", async () => {
    expect((await erroDe(pixDosTotensParaSimular(app, atendente, pixDaGestao, HOMOLOGACAO))).codigo).toBe("sem_permissao");
  });
});

describe("simular o pagamento do Pix do totem", () => {
  it("paga no banco simulado, pede a conferência e o WORKER confirma: o totem vê pago, e fica na auditoria", async () => {
    const c = await novoPix();
    const r = await simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { conferencia: peloWorker });
    expect(r).toEqual({ cobrancaId: c.cobrancaId, estado: "pago" });
    expect((await situacaoNoTotem(totemDb, totem, c.cobrancaId)).estado).toBe("pago");
    expect(await auditorias(c.cobrancaId)).toEqual([{ usuario: gestor.usuarioId, resultado: "permitido" }]);
    // Já pago: simular de novo não acha (só o Pix esperando) e não paga duas vezes.
    expect((await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { conferencia: peloWorker }))).codigo).toBe("nao_encontrado");
    expect(await pagoNoBancoSimulado((await doBanco(c.cobrancaId)).txid)).toBe(1);
  });

  it("sem o worker responder, a gestão NÃO confirma: fica esperando, com a conferência pedida; o worker confirma depois", async () => {
    const c = await novoPix();
    const r = await simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { esperaMs: 200 });
    expect(r).toEqual({ cobrancaId: c.cobrancaId, estado: "aguardando" });
    expect(await doBanco(c.cobrancaId)).toMatchObject({ estado: "aguardando", pedida: true });
    await conferirPagamentosPedidos(worker, pixDoWorker);
    expect((await doBanco(c.cobrancaId)).estado).toBe("pago");
  });

  it("na produção (mesmo com o simulador), sem o simulador, ou para quem não gerencia os totens: recusado, e nada é pago", async () => {
    const c = await novoPix();
    const txid = (await doBanco(c.cobrancaId)).txid;
    expect((await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, { ERP_AMBIENTE: "producao" }, { conferencia: peloWorker }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, null, HOMOLOGACAO, { conferencia: peloWorker }))).codigo).toBe("nao_encontrado");
    expect((await erroDe(simularPagamentoPixDoTotem(app, atendente, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { conferencia: peloWorker }))).codigo).toBe("sem_permissao");
    expect(await pagoNoBancoSimulado(txid)).toBe(0);
    expect(await doBanco(c.cobrancaId)).toMatchObject({ estado: "aguardando", pedida: false });
    expect(await auditorias(c.cobrancaId)).toEqual([]);
  });

  it("o número de uma cobrança que não é Pix de totem esperando (inexistente ou torto): não acha", async () => {
    expect((await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: 2_000_000_000 }, pixDaGestao, HOMOLOGACAO))).codigo).toBe("nao_encontrado");
    expect((await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: "1" }, pixDaGestao, HOMOLOGACAO))).codigo).toBe("dados_invalidos");
  });
});

/** O que a confirmação faz no pedido: a baixa (uma vez, na liberação), o ticket da cozinha e o Pago. */
async function efeitos(cobrancaId: number) {
  return (
    await sql<{ baixas: number; tickets: number; pagos: number }>`SELECT
      (SELECT count(*)::int FROM pedido_rodada r WHERE r.pedido_id = o.pedido_id AND r.estado = 'enviada' AND r.movimento_id IS NOT NULL) AS baixas,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = o.pedido_id) AS tickets,
      (SELECT count(*)::int FROM pedido_pagamento g WHERE g.pedido_id = o.pedido_id) AS pagos
      FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cobrancaId}`.execute(db)
  ).rows[0]!;
}
const estoqueDaCarne = async () => Number((await estoqueDoItem(db, gestor, { ingredienteId: carne })).total);

describe("revisão do PR 662, B1: só o Pix do totem da unidade, deste provedor", () => {
  it("de outra unidade: fora da lista, não acha, e nada é pago nem registrado", async () => {
    const c = await novoPix();
    // O pedido e o totem levados a uma unidade nova, direto no banco (só no banco de teste): o gestor desta unidade não os vê.
    await db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      const u = (await sql<{ id: number }>`INSERT INTO unidade (empresa_id, nome) SELECT empresa_id, ${`Outra loja ${sufixo} ${++n}`} FROM unidade ORDER BY id LIMIT 1 RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`UPDATE pedido SET unidade_id = ${u} WHERE id = (SELECT o.pedido_id FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${c.cobrancaId})`.execute(trx);
      await sql`UPDATE totem SET unidade_id = ${u} WHERE id = ${totem.id}`.execute(trx);
    });
    expect((await pixDosTotensParaSimular(app, gestor, pixDaGestao, HOMOLOGACAO)).cobrancas.some((x) => x.cobrancaId === c.cobrancaId)).toBe(false);
    expect((await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { conferencia: peloWorker }))).codigo).toBe("nao_encontrado");
    expect(await pagoNoBancoSimulado((await doBanco(c.cobrancaId)).txid)).toBe(0);
    expect(await auditorias(c.cobrancaId)).toEqual([]);
  });

  it("o Pix da loja online (mesmo provedor): fora da lista, não acha, e nada é pago", async () => {
    await salvarConfigDaLojaOnline(db, gestor, { ...REGRAS, pagamentoOnline: true, porcentoDoLivre: 100 });
    const chave = `pix-simulado-online-${randomUUID()}`;
    // O preço do delivery (R$ 29,00), que vale para a loja online.
    const corpo = { chave, receber: "retirada", itens: [{ produtoId: prato, quantidade: 1 }], cliente: { nome: "Cliente Online Teste", telefone: telefoneDeTeste() }, forma: "pix", totalVistoCentavos: 2900 };
    await pagarPedidoOnline(loja, corpo, { contaId: null }, new ProvedorPixSimulado(loja));
    const online = (
      await sql<{ id: number; txid: string; estado: string }>`SELECT lp.id, lp.txid, lp.estado FROM loja_pedido o JOIN loja_pagamento lp ON lp.loja_pedido_id = o.id WHERE o.chave = ${resumoDaChaveDoCarrinho(chave)}`.execute(db)
    ).rows[0]!;
    expect(online.estado).toBe("aguardando");
    expect((await pixDosTotensParaSimular(app, gestor, pixDaGestao, HOMOLOGACAO)).cobrancas.some((x) => x.cobrancaId === online.id)).toBe(false);
    expect((await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: online.id }, pixDaGestao, HOMOLOGACAO, { conferencia: peloWorker }))).codigo).toBe("nao_encontrado");
    expect(await pagoNoBancoSimulado(online.txid)).toBe(0);
    await salvarConfigDaLojaOnline(db, gestor, { ...REGRAS, pagamentoOnline: false });
  });

  it("o Pix do totem de OUTRO provedor, com o simulador ligado: fora da lista, não acha, e nada é pago", async () => {
    const outro = comNome(new ProvedorPixSimulado(totemDb), "sim_outro_servidor");
    const c = await pagarNoTotem(totemDb, totem, { chave: `totem-${randomUUID()}`, modo: "levar", itens: [{ produtoId: prato, quantidade: 1 }], totalVistoCentavos: 2500 }, outro);
    expect((await sql<{ p: string }>`SELECT provedor AS p FROM loja_pagamento WHERE id = ${c.cobrancaId}`.execute(db)).rows[0]!.p).toBe("sim_outro_servidor");
    expect((await pixDosTotensParaSimular(app, gestor, pixDaGestao, HOMOLOGACAO)).cobrancas.some((x) => x.cobrancaId === c.cobrancaId)).toBe(false);
    expect((await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { conferencia: peloWorker }))).codigo).toBe("nao_encontrado");
    expect(await pagoNoBancoSimulado((await doBanco(c.cobrancaId)).txid)).toBe(0);
  });

  it("vários Simular ao mesmo tempo e o worker em paralelo: antes do worker nada vai à cozinha; depois, 1 baixa, 1 ticket, 1 Pago e o estoque menos 1", async () => {
    const c = await novoPix();
    const antes = await estoqueDaCarne();
    // Cinco toques ao mesmo tempo (duas conexões da gestão), sem o worker responder: o banco simulado recebe UM pagamento.
    const outraGestao = await bancoDoPapel(db, "erp_app");
    try {
      const toques = await Promise.allSettled(
        Array.from({ length: 5 }, (_, i) => simularPagamentoPixDoTotem(i % 2 ? outraGestao : app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { esperaMs: 100 })),
      );
      for (const t of toques) if (t.status === "rejected") expect((t.reason as { codigo?: string }).codigo).toBe("nao_encontrado");
      expect(toques.filter((t) => t.status === "fulfilled").length).toBeGreaterThan(0);
    } finally {
      await outraGestao.destroy();
    }
    expect(await pagoNoBancoSimulado((await doBanco(c.cobrancaId)).txid)).toBe(1);
    expect(await efeitos(c.cobrancaId)).toEqual({ baixas: 0, tickets: 0, pagos: 0 });
    expect(await estoqueDaCarne()).toBe(antes);
    // O worker (três voltas ao mesmo tempo) e mais um toque junto: uma confirmação só.
    await Promise.all([
      conferirPagamentosPedidos(worker, pixDoWorker),
      conferirPagamentosPedidos(worker, pixDoWorker),
      conferirPagamentosPedidos(worker, pixDoWorker),
      simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { esperaMs: 100 }).catch(() => undefined),
    ]);
    await conferirPagamentosPedidos(worker, pixDoWorker);
    expect((await doBanco(c.cobrancaId)).estado).toBe("pago");
    expect(await efeitos(c.cobrancaId)).toEqual({ baixas: 1, tickets: 1, pagos: 1 });
    expect(await estoqueDaCarne()).toBe(antes - 1);
  });
});

describe("revisão do PR 662, N1 a N3: o prazo, a auditoria antes do pagamento e a recusa do banco simulado", () => {
  /** Grava uma coluna da cobrança direto, como dono do banco e sem os gatilhos (só no banco de teste): a cobrança não muda pelo sistema. */
  const mudarDireto = async (comando: ReturnType<typeof sql>) =>
    db.transaction().execute(async (trx) => {
      await sql`SET LOCAL session_replication_role = replica`.execute(trx);
      await comando.execute(trx);
    });

  it("N1: o Pix com o prazo já vencido (o worker ainda não encerrou): fora da lista, não acha, e nada é pago", async () => {
    const c = await novoPix();
    await mudarDireto(sql`UPDATE loja_pagamento SET expira_em = now() - interval '1 minute' WHERE id = ${c.cobrancaId}`);
    expect((await doBanco(c.cobrancaId)).estado).toBe("aguardando");
    expect((await pixDosTotensParaSimular(app, gestor, pixDaGestao, HOMOLOGACAO)).cobrancas.some((x) => x.cobrancaId === c.cobrancaId)).toBe(false);
    expect((await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { conferencia: peloWorker }))).codigo).toBe("nao_encontrado");
    expect(await pagoNoBancoSimulado((await doBanco(c.cobrancaId)).txid)).toBe(0);
    expect(await auditorias(c.cobrancaId)).toEqual([]);
  });

  it("N2: sem conseguir gravar a auditoria, nada é pago no banco simulado e nenhuma conferência é pedida", async () => {
    const c = await novoPix();
    // Uma recusa provocada só no registro desta simulação (gatilho de teste, tirado logo depois).
    await sql.raw(`CREATE FUNCTION teste_recusa_auditoria_pix_${sufixo}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF NEW.detalhes->>'operacao' = 'simular_pix_do_totem' AND (NEW.detalhes->>'cobrancaId')::int = ${c.cobrancaId} THEN
          RAISE EXCEPTION 'auditoria fora do ar (teste)';
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER teste_recusa_auditoria_pix_${sufixo} BEFORE INSERT ON auditoria FOR EACH ROW EXECUTE FUNCTION teste_recusa_auditoria_pix_${sufixo}();`).execute(db);
    try {
      await expect(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { conferencia: peloWorker })).rejects.toThrow(/auditoria fora do ar/);
    } finally {
      await sql.raw(`DROP TRIGGER teste_recusa_auditoria_pix_${sufixo} ON auditoria; DROP FUNCTION teste_recusa_auditoria_pix_${sufixo}();`).execute(db);
    }
    expect(await pagoNoBancoSimulado((await doBanco(c.cobrancaId)).txid)).toBe(0);
    expect(await doBanco(c.cobrancaId)).toMatchObject({ estado: "aguardando", pedida: false });
  });

  it("N3: o banco simulado recusa (o tempo do Pix dele acabou): o toque fica como 'permitido' e a recusa como 'falhou', com o motivo; nada pago", async () => {
    const c = await novoPix();
    const txid = (await doBanco(c.cobrancaId)).txid;
    await mudarDireto(sql`UPDATE pix_simulador_cobranca SET expira_em = now() - interval '1 minute' WHERE txid = ${txid}`);
    const e = await erroDe(simularPagamentoPixDoTotem(app, gestor, { cobrancaId: c.cobrancaId }, pixDaGestao, HOMOLOGACAO, { conferencia: peloWorker }));
    expect([e.codigo, e.message]).toEqual(["conflito", "O banco simulado recusa: o tempo deste Pix acabou."]);
    const registros = (
      await sql<{ resultado: string; motivo: string | null; usuario: number }>`SELECT resultado, detalhes->>'motivo' AS motivo, usuario_id AS usuario FROM auditoria
        WHERE acao = 'totens.gerenciar' AND detalhes->>'operacao' = 'simular_pix_do_totem' AND (detalhes->>'cobrancaId')::int = ${c.cobrancaId} ORDER BY id`.execute(db)
    ).rows;
    expect(registros).toEqual([
      { resultado: "permitido", motivo: null, usuario: gestor.usuarioId },
      { resultado: "falhou", motivo: "recusado_pelo_simulador", usuario: gestor.usuarioId },
    ]);
    expect(await pagoNoBancoSimulado(txid)).toBe(0);
    expect(await doBanco(c.cobrancaId)).toMatchObject({ estado: "aguardando", pedida: false });
  });
});
