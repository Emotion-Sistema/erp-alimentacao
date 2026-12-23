/**
 * Clube E-MOTION, parte 1 (decisão 0072; RC-21 §5a): as partes sem banco do cadastro do membro, para a loja e o servidor
 * (`@erp/dominio/clube-membro`). Os textos dos aceites andam presos às versões (o teste `clube-membro.teste.ts` confere o
 * resumo de cada texto): mudou o texto, mude a versão. **Textos provisórios (H12): a revisar pelo jurídico antes do ar.**
 */
import type { PontosDaConta } from "./clube-pontos-comum";
import type { PremiosDaConta } from "./clube-premios-comum";

/** Clube a partir de 18 anos (RC-21 §5a, decidido em 19/11/2026), pela data da loja. */
export const IDADE_MINIMA_DO_CLUBE = 18;

export const VERSAO_DO_ACEITE_DO_CLUBE = "2026-12-19";
export const TEXTO_DO_ACEITE_DO_CLUBE =
  "Quero entrar no Clube E-MOTION. Autorizo a E-MOTION a guardar meu CPF (cifrado), minha data de nascimento e meu endereço só para o Clube: conferir que cada pessoa tem uma conta só, que tenho 18 anos ou mais, o presente de aniversário e as entregas. O CPF aparece mascarado e ninguém da equipe vê o número inteiro. Posso corrigir o endereço e sair do Clube quando quiser: ao sair, esses dados são apagados. Li a política de privacidade.";

export const VERSAO_DO_ACEITE_DAS_ALERGIAS = "2026-12-19";
export const TEXTO_DO_ACEITE_DAS_ALERGIAS =
  "Autorizo a E-MOTION a guardar as alergias que eu marcar, que são informação de saúde, só para me avisar no cardápio e avisar a equipe na hora de preparar o meu pedido. Elas nunca são usadas para ofertas nem aparecem em lista de clientes. Posso tirar as alergias a qualquer hora, e elas são apagadas na hora.";

export const VERSAO_DO_ACEITE_DAS_OFERTAS = "2026-12-19";
export const TEXTO_DO_ACEITE_DAS_OFERTAS =
  "Quero receber ofertas e novidades do Clube por notificação do aplicativo (nunca por WhatsApp, SMS ou e-mail). Posso desligar a qualquer hora.";

/** Aviso que acompanha os três textos enquanto o jurídico não revisa (H12). */
export const TEXTOS_PROVISORIOS = "Texto provisório, em revisão pelo jurídico.";

/** As 27 unidades da federação. */
export const UFS = [
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA", "MG", "MS", "MT", "PA", "PB", "PE", "PI", "PR", "RJ", "RN",
  "RO", "RR", "RS", "SC", "SE", "SP", "TO",
] as const;
export type Uf = (typeof UFS)[number];

/** O endereço do membro: rua, bairro, cidade e UF pelo CEP; número e complemento pela pessoa. */
export type EnderecoDoMembro = { rua: string; numero: string; complemento?: string; bairro: string; cidade: string; uf: Uf };

export type AlergiasDoMembro = { alergenicos: string[]; outra: boolean };

/** Um alergênico da casa (o mesmo catálogo do cardápio), para a pessoa marcar. */
export type AlergenicoDaCasa = { codigo: string; nome: string };

/**
 * O Clube como a própria pessoa vê (e só ela, pelo cookie do aparelho). Nunca o resumo nem o CPF cifrado: só o CPF
 * mascarado (`***.456.789-**`).
 */
export type ClubeDaConta = {
  /** O Clube está ligado pelos sócios (dá para entrar e o desconto vale). */
  aberto: boolean;
  /** "5% no app" (a versão que vale agora), ou nulo sem desconto. */
  desconto: string | null;
  /** A lista para marcar as alergias. */
  alergenicosDaCasa: AlergenicoDaCasa[];
  /** A busca do endereço pelo CEP está ligada neste servidor. */
  buscaDeCep: boolean;
  /**
   * Os pontos da conta (parte 3 da 0072): saldo, extrato e as regras em vigor. Nulo só para quem não é membro e nunca teve
   * pontos (quem saiu do Clube continua vendo os pontos parados).
   */
  pontos: PontosDaConta | null;
  /** As regras dos pontos em vigor (para quem vai entrar ler antes; a mesma lista de `pontos.regras`). */
  regrasDosPontos: string[];
  /** Os prêmios para trocar por pontos e as regras da troca (parte 4 da 0072). Nulo: não é membro ativo. */
  premios: PremiosDaConta | null;
  membro: null | {
    entrouEm: string;
    cpf: string;
    /** AAAA-MM-DD. */
    nascimento: string;
    /** 8 números. */
    cep: string;
    endereco: EnderecoDoMembro;
    alergias: AlergiasDoMembro | null;
    ofertas: boolean;
  };
};

/** "36010010" -> "36010-010". */
export const cepNaTela = (cep: string) => (/^\d{8}$/.test(cep) ? `${cep.slice(0, 5)}-${cep.slice(5)}` : cep);

/** Idade completa em `hoje` (AAAA-MM-DD) de quem nasceu em `nascimento` (AAAA-MM-DD). */
export function idadeEm(nascimento: string, hoje: string): number {
  const [an, mn, dn] = nascimento.split("-").map(Number) as [number, number, number];
  const [ah, mh, dh] = hoje.split("-").map(Number) as [number, number, number];
  return ah - an - (mh < mn || (mh === mn && dh < dn) ? 1 : 0);
}
