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

/** H13: no totem, só o desconto de funcionário ou o do Clube (convênio e presente, nunca; H116). */
export type TipoDeDescontoNoTotem = "funcionario" | "clube";

/**
 * O desconto que a conta tem direito neste pedido (o maior, pela regra única `escolherDescontoDaConta`). `texto` é o da tela
 * PÚBLICA do totem: nunca diz "funcionário" (H15, H118); o celular da própria conta mostra o tipo de verdade.
 */
export type DescontoNoTotem = { tipo: TipoDeDescontoNoTotem; texto: string; centavos: number };

/** Um prêmio do Clube no totem: o produto no preço da loja (o do totem), 1 unidade, sem escolha. */
export type PremioNoTotem = { premioId: number; nome: string; pontos: number; valorCentavos: number; disponivel: boolean; motivo: string | null };

/**
 * A conta do app conectada e confirmada no totem ("Sou eu", H78), no pedido (PR T3b partes 2a e 2b). Nada da conta além disso
 * (H15): os pontos que dá para trocar, o desconto que ela tem direito e os prêmios.
 */
export type ContaNoPedidoDoTotem = {
  /** Os pontos do Clube que este pedido dá quando for pago e for para a cozinha, pelo total a pagar (0: sem Clube ou em serviço). */
  pontos: number;
  /** Os pontos para trocar agora (H76); nulo: sem troca (não é do Clube, em serviço ou o Clube desligado). */
  saldo: number | null;
  /** O desconto que a conta tem direito agora (só entra no total com a confirmação no celular). */
  desconto: DescontoNoTotem | null;
  /** Os prêmios escolhidos, na ordem do pedido (1 unidade de cada; os pontos saem só no "Pagar"). */
  premios: PremioNoTotem[];
  /** Os prêmios que dá para escolher agora (vazio: sem troca). */
  disponiveis: PremioNoTotem[];
  /** Os pontos que os prêmios escolhidos pedem. */
  resgatePontos: number;
  /** A confirmação no celular vale para este pedido: o desconto e os prêmios já estão no total. */
  autorizada: boolean;
  /** Há desconto ou prêmio esperando a confirmação no celular. */
  precisaConfirmar: boolean;
};

export type RevisaoNoTotem = {
  modo: ModoNoTotem;
  /** Os itens pagos (os prêmios vêm em `conta.premios`). */
  itens: ItemRevisado[];
  /** A soma dos itens pagos (sem os prêmios e sem desconto). */
  subtotalCentavos: number;
  /** O desconto que entrou no total (só com a confirmação no celular; 0 sem ela). */
  descontoCentavos: number;
  /** O que vai ser cobrado: os itens pagos menos o desconto confirmado. */
  totalCentavos: number;
  unidades: number;
  previsao: PrevisaoNoTotem | null;
  impedimentos: string[];
  podePagar: boolean;
  /** A conta do app conectada e confirmada no totem, ou nula. */
  conta: ContaNoPedidoDoTotem | null;
  /**
   * A sobremesa no fim do pedido (PR T2c; H17 a H19), na ordem de `itens`: `podeDepois`, se o item pode ficar para depois AGORA
   * (a conta do app conectada e confirmada, Comer aqui e a categoria marcada na gestão); `depois`, se ele vai ficar guardado neste
   * pedido (só quando pode). Vai para a cozinha quando a pessoa toca "Pode preparar a sobremesa" no app, ou sozinha em
   * `prazoMinutos` depois do pagamento.
   */
  sobremesa: { podeDepois: boolean[]; depois: boolean[]; prazoMinutos: number };
};

/** H21: sem o toque no app, a sobremesa guardada vai sozinha para a cozinha 45 minutos depois do pagamento (o banco confere). */
export const SOBREMESA_PRAZO_MINUTOS = 45;
export const DEPOIS_SO_COM_A_CONTA = "Para guardar a sobremesa para depois, conecte a conta do app (toque em Tenho o app) e escolha Comer aqui.";
export const DEPOIS_SO_DA_SOBREMESA = "Só a sobremesa pode ficar para depois. Toque em Agora no item.";
export const DEPOIS_COM_ALGO_AGORA = "Para guardar a sobremesa para depois, peça também algo para agora.";

/** H117: no máximo 3 prêmios por pedido (como na loja online; o banco confere também). */
export const PREMIOS_POR_PEDIDO_NO_TOTEM = 3;
/** H113: a confirmação no celular vale 10 minutos (o prazo é do banco, migração 0151) e aceita 3 erros dos 2 dígitos. */
export const CONFIRMACAO_NO_CELULAR_MINUTOS = 10;
export const ERROS_DOS_DIGITOS = 3;

/** O que o totem mostra depois de pedir a confirmação: os 2 dígitos que a pessoa digita no celular dela. */
export type ConfirmacaoPedidaNoTotem = {
  autorizacaoId: string;
  digitos: string;
  venceEm: string;
  /** Os valores pedidos (a tela mostra o total com o desconto e os pontos da troca). */
  descontoCentavos: number;
  resgatePontos: number;
  totalCentavos: number;
};

export type EstadoDaConfirmacaoNoTotem = "aguardando" | "autorizada" | "usada" | "vencida" | "encerrada" | "nao_existe";
export type SituacaoDaConfirmacaoNoTotem = { estado: EstadoDaConfirmacaoNoTotem };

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
/**
 * H102: a tela pagou achando que havia conta conectada, mas a conexão já tinha acabado (Sair, 90 s parado, 30 minutos); também
 * quando a sessão da conta acaba no meio do "Pagar" (B4, H111) e ao pedir a confirmação no celular sem a conta (parte 2b).
 */
export const CONTA_SAIU_DO_TOTEM = "Sua conta do app saiu do totem. Conecte de novo pelo \"Tenho o app\" ou pague sem a conta.";
/**
 * B4 (revisão do PR 538): no meio do "Pagar", os pontos da conta mudaram (por exemplo, a pessoa entrou no turno); na parte 2b,
 * também quando o banco recusa o Clube ou a troca porque a pessoa entrou em serviço.
 */
export const CONTA_MUDOU_NO_TOTEM = "Os pontos da sua conta mudaram agora. Confira o pedido e toque em Pagar de novo. Nada foi cobrado.";
/** H102: a tela pagou sem conta, mas uma conta acabou de ser confirmada ("Sou eu") neste totem. */
export const CONTA_ENTROU_NO_TOTEM = "Sua conta do app acabou de entrar neste totem. Confira o pedido e toque em Pagar de novo.";
/** PR T3b parte 2b: pediu a confirmação sem nada para confirmar (sem desconto e sem prêmio). */
export const NADA_PARA_CONFIRMAR = "Este pedido não tem desconto nem troca de pontos para confirmar.";
/** A confirmação do celular não bate mais com o pedido (mudou o pedido, o desconto, os prêmios; venceu; acabou). */
export const CONFIRMACAO_NAO_VALE =
  "A confirmação do celular não vale mais para este pedido (o pedido ou o desconto mudou). Toque em \"Confirmar no celular\" de novo. Nada foi cobrado.";
/** A mesma confirmação já foi usada em outro pedido (uso único). */
export const CONFIRMACAO_JA_USADA = "Esta confirmação do celular já foi usada. Toque em \"Confirmar no celular\" de novo. Nada foi cobrado.";
/** Prêmio no pedido sem a confirmação no celular. */
export const CONFIRME_A_TROCA_NO_CELULAR = "Para trocar pontos, confirme no seu celular (ou tire o prêmio do pedido).";
/** Prêmio no pedido sem a conta do Clube conectada (ou em serviço, ou o Clube desligado). */
export const TROCA_SEM_CONTA_NO_TOTEM = "Para trocar pontos, conecte a sua conta do Clube pelo \"Tenho o app\".";
/** O desconto deixou de valer no meio do caminho (a chave do funcionário, a regra do Clube, o horário). */
export const DESCONTO_NAO_VALE_NO_TOTEM = "O desconto da sua conta não vale agora. Confira o pedido e tente de novo. Nada foi cobrado.";
/** O saldo não cobre a troca (no "Confirmar" ou no "Pagar"). */
export const PONTOS_NAO_DAO_NO_TOTEM = "Seus pontos não dão para esta troca. Tire um prêmio do pedido. Nada foi cobrado.";
/** Um prêmio mudou ou saiu (outra versão, desativado, o produto acabou). */
export const PREMIO_MUDOU_NO_TOTEM = "Um prêmio mudou agora. Confira o pedido e tente de novo. Nada foi cobrado.";
