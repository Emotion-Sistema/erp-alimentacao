/**
 * O pedido do totem de autoatendimento (decisão 0066, PR T2a): os formatos e os textos que o app do totem também usa (sem
 * banco). Dinheiro sempre em centavos inteiros. A tela não calcula nada: o servidor confere tudo.
 */
import type { AlergenicosNoCardapio, ItemRevisado } from "./loja-online-comum";
import type { EscolhasDoCardapio, SituacaoDoProduto } from "./cardapio-comum";

/** H36/H41: o Pix do totem vale sempre 15 minutos (a tela do Pix espera os 15 minutos inteiros). */
export const PIX_DO_TOTEM_MINUTOS = 15;
/** H40: pedidos esperando o Pix ao mesmo tempo, por totem (um cliente no Pix e um que recomeçou sem cancelar). */
export const ABERTOS_POR_TOTEM = 2;
/** H40: "Pagar" por totem por hora (um pedido a cada minuto, com folga; um totem com defeito não enche a cozinha). */
export const PEDIDOS_POR_HORA_POR_TOTEM = 60;

/** H3: comer aqui (`balcao`) ou levar (`retirada`). */
export type ModoNoTotem = "aqui" | "levar";

export type ItemDoCardapioDoTotem = {
  id: number;
  nome: string;
  categoria: { id: number; nome: string; ordem: number };
  /** Preço da loja (H1), em centavos. */
  precoCentavos: number;
  situacao: SituacaoDoProduto;
  voltaAs: string | null;
  escolhas: EscolhasDoCardapio | null;
  /** H34: os alérgenos da ficha (na dúvida, "em conferência"). */
  alergenicos: AlergenicosNoCardapio;
};

export type CardapioDoTotemNoServidor = {
  /** A loja agora (horário e pausa da loja, H2). Fechada: o totem não vende. */
  loja: { aberta: boolean; texto: string; pagamento: boolean };
  itens: ItemDoCardapioDoTotem[];
  /** O nome de cada código de alérgeno da lista da casa (a tela mostra o nome). */
  nomesDosAlergenicos: Record<string, string>;
};

export type PrevisaoNoTotem = { texto: string; previstoPara: string | null };

export type RevisaoNoTotem = {
  modo: ModoNoTotem;
  itens: ItemRevisado[];
  totalCentavos: number;
  unidades: number;
  previsao: PrevisaoNoTotem | null;
  impedimentos: string[];
  podePagar: boolean;
  /**
   * A conta do app conectada e confirmada no totem ("Sou eu", H78; PR T3b parte 2a), ou nula. `pontos`: os pontos do Clube que
   * este pedido dá quando for pago e for para a cozinha (0: a conta não é do Clube, os pontos estão desligados ou a pessoa está
   * em serviço). O desconto entra na parte 2b. Nada da conta além disso (H15).
   */
  conta: { pontos: number } | null;
};

/** A cobrança Pix do pedido do totem: o "copia e cola" vira o QR na tela. */
export type CobrancaDoTotem = {
  cobrancaId: number;
  pedidoId: number;
  valorCentavos: number;
  copiaECola: string;
  venceEm: string;
};

/** Só o provedor confirma (a tela só lê). */
export type SituacaoNoTotem =
  | { estado: "aguardando"; valorCentavos: number; copiaECola: string | null; venceEm: string | null }
  /**
   * `senha`: a senha do dia da unidade ("047"; T2b, migração 0123), dada na confirmação do pagamento. Sem senha (pago antes
   * da 0123, ou passado o teto do dia, H62): o número do pedido.
   */
  | { estado: "pago"; pedidoId: number; senha: string; pagoEm: string; previsao: PrevisaoNoTotem | null }
  | { estado: "vencido" }
  | { estado: "cancelado" }
  /** Pago, mas não deu para fazer (acabou um item, a loja fechou): o valor inteiro volta sozinho pelo provedor. */
  | { estado: "devolvido"; pedidoId: number };

export const TOTEM_FECHADO = "O totem não está vendendo agora. Peça no caixa, por favor.";
export const PIX_DO_TOTEM_INDISPONIVEL = "O Pix não está disponível agora. Peça no caixa, por favor.";
export const TOTEM_COM_PIX_ABERTO = "Já há um pedido esperando o Pix neste totem. Pague ou cancele o pedido anterior.";
export const TOTEM_NO_LIMITE = "Este totem fez muitos pedidos nesta hora. Chame o atendente, por favor.";
export const SEM_ESTOQUE_NO_TOTEM = "Enquanto você escolhia, um item acabou. Confira o pedido e tente de novo. Nada foi cobrado.";
export const PIX_JA_PAGO = "O Pix deste pedido já foi pago: o pedido vai para a cozinha. Aguarde a confirmação na tela.";
export const COBRANCA_NAO_ENCONTRADA = "Pedido não encontrado neste totem.";
/** H102: a tela pagou achando que havia conta conectada, mas a conexão já tinha acabado (Sair, 90 s parado, 30 minutos). */
export const CONTA_SAIU_DO_TOTEM = "Sua conta do app saiu do totem. Conecte de novo pelo \"Tenho o app\" ou pague sem a conta.";
/** H102: a tela pagou sem conta, mas uma conta acabou de ser confirmada neste totem. */
/** B4 (revisão do PR 538): no meio do "Pagar", os pontos da conta mudaram (por exemplo, a pessoa entrou no turno). */
export const CONTA_MUDOU_NO_TOTEM = "Os pontos da sua conta mudaram agora. Confira o pedido e toque em Pagar de novo. Nada foi cobrado.";
export const CONTA_ENTROU_NO_TOTEM = "Sua conta do app acabou de entrar neste totem. Confira o pedido e toque em Pagar de novo.";
