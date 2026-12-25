/**
 * Pontos do Clube E-MOTION (parte 3 da decisão 0072; migração 0094): o que a tela da loja e o servidor usam juntos, sem
 * banco (`@erp/dominio/clube-pontos`). Pontos são inteiros; nada de dinheiro aqui (o cliente vê pontos, nunca reais).
 *
 * Os textos das regras dos pontos são PROVISÓRIOS (revisão jurídica: dossiê em docs/juridico/clube-pontos). Cada texto está
 * preso à versão `VERSAO_DAS_REGRAS_DOS_PONTOS` por teste: mudou o texto, mude a versão.
 */

/** Validade dos pontos que os sócios escolhem (H38 da 0072): de 1 a 36 meses. */
export const PONTOS_VALIDADE_MINIMA_MESES = 1;
export const PONTOS_VALIDADE_MAXIMA_MESES = 36;

/**
 * 2026-12-22b (parte 4): a ordem de uso dos pontos passa a ser "os que vencem primeiro vão primeiro" (antes, os mais
 * antigos), e o texto do cancelamento diz que saem só os pontos que ainda não venceram (H40, aprovada pelo responsável em
 * 22/12/2026). A pergunta P2 do jurídico segue aberta: o texto ainda pode mudar depois da resposta (com versão nova).
 * 2026-12-24 (responsável, 24/12/2026): "ganha pontos no delivery, troca só na loja". Os pontos entram nos pedidos de
 * entrega e de retirada; a troca por prêmios é só para consumir ou retirar na loja.
 * 2026-12-25 (responsável, 25/12/2026): "somente duas comandas ganha pontos" (H109 com teto 2) e "Plano da mesa ok": os
 * pontos, a troca e o desconto do Clube são dos pedidos pelo app (inclusive pelo QR Code da mesa); com o atendente, o código
 * serve só para o aviso de alergia e a cortesia de aniversário. Ainda é teste: sem reaceite.
 * 2026-12-25b (parte 5e da 0072, H171 e H176): na mesa, o desconto e os pontos são dos itens que cada um pede pelo próprio
 * celular (numa mesa com várias pessoas, cada membro pelos seus). Ainda é teste: sem reaceite (H184).
 */
export const VERSAO_DAS_REGRAS_DOS_PONTOS = "2026-12-25b";
export const TEXTO_DOS_PONTOS_DESLIGADOS = "Os pontos do Clube ainda não começaram. Quando a E-MOTION ligar os pontos, as regras aparecem aqui.";
export const TEXTO_DOS_PONTOS_COMO_GANHA = "Você ganha {pontos} a cada R$ 1,00 pago em produtos nos pedidos pelo app, logado na sua conta: depois do desconto, sem a taxa de entrega e sem a parte paga pela empresa do convênio. Só os reais inteiros contam (R$ 25,90 conta como R$ 25,00).";
export const TEXTO_DOS_PONTOS_ONDE_TROCA = "Você ganha pontos nos pedidos de entrega e nos de retirada pelo app da Emotion, e também na loja, no pedido pelo app no QR Code da mesa: {pontos} a cada R$ 1,00 pago em produtos, sem a taxa de serviço e sem a parte paga pela empresa do convênio, e os pontos entram quando a conta é paga no caixa. Na mesa, o desconto do Clube e os pontos são dos itens que você pedir pelo seu celular (numa mesa com várias pessoas, cada um pelos seus). Na loja, até 2 comandas por dia ganham pontos. Com o atendente (sem o app), o seu código do Clube serve para o aviso de alergia (se você marcou alergias) e para a cortesia de aniversário: esse pedido não dá pontos nem troca pontos por prêmios. A troca de pontos por prêmios é só para consumir ou retirar na loja: nunca na entrega.";
/** O texto do código do Clube em "Sua conta" (decisão do responsável de 25/12/2026): com o atendente, só o alerta e a cortesia. */
export const TEXTO_DO_CODIGO_COM_O_ATENDENTE =
  "Com o atendente (na mesa ou no balcão), mostre este código para ele ver o seu aviso de alergia e lançar a cortesia de aniversário. Pontos, troca de prêmios e o desconto do Clube são só nos pedidos pelo app da Emotion, inclusive pelo QR Code da mesa.";
export const TEXTO_DOS_PONTOS_QUANDO_ENTRAM = "Os pontos entram quando o pagamento do pedido é confirmado. O resumo do pedido mostra, antes de pagar, quantos pontos ele vai dar.";
export const TEXTO_DOS_PONTOS_VALIDADE = "Os pontos valem por {meses}, contados do dia em que entram. Cada grupo de pontos (e cada presente) vence na sua própria data, e ao usar pontos os que vencem primeiro vão primeiro.";
export const TEXTO_DOS_PONTOS_CANCELADO = "Se um pedido for cancelado ou devolvido, os pontos que ele deu e que ainda não venceram saem do seu saldo.";
export const TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM = "Se você usar pontos num pedido que depois for devolvido, os pontos usados não voltam.";
export const TEXTO_DO_SALDO_NEGATIVO = "Se os pontos que um pedido deu já tiverem sido usados quando ele for devolvido, o seu saldo fica negativo: os próximos pontos que você ganhar cobrem a diferença primeiro, e enquanto o saldo estiver negativo não dá para trocar pontos por prêmios.";
export const TEXTO_DOS_PONTOS_AO_SAIR = "Se você sair do Clube, os seus pontos ficam parados na conta e voltam a valer se você entrar de novo antes de vencerem. Se você apagar a sua conta, os pontos são zerados e não podem ser recuperados.";
export const TEXTO_DOS_PONTOS_NAO_SAO_DINHEIRO = "Pontos não são dinheiro: não podem ser trocados por dinheiro nem passados para outra pessoa.";
export const TEXTO_DA_MUDANCA_DOS_PONTOS = "A E-MOTION pode mudar estas regras; cada mudança vale dali para frente e não muda os pontos que você já ganhou.";
export const TEXTOS_DOS_PONTOS_PROVISORIOS = "Regras dos pontos em revisão jurídica: podem mudar antes do lançamento.";

/** "1 ponto" / "3 pontos" (inteiros; negativo com o sinal). */
export const textoDosPontos = (n: number) => `${n.toLocaleString("pt-BR")} ${Math.abs(n) === 1 ? "ponto" : "pontos"}`;
/** "1 mês" / "12 meses". */
export const textoDosMeses = (n: number) => `${n} ${n === 1 ? "mês" : "meses"}`;

/** As regras dos pontos em vigor, prontas para a tela (as frases com os números de agora). Nulo nos números: desligados. */
export function regrasDosPontos(r: { pontosPorReal: number; validadeMeses: number } | null): string[] {
  if (!r) return [TEXTO_DOS_PONTOS_DESLIGADOS];
  return [
    TEXTO_DOS_PONTOS_COMO_GANHA.replace("{pontos}", textoDosPontos(r.pontosPorReal)),
    TEXTO_DOS_PONTOS_ONDE_TROCA.replace("{pontos}", textoDosPontos(r.pontosPorReal)),
    TEXTO_DOS_PONTOS_QUANDO_ENTRAM,
    TEXTO_DOS_PONTOS_VALIDADE.replace("{meses}", textoDosMeses(r.validadeMeses)),
    TEXTO_DOS_PONTOS_CANCELADO,
    TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM,
    TEXTO_DO_SALDO_NEGATIVO,
    TEXTO_DOS_PONTOS_AO_SAIR,
    TEXTO_DOS_PONTOS_NAO_SAO_DINHEIRO,
    TEXTO_DA_MUDANCA_DOS_PONTOS,
  ];
}

export const TIPOS_DE_MOVIMENTO_DE_PONTOS = ["ganho", "estorno", "vencimento", "conta_apagada", "resgate", "resgate_desfeito", "presente"] as const;
export type TipoDeMovimentoDePontos = (typeof TIPOS_DE_MOVIMENTO_DE_PONTOS)[number];
/** Como cada movimento aparece no extrato da pessoa. */
export const NOME_DO_MOVIMENTO: Readonly<Record<TipoDeMovimentoDePontos, string>> = {
  ganho: "Ganhou no pedido",
  estorno: "Pedido cancelado ou devolvido",
  vencimento: "Pontos vencidos",
  conta_apagada: "Conta apagada",
  resgate: "Troca por prêmio",
  resgate_desfeito: "Troca desfeita (o pedido não foi feito)",
  presente: "Presente do Clube",
};

export type MovimentoDePontos = {
  tipo: TipoDeMovimentoDePontos;
  /** Positivo entra, negativo sai. */
  pontos: number;
  /** Data no relógio da loja, DD/MM/AAAA. */
  em: string;
  /** O número do pedido (ganho, estorno, troca, troca desfeita e o presente de boas-vindas). */
  pedidoId: number | null;
  /** Só no ganho e no presente: quando o lote vence (DD/MM/AAAA). */
  venceEm: string | null;
  /** Só no presente: qual (boas-vindas, aniversário, sentimos sua falta). */
  presente: "boas_vindas" | "aniversario" | "sentimos_falta" | null;
};

/** Os pontos da conta, como a própria pessoa vê. */
export type PontosDaConta = {
  /** Os pontos valem agora (Clube ligado, pontos por real e validade escolhidos pelos sócios). */
  ligados: boolean;
  /** As frases das regras em vigor (ou a frase de "ainda não começaram"). */
  regras: string[];
  saldo: number;
  /** O próximo grupo de pontos a vencer (o que sobra dele). */
  proximoVencimento: { pontos: number; em: string } | null;
  /** Os últimos movimentos, do mais novo ao mais antigo. */
  extrato: MovimentoDePontos[];
  /** Há mais movimentos além dos mostrados. */
  extratoCortado: boolean;
};

export const MOVIMENTOS_NO_EXTRATO = 30;
