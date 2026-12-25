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
 * Pendente ou rejeitada → descartada (nunca autorizada e não vale mais: a conta mudou ou alguém a descartou, com motivo);
 * a próxima nota do pedido nasce do Pago de agora.
 */
export const SITUACOES_DA_NOTA = ["pendente", "enviando", "autorizada", "rejeitada", "contingencia", "cancelamento_pedido", "cancelada", "cancelamento_recusado", "descartada"] as const;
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
  descartada: "Descartada",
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
  descartada: "inativo",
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
    case "descartada":
      return "Nota descartada sem ter sido autorizada (a conta mudou ou alguém a descartou). A nota certa sai do Pago de agora.";
  }
}

/** Situações em que a nota está "viva" (não cancelada): um pedido nunca tem duas. */
export const notaViva = (s: SituacaoDaNota) => s !== "cancelada" && s !== "descartada";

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

/**
 * Referência da nota no emissor (chave de idempotência): a mesma em toda tentativa do documento. Leva o código desta
 * instalação (fiscal_instalacao), para não repetir referência depois de reverter a migração ou restaurar um backup.
 */
export function referenciaDaNota(instalacao: string, unidadeId: number, pedidoId: number, sequencia: number): string {
  return `ERP${instalacao}U${unidadeId}P${pedidoId}N${sequencia}`;
}

/**
 * Tira de um texto vindo do emissor (erro, motivo, detalhe) o que pode ser segredo: usuário e senha no endereço, a parte
 * de pesquisa (?token=...), cabeçalhos de autorização (também entre aspas), "Bearer ...", chaves como token, senha, csc,
 * accessToken, apiKey, clientSecret e private_key (com ou sem dois-pontos) e sequências longas opacas. É uma rede de
 * segurança: na parte 2, o adaptador monta a mensagem só com o que pode aparecer (lista do permitido).
 */
export function semSegredos(texto: string): string {
  return (
    texto
      // usuário e senha no endereço: https://usuario:senha@servidor
      .replace(/\b(https?:\/\/)[^\s/@"'<>]+@/gi, "$1[removido]@")
      // a parte de pesquisa do endereço (?token=...)
      .replace(/(https?:\/\/[^\s?#"'<>]+)\?[^\s"'<>]*/gi, "$1?[removido]")
      // cabeçalhos, também entre aspas (JSON): o valor sai até o fim da linha
      .replace(/(["']?)\b(proxy-authorization|authorization|set-cookie|cookie|x-api-key|api-key|apikey)\1\s*[:=]\s*[^\n,;}]*/gi, "$1$2$1: [removido]")
      .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, "$1 [removido]")
      // chave = valor e "chave": "valor", também em camelCase (accessToken, apiKey, clientSecret, privateKey)
      .replace(
        /\b(access[_-]?token|refresh[_-]?token|client[_-]?secret|api[_-]?key|private[_-]?key|token|senha|password|passwd|secret|segredo|csc|certificado|pfx)\b(\s*["']?\s*[:=]\s*["']?)[^\s&"',;}]+/gi,
        "$1$2[removido]",
      )
      // "csc 123456", "token ab12cd" (sem dois-pontos): só quando o valor tem número (não tira "senha incorreta")
      .replace(/\b(csc|token|senha|password|secret|pin)\s+(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{4,}/gi, "$1 [removido]")
      // sequências longas opacas (tokens, pedaços de certificado)
      .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, "[removido]")
  );
}

/** Forma e desconto que a pessoa não pode ver (conta do funcionário ou convênio) aparecem assim. */
export const FORMA_ESCONDIDA = "outra";
export const DESCONTO_ESCONDIDO = "outro";

/**
 * A venda como a pessoa pode ver (B3 da revisão; o mesmo cuidado de caixa-fechamento.ts): sem funcionarios.consumo, a
 * conta do funcionário e o desconto de funcionário viram "outra forma" e "outro desconto"; sem financeiro.ver nem
 * convenios.gerenciar, a fatura da empresa e o desconto de convênio também. Os valores ficam (são os da nota).
 */
export function vendaParaQuemVe(v: VendaDaNota, pode: { funcionario: boolean; convenio: boolean }): VendaDaNota {
  const formaEscondida = (f: string) => (!pode.funcionario && f === "conta_funcionario") || (!pode.convenio && f === "fatura_empresa");
  const descontoEscondido = (t: string | null) => (!pode.funcionario && t === "funcionario") || (!pode.convenio && t === "convenio");
  const pagamentos = new Map<string, number>();
  for (const p of v.pagamentos) {
    const f = formaEscondida(p.forma) ? FORMA_ESCONDIDA : p.forma;
    pagamentos.set(f, (pagamentos.get(f) ?? 0) + p.valorCentavos);
  }
  // A parte do desconto fora dos itens só existe com o desconto de funcionário da loja online (que vale sobre a entrega): sem
  // funcionarios.consumo ela sai (revisão do PR 428, BAIXO 4); continua dentro do desconto da nota (`descontoCentavos`).
  // E o desconto de cada item também sai quando o tipo fica escondido ou quando há essa parte (2ª revisão do PR 428, BAIXO 2):
  // senão o desconto da nota menos a soma dos itens daria a parte escondida, e os itens diriam quais foram do convênio. A
  // gaveta mostra então só o desconto total.
  const { descontoForaDosItensCentavos, ...resto } = v;
  const semPorItem = descontoEscondido(v.descontoTipo) || (!pode.funcionario && (descontoForaDosItensCentavos ?? 0) > 0);
  return {
    ...resto,
    itens: semPorItem ? v.itens.map(({ descontoCentavos: _d, ...i }) => (void _d, i)) : v.itens,
    ...(pode.funcionario && descontoForaDosItensCentavos !== undefined ? { descontoForaDosItensCentavos } : {}),
    descontoTipo: descontoEscondido(v.descontoTipo) ? DESCONTO_ESCONDIDO : v.descontoTipo,
    pagamentos: [...pagamentos].map(([forma, valorCentavos]) => ({ forma, valorCentavos })),
  };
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
  /** Nulo para quem vê restrito (só fiscal.emitir: supervisor e caixa; decisão 0048, H2): sem valores. */
  totalCentavos: number | null;
  criadaEm: string;
  atualizadaEm: string;
  /** Motivo da rejeição, da recusa ou do descarte (só nessas situações). */
  motivo: string | null;
  /** Numeração do sistema e a nota nunca foi autorizada (descartada): o número fica a inutilizar (a definir com o contador). */
  aInutilizar: boolean;
};

export type ItemDaNota = {
  produtoId: number;
  produto: string;
  quantidade: number;
  unitarioCentavos: number;
  totalCentavos: number;
  /**
   * O desconto deste item (contador, 25/12/2026: o desconto vai na nota no item a que pertence; decisão 0048, H10). Ausente
   * nas notas de antes: na emissão, o desconto delas é repartido pelos itens (`descontoNosItens`, a conta inteira).
   */
  descontoCentavos?: number;
};
export type PagamentoDaNota = { forma: string; valorCentavos: number };
/** A venda como estava no Pago (guardada no documento). */
export type VendaDaNota = {
  itens: ItemDaNota[];
  itensCentavos: number;
  descontoCentavos: number;
  /** Tipo do desconto (porcento, valor, cortesia, funcionario, convenio): como aparece na nota é do contador. */
  descontoTipo: string | null;
  servicoCentavos: number;
  /** Taxa de entrega do pedido online (E27, decisão 0057). Ausente nas notas de antes: 0. */
  entregaCentavos?: number;
  /**
   * A parte do desconto que não coube nos itens (só o de funcionário da loja online, que vale também sobre a entrega, quando
   * passa do valor dos produtos). A soma dos descontos dos itens mais ela é `descontoCentavos`. Ausente nas notas de antes: 0.
   */
  descontoForaDosItensCentavos?: number;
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
  /** Nula para quem vê restrito (só fiscal.emitir: supervisor e caixa); para ele, `envios` também vem vazio. */
  venda: VendaDaNota | null;
  historico: EventoDaNota[];
  envios: EnvioDaNota[];
  /** Quando foi autorizada (o prazo de cancelamento conta daqui). */
  autorizadaEm: string | null;
  /** Até quando dá para pedir o cancelamento; nulo: prazo a definir com o contador (ou nota não autorizada). */
  cancelarAte: string | null;
  prazoDefinido: boolean;
  podeReenviar: boolean;
  podeCancelar: boolean;
  /** Descartar (pendente ou rejeitada, nunca autorizada), com motivo: fiscal.cancelar. */
  podeDescartar: boolean;
  /** Descartar depois de conferir no portal do emissor (nota presa sem resposta definitiva): fiscal.configurar. */
  podeDescartarConferido: boolean;
  /** Emitir de novo: esta é a última nota do pedido, cancelada ou descartada, e a conta continua paga. fiscal.emitir. */
  podeEmitirDeNovo: boolean;
  /** A conta mudou depois desta nota (estorno ou novo Pago): o aviso para quem vê. */
  avisoDaConta: string | null;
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
