/**
 * Rotas da produção: o tablet da estação, as telas da cozinha, o aviso ao atendente (pronto, peguei, entregue) e a
 * estimativa de tempo.
 */
import {
  atorDaEstacao,
  ativarNaEstacao,
  verPedido,
  pedidoDaMesa,
  listarPedidosAbertos,
  mesasOcupadas,
  verTaxaDeServico,
  definirTaxaDeServico,
  cancelarItemEnviado,
  entrarNaEstacao,
  estenderTurno,
  pode,
  sairDaEstacao,
  telaDaEstacao,
  confirmarTicketsRecebidos,
  relatorioDosTempos,
  filaDaTelaComGargalo,
  definirCapacidadeDoTurno,
  marcarPrioridade,
  salvarConfigDaEstimativa,
  verCapacidadesPorTurno,
  verConfigDaEstimativa,
  verFilaAgora,
  abrirRetiradas,
  pedidosDosToques,
  revisarRetiradas,
  desfazerToque,
  entregarRetirada,
  escolherComoReceber,
  marcarRodadaEntregue,
  minhasRetiradas,
  pegarRetirada,
  enviarPeloElevador,
  tocarItens,
} from "@erp/dominio";
import { corpoJson, corpoJsonLimitado, ipDaRequisicao, json, tokenDaEstacao } from "../http";
import { limitarEstacao } from "../limites";
import { obterBanco, ator, seguro, idDaUrl } from "./base";

// ---------- tablet da estação (cookie da estação) ----------

export const telaEstacao = seguro(async (req) => {
  const tela = await telaDaEstacao(obterBanco(), tokenDaEstacao(req));
  const a = await atorDaEstacao(obterBanco(), tokenDaEstacao(req));
  // Só o que o tablet usa: se a pessoa ativa opera ESTA tela (na da cafeteria, producao.cafeteria; nas outras,
  // producao.operar; decisão 0064). A lista de permissões do cargo não vai ao aparelho. Serve só para mostrar os botões:
  // cada toque confere de novo no servidor.
  const podeOperar = !!a && pode(a.cargoAtivo, tela.cafeteria ? "producao.cafeteria" : "producao.operar");
  return json({ ...tela, podeOperar });
});

/** Entrar, ativar e sair na estação: limite por estação (ou, sem ela, por endereço) antes de tudo; corpo pequeno. */
const CORPO_DA_ESTACAO_BYTES = 1024;
export const entrarEstacao = seguro(async (req) => {
  const db = obterBanco();
  await limitarEstacao(db, ipDaRequisicao(req), tokenDaEstacao(req));
  await entrarNaEstacao(db, tokenDaEstacao(req), await corpoJson(req, CORPO_DA_ESTACAO_BYTES));
  return json({ ok: true });
});

export const ativarEstacao = seguro(async (req) => {
  const db = obterBanco();
  await limitarEstacao(db, ipDaRequisicao(req), tokenDaEstacao(req));
  await ativarNaEstacao(db, tokenDaEstacao(req), await corpoJson(req, CORPO_DA_ESTACAO_BYTES));
  return json({ ok: true });
});

export const estenderTurnoEstacao = seguro(async (req) => json({ fimEm: await estenderTurno(obterBanco(), tokenDaEstacao(req)) }));

/** Tickets que esta tela ainda não confirmou (ao abrir e ao voltar a conectar). E11 parte 2. */

/** A tela confirma que recebeu ("entregue ao terminal"); confirmar de novo não muda nada. */
export const ticketsRecebidosEstacao = seguro(async (req) =>
  json(await confirmarTicketsRecebidos(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 8 * 1024, "Lista de tickets inválida."))),
);

// ---------- telas da produção (E14, decisão 0035) ----------

/** O que este tablet mostra: cartões, situação de cada item e o relógio do servidor. */
export const producaoDaEstacao = seguro(async (req) => json(await filaDaTelaComGargalo(obterBanco(), tokenDaEstacao(req))));
/** Fila, Iniciar ou Pronto (um item ou "tudo pronto"), em nome de quem está ativo no tablet. */
export const tocarNaProducao = seguro(async (req) => {
  const r = await tocarItens(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 8 * 1024, "Itens inválidos."), { ip: ipDaRequisicao(req) });
  // Ficou pronto: o aviso ao atendente sai na hora, só deste pedido (o worker também confere a cada segundo).
  if (r.mudados.length) await avisarRetiradasSemFalhar({ ticketItemIds: r.mudados });
  return json(r);
});
/** Elevador: Enviar o que está pronto do pedido. */
export const enviarNoElevador = seguro(async (req) => {
  const r = await enviarPeloElevador(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 1024, "Pedido inválido."), { ip: ipDaRequisicao(req) });
  if (r.enviados.length) await avisarRetiradasSemFalhar({ ticketItemIds: r.enviados });
  return json(r);
});

/**
 * O toque já foi gravado; se o aviso falhar aqui, fica registrado no log e o worker confere no próximo
 * segundo. Desfazer revisa os avisos (o que deixou de estar pronto sai da faixa) antes de abrir.
 */
async function avisarRetiradasSemFalhar(de: { ticketItemIds?: number[]; eventoIds?: number[] }) {
  try {
    const db = obterBanco();
    const pedidoIds = await pedidosDosToques(db, de);
    if (!pedidoIds.length) return;
    if (de.eventoIds?.length) await revisarRetiradas(db, { pedidoIds });
    await abrirRetiradas(db, { pedidoIds });
  } catch (e) {
    console.error(JSON.stringify({ nivel: "erro", mensagem: "aviso de retirada depois do toque", detalhe: (e as Error)?.message }));
  }
}

// ---------- aviso ao atendente, Peguei e Entregue (E15, decisão 0036) ----------

export const comoReceber = seguro(async (req) => json(await escolherComoReceber(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Escolha inválida."))));
export const verRetiradas = seguro(async (req) => json(await minhasRetiradas(obterBanco(), await ator(req))));
export const pegueiRetirada = seguro(async (req) => json(await pegarRetirada(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Aviso inválido."))));
export const entregueRetirada = seguro(async (req) => json(await entregarRetirada(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Aviso inválido."))));
export const rodadaEntregue = seguro(async (req) => json(await marcarRodadaEntregue(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Pedido inválido."))));

/** Desfazer o último toque (mesmo tablet, até 30 s). */
export const desfazerNaProducao = seguro(async (req) => {
  const r = await desfazerToque(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 1024, "Toque inválido."), { ip: ipDaRequisicao(req) });
  // Desfez um Pronto ou um Enviar: o aviso ao atendente sai da faixa na hora.
  await avisarRetiradasSemFalhar({ eventoIds: [r.desfeito] });
  return json(r);
});

export const sairEstacao = seguro(async (req) => {
  const db = obterBanco();
  await limitarEstacao(db, ipDaRequisicao(req), tokenDaEstacao(req));
  await sairDaEstacao(db, tokenDaEstacao(req), await corpoJson(req, CORPO_DA_ESTACAO_BYTES));
  return json({ ok: true });
});
// ---------- estimativa de tempo (E16, decisão 0037) ----------
export const verRelatorioDosTempos = seguro(async (req) => {
  const dias = new URL(req.url).searchParams.get("dias") ?? "7";
  return json(await relatorioDosTempos(obterBanco(), await ator(req), { dias: /^[0-9]{1,3}$/.test(dias) ? Number(dias) : -1 }));
});
export const verFila = seguro(async (req) => json(await verFilaAgora(obterBanco(), await ator(req))));
export const prioridadeNaProducao = seguro(async (req) =>
  json(await marcarPrioridade(obterBanco(), tokenDaEstacao(req), await corpoJsonLimitado(req, 1024, "Pedido inválido."), { ip: ipDaRequisicao(req) })),
);
export const verCapacidades = seguro(async (req) => json(await verCapacidadesPorTurno(obterBanco(), await ator(req))));
export const gravarCapacidadeDoTurno = seguro(async (req) => json(await definirCapacidadeDoTurno(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const verAjustesDaEstimativa = seguro(async (req) => json(await verConfigDaEstimativa(obterBanco(), await ator(req))));
export const gravarAjustesDaEstimativa = seguro(async (req) => json(await salvarConfigDaEstimativa(obterBanco(), await ator(req), await corpoJsonLimitado(req, 1024, "Dados inválidos."))));
export const verComanda = seguro(async (req) => json(await verPedido(obterBanco(), await ator(req), idDaUrl(req, "id"))));
export const verPedidoDaMesa = seguro(async (req) => json(await pedidoDaMesa(obterBanco(), await ator(req), new URL(req.url).searchParams.get("codigo"))));
export const verPedidosAbertos = seguro(async (req) => json(await listarPedidosAbertos(obterBanco(), await ator(req))));
export const verMesasOcupadas = seguro(async (req) => json(await mesasOcupadas(obterBanco(), await ator(req))));
export const verTaxaDeServicoDaUnidade = seguro(async (req) => json(await verTaxaDeServico(obterBanco(), await ator(req))));
export const gravarTaxaDeServico = seguro(async (req) => json(await definirTaxaDeServico(obterBanco(), await ator(req), await corpoJson(req))));
/** Alterar item já enviado (decisão 0011): motivo, estoque ou perda, aviso aos supervisores. */
export const alterarItemEnviado = seguro(async (req) => json(await cancelarItemEnviado(obterBanco(), await ator(req), await corpoJson(req))));
