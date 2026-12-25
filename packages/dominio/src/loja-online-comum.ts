/**
 * Loja online, parte 1 (E26, decisão 0051; RC-08): as partes sem banco, usadas pela loja do cliente, pela tela da
 * gestão e pelo servidor (`@erp/dominio/loja-online`). Dinheiro sempre em centavos inteiros.
 *
 * O que vale é sempre a conta do SERVIDOR (`revisarPedidoOnline`): a loja do cliente só mostra o que o servidor devolve.
 * Nesta etapa não há pagamento: o pedido online não vai para a cozinha nem baixa estoque (isso é da E27, depois da
 * confirmação autenticada do provedor de pagamento).
 */
import type { ItemDoCardapio } from "./cardapio-comum";
import type { PremioNoPedido } from "./clube-premios-comum";

/**
 * Pagamento online (E27, decisão 0057): liga quando a casa liga "Aceitar pagamento online" na gestão E o servidor tem um
 * provedor de pagamento disponível no ambiente. Desligado, a loja mostra o pedido e o total com este aviso.
 */
export const AVISO_DO_PAGAMENTO = "Pagamento online em breve. Por enquanto, a loja online mostra o pedido e o total, mas ainda não recebe pedidos.";

/** Tamanho da faixa de horário do limite de pedidos (minutos). */
export const FAIXAS_DE_MINUTOS = [15, 30, 60] as const;
export type FaixaDeMinutos = (typeof FAIXAS_DE_MINUTOS)[number];

/** Até quantas linhas no carrinho e quantas unidades por linha (proteção do servidor; um pedido grande liga para a loja). */
export const LINHAS_NO_CARRINHO = 30;
export const QUANTIDADE_POR_LINHA = 20;

export type ConfigDaLojaOnline = {
  aceitaEntrega: boolean;
  aceitaRetirada: boolean;
  /** Mínimo dos produtos (sem a taxa); 0 = sem mínimo. */
  pedidoMinimoCentavos: number;
  /** Frete grátis a partir deste valor dos produtos; nulo = nunca. */
  freteGratisAcimaCentavos: number | null;
  /** Pedidos online por faixa de horário; nulo = sem limite. */
  limitePorFaixa: number | null;
  faixaMinutos: FaixaDeMinutos;
  /** Minutos a mais na previsão que o cliente vê. */
  prazoExtraMin: number;
  /** "Aceitar pagamento online" (E27): a casa liga na gestão; só vale com um provedor no ambiente. */
  pagamentoOnline: boolean;
  /**
   * Tetos contra segurar o estoque sem pagar (E27, decisão 0057): pedidos aguardando o pagamento por cliente (telefone,
   * conta e IP), unidades por pedido e a parte do livre para venda de cada item que um pedido online pode reservar.
   */
  abertosPorCliente: number;
  unidadesPorPedido: number;
  porcentoDoLivre: number;
  /**
   * Teto geral (E27 parte 3, decisão 0059): somados, os pedidos online esperando o pagamento nunca reservam mais do que
   * esta parte do livre para venda de cada item.
   */
  porcentoGeralDoLivre: number;
  /**
   * Pagar na entrega (E29 parte 5, decisão 0073, H60): a chave geral, desligada por padrão; só os sócios (e o programador)
   * ligam. Com ela, o valor máximo de um pedido e quantos pedidos a conta já concluiu antes (H62, contra pedido falso).
   */
  pagarNaEntrega: boolean;
  naEntregaMaximoCentavos: number;
  naEntregaPedidosAntes: number;
};

/** Sem nenhuma mudança gravada: as duas formas de receber, sem mínimo, sem frete grátis, sem limite. */
export const CONFIG_PADRAO_DA_LOJA_ONLINE: ConfigDaLojaOnline = {
  aceitaEntrega: true,
  aceitaRetirada: true,
  pedidoMinimoCentavos: 0,
  freteGratisAcimaCentavos: null,
  limitePorFaixa: null,
  faixaMinutos: 30,
  prazoExtraMin: 0,
  pagamentoOnline: false,
  abertosPorCliente: 2,
  unidadesPorPedido: 30,
  porcentoDoLivre: 50,
  porcentoGeralDoLivre: 80,
  pagarNaEntrega: false,
  naEntregaMaximoCentavos: 15_000,
  naEntregaPedidosAntes: 1,
};

export const FORMAS_DE_RECEBER = ["entrega", "retirada"] as const;
export type FormaDeReceber = (typeof FORMAS_DE_RECEBER)[number];
export const NOME_DA_FORMA_DE_RECEBER: Readonly<Record<FormaDeReceber, string>> = { entrega: "Entrega", retirada: "Retirar na loja" };

// ---------------------------------------------------------------- o que o cliente recebe

/** Um bairro atendido, como o cliente vê. */
export type BairroAtendido = { id: number; nome: string; taxaCentavos: number; minutosEntrega: number };

/** A loja agora: aberta ou não, por quê, e as regras que o cliente precisa saber antes de montar o pedido. */
export type LojaAgora = {
  aberta: boolean;
  /** "Vendendo agora", "Pausado até 20h", "Disponível a partir das 11h"... */
  texto: string;
  aceitaEntrega: boolean;
  aceitaRetirada: boolean;
  pedidoMinimoCentavos: number;
  freteGratisAcimaCentavos: number | null;
  /** A faixa de agora já tem o limite de pedidos (a cozinha está cheia). */
  cheia: boolean;
  /** Dá para pagar online agora (a casa ligou e há provedor no ambiente). */
  pagamentoOnline: boolean;
  /** Por que não dá para pagar online (nulo quando dá). */
  avisoPagamento: string | null;
  /** O provedor é o de simulação (homologação e treino): a tela avisa que o pagamento é de teste. */
  simulacao: boolean;
  /** As formas de pagar online agora (E27 parte 2, decisão 0058): o Pix e, com um provedor de cartão no ambiente, o cartão. */
  formas: ("pix" | "cartao")[];
  /** Na homologação, o cartão de teste pede o código de teste do servidor (no treino e no desenvolvimento, não). */
  cartaoPedeCodigo: boolean;
  /**
   * Pagar na entrega (E29 parte 5, decisão 0073): ligado pelos sócios, só na entrega, para quem entrou na conta; o valor máximo
   * e quantos pedidos a conta precisa ter concluído antes. Nulo: desligado.
   */
  pagarNaEntrega: { maximoCentavos: number; pedidosAntes: number } | null;
};

/**
 * A foto de um produto no cardápio online (ideia 27; decisão 0051 H13 revista): só a versão (muda quando a foto muda) e o
 * tamanho, para a tela reservar o lugar. Nunca o id da foto, quem enviou ou quando.
 */
export type FotoDoCardapioOnline = { versao: string; largura: number; altura: number };

/**
 * Produto do cardápio online: o mesmo do atendente, com o preço do delivery e a foto que o site também pode mostrar (nula
 * quando não há), sem o id da foto nem o tempo de preparo.
 */
export type ItemDoCardapioOnline = Omit<ItemDoCardapio, "fotoId" | "tempoPreparoMin"> & { foto: FotoDoCardapioOnline | null; alergenicos: AlergenicosNoCardapio };

/**
 * Os alergênicos do produto no cardápio online (Clube, parte 5 da 0072, H11), pela ficha técnica, como o site mostra: só os
 * CÓDIGOS do catálogo (os nomes vêm da lista da casa, na conta) e se a ficha está conferida. Nunca ids, ingredientes ou
 * pendências. A tela avisa o membro quando o produto tem uma alergia que ele marcou (o aviso é só aviso: nada é recusado).
 */
export type AlergenicosNoCardapio = { conferido: boolean; contem: string[]; tracos: string[]; opcionais: string[] };

/**
 * O aviso do cardápio para o membro com alergia (H11): o que o produto tem das alergias marcadas, na ordem contém, traços e
 * "se pedir". Sem nada em comum e com a ficha conferida, nulo. Com a ficha em conferência, sempre um aviso (nunca "não
 * contém", decisão 0026). `nomes`: o nome de cada código (a lista da casa). `comEscolhas`: o produto tem tamanho, adicional
 * ou combo, e o aviso diz que pode variar (a ficha de cada escolha não entra na conta do cardápio).
 */
export const AVISO_PODE_VARIAR = "O aviso pode variar conforme o que você escolher (tamanho, adicionais ou combo).";
export function avisoDeAlergiaNoCardapio(a: AlergenicosNoCardapio, marcadas: readonly string[], nomes: ReadonlyMap<string, string>, comEscolhas = false): string | null {
  if (!marcadas.length) return null;
  const nome = (c: string) => (nomes.get(c) ?? c).toLocaleLowerCase("pt-BR");
  const comuns = (l: string[]) => l.filter((c) => marcadas.includes(c)).map(nome);
  const contem = comuns(a.contem);
  const tracos = comuns(a.tracos).filter((n) => !contem.includes(n));
  const opcionais = comuns(a.opcionais).filter((n) => !contem.includes(n) && !tracos.includes(n));
  const partes = [
    contem.length ? `contém ${contem.join(", ")}` : null,
    tracos.length ? `pode conter traços de ${tracos.join(", ")}` : null,
    opcionais.length ? `pode ter ${opcionais.join(", ")} conforme o que você escolher` : null,
  ].filter(Boolean);
  const varia = comEscolhas ? ` ${AVISO_PODE_VARIAR}` : "";
  if (partes.length) return `Atenção, você marcou alergia: ${partes.join("; ")}.${varia}`;
  if (!a.conferido) return `Os alergênicos deste produto ainda estão em conferência. Na dúvida, pergunte à loja.${varia}`;
  // Revisão do PR 404, item 4: com tamanho, adicional ou combo, a escolha pode trazer o que a ficha do produto não tem.
  return comEscolhas ? AVISO_PODE_VARIAR : null;
}

/** O endereço da foto na loja (com a versão: o navegador guarda para sempre, e a foto nova tem outro endereço). */
export const enderecoDaFotoNaLoja = (produtoId: number, foto: FotoDoCardapioOnline) => `/api/loja/foto/${produtoId}?v=${foto.versao}`;

export type CardapioOnline = { loja: LojaAgora; itens: ItemDoCardapioOnline[]; bairros: BairroAtendido[] };

/** O que o navegador manda (sem preço: o preço é do servidor). */
export type ItemNoCarrinho = {
  produtoId: number;
  quantidade: number;
  escolha?: { tamanhoId?: number | null; adicionais?: { id: number; quantidade: number }[]; combo?: { parteId: number; opcaoId: number }[] };
  observacao?: string;
  /** Para quem é o item (Clube, parte 5 da 0072, H32): só com alergia registrada na conta; sem ele, o titular. */
  para?: "titular" | "outra";
};
export type EnderecoDeEntrega = { bairroId: number; rua: string; numero: string; complemento?: string; referencia?: string; cep?: string };
export type PedidoOnlineParaRevisar = {
  chave: string;
  receber: FormaDeReceber;
  itens: ItemNoCarrinho[];
  bairroId?: number;
  endereco?: Omit<EnderecoDeEntrega, "bairroId">;
  /** Quem pede sem conta (identificação leve, RC-08). Com a conta logada, não precisa. */
  cliente?: { nome: string; telefone: string };
  /** Prêmios do Clube trocados por pontos (parte 4 da 0072): só o id; 1 unidade cada. */
  premios?: { premioId: number }[];
};

export type ItemRevisado = {
  /** Posição no carrinho (a loja do cliente casa a linha dela com esta). */
  indice: number;
  produtoId: number;
  nome: string;
  detalhe: string[];
  quantidade: number;
  observacao: string | null;
  /** Preço do servidor; nulo quando o item não pode entrar (o problema diz por quê). */
  unitarioCentavos: number | null;
  totalCentavos: number;
  problema: string | null;
};

export type RevisaoDoPedidoOnline = {
  chave: string;
  receber: FormaDeReceber;
  itens: ItemRevisado[];
  /** Só os itens que podem entrar. */
  subtotalCentavos: number;
  taxaEntregaCentavos: number;
  freteGratis: boolean;
  /** O desconto que vale (o maior entre funcionário, convênio e Clube da conta logada; não acumulam). */
  descontoCentavos: number;
  desconto: { tipo: "funcionario" | "convenio" | "clube" | "presente"; texto: string } | null;
  /** Por que um desconto da conta não vale agora, e o que fica para o pagamento (E27). */
  avisos: string[];
  /** Quem está pedindo: a conta logada ou o convidado com nome e telefone (nulo: falta se identificar). */
  identificacao: "conta" | "convidado" | null;
  totalCentavos: number;
  /**
   * Convênio em que a empresa paga (E27 parte 3, decisão 0059): a parte da empresa, que vai para a fatura do mês e não é
   * cobrada online (zero sem convênio, ou quando a pessoa paga).
   */
  faturaEmpresaCentavos: number;
  /** O que o cliente paga online (total menos a parte da empresa). Zero: o pedido é confirmado sem cobrança online. */
  aPagarCentavos: number;
  /**
   * Os pontos do Clube que este pedido vai dar à conta logada, quando o pagamento for confirmado (parte 3 da 0072). Nulo: a
   * conta não é membro ou os pontos estão desligados.
   */
  pontosDoClube: number | null;
  /**
   * Os prêmios do Clube trocados por pontos neste pedido (parte 4 da 0072): cada um é um item a mais, no preço do cardápio
   * do delivery, coberto inteiro pelos pontos (fora do subtotal, do desconto e do total).
   */
  premios: PremioNoPedido[];
  /** Os pontos que a troca tira do saldo no "Pagar" e o valor dos prêmios no cardápio (a linha "Prêmio do Clube"). */
  resgatePontos: number;
  resgateCentavos: number;
  /** O saldo de pontos que dá para trocar agora (só quando o carrinho tem prêmio; nulo sem troca). */
  saldoDePontos: number | null;
  faltaParaMinimoCentavos: number;
  bairro: { id: number; nome: string } | null;
  /** O endereço como o servidor entendeu (texto limpo). */
  endereco: EnderecoDeEntrega | null;
  /** Previsão pela fila real da cozinha (E16), mais o prazo a mais e o tempo de entrega do bairro. */
  estimativa: { texto: string; previstoPara: string } | null;
  /** O que impede fechar o pedido agora (loja fechada, fora da área, item esgotado, mínimo...). */
  impedimentos: string[];
  /** Tudo certo para pagar (quando houver pagamento). */
  pronto: boolean;
  /** Pronto E o pagamento online ligado: o botão "Pagar" funciona. */
  podePagar: boolean;
  avisoPagamento: string | null;
  /**
   * Pagar na entrega (E29 parte 5, decisão 0073): nulo quando a casa não liga ou o pedido é para retirar. `pode`: este pedido
   * pode pagar na entrega agora (pronto e dentro das regras contra pedido falso); senão, `motivo` diz por quê.
   */
  naEntrega: { pode: boolean; motivo: string | null } | null;
};

// ---------------------------------------------------------------- contas

/**
 * Taxa, frete grátis, total e quanto falta para o mínimo. Tudo em centavos inteiros. Frete grátis "a partir de":
 * produtos iguais ou acima do valor. Na retirada não há taxa.
 */
export function contasDoPedidoOnline(a: {
  subtotalCentavos: number;
  receber: FormaDeReceber;
  /** Taxa do bairro (nulo: sem bairro válido; a revisão aponta o impedimento). */
  taxaDoBairroCentavos: number | null;
  freteGratisAcimaCentavos: number | null;
  pedidoMinimoCentavos: number;
  descontoCentavos?: number;
}): { taxaEntregaCentavos: number; freteGratis: boolean; descontoCentavos: number; totalCentavos: number; faltaParaMinimoCentavos: number } {
  for (const v of [a.subtotalCentavos, a.pedidoMinimoCentavos, a.taxaDoBairroCentavos ?? 0, a.freteGratisAcimaCentavos ?? 0, a.descontoCentavos ?? 0])
    if (!Number.isSafeInteger(v) || v < 0) throw new Error("Valores da loja online precisam ser centavos inteiros e não negativos.");
  const entrega = a.receber === "entrega";
  const freteGratis = entrega && a.freteGratisAcimaCentavos !== null && a.subtotalCentavos >= a.freteGratisAcimaCentavos;
  const taxa = entrega && !freteGratis ? (a.taxaDoBairroCentavos ?? 0) : 0;
  const desconto = Math.min(a.descontoCentavos ?? 0, a.subtotalCentavos + taxa);
  return {
    taxaEntregaCentavos: taxa,
    freteGratis,
    descontoCentavos: desconto,
    totalCentavos: a.subtotalCentavos + taxa - desconto,
    faltaParaMinimoCentavos: Math.max(0, a.pedidoMinimoCentavos - a.subtotalCentavos),
  };
}

// ---------------------------------------------------------------- tela da gestão

export type BairroNaGestao = BairroAtendido & { ativo: boolean; ultima: { por: string; em: string } };

export type LojaOnlineNaGestao = {
  config: ConfigDaLojaOnline;
  /** Última mudança das regras (nulo: nunca mudou, vale o padrão). */
  ultimaMudanca: { por: string; em: string } | null;
  /** Todos os bairros, ativos primeiro, por nome. */
  bairros: BairroNaGestao[];
  /** A situação do delivery agora (horário do canal e pausa). */
  agora: { aberta: boolean; texto: string };
  /** Pausas do delivery inteiro valendo agora (ou marcadas para começar). */
  pausas: { id: number; inicio: string; ate: string | null; motivo: string; por: string }[];
  /** Pedidos do delivery na faixa de agora (o que conta para o limite). */
  pedidosNaFaixa: number;
  faixaComecou: string;
  /** Pode pausar e mudar horários (`horarios.gerenciar`). */
  podePausar: boolean;
  /** Quantas contas de clientes existem (só o número: nenhum nome, e-mail ou telefone vai para a gestão; decisão 0053). */
  contasDeClientes: number;
  /** Pode mudar o pagar na entrega (`delivery.pagar_na_entrega`: só os sócios e o programador; decisão 0073, H60). */
  podeMudarPagarNaEntrega: boolean;
};

/** Sem acento, minúsculas, espaços simples: para comparar nomes de bairro ("São Mateus" = "sao  mateus"). */
export function nomeDoBairroComparavel(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLocaleLowerCase("pt-BR")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
