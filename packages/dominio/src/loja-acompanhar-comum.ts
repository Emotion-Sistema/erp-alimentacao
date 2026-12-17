/**
 * Acompanhamento do pedido online (E28 parte 1, decisão 0068; RC-08 itens 6 e 7; RC-10 §8): as partes sem banco, usadas
 * pelo servidor e pela página do link. Nada aqui guarda estado: a etapa é CALCULADA do que já existe (pagamento, produção,
 * retirada e fim do pedido). Nenhum estado novo (RC-01, "estados separados").
 */
import type { Situacao } from "./producao-comum";
import { faixaDoTempo, textoDaFaixa } from "./estimativa-comum";

/** As etapas que o cliente vê (RC-08 item 7). */
export const ETAPAS_DO_PEDIDO = ["recebido", "na_fila", "em_preparo", "pronto", "saiu_para_entrega", "pronto_para_retirada", "entregue"] as const;
export type EtapaDoPedido = (typeof ETAPAS_DO_PEDIDO)[number];

export const NOME_DA_ETAPA: Record<EtapaDoPedido, string> = {
  recebido: "Recebido",
  na_fila: "Na fila",
  em_preparo: "Em preparo",
  pronto: "Pronto",
  saiu_para_entrega: "Saiu para entrega",
  pronto_para_retirada: "Pronto para retirada",
  entregue: "Entregue",
};

/** A frase da etapa para o cliente. */
export const TEXTO_DA_ETAPA: Record<EtapaDoPedido, string> = {
  recebido: "Recebemos o seu pedido. Ele já está com a cozinha.",
  na_fila: "O seu pedido está na fila da cozinha.",
  em_preparo: "O seu pedido está sendo preparado.",
  pronto: "O seu pedido ficou pronto e está sendo separado.",
  saiu_para_entrega: "O seu pedido saiu para entrega.",
  pronto_para_retirada: "O seu pedido está pronto. Pode vir buscar.",
  entregue: "Pedido entregue. Bom apetite!",
};

/** A linha de etapas de cada jeito de receber (entrega ou retirada). */
export function etapasDe(receber: "entrega" | "retirada"): EtapaDoPedido[] {
  return ["recebido", "na_fila", "em_preparo", "pronto", receber === "entrega" ? "saiu_para_entrega" : "pronto_para_retirada", "entregue"];
}

/** A situação de cada item, como o cliente vê (RC-10 §8: "Hambúrguer: em preparo. Batata: pronta"). */
export type SituacaoDoItemOnline = "recebido" | "na_fila" | "em_preparo" | "pronto";
export const NOME_DA_SITUACAO_DO_ITEM: Record<SituacaoDoItemOnline, string> = {
  recebido: "Recebido",
  na_fila: "Na fila",
  em_preparo: "Em preparo",
  pronto: "Pronto",
};
/** A situação da produção (tablet) vista pelo cliente. Item que não passa pela produção (bebida da geladeira): pronto. */
export function situacaoDoItemOnline(s: Situacao | null): SituacaoDoItemOnline {
  if (s === null) return "pronto";
  return s === "novo" ? "recebido" : s === "fila" ? "na_fila" : s === "preparo" ? "em_preparo" : "pronto";
}

/**
 * A etapa do pedido, pelo que já está gravado. `producao`: a situação de cada parte que PASSA pela cozinha (a bebida da
 * geladeira não conta: não pode adiantar a etapa do pedido).
 * - `entregue`: a casa marcou Entregue em tudo (ou o pedido foi fechado: Pago e Entregue). No pedido de ENTREGA, até a
 *   E29 (motoboy com código de confirmação), o Entregue da casa quer dizer "entregue ao entregador": o cliente vê "Saiu
 *   para entrega" (hipótese H4 da decisão 0068).
 * - produção toda pronta (ou nada passa pela cozinha): `pronto`; na retirada, depois do "Peguei" do atendente,
 *   `pronto_para_retirada` (H5).
 * - alguma parte em preparo, ou parte pronta e parte não: `em_preparo`; alguma na fila: `na_fila`; tudo recebido: `recebido`.
 */
export function etapaDoPedido(p: { receber: "entrega" | "retirada"; producao: SituacaoDoItemOnline[]; peguei: boolean; entregue: boolean }): EtapaDoPedido {
  if (p.entregue) return p.receber === "entrega" ? "saiu_para_entrega" : "entregue";
  if (p.producao.every((i) => i === "pronto")) return p.peguei && p.receber === "retirada" ? "pronto_para_retirada" : "pronto";
  if (p.producao.some((i) => i === "em_preparo" || i === "pronto")) return "em_preparo";
  if (p.producao.some((i) => i === "na_fila")) return "na_fila";
  return "recebido";
}

/**
 * A previsão como o cliente vê: o horário arredondado PARA CIMA de 5 em 5 minutos no relógio (20:13 vira 20:15) e a faixa
 * até esse horário. Arredondar o horário, e não a duração, deixa o horário parado enquanto a cozinha anda no ritmo: a
 * página não fica pulando entre 20:10 e 20:14 a cada atualização (a faixa encolhe sozinha).
 */
export function previsaoParaOCliente(agoraMs: number, segundos: number): { texto: string; previstoPara: string } {
  const cinco = 5 * 60_000;
  const alvo = Math.ceil((agoraMs + Math.max(0, segundos) * 1000) / cinco) * cinco;
  const faixa = faixaDoTempo((alvo - agoraMs) / 1000);
  return { texto: textoDaFaixa(faixa), previstoPara: new Date(alvo).toISOString() };
}

/** Só o primeiro nome (o pedido guarda o nome inteiro; a página do link mostra o mínimo). */
export function primeiroNome(nome: string | null): string | null {
  const p = (nome ?? "").trim().split(/\s+/)[0] ?? "";
  return p ? p.slice(0, 20) : null;
}

/** O acompanhamento (só depois de confirmado: pago, ou na fatura do convênio). Sem nome de funcionário nem dado interno. */
export type AcompanhamentoDoPedido = {
  etapa: EtapaDoPedido;
  /** A linha de etapas deste jeito de receber, na ordem. */
  etapas: EtapaDoPedido[];
  /** Cada item (as partes do combo, cada uma no seu tipo), com a situação. */
  itens: { nome: string; quantidade: number; situacao: SituacaoDoItemOnline }[];
  /** Pedidos com item à frente nas mesmas filas (só enquanto espera ou prepara). */
  pedidosAFrente: number | null;
  /**
   * O horário previsto (entrega: chegada; retirada: pronto para buscar). Nulo: pronto para retirada ou entregue. `mudou`:
   * a cozinha atrasou além do limite da casa em relação ao prometido (não se esconde atraso; RC-10 §7). Saiu para entrega
   * e passou do tempo do bairro: "a qualquer momento", sem horário.
   */
  previsao: { texto: string; previstoPara: string | null; mudou: boolean } | null;
  /** Quando o servidor calculou (a página mostra "atualizado às"). */
  calculadoEm: string;
};

/** A resposta de "não achei" é UMA só: código errado, fora do formato, vencido ou da conta apagada (decisão 0068). */
export const LINK_NAO_ENCONTRADO = "Não encontramos este pedido. Confira o link: ele vale até 24 horas depois da entrega.";

/** De quanto em quanto tempo a página do link pergunta de novo (decisão 0068, H2). */
export const ATUALIZAR_A_CADA_S = 5;
/** Depois do fim do pedido (fechado ou cancelado), o link vale mais este tempo (H6). */
export const LINK_VALE_HORAS_DEPOIS_DO_FIM = 24;
/** E nunca mais que isto depois do "Pagar" (pedido esquecido aberto não fica com link para sempre; H6). */
export const LINK_VALE_DIAS_NO_MAXIMO = 7;

/** Um pedido online da conta do cliente (a lista "Seus pedidos"). `ref` só serve para pedir o link (com a conta logada). */
export type PedidoDaConta = {
  ref: number;
  em: string;
  receber: "entrega" | "retirada";
  totalCentavos: number;
  /** "Aguardando o pagamento", "Em andamento", "Concluído", "Cancelado"... (o detalhe é no link). */
  texto: string;
};
