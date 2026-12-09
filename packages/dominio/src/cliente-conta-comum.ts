/**
 * Conta do cliente da loja online (E26 parte 2, decisão 0053; RC-21): as partes sem banco, para a loja e o servidor
 * (`@erp/dominio/cliente-conta`). Conta opcional: quem não quiser pede como convidado (nome e telefone).
 */
import type { EnderecoDeEntrega, ItemNoCarrinho } from "./loja-online-comum";

/** Versão do texto do aceite da conta (muda quando o texto muda; cada aceite guarda a versão e a hora). */
export const VERSAO_DO_ACEITE = "2026-12-09";
export const TEXTO_DO_ACEITE =
  "Autorizo a E-MOTION a guardar meu nome, e-mail, telefone, o último endereço e o último carrinho só para a minha conta e os meus pedidos. Nada vai para propaganda. Posso apagar a conta quando quiser.";

/** O código de entrada vale por poucos minutos e aceita poucas tentativas (RC-21 §5a). */
export const CODIGO_VALE_MINUTOS = 10;
export const CODIGO_TENTATIVAS = 5;
/** Códigos pedidos para o mesmo e-mail em uma hora, no máximo (proteção contra encher a caixa de alguém). */
export const CODIGOS_POR_HORA = 5;
/** O aparelho fica logado por este tempo sem precisar de código. */
export const SESSAO_DIAS = 90;
/** Tentativas erradas de ligar a conta a um funcionário ou a um convênio em 10 minutos, antes de bloquear. */
export const LIGAR_TENTATIVAS = 5;

/** O que a própria pessoa vê da conta dela (e só ela). */
export type ContaDoCliente = {
  nome: string;
  email: string;
  telefone: string;
  /** Último endereço usado (para a próxima entrega). */
  endereco: EnderecoDeEntrega | null;
  /** Último carrinho guardado ("pedir de novo" na E26; com o pedido pago, o histórico de pedidos vem na E27/E28). */
  carrinho: ItemNoCarrinho[] | null;
  /** A conta está ligada ao cadastro de um funcionário (desconto de funcionário). Nunca o nome nem o login dele. */
  funcionario: boolean;
  /** A conta está ligada a um convênio de empresa: o nome da empresa (a pessoa já sabe). */
  convenio: { empresa: string } | null;
};

/** "32999998888" -> "(32) 99999-8888"; "3233334444" -> "(32) 3333-4444". */
export function telefoneNaTela(t: string): string {
  const d = t.replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return t;
}
