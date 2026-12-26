/**
 * Telas da produção (E14; RC-10; decisão 0035): tipos e regras de cor que o tablet e o servidor usam.
 * Sem banco: pode ir para o navegador.
 */

export const SITUACOES = ["novo", "fila", "preparo", "pronto", "enviado"] as const;
export type Situacao = (typeof SITUACOES)[number];
/** O que a cozinha pode tocar no cartão (Enviar é só no Elevador). */
export type Toque = "fila" | "preparo" | "pronto";

export const NOME_DA_SITUACAO: Record<Situacao, string> = {
  novo: "Novo",
  fila: "Na fila",
  preparo: "Em preparo",
  pronto: "Pronto",
  enviado: "No elevador",
};

/** Ordem das situações: tocar numa que já passou não muda nada (toque duplo, outro tablet). */
export const ORDEM_DA_SITUACAO: Record<Situacao, number> = { novo: 0, fila: 1, preparo: 2, pronto: 3, enviado: 4 };

export const TELAS = ["tudo", "geral", "tipos", "elevador"] as const;
export type TelaDaEstacao = (typeof TELAS)[number];
export const NOME_DA_TELA: Record<TelaDaEstacao, string> = {
  tudo: "Tudo (ainda não escolhida)",
  geral: "Geral da cozinha",
  tipos: "Por tipo de produto",
  elevador: "Elevador",
};

/**
 * Limites das cores (RC-10 §3; hipótese da decisão 0035, ajustáveis depois): em preparo, verde até 70%
 * do tempo, amarelo até 100%, vermelho acima. Novo ou na fila: muda pela espera.
 */
export const PREPARO_ATENCAO = 0.7;
export const ESPERA_ATENCAO_S = 3 * 60;
export const ESPERA_ATRASO_S = 6 * 60;
/** Por quanto tempo dá para desfazer um toque. */
export const DESFAZER_S = 30;

export type Cor = "branco" | "azul" | "verde" | "amarelo" | "vermelho" | "pronto" | "enviado";

/** A cor do item agora (`agoraMs` = relógio do servidor, para o tablet que volta ver o certo). */
export function corDoItem(i: { situacao: Situacao; desde: string; prazoS: number | null }, agoraMs: number): Cor {
  const passou = Math.max(0, (agoraMs - Date.parse(i.desde)) / 1000);
  if (i.situacao === "pronto") return "pronto";
  if (i.situacao === "enviado") return "enviado";
  if (i.situacao === "preparo") {
    const prazo = i.prazoS ?? 600;
    return passou > prazo ? "vermelho" : passou > prazo * PREPARO_ATENCAO ? "amarelo" : "verde";
  }
  if (passou > ESPERA_ATRASO_S) return "vermelho";
  if (passou > ESPERA_ATENCAO_S) return "amarelo";
  return i.situacao === "novo" ? "branco" : "azul";
}

/** Quanto falta (negativo: atrasado) do preparo, em segundos. */
export function faltaDoPreparo(i: { desde: string; prazoS: number | null }, agoraMs: number): number {
  return Math.round((i.prazoS ?? 600) - (agoraMs - Date.parse(i.desde)) / 1000);
}

/** Urgência para ordenar os cartões: o mais urgente primeiro (atrasado, depois perto do prazo, depois espera). */
export function urgenciaDoItem(i: { situacao: Situacao; desde: string; prazoS: number | null }, agoraMs: number): number {
  const passou = Math.max(0, (agoraMs - Date.parse(i.desde)) / 1000);
  if (i.situacao === "pronto" || i.situacao === "enviado") return -1;
  if (i.situacao === "preparo") return passou / (i.prazoS ?? 600);
  return passou / ESPERA_ATRASO_S;
}

export type ItemNaTela = {
  /** O item do ticket (o que se toca). */
  id: number;
  pedidoItemId: number;
  descricao: string;
  /** Quantas ainda valem (o que foi tirado depois do envio já descontado). */
  quantidade: number;
  /** Tiradas depois do envio (alteração do pedido): destaque e alerta na tela. */
  tiradas: number;
  cancelado: boolean;
  situacao: Situacao;
  /** Desde quando está nesta situação (Em preparo: o início do preparo). */
  desde: string;
  /** Em preparo: o prazo gravado no início; nas outras, o tempo do produto (para mostrar). */
  prazoS: number | null;
  /**
   * Alerta de alergia do item (Clube, parte 5 da 0072, H33): "ALERGIA: glúten, ovos" só nos itens do titular de um membro
   * com alergia registrada; nulo nos outros. Nunca o nome da pessoa.
   */
  alerta: string | null;
  /** O último toque (para Desfazer): só se foi deste tablet e há menos de 30 s. */
  desfazer: { eventoId: number; ate: string } | null;
};

export type CartaoNaTela = {
  ticketId: number;
  pedidoId: number;
  /** "Mesa 4", "Balcão: Ana", "Retirada: João". */
  rotulo: string;
  /** Senha do dia para chamar o cliente ("047"; migração 0123): por enquanto só no pedido do totem; senão nula. */
  senha: string | null;
  tipoPedido: "mesa" | "balcao" | "retirada";
  tipoProducaoId: number;
  tipoProducao: string;
  area: "cozinha" | "cafeteria";
  criadoEm: string;
  /** Prioridade manual do pedido (tela Geral; E16): passa à frente. */
  prioridade: boolean;
  itens: ItemNaTela[];
};

export type FilaDaTela = {
  /** Relógio do servidor (o tablet acerta o próprio por ele). */
  agora: string;
  tela: TelaDaEstacao;
  tipos: { id: number; nome: string }[];
  cartoes: CartaoNaTela[];
  /** Tela Geral (e "Tudo"): a fila de cada tipo, para remanejar gente (gargalo à vista; E16). */
  gargalo?: { tipoId: number; nome: string; esperaS: number; pedidos: number; capacidade: number }[];
};

/** Resumo do item para o atendente e para o cliente da mesa. Nulo: não passa pela produção. */
export type SituacaoNaProducao = { situacao: Situacao; texto: string };

/** Junta as situações das partes do item (combo: cada parte num tipo): vale a mais atrasada. */
export function resumoDaProducao(partes: Situacao[]): SituacaoNaProducao | null {
  if (!partes.length) return null;
  const s = partes.reduce((a, b) => (ORDEM_DA_SITUACAO[b] < ORDEM_DA_SITUACAO[a] ? b : a));
  const texto = s === "novo" ? "Enviado à cozinha" : NOME_DA_SITUACAO[s];
  return { situacao: s, texto };
}

// ---------------------------------------------------------------- aviso ao atendente (E15)

export type ParteDaRetirada = "tudo" | "cozinha" | "cafeteria";
export type LocalDeRetirada = "elevador" | "cozinha" | "cafeteria";
export const NOME_DO_LOCAL_DE_RETIRADA: Record<LocalDeRetirada, string> = { elevador: "Elevador", cozinha: "Cozinha", cafeteria: "Cafeteria" };

export type RetiradaNaTela = {
  id: number;
  pedidoId: number;
  rodadaId: number;
  rotulo: string;
  parte: ParteDaRetirada;
  locais: LocalDeRetirada[];
  itens: { descricao: string; quantidade: number }[];
  criadaEm: string;
  /** É de quem enviou (eu) ou já subiu para todos. */
  paraMim: boolean;
  subiu: boolean;
  /** Quem enviou (o primeiro a ser avisado). */
  paraQuem: string;
  pegouQuem: string | null;
  pegouEm: string | null;
  /**
   * Pedido de entrega da loja online (E29, decisão 0073): o atendente leva ao caixa ("Levei ao caixa", o mesmo Entregue);
   * quem entrega ao cliente é o motoboy.
   */
  entrega: boolean;
};

export type MinhasRetiradas = {
  agora: string;
  /** Prontas, esperando alguém buscar. */
  aguardando: RetiradaNaTela[];
  /** Eu peguei e ainda não marquei Entregue. */
  aEntregar: RetiradaNaTela[];
  /** O cargo pode tocar Peguei e Entregue (o supervisor só vê). */
  podePegar: boolean;
};

