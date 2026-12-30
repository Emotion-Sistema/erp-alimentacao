/**
 * Prêmios e presentes do Clube E-MOTION (parte 4 da decisão 0072; migração 0095): o que a tela da loja, a gestão e o
 * servidor usam juntos, sem banco (`@erp/dominio/clube-premios`). Pontos são inteiros; dinheiro em centavos inteiros.
 *
 * Os textos para o cliente são PROVISÓRIOS (revisão jurídica: dossiê em docs/juridico/clube-premios). Cada texto está
 * preso à versão `VERSAO_DAS_REGRAS_DOS_PREMIOS` por teste: mudou o texto, mude a versão.
 */
import { TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM, textoDosPontos } from "./clube-pontos-comum";

/** Prêmios por pedido online (cada um, 1 unidade do produto do prêmio). Hipótese H47 da 0072. */
export const PREMIOS_POR_PEDIDO = 3;

/**
 * 2026-12-23: o presente de boas-vindas sai junto com o pedido cancelado ou devolvido e volta a valer (H59).
 * 2026-12-23b: o presente de aniversário vale na semana do aniversário, do dia até 6 dias depois (H55, responsável,
 * 23/12/2026), e não mais no mês inteiro; 29/02 nos anos sem esse dia é 28/02 (H60).
 * 2026-12-24 (responsável, 24/12/2026: "ganha pontos no delivery, troca só na loja"): a troca é só para consumir ou retirar
 * na loja, nunca na entrega, e vale também para os pontos dos presentes; a cortesia de aniversário só entra quando a pessoa
 * pede, na semana dela (H71 e H73).
 * 2026-12-24b (parte 5b da 0072): a troca, a cortesia e os pontos também na mesa e no balcão, pelo código do Clube.
 * 2026-12-24c (parte 6a da 0072, H120 a H128, autorização do responsável de 24/12/2026, noite): os presentes de desconto em
 * produto (um percentual em uma unidade, uma vez por presente, só na retirada, não soma com outro desconto, o que acontece se
 * o pedido não for feito ou for cancelado). A letra "c" evita colidir com outra versão do mesmo dia (parte 5).
 * 2026-12-24d (revisão do PR 411, B6): o presente de 100% precisa de outro item pago no mesmo pedido. Junta os textos da
 * parte 5b (2026-12-24b) com os da parte 6a.
 * 2026-12-25 (responsável, 25/12/2026, "Plano da mesa ok"): na loja, a troca é pelo app (no pedido pelo QR Code da mesa);
 * com o atendente, o código do Clube não troca pontos (serve para o aviso de alergia e a cortesia de aniversário).
 * 2026-12-25b (parte 5e da 0072, H178): no pedido pelo QR Code da mesa o prêmio soma com o desconto do Clube nos outros itens
 * (como no app), mas não com o desconto dado pelo caixa; até 3 prêmios por pessoa na comanda.
 * 2026-12-25c (responsável, 25/12/2026, "Recomendações ok"; H198 a H206): o presente de desconto em produto vale também no
 * pedido pelo QR Code da mesa (um por pessoa na comanda; entra quando o atendente manda os itens para a cozinha, se for o
 * maior; desistiu antes da cozinha, fica guardado; depois, não volta; se o desconto do Clube passar o do presente depois, vale o
 * do Clube e o presente usado não volta, H201).
 * 2026-12-29 (decidido pelo responsável em 29/12/2026; migração 0201; H210): as boas-vindas também no pedido para pagar na
 * entrega, quando o caixa marca Pago: "no seu primeiro pedido pelo app ..., quando ele for pago (online ou na entrega)".
 */
export const VERSAO_DAS_REGRAS_DOS_PREMIOS = "2026-12-29";
export const TEXTO_DOS_PREMIOS_COMO_TROCA =
  "Troque seus pontos por prêmios do cardápio no próprio pedido pelo app, logado na sua conta: num pedido para retirar na loja, escolha o prêmio no carrinho e ele entra no pedido sem custo, junto com pelo menos um item pago. Na loja (mesa ou balcão), troque pelo app, no pedido pelo QR Code da mesa. Com o atendente, o código do Clube não troca pontos: serve para o aviso de alergia e a cortesia de aniversário.";
export const TEXTO_DOS_PREMIOS_SO_NA_LOJA =
  "Os prêmios do Clube são só para consumir ou retirar na loja (você mesmo retira ou leva): nunca vão na entrega. Vale também para os pontos dos presentes. Você continua ganhando pontos nos pedidos de entrega.";
/** O aviso do carrinho quando o pedido é (ou passa a ser) de entrega: os prêmios saem do carrinho. */
export const PREMIOS_SO_NA_LOJA = "Prêmios do Clube só para consumir ou retirar na loja. Para trocar pontos, escolha Retirar na loja.";
export const TEXTO_DOS_PREMIOS_PRECO_DO_DIA =
  "Cada prêmio custa os pontos que aparecem na hora da troca. A E-MOTION pode mudar esse número; vale o do momento em que você toca em Pagar.";
export const TEXTO_DOS_PREMIOS_QUANDO_SAEM =
  "Os pontos saem do seu saldo quando você toca em Pagar (no pedido pelo QR Code da mesa, quando o prêmio entra na comanda). Se o pedido não for feito (o pagamento venceu, não foi confirmado ou a loja não conseguiu fazer o pedido), ou se o prêmio sair da comanda antes de ir para a cozinha, os pontos voltam.";
export const TEXTO_DOS_PREMIOS_SALDO = "Só dá para trocar quando o seu saldo cobre a troca inteira.";
export const TEXTO_DOS_PREMIOS_NAO_ACUMULA =
  "O prêmio não muda o desconto do pedido pelo app: o desconto do Clube (ou o de funcionário ou de convênio) vale sobre os itens pagos, e o prêmio sai inteiro pelos pontos. Na mesa, pelo QR Code, é igual: o desconto do Clube continua nos seus outros itens; a troca não soma com desconto dado pelo caixa (funcionário, convênio ou outro).";
export const TEXTO_DO_PRESENTE_BOAS_VINDAS = "Presente de boas-vindas: {pontos} no seu primeiro pedido pelo app depois de entrar no Clube, quando ele for pago (online ou na entrega), válidos por {dias}. Se esse pedido for cancelado ou devolvido, os pontos do presente que ainda não venceram saem junto, e o presente volta a valer no próximo pedido pago.";
export const TEXTO_DO_PRESENTE_ANIVERSARIO =
  "Cortesia de aniversário: {pontos} na semana do seu aniversário (do dia do aniversário até o sexto dia depois), uma vez por ano, só quando você pedir. Pelo app, peça no carrinho de um pedido para retirar na loja, no botão “Quero minha cortesia de aniversário”, que aparece só na sua semana; na loja (mesa ou balcão), peça ao atendente com o seu código do Clube. Os pontos valem até o fim do sexto dia depois do aniversário (quem nasceu em 29 de fevereiro: nos anos sem esse dia, a semana começa em 28 de fevereiro).";
export const TEXTO_DO_PRESENTE_SENTIMOS_FALTA = "Sentimos sua falta: {pontos} quando você fica {semPedir} sem pedir pelo app, válidos por {dias}.";
/**
 * Os presentes de desconto em produto (parte 6a da 0072; H45 do responsável: "nunca prêmio em dinheiro, sempre em pontos ou
 * desconto em produtos"). Sempre nas regras, haja presente ou não.
 */
export const TEXTO_DOS_PRESENTES_DE_DESCONTO =
  "Presentes de desconto: de vez em quando a E-MOTION dá aos membros um desconto em um produto (por exemplo, uma porcentagem em um hambúrguer), que aparece na sua conta, no carrinho e na página da mesa até a data dele. Cada presente vale uma vez, em uma unidade do produto (a de maior preço no pedido), num pedido para retirar na loja ou no pedido pelo QR Code da mesa: nunca na entrega. Na mesa, escolha “Usar um presente do Clube” no seu celular (um por pessoa na comanda): ele entra quando o atendente mandar seus itens para a cozinha, num item seu. Se depois o desconto do Clube nos seus itens da comanda ficar maior que o do presente (por exemplo, porque você pediu mais coisas), vale o do Clube, e o presente, que já foi usado, não volta. O presente que deixa o produto sem custo (100%) precisa de pelo menos um outro item pago no mesmo pedido. Ele não se soma com o desconto do Clube, de funcionário ou de convênio, nem com outro desconto dado pelo caixa: vale o maior, e o presente que não entrar fica guardado. Se o pedido não for feito (o pagamento venceu ou não foi confirmado, ou a comanda foi desistida antes de ir para a cozinha), o presente volta; se o pedido for feito e depois cancelado ou devolvido, não volta. Presente nunca é dinheiro.";
export const TEXTOS_DOS_PREMIOS_PROVISORIOS = "Regras dos prêmios em revisão jurídica: podem mudar antes do lançamento.";
/** Nenhum prêmio cadastrado ou à venda agora. */
export const TEXTO_SEM_PREMIOS = "Ainda não há prêmios para trocar. Quando a E-MOTION cadastrar, eles aparecem aqui.";

/** "1 dia" / "30 dias". */
export const textoDeDiasDoPresente = (n: number) => `${n} ${n === 1 ? "dia" : "dias"}`;

/** Um presente automático em pontos, ligado pelos sócios (a frase só aparece para os que estão ligados). */
export type PresenteLigado = { tipo: "boas_vindas" | "aniversario" | "sentimos_falta"; pontos: number; validadeDias: number; diasSemPedir: number | null };

/** As regras dos prêmios em vigor, prontas para a tela (com os presentes ligados agora). */
export function regrasDosPremios(presentes: readonly PresenteLigado[]): string[] {
  const frase = (p: PresenteLigado) => {
    const base = p.tipo === "boas_vindas" ? TEXTO_DO_PRESENTE_BOAS_VINDAS : p.tipo === "aniversario" ? TEXTO_DO_PRESENTE_ANIVERSARIO : TEXTO_DO_PRESENTE_SENTIMOS_FALTA;
    return base
      .replace("{pontos}", textoDosPontos(p.pontos))
      .replace("{dias}", textoDeDiasDoPresente(p.validadeDias))
      .replace("{semPedir}", textoDeDiasDoPresente(p.diasSemPedir ?? 0));
  };
  return [
    TEXTO_DOS_PREMIOS_COMO_TROCA,
    TEXTO_DOS_PREMIOS_SO_NA_LOJA,
    TEXTO_DOS_PREMIOS_PRECO_DO_DIA,
    TEXTO_DOS_PREMIOS_QUANDO_SAEM,
    // H17 (responsável, 22/12/2026): os pontos usados num pedido que depois é devolvido não voltam. O mesmo texto das regras
    // dos pontos, para as duas listas dizerem o mesmo.
    TEXTO_DOS_PONTOS_USADOS_NAO_VOLTAM,
    TEXTO_DOS_PREMIOS_SALDO,
    TEXTO_DOS_PREMIOS_NAO_ACUMULA,
    TEXTO_DOS_PRESENTES_DE_DESCONTO,
    ...presentes.map(frase),
  ];
}

/** Um prêmio como a loja mostra (só o que a pessoa precisa: nada de versão, autor ou valor de referência). */
export type PremioNaLoja = {
  id: number;
  nome: string;
  descricao: string | null;
  pontos: number;
  /** O produto do prêmio está à venda agora no delivery (senão, `motivo` diz por quê, sem número de estoque). */
  disponivel: boolean;
  motivo: string | null;
};

/** O prêmio no pedido (a revisão e o "Pagar"): o produto no preço do cardápio, coberto inteiro pelos pontos. */
export type PremioNoPedido = {
  premioId: number;
  nome: string;
  pontos: number;
  /** O preço do produto no cardápio do delivery (o que os pontos cobrem). */
  valorCentavos: number;
  /** Nulo: entra. Senão, por que não entra agora. */
  problema: string | null;
};

/**
 * A cortesia de aniversário que a pessoa pode pedir agora (H73 da 0072): na semana do aniversário, ainda não pedida neste
 * ano, com o presente ligado. Nula: fora da semana, já pedida, não é membro ou desligada.
 */
export type CortesiaDeAniversario = { pontos: number; ate: string };
export const TEXTO_DA_CORTESIA = (pontos: string, ate: string) =>
  `Feliz aniversário! Você pode pedir ${pontos} de cortesia até ${ate}, num pedido para retirar na loja. Os pontos valem até o fim de ${ate}, só para consumir ou retirar na loja.`;
export const CORTESIA_DADA = (pontos: string, ate: string) =>
  `Pronto: ${pontos} de cortesia de aniversário no seu saldo, válidos até o fim de ${ate}, só para consumir ou retirar na loja. Troque por um prêmio neste pedido.`;
export const CORTESIA_FORA_DA_SEMANA = "A cortesia de aniversário vale só na semana do seu aniversário (do dia até 6 dias depois).";
export const CORTESIA_JA_PEDIDA = "Você já pediu a cortesia de aniversário deste ano.";
export const CORTESIA_INDISPONIVEL = "A cortesia de aniversário não está disponível agora.";
/** Decisão do responsável (26/12/2026, Portão 3, M4): o presente de aniversário só com pelo menos 1 pedido pago. */
export const CORTESIA_SEM_PEDIDO_PAGO = "A cortesia de aniversário vale a partir do primeiro pedido pago.";

/** Os prêmios da conta: o saldo que dá para trocar agora e a lista (só para membro ativo com o Clube ligado). */
export type PremiosDaConta = {
  /** Dá para trocar agora (membro ativo, Clube ligado). */
  podeTrocar: boolean;
  premios: PremioNaLoja[];
  regras: string[];
};

/** O nome do presente no extrato. */
export const NOME_DO_PRESENTE_NO_EXTRATO: Readonly<Record<PresenteLigado["tipo"], string>> = {
  boas_vindas: "Presente de boas-vindas",
  aniversario: "Cortesia de aniversário",
  sentimos_falta: "Presente: sentimos sua falta",
};

/**
 * O valor de referência do ponto (H14): só para a gestão (a sugestão de preço dos prêmios e quanto os pontos em aberto
 * valem). Texto "0,05" -> 5 (centavos, com até 2 casas: "0,005" -> 0.5). Guardado como decimal exato (centésimos de
 * centavo, inteiros aqui): devolve os centésimos de centavo, ou nulo se inválido. Vazio -> nulo (o campo sem valor).
 */
export function centesimosDeCentavoDoTexto(texto: string): number | null {
  const t = texto.trim().replace(/^R\$\s*/, "");
  const m = /^(\d{1,4})(?:[,.](\d{1,4}))?$/.exec(t);
  if (!m) return null;
  const v = Number(m[1]) * 10_000 + Number((m[2] ?? "").padEnd(4, "0"));
  return v > 0 && v <= 10_000_000 ? v : null;
}

/** 500 (centésimos de centavo) -> "R$ 0,05"; 50 -> "R$ 0,005". */
export function textoDaReferencia(centesimos: number): string {
  const reais = Math.trunc(centesimos / 10_000);
  let casas = String(centesimos % 10_000).padStart(4, "0");
  while (casas.length > 2 && casas.endsWith("0")) casas = casas.slice(0, -1);
  return `R$ ${reais.toLocaleString("pt-BR")},${casas}`;
}

/**
 * A sugestão de pontos de um prêmio pelo valor de referência (só sugestão: quem decide são os sócios). Arredonda para cima
 * (o prêmio nunca sai mais barato do que vale). `precoCentavos` em centavos; `referencia` em centésimos de centavo.
 */
export function sugestaoDePontos(precoCentavos: number, referencia: number | null): number | null {
  if (referencia === null || referencia <= 0 || !Number.isSafeInteger(precoCentavos) || precoCentavos <= 0) return null;
  return Math.ceil((precoCentavos * 100) / referencia);
}

/** Quanto valem os pontos em aberto pelo valor de referência, em centavos (arredondado para baixo). */
export function valorDosPontos(pontos: number, referencia: number | null): number | null {
  if (referencia === null || !Number.isSafeInteger(pontos) || pontos < 0) return null;
  return Math.floor((pontos * referencia) / 100);
}
