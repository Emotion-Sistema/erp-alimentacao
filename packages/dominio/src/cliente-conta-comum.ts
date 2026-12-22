/**
 * Conta do cliente da loja online (E26 parte 2, decisão 0053; RC-21): as partes sem banco, para a loja e o servidor
 * (`@erp/dominio/cliente-conta`). Conta opcional: quem não quiser pede como convidado (nome e telefone).
 */
import type { ClubeDaConta } from "./clube-membro-comum";
import type { PedidoDaConta } from "./loja-acompanhar-comum";
import type { EnderecoDeEntrega, ItemNoCarrinho } from "./loja-online-comum";

/**
 * Versão do texto do aceite da conta. O texto e a versão andam JUNTOS: mudou o texto, mude a versão (o teste
 * `cliente-conta.teste.ts` confere o resumo do texto desta versão). Cada aceite guarda a versão e a hora.
 */
export const VERSAO_DO_ACEITE = "2026-12-10";
export const TEXTO_DO_ACEITE =
  "Autorizo a E-MOTION a guardar meu nome, e-mail, telefone, o último endereço e o último carrinho só para a minha conta e os meus pedidos, e, se eu pedir, o vínculo com o meu cadastro de funcionário ou com o convênio da minha empresa (o convênio só vale depois de a loja confirmar com a empresa). Nada vai para propaganda. Posso apagar a conta quando quiser: os dados e os vínculos somem; fica só o registro, sem me identificar, de que existiu uma conta, de quando aceitei e do que aconteceu nela. Li a política de privacidade.";
/** A política de privacidade (página do site, E25.4). */
export const ENDERECO_DA_PRIVACIDADE = "https://emotionjf.com.br/privacidade";

/** O código de entrada vale por poucos minutos (RC-21 §5a). */
export const CODIGO_VALE_MINUTOS = 10;
/** Códigos pedidos para o mesmo e-mail: por hora e por dia (um código novo NÃO derruba o anterior que ainda vale). */
export const CODIGOS_POR_HORA = 5;
export const CODIGOS_POR_DIA = 10;
/** Só os últimos códigos pedidos servem para entrar (os mais antigos, mesmo dentro do prazo, não). */
export const CODIGOS_ACEITOS = 2;
/**
 * Tentativas de entrar (certas ou erradas). No aparelho que pediu o código (cookie curto): um limite só daquele aparelho,
 * por hora e por dia, que as tentativas de outros aparelhos e IPs não gastam. Fora dele: do mesmo e-mail num mesmo IP
 * por hora, e do e-mail no total, por hora e por dia.
 */
export const ENTRADAS_NO_APARELHO_HORA = 5;
export const ENTRADAS_NO_APARELHO_DIA = 10;
export const ENTRADAS_POR_EMAIL_E_IP = 5;
export const ENTRADAS_POR_EMAIL = 30;
export const ENTRADAS_POR_EMAIL_DIA = 60;
/** O aparelho fica logado por este tempo sem precisar de código. */
export const SESSAO_DIAS = 90;

/** A resposta de todo pedido de vínculo com convênio: a mesma, ache ou não (ninguém descobre onde uma pessoa trabalha). */
export const PEDIDO_DE_CONVENIO_ENVIADO = "Pedido enviado: a loja vai confirmar com a empresa. O desconto aparece quando for aprovado.";
/** A resposta de toda tentativa de vínculo de funcionário que não deu certo: uma só, sem dizer o motivo. */
export const FUNCIONARIO_NAO_LIGOU = "Não deu para ligar o desconto de funcionário com estes dados.";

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
  /**
   * Convênios: as empresas dos vínculos já APROVADOS pela loja, e os códigos dos pedidos aguardando confirmação (a pessoa
   * informa o código à empresa ou à loja; a gestão confere antes de aprovar). O nome da empresa só aparece depois da
   * aprovação.
   */
  convenios: { empresas: string[]; codigosAguardando: string[] };
  /** Os pedidos online da conta com o link ainda valendo (E28, decisão 0068); o "Acompanhar" pede um link novo. */
  pedidos: PedidoDaConta[];
  /** O Clube E-MOTION da conta (decisão 0072): se está aberto, o desconto e, para o membro, o cadastro (CPF mascarado). */
  clube: ClubeDaConta;
};

/** "32999998888" -> "(32) 99999-8888"; "3233334444" -> "(32) 3333-4444". */
export function telefoneNaTela(t: string): string {
  const d = t.replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return t;
}
