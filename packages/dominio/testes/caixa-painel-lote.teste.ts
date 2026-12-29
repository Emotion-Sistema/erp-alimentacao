/**
 * O painel do caixa em lote (G4 do teste de carga de 25/12/2026, docs/portao3/carga-2026-12-25.md), contra PostgreSQL real:
 * `calcularContas` (todas as contas de uma vez) dá EXATAMENTE a conta de `calcularConta` (um pedido por vez), campo a campo
 * e centavo a centavo, em mais de 40 pedidos variados (mesa, balcão, retirada, online com entrega e retirada, desconto do
 * caixa em porcentagem, valor e cortesia, desconto tirado, funcionário, convênio da empresa e da pessoa, Clube na mesa,
 * prêmio do Clube, prêmio desfeito, taxa de serviço, divisão, pago em parte, misto, troco, estorno, item cancelado em parte e
 * por inteiro, tudo cancelado, item marcado sem enviar, conta pedida, entregue); o painel novo dá o mesmo que o painel de
 * antes (conta por conta), e o número de consultas do painel não cresce com o número de contas abertas.
 * O Clube na mesa, o prêmio do Clube, o desconto de funcionário e o pedido online são gravados direto no banco (com os
 * gatilhos desligados só nessa gravação): o teste confere a conta, não o caminho de cada um, que tem os testes dele.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, type Banco } from "@erp/banco";
import {
  SENHA_DE_TESTE,
  abrirCaixa,
  abrirPedido,
  aplicarConvenio,
  aplicarDesconto,
  calcularConta,
  calcularContas,
  cancelarItemEnviado,
  cpfFicticio,
  criarTerminal,
  criarUsuario,
  dividirConta,
  enviarRodada,
  estornarPagamento,
  lancarItem,
  marcarRodadaEntregue,
  painelDeContas,
  pedirConta,
  receberPagamento,
  salvarCategoria,
  salvarConvenio,
  salvarPessoaDoConvenio,
  salvarProduto,
  salvarTipoDeProducao,
  senhaDoPedido,
  situacaoDoCaixa,
  tentarFecharPedido,
  ultimaEntrega,
  type Ator,
  type ContaNoPainel,
} from "../src/index";
import { abrirBancoSoDoTeste, atorDoCargo, bancoDeTeste, contadorDeConsultas } from "./apoio";

let db: Banco;
/** O banco de teste da suíte: só para abrir e apagar o banco só deste arquivo (abaixo). */
let principal: Banco;
let fecharOBanco: () => Promise<void>;
let gerente: Ator;
let atendente: Ator;
let caixa: Ator;
let dono: Ator;
const s = randomUUID().slice(0, 6);
let n = 0;
const ch = () => `painel-lote-${s}-${++n}`;
const sup = { login: `lote.sup.${s}`, senha: SENHA_DE_TESTE };
/** Preços com centavos quebrados (333, 1999) para o arredondamento da porcentagem e do serviço aparecer. */
const PRECOS = [2990, 1500, 890, 4550, 1000, 333, 1999];
const prod: number[] = [];
const todos: number[] = [];
/** O pedido pago e entregue que ficou aberto: o painel novo o fecha (como o de antes). */
let pagoEntregueAberto = 0;
let convenioEmpresa: { id: number; pessoaId: number };
/** O pedido dividido duas vezes e o que pediu a conta duas vezes (o "último de cada pedido" no lote). */
let dividida2x = 0;
let pedida2x = 0;
let convenioPessoa: { id: number; pessoaId: number };
/** Os pedidos do filtro "tem Clube na mesa" (item 9) e o desconto do Clube na mesa que cada um tem de dar. */
const doFiltro: { nome: string; pedidoId: number; centavos: number }[] = [];
const CRACHA_EMPRESA = `EMP${s}`.toUpperCase();
const CRACHA_PESSOA = `PES${s}`.toUpperCase();

/** Grava direto no banco, sem os gatilhos (só para montar o que o caminho de verdade tem os próprios testes). */
const direto = <T>(fn: (trx: Banco) => Promise<T>) =>
  db.transaction().execute(async (trx) => {
    await sql`SET LOCAL session_replication_role = replica`.execute(trx);
    return fn(trx);
  });

/** Pedido com os itens enviados (índice do preço, quantidade). */
async function pedido(itens: [number, number][], como: { tipo?: "balcao" | "retirada" | "mesa"; mesa?: string; servico?: number } = {}) {
  let pedidoId: number;
  if (como.tipo === "mesa") {
    await sql`INSERT INTO pedido_fim (pedido_id, situacao, por)
      SELECT p.id, 'cancelado', ${gerente.usuarioId} FROM pedido p WHERE p.mesa = ${como.mesa!} AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db);
    pedidoId = (await abrirPedido(db, atendente, { tipo: "mesa", mesa: como.mesa! })).pedidoId;
    // A taxa de serviço da mesa, gravada direto (como no teste do Clube na mesa).
    if (como.servico !== undefined) await direto((trx) => sql`UPDATE pedido SET servico_porcento = ${como.servico} WHERE id = ${pedidoId}`.execute(trx));
  } else if (como.servico !== undefined) {
    pedidoId = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, aberto_por, servico_porcento) VALUES (${atendente.unidadeId}, 'balcao', ${atendente.usuarioId}, ${como.servico}) RETURNING id`.execute(db)
    ).rows[0]!.id;
  } else pedidoId = (await abrirPedido(db, atendente, como.tipo === "retirada" ? { tipo: "retirada", nome: `Cliente ${s} ${++n}` } : { tipo: "balcao" })).pedidoId;
  todos.push(pedidoId);
  let rodadaId = 0;
  const itemIds: number[] = [];
  for (const [i, quantidade] of itens) {
    const r = await lancarItem(db, atendente, { pedidoId, produtoId: prod[i]!, quantidade });
    rodadaId = r.rodadaId;
    itemIds.push(r.itemId);
  }
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { pedidoId, rodadaId, itemIds };
}

/** Uma segunda rodada enviada no mesmo pedido. */
async function maisUmaRodada(pedidoId: number, itens: [number, number][]) {
  let rodadaId = 0;
  const itemIds: number[] = [];
  for (const [i, quantidade] of itens) {
    const r = await lancarItem(db, atendente, { pedidoId, produtoId: prod[i]!, quantidade });
    rodadaId = r.rodadaId;
    itemIds.push(r.itemId);
  }
  await enviarRodada(db, atendente, { pedidoId, rodadaId });
  return { rodadaId, itemIds };
}

const desconto = (pedidoId: number, d: Record<string, unknown>) => aplicarDesconto(db, caixa, { pedidoId, motivo: "Teste do painel", autorizacao: sup, chave: ch(), ...d });
const pagar = (pedidoId: number, forma: string, valorCentavos: number, extra: Record<string, unknown> = {}) =>
  receberPagamento(db, caixa, { pedidoId, forma, valorCentavos, chave: ch(), ...(forma === "dinheiro" ? { recebidoCentavos: valorCentavos } : {}), ...(forma === "credito" || forma === "debito" ? { bandeira: "Visa", comprovante: `${100000 + ++n}` } : {}), ...extra });
const cancelar = (pedidoId: number, itemId: number, quantidade = 1) =>
  cancelarItemEnviado(db, gerente, { pedidoId, pedidoItemId: itemId, quantidade, materialServe: false, motivoTipo: "outro", motivo: "Cliente desistiu", chave: ch() });
const entregar = (pedidoId: number, rodadaId: number) => marcarRodadaEntregue(db, atendente, { pedidoId, rodadaId });
const quitar = async (pedidoId: number) => pagar(pedidoId, "pix", (await calcularConta(db, pedidoId)).saldoCentavos);

/** O desconto do Clube pelo app na mesa, como o envio o grava (pedido_item_clube): a parte de cada item, em pontos-base. */
async function clubeNaMesa(itens: { itemId: number; pb: number; quantidade: number; teto?: number | null }[]) {
  await direto(async (trx) => {
    const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(trx)).rows[0]!.id;
    for (const x of itens)
      await sql`INSERT INTO pedido_item_clube (pedido_item_id, link_id, conta_id, versao_id, desconto_pb, teto_centavos, quantidade)
        VALUES (${x.itemId}, ${900_000_000 + ++n}, ${conta}, 1, ${x.pb}, ${x.teto ?? null}, ${x.quantidade})`.execute(trx);
  });
}
/**
 * Um celular de membro ligado à comanda (mesa_sessao_clube) e, se pedido, um presente do Clube usado num item dele pelo
 * celular (clube_presente_uso, com o item marcado sem desconto do Clube: desconto_pb 0) e o desconto do Clube em outros itens.
 * Pedidos para o filtro "tem Clube na mesa" do lote (PR do item 9): o lote só chama a função do Clube para esses.
 */
async function celularNaMesa(pedidoId: number, o: { presente?: { itemId: number; centavos: number; desfeito?: boolean }; clube?: { itemId: number; pb: number }[] } = {}) {
  await direto(async (trx) => {
    const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(trx)).rows[0]!.id;
    const link = (
      await sql<{ id: number }>`INSERT INTO mesa_sessao_clube (sessao_id, pedido_id, conta_id) VALUES (${900_000_000 + ++n}, ${pedidoId}, ${conta}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    if (o.presente) {
      const unit = (await sql<{ u: number }>`SELECT unitario_centavos AS u FROM pedido_item WHERE id = ${o.presente.itemId}`.execute(trx)).rows[0]!.u;
      await sql`INSERT INTO pedido_item_clube (pedido_item_id, link_id, conta_id, versao_id, desconto_pb, quantidade) VALUES (${o.presente.itemId}, ${link}, ${conta}, NULL, 0, 1)`.execute(trx);
      await sql`INSERT INTO clube_presente_uso (presente_id, conta_id, pedido_item_id, unitario_centavos, desconto_centavos, percentual_pb, mesa_link_id, desfeito_em)
        VALUES (1, ${conta}, ${o.presente.itemId}, ${unit}, ${Math.min(o.presente.centavos, unit)}, 1000, ${link}, ${o.presente.desfeito ? new Date(Date.now() + 1000) : null})`.execute(trx);
    }
    for (const x of o.clube ?? [])
      await sql`INSERT INTO pedido_item_clube (pedido_item_id, link_id, conta_id, versao_id, desconto_pb, quantidade) VALUES (${x.itemId}, ${link}, ${conta}, 1, ${x.pb}, 1)`.execute(trx);
  });
}
/** Um prêmio do Clube trocado por pontos na comanda (clube_resgate_item); `desfeito`: a troca foi desfeita. */
async function premioNaComanda(pedidoId: number, itemId: number, desfeito = false) {
  await direto(async (trx) => {
    await sql`INSERT INTO clube_resgate_item (pedido_item_id, pedido_id, premio_id, premio_versao_id, pontos, valor_centavos)
      VALUES (${itemId}, ${pedidoId}, 1, 1, 40, 1000)`.execute(trx);
    if (desfeito) {
      const conta = (await sql<{ id: number }>`INSERT INTO cliente_conta DEFAULT VALUES RETURNING id`.execute(trx)).rows[0]!.id;
      await sql`INSERT INTO clube_ponto_movimento (conta_id, tipo, pontos, pedido_item_id, por) VALUES (${conta}, 'resgate_desfeito', 40, ${itemId}, ${gerente.usuarioId})`.execute(trx);
    }
  });
}
/** Pedido da loja online, liberado ou não, com o desconto, o prêmio e a taxa de entrega gravados no "Pagar". */
async function online(o: { receber: "retirada" | "entrega"; enviado: boolean; itens: [number, number][]; desconto?: number; tipo?: string; resgate?: number; taxa?: number; pago?: boolean }) {
  return direto(async (trx) => {
    const pedidoId = (
      await sql<{ id: number }>`INSERT INTO pedido (unidade_id, tipo, canal, nome, aberto_por) VALUES (${atendente.unidadeId}, 'retirada', 'delivery', ${`Online ${s} ${++n}`}, ${gerente.usuarioId}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    const rodada = (
      await sql<{ id: number }>`INSERT INTO pedido_rodada (pedido_id, numero, estado, criada_por, enviada_por, enviada_em)
        VALUES (${pedidoId}, 1, ${o.enviado ? "enviada" : "aberta"}, ${gerente.usuarioId}, ${o.enviado ? gerente.usuarioId : null}, ${o.enviado ? new Date() : null}) RETURNING id`.execute(trx)
    ).rows[0]!.id;
    let subtotal = 0;
    for (const [i, q] of o.itens) {
      subtotal += PRECOS[i]! * q;
      await sql`INSERT INTO pedido_item (rodada_id, produto_id, quantidade, unitario_centavos, total_centavos, preco, origem, lancado_por)
        VALUES (${rodada}, ${prod[i]!}, ${q}, ${PRECOS[i]!}, ${PRECOS[i]! * q}, '{}'::jsonb, 'atendente', ${gerente.usuarioId})`.execute(trx);
    }
    // As regras da tabela (os CHECK valem com os gatilhos desligados): o total sem o prêmio, que os pontos pagam.
    const total = subtotal + (o.taxa ?? 0) - (o.desconto ?? 0);
    const conv = o.tipo === "convenio" ? convenioEmpresa : null;
    await sql`INSERT INTO loja_pedido (pedido_id, chave, receber, bairro_id, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, desconto_tipo, total_centavos,
        resgate_pontos, resgate_centavos, clube_versao_id, clube_presente_id, convenio_id, convenio_pessoa_id)
      VALUES (${pedidoId}, ${`lote-${s}-${++n}`}, ${o.receber}, ${o.receber === "entrega" ? 1 : null}, ${subtotal}, ${o.taxa ?? 0}, ${o.desconto ?? 0}, ${o.tipo ?? null}, ${total},
        ${o.resgate ? 40 : 0}, ${o.resgate ?? 0}, ${o.tipo === "clube" ? 1 : null}, ${o.tipo === "presente" ? 1 : null}, ${conv?.id ?? null}, ${conv?.pessoaId ?? null})`.execute(trx);
    if (o.pago) await sql`INSERT INTO pedido_pagamento (pedido_id, forma, valor_centavos, chave, loja_pagamento_id) VALUES (${pedidoId}, 'pix', ${total}, ${ch()}, ${900_000_000 + ++n})`.execute(trx);
    todos.push(pedidoId);
    return pedidoId;
  });
}

async function convenio(quemPaga: "empresa" | "pessoa", regra: Record<string, unknown>, cracha: string): Promise<{ id: number; pessoaId: number }> {
  const c = await salvarConvenio(db, dono, {
    regras: {
      empresa: `Empresa lote ${s} ${++n}`,
      cnpj: null,
      contato: null,
      ativo: true,
      vigenciaInicio: "2026-01-01",
      vigenciaFim: null,
      desconto: regra,
      categorias: null,
      dias: [0, 1, 2, 3, 4, 5, 6],
      horario: null,
      identificacao: "codigo",
      quemPaga,
      limite: null,
      canais: ["salao", "balcao", "retirada"],
      unidadesOnline: 1,
    },
  });
  const pessoas = await salvarPessoaDoConvenio(db, dono, { convenioId: c.id, nome: `Pessoa lote ${s} ${quemPaga}`, codigo: cracha });
  return { id: c.id, pessoaId: pessoas.find((p) => p.nome === `Pessoa lote ${s} ${quemPaga}`)!.id };
}

/** Os mais de 40 pedidos. */
async function montarOsPedidos() {
  // Comanda simples: balcão, retirada, mesa (com a taxa de serviço da mesa).
  await pedido([[0, 1]]);
  await pedido([[1, 2], [2, 3], [5, 1]]);
  await pedido([[3, 1], [4, 2]], { tipo: "retirada" });
  await pedido([[0, 1], [6, 2]], { tipo: "mesa", mesa: "m1" });
  // Desconto do caixa: porcentagem (com resto), valor, cortesia, tirado, trocado (vale o último), na mesa com serviço.
  const pct = await pedido([[5, 3], [6, 1]]);
  await desconto(pct.pedidoId, { tipo: "porcento", porcento: 7 });
  const val = await pedido([[0, 2], [5, 1]], { servico: 13 });
  await desconto(val.pedidoId, { tipo: "valor", valorCentavos: 777 });
  const cort = await pedido([[1, 3], [2, 1]]);
  await desconto(cort.pedidoId, { tipo: "cortesia", itens: [{ itemId: cort.itemIds[0]!, quantidade: 1 }, { itemId: cort.itemIds[1]!, quantidade: 1 }] });
  const cortCancelada = await pedido([[1, 2], [4, 1]]);
  await desconto(cortCancelada.pedidoId, { tipo: "cortesia", itens: [{ itemId: cortCancelada.itemIds[0]!, quantidade: 2 }] });
  await cancelar(cortCancelada.pedidoId, cortCancelada.itemIds[0]!);
  const tirado = await pedido([[3, 1]]);
  await desconto(tirado.pedidoId, { tipo: "porcento", porcento: 10 });
  await desconto(tirado.pedidoId, { tipo: "nenhum" });
  const trocado = await pedido([[3, 1], [6, 1]]);
  await desconto(trocado.pedidoId, { tipo: "porcento", porcento: 5 });
  await desconto(trocado.pedidoId, { tipo: "valor", valorCentavos: 1500 });
  const mesaDesc = await pedido([[5, 1], [6, 1], [2, 1]], { tipo: "mesa", mesa: "m2", servico: 10 });
  await desconto(mesaDesc.pedidoId, { tipo: "porcento", porcento: 10 });
  // Desconto de funcionário (15%, gravado como o caixa grava).
  const func = await pedido([[0, 1], [5, 2]]);
  await direto(
    (trx) => sql`INSERT INTO pedido_desconto (pedido_id, tipo, porcento, motivo, autorizado_por, funcionario_id, chave, por)
      VALUES (${func.pedidoId}, 'funcionario', 15, 'Funcionário do teste, 15%', ${atendente.usuarioId}, ${atendente.usuarioId}, ${ch()}, ${caixa.usuarioId})`.execute(trx),
  );
  // Convênio: pago pela empresa (10%, com parte na fatura), pago pela pessoa (R$ 8,00), item do convênio cancelado depois,
  // e o nome da pessoa mudado depois (a conta mostra o nome de quando entrou).
  const convE = await pedido([[0, 1], [5, 1]]);
  await aplicarConvenio(db, caixa, { pedidoId: convE.pedidoId, convenioId: convenioEmpresa.id, identificacao: { codigo: CRACHA_EMPRESA }, itens: [{ itemId: convE.itemIds[0]!, quantidade: 1 }, { itemId: convE.itemIds[1]!, quantidade: 1 }], chave: ch() });
  await pagar(convE.pedidoId, "fatura_empresa", 1000);
  const convP = await pedido([[3, 1]], { tipo: "retirada" });
  await aplicarConvenio(db, caixa, { pedidoId: convP.pedidoId, convenioId: convenioPessoa.id, identificacao: { codigo: CRACHA_PESSOA }, itens: [{ itemId: convP.itemIds[0]!, quantidade: 1 }], chave: ch() });
  const convC = await pedido([[0, 1], [1, 2]]);
  await aplicarConvenio(db, caixa, { pedidoId: convC.pedidoId, convenioId: convenioPessoa.id, identificacao: { codigo: CRACHA_PESSOA }, itens: [{ itemId: convC.itemIds[1]!, quantidade: 2 }], chave: ch() });
  await cancelar(convC.pedidoId, convC.itemIds[1]!);
  await salvarPessoaDoConvenio(db, dono, { convenioId: convenioPessoa.id, pessoaId: convenioPessoa.pessoaId, nome: `Pessoa lote ${s} renomeada` });
  // Pagamentos: em parte, misto quitado (pago esperando a entrega), troco, estorno (em parte e da conta paga: reaberta).
  const parte = await pedido([[0, 1], [1, 1]]);
  await pagar(parte.pedidoId, "pix", 1234);
  const misto = await pedido([[3, 1], [5, 1]]);
  await pagar(misto.pedidoId, "credito", 2000);
  await pagar(misto.pedidoId, "dinheiro", 4550 + 333 - 2000);
  const troco = await pedido([[2, 2]]);
  await receberPagamento(db, caixa, { pedidoId: troco.pedidoId, forma: "dinheiro", valorCentavos: 500, recebidoCentavos: 2000, chave: ch() });
  const est = await pedido([[0, 1]]);
  const pgEst = await pagar(est.pedidoId, "pix", 1000);
  await estornarPagamento(db, caixa, { pagamentoId: pgEst.pagamentos[0]!.id, motivo: "Cliente pagou de novo", autorizacao: sup });
  await pagar(est.pedidoId, "debito", 500);
  const reaberta = await pedido([[1, 1]]);
  const pgR = await quitar(reaberta.pedidoId);
  await estornarPagamento(db, caixa, { pagamentoId: pgR.pagamentos[0]!.id, motivo: "Pagou na mesa errada", autorizacao: sup });
  // Item tirado: em parte, por inteiro, tudo; item marcado sem ir para a cozinha.
  const emParte = await pedido([[1, 3], [2, 1]]);
  await cancelar(emParte.pedidoId, emParte.itemIds[0]!, 2);
  const inteiro = await pedido([[1, 1], [2, 1]]);
  await cancelar(inteiro.pedidoId, inteiro.itemIds[0]!);
  const tudo = await pedido([[4, 1]]);
  await cancelar(tudo.pedidoId, tudo.itemIds[0]!);
  const semEnviar = await pedido([[0, 1]]);
  await lancarItem(db, atendente, { pedidoId: semEnviar.pedidoId, produtoId: prod[1]!, quantidade: 2 });
  // Situação: conta pedida, entregue, entregue e conta pedida, duas rodadas com uma entregue, pago e entregue aberto.
  const pedida = await pedido([[0, 1]], { tipo: "mesa", mesa: "m3" });
  await pedirConta(db, atendente, { pedidoId: pedida.pedidoId });
  const entregue = await pedido([[3, 1]]);
  await entregar(entregue.pedidoId, entregue.rodadaId);
  const ambos = await pedido([[1, 1]], { tipo: "retirada" });
  await entregar(ambos.pedidoId, ambos.rodadaId);
  await pedirConta(db, atendente, { pedidoId: ambos.pedidoId });
  const duas = await pedido([[0, 1]]);
  await entregar(duas.pedidoId, duas.rodadaId);
  await maisUmaRodada(duas.pedidoId, [[2, 1]]);
  const duasEntregues = await pedido([[0, 1]]);
  await entregar(duasEntregues.pedidoId, duasEntregues.rodadaId);
  const r2 = await maisUmaRodada(duasEntregues.pedidoId, [[5, 2]]);
  await entregar(duasEntregues.pedidoId, r2.rodadaId);
  const pe = await pedido([[4, 1]]);
  await quitar(pe.pedidoId);
  // O Entregue gravado sem o fechamento (como uma queda entre gravar e fechar): o painel fecha.
  await direto((trx) => sql`INSERT INTO pedido_rodada_entregue (rodada_id, por) VALUES (${pe.rodadaId}, ${atendente.usuarioId})`.execute(trx));
  pagoEntregueAberto = pe.pedidoId;
  // Divisão: a conta inteira em 3 (com pagamento de uma pessoa), por item em valor e porcentagem, com desconto e serviço,
  // e a regra por valor que deixou de fechar (item cancelado depois).
  const div = await pedido([[0, 1], [1, 1], [5, 1]]);
  await dividirConta(db, caixa, { pedidoId: div.pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Beto", "Caio"], pesos: null }], chave: ch() });
  await pagar(div.pedidoId, "pix", 1000, { pagador: "Beto" });
  const divItem = await pedido([[3, 1], [1, 2], [6, 1]]);
  await dividirConta(db, caixa, {
    pedidoId: divItem.pedidoId,
    regras: [
      { itemId: divItem.itemIds[0]!, modo: "valor", pagadores: ["Ana", "Beto"], pesos: [3000, 1550] },
      { itemId: divItem.itemIds[1]!, modo: "porcento", pagadores: ["Ana", "Caio"], pesos: [3333, 6667] },
      { itemId: null, modo: "iguais", pagadores: ["Ana", "Beto", "Caio"], pesos: null },
    ],
    chave: ch(),
  });
  const divMesa = await pedido([[5, 3], [0, 1]], { tipo: "mesa", mesa: "m4", servico: 10 });
  await desconto(divMesa.pedidoId, { tipo: "porcento", porcento: 10 });
  await dividirConta(db, caixa, { pedidoId: divMesa.pedidoId, regras: [{ itemId: divMesa.itemIds[0]!, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() });
  const divRevisar = await pedido([[1, 2], [2, 1]]);
  await dividirConta(db, caixa, { pedidoId: divRevisar.pedidoId, regras: [{ itemId: divRevisar.itemIds[0]!, modo: "valor", pagadores: ["Ana", "Beto"], pesos: [2000, 1000] }], chave: ch() });
  await cancelar(divRevisar.pedidoId, divRevisar.itemIds[0]!);
  // Dividida duas vezes: vale a última divisão (com pagamento da primeira, que continua cabendo).
  const divDuas = await pedido([[0, 1], [1, 2]]);
  await dividirConta(db, caixa, { pedidoId: divDuas.pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() });
  await pagar(divDuas.pedidoId, "pix", 500, { pagador: "Ana" });
  await dividirConta(db, caixa, {
    pedidoId: divDuas.pedidoId,
    regras: [
      { itemId: divDuas.itemIds[0]!, modo: "valor", pagadores: ["Ana", "Caio"], pesos: [1000, 1990] },
      { itemId: null, modo: "iguais", pagadores: ["Ana", "Beto", "Caio"], pesos: null },
    ],
    chave: ch(),
  });
  dividida2x = divDuas.pedidoId;
  // Pediu a conta duas vezes (com mais uma rodada enviada entre as duas): vale a última hora.
  const pedidaDuas = await pedido([[2, 1]], { tipo: "retirada" });
  await pedirConta(db, atendente, { pedidoId: pedidaDuas.pedidoId });
  await new Promise((r) => setTimeout(r, 20));
  await maisUmaRodada(pedidaDuas.pedidoId, [[5, 1]]);
  await pedirConta(db, atendente, { pedidoId: pedidaDuas.pedidoId });
  pedida2x = pedidaDuas.pedidoId;
  // Clube na mesa: 10% nos itens do membro, com teto, item do membro cancelado em parte, com divisão.
  const clube = await pedido([[3, 1], [4, 1], [2, 1]], { tipo: "mesa", mesa: "m5", servico: 10 });
  await clubeNaMesa([{ itemId: clube.itemIds[0]!, pb: 1000, quantidade: 1 }, { itemId: clube.itemIds[1]!, pb: 1000, quantidade: 1 }]);
  const clubeTeto = await pedido([[3, 2], [6, 1]]);
  await clubeNaMesa([{ itemId: clubeTeto.itemIds[0]!, pb: 1500, quantidade: 2, teto: 999 }, { itemId: clubeTeto.itemIds[1]!, pb: 1500, quantidade: 1, teto: 999 }]);
  const clubeCancel = await pedido([[1, 3]]);
  await clubeNaMesa([{ itemId: clubeCancel.itemIds[0]!, pb: 1000, quantidade: 3 }]);
  await cancelar(clubeCancel.pedidoId, clubeCancel.itemIds[0]!);
  const clubeDiv = await pedido([[0, 1], [5, 1]]);
  await clubeNaMesa([{ itemId: clubeDiv.itemIds[0]!, pb: 1000, quantidade: 1 }]);
  await dividirConta(db, caixa, { pedidoId: clubeDiv.pedidoId, regras: [{ itemId: null, modo: "iguais", pagadores: ["Ana", "Beto"], pesos: null }], chave: ch() });
  // Prêmio do Clube na comanda: sozinho, com o Clube na mesa, desfeito, e pago em parte.
  const premio = await pedido([[4, 1], [0, 1]]);
  await premioNaComanda(premio.pedidoId, premio.itemIds[0]!);
  const premioClube = await pedido([[4, 1], [3, 1]]);
  await premioNaComanda(premioClube.pedidoId, premioClube.itemIds[0]!);
  await clubeNaMesa([{ itemId: premioClube.itemIds[1]!, pb: 1000, quantidade: 1 }]);
  const desfeito = await pedido([[4, 1], [2, 1]]);
  await premioNaComanda(desfeito.pedidoId, desfeito.itemIds[0]!, true);
  const premioPago = await pedido([[4, 1], [1, 1]]);
  await premioNaComanda(premioPago.pedidoId, premioPago.itemIds[0]!);
  await pagar(premioPago.pedidoId, "pix", 700);
  // Loja online: retirada com desconto do Clube e prêmio, paga; entrega com taxa (não entregue); antes da liberação; presente.
  await online({ receber: "retirada", enviado: true, itens: [[0, 1], [4, 1]], desconto: 299, tipo: "clube", resgate: 1000, pago: true });
  await online({ receber: "entrega", enviado: true, itens: [[3, 1], [1, 1]], taxa: 700, desconto: 455, tipo: "funcionario", pago: true });
  await online({ receber: "entrega", enviado: false, itens: [[1, 2]], taxa: 500, desconto: 300, tipo: "convenio" });
  await online({ receber: "retirada", enviado: true, itens: [[6, 1]], desconto: 400, tipo: "presente" });
  // O filtro "tem Clube na mesa" do lote (item 9): celular ligado sem nada marcado; presente na mesa; presente desfeito; presente
  // e Clube do mesmo membro (vale o maior); Clube na mesa com desconto do caixa por cima (a função não dá nada); Clube na mesa
  // com o item cancelado por inteiro.
  const soCelular = await pedido([[0, 1], [2, 1]], { tipo: "mesa", mesa: "m7" });
  await celularNaMesa(soCelular.pedidoId);
  const presenteMesa = await pedido([[3, 1], [1, 1]], { tipo: "mesa", mesa: "m8", servico: 10 });
  await celularNaMesa(presenteMesa.pedidoId, { presente: { itemId: presenteMesa.itemIds[1]!, centavos: 700 } });
  const presenteDesfeito = await pedido([[6, 1], [5, 1]]);
  await celularNaMesa(presenteDesfeito.pedidoId, { presente: { itemId: presenteDesfeito.itemIds[0]!, centavos: 500, desfeito: true } });
  const presenteEClube = await pedido([[0, 1], [3, 1], [4, 1]], { tipo: "mesa", mesa: "m9" });
  await celularNaMesa(presenteEClube.pedidoId, { presente: { itemId: presenteEClube.itemIds[2]!, centavos: 1000 }, clube: [{ itemId: presenteEClube.itemIds[0]!, pb: 1000 }, { itemId: presenteEClube.itemIds[1]!, pb: 1000 }] });
  const clubeEDesconto = await pedido([[3, 1], [1, 1]]);
  await clubeNaMesa([{ itemId: clubeEDesconto.itemIds[0]!, pb: 1000, quantidade: 1 }]);
  await desconto(clubeEDesconto.pedidoId, { tipo: "porcento", porcento: 20 });
  const clubeTudoCancelado = await pedido([[1, 1], [2, 1]]);
  await clubeNaMesa([{ itemId: clubeTudoCancelado.itemIds[0]!, pb: 1000, quantidade: 1 }]);
  await cancelar(clubeTudoCancelado.pedidoId, clubeTudoCancelado.itemIds[0]!);
  doFiltro.push(
    { nome: "só o celular", pedidoId: soCelular.pedidoId, centavos: 0 },
    { nome: "presente na mesa", pedidoId: presenteMesa.pedidoId, centavos: 700 },
    { nome: "presente desfeito", pedidoId: presenteDesfeito.pedidoId, centavos: 0 },
    // O Clube (10% de R$ 29,90 + R$ 45,50 = R$ 7,54) perde para o presente de R$ 10,00 do mesmo membro.
    { nome: "presente e Clube", pedidoId: presenteEClube.pedidoId, centavos: 1000 },
    { nome: "Clube com desconto do caixa", pedidoId: clubeEDesconto.pedidoId, centavos: 0 },
    { nome: "Clube com o item cancelado", pedidoId: clubeTudoCancelado.pedidoId, centavos: 0 },
  );
  // Mais algumas comandas comuns, misturadas.
  const m6 = await pedido([[1, 1], [2, 2], [5, 3]], { tipo: "mesa", mesa: "m6" });
  await pagar(m6.pedidoId, "pix", 999);
  await pedirConta(db, atendente, { pedidoId: m6.pedidoId });
  await pedido([[6, 3]], { servico: 10 });
  const misturado = await pedido([[0, 1], [1, 1]], { tipo: "retirada" });
  await desconto(misturado.pedidoId, { tipo: "valor", valorCentavos: 1 });
  await maisUmaRodada(misturado.pedidoId, [[5, 1]]);
  await cancelar(misturado.pedidoId, misturado.itemIds[1]!);
}

/** O painel de antes (até o PR do G4): conta por conta, com calcularConta e ultimaEntrega. A referência do painel novo. */
async function painelDeAntes(ator: Ator): Promise<ContaNoPainel[]> {
  const abertos = (
    await sql<{ id: number; tipo: "mesa" | "balcao" | "retirada"; aberto_em: Date }>`
      SELECT p.id, p.tipo, p.aberto_em FROM pedido p
      WHERE p.unidade_id = ${ator.unidadeId} AND p.canal = 'loja'
        AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)
        AND EXISTS (SELECT 1 FROM pedido_rodada r WHERE r.pedido_id = p.id AND r.estado = 'enviada')
        AND NOT EXISTS (SELECT 1 FROM loja_pedido o WHERE o.pedido_id = p.id)
      ORDER BY p.id LIMIT 300`.execute(db)
  ).rows;
  const saida: ContaNoPainel[] = [];
  for (const a of abertos) {
    let c = await calcularConta(db, a.id);
    if (c.quitada && c.entregue && (await tentarFecharPedido(db, a.id, ator.usuarioId, "pagamento.marcar_pago"))) continue;
    if (c.quitada && c.entregue) c = await calcularConta(db, a.id);
    const entregueEm = c.entregue ? await ultimaEntrega(db, a.id) : null;
    const situacao = c.quitada ? "pago_aguardando_entrega" : c.contaPedidaEm ? "conta_pedida" : c.entregue ? "aguardando_pagamento" : "em_atendimento";
    const desde = situacao === "conta_pedida" ? c.contaPedidaEm : situacao === "aguardando_pagamento" ? entregueEm : null;
    saida.push({ pedidoId: a.id, rotulo: c.rotulo, tipo: a.tipo, situacao, totalCentavos: c.totalCentavos, saldoCentavos: c.saldoCentavos, abertoEm: a.aberto_em.toISOString(), esperandoDesde: desde, senha: (await senhaDoPedido(db, a.id))?.texto ?? null });
  }
  const peso = { conta_pedida: 0, aguardando_pagamento: 0, em_atendimento: 1, pago_aguardando_entrega: 2 } as const;
  return saida.sort(
    (x, y) => peso[x.situacao] - peso[y.situacao] || (x.esperandoDesde ?? x.abertoEm).localeCompare(y.esperandoDesde ?? y.abertoEm) || x.pedidoId - y.pedidoId,
  );
}

beforeAll(async () => {
  // Um banco só deste arquivo (copiado do molde, com a semente): o painel mostra no máximo 300 contas abertas da loja, das
  // mais antigas para as mais novas, e na suíte inteira num banco só os outros arquivos deixam centenas de contas abertas (271
  // numa suíte local de 26/12/2026): as deste arquivo, as mais novas, ficavam de fora, e o "+10 contas" batia no teto.
  principal = bancoDeTeste();
  ({ isolado: db, fechar: fecharOBanco } = await abrirBancoSoDoTeste(principal, "painellote"));
  gerente = await atorDoCargo(db, "gerente_geral");
  atendente = await atorDoCargo(db, "atendente");
  dono = await atorDoCargo(db, "dono");
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Sup lote ${s}`, login: sup.login, senha: SENHA_DE_TESTE, cargo: "supervisor" });
  const login = `lote.cx.${s}`;
  await criarUsuario(db, gerente, { cpf: cpfFicticio(), nome: `Caixa lote ${s}`, login, senha: SENHA_DE_TESTE, cargo: "caixa" });
  caixa = await atorDoCargo(db, "caixa", login);
  const t = (await criarTerminal(db, gerente, { nome: `Lote ${s}` })).id;
  await abrirCaixa(db, caixa, { terminalId: t, fundo: { "5000": 2 }, checklist: (await situacaoDoCaixa(db, caixa)).checklist, chave: ch() });
  const cat = (await salvarCategoria(db, gerente, { nome: `Lote ${s}` })).id;
  const tipo = (await salvarTipoDeProducao(db, gerente, { nome: `Chapa lote ${s}`, area: "cozinha" })).id;
  for (const preco of PRECOS) prod.push((await salvarProduto(db, gerente, { nome: `Prod lote ${s} ${++n}`, categoriaId: cat, precoCentavos: preco, tipoProducaoId: tipo, tempoPreparoMin: 5 })).id);
  convenioEmpresa = await convenio("empresa", { tipo: "porcento", porcento: 10 }, CRACHA_EMPRESA);
  convenioPessoa = await convenio("pessoa", { tipo: "valor", valorCentavos: 800 }, CRACHA_PESSOA);
  await montarOsPedidos();
}, 180_000);

afterAll(async () => {
  // O banco só deste arquivo é apagado inteiro (os pedidos e o caixa dele não ficam para ninguém).
  await fecharOBanco?.();
  await principal.destroy();
});

describe("todas as contas de uma vez = a conta de cada pedido (G4)", () => {
  it("calcularContas dá, campo a campo, o mesmo de calcularConta em cada um dos pedidos (nem 1 centavo de diferença)", async () => {
    expect(todos.length).toBeGreaterThanOrEqual(40);
    const lote = await calcularContas(db, [...todos, todos[0]!, 2_147_483_000]);
    // O repetido conta uma vez; o que não existe fica fora.
    expect(lote.size).toBe(todos.length);
    expect(lote.has(2_147_483_000)).toBe(false);
    for (const id of todos) expect(lote.get(id), `pedido ${id}`).toStrictEqual(await calcularConta(db, id));
    // O que os pedidos cobrem (para o teste não ficar fraco sem perceber): cada caso aparece pelo menos uma vez.
    const contas = [...lote.values()];
    const tem = (f: (c: (typeof contas)[number]) => boolean) => contas.some(f);
    expect({
      mesa: tem((c) => c.rotulo !== "Mesa" && !c.rotulo.startsWith("Balcão") && !c.rotulo.startsWith("Retirada")),
      servico: tem((c) => c.servicoCentavos > 0),
      servicoComDescontoEDivisao: tem((c) => c.servicoCentavos > 0 && c.desconto !== null && c.divisao !== null),
      servicoComClube: tem((c) => c.servicoCentavos > 0 && (c.clubeDaMesaCentavos ?? 0) > 0),
      porcento: tem((c) => c.desconto?.tipo === "porcento"),
      valor: tem((c) => c.desconto?.tipo === "valor" && c.desconto.autorizadoPor !== "Clube E-MOTION" && c.desconto.autorizadoPor !== "Loja online (sistema)"),
      cortesia: tem((c) => c.desconto?.tipo === "cortesia"),
      funcionario: tem((c) => c.desconto?.tipo === "funcionario"),
      convenioEmpresa: tem((c) => c.desconto?.tipo === "convenio" && c.desconto.convenio.quemPaga === "empresa" && c.desconto.convenio.faturaDisponivelCentavos > 0),
      convenioPessoa: tem((c) => c.desconto?.tipo === "convenio" && c.desconto.convenio.quemPaga === "pessoa" && c.desconto.convenio.pessoa !== ""),
      clubeDaMesa: tem((c) => (c.clubeDaMesaCentavos ?? 0) > 0),
      premio: tem((c) => c.linhas.some((l) => l.premioDoClube)),
      online: tem((c) => c.desconto?.autorizadoPor === "Loja online (sistema)"),
      entregaOnline: tem((c) => c.entregaCentavos > 0),
      divisao: tem((c) => c.divisao !== null),
      revisar: tem((c) => c.divisaoParaRevisar),
      pagoEmParte: tem((c) => c.pagoCentavos > 0 && c.saldoCentavos > 0),
      estorno: tem((c) => c.pagamentos.some((p) => p.estorno !== null)),
      quitada: tem((c) => c.quitada),
      naoEnviados: tem((c) => c.naoEnviados > 0),
      contaPedida: tem((c) => c.contaPedidaEm !== null),
      entregue: tem((c) => c.entregue && c.linhas.length > 0),
      tudoCancelado: tem((c) => c.linhas.length === 0 && !c.desconto),
    }).toStrictEqual({
      mesa: true,
      servico: true,
      servicoComDescontoEDivisao: true,
      servicoComClube: true,
      porcento: true,
      valor: true,
      cortesia: true,
      funcionario: true,
      convenioEmpresa: true,
      convenioPessoa: true,
      clubeDaMesa: true,
      premio: true,
      online: true,
      entregaOnline: true,
      divisao: true,
      revisar: true,
      pagoEmParte: true,
      estorno: true,
      quitada: true,
      naoEnviados: true,
      contaPedida: true,
      entregue: true,
      tudoCancelado: true,
    });
  });

  it("Clube na mesa (item 9): o lote só chama a função do Clube para o pedido com celular ligado ou item marcado, e dá o mesmo", async () => {
    // Cada caso do filtro dá o desconto esperado, no lote igual a um por um (o teste acima compara o objeto inteiro).
    const lote = await calcularContas(db, doFiltro.map((x) => x.pedidoId));
    for (const x of doFiltro) {
      expect(lote.get(x.pedidoId)!.clubeDaMesaCentavos ?? 0, x.nome).toBe(x.centavos);
      expect(lote.get(x.pedidoId), x.nome).toStrictEqual(await calcularConta(db, x.pedidoId));
    }
    // Nenhum pedido sem celular ligado nem item marcado tem desconto pela função do banco (o atalho do lote não esconde nada).
    const escondidos = await sql<{ id: number }>`
      SELECT x.id FROM unnest(${todos}::int[]) AS x(id)
      WHERE EXISTS (SELECT 1 FROM clube_mesa_descontos(x.id))
        AND NOT EXISTS (SELECT 1 FROM mesa_sessao_clube l WHERE l.pedido_id = x.id)
        AND NOT EXISTS (SELECT 1 FROM pedido_rodada r JOIN pedido_item i ON i.rodada_id = r.id JOIN pedido_item_clube k ON k.pedido_item_id = i.id WHERE r.pedido_id = x.id)`.execute(db);
    expect(escondidos.rows).toEqual([]);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM unnest(${todos}::int[]) AS x(id) WHERE EXISTS (SELECT 1 FROM clube_mesa_descontos(x.id))`.execute(db)).rows[0]!.n).toBeGreaterThanOrEqual(6);
    // A impressão digital das funções do Clube na mesa (o texto delas, das migrações 0112 e 0115). Mudou? Uma migração mudou de
    // onde o desconto sai: confira o filtro PODE_TER_CLUBE_NA_MESA (caixa-conta.ts) antes de atualizar estes valores.
    const digitais = (
      await sql<{ f: string; d: string }>`SELECT proname AS f, md5(prosrc) AS d FROM pg_proc
        WHERE proname IN ('clube_mesa_descontos', 'clube_mesa_descontos_por_conta', 'clube_mesa_descontos_so_do_clube', 'clube_mesa_presentes_da_comanda') ORDER BY proname`.execute(db)
    ).rows;
    expect(digitais).toEqual([
      { f: "clube_mesa_descontos", d: "e5e3d4f709bca796b89a0e3302f3670d" },
      { f: "clube_mesa_descontos_por_conta", d: "f04417136327c1254a2257d974734fb5" },
      { f: "clube_mesa_descontos_so_do_clube", d: "2d97e914d1e4aff79ec992c19bc49559" },
      { f: "clube_mesa_presentes_da_comanda", d: "bf87f4db3860fa357bf4c086956eb20d" },
    ]);
  });

  it("o nome da pessoa do convênio é o de quando o convênio entrou na conta, no lote também", async () => {
    const comNome = [...(await calcularContas(db, todos)).values()].filter((c) => c.desconto?.tipo === "convenio" && c.desconto.convenio.quemPaga === "pessoa");
    expect(comNome.length).toBeGreaterThanOrEqual(2);
    for (const c of comNome) expect(c.desconto?.tipo === "convenio" && c.desconto.convenio.pessoa).toBe(`Pessoa lote ${s} pessoa`);
  });

  it("dividido duas vezes e conta pedida duas vezes: vale a última, no lote também", async () => {
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_divisao WHERE pedido_id = ${dividida2x}`.execute(db)).rows[0]!.n).toBe(2);
    expect((await sql<{ n: number }>`SELECT count(*)::int AS n FROM pedido_conta_pedida WHERE pedido_id = ${pedida2x}`.execute(db)).rows[0]!.n).toBe(2);
    const lote = await calcularContas(db, [dividida2x, pedida2x]);
    const div = lote.get(dividida2x)!;
    expect(div.divisao).toHaveLength(2);
    expect(div.pagadores.map((p) => p.pagador)).toStrictEqual(["Ana", "Caio", "Beto"]);
    const ultima = (await sql<{ em: Date }>`SELECT em FROM pedido_conta_pedida WHERE pedido_id = ${pedida2x} ORDER BY id DESC LIMIT 1`.execute(db)).rows[0]!.em;
    expect(lote.get(pedida2x)!.contaPedidaEm).toBe(ultima.toISOString());
    expect(div).toStrictEqual(await calcularConta(db, dividida2x));
    expect(lote.get(pedida2x)).toStrictEqual(await calcularConta(db, pedida2x));
  });

  it("numa foto só do banco: um pagamento gravado no meio da leitura do lote não aparece pela metade", async () => {
    const { pedidoId } = await pedido([[0, 1], [1, 1]]);
    const antes = await calcularConta(db, pedidoId);
    // Logo depois da 1ª consulta do lote, outra conexão recebe um pagamento (e a conta fica com outro saldo).
    let gravou = false;
    const espiao = db.withPlugin({
      transformQuery: (a) => a.node,
      transformResult: async (a) => {
        if (!gravou) {
          gravou = true;
          await pagar(pedidoId, "pix", 1000);
        }
        return a.result;
      },
    });
    const lote = (await calcularContas(espiao, [pedidoId])).get(pedidoId)!;
    expect(gravou).toBe(true);
    // O lote viu o momento de antes do pagamento, inteiro (sem o pagamento em nenhuma das consultas).
    expect(lote).toStrictEqual(antes);
    expect((await calcularConta(db, pedidoId)).saldoCentavos).toBe(antes.saldoCentavos - 1000);
  });

  it("dentro de uma transação de quem chama, o lote lê nela (e dá o mesmo)", async () => {
    const ids = todos.slice(0, 10);
    const fora = await calcularContas(db, ids);
    const dentro = await db.transaction().execute((trx) => calcularContas(trx, ids));
    expect(dentro).toStrictEqual(fora);
  });

  it("sem pedidos, nenhuma consulta ao banco", async () => {
    const c = contadorDeConsultas(db);
    expect((await calcularContas(c.banco, [])).size).toBe(0);
    expect(c.total()).toBe(0);
  });
});

describe("o painel do caixa em lote = o painel de antes", () => {
  it("as mesmas contas, na mesma ordem, com os mesmos valores e situações; o pago e entregue aberto é fechado e sai", async () => {
    const agora = await painelDeContas(db, caixa);
    expect(agora.some((x) => x.pedidoId === pagoEntregueAberto)).toBe(false);
    expect((await sql<{ situacao: string }>`SELECT situacao FROM pedido_fim WHERE pedido_id = ${pagoEntregueAberto}`.execute(db)).rows[0]?.situacao).toBe("fechado");
    const antes = await painelDeAntes(caixa);
    expect(agora).toStrictEqual(antes);
    // Os pedidos do teste que são do caixa (não os online) estão todos lá, e cada situação aparece.
    const doCaixa = (await sql<{ id: number }>`SELECT p.id FROM pedido p WHERE p.id = ANY(${todos}::int[]) AND p.canal = 'loja' AND NOT EXISTS (SELECT 1 FROM pedido_fim f WHERE f.pedido_id = p.id)`.execute(db)).rows.map((x) => x.id);
    expect(doCaixa.length).toBeGreaterThanOrEqual(35);
    for (const id of doCaixa) expect(agora.some((x) => x.pedidoId === id), `pedido ${id}`).toBe(true);
    expect(new Set(agora.filter((x) => doCaixa.includes(x.pedidoId)).map((x) => x.situacao))).toStrictEqual(new Set(["conta_pedida", "aguardando_pagamento", "em_atendimento", "pago_aguardando_entrega"]));
    expect(agora.some((x) => x.situacao === "aguardando_pagamento" && x.esperandoDesde !== null)).toBe(true);
  });

  it("o número de consultas do painel não cresce com as contas abertas (antes: umas 15 por conta)", async () => {
    const c = contadorDeConsultas(db);
    const contas1 = (await painelDeContas(c.banco, caixa)).length;
    const consultas1 = c.total();
    for (let i = 0; i < 10; i++) await pedido([[i % PRECOS.length, 1 + (i % 2)]], i % 2 ? {} : { tipo: "retirada" });
    c.zerar();
    const contas2 = (await painelDeContas(c.banco, caixa)).length;
    expect(contas2).toBe(contas1 + 10);
    expect(c.total()).toBe(consultas1);
    expect(consultas1).toBeLessThanOrEqual(25);
  });
});
