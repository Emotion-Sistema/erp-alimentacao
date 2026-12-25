/**
 * Clube E-MOTION, parte 1 (decisão 0072; RC-21 §5a): as partes sem banco do cadastro do membro, para a loja e o servidor
 * (`@erp/dominio/clube-membro`). Os textos dos aceites andam presos às versões (o teste `clube-membro.teste.ts` confere o
 * resumo de cada texto): mudou o texto, mude a versão. **Textos provisórios (H12): a revisar pelo jurídico antes do ar.**
 */
import type { PontosDaConta } from "./clube-pontos-comum";
import type { CortesiaDeAniversario, PremiosDaConta } from "./clube-premios-comum";
import type { PresenteDeDescontoNaConta } from "./clube-presentes-comum";

/** Clube a partir de 18 anos (RC-21 §5a, decidido em 19/11/2026), pela data da loja. */
export const IDADE_MINIMA_DO_CLUBE = 18;

/**
 * 2026-12-23 (H44 da 0072, respostas do responsável): o texto passa a dizer como a conta única é conferida (o CPF, o
 * nascimento, o endereço e o telefone da conta comparados com os de quem já está no Clube), que a entrada com coincidência
 * fica para o gerente conferir e que os dados ficam guardados só até a conferência (no máximo 30 dias). A versão
 * 2026-12-19 não dizia que o telefone entra na conferência, nem que uma pessoa da equipe confere, nem a guarda antes de ser
 * membro.
 * 2026-12-24 (decisões do responsável, 24/12/2026): a comparação também é refeita quando o membro muda o endereço ou o
 * telefone (a mudança acontece, e o gerente confere e pode tirar a pessoa do Clube), e o presente de aniversário passa a
 * ser a cortesia pedida. A versão nova vale no banco também (clube_versao_do_aceite, migração 0098).
 * 2026-12-24b (parte 7, H31, aprovada pela autorização do responsável de 24/12/2026, noite): o texto passa a dizer que os
 * sócios (e a pessoa responsável pelo sistema) veem, só para consulta, o nome, o e-mail, o telefone e o endereço de entrega,
 * as compras, os pontos e os carrinhos montados no aplicativo que não viraram compra (guardados por 6 meses, apagados na hora
 * se a conta for apagada), e que quem sai do Clube continua nessa consulta como "saiu", com os dados da conta (nome, e-mail,
 * telefone e endereço de entrega) e as compras, os pontos e os carrinhos que já existiam (revisão do PR 401, item 3). Os
 * membros que já entraram não aceitam de novo (o sistema ainda é teste; resposta do responsável à H75). No banco também
 * (clube_versao_do_aceite, migração 0100).
 */
export const VERSAO_DO_ACEITE_DO_CLUBE = "2026-12-24b";
export const TEXTO_DO_ACEITE_DO_CLUBE =
  "Quero entrar no Clube E-MOTION. Autorizo a E-MOTION a guardar meu CPF (cifrado), minha data de nascimento e meu endereço só para o Clube: conferir que cada pessoa tem uma conta só, que tenho 18 anos ou mais, a cortesia de aniversário e as entregas. Para conferir a conta única, o CPF, a data de nascimento, o endereço e o telefone da minha conta são comparados com os de quem já está no Clube, ao entrar e quando eu mudar o endereço ou o telefone. Se houver coincidência ao entrar, minha entrada fica para o gerente da loja conferir, e esses dados ficam guardados só até a conferência (no máximo 30 dias). Se houver coincidência numa mudança, a mudança vale e o gerente da loja confere; se ele concluir que é cadastro repetido, posso ser tirado do Clube, como se eu tivesse saído. O CPF aparece mascarado e ninguém da equipe vê o número inteiro. Posso corrigir o endereço e sair do Clube quando quiser: ao sair, esses dados são apagados. Os sócios da E-MOTION e a pessoa responsável pelo sistema podem consultar, só para entender o uso do aplicativo e melhorar a loja, meu nome, e-mail, telefone e endereço de entrega, minhas compras, meus pontos e os carrinhos que eu montar no aplicativo e não virarem compra; esses carrinhos ficam guardados por 6 meses. Essa consulta não é usada para me mandar mensagens. Se eu sair do Clube, continuo nela como alguém que saiu, com os dados da minha conta (nome, e-mail, telefone e endereço de entrega) e as compras, os pontos e os carrinhos que já existiam; se eu apagar a conta, saio dela na hora e os carrinhos são apagados. Li a política de privacidade.";

/**
 * A resposta da entrada no Clube que ficou para conferir (H44): a mesma para qualquer motivo (CPF, dois dados iguais, uma
 * entrada já esperando), sem dizer qual dado bateu nem nada da outra pessoa.
 */
export const ENTRADA_PARA_CONFERIR = "Não conseguimos confirmar sua entrada no Clube. Fale com o gerente da loja.";
/** Por quantos dias a entrada espera a conferência (depois, o cadastro guardado sai e a pessoa pode pedir de novo). */
export const PRAZO_DA_CONFERENCIA_DIAS = 30;

export const VERSAO_DO_ACEITE_DAS_ALERGIAS = "2026-12-19";
export const TEXTO_DO_ACEITE_DAS_ALERGIAS =
  "Autorizo a E-MOTION a guardar as alergias que eu marcar, que são informação de saúde, só para me avisar no cardápio e avisar a equipe na hora de preparar o meu pedido. Elas nunca são usadas para ofertas nem aparecem em lista de clientes. Posso tirar as alergias a qualquer hora, e elas são apagadas na hora.";

/**
 * 2026-12-24 (parte 6b da 0072, H137, aprovada pela autorização do responsável de 24/12/2026, noite): o texto passa a dizer
 * em que aparelhos as ofertas chegam (só onde eu ligar), para quem elas vão (todos os membros, os aniversariantes do mês ou
 * quem está há um tempo sem pedir), que as alergias nunca entram nisso, o limite (no máximo uma por dia) e o descadastro em
 * um toque na própria notificação. No banco também (clube_versao_do_aceite, migração 0108). Os membros que já aceitaram a
 * versão 2026-12-19 não aceitam de novo (o sistema ainda é teste; resposta do responsável à H75). Revisão do PR 412 (M2): o
 * texto diz como desligar no celular sem botões na notificação (ainda a mesma versão: ela não chegou à main). A segmentação
 * (aniversário, tempo sem pedir) só alcança quem aceitou esta versão (no banco, `clube_campanha_publico_agora`, H144).
 */
export const VERSAO_DO_ACEITE_DAS_OFERTAS = "2026-12-24";
export const TEXTO_DO_ACEITE_DAS_OFERTAS =
  "Quero receber ofertas e novidades do Clube por notificação do aplicativo, nos aparelhos em que eu tocar em “Receber ofertas neste celular” (nunca por WhatsApp, SMS ou e-mail). As ofertas podem ir para todos os membros, só para quem faz aniversário no mês ou para quem está há um tempo sem pedir pelo aplicativo; minhas alergias nunca são usadas para isso. No máximo uma oferta por dia. Posso desligar a qualquer hora: na minha conta, ou em “Não quero mais ofertas” na própria notificação (no celular que não mostra esse botão, como o iPhone, tocar na notificação abre uma página com ele).";

/**
 * O alerta de alergia que a equipe vê (parte 5 da 0072, H33): só os nomes das alergias, nunca o nome da pessoa nem o resto do
 * cadastro. "Outra alergia" (sem texto livre, H11) vira "perguntar ao cliente". Um lugar só para a cozinha e a comanda.
 */
export function textoDoAlertaDeAlergia(nomes: readonly string[], outra: boolean): string {
  const lista = nomes.map((n) => n.trim().toLocaleLowerCase("pt-BR")).filter(Boolean);
  if (!lista.length) return "ALERGIA: perguntar ao cliente";
  return `ALERGIA: ${lista.join(", ")}${outra ? "; outra: perguntar ao cliente" : ""}`;
}

/** Para quem é um item do pedido, quando a conta tem alergia (H32): o titular (padrão: a cozinha é avisada) ou outra pessoa. */
export const PARA_QUEM = ["titular", "outra"] as const;
export type ParaQuem = (typeof PARA_QUEM)[number];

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
  /**
   * A cortesia de aniversário que dá para pedir agora (H73, responsável, 24/12/2026: só quando a pessoa pede, na semana
   * dela, num pedido de retirada). Nula: fora da semana, já pedida neste ano, não é membro ou desligada.
   */
  cortesia: CortesiaDeAniversario | null;
  /**
   * Os presentes de desconto em produto que a conta pode usar agora (parte 6a da 0072): só membro ativo com o Clube ligado,
   * os que valem e que a conta ainda não usou. Usar num pedido para retirar na loja (um por pedido) ou pelo QR Code da mesa
   * (um por pessoa na comanda, H198).
   */
  presentes: PresenteDeDescontoNaConta[];
  /**
   * A entrada no Clube desta conta está esperando a conferência do gerente (H44). A conta mostra só
   * `ENTRADA_PARA_CONFERIR`, sem o formulário. Sempre falso para quem é membro.
   */
  conferencia: boolean;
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
