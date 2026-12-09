/**
 * Núcleo fiscal (E20 parte 1; RC-06; decisão 0048): o que a tela e o servidor usam em comum. Sem banco.
 *
 * Regra de ouro: nenhuma regra fiscal foi inventada. Os campos fiscais do produto só têm conferência de FORMATO; série,
 * último número, regime e prazo de cancelamento vêm do dono e do contador ("a definir com o contador").
 */

/**
 * A situação do documento fiscal, separada do pedido, do pagamento e da entrega:
 * pendente → enviando → autorizada / rejeitada / em contingência; autorizada → cancelamento pedido → cancelada /
 * cancelamento recusado. Rejeitada → (corrigir) → pendente de novo, com a MESMA referência (nunca outra nota).
 */
export const SITUACOES_DA_NOTA = ["pendente", "enviando", "autorizada", "rejeitada", "contingencia", "cancelamento_pedido", "cancelada", "cancelamento_recusado"] as const;
export type SituacaoDaNota = (typeof SITUACOES_DA_NOTA)[number];

export const NOME_DA_SITUACAO_DA_NOTA: Readonly<Record<SituacaoDaNota, string>> = {
  pendente: "Pendente",
  enviando: "Enviando",
  autorizada: "Autorizada",
  rejeitada: "Rejeitada",
  contingencia: "Em contingência",
  cancelamento_pedido: "Cancelamento pedido",
  cancelada: "Cancelada",
  cancelamento_recusado: "Cancelamento recusado",
};

/** Cor da situação, sempre com a palavra (visual Balcão): rejeitada e recusada pedem ação; autorizada é ok. */
export const SELO_DA_SITUACAO_DA_NOTA: Readonly<Record<SituacaoDaNota, "ok" | "atencao" | "urgente" | "info" | "inativo">> = {
  pendente: "info",
  enviando: "info",
  autorizada: "ok",
  rejeitada: "urgente",
  contingencia: "atencao",
  cancelamento_pedido: "info",
  cancelada: "inativo",
  cancelamento_recusado: "atencao",
};

/** Uma frase para quem não é do fiscal (a tela do caixa e a gaveta). */
export function textoDaSituacaoDaNota(s: SituacaoDaNota): string {
  switch (s) {
    case "pendente":
      return "A nota vai ser enviada ao emissor.";
    case "enviando":
      return "A nota foi enviada ao emissor e espera a resposta.";
    case "autorizada":
      return "Nota autorizada.";
    case "rejeitada":
      return "A nota foi rejeitada. Quem cuida do fiscal foi avisado para corrigir e reenviar.";
    case "contingencia":
      return "A nota foi emitida em contingência e o emissor vai transmiti-la depois.";
    case "cancelamento_pedido":
      return "O cancelamento da nota foi pedido ao emissor.";
    case "cancelada":
      return "Nota cancelada.";
    case "cancelamento_recusado":
      return "O emissor recusou o cancelamento: a nota continua valendo.";
  }
}

/** Situações em que a nota está "viva" (não cancelada): um pedido nunca tem duas. */
export const notaViva = (s: SituacaoDaNota) => s !== "cancelada";

export const REGIMES = ["a_definir", "simples_nacional", "lucro_presumido", "lucro_real"] as const;
export type Regime = (typeof REGIMES)[number];
export const NOME_DO_REGIME: Readonly<Record<Regime, string>> = {
  a_definir: "A definir com o contador",
  simples_nacional: "Simples Nacional",
  lucro_presumido: "Lucro Presumido",
  lucro_real: "Lucro Real",
};

export const NUMERACOES = ["provedor", "sistema"] as const;
export type Numeracao = (typeof NUMERACOES)[number];
export const NOME_DA_NUMERACAO: Readonly<Record<Numeracao, string>> = {
  provedor: "O emissor numera (o sistema guarda o número que ele devolve)",
  sistema: "O sistema numera (série e último número vêm do dono)",
};

/** Formatos (só formato: o valor certo é o contador quem diz). */
export const FORMATO_FISCAL = {
  ncm: { regex: /^[0-9]{8}$/, texto: "8 números" },
  cfop: { regex: /^[0-9]{4}$/, texto: "4 números" },
  cst: { regex: /^[0-9]{2,3}$/, texto: "2 números (CST) ou 3 (CSOSN)" },
  origem: { regex: /^[0-9]$/, texto: "1 número" },
} as const;
export type CampoFiscal = keyof typeof FORMATO_FISCAL;
export const CAMPOS_FISCAIS: readonly CampoFiscal[] = ["ncm", "cfop", "cst", "origem"];
export const NOME_DO_CAMPO_FISCAL: Readonly<Record<CampoFiscal, string>> = { ncm: "NCM", cfop: "CFOP", cst: "CST/CSOSN", origem: "origem" };

/** O cadastro fiscal de um produto (cada campo opcional; nulo = ainda não preenchido). */
export type FiscalDoProduto = { ncm: string | null; cfop: string | null; cst: string | null; origem: string | null };

/** O que falta no cadastro fiscal (para emitir, o cadastro mínimo pede os quatro; hipótese 5 da decisão 0048). */
export function faltaNoFiscal(f: FiscalDoProduto | null): CampoFiscal[] {
  return CAMPOS_FISCAIS.filter((c) => !f || !f[c]);
}

/** "Falta o NCM e o CFOP de Café expresso." */
export function textoDoQueFalta(produto: string, falta: readonly CampoFiscal[]): string {
  const nomes = falta.map((c) => (c === "origem" ? "a origem" : `o ${NOME_DO_CAMPO_FISCAL[c]}`));
  const lista = nomes.length <= 1 ? (nomes[0] ?? "") : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
  return `Falta ${lista} de ${produto}.`;
}

/** Referência da nota no emissor (chave de idempotência): a mesma em toda tentativa do documento. */
export function referenciaDaNota(unidadeId: number, pedidoId: number, sequencia: number): string {
  return `ERPU${unidadeId}P${pedidoId}N${sequencia}`;
}

/** Linha da lista "Notas fiscais". */
export type NotaNaLista = {
  id: number;
  pedidoId: number;
  /** Mesa 4, Balcão 12, ... */
  rotulo: string;
  situacao: SituacaoDaNota;
  serie: number | null;
  numero: number | null;
  totalCentavos: number;
  criadaEm: string;
  atualizadaEm: string;
  /** Motivo da rejeição ou da recusa (só nessas situações). */
  motivo: string | null;
};

export type ItemDaNota = { produtoId: number; produto: string; quantidade: number; unitarioCentavos: number; totalCentavos: number };
export type PagamentoDaNota = { forma: string; valorCentavos: number };
/** A venda como estava no Pago (guardada no documento). */
export type VendaDaNota = {
  itens: ItemDaNota[];
  itensCentavos: number;
  descontoCentavos: number;
  /** Tipo do desconto (porcento, valor, cortesia, funcionario, convenio): como aparece na nota é do contador. */
  descontoTipo: string | null;
  servicoCentavos: number;
  totalCentavos: number;
  pagamentos: PagamentoDaNota[];
};

export type EventoDaNota = { situacao: SituacaoDaNota; por: string; em: string; codigo: string | null; motivo: string | null };
export type EnvioDaNota = { operacao: "emitir" | "consultar" | "cancelar"; em: string; resultado: string | null; detalhe: string | null };

export type DetalheDaNota = NotaNaLista & {
  referencia: string;
  numeracao: Numeracao;
  chave: string | null;
  protocolo: string | null;
  venda: VendaDaNota;
  historico: EventoDaNota[];
  envios: EnvioDaNota[];
  /** Quando foi autorizada (o prazo de cancelamento conta daqui). */
  autorizadaEm: string | null;
  /** Até quando dá para pedir o cancelamento; nulo: prazo a definir com o contador (ou nota não autorizada). */
  cancelarAte: string | null;
  prazoDefinido: boolean;
  podeReenviar: boolean;
  podeCancelar: boolean;
  /** O emissor de agora é o de simulação (nota sem valor fiscal). */
  simulacao: boolean;
};

/** A nota como o caixa vê na conta do pedido: só a situação e o motivo, nada do financeiro. */
export type NotaNoCaixa = { situacao: SituacaoDaNota; texto: string; motivo: string | null };

export type ConfigFiscal = {
  emissaoLigada: boolean;
  ambiente: "homologacao";
  regime: Regime;
  numeracao: Numeracao;
  serie: number | null;
  ultimoNumero: number | null;
  prazoCancelamentoMinutos: number | null;
  /** Quem mudou por último e quando (nulo: nunca configurado). */
  por: string | null;
  em: string | null;
};

export type TelaDaConfigFiscal = {
  config: ConfigFiscal;
  /** O emissor ligado neste servidor (pela configuração do servidor; nulo: nenhum, a definir com o contador). */
  emissor: { nome: string; simulacao: boolean } | null;
  /** Numeração do sistema: a série já foi usada (o último número não muda mais) e o próximo número. */
  serieUsada: boolean;
  proximoNumero: number | null;
  podeMudar: boolean;
};

/** Sem configuração: emissão desligada e tudo a definir. */
export const CONFIG_FISCAL_PADRAO: ConfigFiscal = {
  emissaoLigada: false,
  ambiente: "homologacao",
  regime: "a_definir",
  numeracao: "provedor",
  serie: null,
  ultimoNumero: null,
  prazoCancelamentoMinutos: null,
  por: null,
  em: null,
};

export type TelaDoFiscalDoProduto = { fiscal: FiscalDoProduto; por: string | null; em: string | null; podeMudar: boolean };

/** Aviso das telas quando o emissor ligado é o de simulação. */
export const AVISO_DA_SIMULACAO = "Emissor de simulação: as notas são de teste e não têm valor fiscal.";
