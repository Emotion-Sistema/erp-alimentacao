/**
 * Pix integrado (E19; decisão 0043): o que a tela do caixa e o servidor usam em comum. Sem banco.
 */

export const ESTADOS_DA_COBRANCA_PIX = ["aguardando", "paga", "expirada", "cancelada"] as const;
export type EstadoDaCobrancaPix = (typeof ESTADOS_DA_COBRANCA_PIX)[number];

export type MotivoDoFimPix = "paga" | "expirada" | "substituida" | "receber_de_outro_jeito" | "pagamento_para_conferir" | "caixa_fechado";

/**
 * O banco não respondeu ao "Gerar outro", ao "Receber de outro jeito" ou ao fechar o caixa: não dá para saber se o
 * cliente já pagou. A tela mostra isto; o worker continua consultando e avisa o gerente se o pagamento aparecer.
 */
export const AVISO_SEM_RESPOSTA_DO_BANCO =
  "Não deu para confirmar com o banco se o cliente já pagou; pergunte ao cliente. Se o pagamento aparecer depois, o sistema avisa o gerente.";

/** Validade padrão da cobrança (hipótese 1 da decisão 0043; ERP_PIX_VALIDADE_MINUTOS muda, de 1 a 60). */
export const VALIDADE_PIX_PADRAO_MINUTOS = 15;

/** Quem aparece como autor do Pago que veio do provedor (não é uma pessoa). */
export const AUTOR_DO_PROVEDOR_PIX = "Pix confirmado pelo banco";
/** O Pago do pedido da loja online (E27, decisão 0057): confirmado pelo provedor, sem caixa. */
export const AUTOR_DO_PAGAMENTO_ONLINE = "Pago online (confirmado pelo provedor)";
/** A parte da empresa do convênio lançada pela loja online na fatura do mês (decisão 0059): não passa por caixa nem provedor. */
export const AUTOR_DA_FATURA_ONLINE = "Fatura da empresa (convênio pela loja online)";

/** A cobrança como o caixa vê (a tela consulta a cada 2 segundos enquanto espera). */
export type CobrancaPix = {
  id: number;
  pedidoId: number;
  /** Parte da conta dividida; nulo = a conta toda. */
  pagador: string | null;
  valorCentavos: number;
  estado: EstadoDaCobrancaPix;
  motivoFim: MotivoDoFimPix | null;
  copiaECola: string;
  /** Imagem do QR (SVG gerado no servidor), só enquanto aguarda. */
  qrSvg?: string;
  expiraEm: string;
  /** Agora, no relógio do servidor (a tela conta o tempo que falta a partir dele). */
  agora: string;
  pagoEm: string | null;
  /** Gerada pelo provedor de simulação: o código não vale em banco nenhum. */
  simulacao: boolean;
  /** Aviso para o caixa (ex.: o banco não respondeu antes de trocar ou cancelar: pergunte ao cliente). */
  aviso?: string;
};

/** O Pix integrado está ligado neste servidor? (Sem provedor: o caixa usa o Pix manual de hoje.) */
export type PixNoCaixa = { disponivel: boolean; simulacao: boolean };

/** Texto do fim da cobrança, para a tela. */
export function textoDoFimPix(c: Pick<CobrancaPix, "estado" | "motivoFim">): string {
  if (c.estado === "paga") return "Pago.";
  if (c.estado === "expirada") return "O tempo deste Pix acabou. Gere outro ou receba de outro jeito.";
  if (c.motivoFim === "pagamento_para_conferir") return "O banco avisou um pagamento que não fecha com esta conta. O gerente foi avisado para conferir.";
  if (c.motivoFim === "substituida") return "Este Pix foi trocado por outro.";
  if (c.motivoFim === "caixa_fechado") return "Pix cancelado: o caixa foi fechado.";
  return "Pix cancelado.";
}
