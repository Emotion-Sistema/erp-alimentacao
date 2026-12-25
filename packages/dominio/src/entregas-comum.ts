/**
 * Entregas (E29 parte 1, decisão 0073; RC-14): o que a tela do caixa (Motoboys) e o aplicativo do motoboy (Minhas
 * entregas) recebem do servidor. Sem banco: pode ir para o navegador.
 */
import type { PagarNaEntregaDoPedido, RecebimentoDoMotoboy } from "./entregas-na-entrega-comum";

import type { TempoDoBairro } from "./entregas-rota-comum";

/**
 * O Entregue do motoboy pede o código de 4 dígitos do cliente (E29 parte 2, decisão 0073, H17). A parte 1 deixava DESLIGADO;
 * a parte 2 (migração 0104) LIGA junto com a regra. É também o critério objetivo da trava da skill `publicar` (revisão do PR
 * 399, B1): com a migração 0099 na `main` e isto `false`, a `main` não vai para a produção. Desligar aqui não abre nada: o
 * gatilho da 0104 recusa o Entregue sem o código certo nem a liberação do caixa.
 */
export const ENTREGA_EXIGE_CODIGO = true;

/** No máximo 6 pedidos numa saída (H6 da decisão 0073; ajustável). */
export const LIMITE_POR_SAIDA = 6;

/** Erros seguidos no código que travam a entrega (H17 da decisão 0073, parte 2). */
export const TENTATIVAS_DO_CODIGO = 3;

/**
 * A confirmação da entrega pelo código (E29 parte 2), para o motoboy e o caixa. NUNCA o código: só a situação.
 * - `pedir`: o motoboy digita o código que o cliente vê na página do pedido;
 * - `travado`: 3 erros seguidos; só o caixa libera (depois de falar com o cliente);
 * - `sem_codigo`: o caixa falou com o cliente e liberou a entrega sem o código;
 * - `indisponivel`: a entrega saiu sem código (faltou a chave do cofre no servidor); só com a liberação do caixa.
 */
export type ConfirmacaoDaEntrega = { situacao: "pedir" | "travado" | "sem_codigo" | "indisponivel"; restam: number };

/** O que o caixa faz com o código (H23 e H26): mais 3 tentativas (só travado) ou entregar sem o código. */
export const LIBERACOES_DO_CODIGO = ["nova_chance", "sem_codigo"] as const;
export type LiberacaoDoCodigo = (typeof LIBERACOES_DO_CODIGO)[number];
export const NOME_DA_LIBERACAO: Record<LiberacaoDoCodigo, string> = {
  nova_chance: "Dar mais 3 tentativas (o cliente achou o código)",
  sem_codigo: "Entregar sem o código (o cliente confirmou por telefone)",
};

export const MOTIVOS_NAO_ENTREGUE = ["ausente", "endereco_errado", "recusou", "outro"] as const;
export type MotivoNaoEntregue = (typeof MOTIVOS_NAO_ENTREGUE)[number];
export const NOME_DO_MOTIVO: Record<MotivoNaoEntregue, string> = {
  ausente: "Cliente ausente",
  endereco_errado: "Endereço errado",
  recusou: "Cliente recusou",
  outro: "Outro motivo",
};

/**
 * A situação do pedido de entrega na fila do caixa:
 * - `na_cozinha`: a produção ainda não terminou;
 * - `pronto_para_buscar`: o aviso de pronto saiu e ninguém trouxe ao caixa;
 * - `para_sair`: o atendente trouxe ("Levei ao caixa"): pode entrar numa saída;
 * - `com_motoboy`: numa saída, o motoboy ainda não tocou Saí;
 * - `na_rua`: o motoboy saiu;
 * - `voltou`: não foi entregue (com o motivo); pode entrar numa saída nova;
 * - `entregue_falta_fechar`: o motoboy entregou, mas a conta não está quitada (pagar na entrega, parte 5): fecha quando o
 *   caixa receber do motoboy e marcar Pago. Não sai de novo (revisão do PR 399, M2).
 */
export const SITUACOES_NA_EXPEDICAO = ["na_cozinha", "pronto_para_buscar", "para_sair", "com_motoboy", "na_rua", "voltou", "entregue_falta_fechar"] as const;
export type SituacaoNaExpedicao = (typeof SITUACOES_NA_EXPEDICAO)[number];
export const NOME_DA_SITUACAO_NA_EXPEDICAO: Record<SituacaoNaExpedicao, string> = {
  na_cozinha: "Na cozinha",
  pronto_para_buscar: "Pronto para buscar",
  para_sair: "Para sair",
  com_motoboy: "Com o motoboy",
  na_rua: "Na rua",
  voltou: "Voltou",
  entregue_falta_fechar: "Entregue, falta o Pago",
};
/** Só estes entram numa saída nova. */
export const PODE_SAIR: readonly SituacaoNaExpedicao[] = ["para_sair", "voltou"];

export type ItemDaEntrega = { descricao: string; quantidade: number };

export type PedidoNaExpedicao = {
  pedidoId: number;
  /** "Entrega: Ana" (o primeiro nome do cliente). */
  rotulo: string;
  bairro: string;
  /** O bairro (para a ordem sugerida: as paradas do mesmo bairro juntas; parte 4). */
  bairroId: number | null;
  /** O tempo do bairro que vale para a conta das paradas: o real pelo histórico ou o cadastrado (parte 4, H51). */
  tempo: TempoDoBairro | null;
  itens: ItemDaEntrega[];
  situacao: SituacaoNaExpedicao;
  /** Desde quando está nesta situação (ISO). */
  desde: string;
  /** Quando o pedido foi feito (ISO). */
  feitoEm: string;
  /** Com quem está (com_motoboy, na_rua) ou com quem voltou. */
  motoboy: string | null;
  /** A entrega em andamento (para tirar do motoboy antes do Saí). */
  entregaId: number | null;
  /** O motivo da volta (voltou). */
  motivo: string | null;
  /** Quantas vezes já saiu (0: nunca). */
  tentativas: number;
  /** Na rua: a confirmação pelo código (travado, liberado sem código...). Nunca o código. */
  confirmacao: ConfirmacaoDaEntrega | null;
  /** Pagar na entrega (parte 5): a forma, o valor e o troco que o motoboy leva. Nulo: pago online ou na fatura. */
  naEntrega: PagarNaEntregaDoPedido | null;
};

export type MotoboyNoTurno = {
  usuarioId: number;
  nome: string;
  /** Pedidos com ele agora (atribuídos ou na rua). */
  comEle: number;
  /** Desde quando está na rua (o Saí mais antigo da saída em andamento), ou nulo. */
  naRuaDesde: string | null;
  /**
   * Parte 4 (RC-14, sugestão 2): a hora estimada da volta à loja (ISO), pela conta das paradas da última saída dele (o tempo
   * de cada bairro; entregas-rota-comum.ts). Nulo: não está na rua, já devia ter voltado, ou um bairro da saída está sem tempo.
   */
  voltaEm: string | null;
  /** Na rua, mas sem previsão da volta (um bairro da saída sem tempo). */
  voltaSemPrevisao: boolean;
};

export type Expedicao = { agora: string; pedidos: PedidoNaExpedicao[]; motoboys: MotoboyNoTurno[]; limitePorSaida: number };

/**
 * A situação de uma entrega para o motoboy: recebida -> aceita -> saiu -> cheguei -> entregue | nao_entregue. `tirada`:
 * o caixa tirou antes do Saí. `cancelada`: a loja cancelou o pedido (traga de volta).
 */
export type SituacaoDaEntrega = "recebida" | "aceita" | "saiu" | "cheguei" | "entregue" | "nao_entregue" | "tirada" | "cancelada";
export const NOME_DA_SITUACAO_DA_ENTREGA: Record<SituacaoDaEntrega, string> = {
  recebida: "Recebida",
  aceita: "Aceita",
  saiu: "A caminho",
  cheguei: "Cheguei",
  entregue: "Entregue",
  nao_entregue: "Não entregue",
  tirada: "Tirada pelo caixa",
  cancelada: "Cancelado pela loja",
};
export const TERMINOU: readonly SituacaoDaEntrega[] = ["entregue", "nao_entregue", "tirada", "cancelada"];

export type EnderecoDaEntrega = { rua: string; numero: string; complemento: string | null; referencia: string | null; bairro: string };

export type EntregaDoMotoboy = {
  entregaId: number;
  ordem: number;
  situacao: SituacaoDaEntrega;
  /** O primeiro nome do cliente. */
  cliente: string;
  itens: ItemDaEntrega[];
  endereco: EnderecoDaEntrega;
  /** O que receber do cliente (pagar na entrega, parte 5); 0: pago online ou na fatura do convênio. */
  aReceberCentavos: number;
  /** Pagar na entrega (parte 5): a forma que o cliente escolheu, o valor e o troco a levar. Nulo: nada a receber. */
  naEntrega: PagarNaEntregaDoPedido | null;
  /** O que o motoboy registrou no Entregue (não é Pago: o caixa marca Pago na volta). */
  recebido: RecebimentoDoMotoboy | null;
  /** Só depois do Saí e até o fim da entrega (RC-14); antes e depois, nulo. Só números (DDD + número). */
  telefone: string | null;
  /** O motivo do "não entregue". */
  motivo: string | null;
  /** Na rua: pedir o código, travado ou liberado pelo caixa. O motoboy nunca recebe o código. */
  confirmacao: ConfirmacaoDaEntrega | null;
  em: { aceita: string | null; saiu: string | null; cheguei: string | null; fim: string | null };
  /** Parte 4: a hora prevista desta parada (ISO), somando as anteriores; nulo depois do fim ou com bairro sem tempo. */
  previstaEm: string | null;
};

export type SaidaDoMotoboy = {
  saidaId: number;
  criadaEm: string;
  /** recebida (falta aceitar) -> aceita (falta o Saí) -> na_rua -> terminada. */
  situacao: "recebida" | "aceita" | "na_rua" | "terminada";
  entregas: EntregaDoMotoboy[];
  /** Parte 4: a volta prevista à loja (ISO); nulo terminada ou com bairro sem tempo. */
  voltaEm: string | null;
};

/** `usuarioId`: de quem é a lista (o aparelho guarda os toques sem sinal separados por pessoa; revisão do PR 403). */
export type MinhasEntregas = { agora: string; usuarioId: number; saidas: SaidaDoMotoboy[] };

/** Endereço `geo:` (Android): abre o aplicativo de navegação do celular, sem serviço contratado (H13 da decisão 0073). */
export function enderecoNoMapa(e: EnderecoDaEntrega): string {
  const texto = [`${e.rua}, ${e.numero}`, e.bairro].join(" - ");
  return `geo:0,0?q=${encodeURIComponent(texto)}`;
}

/** WhatsApp do cliente (H12): o número brasileiro com o 55 na frente. */
export const whatsappDo = (telefone: string) => `https://wa.me/55${telefone.replace(/\D/g, "")}`;

// ---------------------------------------------------------------- parte 4: avisos e o dia do motoboy (decisão 0073)

/** Os motivos do "Problema na entrega" (H53). O texto é só no "Outro". */
export const MOTIVOS_DO_PROBLEMA = ["endereco", "cliente_nao_atende", "moto", "acidente", "atraso", "outro"] as const;
export type MotivoDoProblema = (typeof MOTIVOS_DO_PROBLEMA)[number];
export const NOME_DO_PROBLEMA: Record<MotivoDoProblema, string> = {
  endereco: "Não acho o endereço",
  cliente_nao_atende: "O cliente não atende",
  moto: "Problema na moto",
  acidente: "Acidente",
  atraso: "Trânsito ou atraso",
  outro: "Outro problema",
};
/** O mesmo problema da mesma entrega dentro deste tempo não avisa de novo (o caixa já sabe; H53). */
export const PROBLEMA_REPETIDO_MIN = 3;

/** "Meu dia" do motoboy (RC-14), no dia da loja, pela hora do servidor. Sem valores (parte 3 e 5). */
export type MeuDia = {
  /** O dia da loja (AAAA-MM-DD, no fuso da unidade). */
  dia: string;
  saidas: number;
  entregues: number;
  naoEntregues: number;
  /** Tempo médio do Saí ao Entregue, em minutos (nulo: nenhuma entrega hoje). Hora do servidor, nunca a do aparelho. */
  tempoMedioMin: number | null;
  problemas: number;
  entregas: { entregaId: number; fimEm: string; bairro: string; situacao: "entregue" | "nao_entregue"; minutos: number | null }[];
};

/** Uma retirada de pedido do iFood pelo entregador do iFood (só o registro; sem integração). */
export type RetiradaDoIfood = {
  id: number;
  codigo: string;
  entregador: string;
  observacao: string | null;
  por: string;
  em: string;
  anulada: { motivo: string; por: string; em: string } | null;
};
