/**
 * Devoluções online (E27 parte 2, decisão 0058): as partes sem banco, usadas pela tela "Devoluções online" e pelo
 * servidor. Dinheiro sempre em centavos inteiros.
 */

/**
 * pendente: na fila do worker; enviado: pedida ao provedor e ainda sem confirmação; falhou: parou depois de N falhas (ou
 * o provedor informou outro valor); a_conferir: veio de antes da parte 2 (pode já ter sido devolvida à mão): a gerência
 * decide; resolvido_a_mao: a gerência encerrou à mão, com motivo (o sistema não mexeu no dinheiro).
 */
export type SituacaoDaDevolucao = "pendente" | "enviado" | "falhou" | "estornado" | "a_conferir" | "resolvido_a_mao";

export const NOME_DA_SITUACAO_DA_DEVOLUCAO: Record<SituacaoDaDevolucao, string> = {
  pendente: "Na fila",
  enviado: "Pedida ao provedor",
  falhou: "Com falha",
  estornado: "Devolvida",
  a_conferir: "A conferir",
  resolvido_a_mao: "Resolvida à mão",
};

/** O selo de cada situação (sempre com a palavra). */
export const SELO_DA_SITUACAO_DA_DEVOLUCAO: Record<SituacaoDaDevolucao, "ok" | "atencao" | "urgente" | "info"> = {
  pendente: "info",
  enviado: "atencao",
  falhou: "urgente",
  estornado: "ok",
  a_conferir: "atencao",
  resolvido_a_mao: "ok",
};

/** Por que o dinheiro volta (o motivo da cobrança online que foi para a devolução). */
export const NOME_DO_MOTIVO_DA_DEVOLUCAO: Record<string, string> = {
  sem_estoque: "Faltou insumo para fazer",
  loja_fechada: "A loja fechou ou pausou antes da confirmação",
  valor_diferente: "Pago com valor diferente",
  pago_depois_de_vencer: "Pago depois de vencer",
  confirmado_apos_encerrar: "Confirmação chegou depois de vencer",
  cobranca_encerrada: "Cancelado no totem antes da confirmação",
  conta_mudou: "A conta não bateu com o pago",
  cobranca_ja_paga: "Cobrança já estava paga",
  cancelado_pela_equipe: "Cancelado pela gerência",
  expirado: "Cobrança vencida antes da confirmação",
  falhou: "Resposta do provedor perdida",
  cobrado_apos_conferencia: "Cartão cobrado depois do prazo de conferência",
};
/**
 * O nome do motivo para a tela. Com a forma (revisão do PR 719, L2): o "pago depois do prazo de conferência" é do cartão incerto
 * e também do Pix online de que a conferência desistiu (o Pix não diz "Cartão").
 */
export const nomeDoMotivoDaDevolucao = (m: string | null, forma?: "pix" | "cartao" | "cartao_presencial") =>
  m === "cobrado_apos_conferencia" && forma === "pix" ? "Pix confirmado depois de o sistema desistir de conferir" : m ? (NOME_DO_MOTIVO_DA_DEVOLUCAO[m] ?? m) : "—";

export const NOME_DA_FORMA_ONLINE: Record<"pix" | "cartao" | "cartao_presencial", string> = { pix: "Pix", cartao: "Cartão", cartao_presencial: "Cartão na maquininha do totem" };

/** O que deu errado na última tentativa (código curto do servidor). */
export const NOME_DO_ERRO_DA_DEVOLUCAO: Record<string, string> = {
  recusada: "O provedor recusou a devolução",
  sem_resposta: "O provedor não respondeu",
  tempo_esgotado: "O provedor demorou demais",
  erro_do_provedor: "O provedor respondeu com erro",
  resposta_invalida: "O provedor respondeu errado",
  provedor_desligado: "O provedor desta forma de pagamento está desligado aqui",
  valor_diferente: "O provedor devolveu um valor diferente",
  outra_devolucao: "O provedor informou outra devolução",
  erro_ao_gravar: "Erro ao gravar a resposta do provedor",
};
export const nomeDoErroDaDevolucao = (e: string | null) => (e ? (NOME_DO_ERRO_DA_DEVOLUCAO[e] ?? e) : null);

/** Falhas seguidas até parar e avisar a gerência (hipótese H5 da decisão 0058). */
export const FALHAS_ATE_PARAR = 5;
/** Espera crescente entre as tentativas (hipótese H5): 1, 2, 4, 8 minutos... até 1 hora. */
export const ESPERA_BASE_SEGUNDOS = 60;
export const ESPERA_MAXIMA_SEGUNDOS = 3600;
export function esperaDaTentativa(falhas: number): number {
  return Math.min(ESPERA_MAXIMA_SEGUNDOS, ESPERA_BASE_SEGUNDOS * 2 ** Math.max(0, falhas - 1));
}

/** Uma linha da lista "Devoluções online". Sem dado pessoal do cliente: o pedido, o valor e a situação. */
export type DevolucaoOnline = {
  id: number;
  pedidoId: number;
  forma: "pix" | "cartao" | "cartao_presencial";
  valorCentavos: number;
  motivo: string | null;
  situacao: SituacaoDaDevolucao;
  /** Falhas seguidas desde a última tentativa pedida (zera no "Tentar de novo"). */
  falhas: number;
  erro: string | null;
  /** Quando o worker tenta de novo (só na fila e pedida ao provedor). */
  proximaEm: string | null;
  criadaEm: string;
  devolvidaEm: string | null;
  /** O provedor é o de simulação (homologação e treino): nada de dinheiro de verdade. */
  simulacao: boolean;
};

export type PassoDaDevolucao = {
  tipo:
    | "criado"
    | "em_processamento"
    | "devolvido"
    | "recusado"
    | "sem_resposta"
    | "falhou"
    | "tentar_de_novo"
    | "repetido"
    | "valor_diferente"
    | "desconhecida"
    | "resolvido_a_mao";
  origem: "sistema" | "worker" | "aviso" | "pessoa";
  por: string;
  em: string;
  detalhe: string | null;
  /** O motivo escrito pela pessoa (no "resolvido à mão"). */
  motivo: string | null;
};

export const NOME_DO_PASSO_DA_DEVOLUCAO: Record<PassoDaDevolucao["tipo"], string> = {
  criado: "Entrou na fila da devolução",
  em_processamento: "Pedida ao provedor, esperando a confirmação",
  devolvido: "O provedor confirmou a devolução",
  recusado: "O provedor recusou",
  sem_resposta: "Sem resposta do provedor",
  falhou: "Parou depois de várias falhas: a gerência foi avisada",
  tentar_de_novo: "Tentar de novo",
  repetido: "Confirmação repetida (sem efeito)",
  valor_diferente: "O provedor informou outro valor: conferir",
  desconhecida: "Resposta do provedor que não é desta devolução (sem efeito)",
  resolvido_a_mao: "Resolvida à mão pela gerência",
};

export type DetalheDaDevolucao = DevolucaoOnline & {
  passos: PassoDaDevolucao[];
  /** O cancelamento da gerência que gerou a devolução (nulo quando veio do pagamento que não deu para fazer). */
  cancelamento: { motivo: string; por: string; em: string; materialServe: boolean; producao: "antes" | "depois" } | null;
  /** Quem vê pode tentar de novo (ou, na "a conferir", devolver pelo provedor) e a situação permite. */
  podeTentarDeNovo: boolean;
  /** Pode encerrar à mão ("Já devolvido à mão" ou "Resolvido no painel do provedor"): só na "a conferir" e na com falha. */
  podeResolverAMao: boolean;
};

/**
 * Risco assumido (revisão da parte 2): encerrar à mão uma devolução parada por falta de resposta pode coincidir com o
 * provedor processar o último pedido de devolução (a mesma chave). A proteção é do provedor, que nunca devolve mais do que
 * o pago. A tela mostra esta linha antes de confirmar.
 */
export const RISCO_DE_RESOLVER_A_MAO =
  "Atenção: se o provedor ainda processar o último pedido desta devolução, ele pode devolver também; ele nunca devolve mais do que o valor pago. Confira no painel do provedor antes de confirmar.";

/** O pedido online pago, para a gerência conferir antes de cancelar. Sem dado pessoal do cliente. */
export type PedidoOnlineParaCancelar = {
  pedidoId: number;
  /** Nulo: sem cobrança online (a empresa do convênio paga tudo na fatura; decisão 0059). */
  forma: "pix" | "cartao" | "cartao_presencial" | null;
  /** O que foi pago online (zero sem cobrança online). */
  valorCentavos: number;
  /** A parte da empresa na fatura do mês (convênio; decisão 0059): sai da fatura no cancelamento. */
  faturaCentavos: number;
  pagoEm: string | null;
  itens: { nome: string; quantidade: number; totalCentavos: number }[];
  /** "antes": nenhum item começou a ser preparado; "depois": a cozinha já começou. */
  producao: "antes" | "depois";
  podeCancelar: boolean;
  /** Por que não dá para cancelar (nulo quando dá). */
  porqueNao: string | null;
  /** Pedido para pagar na entrega (E29 parte 5, H78): o cancelamento diz se foi a pedido do cliente (suspende) ou da loja. */
  naEntrega: boolean;
};
