/**
 * O pedido do totem: pagar antes do preparo (decisão 0066, PR T2a; migração 0120), contra o PostgreSQL de verdade e com o
 * papel de verdade do totem (`erp_totem`, permissoesDoTotem). O totem é pareado pelo caminho de verdade (a gestão cadastra,
 * o aparelho troca o código pelo token). O provedor é o SIMULADOR (o banco simulado assina o aviso como um banco de
 * verdade); a confirmação vem pela gestão (o aviso) e pelo worker (a conferência), como em produção.
 * Cobre: uma baixa e um ticket (aviso repetido, duas confirmações juntas, confirmação depois de vencer, cancelar x confirmar),
 * sem liberação sem saldo (o estoque acaba entre a revisão e o pagamento; e entre o pagamento e a confirmação: devolução),
 * preço, horário e margem da loja (não do delivery), "vende no totem", totem revogado e de outro aparelho, limites por
 * aparelho, o caixa sem o pedido do totem, o Pago do provedor sem caixa, o papel do totem só com o mínimo. Só dados fictícios.
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { criarBanco, sql, urlDoBancoDeTeste, type Banco } from "@erp/banco";
import { PERMISSOES_DAS_TABELAS } from "../../banco/src/papeis-regras";
import {
  ABERTOS_POR_TOTEM,
  cadastrarTotem,
  calcularConta,
  cancelarNoTotem,
  cardapioDoTotem,
  conferirEstoque,
  conferirPagamentosOnline,
  definirMargemOnline,
  ErroDeRegra,
  estoqueDoItem,
  exigirTotem,
  marcarRodadaEntregue,
  anonimizarPedidosDaLoja,
  avisarParados,
  painelDeContas,
  comandasAbertasNoFechamento,
  enviarRodadaNaTrx,
  listarPedidosAbertos,
  processarDevolucoesOnline,
  pagarNoTotem,
  parearTotem,
  pausarVenda,
  PEDIDO_DO_TOTEM,
  PEDIDOS_POR_HORA_POR_TOTEM,
  PIX_DO_TOTEM_MINUTOS,
  PIX_JA_PAGO,
  ProvedorPixSimulado,
  receberPagamento,
  registrarEntrada,
  revisarNoTotem,
  revogarTotem,
  salvarCategoria,
  salvarConfigDaLojaOnline,
  salvarFicha,
  salvarGrupoDeAdicionais,
  salvarIngrediente,
  salvarProduto,
  salvarTipoDeProducao,
  SEM_ESTOQUE_NO_TOTEM,
  ESTOQUE_OCUPADO_NO_PAGAR,
  situacaoNoTotem,
  TOTEM_COM_PIX_ABERTO,
  TOTEM_NO_LIMITE,
  tratarAvisoPix,
  abrirPedido,
  lancarItem,
  enviarRodada,
  atorDoTotemTecnico,
  calcularPrecoDoItem,
  inserirItem,
  travarPedido,
  hashToken,
  type Ator,
  type ProvedorPix,
  type TotemNoServidor,
  resumoDaChaveDoCarrinho,
} from "../src/index";
import { reservadoAtivo } from "../src/estoque-reserva-saldo";
import { erroDe } from "./ajudas";
import { abrirSempre, atorDoCargo, bancoDeTeste, bancoDoTotem, prepararDados, zerarJanelaDoTotem, soEstesParados } from "./apoio";
import { comboComOLanche, produtoComDoisMolhos } from "./caso-dois-molhos";

let db: Banco;
/** Os papéis de produção: a gestão (erp_app, a rota do aviso do Pix) e o worker (erp_worker, a conferência). */
let app: Banco;
let outroApp: Banco;
let worker: Banco;
let pixDoWorker: ProvedorPixSimulado;
/** O papel do totem (erp_totem), com as permissões de cada implantação. */
let totemDb: Banco;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let cat: number;
let chapa: number;
/** O simulador do lado do banco (assina e trata o aviso pela gestão) e o do lado do totem (gera o Pix com o papel do totem). */
let pix: ProvedorPixSimulado;
let pixDoTotem: ProvedorPixSimulado;
let totem: TotemNoServidor;
const sufixo = randomUUID().slice(0, 6).replace(/[^a-z0-9]/g, "x");
let n = 0;
const nome = (b: string) => `${b} ${sufixo} ${++n}`;
const negado = /permission denied|permissão negada/;
let ips = 0;
const ip = () => `10.77.${(ips >> 8) & 255}.${ips++ & 255}`;
const REGRAS = { aceitaEntrega: true, aceitaRetirada: true, pedidoMinimoCentavos: 0, freteGratisAcimaCentavos: null, limitePorFaixa: null, faixaMinutos: 30, prazoExtraMin: 0 };
const NO_FUTURO = { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, margemDeExpiracaoSegundos: -3600, porVolta: 10_000 } };

function bancoDoPapel(papel: "erp_app" | "erp_worker"): Banco {
  const u = new URL(urlDoBancoDeTeste());
  u.searchParams.set("options", `-c role=${papel} -c plan_cache_mode=force_generic_plan`);
  return criarBanco(u.href, 5);
}

/** Cadastra e pareia um totem pelo caminho de verdade (a gestão gera o código; o aparelho troca pelo token). */
async function novoTotem(): Promise<TotemNoServidor & { token: string }> {
  await zerarJanelaDoTotem(db);
  // O teto de códigos por pessoa por hora (H37) é do pareamento, testado em totens.teste.ts: aqui cada teste pareia um totem.
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  const c = await cadastrarTotem(db, gerente, { nome: nome("Totem") });
  const r = await parearTotem(totemDb, { codigo: c.codigo }, { ip: ip() });
  return { ...r.totem, token: r.token, tokenResumo: hashToken(r.token) };
}

beforeAll(async () => {
  db = bancoDeTeste();
  await prepararDados(db);
  await abrirSempre(db);
  await sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_app') THEN CREATE ROLE erp_app NOLOGIN; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') THEN CREATE ROLE erp_worker NOLOGIN; END IF; END $$`.execute(db);
  await sql.raw(PERMISSOES_DAS_TABELAS).execute(db);
  totemDb = await bancoDoTotem(db);
  app = bancoDoPapel("erp_app");
  outroApp = bancoDoPapel("erp_app");
  worker = bancoDoPapel("erp_worker");
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  caixa = await atorDoCargo(db, "caixa");
  cat = (await salvarCategoria(db, gerente, { nome: `Totem ${sufixo}` })).id;
  chapa = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa Totem ${sufixo}`, area: "cozinha" })).id;
  // Os tetos da reserva são os da loja online (H40); o pagamento online desligado não desliga o totem.
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false, porcentoDoLivre: 100, porcentoGeralDoLivre: 100 });
  pix = new ProvedorPixSimulado(db);
  pixDoTotem = new ProvedorPixSimulado(totemDb);
  pixDoWorker = new ProvedorPixSimulado(worker);
});
// Um totem por teste: os limites por aparelho (H40) de um teste não atrapalham o outro.
beforeEach(async () => {
  totem = await novoTotem();
});
afterEach(async () => {
  expect(await conferirEstoque(db)).toEqual([]);
});
afterAll(async () => {
  // As devoluções que este arquivo deixou (pago depois de vencer, cancelado, sem estoque): o worker devolve agora, para a volta
  // das devoluções dos outros arquivos (20 por vez, das mais antigas) não ficar com a fila deste.
  await processarDevolucoesOnline(db, { pix, cartao: null }, { porVolta: 10_000 });
  // O teto de códigos por pessoa por hora (H37) é do teste do pareamento (totens.teste.ts): os códigos deste arquivo não contam.
  await sql`DELETE FROM limite_tentativa WHERE chave LIKE 'totem_codigo:gerar:%'`.execute(db);
  await salvarConfigDaLojaOnline(db, gerente, { ...REGRAS, pagamentoOnline: false });
  await abrirSempre(db);
  await totemDb.destroy();
  await app.destroy();
  await outroApp.destroy();
  await worker.destroy();
  await db.destroy();
});


/** Ingrediente com `emUso` g e um prato de R$ 25,00 na loja (R$ 30,00 no delivery) que gasta 1 g. */
async function base(emUso: string, extra: Record<string, unknown> = {}) {
  const carne = (await salvarIngrediente(db, gerente, { nome: nome("Carne"), unidadeBase: "g", area: "cozinha" })).id;
  if (emUso !== "0") await registrarEntrada(db, gerente, { itens: [{ ingredienteId: carne, quantidade: emUso, local: "em_uso", valorCentavos: 1000 }] });
  const prato = await salvarProduto(db, gerente, { nome: nome("Burger"), categoriaId: cat, precoCentavos: 2500, precoDeliveryCentavos: 3000, tipoProducaoId: chapa, tempoPreparoMin: 10, ...extra });
  await salvarFicha(db, gerente, { tipo: "produto", produtoId: prato.id, receita: { rende: "1", itens: [{ ingredienteId: carne, quantidade: "1" }] } });
  const item = (await sql<{ id: number }>`SELECT id FROM estoque_item WHERE ingrediente_id = ${carne}`.execute(db)).rows[0]!.id;
  return { carne, prato: prato.id, item };
}
async function saldos(b: { carne: number; item: number }) {
  const f = Number((await estoqueDoItem(db, gerente, { ingredienteId: b.carne })).total);
  const r = Number(await reservadoAtivo(db, b.item, "cozinha")) / 10_000;
  return { F: f, R: r, L: f - r };
}
const corpo = (prato: number, quantidade: number, extra: Record<string, unknown> = {}) => ({
  chave: `totem-${randomUUID()}`,
  modo: "aqui",
  itens: [{ produtoId: prato, quantidade }],
  nome: "Ana",
  totalVistoCentavos: 2500 * quantidade,
  ...extra,
});
const pagar = (c: Record<string, unknown>, t: TotemNoServidor = totem, provedor: ProvedorPix | null = pixDoTotem, banco: Banco = totemDb) => pagarNoTotem(banco, t, c, provedor);
async function daCobranca(cobrancaId: number) {
  return (
    await sql<{ pedido: number; estado: string; motivo: string | null; txid: string | null }>`
      SELECT o.pedido_id AS pedido, lp.estado, lp.motivo, lp.txid FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE lp.id = ${cobrancaId}`.execute(db)
  ).rows[0]!;
}
/** O que o pedido gravou: rodadas enviadas (a baixa), tickets, Pagos, "quitada", o evento do pago e o cancelamento. */
async function efeitos(pedidoId: number) {
  return (
    await sql<Record<string, number>>`SELECT
      (SELECT count(*)::int FROM pedido_rodada WHERE pedido_id = ${pedidoId} AND estado = 'enviada' AND movimento_id IS NOT NULL) AS baixas,
      (SELECT count(*)::int FROM estoque_movimento WHERE origem_tipo = 'pedido' AND origem_id = ${String(pedidoId)}) AS movimentos,
      (SELECT count(*)::int FROM producao_ticket t JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${pedidoId}) AS tickets,
      (SELECT count(*)::int FROM pedido_pagamento WHERE pedido_id = ${pedidoId}) AS pagos,
      (SELECT count(*)::int FROM pedido_conta_evento WHERE pedido_id = ${pedidoId} AND tipo = 'quitada') AS quitadas,
      (SELECT count(*)::int FROM outbox_evento WHERE tipo = 'loja_online.pago' AND dados ->> 'pedidoId' = ${String(pedidoId)}) AS eventos,
      (SELECT count(*)::int FROM pedido_fim WHERE pedido_id = ${pedidoId} AND situacao = 'cancelado') AS cancelado`.execute(db)
  ).rows[0]!;
}
/**
 * Monta um pedido do totem direto pelo caminho do atendente, sem a conferência do domínio (como um código com defeito), e
 * grava o loja_pedido: para ver o banco recusar. `canal`: o canal do preço gravado no item.
 */
async function pedidoDoTotemDireto(produtoId: number, canal: "loja" | "delivery") {
  return db.transaction().execute(async (trx) => {
    const ator = await atorDoTotemTecnico(trx, totem.unidadeId);
    const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${ator.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
    const linha = await travarPedido(trx, ator, p);
    const r = await inserirItem(trx, totem.unidadeId, linha, { pedidoId: p, produtoId, quantidade: 1 }, { usuarioId: ator.usuarioId });
    const preco = await calcularPrecoDoItem(trx, produtoId, canal, {});
    await sql`UPDATE pedido_item SET unitario_centavos = ${preco.unitarioCentavos}, total_centavos = ${preco.unitarioCentavos}, preco = ${JSON.stringify(preco)}::jsonb WHERE id = ${r.itemId}`.execute(trx);
    await sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
      VALUES (${p}, ${`totem-${randomUUID()}`}, 'retirada', ${preco.unitarioCentavos}, 0, 0, ${preco.unitarioCentavos}, 'totem', ${totem.id})`.execute(trx);
  });
}
const bancoPaga = async (txid: string) => {
  const { aviso } = await pix.pagar(txid);
  // O aviso pela gestão, no papel dela (erp_app), como a rota POST /api/pix/aviso/[provedor].
  return { aviso, tratar: (banco: Banco = app) => tratarAvisoPix(banco, pix, aviso) };
};

describe("LGPD (migração 0137; revisão do PR 493, M3): o nome para chamar do totem", () => {
  it("vira 'Cliente' 90 dias depois do pedido concluído (não antes); o aviso gravado leva a senha, nunca o nome", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 1, { nome: "Teodoro" });
    const x = await daCobranca((await pagar(c)).cobrancaId);
    expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["pago"]);
    // Pedido parado na cozinha: o aviso gravado (só inserção) leva a senha do dia, nunca o nome.
    await soEstesParados(db, [x.pedido]);
    await avisarParados(db, { agora: new Date(Date.now() + 6 * 60_000) });
    const senha = (await sql<{ numero: number }>`SELECT numero FROM pedido_senha WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.numero;
    const aviso = (
      await sql<{ texto: string }>`SELECT a.texto FROM producao_ticket_parado q JOIN aviso a ON a.id = q.aviso_id JOIN producao_ticket t ON t.id = q.ticket_id
        JOIN pedido_rodada r ON r.id = t.rodada_id WHERE r.pedido_id = ${x.pedido}`.execute(db)
    ).rows[0];
    expect(aviso?.texto).not.toMatch(/Teodoro/);
    // No lugar do nome, a senha do dia.
    expect(aviso!.texto).toContain(`Balcão: senha ${String(senha).padStart(3, "0")}`);
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.id;
    await marcarRodadaEntregue(db, atendente, { pedidoId: x.pedido, rodadaId: rodada });
    expect((await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]?.situacao).toBe("fechado");
    const nome = async () => (await sql<{ nome: string | null }>`SELECT nome FROM pedido WHERE id = ${x.pedido}`.execute(db)).rows[0]!.nome;
    const recuar = (dias: number) =>
      db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`UPDATE pedido_fim SET em = now() - make_interval(days => ${dias}) WHERE pedido_id = ${x.pedido}`.execute(trx);
      });
    await anonimizarPedidosDaLoja(worker);
    expect(await nome()).toBe("Teodoro");
    await recuar(89);
    await anonimizarPedidosDaLoja(worker);
    expect(await nome()).toBe("Teodoro");
    await recuar(91);
    expect(await anonimizarPedidosDaLoja(worker)).toBeGreaterThanOrEqual(1);
    expect(await nome()).toBe("Cliente");
    // O totem não tem contato (nada a apagar além do nome); os itens e o valor ficam.
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_contato k JOIN loja_pedido o ON o.id = k.loja_pedido_id WHERE o.pedido_id = ${x.pedido}`.execute(db)).rows[0]!.n).toBe(0);
    expect((await calcularConta(db, x.pedido)).totalCentavos).toBe(2500);
    // Uma vez só: a próxima volta não muda mais nada nele.
    await anonimizarPedidosDaLoja(worker);
    expect(await nome()).toBe("Cliente");
  });
});

describe("o fluxo inteiro (decisão 0066, itens 1 a 3; RC-01)", () => {
  it("Pagar reserva e gera o Pix de 15 min; só o aviso autêntico libera: uma baixa, um ticket, o Pago sem caixa; canal loja, autor do totem", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 3);
    const rev = await revisarNoTotem(totemDb, totem, { modo: c.modo, itens: c.itens, nome: c.nome }, { pix: pixDoTotem });
    expect(rev).toMatchObject({ totalCentavos: 7500, podePagar: true, impedimentos: [] });
    const cob = await pagar(c);
    expect(cob).toMatchObject({ valorCentavos: 7500, copiaECola: expect.any(String) });
    // H36/H41: o Pix vale 15 minutos; a reserva, 15 mais a folga.
    const minutos = (new Date(cob.venceEm).getTime() - Date.now()) / 60_000;
    expect(minutos).toBeGreaterThan(PIX_DO_TOTEM_MINUTOS - 1);
    expect(minutos).toBeLessThanOrEqual(PIX_DO_TOTEM_MINUTOS);
    expect(await saldos(b)).toEqual({ F: 10, R: 3, L: 7 });
    const x = await daCobranca(cob.cobrancaId);
    expect(x.estado).toBe("aguardando");
    // A tela só lê: perguntar (quantas vezes for) não libera nada.
    for (let i = 0; i < 3; i++) expect((await situacaoNoTotem(totemDb, totem, cob.cobrancaId)).estado).toBe("aguardando");
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, tickets: 0, pagos: 0 });
    const { tratar } = await bancoPaga(x.txid!);
    expect((await tratar()).resultados).toEqual(["pago"]);
    expect(await saldos(b)).toEqual({ F: 7, R: 0, L: 7 });
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, movimentos: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1, cancelado: 0 });
    // caixa_recebimento_na_sessao aceita o Pago do provedor num pedido canal loja, sem sessão de caixa e sem pessoa.
    const pg = (await sql<{ sessao_id: number | null; por: number | null; valor_centavos: number; forma: string }>`
      SELECT sessao_id, por, valor_centavos, forma FROM pedido_pagamento WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!;
    expect(pg).toEqual({ sessao_id: null, por: null, valor_centavos: 7500, forma: "pix" });
    const ped = (await sql<{ canal: string; tipo: string; nome: string | null; login: string; enviou: string }>`
      SELECT p.canal, p.tipo, p.nome, u.login, ue.login AS enviou FROM pedido p JOIN usuario u ON u.id = p.aberto_por
      JOIN pedido_rodada r ON r.pedido_id = p.id JOIN usuario ue ON ue.id = r.enviada_por WHERE p.id = ${x.pedido}`.execute(db)).rows[0]!;
    expect(ped).toEqual({ canal: "loja", tipo: "balcao", nome: "Ana", login: "sistema.totem", enviou: "sistema.totem" });
    const o = (await sql<{ ponto: string; totem_id: number }>`SELECT ponto_de_venda AS ponto, totem_id FROM loja_pedido WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!;
    expect(o).toEqual({ ponto: "totem", totem_id: totem.id });
    const s = await situacaoNoTotem(totemDb, totem, cob.cobrancaId);
    // A senha do dia (T2b, migração 0123): a que o banco deu na confirmação, lida pelo papel do totem.
    const senhaDoDia = (await sql<{ numero: number }>`SELECT numero FROM pedido_senha WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.numero;
    expect(s).toMatchObject({ estado: "pago", pedidoId: x.pedido, senha: String(senhaDoDia).padStart(3, "0") });
    // O caixa não vê o pedido do totem como conta aberta e não marca Pago nele (nem pela tela, nem direto no banco).
    expect((await painelDeContas(db, caixa)).some((p) => p.pedidoId === x.pedido)).toBe(false);
    await expect(receberPagamento(db, caixa, { pedidoId: x.pedido, forma: "dinheiro", valorCentavos: 7500, recebidoCentavos: 7500, chave: `rec-${randomUUID()}` })).rejects.toBeInstanceOf(ErroDeRegra);
    await expect(sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por) VALUES (${x.pedido}, 1, 'dinheiro', 7500, ${`x-${randomUUID()}`}, ${caixa.usuarioId})`.execute(db)).rejects.toThrow(
      /Pedido do totem é pago só pelo provedor/,
    );
    // A equipe não mexe nele (o mesmo bloqueio do pedido online).
    expect((await erroDe(lancarItem(db, atendente, { pedidoId: x.pedido, produtoId: b.prato, quantidade: 1 }))).message).toBe(PEDIDO_DO_TOTEM);
    // H9: o atendente entrega; com Pago e Entregue, o pedido fecha.
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.id;
    await marcarRodadaEntregue(db, atendente, { pedidoId: x.pedido, rodadaId: rodada });
    expect((await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]?.situacao).toBe("fechado");
    expect((await calcularConta(db, x.pedido)).totalCentavos).toBe(7500);
  });

  it("levar vira retirada; a mesma chave (toque duplo, ao mesmo tempo) devolve a mesma cobrança: um pedido, uma reserva", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 2, { modo: "levar", nome: undefined });
    const r = await Promise.all([pagar(c), pagar(c, totem, pixDoTotem, totemDb), pagar(c)]);
    expect(new Set(r.map((x) => x.cobrancaId)).size).toBe(1);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(1);
    expect(await saldos(b)).toEqual({ F: 10, R: 2, L: 8 });
    const x = await daCobranca(r[0]!.cobrancaId);
    expect((await sql<{ tipo: string; nome: string | null }>`SELECT tipo, nome FROM pedido WHERE id = ${x.pedido}`.execute(db)).rows[0]).toEqual({ tipo: "retirada", nome: null });
    await cancelarNoTotem(totemDb, totem, r[0]!.cobrancaId, pixDoTotem);
  });
});

describe("uma baixa e um ticket, sempre (RC-01; skill teste-idempotencia-estoque)", () => {
  it("o aviso repetido 5 vezes, em sequência e ao mesmo tempo", async () => {
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 2));
    const x = await daCobranca(cob.cobrancaId);
    const { aviso } = await pix.pagar(x.txid!);
    const juntos = await Promise.all(Array.from({ length: 5 }, (_, i) => tratarAvisoPix(i % 2 ? outroApp : app, pix, aviso)));
    for (let i = 0; i < 5; i++) await tratarAvisoPix(app, pix, aviso);
    const resultados = juntos.flatMap((r) => r.resultados);
    expect(resultados.filter((r) => r === "pago")).toHaveLength(1);
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, movimentos: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1, cancelado: 0 });
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
  });

  it("duas confirmações ao mesmo tempo (o aviso e a conferência do worker): um pago, uma baixa", async () => {
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    const { tratar } = await bancoPaga(x.txid!);
    await Promise.all([tratar(), conferirPagamentosOnline(worker, pixDoWorker, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } }), tratar(outroApp)]);
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, movimentos: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1, cancelado: 0 });
    expect(await saldos(b)).toEqual({ F: 9, R: 0, L: 9 });
  });

  it("aviso perdido: o worker (papel erp_worker) acha o Pix pago no provedor e libera pelo mesmo caminho (B1 da revisão)", async () => {
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 2));
    const x = await daCobranca(cob.cobrancaId);
    await pix.pagar(x.txid!); // o aviso se perdeu
    expect((await conferirPagamentosOnline(worker, pixDoWorker, { conferencia: { esperaInicialSegundos: -1, intervaloSegundos: -1, porVolta: 10_000 } })).pagos).toBeGreaterThanOrEqual(1);
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, movimentos: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1, cancelado: 0 });
    expect(await saldos(b)).toEqual({ F: 8, R: 0, L: 8 });
    expect((await situacaoNoTotem(totemDb, totem, cob.cobrancaId)).estado).toBe("pago");
  });

  it("vencido: o worker encerra (nada cobrado, a reserva solta); o Pix que chega depois não vai para a cozinha e o valor volta", async () => {
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 2));
    const x = await daCobranca(cob.cobrancaId);
    expect((await conferirPagamentosOnline(worker, pixDoWorker, NO_FUTURO)).expirados).toBeGreaterThanOrEqual(1);
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("expirado");
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
    expect(await situacaoNoTotem(totemDb, totem, cob.cobrancaId)).toEqual({ estado: "vencido" });
    // O fim do pedido vencido é do autor técnico do totem.
    expect((await sql<{ login: string }>`SELECT u.login FROM pedido_fim f JOIN usuario u ON u.id = f.por WHERE f.pedido_id = ${x.pedido}`.execute(db)).rows[0]!.login).toBe("sistema.totem");
    expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["cobranca_expirada"]);
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "estorno_pendente" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, movimentos: 0, tickets: 0, pagos: 0, cancelado: 1 });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_estorno e WHERE e.loja_pagamento_id = ${cob.cobrancaId}`.execute(db)).rows[0]!.n).toBe(1);
    expect(await situacaoNoTotem(totemDb, totem, cob.cobrancaId)).toEqual({ estado: "devolvido", pedidoId: x.pedido });
    const alerta = (await sql<{ texto: string }>`SELECT texto FROM aviso WHERE tipo = 'loja_online.a_devolver' AND dados ->> 'pedidoId' = ${String(x.pedido)}`.execute(db)).rows;
    expect(alerta[0]!.texto).toMatch(/pedido do totem/);
  });

  it("cancelar x confirmar: já pago no provedor, o cancelar é recusado e o pedido segue (uma baixa)", async () => {
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    const { tratar } = await bancoPaga(x.txid!);
    const [cancelou, tratou] = await Promise.allSettled([cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem), tratar(outroApp)]);
    expect(cancelou.status).toBe("rejected");
    expect(((cancelou as PromiseRejectedResult).reason as ErroDeRegra).message).toBe(PIX_JA_PAGO);
    expect((tratou as PromiseFulfilledResult<{ resultados: string[] }>).value.resultados).toEqual(["pago"]);
    expect(await efeitos(x.pedido)).toEqual({ baixas: 1, movimentos: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1, cancelado: 0 });
  });

  it("cancelar x confirmar com o provedor sem responder: ou pago (uma baixa) ou cancelado e devolvido, nunca os dois", async () => {
    const mudo: ProvedorPix = { ...pixDoTotem, nome: pixDoTotem.nome, simulacao: true, criarCobranca: (e) => pixDoTotem.criarCobranca(e), consultarCobranca: () => Promise.reject(new Error("fora do ar")), conferirAviso: (a) => pixDoTotem.conferirAviso(a), devolver: (e) => pixDoTotem.devolver(e), consultarDevolucao: (c) => pixDoTotem.consultarDevolucao(c) };
    for (let volta = 0; volta < 6; volta++) {
      const b = await base("10");
      const cob = await pagar(corpo(b.prato, 1));
      const x = await daCobranca(cob.cobrancaId);
      const { tratar } = await bancoPaga(x.txid!);
      const [cancelou, tratou] = await Promise.allSettled([cancelarNoTotem(totemDb, totem, cob.cobrancaId, mudo), tratar(outroApp)]);
      const e = await efeitos(x.pedido);
      const lp = await daCobranca(cob.cobrancaId);
      expect(tratou.status).toBe("fulfilled");
      if ((tratou as PromiseFulfilledResult<{ resultados: string[] }>).value.resultados[0] === "pago") {
        // O aviso ganhou: o cancelar viu o pago e recusou.
        expect(cancelou.status).toBe("rejected");
        expect(e).toEqual({ baixas: 1, movimentos: 1, tickets: 1, pagos: 1, quitadas: 1, eventos: 1, cancelado: 0 });
        expect(await saldos(b)).toEqual({ F: 9, R: 0, L: 9 });
      } else {
        // O cancelar ganhou: nada foi para a cozinha e o valor volta sozinho.
        expect(cancelou.status).toBe("fulfilled");
        expect(lp).toMatchObject({ estado: "estorno_pendente" });
        expect(e).toMatchObject({ baixas: 0, movimentos: 0, tickets: 0, pagos: 0, cancelado: 1 });
        expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
      }
    }
  });

  it("cancelar antes de pagar: nada cobrado, a reserva solta, o pedido cancelado pelo totem; repetir não faz nada", async () => {
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 2));
    expect(await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem)).toEqual({ estado: "cancelado" });
    expect(await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem)).toEqual({ estado: "cancelado" });
    const x = await daCobranca(cob.cobrancaId);
    expect(x).toMatchObject({ estado: "falhou", motivo: "cobranca_encerrada" });
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, cancelado: 1 });
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });
});

describe("sem liberação sem saldo no totem (decisão 0066, item 3)", () => {
  it("o estoque acaba entre a revisão e o Pagar: recusado, nada gravado nem cobrado", async () => {
    const b = await base("2");
    const c = corpo(b.prato, 2);
    expect((await revisarNoTotem(totemDb, totem, { modo: "aqui", itens: c.itens }, { pix: pixDoTotem })).podePagar).toBe(true);
    // O caixa vende uma porção depois da revisão.
    const p = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId });
    const antes = (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_simulador_cobranca`.execute(db)).rows[0]!.n;
    expect((await erroDe(pagar(c))).message).toBe(SEM_ESTOQUE_NO_TOTEM);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${c.chave})`.execute(db)).rows[0]!.n).toBe(0);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pix_simulador_cobranca`.execute(db)).rows[0]!.n).toBe(antes);
    expect(await saldos(b)).toEqual({ F: 1, R: 0, L: 1 });
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
  });

  it("o estoque acaba entre o pagamento e a confirmação: nada vai para a cozinha e o valor volta sozinho", async () => {
    const b = await base("2");
    const cob = await pagar(corpo(b.prato, 2));
    const x = await daCobranca(cob.cobrancaId);
    // A reserva vence (o banco demorou mais que a folga) e o caixa vende o que estava reservado.
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por)
      SELECT r.id, 'solta', ${gerente.usuarioId}::int FROM estoque_reserva r JOIN pedido_rodada d ON d.id = r.rodada_id WHERE d.pedido_id = ${x.pedido}`.execute(db);
    const p = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId } = await lancarItem(db, atendente, { pedidoId: p.pedidoId, produtoId: b.prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: p.pedidoId, rodadaId });
    expect((await (await bancoPaga(x.txid!)).tratar()).resultados).toEqual(["sem_estoque"]);
    expect(await efeitos(x.pedido)).toEqual({ baixas: 0, movimentos: 0, tickets: 0, pagos: 0, quitadas: 0, eventos: 0, cancelado: 1 });
    expect(await daCobranca(cob.cobrancaId)).toMatchObject({ estado: "estorno_pendente", motivo: "sem_estoque" });
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_estorno WHERE loja_pagamento_id = ${cob.cobrancaId}`.execute(db)).rows[0]!.n).toBe(1);
    expect(await saldos(b)).toEqual({ F: 1, R: 0, L: 1 });
    expect(await situacaoNoTotem(totemDb, totem, cob.cobrancaId)).toEqual({ estado: "devolvido", pedidoId: x.pedido });
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p.pedidoId}, 'cancelado', ${gerente.usuarioId}) ON CONFLICT DO NOTHING`.execute(db);
  });

  it("o banco recusa a liberação do supervisor e a ida para a cozinha com falta no pedido do totem", async () => {
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.id;
    await expect(
      sql`INSERT INTO pedido_rodada_liberacao (rodada_id, autorizado_por, cargo, faltas) VALUES (${rodada}, ${gerente.usuarioId}, 'gerente_geral', '[{"x":1}]'::jsonb)`.execute(db),
    ).rejects.toThrow(/não é liberado sem saldo/);
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
  });
});

describe("preço, horário e margem da LOJA, não do delivery (H1, H2); vende no totem (H7)", () => {
  it("o preço é o da loja (R$ 25,00), nunca o do delivery (R$ 30,00); o item guarda o canal loja", async () => {
    const b = await base("10");
    const rev = await revisarNoTotem(totemDb, totem, { modo: "aqui", itens: [{ produtoId: b.prato, quantidade: 2 }] }, { pix: pixDoTotem });
    expect(rev.totalCentavos).toBe(5000);
    expect((await erroDe(pagar(corpo(b.prato, 2, { totalVistoCentavos: 6000 })))).message).toBe("O total mudou para R$ 50,00. Confira o pedido e toque em Pagar de novo.");
    const cob = await pagar(corpo(b.prato, 2));
    expect(cob.valorCentavos).toBe(5000);
    const x = await daCobranca(cob.cobrancaId);
    const item = (await sql<{ u: number; canal: string }>`SELECT i.unitario_centavos AS u, i.preco ->> 'canal' AS canal FROM pedido_item i JOIN pedido_rodada r ON r.id = i.rodada_id WHERE r.pedido_id = ${x.pedido}`.execute(db)).rows;
    expect(item).toEqual([{ u: 2500, canal: "loja" }]);
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
    // O banco recusa o pedido do totem com o preço do delivery no item.
    await expect(pedidoDoTotemDireto(b.prato, "delivery")).rejects.toThrow(/não é o da loja/);
    // O pedido certo passa pelo mesmo caminho (a recusa acima é do preço).
    await pedidoDoTotemDireto(b.prato, "loja");
  });

  it("o horário e a pausa são os da loja: o delivery pausado não para o totem; a loja pausada para", async () => {
    const b = await base("10");
    await pausarVenda(db, gerente, { canal: "delivery", minutos: 30, motivo: "Chuva forte" });
    try {
      const cob = await pagar(corpo(b.prato, 1));
      // A confirmação confere o horário do canal do pedido (loja): pago, vai para a cozinha.
      expect((await (await bancoPaga((await daCobranca(cob.cobrancaId)).txid!)).tratar()).resultados).toEqual(["pago"]);
    } finally {
      await abrirSempre(db);
    }
    await pausarVenda(db, gerente, { canal: "loja", minutos: 30, motivo: "Fila grande" });
    try {
      expect((await revisarNoTotem(totemDb, totem, { modo: "aqui", itens: [{ produtoId: b.prato, quantidade: 1 }] }, { pix: pixDoTotem })).podePagar).toBe(false);
      expect((await cardapioDoTotem(totemDb, totem, { pix: pixDoTotem })).loja.aberta).toBe(false);
      await erroDe(pagar(corpo(b.prato, 1)));
    } finally {
      await abrirSempre(db);
    }
    // Pago no totem e a loja pausa antes da confirmação: o valor volta.
    const cob = await pagar(corpo(b.prato, 1));
    await pausarVenda(db, gerente, { canal: "loja", minutos: 30, motivo: "Fila grande" });
    try {
      expect((await (await bancoPaga((await daCobranca(cob.cobrancaId)).txid!)).tratar()).resultados).toEqual(["loja_fechada"]);
    } finally {
      await abrirSempre(db);
    }
  });

  it("a margem de segurança do delivery não vale no totem (a loja vende até a última porção)", async () => {
    const b = await base("3");
    await definirMargemOnline(db, gerente, { ingredienteId: b.carne, quantidade: "2" });
    const cob = await pagar(corpo(b.prato, 3));
    expect(await saldos(b)).toEqual({ F: 3, R: 3, L: 0 });
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
  });

  it("produto desmarcado de 'vende no totem' some do cardápio e é recusado na revisão, no Pagar e no banco", async () => {
    const b = await base("10", { vendeNoTotem: false });
    const marcado = await base("10");
    const cardapio = await cardapioDoTotem(totemDb, totem, { pix: pixDoTotem });
    expect(cardapio.itens.some((i) => i.id === b.prato)).toBe(false);
    expect(cardapio.itens.find((i) => i.id === marcado.prato)).toMatchObject({ precoCentavos: 2500, alergenicos: { conferido: expect.any(Boolean) } });
    const rev = await revisarNoTotem(totemDb, totem, { modo: "aqui", itens: [{ produtoId: b.prato, quantidade: 1 }] }, { pix: pixDoTotem });
    expect(rev.podePagar).toBe(false);
    expect(rev.itens[0]!.problema).toMatch(/não está à venda no totem/);
    await erroDe(pagar(corpo(b.prato, 1)));
    // Ligar de novo (quem edita o produto; H7): volta.
    await salvarProduto(db, gerente, { id: b.prato, vendeNoTotem: true });
    const cob = await pagar(corpo(b.prato, 1));
    // O banco também recusa o pedido do totem com produto desmarcado (o código montando o pedido sem conferir).
    await salvarProduto(db, gerente, { id: b.prato, vendeNoTotem: false });
    await expect(pedidoDoTotemDireto(b.prato, "loja")).rejects.toThrow(/não vende no totem/);
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
    await salvarProduto(db, gerente, { id: b.prato, vendeNoTotem: true });
  });
});

describe("o aparelho: revogado, outro totem e os limites por aparelho (H40)", () => {
  it("revogado: exigirTotem recusa, e o banco recusa o pedido mesmo se o código insistir", async () => {
    const t = await novoTotem();
    const b = await base("10");
    await revogarTotem(db, gerente, t.id);
    await expect(exigirTotem(totemDb, t.token, { unidadeId: t.unidadeId })).rejects.toBeInstanceOf(ErroDeRegra);
    await expect(pagar(corpo(b.prato, 1), t)).rejects.toThrow(/Totem não pareado ou revogado/);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("outro totem não vê, não cancela e não reaproveita a cobrança deste; de outra unidade, exigirTotem recusa", async () => {
    const outro = await novoTotem();
    const b = await base("10");
    const c = corpo(b.prato, 1);
    const cob = await pagar(c);
    expect((await erroDe(situacaoNoTotem(totemDb, outro, cob.cobrancaId))).codigo).toBe("nao_encontrado");
    expect((await erroDe(cancelarNoTotem(totemDb, outro, cob.cobrancaId, pixDoTotem))).codigo).toBe("nao_encontrado");
    expect((await erroDe(pagar(c, outro))).message).toMatch(/já foi feito/);
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("aguardando");
    await expect(exigirTotem(totemDb, outro.token, { unidadeId: outro.unidadeId + 100_000 })).rejects.toMatchObject({ codigo: "sem_permissao" });
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
  });

  it(`no máximo ${ABERTOS_POR_TOTEM} pedidos esperando o Pix por totem (ao mesmo tempo também); outro totem não é afetado`, async () => {
    const t = await novoTotem();
    const outro = await novoTotem();
    const b = await base("50");
    const r = await Promise.allSettled([pagar(corpo(b.prato, 1), t), pagar(corpo(b.prato, 1), t, pixDoTotem, totemDb), pagar(corpo(b.prato, 1), t)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(ABERTOS_POR_TOTEM);
    expect(((r.find((x) => x.status === "rejected") as PromiseRejectedResult).reason as ErroDeRegra).message).toBe(TOTEM_COM_PIX_ABERTO);
    const daOutro = await pagar(corpo(b.prato, 1), outro);
    for (const x of r) if (x.status === "fulfilled") await cancelarNoTotem(totemDb, t, x.value.cobrancaId, pixDoTotem);
    await cancelarNoTotem(totemDb, outro, daOutro.cobrancaId, pixDoTotem);
    expect(await saldos(b)).toEqual({ F: 50, R: 0, L: 50 });
  });

  it("sonda (i) da 4ª revisão (migração 0135): o totem encerra a própria cobrança 4 vezes seguidas e a reserva sai junto, toda vez", async () => {
    const t = await novoTotem();
    const b = await base("10");
    const reservasDoTotem = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_reserva r JOIN pedido_rodada d ON d.id = r.rodada_id JOIN loja_pedido o ON o.pedido_id = d.pedido_id
        WHERE o.totem_id = ${t.id} AND r.expira_em > clock_timestamp() AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)`.execute(db)).rows[0]!.n;
    for (let i = 0; i < 4; i++) {
      const c = await pagar(corpo(b.prato, 1), t);
      expect(await reservasDoTotem()).toBe(1);
      // Direto no papel do totem, sem o "Cancelar" do domínio (que também solta a reserva): só a cobrança vai a "falhou".
      await sql`UPDATE loja_pagamento SET estado = 'falhou', motivo = 'cobranca_encerrada', encerrado_em = clock_timestamp() WHERE id = ${c.cobrancaId}`.execute(totemDb);
      expect(await reservasDoTotem()).toBe(0);
      const fim = (await sql<{ login: string }>`SELECT u.login FROM estoque_reserva_fim f JOIN estoque_reserva r ON r.id = f.reserva_id JOIN pedido_rodada d ON d.id = r.rodada_id
        JOIN usuario u ON u.id = f.por WHERE d.pedido_id = ${(await daCobranca(c.cobrancaId)).pedido} AND f.situacao = 'solta'`.execute(db)).rows;
      expect(fim).toEqual([{ login: "sistema.totem" }]);
    }
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("migração 0135: o pedido do totem com reserva ativa conta nos 2 esperando o Pix, mesmo com a cobrança já encerrada", async () => {
    const b = await base("10");
    const presos: number[] = [];
    for (let i = 0; i < ABERTOS_POR_TOTEM; i++) {
      const c = await pagar(corpo(b.prato, 1));
      // Encerrada sem soltar a reserva (pela gestão, que não passa pelo gatilho do totem): o estoque continua preso.
      await sql`UPDATE loja_pagamento SET estado = 'falhou', motivo = 'falhou', encerrado_em = clock_timestamp() WHERE id = ${c.cobrancaId}`.execute(db);
      presos.push((await daCobranca(c.cobrancaId)).pedido);
    }
    expect(await saldos(b)).toEqual({ F: 10, R: ABERTOS_POR_TOTEM, L: 10 - ABERTOS_POR_TOTEM });
    // O "Pagar" recusa com a mensagem de sempre...
    expect((await erroDe(pagar(corpo(b.prato, 1)))).message).toBe(TOTEM_COM_PIX_ABERTO);
    // ... e o banco também, para o código que pulasse a conta.
    await pedidoDoTotemDireto(b.prato, "loja");
    const semCobranca = (await sql<{ id: number; pedido_id: number }>`SELECT o.id, o.pedido_id FROM loja_pedido o WHERE o.totem_id = ${totem.id}
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)`.execute(db)).rows[0]!;
    await expect(sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${semCobranca.id}, 'pix', 'simulador', 2500)`.execute(totemDb)).rejects.toThrow(
      /2 pedidos esperando o Pix/,
    );
    // Soltas as reservas, o totem volta a vender.
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) SELECT r.id, 'solta', ${gerente.usuarioId}::int FROM estoque_reserva r
      JOIN pedido_rodada d ON d.id = r.rodada_id WHERE d.pedido_id = ANY(${presos}::int[]) AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)`.execute(db);
    const c = await pagar(corpo(b.prato, 1));
    await cancelarNoTotem(totemDb, totem, c.cobrancaId, pixDoTotem);
    for (const p of [...presos, semCobranca.pedido_id]) await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p}, 'cancelado', ${gerente.usuarioId}) ON CONFLICT DO NOTHING`.execute(db);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it(`no máximo ${PEDIDOS_POR_HORA_POR_TOTEM} pedidos por hora por totem; cancelado e vencido não contam (L2 da revisão)`, { timeout: 240_000 }, async () => {
    const t = await novoTotem();
    const b = await base("200");
    // "Pagar" e "Cancelar" de novo e de novo não travam o totem (o limite de 2 esperando o Pix segura o estoque).
    for (let i = 0; i < 5; i++) await cancelarNoTotem(totemDb, t, (await pagar(corpo(b.prato, 1), t)).cobrancaId, pixDoTotem);
    for (let i = 0; i < PEDIDOS_POR_HORA_POR_TOTEM; i++) {
      const cob = await pagar(corpo(b.prato, 1), t);
      await (await bancoPaga((await daCobranca(cob.cobrancaId)).txid!)).tratar();
    }
    expect((await erroDe(pagar(corpo(b.prato, 1), t))).message).toBe(TOTEM_NO_LIMITE);
  });
});

describe("o papel do totem (erp_totem): só o mínimo", () => {
  it("não confirma pagamento, não grava Pago, baixa, ticket nem pedido online; não lê pagamentos, totens, contas nem a auditoria", async () => {
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    for (const t of ["pedido_pagamento", "pedido_pagamento_estorno", "estoque_movimento", "outbox_evento", "totem", "totem_tentativa", "sessao", "auditoria", "cliente_dados", "loja_pedido_contato", "fin_lancamento", "caixa_sessao", "limite_tentativa"])
      await expect(sql.raw(`SELECT 1 FROM ${t} LIMIT 1`).execute(totemDb), t).rejects.toThrow(negado);
    // Da equipe, só o nome (a ficha lê quem gravou): nem o login, nem a senha.
    await expect(sql`SELECT login FROM usuario LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`SELECT senha_hash FROM usuario LIMIT 1`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`UPDATE loja_pagamento SET estado = 'pago' WHERE id = ${cob.cobrancaId}`.execute(totemDb)).rejects.toThrow(/não confirma pagamento|loja_pagamento_pago/);
    await expect(sql`INSERT INTO pedido_pagamento (pedido_id, forma, valor_centavos, chave, loja_pagamento_id) VALUES (${x.pedido}, 'pix', 2500, 'x', ${cob.cobrancaId})`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO producao_ticket (rodada_id, tipo_producao_id) VALUES (1, 1)`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${x.pedido}, 'fechado', ${gerente.usuarioId})`.execute(totemDb)).rejects.toThrow(/só cancela/);
    await expect(sql`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'retirada', 'delivery', ${gerente.usuarioId})`.execute(totemDb)).rejects.toThrow(/só abre pedido/);
    await expect(sql`CREATE TEMP TABLE x (a int)`.execute(totemDb)).rejects.toThrow(negado);
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("aguardando");
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
  });
});

describe("revisão do PR T2a: o papel do totem só alcança o próprio pedido (A1), o link é só do online (M1), a lista da equipe (L1)", () => {
  it("revisão do PR 694 (2ª rodada, L2): o totem não grava o pedido do totem num pedido alheio (o worker o anonimizaria); o dele, pelo Pagar, sim", async () => {
    const b = await base("10");
    const { pedidoId: balcao } = await abrirPedido(db, atendente, { tipo: "balcao", nome: "Balcão Alheio Fictício" });
    const gravar = (ponto: string) =>
      sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
        VALUES (${balcao}, ${`l2-${randomUUID()}`}, 'retirada', 2500, 0, 0, 2500, ${ponto}, ${totem.id})`.execute(totemDb);
    // Num pedido aberto pela equipe (do totem pareado): recusado pela conferência do pedido do totem (0120); como online, também.
    await expect(gravar("totem")).rejects.toThrow(/aberto pelo totem/);
    await expect(gravar("online")).rejects.toThrow(/só grava pedido do totem/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE pedido_id = ${balcao}`.execute(db)).rows[0]!.n).toBe(0);
    // O caminho de verdade: o Pagar do totem grava o pedido do totem no pedido que ele mesmo abriu.
    const x = await daCobranca((await pagar(corpo(b.prato, 1))).cobrancaId);
    const autor = (await sql<{ id: number }>`SELECT id FROM totem_autor_tecnico()`.execute(db)).rows[0]!.id;
    expect(
      (await sql<{ ponto: string; aberto_por: number }>`SELECT o.ponto_de_venda AS ponto, p.aberto_por FROM loja_pedido o JOIN pedido p ON p.id = o.pedido_id WHERE o.pedido_id = ${x.pedido}`.execute(db)).rows[0],
    ).toEqual({ ponto: "totem", aberto_por: autor });
  });

  it("o papel do totem não muda estoque, não reserva nem solta reserva de outro pedido, não mexe em comanda do salão", async () => {
    const b = await base("10");
    // Uma comanda do salão aberta, com item, e um pedido do totem esperando o Pix.
    const salao = await abrirPedido(db, atendente, { tipo: "balcao" });
    const { rodadaId, itemId } = await lancarItem(db, atendente, { pedidoId: salao.pedidoId, produtoId: b.prato, quantidade: 1, observacao: "Sem cebola" });
    const cob = await pagar(corpo(b.prato, 1));
    const saldo = (await sql<{ lote_id: number }>`SELECT lote_id FROM estoque_saldo WHERE item_id = ${b.item} LIMIT 1`.execute(db)).rows[0]!.lote_id;
    await expect(sql`UPDATE estoque_saldo SET quantidade = quantidade + 500 WHERE lote_id = ${saldo}`.execute(totemDb)).rejects.toThrow(/não muda o estoque/);
    await expect(sql`UPDATE estoque_item SET atualizado_em = atualizado_em WHERE id = ${b.item}`.execute(totemDb)).rejects.toThrow(/não muda o estoque|permission denied/);
    const autor = (await sql<{ id: number }>`SELECT id FROM totem_autor_tecnico()`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO estoque_reserva (rodada_id, expira_em, por) VALUES (${rodadaId}, now() + interval '10 minutes', ${autor})`.execute(totemDb)).rejects.toThrow(/só mexe no próprio pedido/);
    // A reserva de OUTRO pedido do motor (um pedido do totem de outro aparelho conta como o do totem; um online, não).
    const doSalao = await sql`UPDATE pedido_item SET unitario_centavos = 1 WHERE id = ${itemId}`.execute(totemDb).catch((e: Error) => e);
    expect(String(doSalao)).toMatch(/só mexe no próprio pedido/);
    // Tirar o item (e qualquer horário) o totem nem tem permissão (4ª revisão, BAIXO 1).
    await expect(sql`UPDATE pedido_item SET removido_em = now(), removido_por = ${autor} WHERE id = ${itemId}`.execute(totemDb)).rejects.toThrow(negado);
    await expect(sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por) VALUES (${rodadaId}, 'aberta', 'enviada', ${autor})`.execute(totemDb)).rejects.toThrow(/só mexe no próprio pedido/);
    // Uma reserva de uma comanda do salão: o totem não solta.
    const { reservarRodada } = await import("../src/index");
    const r = await reservarRodada(db, atendente, { pedidoId: salao.pedidoId, rodadaId, minutos: 10 });
    await expect(sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${r.reservaId}, 'solta', ${autor})`.execute(totemDb)).rejects.toThrow(/só mexe no próprio pedido/);
    // Nada mudou na comanda do salão.
    expect((await sql<{ q: number; obs: string; removido: Date | null }>`SELECT quantidade AS q, observacao AS obs, removido_em AS removido FROM pedido_item WHERE id = ${itemId}`.execute(db)).rows[0]).toEqual({ q: 1, obs: "Sem cebola", removido: null });
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${r.reservaId}, 'solta', ${gerente.usuarioId})`.execute(db);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${salao.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
  });

  it("o papel do totem não lê dado dos outros: chave, contato, nome, observações, descrição dos tickets nem o Pix das cobranças", async () => {
    for (const consulta of [
      "SELECT chave FROM loja_pedido LIMIT 1",
      "SELECT ip_resumo FROM loja_pedido LIMIT 1",
      "SELECT conta_id FROM loja_pedido LIMIT 1",
      "SELECT nome FROM pedido LIMIT 1",
      "SELECT observacao FROM pedido_item LIMIT 1",
      // A chave do lançamento (3ª revisão do PR T2a, BAIXO 8).
      "SELECT chave FROM pedido_item LIMIT 1",
      "SELECT cliente FROM pedido_item LIMIT 1",
      "SELECT descricao FROM producao_ticket_item LIMIT 1",
      "SELECT txid FROM loja_pagamento LIMIT 1",
      "SELECT copia_e_cola FROM loja_pagamento LIMIT 1",
      "SELECT id_pagamento FROM loja_pagamento LIMIT 1",
      "SELECT motivo FROM pedido_item_cancelamento LIMIT 1",
      "SELECT 1 FROM loja_pedido_contato LIMIT 1",
      "SELECT 1 FROM loja_pedido_link LIMIT 1",
      "SELECT 1 FROM retirada LIMIT 1",
      // Os textos livres da equipe (revisão do PR T2a, BAIXO 8).
      "SELECT motivo FROM pausa_venda LIMIT 1",
      "SELECT observacao FROM estoque_linha LIMIT 1",
      "SELECT valores FROM estoque_contagem_fim LIMIT 1",
      "SELECT observacao FROM estoque_contagem_fim LIMIT 1",
      "SELECT motivo FROM estoque_contagem LIMIT 1",
    ])
      await expect(sql.raw(consulta).execute(totemDb), consulta).rejects.toThrow(negado);
    // Nem pela função da cobrança: só a do próprio totem.
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 1));
    const outro = await novoTotem();
    // Pelo resumo do token: o de outro totem (ou um inventado) não lê a cobrança deste.
    expect((await sql`SELECT * FROM totem_cobranca(${outro.tokenResumo}, ${cob.cobrancaId})`.execute(totemDb)).rows).toEqual([]);
    expect((await sql`SELECT * FROM totem_cobranca(${hashToken("inventado")}, ${cob.cobrancaId})`.execute(totemDb)).rows).toEqual([]);
    expect((await sql`SELECT * FROM totem_cobranca(${totem.tokenResumo}, ${cob.cobrancaId})`.execute(totemDb)).rows).toHaveLength(1);
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
  });

  it("o 'Pagar' da loja online com a chave de um pedido do totem é recusado sem link; o banco só aceita link de pedido online", async () => {
    const b = await base("10");
    const c = corpo(b.prato, 1);
    const cob = await pagar(c);
    const x = await daCobranca(cob.cobrancaId);
    const { pagarPedidoOnline, CARRINHO_JA_VIROU_PEDIDO } = await import("../src/index");
    const e = await erroDe(
      pagarPedidoOnline(db, { chave: c.chave, receber: "retirada", itens: [{ produtoId: b.prato, quantidade: 1 }], cliente: { nome: "Curioso", telefone: "32999990001" }, forma: "pix", totalVistoCentavos: 2500 }, { contaId: null }, pix),
    );
    expect(e.message).toBe(CARRINHO_JA_VIROU_PEDIDO);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido_link l JOIN loja_pedido o ON o.id = l.loja_pedido_id WHERE o.pedido_id = ${x.pedido}`.execute(db)).rows[0]!.n).toBe(0);
    await expect(
      sql`INSERT INTO loja_pedido_link (resumo, loja_pedido_id) SELECT decode(repeat('ab', 32), 'hex'), o.id FROM loja_pedido o WHERE o.pedido_id = ${x.pedido}`.execute(db),
    ).rejects.toThrow(/só de pedido online/);
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
  });

  it("o pedido do totem esperando o Pix não aparece nos pedidos abertos da equipe; pago, aparece (para entregar)", async () => {
    const { listarPedidosAbertos } = await import("../src/index");
    const supervisor = await atorDoCargo(db, "supervisor");
    const b = await base("10");
    const cob = await pagar(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    // A lista mostra no máximo 300 (os mais antigos primeiro); no banco de teste dividido pela suíte pode haver mais pedidos
    // abertos de outros arquivos. Os outros saem da conta aqui por um tempo: as linhas de pedido_fim deste teste não existem
    // fora da transação (desfeita no fim, pelo erro de propósito), e a lista é lida DENTRO dela.
    const naLista = async (quem: Ator) =>
      db.transaction().execute(async (trx) => {
        await sql`SET LOCAL session_replication_role = replica`.execute(trx);
        await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
          SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.id <> ${x.pedido} AND p.canal = 'loja'
            AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(trx);
        const lista = await listarPedidosAbertos(trx, quem);
        throw Object.assign(new Error("desfazer"), { lista });
      }).catch((e: { lista?: { id: number }[] }) => {
        if (!e.lista) throw e;
        return e.lista.some((p) => p.id === x.pedido);
      });
    for (const quem of [supervisor, caixa]) expect(await naLista(quem), quem.login).toBe(false);
    await (await bancoPaga(x.txid!)).tratar();
    expect(await naLista(supervisor)).toBe(true);
  });
});

describe("2ª revisão do PR T2a: preço, pedido fantasma, estoque, falta na cozinha, fechamento do caixa e o limite no banco", () => {
  /** O papel do totem (erp_totem) monta o pedido pelo caminho do atendente, numa transação dele, e devolve o pedido e o item. */
  async function noPapelDoTotem<T>(fn: (trx: Banco, autor: Ator & { unidadeId: number }) => Promise<T>): Promise<T> {
    return totemDb.transaction().execute(async (trx) => fn(trx, await atorDoTotemTecnico(trx, totem.unidadeId)));
  }

  it("ALTO 1: o papel do totem grava um item a R$ 0,01 (com o rótulo 'loja') e o banco recusa: o preço é o do cardápio da loja", async () => {
    const b = await base("10");
    const chave = `totem-${randomUUID()}`;
    await expect(
      noPapelDoTotem(async (trx, ator) => {
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${ator.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const linha = await travarPedido(trx, ator, p);
        const r = await inserirItem(trx, totem.unidadeId, linha, { pedidoId: p, produtoId: b.prato, quantidade: 1 }, { usuarioId: ator.usuarioId });
        const preco = await calcularPrecoDoItem(trx, b.prato, "loja", {});
        const falso = { ...preco, unitarioCentavos: 1, baseCentavos: 1 };
        await sql`UPDATE pedido_item SET unitario_centavos = 1, total_centavos = 1, preco = ${JSON.stringify(falso)}::jsonb WHERE id = ${r.itemId}`.execute(trx);
        await sql`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
          VALUES (${p}, ${resumoDaChaveDoCarrinho(chave)}, 'retirada', 1, 0, 0, 1, 'totem', ${totem.id})`.execute(trx);
      }),
    ).rejects.toThrow(/não é o da loja/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pedido WHERE chave = loja_chave_resumo(${chave})`.execute(db)).rows[0]!.n).toBe(0);
  });

  it("ALTO 2a: o papel do totem abre um pedido sem virar pedido do totem: recusado no fim da transação; nada aparece para a equipe", async () => {
    const autor = (await sql<{ id: number }>`SELECT id FROM totem_autor_tecnico()`.execute(db)).rows[0]!.id;
    const fantasmas = async () =>
      (await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido p WHERE p.aberto_por = ${autor} AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id)`.execute(db)).rows[0]!.n;
    const antes = await fantasmas();
    const b = await base("10");
    let pedidoId = 0;
    await expect(
      noPapelDoTotem(async (trx, ator) => {
        pedidoId = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${ator.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const linha = await travarPedido(trx, ator, pedidoId);
        await inserirItem(trx, totem.unidadeId, linha, { pedidoId, produtoId: b.prato, quantidade: 1 }, { usuarioId: ator.usuarioId });
      }),
    ).rejects.toThrow(/vira pedido do totem/);
    expect(await fantasmas()).toBe(antes);
    expect((await sql`SELECT 1 FROM pedido WHERE id = ${pedidoId}`.execute(db)).rows).toHaveLength(0);
    const supervisor = await atorDoCargo(db, "supervisor");
    for (const quem of [supervisor, caixa]) expect((await listarPedidosAbertos(db, quem)).some((p) => p.id === pedidoId), quem.login).toBe(false);
    expect((await painelDeContas(db, caixa)).some((p) => p.pedidoId === pedidoId)).toBe(false);
  });

  it("ALTO 2b: o papel do totem nunca muda o estado da rodada (nem nasce enviada): o envio é da gestão e do worker", async () => {
    await expect(
      noPapelDoTotem(async (trx, ator) => {
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${ator.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${p}, 1, ${ator.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`UPDATE pedido_rodada SET estado = 'enviada' WHERE id = ${r}`.execute(trx);
      }),
    ).rejects.toThrow(/não envia pedido para a cozinha/);
    await expect(
      noPapelDoTotem(async (trx, ator) => {
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${ator.usuarioId}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por) VALUES (${p}, 1, 'enviada', ${ator.usuarioId})`.execute(trx);
      }),
    ).rejects.toThrow(/não envia pedido para a cozinha/);
  });

  it("ALTO 2c: num pedido do autor do totem largado sem pedido do totem (de outra transação), o papel do totem não põe nada", async () => {
    const b = await base("10");
    const autor = (await sql<{ id: number }>`SELECT id FROM totem_autor_tecnico()`.execute(db)).rows[0]!.id;
    // Largado por outra transação (aqui, o dono do banco: o gatilho 2a vale só para o papel do totem).
    const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${autor}) RETURNING id`.execute(db)).rows[0]!.id;
    const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${p}, 1, ${autor}) RETURNING id`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${p}, 2, ${autor})`.execute(totemDb)).rejects.toThrow(/só mexe no próprio pedido/);
    await expect(
      sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por) VALUES (${r}, ${b.prato}, 1, '{}'::jsonb, ${autor})`.execute(totemDb),
    ).rejects.toThrow(/só mexe no próprio pedido/);
    await expect(sql`INSERT INTO estoque_reserva (rodada_id, expira_em, por) VALUES (${r}, now() + interval '5 minutes', ${autor})`.execute(totemDb)).rejects.toThrow(
      /só mexe no próprio pedido/,
    );
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${p}, 'cancelado', ${gerente.usuarioId})`.execute(db);
  });

  it("MÉDIO 3: o papel do totem não cria item de estoque com quantidade ou valor; só vazio", async () => {
    const ing = (await salvarIngrediente(db, gerente, { nome: nome("Sal"), unidadeBase: "g", area: "cozinha" })).id;
    await expect(sql`INSERT INTO estoque_item (ingrediente_id, quantidade, valor_centavos) VALUES (${ing}, 500, 9999)`.execute(totemDb)).rejects.toThrow(negado);
    await sql`INSERT INTO estoque_item (ingrediente_id) VALUES (${ing}) ON CONFLICT (ingrediente_id) DO NOTHING`.execute(totemDb);
    expect((await sql<{ q: string; v: string }>`SELECT quantidade::text AS q, valor_centavos::text AS v FROM estoque_item WHERE ingrediente_id = ${ing}`.execute(db)).rows[0]).toEqual({ q: "0.0000", v: "0" });
    expect(await conferirEstoque(db)).toEqual([]);
  });

  it("MÉDIO 4 (S6; 3ª revisão, BAIXO 4): o pedido do totem pago não vai para a cozinha com falta no estoque, mesmo sem a liberação gravada", async () => {
    const b = await base("1");
    const cob = await pagar(corpo(b.prato, 1));
    const x = await daCobranca(cob.cobrancaId);
    // A reserva solta e o caixa leva a última porção: no envio, falta.
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por)
      SELECT r.id, 'solta', ${gerente.usuarioId}::int FROM estoque_reserva r JOIN pedido_rodada d ON d.id = r.rodada_id WHERE d.pedido_id = ${x.pedido}`.execute(db);
    const salao = await abrirPedido(db, atendente, { tipo: "balcao" });
    const l = await lancarItem(db, atendente, { pedidoId: salao.pedidoId, produtoId: b.prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: salao.pedidoId, rodadaId: l.rodadaId });
    const rodada = (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${x.pedido}`.execute(db)).rows[0]!.id;
    await expect(
      db.transaction().execute(async (trx) => {
        // O pagamento confirmado (o que o aviso grava) e um envio que aceita a falta, com a recusa da liberação desligada SÓ
        // nesta transação. Depois do envio, a linha da liberação sai (o "nada se apaga" também desligado só aqui): sobra a
        // falta no movimento, que só o gatilho da ida para a cozinha (totem_rodada_sem_falta, no fim da transação) recusa.
        await sql`ALTER TABLE pedido_rodada_liberacao DISABLE TRIGGER pedido_rodada_liberacao_do_totem`.execute(trx);
        await sql`ALTER TABLE pedido_rodada_liberacao DISABLE TRIGGER pedido_rodada_liberacao_imutavel`.execute(trx);
        await sql`UPDATE loja_pagamento SET estado = 'pago', motivo = 'pago', id_pagamento = ${`SIM${randomUUID().replace(/-/g, "").slice(0, 20)}`}, valor_pago_centavos = valor_centavos,
          pago_em = clock_timestamp(), encerrado_em = clock_timestamp() WHERE id = ${cob.cobrancaId}`.execute(trx);
        await sql`INSERT INTO pedido_pagamento (pedido_id, sessao_id, forma, valor_centavos, chave, por, loja_pagamento_id)
          VALUES (${x.pedido}, NULL, 'pix', 2500, ${`loja-pagamento-${cob.cobrancaId}`}, NULL, ${cob.cobrancaId})`.execute(trx);
        const ator = await atorDoTotemTecnico(trx, totem.unidadeId);
        await enviarRodadaNaTrx(trx, ator, { pedidoId: x.pedido, rodadaId: rodada }, { id: gerente.usuarioId, nome: gerente.nome, cargo: "gerente_geral" });
        await sql`DELETE FROM pedido_rodada_liberacao WHERE rodada_id = ${rodada}`.execute(trx);
        // Os gatilhos voltam antes do fim da transação (a recusa vem no fim, pelo gatilho adiado).
        await sql`ALTER TABLE pedido_rodada_liberacao ENABLE TRIGGER pedido_rodada_liberacao_do_totem`.execute(trx);
        await sql`ALTER TABLE pedido_rodada_liberacao ENABLE TRIGGER pedido_rodada_liberacao_imutavel`.execute(trx);
        // O cenário é o certo: sem liberação, com falta no movimento.
        const cena = (await sql<{ lib: number; falta: number }>`SELECT
          (SELECT count(*)::int FROM pedido_rodada_liberacao WHERE rodada_id = ${rodada}) AS lib,
          (SELECT count(*)::int FROM estoque_movimento_item mi JOIN pedido_rodada r ON r.movimento_id = mi.movimento_id WHERE r.id = ${rodada} AND mi.faltou > 0) AS falta`.execute(trx)).rows[0]!;
        expect(cena).toEqual({ lib: 0, falta: 1 });
      }),
    ).rejects.toThrow(/só vai para a cozinha com todo o estoque/);
    expect(await efeitos(x.pedido)).toMatchObject({ baixas: 0, movimentos: 0, tickets: 0 });
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${salao.pedidoId}, 'cancelado', ${gerente.usuarioId}) ON CONFLICT DO NOTHING`.execute(db);
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
  });

  it("MÉDIO 4 (S14): o pedido do totem pago e na cozinha não conta como comanda aberta no fechamento do caixa", async () => {
    const b = await base("10");
    const antes = await comandasAbertasNoFechamento(db, totem.unidadeId);
    const cob = await pagar(corpo(b.prato, 1));
    await (await bancoPaga((await daCobranca(cob.cobrancaId)).txid!)).tratar();
    expect(await comandasAbertasNoFechamento(db, totem.unidadeId)).toBe(antes);
    // Uma comanda do balcão enviada conta (o filtro não esconde tudo).
    const salao = await abrirPedido(db, atendente, { tipo: "balcao" });
    const l = await lancarItem(db, atendente, { pedidoId: salao.pedidoId, produtoId: b.prato, quantidade: 1 });
    await enviarRodada(db, atendente, { pedidoId: salao.pedidoId, rodadaId: l.rodadaId });
    expect(await comandasAbertasNoFechamento(db, totem.unidadeId)).toBe(antes + 1);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${salao.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
  });

  it("MÉDIO 5: no máximo 2 cobranças esperando o Pix por totem também no banco (o código que pulasse o limite é recusado)", async () => {
    const b = await base("10");
    const c1 = await pagar(corpo(b.prato, 1));
    const c2 = await pagar(corpo(b.prato, 1));
    await pedidoDoTotemDireto(b.prato, "loja");
    const terceiro = (await sql<{ id: number }>`SELECT o.id FROM loja_pedido o WHERE o.totem_id = ${totem.id} AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)`.execute(db)).rows[0]!.id;
    await expect(sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${terceiro}, 'pix', 'simulador', 2500)`.execute(totemDb)).rejects.toThrow(
      /2 pedidos esperando o Pix/,
    );
    await cancelarNoTotem(totemDb, totem, c1.cobrancaId, pixDoTotem);
    await cancelarNoTotem(totemDb, totem, c2.cobrancaId, pixDoTotem);
  });
});


describe("3ª revisão do PR T2a: o preço por variação, a versão com os nomes, a reserva, o autor e o isolamento (papel erp_totem)", () => {
  type Item = { produtoId: number; quantidade?: number; escolha: Record<string, unknown>; preco: Record<string, unknown>; unitario?: number };
  type Gravado = { pedidoId: number; rodadaId: number; cobrancaId: number | null };
  let refri: { id: number; lata: number; grande: number };
  let suco: number;
  let lanche: number;
  let lancheComExtra: number;
  let bacon: number;
  let queijo: number;
  let combo: { id: number; lanche: { parte: number; opcao: number }; bebida: { parte: number; refri: number; suco: number } };
  let outroCombo: { parte: number; opcao: number };
  let autor: number;

  beforeAll(async () => {
    const r = await salvarProduto(db, gerente, { nome: nome("Refri"), categoriaId: cat, precoCentavos: 600, tamanhos: [{ nome: "Lata", acrescimoCentavos: 0 }, { nome: "600 ml", acrescimoCentavos: 300 }] });
    refri = { id: r.id, lata: r.tamanhos[0]!.id, grande: r.tamanhos[1]!.id };
    suco = (await salvarProduto(db, gerente, { nome: nome("Suco"), categoriaId: cat, precoCentavos: 900 })).id;
    lanche = (await salvarProduto(db, gerente, { nome: nome("X-Burguer"), categoriaId: cat, precoCentavos: 2500 })).id;
    // Um grupo com mínimo 1 e máximo 2 escolhas.
    const g = await salvarGrupoDeAdicionais(db, gerente, { nome: nome("Extra"), minimo: 1, maximo: 2, itens: [{ nome: "Bacon", precoCentavos: 500, maximoPorItem: 2 }, { nome: "Queijo", precoCentavos: 300 }] });
    bacon = g.itens[0]!.id;
    queijo = g.itens[1]!.id;
    lancheComExtra = (await salvarProduto(db, gerente, { nome: nome("X-Extra"), categoriaId: cat, precoCentavos: 2500, gruposAdicionais: [g.id] })).id;
    const c = await salvarProduto(db, gerente, {
      nome: nome("Combo X"),
      categoriaId: cat,
      precoCentavos: 3200,
      precoDeliveryCentavos: 3500,
      combo: {
        partes: [
          { nome: "Lanche", opcoes: [{ produtoId: lanche, acrescimoCentavos: 0 }] },
          { nome: "Bebida", opcoes: [{ produtoId: refri.id, tamanhoId: refri.lata, acrescimoCentavos: 0 }, { produtoId: suco, acrescimoCentavos: 300, acrescimoDeliveryCentavos: 400 }] },
        ],
      },
    });
    const [p0, p1] = c.combo!.partes;
    combo = { id: c.id, lanche: { parte: p0!.id, opcao: p0!.opcoes[0]!.id }, bebida: { parte: p1!.id, refri: p1!.opcoes[0]!.id, suco: p1!.opcoes[1]!.id } };
    const o = await salvarProduto(db, gerente, { nome: nome("Combo Y"), categoriaId: cat, precoCentavos: 100, combo: { partes: [{ nome: "A", opcoes: [{ produtoId: suco, acrescimoCentavos: 0 }] }] } });
    outroCombo = { parte: o.combo!.partes[0]!.id, opcao: o.combo!.partes[0]!.opcoes[0]!.id };
    autor = (await sql<{ id: number }>`SELECT id FROM totem_autor_tecnico()`.execute(db)).rows[0]!.id;
  });

  it("o cardápio manda o preço do cartão (decisão 0080): o menor à venda, com a escolha obrigatória mais barata", async () => {
    const itens = (await cardapioDoTotem(totemDb, totem, { pix: pixDoTotem })).itens;
    const cartao = (id: number) => itens.find((i) => i.id === id)?.cartao;
    // 25,00 + o Queijo (3,00), o obrigatório mais barato.
    expect(cartao(lancheComExtra)).toEqual({ precoCentavos: 2800, aPartirDe: true });
    // Lata ou 600 ml (+3,00): a partir da lata.
    expect(cartao(refri.id)).toEqual({ precoCentavos: 600, aPartirDe: true });
    // Combo na loja: o lanche e a bebida mais barata (a lata, +0); a bebida muda o preço.
    expect(cartao(combo.id)).toEqual({ precoCentavos: 3200, aPartirDe: true });
    expect(cartao(suco)).toEqual({ precoCentavos: 900, aPartirDe: false });
    // O preço base continua o do cadastro (a tela do produto soma as escolhas a partir dele).
    expect(itens.find((i) => i.id === lancheComExtra)?.precoCentavos).toBe(2500);
  });

  /** A versão do preço da LOJA que o domínio grava (o cálculo de verdade). */
  const precoDe = async (produtoId: number, escolha: Record<string, unknown>) => (await calcularPrecoDoItem(db, produtoId, "loja", escolha as never)) as unknown as Record<string, unknown>;
  const comboCom = (bebida: "refri" | "suco") => ({ combo: [{ parteId: combo.lanche.parte, opcaoId: combo.lanche.opcao }, { parteId: combo.bebida.parte, opcaoId: combo.bebida[bebida] }] });

  /**
   * Grava DIRETO no papel do totem (como um servidor do totem adulterado, sem o domínio), numa transação: o pedido, a rodada,
   * os itens com a escolha e a versão do preço dadas, o pedido do totem e a cobrança em "criando". `antes` roda no meio (antes
   * do pedido do totem), para mexer na reserva.
   */
  async function gravarComoTotem(itens: Item[], o: { cobrar?: boolean; antes?: (trx: Banco, g: { pedidoId: number; rodadaId: number }) => Promise<void> } = {}): Promise<Gravado> {
    return totemDb.transaction().execute(async (trx) => {
      const pedidoId = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
      const rodadaId = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${pedidoId}, 1, ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
      let soma = 0;
      for (const i of itens) {
        const q = i.quantidade ?? 1;
        const u = i.unitario ?? (i.preco.unitarioCentavos as number);
        soma += u * q;
        await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, unitario_centavos, total_centavos, preco)
          VALUES (${rodadaId}, ${i.produtoId}, ${q}, ${JSON.stringify(i.escolha)}::jsonb, ${autor}, ${u}, ${u * q}, ${JSON.stringify(i.preco)}::jsonb)`.execute(trx);
      }
      if (o.antes) await o.antes(trx, { pedidoId, rodadaId });
      const lo = (await sql<{ id: number }>`INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
        VALUES (${pedidoId}, ${`totem-${randomUUID()}`}, 'retirada', ${soma}, 0, 0, ${soma}, 'totem', ${totem.id}) RETURNING id`.execute(trx)).rows[0]!.id;
      const cobrancaId =
        o.cobrar === false ? null : (await sql<{ id: number }>`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${lo}, 'pix', 'simulador', ${soma}) RETURNING id`.execute(trx)).rows[0]!.id;
      return { pedidoId, rodadaId, cobrancaId };
    });
  }
  /** O caso certo passa (e é cancelado em seguida, para não contar nos 2 esperando o Pix). */
  async function aceito(itens: Item[]) {
    const g = await gravarComoTotem(itens);
    expect(g.cobrancaId).toEqual(expect.any(Number));
    await cancelarNoTotem(totemDb, totem, g.cobrancaId, pixDoTotem);
    return g;
  }
  const precoRecusado = /não é o da loja/;
  /** Uma reserva (com uma linha) gravada pelo papel do totem, na transação dada. */
  async function reservar(trx: Banco, rodadaId: number, item: number, o: { minutos?: number; por?: number } = {}) {
    const r = (await sql<{ id: number }>`INSERT INTO estoque_reserva (rodada_id, expira_em, por)
      VALUES (${rodadaId}, clock_timestamp() + make_interval(mins => ${o.minutos ?? 20}), ${o.por ?? autor}) RETURNING id`.execute(trx)).rows[0]!.id;
    await sql`INSERT INTO estoque_reserva_linha (reserva_id, item_id, area, quantidade) VALUES (${r}, ${item}, 'cozinha', 1)`.execute(trx);
    return r;
  }
  const reservasAtivas = async (rodadaId: number) =>
    (await sql<{ n: number }>`SELECT count(*)::int AS n FROM estoque_reserva r WHERE r.rodada_id = ${rodadaId} AND r.expira_em > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)`.execute(db)).rows[0]!.n;
  const rodadaDe = async (pedidoId: number) => (await sql<{ id: number }>`SELECT id FROM pedido_rodada WHERE pedido_id = ${pedidoId}`.execute(db)).rows[0]!.id;
  const reservaDe = async (pedidoId: number) =>
    (await sql<{ id: number }>`SELECT r.id FROM estoque_reserva r JOIN pedido_rodada d ON d.id = r.rodada_id WHERE d.pedido_id = ${pedidoId} ORDER BY r.id DESC LIMIT 1`.execute(db)).rows[0]!.id;

  it("MÉDIO 1, tamanho: o 600 ml no preço dele passa; no preço da lata, ou sem tamanho, recusado", async () => {
    const certo = await precoDe(refri.id, { tamanhoId: refri.grande });
    expect(certo.unitarioCentavos).toBe(900);
    await aceito([{ produtoId: refri.id, escolha: { tamanhoId: refri.grande }, preco: certo }]);
    const daLata = await precoDe(refri.id, { tamanhoId: refri.lata });
    await expect(gravarComoTotem([{ produtoId: refri.id, escolha: { tamanhoId: refri.grande }, preco: daLata }])).rejects.toThrow(precoRecusado);
    await expect(gravarComoTotem([{ produtoId: refri.id, escolha: { tamanhoId: refri.grande }, preco: { ...certo, unitarioCentavos: 600 }, unitario: 600 }])).rejects.toThrow(precoRecusado);
    await expect(gravarComoTotem([{ produtoId: refri.id, escolha: {}, preco: daLata }])).rejects.toThrow(precoRecusado);
  });

  it("MÉDIO 1, adicional: dentro do mínimo e do máximo do grupo passa; de graça, abaixo do mínimo ou acima do máximo, recusado", async () => {
    const umBacon = await precoDe(lancheComExtra, { adicionais: [{ id: bacon, quantidade: 1 }] });
    expect(umBacon.unitarioCentavos).toBe(3000);
    await aceito([{ produtoId: lancheComExtra, escolha: { adicionais: [{ id: bacon, quantidade: 1 }] }, preco: umBacon }]);
    // O máximo do grupo (2 escolhas: bacon e queijo).
    const noMaximo = await precoDe(lancheComExtra, { adicionais: [{ id: bacon, quantidade: 1 }, { id: queijo, quantidade: 1 }] });
    expect(noMaximo.unitarioCentavos).toBe(3300);
    await aceito([{ produtoId: lancheComExtra, escolha: { adicionais: [{ id: bacon, quantidade: 1 }, { id: queijo, quantidade: 1 }] }, preco: noMaximo }]);
    // O bacon de graça (o item no preço do lanche sem nada).
    const deGraca = { ...umBacon, unitarioCentavos: 2500, adicionais: [{ ...(umBacon.adicionais as object[])[0]!, unitarioCentavos: 0, totalCentavos: 0 }] };
    await expect(gravarComoTotem([{ produtoId: lancheComExtra, escolha: { adicionais: [{ id: bacon, quantidade: 1 }] }, preco: deGraca }])).rejects.toThrow(precoRecusado);
    // Abaixo do mínimo (nenhum adicional, no preço do lanche sem nada).
    await expect(gravarComoTotem([{ produtoId: lancheComExtra, escolha: { adicionais: [] }, preco: { ...umBacon, unitarioCentavos: 2500, adicionais: [] } }])).rejects.toThrow(precoRecusado);
    // Acima do máximo (3 escolhas no grupo de no máximo 2), com a conta certa dos três.
    const tres = { ...noMaximo, unitarioCentavos: 3800, adicionais: [{ ...(noMaximo.adicionais as object[])[0]!, quantidade: 2, totalCentavos: 1000 }, (noMaximo.adicionais as object[])[1]!] };
    await expect(gravarComoTotem([{ produtoId: lancheComExtra, escolha: { adicionais: [{ id: bacon, quantidade: 2 }, { id: queijo, quantidade: 1 }] }, preco: tres }])).rejects.toThrow(precoRecusado);
  });

  it("MÉDIO 1, combo: com o acréscimo da opção passa; no preço da outra opção, com a parte de outro combo ou faltando parte, recusado", async () => {
    const comSuco = await precoDe(combo.id, comboCom("suco"));
    expect(comSuco.unitarioCentavos).toBe(3500);
    await aceito([{ produtoId: combo.id, escolha: comboCom("suco"), preco: comSuco }]);
    const comRefri = await precoDe(combo.id, comboCom("refri"));
    await expect(gravarComoTotem([{ produtoId: combo.id, escolha: comboCom("suco"), preco: comRefri }])).rejects.toThrow(precoRecusado);
    await expect(
      gravarComoTotem([{ produtoId: combo.id, escolha: comboCom("suco"), preco: { ...comSuco, unitarioCentavos: 3200, combo: (comSuco.combo as object[]).map((x) => ({ ...x, acrescimoCentavos: 0 })) } }]),
    ).rejects.toThrow(precoRecusado);
    const comOutraParte = { combo: [{ parteId: combo.lanche.parte, opcaoId: combo.lanche.opcao }, { parteId: outroCombo.parte, opcaoId: outroCombo.opcao }] };
    await expect(gravarComoTotem([{ produtoId: combo.id, escolha: comOutraParte, preco: comRefri }])).rejects.toThrow(precoRecusado);
    const faltaParte = { combo: [{ parteId: combo.lanche.parte, opcaoId: combo.lanche.opcao }] };
    await expect(gravarComoTotem([{ produtoId: combo.id, escolha: faltaParte, preco: { ...comRefri, combo: (comRefri.combo as object[]).slice(0, 1) } }])).rejects.toThrow(precoRecusado);
  });

  it("BAIXO 6: a versão do preço tem os nomes do banco: o produto da parte, a parte, o tamanho e o adicional trocados, recusados", async () => {
    const comSuco = await precoDe(combo.id, comboCom("suco"));
    const partes = comSuco.combo as { produtoId: number; produto: string; parte: string }[];
    // O suco gravado como se fosse o lanche (o preço certo; a equipe veria outro produto no detalhe).
    const trocado = { ...comSuco, combo: partes.map((x) => (x.produtoId === suco ? { ...x, produtoId: lanche, produto: "X-Burguer" } : x)) };
    await expect(gravarComoTotem([{ produtoId: combo.id, escolha: comboCom("suco"), preco: trocado }])).rejects.toThrow(precoRecusado);
    await expect(gravarComoTotem([{ produtoId: combo.id, escolha: comboCom("suco"), preco: { ...comSuco, combo: partes.map((x) => ({ ...x, produto: "Outro" })) } }])).rejects.toThrow(precoRecusado);
    await expect(gravarComoTotem([{ produtoId: combo.id, escolha: comboCom("suco"), preco: { ...comSuco, combo: partes.map((x) => ({ ...x, parte: "Outra" })) } }])).rejects.toThrow(precoRecusado);
    const grande = await precoDe(refri.id, { tamanhoId: refri.grande });
    await expect(
      gravarComoTotem([{ produtoId: refri.id, escolha: { tamanhoId: refri.grande }, preco: { ...grande, tamanho: { ...(grande.tamanho as object), nome: "2 litros" } } }]),
    ).rejects.toThrow(precoRecusado);
    const umBacon = await precoDe(lancheComExtra, { adicionais: [{ id: bacon, quantidade: 1 }] });
    await expect(
      gravarComoTotem([{ produtoId: lancheComExtra, escolha: { adicionais: [{ id: bacon, quantidade: 1 }] }, preco: { ...umBacon, adicionais: [{ ...(umBacon.adicionais as object[])[0]!, nome: "Picanha" }] } }]),
    ).rejects.toThrow(precoRecusado);
    // O certo passa (a recusa acima é dos nomes).
    await aceito([{ produtoId: combo.id, escolha: comboCom("suco"), preco: comSuco }]);
  });

  it("MÉDIO 2 (S2, S7): o totem não reserva no pedido cancelado e não solta a reserva do pedido de outro totem que espera o Pix", async () => {
    const b = await base("10");
    const c = await pagar(corpo(b.prato, 1));
    await cancelarNoTotem(totemDb, totem, c.cobrancaId, pixDoTotem);
    const cancelada = await rodadaDe((await daCobranca(c.cobrancaId)).pedido);
    await expect(totemDb.transaction().execute((trx) => reservar(trx, cancelada, b.item, { minutos: 20 }))).rejects.toThrow(/só mexe no próprio pedido/);
    expect(await reservasAtivas(cancelada)).toBe(0);
    // O pedido de OUTRO totem esperando o Pix: a reserva dele fica.
    const outro = await novoTotem();
    const d = await pagar(corpo(b.prato, 1), outro);
    const doOutro = (await daCobranca(d.cobrancaId)).pedido;
    await expect(sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${await reservaDe(doOutro)}, 'solta', ${autor})`.execute(totemDb)).rejects.toThrow(/só mexe no próprio pedido/);
    expect(await reservasAtivas(await rodadaDe(doOutro))).toBe(1);
    // O cancelar de verdade (a cobrança deixa de esperar o Pix e, na mesma transação, a reserva é solta) continua passando.
    await cancelarNoTotem(totemDb, outro, d.cobrancaId, pixDoTotem);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("MÉDIO 2 (S8): o pedido do totem sem a cobrança é recusado no fim da transação; nada fica reservado", async () => {
    const b = await base("5");
    const certo = await precoDe(b.prato, {});
    await expect(
      gravarComoTotem([{ produtoId: b.prato, quantidade: 5, escolha: {}, preco: certo }], { cobrar: false, antes: async (trx, g) => void (await reservar(trx, g.rodadaId, b.item)) }),
    ).rejects.toThrow(/com a cobrança/);
    expect(await saldos(b)).toEqual({ F: 5, R: 0, L: 5 });
  });

  it("MÉDIO 2 (S4, S5): o autor é sempre o técnico do totem: na rodada, no item, no histórico, na reserva e no fim da reserva", async () => {
    const b = await base("10");
    const certo = await precoDe(b.prato, {});
    const autorFalso = /autor técnico do totem/;
    const pedidoNovo = async (trx: Banco) => (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
    const rodadaNova = async (trx: Banco, por = autor) => (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${await pedidoNovo(trx)}, 1, ${por}) RETURNING id`.execute(trx)).rows[0]!.id;
    await expect(totemDb.transaction().execute((trx) => rodadaNova(trx, gerente.usuarioId))).rejects.toThrow(autorFalso);
    await expect(
      totemDb.transaction().execute(async (trx) => {
        await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, unitario_centavos, total_centavos, preco)
          VALUES (${await rodadaNova(trx)}, ${b.prato}, 1, '{}'::jsonb, ${gerente.usuarioId}, 2500, 2500, ${JSON.stringify(certo)}::jsonb)`.execute(trx);
      }),
    ).rejects.toThrow(autorFalso);
    await expect(
      totemDb.transaction().execute(async (trx) => {
        await sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por) VALUES (${await rodadaNova(trx)}, NULL, 'aberta', ${gerente.usuarioId})`.execute(trx);
      }),
    ).rejects.toThrow(autorFalso);
    await expect(totemDb.transaction().execute(async (trx) => reservar(trx, await rodadaNova(trx), b.item, { por: gerente.usuarioId }))).rejects.toThrow(autorFalso);
    await expect(
      totemDb.transaction().execute(async (trx) => {
        const r = await reservar(trx, await rodadaNova(trx), b.item);
        await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${r}, 'solta', ${gerente.usuarioId})`.execute(trx);
      }),
    ).rejects.toThrow(autorFalso);
    // Num pedido do totem gravado, o histórico falso da rodada também (S5).
    const c = await pagar(corpo(b.prato, 1));
    const rodada = await rodadaDe((await daCobranca(c.cobrancaId)).pedido);
    await expect(sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por) VALUES (${rodada}, 'aberta', 'aberta', ${gerente.usuarioId})`.execute(totemDb)).rejects.toThrow(autorFalso);
    // O horário é sempre o do banco: o totem não grava a coluna "em".
    await expect(sql`INSERT INTO pedido_rodada_evento (rodada_id, de, para, por, em) VALUES (${rodada}, 'aberta', 'aberta', ${autor}, now() - interval '1 day')`.execute(totemDb)).rejects.toThrow(negado);
    await cancelarNoTotem(totemDb, totem, c.cobrancaId, pixDoTotem);
  });

  it("MÉDIO 2: a reserva do totem dura no máximo 25 minutos, não muda de prazo, é uma por rodada e a linha só entra na reserva nova", async () => {
    const b = await base("10");
    const certo = await precoDe(b.prato, {});
    await expect(
      gravarComoTotem([{ produtoId: b.prato, escolha: {}, preco: certo }], { antes: async (trx, g) => void (await reservar(trx, g.rodadaId, b.item, { minutos: 26 })) }),
    ).rejects.toThrow(/no máximo 25 minutos/);
    const ok = await gravarComoTotem([{ produtoId: b.prato, escolha: {}, preco: certo }], { antes: async (trx, g) => void (await reservar(trx, g.rodadaId, b.item, { minutos: 24 })) });
    await cancelarNoTotem(totemDb, totem, ok.cobrancaId, pixDoTotem);
    // Um pedido do totem esperando o Pix, com a reserva do "Pagar".
    const c = await pagar(corpo(b.prato, 1));
    const pedido = (await daCobranca(c.cobrancaId)).pedido;
    const rodada = await rodadaDe(pedido);
    const reserva = await reservaDe(pedido);
    await expect(sql`UPDATE estoque_reserva SET expira_em = expira_em + interval '30 minutes' WHERE id = ${reserva}`.execute(totemDb)).rejects.toThrow(/não pode ser alterad/);
    await expect(totemDb.transaction().execute((trx) => reservar(trx, rodada, b.item, { minutos: 10 }))).rejects.toThrow(/só mexe no próprio pedido/);
    await expect(sql`INSERT INTO estoque_reserva_linha (reserva_id, item_id, area, quantidade) VALUES (${reserva}, ${b.item}, 'cozinha', 5)`.execute(totemDb)).rejects.toThrow(/só mexe no próprio pedido/);
    expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
    // 4ª revisão (MÉDIO, V2 e V3): o pedido que espera o Pix NÃO reserva de novo, nem sem reserva ativa (a gerência soltou, ou
    // a reserva venceu): só a transação do "Pagar" reserva. Uma reserva curta, de tudo, também não.
    await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) VALUES (${reserva}, 'solta', ${gerente.usuarioId})`.execute(db);
    expect(await reservasAtivas(rodada)).toBe(0);
    for (const minutos of [24, 1])
      await expect(totemDb.transaction().execute((trx) => reservar(trx, rodada, b.item, { minutos }))).rejects.toThrow(/só mexe no próprio pedido/);
    expect(await reservasAtivas(rodada)).toBe(0);
    // Uma reserva ativa por rodada, também dentro da transação do "Pagar".
    await expect(
      gravarComoTotem([{ produtoId: b.prato, escolha: {}, preco: certo }], {
        antes: async (trx, g) => {
          await reservar(trx, g.rodadaId, b.item, { minutos: 20 });
          await reservar(trx, g.rodadaId, b.item, { minutos: 20 });
        },
      }),
    ).rejects.toThrow(/só mexe no próprio pedido/);
    await cancelarNoTotem(totemDb, totem, c.cobrancaId, pixDoTotem);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("MÉDIO 2: o totem não muda o pedido depois de aberto (nem o horário de abertura, nem o de outra pessoa; o pedido é imutável)", async () => {
    const b = await base("10");
    const c = await pagar(corpo(b.prato, 1));
    const pedido = (await daCobranca(c.cobrancaId)).pedido;
    await expect(sql`UPDATE pedido SET aberto_em = aberto_em - interval '1 day' WHERE id = ${pedido}`.execute(totemDb)).rejects.toThrow(/não pode ser alterad/);
    const salao = await abrirPedido(db, atendente, { tipo: "balcao" });
    await expect(sql`UPDATE pedido SET aberto_em = aberto_em - interval '1 day' WHERE id = ${salao.pedidoId}`.execute(totemDb)).rejects.toThrow(/não pode ser alterad/);
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${salao.pedidoId}, 'cancelado', ${gerente.usuarioId})`.execute(db);
    await cancelarNoTotem(totemDb, totem, c.cobrancaId, pixDoTotem);
  });

  it("MÉDIO 3: fora de READ COMMITTED o totem não grava: três cobranças juntas em REPEATABLE READ, nenhuma; nem o pedido", async () => {
    const b = await base("10");
    for (let i = 0; i < 3; i++) await pedidoDoTotemDireto(b.prato, "loja");
    const semCobranca = (await sql<{ id: number; pedido_id: number }>`SELECT o.id, o.pedido_id FROM loja_pedido o WHERE o.totem_id = ${totem.id}
      AND NOT EXISTS (SELECT 1 FROM loja_pagamento lp WHERE lp.loja_pedido_id = o.id)`.execute(db)).rows;
    expect(semCobranca).toHaveLength(3);
    const juntos = await Promise.allSettled(
      semCobranca.map((o) =>
        totemDb.transaction().setIsolationLevel("repeatable read").execute(async (trx) => {
          await sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${o.id}, 'pix', 'simulador', 2500)`.execute(trx);
          await sql`SELECT pg_sleep(0.3)`.execute(trx);
        }),
      ),
    );
    expect(juntos.map((x) => x.status)).toEqual(["rejected", "rejected", "rejected"]);
    for (const x of juntos) expect(String((x as PromiseRejectedResult).reason)).toMatch(/READ COMMITTED/);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM loja_pagamento lp JOIN loja_pedido o ON o.id = lp.loja_pedido_id WHERE o.totem_id = ${totem.id}`.execute(db)).rows[0]!.n).toBe(0);
    // Em SERIALIZABLE também; e o pedido (a rodada e os itens) idem.
    await expect(
      totemDb.transaction().setIsolationLevel("serializable").execute(async (trx) => {
        await sql`INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos) VALUES (${semCobranca[0]!.id}, 'pix', 'simulador', 2500)`.execute(trx);
      }),
    ).rejects.toThrow(/READ COMMITTED/);
    await expect(
      totemDb.transaction().setIsolationLevel("repeatable read").execute(async (trx) => {
        const p = (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
        await sql`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${p}, 1, ${autor})`.execute(trx);
      }),
    ).rejects.toThrow(/só em READ COMMITTED/);
    for (const o of semCobranca) await sql`INSERT INTO pedido_fim (pedido_id, situacao, por) VALUES (${o.pedido_id}, 'cancelado', ${gerente.usuarioId})`.execute(db);
  });

  it("4ª revisão, MÉDIO (V1): o totem não estica o prazo do Pix: no máximo 16 minutos da gravação da cobrança; o Pix de 15 min passa", async () => {
    const b = await base("10");
    const prazoLongo = /no máximo 15 minutos/;
    // O "Pagar" de verdade: o Pix de 15 minutos passou pelo mesmo gatilho.
    const c = await pagar(corpo(b.prato, 1));
    const lp = (await sql<{ minutos: number }>`SELECT extract(epoch FROM expira_em - criado_em)::float / 60 AS minutos FROM loja_pagamento WHERE id = ${c.cobrancaId}`.execute(db)).rows[0]!;
    expect(lp.minutos).toBeGreaterThan(14);
    expect(lp.minutos).toBeLessThanOrEqual(16);
    for (const prazo of ["365 days", "17 minutes"])
      await expect(
        sql`UPDATE loja_pagamento SET expira_em = criado_em + ${prazo}::interval WHERE id = ${c.cobrancaId}`.execute(totemDb),
      ).rejects.toThrow(prazoLongo);
    await cancelarNoTotem(totemDb, totem, c.cobrancaId, pixDoTotem);
    // De "criando" para "aguardando" com um Pix de 1 ano (sem o domínio): recusado; de 15 minutos, passa.
    const g = await gravarComoTotem([{ produtoId: b.prato, escolha: {}, preco: await precoDe(b.prato, {}) }]);
    const pix15 = await pixDoTotem.criarCobranca({ valorCentavos: 2500, validadeSegundos: 900, descricao: "teste" });
    await expect(
      sql`UPDATE loja_pagamento SET estado = 'aguardando', txid = ${pix15.txid}, copia_e_cola = ${pix15.copiaECola}, expira_em = now() + interval '365 days' WHERE id = ${g.cobrancaId}`.execute(totemDb),
    ).rejects.toThrow(prazoLongo);
    await sql`UPDATE loja_pagamento SET estado = 'aguardando', txid = ${pix15.txid}, copia_e_cola = ${pix15.copiaECola}, expira_em = ${pix15.expiraEm} WHERE id = ${g.cobrancaId}`.execute(totemDb);
    expect((await daCobranca(g.cobrancaId!)).estado).toBe("aguardando");
    await cancelarNoTotem(totemDb, totem, g.cobrancaId, pixDoTotem);
    expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
  });

  it("4ª revisão, BAIXO 1: o totem não grava o horário da rodada nem do item (criada_em, lancado_em): é sempre o do banco", async () => {
    const b = await base("10");
    const certo = await precoDe(b.prato, {});
    const pedidoNovo = async (trx: Banco) => (await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, aberto_por) VALUES (${totem.unidadeId}, 'balcao', 'loja', ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
    await expect(
      totemDb.transaction().execute(async (trx) => {
        await sql`INSERT INTO pedido_rodada (pedido_id, numero, criada_por, criada_em) VALUES (${await pedidoNovo(trx)}, 1, ${autor}, now() - interval '30 days')`.execute(trx);
      }),
    ).rejects.toThrow(negado);
    const comItem = async (trx: Banco, lancado: boolean) => {
      const r = (await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, criada_por) VALUES (${await pedidoNovo(trx)}, 1, ${autor}) RETURNING id`.execute(trx)).rows[0]!.id;
      return lancado
        ? sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, lancado_em, unitario_centavos, total_centavos, preco)
            VALUES (${r}, ${b.prato}, 1, '{}'::jsonb, ${autor}, now() - interval '30 days', 2500, 2500, ${JSON.stringify(certo)}::jsonb)`.execute(trx)
        : (await sql<{ id: number }>`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, escolha, lancado_por, unitario_centavos, total_centavos, preco)
            VALUES (${r}, ${b.prato}, 1, '{}'::jsonb, ${autor}, 2500, 2500, ${JSON.stringify(certo)}::jsonb) RETURNING id`.execute(trx)).rows[0]!.id;
    };
    await expect(totemDb.transaction().execute((trx) => comItem(trx, true))).rejects.toThrow(negado);
    await expect(
      totemDb.transaction().execute(async (trx) => {
        const item = (await comItem(trx, false)) as number;
        await sql`UPDATE pedido_item SET lancado_em = now() - interval '30 days' WHERE id = ${item}`.execute(trx);
      }),
    ).rejects.toThrow(negado);
    // O "Pagar" de verdade grava os horários do banco.
    const c = await pagar(corpo(b.prato, 1));
    // O encerramento da cobrança também é na hora do banco (o "Cancelar" de verdade, abaixo, passa).
    await expect(
      sql`UPDATE loja_pagamento SET estado = 'falhou', motivo = 'cobranca_encerrada', encerrado_em = now() - interval '30 days' WHERE id = ${c.cobrancaId}`.execute(totemDb),
    ).rejects.toThrow(/só a hora do banco/);
    const h = (await sql<{ ok: boolean }>`SELECT bool_and(r.criada_em > now() - interval '1 minute' AND i.lancado_em > now() - interval '1 minute') AS ok
      FROM pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id WHERE r.pedido_id = ${(await daCobranca(c.cobrancaId)).pedido}`.execute(db)).rows[0]!;
    expect(h.ok).toBe(true);
    await cancelarNoTotem(totemDb, totem, c.cobrancaId, pixDoTotem);
  });

  it("BAIXO 5: com a permissão de gravar a quantidade aberta, o gatilho do item do estoque ainda recusa estoque com quantidade ou valor", async () => {
    const ing = (await salvarIngrediente(db, gerente, { nome: nome("Pimenta"), unidadeBase: "g", area: "cozinha" })).id;
    for (const valores of [sql`500, 0`, sql`0, 9999`]) {
      // Só nesta transação (desfeita no fim): a permissão aberta e o papel do totem.
      await expect(
        db.transaction().execute(async (trx) => {
          await sql`GRANT INSERT (quantidade, valor_centavos) ON estoque_item TO erp_totem`.execute(trx);
          await sql`SET LOCAL ROLE erp_totem`.execute(trx);
          await sql`INSERT INTO estoque_item (ingrediente_id, quantidade, valor_centavos) VALUES (${ing}, ${valores})`.execute(trx);
          throw new Error("o item do estoque com quantidade ou valor foi aceito");
        }),
      ).rejects.toThrow(/não muda o estoque/);
    }
    expect((await sql`SELECT 1 FROM estoque_item WHERE ingrediente_id = ${ing}`.execute(db)).rows).toHaveLength(0);
  });
});

describe("a batida do T1b (FOR SHARE no totem) e o Pagar ao mesmo tempo (PR 440 já na main)", () => {
  it("a batida que segura a trava de leitura do totem não trava o Pagar; os dois gravam", async () => {
    const b = await base("10");

    const batida = totemDb.transaction().execute(async (trx) => {
      const r = (await sql<{ gravado: boolean }>`SELECT gravado FROM totem_batimento(${totem.tokenResumo})`.execute(trx)).rows[0];
      await sql`SELECT pg_sleep(1.5)`.execute(trx);
      return { r, fim: Date.now() };
    });
    await new Promise((ok) => setTimeout(ok, 200));
    const cob = await pagar(corpo(b.prato, 1));
    const pagou = Date.now();
    const { r, fim } = await batida;
    expect(r).toEqual({ gravado: true });
    expect(pagou).toBeLessThan(fim);
    expect((await daCobranca(cob.cobrancaId)).estado).toBe("aguardando");
    await cancelarNoTotem(totemDb, totem, cob.cobrancaId, pixDoTotem);
  });

  it("revogar no meio da batida e do Pagar: sem impasse; o Pagar passa antes da revogação ou é recusado, nunca grava depois dela", { timeout: 60_000 }, async () => {
    for (let volta = 0; volta < 3; volta++) {
      const t = await novoTotem();
      const b = await base("10");
      const batida = totemDb.transaction().execute(async (trx) => {
        await sql`SELECT gravado FROM totem_batimento(${t.tokenResumo})`.execute(trx);
        await sql`SELECT pg_sleep(0.6)`.execute(trx);
      });
      await new Promise((ok) => setTimeout(ok, 100));
      const [pagou, revogou, bateu] = await Promise.allSettled([pagar(corpo(b.prato, 1), t), revogarTotem(db, gerente, t.id), batida]);
      expect(revogou.status).toBe("fulfilled");
      expect(bateu.status).toBe("fulfilled");
      const quando = (await sql<{ revogado_em: Date; criado_em: Date | null }>`SELECT t.revogado_em, (SELECT o.criado_em FROM loja_pedido o WHERE o.totem_id = t.id) AS criado_em
        FROM totem t WHERE t.id = ${t.id}`.execute(db)).rows[0]!;
      expect(quando.revogado_em).not.toBeNull();
      if (pagou.status === "fulfilled") {
        // O Pagar pegou a trava de leitura do totem antes: a revogação esperou o commit dele (H49: o pedido feito segue).
        expect(quando.criado_em).not.toBeNull();
        await cancelarNoTotem(totemDb, t, pagou.value.cobrancaId, pixDoTotem).catch(() => undefined);
        // Revogado: o cancelar pelo aparelho não acha mais o totem; a gerência solta e cancela.
        await sql`INSERT INTO estoque_reserva_fim (reserva_id, situacao, por) SELECT r.id, 'solta', ${gerente.usuarioId}::int FROM estoque_reserva r
          JOIN pedido_rodada d ON d.id = r.rodada_id JOIN loja_pedido o ON o.pedido_id = d.pedido_id WHERE o.totem_id = ${t.id}
            AND NOT EXISTS (SELECT 1 FROM estoque_reserva_fim f WHERE f.reserva_id = r.id)`.execute(db);
      } else {
        expect(String(pagou.reason)).toMatch(/revogado|não pareado|Totem/);
        expect(quando.criado_em).toBeNull();
      }
      expect(String(pagou.status === "rejected" ? pagou.reason : "")).not.toMatch(/deadlock|impasse/);
      expect((await sql`SELECT * FROM totem_batimento(${t.tokenResumo})`.execute(totemDb)).rows).toEqual([]);
    }
  });
});

describe("espera máxima do estoque no Pagar do totem (plano G3, PR 5; decisão 0027); a confirmação do Pix não tem", () => {
  it("trava presa além da espera: o Pagar recusa \"Toque em Pagar de novo\" sem pedido, reserva nem cobrança; a mesma chave depois cobra uma vez; a confirmação espera e passa", async () => {
    vi.stubEnv("ERP_ESPERA_ESTOQUE_MS", "200");
    try {
      const b = await base("10");
      /** Outra conexão prende a linha do item até `soltar` (ou por `ms`). */
      const prender = async (ms?: number) => {
        let soltar!: () => void;
        const solto = new Promise<void>((ok) => (soltar = ok));
        let pronto!: () => void;
        const presa = new Promise<void>((ok) => (pronto = ok));
        const fim = db.transaction().execute(async (trx) => {
          await sql`SELECT id FROM estoque_item WHERE id = ${b.item} FOR UPDATE`.execute(trx);
          pronto();
          await (ms === undefined ? solto : new Promise((ok) => setTimeout(ok, ms)));
        });
        await presa;
        // Num objeto: devolver a promessa direto faria o `await prender()` esperar a trava acabar.
        return { fim, soltar };
      };
      const c = corpo(b.prato, 1);
      const conta = async () =>
        (
          await sql<{ pedidos: number; cobrancas: number; reservas: number }>`SELECT (SELECT count(*)::int FROM pedido) AS pedidos,
            (SELECT count(*)::int FROM loja_pagamento) AS cobrancas, (SELECT count(*)::int FROM estoque_reserva) AS reservas`.execute(db)
        ).rows[0]!;
      const antes = await conta();
      let presa = await prender();
      try {
        const e = await erroDe(pagar(c));
        expect([e.codigo, e.message, e.dados]).toEqual(["conflito", "Muitos pedidos ao mesmo tempo com este item. Toque em Pagar de novo.", { motivo: "estoque_ocupado" }]);
        expect(e.message).toBe(ESTOQUE_OCUPADO_NO_PAGAR);
        expect(await conta()).toEqual(antes);
        expect((await sql`SELECT 1 FROM loja_pedido WHERE chave = ${resumoDaChaveDoCarrinho(c.chave)}`.execute(db)).rows).toEqual([]);
      } finally {
        presa.soltar();
        await presa.fim;
      }
      expect(await saldos(b)).toEqual({ F: 10, R: 0, L: 10 });
      // "Toque em Pagar de novo": a mesma chave cobra uma vez; tocada de novo, a mesma cobrança.
      const cob = await pagar(c);
      expect((await pagar(c)).cobrancaId).toBe(cob.cobrancaId);
      const x = await daCobranca(cob.cobrancaId);
      expect(await saldos(b)).toEqual({ F: 10, R: 1, L: 9 });
      expect((await conta()).cobrancas).toBe(antes.cobrancas + 1);
      // A confirmação do Pix (aviso do banco) NUNCA tem espera máxima: com a linha presa por 1,2 s (6x a espera), espera e passa.
      const { tratar } = await bancoPaga(x.txid!);
      presa = await prender(1200);
      const t0 = performance.now();
      expect((await tratar()).resultados).toEqual(["pago"]);
      expect(performance.now() - t0).toBeGreaterThan(600);
      await presa.fim;
      expect(await efeitos(x.pedido)).toMatchObject({ baixas: 1, movimentos: 1, tickets: 1 });
      expect(await saldos(b)).toEqual({ F: 9, R: 0, L: 9 });
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("o caso 1 da revisão do PR 758 no totem (cada adicional uma vez)", () => {
  it("mínimo 2 e só o Molho A ('até 2 vezes') à venda: o totem não monta, o produto está esgotado", async () => {
    const p = await produtoComDoisMolhos(db, gerente, { categoriaId: cat, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    expect((await cardapioDoTotem(totemDb, totem, { pix: pixDoTotem })).itens.find((i) => i.id === p.id)?.situacao).toBe("esgotado");
  });
});

describe("2ª revisão do PR 758: o lanche dos 2 molhos dentro de um combo, no totem", () => {
  it("o combo e a opção à venda no cardápio, e a revisão do Pagar deixa pagar", async () => {
    const lanche = await produtoComDoisMolhos(db, gerente, { categoriaId: cat, tipoProducaoId: chapa, tempoPreparoMin: 10 });
    const combo = await comboComOLanche(db, gerente, lanche.id, { categoriaId: cat });
    const item = (await cardapioDoTotem(totemDb, totem, { pix: pixDoTotem })).itens.find((i) => i.id === combo.id)!;
    expect(item.situacao).toBe("disponivel");
    expect(item.escolhas?.combo?.[0]?.opcoes[0]?.vendavel).toBe(true);
    const rev = await revisarNoTotem(totemDb, totem, { modo: "aqui", itens: [{ produtoId: combo.id, quantidade: 1, escolha: combo.escolha }] }, { pix: pixDoTotem });
    expect(rev.itens[0]?.problema).toBeNull();
    expect(rev.podePagar).toBe(true);
  });
});
