/**
 * A aba dos sócios do Clube E-MOTION (decisão 0072, parte 7): as partes sem banco, para a tela e o servidor
 * (`@erp/dominio/clube-membros`). Só consulta: a lista dos membros (inclusive quem saiu) e a ficha de cada um, com compras,
 * pontos e carrinhos que não viraram compra. O CPF e as alergias nunca vêm para cá (a gestão nem lê essas tabelas).
 */

/** Quantos meses o carrinho que não virou compra fica guardado depois da última mudança (H28, responsável, 22/12/2026). */
export const PRAZO_DOS_CARRINHOS_MESES = 6;

/** "No Clube" ou "Saiu" (a própria pessoa saiu, ou o gerente tirou pela reconferência). Conta apagada não aparece (H29). */
export type SituacaoDoMembro = "no_clube" | "saiu";
export const NOME_DA_SITUACAO_DO_MEMBRO: Readonly<Record<SituacaoDoMembro, string>> = { no_clube: "No Clube", saiu: "Saiu" };
/** Quem tirou: a própria pessoa ("Sair do Clube") ou o gerente ("Tirar do Clube", a reconferência de 24/12/2026). */
export type MotivoDaSaida = "cliente" | "gerente";
export const NOME_DO_MOTIVO_DA_SAIDA: Readonly<Record<MotivoDaSaida, string>> = {
  cliente: "a própria pessoa saiu",
  gerente: "tirada pelo gerente (cadastro repetido)",
};

/** Uma linha da lista dos membros. Só o que a lista mostra (H30): nome, e-mail, telefone e a situação, mais números. */
export type MembroNaLista = {
  contaId: number;
  nome: string;
  email: string;
  telefone: string;
  situacao: SituacaoDoMembro;
  motivoDaSaida: MotivoDaSaida | null;
  /** A primeira entrada no Clube (ISO). */
  entrouEm: string;
  /** A última saída, se saiu (ISO). */
  saiuEm: string | null;
  compras: number;
  carrinhosSemCompra: number;
  saldoDePontos: number;
};

export type ItemNaFicha = { nome: string; quantidade: number };

/** Uma compra (pedido online confirmado) feita enquanto a pessoa estava no Clube. */
export type CompraNaFicha = {
  pedidoId: number;
  em: string;
  receber: "entrega" | "retirada";
  totalCentavos: number;
  descontoCentavos: number;
  /** "Clube", "Funcionário", "Convênio" ou nulo (sem desconto). */
  desconto: string | null;
  pontosUsados: number;
  pontosGanhos: number;
  situacao: string;
  itens: ItemNaFicha[];
};

/** Um carrinho que não virou compra (guardado no servidor por 6 meses). */
export type CarrinhoNaFicha = {
  id: number;
  comecouEm: string;
  mudouEm: string;
  /** Quando ele será apagado de vez, se não mudar (ISO). */
  apagaEm: string;
  /** Chegou ao "Pagar", mas o pagamento não foi confirmado. */
  chegouAoPagar: boolean;
  itens: ItemNaFicha[];
};

export type MovimentoNaFicha = { em: string; texto: string; pontos: number; pedidoId: number | null };

export type PeriodoNoClube = { entrou: string; saiu: string | null; motivo: MotivoDaSaida | null };

/** A ficha de um membro (ou de quem saiu). Nunca o CPF, as alergias, o nascimento nem o endereço do cadastro do Clube. */
export type FichaDoMembro = {
  contaId: number;
  nome: string;
  email: string;
  telefone: string;
  /** O último endereço de entrega guardado na conta ("Rua, número, complemento, bairro"), se houver. */
  endereco: string | null;
  situacao: SituacaoDoMembro;
  motivoDaSaida: MotivoDaSaida | null;
  periodos: PeriodoNoClube[];
  compras: CompraNaFicha[];
  comprasCortadas: boolean;
  saldoDePontos: number;
  movimentos: MovimentoNaFicha[];
  movimentosCortados: boolean;
  carrinhos: CarrinhoNaFicha[];
  /**
   * Na loja (mesa e balcão; decisão 0072, parte 5b, H109): quantas comandas foram identificadas com esta conta, por quem da
   * equipe digitou o código (o total, as de hoje e a última). Para os sócios verem se alguém usa a conta de outro.
   */
  comandas: ComandasNaFicha[];
  /** O registro de cada comanda em que esta conta foi identificada (ajuste 5c, H109 com teto 2), a mais recente primeiro. */
  registroDeComandas: ComandaDoClube[];
  registroCortado: boolean;
};

/**
 * H109 (responsável, 25/12/2026: "somente duas comandas ganha pontos"): por dia (no fuso da unidade), só 2 comandas de cada
 * conta ganham pontos; da 3ª em diante o membro continua identificado (alerta de alergia, troca e cortesia), mas a comanda
 * não dá pontos e os sócios são avisados. O banco confere (migração 0111).
 */
export const COMANDAS_COM_PONTOS_POR_DIA = 2;

/**
 * H109 (responsável, 25/12/2026) e H150: o aviso na comanda da 3ª em diante (o membro fica identificado: o alerta de alergia,
 * a troca e a cortesia continuam; a comanda não dá pontos; os sócios são avisados). SÓ da comanda pelo APP (o pedido com o
 * atendente nunca ganha pontos, então não tem limite do dia a avisar; decisão do responsável de 25/12/2026). Pelo QR Code da
 * mesa (parte 5e), o celular mostra `CLUBE_NA_MESA_SEM_PONTOS_HOJE` (clube-mesa.ts).
 */
export const COMANDA_SEM_PONTOS_HOJE = `Esta comanda não ganha pontos: o membro já tem ${COMANDAS_COM_PONTOS_POR_DIA} comandas com pontos hoje (o limite do dia). O alerta de alergia, a troca de pontos e a cortesia continuam valendo.`;

/**
 * Decisão do responsável (25/12/2026, "Plano da mesa ok"): o pedido feito com o ATENDENTE serve só para o alerta de alergia
 * e a cortesia de aniversário. A comanda mostra isto (o atendente diz ao membro); a mesma ideia está nas regras ao cliente.
 */
export const TEXTO_DO_CLUBE_COM_O_ATENDENTE =
  "Pedido com o atendente: o código do Clube vale para o alerta de alergia e a cortesia de aniversário. Pontos, troca de pontos por prêmios e desconto do Clube são só nos pedidos pelo app da Emotion (inclusive pelo QR Code da mesa).";

export type ComandasNaFicha = { porQuem: string; total: number; hoje: number; ultima: string };

/** Os pontos da comanda no registro dos sócios. */
export type PontosDaComanda =
  /** A conta foi paga e a comanda ganhou estes pontos (já sem o que saiu por estorno). */
  | "recebidos"
  /** Passou do limite do dia: identificada sem pontos (H109, teto 2). */
  | "limite_do_dia"
  /** A conta ainda não foi paga (ou foi reaberta): os pontos saem quando o caixa marcar a conta paga. */
  | "a_definir"
  /** O Clube foi tirado da comanda (engano do atendente). */
  | "tirado"
  /** A comanda foi cancelada sem pagamento. */
  | "cancelada"
  /** O pedido foi feito com o atendente (decisão de 25/12/2026): o código vale só para o alerta e a cortesia. */
  | "pelo_atendente";

/**
 * Uma comanda (mesa ou balcão) em que um membro do Clube foi identificado: o registro para os sócios (responsável,
 * 25/12/2026: "qual horário foi, se usou desconto de funcionário, valor pago, e quantidade de pontos recebido"). Nunca o
 * CPF nem as alergias.
 */
export type ComandaDoClube = {
  /** O número da identificação (uma por código digitado, ou uma por celular da mesa ligado ao Clube). */
  id: number;
  /** A chave única da linha: o número da identificação ("12") ou, no celular da mesa, "mesa-" e o número ("mesa-7"). */
  chave: string;
  pedidoId: number;
  contaId: number;
  /** O nome da conta, ou nulo se a conta foi apagada. */
  membro: string | null;
  /** "Mesa 4", "Balcão 123", "Balcão: Ana". */
  onde: string;
  /** Data e hora do servidor em que o código foi digitado (ISO). */
  identificadaEm: string;
  /** Quem da equipe digitou o código; no celular da mesa, "Pelo app no celular (QR Code da mesa)". */
  porQuem: string;
  /** Quem da equipe digitou (nulo no celular da mesa: ninguém digitou). */
  porUsuarioId: number | null;
  /** O nome do celular na mesa ("Ana", "Cliente 2"), no pedido pelo QR Code; nulo nos outros. */
  celular: string | null;
  /** Se o Clube foi tirado da comanda depois (engano): quando e por quem. */
  tiradaEm: string | null;
  tiradaPor: string | null;
  /** Se a comanda ganha pontos (decidido na identificação; H109, teto 2; o pedido com o atendente nunca, H160). */
  ganhaPontos: boolean;
  /**
   * De onde veio: o atendente digitou o código; o pedido pelo app identificado na comanda; ou o celular da mesa ligado ao Clube
   * pelo QR Code (parte 5e: o desconto e os pontos só nos itens dele).
   */
  origem: "atendente" | "app" | "mesa";
  /** O desconto do Clube pelo app na mesa nos itens deste membro (centavos; 0 se não houve ou se o do caixa valeu no lugar). */
  descontoDoClubeCentavos: number;
  /** A conta é ligada a alguém da equipe (o vínculo de funcionário; M2 da revisão do PR 419): a linha mostra "conta de funcionário". */
  contaDeFuncionario: boolean;
  /** O desconto que valeu na conta (o último que o caixa lançou), em texto, ou nulo. */
  desconto: string | null;
  /** O desconto que valeu é o de funcionário. */
  descontoDeFuncionario: boolean;
  /** Prêmios do Clube trocados nesta comanda (valendo) e os pontos que saíram por eles. */
  premios: number;
  pontosTrocados: number;
  /** O total pago na conta (com a taxa de serviço), em centavos; nulo se a conta não está paga. */
  valorPagoCentavos: number | null;
  /** Parte paga na conta de um funcionário (o nome), se houve. */
  naContaDe: string | null;
  situacaoDosPontos: PontosDaComanda;
  /** Os pontos que a comanda deu (só em "recebidos"; zero se a conta não deu pontos). */
  pontos: number;
};

/** O texto dos pontos da comanda no registro (a tela mostra; o teste confere). */
export function textoDosPontosDaComanda(c: Pick<ComandaDoClube, "situacaoDosPontos" | "pontos">): string {
  switch (c.situacaoDosPontos) {
    case "recebidos":
      return c.pontos > 0 ? `${c.pontos.toLocaleString("pt-BR")} ${c.pontos === 1 ? "ponto" : "pontos"}` : "Nenhum ponto (a conta não deu pontos)";
    case "limite_do_dia":
      return `Sem pontos: passou do limite do dia (${COMANDAS_COM_PONTOS_POR_DIA} comandas)`;
    case "a_definir":
      return "A definir até o pagamento";
    case "tirado":
      return "Sem pontos: o Clube foi tirado da comanda";
    case "cancelada":
      return "Sem pontos: comanda cancelada";
    case "pelo_atendente":
      return "Sem pontos: pedido pelo atendente";
  }
}

/** O que a visão "Comandas do Clube" traz: o dia escolhido, as comandas e quem da equipe já identificou alguma (o filtro). */
export type ComandasDoClube = { dia: string; comandas: ComandaDoClube[]; cortada: boolean; pessoas: { usuarioId: number; nome: string }[] };

/** O que a visão das comandas diz sobre o que fica de fora (a tela mostra; o teste confere). */
export const TEXTO_DAS_COMANDAS_DO_CLUBE =
  "Cada comanda em que um membro do Clube foi identificado pelo código ou pediu pelo app no QR Code da mesa (uma linha por celular): a hora do sistema, quem digitou (ou o celular), o desconto do Clube e o que o caixa lançou, o valor pago da comanda, a troca de prêmios e os pontos. Somente consulta; o CPF e as alergias nunca aparecem. Cada abertura fica registrada na auditoria.";

/** O que a aba diz sobre o que fica de fora (a tela mostra; o teste confere). */
export const TEXTO_DO_QUE_NAO_APARECE =
  "Somente consulta. O CPF e as alergias nunca aparecem aqui. Cada abertura da lista e de cada ficha fica registrada na auditoria, com o seu nome e a hora.";

/** Telefone com DDD, para ler: "(32) 99999-0001". */
export function telefoneParaLer(t: string): string {
  const d = t.replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return t;
}
