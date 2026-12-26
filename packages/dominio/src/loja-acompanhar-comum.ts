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
 * - `entregue`: na retirada, a casa marcou Entregue em tudo; na entrega, o motoboy marcou Entregue (E29, decisão 0073); ou
 *   o pedido foi fechado (Pago e Entregue). Até a E29, o Entregue da casa na entrega virava "Saiu para entrega" (H4 da
 *   decisão 0068); agora o Entregue do atendente na entrega quer dizer "levei ao caixa" e não muda a etapa.
 * - `saiu` (só na entrega): o motoboy tocou Saí e a entrega não terminou: `saiu_para_entrega`. Se não entregou, o pedido
 *   voltou para a loja e a etapa volta a `pronto`.
 * - produção toda pronta (ou nada passa pela cozinha): `pronto`; na retirada, depois do "Peguei" do atendente,
 *   `pronto_para_retirada` (H5).
 * - alguma parte em preparo, ou parte pronta e parte não: `em_preparo`; alguma na fila: `na_fila`; tudo recebido: `recebido`.
 */
export function etapaDoPedido(p: { receber: "entrega" | "retirada"; producao: SituacaoDoItemOnline[]; peguei: boolean; entregue: boolean; saiu?: boolean }): EtapaDoPedido {
  if (p.entregue) return "entregue";
  if (p.saiu && p.receber === "entrega") return "saiu_para_entrega";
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
  /**
   * Na entrega, com o pedido na rua (E29 parte 2, decisão 0073): o código de 4 números que o cliente mostra ao entregador.
   * Nulo antes do Saí, depois do fim, na retirada, ou se a entrega saiu sem código (a página diz para falar com a loja).
   */
  codigoDeEntrega: string | null;
  /** Quando o servidor calculou (a página mostra "atualizado às"). */
  calculadoEm: string;
};

/** A resposta de "não achei" é UMA só: código errado, fora do formato, vencido ou da conta apagada (decisão 0068). */
export const LINK_NAO_ENCONTRADO = "Não encontramos este pedido. Confira o link: ele vale até 24 horas depois da entrega.";

/** De quanto em quanto tempo a página do link pergunta de novo (decisão 0068, H2). */
export const ATUALIZAR_A_CADA_S = 5;
/** Enquanto o pagamento se resolve (o Pix, a operadora do cartão). */
export const PAGANDO_A_CADA_S = 3;
/**
 * Dinheiro a devolver (a devolução é automática, mas pode levar horas; revisão do PR 344, B2: antes, a cada 3 s) ou cartão
 * sem confirmação (ainda pode virar "a devolver" ou se resolver; 2ª rodada, item 2: antes, parava).
 */
export const DEVOLVENDO_A_CADA_S = 60;
/** Com o pedido na rua (E29, decisão 0073): até o Entregue do motoboy; a previsão conta sozinha no aparelho. */
export const NA_RUA_A_CADA_S = 20;

/**
 * Quanto esperar até a próxima leitura da página do link (nulo: não pergunta mais). Para quando o pedido termina
 * (entregue) ou quando não há mais nada a acompanhar (devolvido, vencido, recusado, cancelado...). Na rua ("saiu para
 * entrega"), pergunta a cada 20 s até o Entregue do motoboy (E29; antes da E29 parava aqui: revisão do PR 344, B2).
 */
export function proximaLeituraEmMs(p: { situacao: string; acompanhamento: { etapa: EtapaDoPedido } | null }): number | null {
  if (p.situacao === "gerando" || p.situacao === "aguardando_pagamento") return PAGANDO_A_CADA_S * 1000;
  if (p.situacao === "a_devolver" || p.situacao === "sem_confirmacao") return DEVOLVENDO_A_CADA_S * 1000;
  const a = p.acompanhamento;
  if (!a || a.etapa === "entregue") return null;
  if (a.etapa === "saiu_para_entrega") return NA_RUA_A_CADA_S * 1000;
  return ATUALIZAR_A_CADA_S * 1000;
}
/**
 * O "Pagar" repetido com a chave de um carrinho que já virou pedido, e o link desse pedido já não vale (terminou há mais
 * de 24 h, passou de 7 dias, a conta foi apagada): a loja troca a chave e o cliente pode fazer um pedido novo (revisão do
 * PR 344, M1: antes, 500 e o carrinho preso). Nada é gravado. Texto neutro (2ª rodada, item 6): nem sempre o pedido
 * "terminou" (a conta pode ter sido apagada). A loja reconhece pelo `motivo` da resposta, nunca pelo texto (item 4).
 */
export const CARRINHO_JA_VIROU_PEDIDO = "Este carrinho já virou um pedido. Toque em Pagar de novo para fazer um pedido novo.";
/**
 * O que vem antes da chave do carrinho no resumo dela (SHA-256 em base64url; o mesmo de `loja_chave_resumo`, migração 0132). O
 * aparelho calcula o resumo para perguntar se um pedido é o do carrinho dele (`pedidoEDoCarrinho`), sem mandar a chave.
 */
export const PREFIXO_DA_CHAVE_DO_CARRINHO = "loja_pedido_chave:";
/** No máximo quantos resumos numa pergunta (os carrinhos que o aparelho lembra). */
export const CARRINHOS_POR_PERGUNTA = 10;

export const MOTIVO_CARRINHO_ENCERRADO = "carrinho_encerrado";

/** Depois do fim do pedido (fechado ou cancelado), o link vale mais este tempo (H6). */
export const LINK_VALE_HORAS_DEPOIS_DO_FIM = 24;
/** E nunca mais que isto depois do "Pagar" (pedido esquecido aberto não fica com link para sempre; H6). */
export const LINK_VALE_DIAS_NO_MAXIMO = 7;

// ---------------------------------------------------------------- pedir de novo (E28 parte 2, decisão 0070)

/**
 * Um item do pedido anterior, pronto para o carrinho (só o que o carrinho precisa; o indisponível vai sem o produto):
 * - `igual`: entra, com o preço de AGORA (o mesmo de antes);
 * - `preco_mudou`: entra, com o preço de agora, e a tela avisa (nunca com o preço antigo: o servidor recalcula tudo);
 * - `indisponivel`: NÃO entra (acabou, fora do horário, saiu do cardápio, a escolha não existe mais); a tela avisa.
 */
export type ItemParaPedirDeNovo =
  | {
      situacao: "igual" | "preco_mudou";
      produtoId: number;
      nome: string;
      quantidade: number;
      escolha?: { tamanhoId?: number | null; adicionais?: { id: number; quantidade: number }[]; combo?: { parteId: number; opcaoId: number }[] };
      observacao?: string;
      /** O texto da escolha como o servidor entende (tamanho, partes do combo, adicionais). */
      detalhe: string[];
      /** O preço de AGORA (o do servidor). */
      unitarioCentavos: number;
      aviso: string | null;
    }
  | { situacao: "indisponivel"; nome: string; quantidade: number; aviso: string };

/** O que "Pedir de novo" devolve: o jeito de receber do pedido anterior e os itens. Nada de endereço, nome ou valores. */
export type PedidoDeNovo = { receber: "entrega" | "retirada"; itens: ItemParaPedirDeNovo[] };

/** Um pedido online da conta do cliente (a lista "Seus pedidos"). `ref` só serve para pedir o link (com a conta logada). */
export type PedidoDaConta = {
  ref: number;
  em: string;
  receber: "entrega" | "retirada";
  totalCentavos: number;
  /** "Aguardando o pagamento", "Em andamento", "Concluído", "Cancelado"... (o detalhe é no link). */
  texto: string;
  /** Feito no totem da loja (PR T2c): não tem link de acompanhamento (o totem mostra a senha e o QR "acompanhe"). */
  doTotem: boolean;
  /** A sobremesa guardada para depois deste pedido do totem (PR T2c; H20); nula sem ela. */
  sobremesa: SobremesaNaConta | null;
};

/**
 * A sobremesa no fim do pedido do totem, como o app mostra (PR T2c; H20 e H21): guardada (vai sozinha em `vaiAs`), pedida (o
 * pedido "Pode preparar" chegou e a cozinha já vai receber), enviada (com a previsão de ficar pronta, quando há) ou acabou (faltou
 * na hora de ir, ou a equipe encerrou: "A equipe vai falar com você"; revisão do PR 611, B1).
 */
export type SobremesaNaConta = {
  estado: "guardada" | "pedida" | "enviada" | "acabou";
  /** Ex.: "1x Brownie com sorvete". */
  itens: string[];
  vaiAs: string;
  previsao: { texto: string; previstoPara: string } | null;
};
