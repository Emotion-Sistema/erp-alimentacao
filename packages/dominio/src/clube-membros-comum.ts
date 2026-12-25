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
};

/** H109 (revisão do PR 408, M4): cada conta do Clube entra em no máximo 5 comandas por dia (o banco confere). */
export const COMANDAS_POR_DIA = 5;

export type ComandasNaFicha = { porQuem: string; total: number; hoje: number; ultima: string };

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
